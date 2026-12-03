import { Capacitor } from '@capacitor/core';
import { createClient } from '@supabase/supabase-js';
import type { GuestEntry, OutboxItem, PublicEventPayload } from '../types';
import { rememberMeStorage } from './auth-storage';
import { buildWorkerApiUrl, resolveRuntimeConfig } from './runtime-config';

const runtime = resolveRuntimeConfig({
  mode: import.meta.env.VITE_APP_MODE,
  nativeAndroid: Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android',
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
  publicApiUrl: import.meta.env.VITE_PUBLIC_API_URL,
});
const supabaseUrl = runtime.supabaseUrl;
const supabaseAnonKey = runtime.supabaseAnonKey;
export const isSupabaseConfigured = runtime.isSupabaseConfigured;
export const publicApiUrl = runtime.publicApiUrl;

export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storage: rememberMeStorage },
    })
  : null;

function apiPath(path: string): string {
  return buildWorkerApiUrl(publicApiUrl, path);
}

export async function workerApiFetch(path: string, init: RequestInit = {}, client = supabase): Promise<Response> {
  const headers = new Headers(init.headers);
  if (client) {
    const { data } = await client.auth.getSession();
    if (data.session?.access_token) headers.set('Authorization', `Bearer ${data.session.access_token}`);
  }
  return fetch(apiPath(path), { ...init, headers });
}

export async function workerApiError(response: Response, fallback: string): Promise<Error> {
  const body = await response.json().catch(() => null) as { error?: string; code?: string } | null;
  const error = new Error(body?.error || fallback);
  if (body?.code === 'GUEST_QUOTA_EXHAUSTED' || body?.code === 'GUEST_QUOTA_RESERVATION_REQUIRED') error.name = 'QuotaLimitError';
  return error;
}

export async function fetchPublicEvent(slug: string): Promise<PublicEventPayload> {
  const response = await fetch(apiPath(`/public/events/${encodeURIComponent(slug)}`), {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    const error = new Error(body?.error || 'Acara tidak dapat dimuat.');
    if (response.status === 403 || response.status === 404) error.name = 'PublicEventUnavailable';
    throw error;
  }
  return response.json() as Promise<PublicEventPayload>;
}

async function pushPublicGuest(item: OutboxItem): Promise<void> {
  const response = await fetch(apiPath('/public/guests'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': item.payload.idempotencyKey },
    body: JSON.stringify({
      eventId: item.eventId,
      id: item.payload.id,
      idempotencyKey: item.payload.idempotencyKey,
      guestName: item.payload.guestName,
      origin: item.payload.origin,
      visitPurpose: item.payload.visitPurpose,
      attendeeCount: item.payload.attendeeCount,
      whatsapp: item.payload.whatsapp,
      wishes: item.payload.wishes,
      arrivedAt: item.payload.arrivedAt,
    }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string; code?: string; retryAfter?: number } | null;
    const error = new Error(body?.error || `Pengiriman gagal (${response.status}).`);
    if (response.status === 429) error.name = 'RateLimitError';
    if (body?.code === 'GUEST_QUOTA_EXHAUSTED') error.name = 'QuotaLimitError';
    throw error;
  }
}

async function pushStaffGuest(entry: GuestEntry, deviceId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.');
  const response = await workerApiFetch('/sync/guests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': entry.idempotencyKey },
    body: JSON.stringify({
      eventId: entry.eventId,
      id: entry.id,
      idempotencyKey: entry.idempotencyKey,
      guestName: entry.guestName,
      origin: entry.origin,
      visitPurpose: entry.visitPurpose,
      attendeeCount: entry.attendeeCount,
      whatsapp: entry.whatsapp,
      wishes: entry.wishes,
      staffNotes: entry.staffNotes,
      arrivedAt: entry.arrivedAt,
      quotaReservationId: entry.quotaReservationId,
      deviceId,
    }),
  });
  if (!response.ok) throw await workerApiError(response, `Sinkronisasi gagal (${response.status}).`);
}

export async function pushOutboxItem(item: OutboxItem): Promise<void> {
  if (item.payload.inputMethod === 'self') return pushPublicGuest(item);
  return pushStaffGuest(item.payload, item.deviceId);
}

export function mapGuestRow(row: any, ownerId: string): GuestEntry {
  return {
    id: row.id,
    eventId: row.event_id,
    ownerId,
    idempotencyKey: row.idempotency_key,
    quotaReservationId: row.quota_reservation_id || undefined,
    guestName: row.guest_name,
    origin: row.origin || '',
    visitPurpose: row.visit_purpose || undefined,
    attendeeCount: row.attendee_count,
    whatsapp: row.whatsapp || undefined,
    wishes: row.wishes || undefined,
    staffNotes: row.staff_notes || undefined,
    inputMethod: row.input_method,
    createdBy: row.created_by || undefined,
    createdByName: row.input_method === 'staff' ? 'Petugas' : 'Input mandiri',
    arrivedAt: row.arrived_at,
    createdAt: row.created_at,
    syncStatus: 'SYNCED',
  };
}
