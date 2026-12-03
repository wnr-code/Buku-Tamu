import { getRuntimeConfig, type Env } from './env';
import { createMediaKey, eventMediaPrefix, MAX_MEDIA_BYTES, mediaExtension, parseMediaKey, validateImageBytes } from './media-security';
import { emptyLegacySupabaseEventMedia, emptyR2Prefix, purgeDueAccounts } from './purge';
import {
  acknowledgeGooglePlaySubscription, getGooglePlaySubscription, googlePlayDeveloperApiConfigured,
  googlePlayRtdnConfigured, googlePlayValidation, parseGooglePlayRtdn, verifyGooglePlayRtdnAuthorization,
} from './google-play';
import {
  createMidtransSnapSession, getMidtransStatus, normalizeIdrGrossAmount,
  parseMidtransNotification, parseMidtransStatus, parseTrakteerReceipt, paymentProviderRuntime,
  readBoundedRequestText, sha256, verifyMidtransNotification, verifyWebhookToken, type PaymentProvider,
} from './payments';

interface GuestPayload {
  eventId: string;
  id: string;
  idempotencyKey: string;
  guestName: string;
  origin?: string;
  visitPurpose?: string;
  attendeeCount: number;
  whatsapp?: string;
  wishes?: string;
  staffNotes?: string;
  arrivedAt?: string;
  turnstileToken?: string;
  quotaReservationId?: string;
  deviceId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/;
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function allowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  if (origin === new URL(request.url).origin || origin === 'https://localhost') return origin;
  const allowed = (env.ALLOWED_ORIGINS || 'http://localhost:5173').split(',').map((value) => value.trim());
  return allowed.includes(origin) ? origin : null;
}

function respond(request: Request, env: Env, status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  const origin = allowedOrigin(request, env);
  const headers: Record<string, string> = {
    ...JSON_HEADERS,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers.Vary = 'Origin';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function supabaseBase(env: Env): string {
  return env.SUPABASE_URL.replace(/\/$/, '');
}

async function supabaseRest(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${supabaseBase(env)}/rest/v1${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

async function isFeatureEnabled(env: Env, feature: 'public_submissions'): Promise<boolean> {
  const result = await supabaseRest(env, '/rpc/is_feature_enabled', { method: 'POST', body: JSON.stringify({ p_feature: feature }) });
  return result.ok && await result.json() === true;
}

async function isAccountFeatureEnabled(env: Env, ownerId: string, feature: 'public_submissions'): Promise<boolean | null> {
  const result = await supabaseRest(env, '/rpc/is_feature_enabled_for_user', {
    method: 'POST', body: JSON.stringify({ p_owner_id: ownerId, p_feature: feature }),
  });
  if (!result.ok) return null;
  return await result.json() === true;
}

async function supabaseAsUser(env: Env, token: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${supabaseBase(env)}${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

function bearerToken(request: Request): string {
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token || token.length > 8192) throw new HttpError(401, 'Sesi tidak valid. Silakan masuk kembali.');
  return token;
}

async function requireUser(request: Request, env: Env): Promise<{ id: string; token: string }> {
  const token = bearerToken(request);
  const result = await fetch(`${supabaseBase(env)}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!result.ok) throw new HttpError(401, 'Sesi tidak valid atau sudah kedaluwarsa.');
  const user = await result.json() as { id?: string };
  if (!user.id || !UUID.test(user.id)) throw new HttpError(401, 'Identitas sesi tidak valid.');
  return { id: user.id.toLowerCase(), token };
}

async function requirePlatformAdmin(request: Request, env: Env): Promise<{ id: string; token: string }> {
  const user = await requireUser(request, env);
  const result = await supabaseRest(env, `/profiles?id=eq.${user.id}&select=account_status,is_platform_admin&limit=1`);
  if (!result.ok) throw new HttpError(502, 'Hak admin belum dapat diverifikasi.');
  const rows = await result.json() as Array<{ account_status: string; is_platform_admin: boolean }>;
  if (rows[0]?.account_status !== 'active' || rows[0]?.is_platform_admin !== true) {
    throw new HttpError(403, 'Hanya Super Admin aktif yang dapat menjalankan tindakan ini.');
  }
  return user;
}

async function isActiveOwner(env: Env, ownerId: string): Promise<boolean> {
  const result = await supabaseRest(env, `/profiles?id=eq.${ownerId}&select=account_status&limit=1`);
  if (!result.ok) throw new Error('OWNER_STATUS_UNAVAILABLE');
  const rows = await result.json() as Array<{ account_status: string }>;
  return rows[0]?.account_status === 'active';
}

function publicMediaUrl(request: Request, path: unknown): string | undefined {
  if (typeof path !== 'string' || !parseMediaKey(path)) return undefined;
  return `${new URL(request.url).origin}/api/public/media/${path}`;
}

async function legacySignedMediaUrl(env: Env, path: unknown): Promise<string | undefined> {
  if (typeof path !== 'string' || !/^[0-9a-f-]{36}\/(cover|profiles)\/[a-zA-Z0-9/_-]+\.(jpg|jpeg|png|webp)$/i.test(path)) return undefined;
  try {
    const response = await fetch(`${supabaseBase(env)}/storage/v1/object/sign/event-media/${path}`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 3600 }),
    });
    if (!response.ok) return undefined;
    const data = await response.json() as { signedURL?: string };
    return data.signedURL ? `${supabaseBase(env)}/storage/v1${data.signedURL}` : undefined;
  } catch { return undefined; }
}

async function publicPhotoUrl(request: Request, env: Env, path: unknown): Promise<string | undefined> {
  return publicMediaUrl(request, path) || legacySignedMediaUrl(env, path);
}

async function getPublicEvent(request: Request, env: Env, slug: string): Promise<Response> {
  if (!SLUG.test(slug)) return respond(request, env, 404, { error: 'Acara tidak ditemukan.' });
  const query = new URLSearchParams({
    public_slug: `eq.${slug}`,
    select: 'id,owner_id,name,event_type,organizer,starts_at,ends_at,location,description,status,self_service_enabled,theme_id,photo_path,event_profiles(id,name,role_label,photo_path,show_on_public_page,position)',
    limit: '1',
  });
  const result = await supabaseRest(env, `/events?${query}`);
  if (!result.ok) return respond(request, env, 502, { error: 'Acara belum dapat dimuat.' });
  const rows = await result.json() as any[];
  const event = rows[0];
  if (!event || event.status !== 'active' || !await isActiveOwner(env, event.owner_id)) return respond(request, env, 404, { error: 'Acara tidak ditemukan atau tautan sudah tidak berlaku.' });
  const themeResult = await supabaseRest(env, '/rpc/resolve_event_theme', { method: 'POST', body: JSON.stringify({ p_event_id: event.id }) });
  const themeId = themeResult.ok ? await themeResult.json() as string : event.theme_id;
  const profiles = await Promise.all((event.event_profiles || [])
    .filter((profile: any) => profile.show_on_public_page)
    .map(async (profile: any) => ({
      id: profile.id, name: profile.name, roleLabel: profile.role_label,
      position: profile.position, photoUrl: await publicPhotoUrl(request, env, profile.photo_path),
    })));
  return respond(request, env, 200, {
    id: event.id, name: event.name, type: event.event_type, organizer: event.organizer,
    startsAt: event.starts_at, endsAt: event.ends_at, location: event.location,
    description: event.description, status: event.status, selfServiceEnabled: event.self_service_enabled,
    themeId: typeof themeId === 'string' ? themeId : undefined,
    photoUrl: await publicPhotoUrl(request, env, event.photo_path), profiles,
  });
}

function cleanText(value: unknown, maxLength: number, required = false): string | null {
  if (value == null && !required) return '';
  if (typeof value !== 'string') return null;
  const clean = value.trim().replace(/\u0000/g, '');
  if ((required && clean.length < 2) || clean.length > maxLength) return null;
  return clean;
}

async function validatePayload(request: Request, publicInput: boolean): Promise<{ payload?: GuestPayload; error?: string }> {
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) return { error: 'Konten harus berupa JSON.' };
  const declaredLength = Number(request.headers.get('Content-Length') || 0);
  if (declaredLength > 16_384) return { error: 'Ukuran data melebihi batas.' };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 16_384) return { error: 'Ukuran data melebihi batas.' };
  let input: any;
  try { input = JSON.parse(raw); } catch { return { error: 'Format data tidak valid.' }; }
  if (!input || typeof input !== 'object' || Array.isArray(input) || !UUID.test(input.eventId) || !UUID.test(input.id) || !UUID.test(input.idempotencyKey)) return { error: 'ID acara atau transaksi tidak valid.' };
  if (publicInput && input.id !== input.idempotencyKey) return { error: 'ID transaksi dan idempotency key harus sama untuk input mandiri.' };
  if (request.headers.get('Idempotency-Key') !== input.idempotencyKey) return { error: 'Header idempotency tidak sesuai dengan payload.' };
  if ((input.quotaReservationId !== undefined && !UUID.test(input.quotaReservationId))
    || (input.deviceId !== undefined && !UUID.test(input.deviceId))
    || (input.quotaReservationId !== undefined && input.deviceId === undefined)
    || (publicInput && (input.quotaReservationId !== undefined || input.deviceId !== undefined))) return { error: 'Alokasi kuota tidak valid.' };
  if (!Number.isInteger(input.attendeeCount) || input.attendeeCount < 1 || input.attendeeCount > 100) return { error: 'Jumlah orang hadir tidak valid.' };
  const guestName = cleanText(input.guestName, 120, true);
  const origin = cleanText(input.origin, 120);
  const visitPurpose = cleanText(input.visitPurpose, 120);
  const whatsapp = cleanText(input.whatsapp, 24);
  const wishes = cleanText(input.wishes, 1000);
  const staffNotes = publicInput ? '' : cleanText(input.staffNotes, 1000);
  if (guestName === null || origin === null || visitPurpose === null || whatsapp === null || wishes === null || staffNotes === null) return { error: 'Nama atau isi formulir tidak valid.' };
  if (whatsapp && !/^\+?[0-9][0-9\s()-]{7,19}$/.test(whatsapp)) return { error: 'Nomor WhatsApp tidak valid.' };
  let arrivedAt = new Date().toISOString();
  if (input.arrivedAt) {
    const parsed = new Date(input.arrivedAt);
    const age = Date.now() - parsed.getTime();
    if (Number.isNaN(parsed.getTime()) || age > 366 * 86400000 || age < -15 * 60000) return { error: 'Waktu kedatangan tidak valid.' };
    arrivedAt = parsed.toISOString();
  }
  return { payload: {
    eventId: input.eventId, id: input.id, idempotencyKey: input.idempotencyKey,
    guestName, origin, visitPurpose: visitPurpose || undefined, attendeeCount: input.attendeeCount,
    whatsapp: whatsapp || undefined, wishes: wishes || undefined, staffNotes: staffNotes || undefined, arrivedAt,
    turnstileToken: typeof input.turnstileToken === 'string' ? input.turnstileToken.slice(0, 2048) : undefined,
    quotaReservationId: typeof input.quotaReservationId === 'string' ? input.quotaReservationId.toLowerCase() : undefined,
    deviceId: typeof input.deviceId === 'string' ? input.deviceId.toLowerCase() : undefined,
  } };
}

async function checkRateLimit(env: Env, key: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfter: number }> {
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const storageKey = `v1:${key}:${bucket}`;
  const current = Number(await env.RATE_LIMIT.get(storageKey)) || 0;
  if (current >= limit) return { allowed: false, retryAfter: Math.max(1, windowSeconds - Math.floor(Date.now() / 1000) % windowSeconds) };
  await env.RATE_LIMIT.put(storageKey, String(current + 1), { expirationTtl: windowSeconds * 2 });
  return { allowed: true, retryAfter: 0 };
}

async function mediaRateLimit(request: Request, env: Env, key: string, limit: number): Promise<Response | null> {
  if (!env.RATE_LIMIT) return respond(request, env, 503, { error: 'Proteksi media belum tersedia.' });
  const result = await checkRateLimit(env, `media:${key}`, limit, 60);
  return result.allowed ? null : respond(request, env, 429, { error: 'Terlalu banyak permintaan media. Coba kembali sebentar lagi.' }, { 'Retry-After': String(result.retryAfter) });
}

async function verifyTurnstile(env: Env, token: string | undefined, ip: string): Promise<boolean> {
  if (!env.TURNSTILE_SECRET_KEY) return true;
  if (!token) return false;
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET_KEY);
  body.append('response', token);
  body.append('remoteip', ip);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  if (!response.ok) return false;
  const result = await response.json() as { success?: boolean };
  return result.success === true;
}

async function postPublicGuest(request: Request, env: Env): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!env.RATE_LIMIT || !env.APP_CONFIG) return respond(request, env, 503, { error: 'Proteksi pengiriman belum tersedia.' });
  const config = await getRuntimeConfig(env);
  if (!config.publicFormEnabled || !await isFeatureEnabled(env, 'public_submissions')) return respond(request, env, 503, { error: 'Form publik sedang dinonaktifkan.' });
  const ipLimit = await checkRateLimit(env, `ip:${ip}`, 20, 60);
  if (!ipLimit.allowed) return respond(request, env, 429, { error: 'Terlalu banyak pengiriman. Coba kembali sebentar lagi.' }, { 'Retry-After': String(ipLimit.retryAfter) });
  const { payload, error } = await validatePayload(request, true);
  if (!payload) return respond(request, env, 400, { error: error || 'Data tidak valid.' });
  const eventLimit = await checkRateLimit(env, `event:${payload.eventId}:ip:${ip}`, 5, 60);
  if (!eventLimit.allowed) return respond(request, env, 429, { error: 'Batas pengiriman tercapai. Tunggu satu menit.', retryAfter: eventLimit.retryAfter }, { 'Retry-After': String(eventLimit.retryAfter) });
  if (!await verifyTurnstile(env, payload.turnstileToken, ip)) return respond(request, env, 403, { error: 'Verifikasi anti-spam tidak valid.' });

  const eventResult = await supabaseRest(env, `/events?id=eq.${payload.eventId}&select=id,owner_id,status,self_service_enabled&limit=1`);
  if (!eventResult.ok) return respond(request, env, 502, { error: 'Acara belum dapat diverifikasi.' });
  const events = await eventResult.json() as Array<{ id: string; owner_id: string; status: string; self_service_enabled: boolean }>;
  const event = events[0];
  if (!event || event.status !== 'active' || !event.self_service_enabled || !await isActiveOwner(env, event.owner_id)) return respond(request, env, 403, { error: 'Acara tidak menerima input mandiri saat ini.' });
  const accountFeature = await isAccountFeatureEnabled(env, event.owner_id, 'public_submissions');
  if (accountFeature === null) return respond(request, env, 503, { error: 'Hak pengiriman acara belum dapat diverifikasi.' });
  if (!accountFeature) return respond(request, env, 403, { error: 'Input mandiri dinonaktifkan untuk acara ini.' });

  const row = {
    id: payload.id, event_id: payload.eventId, idempotency_key: payload.idempotencyKey,
    guest_name: payload.guestName, origin: payload.origin || '', visit_purpose: payload.visitPurpose || null, attendee_count: payload.attendeeCount,
    whatsapp: payload.whatsapp || null, wishes: payload.wishes || null,
    input_method: 'self', created_by: null, arrived_at: payload.arrivedAt,
  };
  const insert = await supabaseRest(env, '/guests', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) });
  if (insert.status === 409) {
    const duplicate = await supabaseRest(env, `/guests?idempotency_key=eq.${payload.idempotencyKey}&select=id,event_id&limit=1`);
    const matches = duplicate.ok ? await duplicate.json() as Array<{ id: string; event_id: string }> : [];
    if (matches[0]?.id === payload.id && matches[0].event_id === payload.eventId) return respond(request, env, 200, { ok: true, id: payload.id, duplicate: true });
    return respond(request, env, 409, { error: 'ID transaksi sudah digunakan untuk catatan lain.' });
  }
  if (!insert.ok) {
    const message = await supabaseErrorMessage(insert);
    if (message.includes('GUEST_QUOTA_EXHAUSTED')) return respond(request, env, 409, { code: 'GUEST_QUOTA_EXHAUSTED', error: 'Kuota tamu acara ini sudah habis. Data yang tersimpan lokal tetap aman dan tidak dihapus.' });
    return respond(request, env, 502, { error: 'Catatan belum dapat disimpan. Silakan coba kembali.' });
  }
  return respond(request, env, 201, { ok: true, id: payload.id, duplicate: false });
}

async function postStaffGuest(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(request, env);
  if (!env.RATE_LIMIT) return respond(request, env, 503, { error: 'Proteksi sinkronisasi belum tersedia.' });
  const syncLimit = await checkRateLimit(env, `sync:${user.id}`, 120, 60);
  if (!syncLimit.allowed) return respond(request, env, 429, { error: 'Terlalu banyak sinkronisasi. Coba kembali sebentar lagi.' }, { 'Retry-After': String(syncLimit.retryAfter) });
  const { payload, error } = await validatePayload(request, false);
  if (!payload) return respond(request, env, 400, { error: error || 'Data tidak valid.' });

  const duplicate = await supabaseAsUser(env, user.token, `/rest/v1/guests?idempotency_key=eq.${payload.idempotencyKey}&select=id,event_id&limit=1`);
  if (!duplicate.ok) return respond(request, env, 502, { error: 'Catatan belum dapat diverifikasi.' });
  const prior = await duplicate.json() as Array<{ id: string; event_id: string }>;
  if (prior[0]) {
    if (prior[0].id === payload.id && prior[0].event_id === payload.eventId) return respond(request, env, 200, { ok: true, id: payload.id, duplicate: true });
    return respond(request, env, 409, { code: 'IDEMPOTENCY_CONFLICT', error: 'ID transaksi sudah digunakan untuk catatan lain.' });
  }

  const deviceId = payload.deviceId || payload.idempotencyKey;
  const createReservation = async (requestKey: string) => supabaseAsUser(env, user.token, '/rest/v1/rpc/reserve_guest_quota', {
    method: 'POST', body: JSON.stringify({
      p_event_id: payload.eventId, p_device_id: deviceId,
      p_request_key: requestKey, p_units: payload.attendeeCount,
    }),
  });
  const releaseReservation = async (reservationId: string) => {
    await supabaseAsUser(env, user.token, '/rest/v1/rpc/release_guest_quota_reservation', {
      method: 'POST', body: JSON.stringify({ p_reservation_id: reservationId, p_device_id: deviceId }),
    });
  };
  let reservationId = payload.quotaReservationId;
  let autoReserved = false;
  if (!reservationId) {
    const reservation = await createReservation(payload.idempotencyKey);
    if (!reservation.ok) {
      const message = await supabaseErrorMessage(reservation);
      if (message.includes('GUEST_QUOTA_EXHAUSTED')) return respond(request, env, 409, { code: 'GUEST_QUOTA_EXHAUSTED', error: 'Kuota tamu sudah habis. Data lokal tetap aman dan dapat disinkronkan setelah kuota tersedia.' });
      if (message.includes('FEATURE_DISABLED') || message.includes('NOT_AUTHORIZED')) return respond(request, env, 403, { error: 'Akun atau acara tidak diizinkan menyinkronkan catatan.' });
      return respond(request, env, 503, { error: 'Alokasi kuota belum dapat dibuat. Catatan lokal tetap aman; coba kembali.' });
    }
    const allocated = await reservation.json() as { reservationId?: string; remainingUnits?: number };
    if (!allocated.reservationId || !UUID.test(allocated.reservationId) || typeof allocated.remainingUnits !== 'number') return respond(request, env, 503, { error: 'Alokasi kuota belum dapat diverifikasi.' });
    if (allocated.remainingUnits < payload.attendeeCount) {
      await releaseReservation(allocated.reservationId);
      return respond(request, env, 409, { code: 'GUEST_QUOTA_EXHAUSTED', error: 'Kuota tamu sudah habis. Data lokal tetap aman dan dapat disinkronkan setelah kuota tersedia.' });
    }
    reservationId = allocated.reservationId;
    autoReserved = true;
  }

  const createGuestRow = (quotaReservationId: string) => ({
    id: payload.id, event_id: payload.eventId, idempotency_key: payload.idempotencyKey,
    guest_name: payload.guestName, origin: payload.origin || '', visit_purpose: payload.visitPurpose || null, attendee_count: payload.attendeeCount,
    whatsapp: payload.whatsapp || null, wishes: payload.wishes || null, staff_notes: payload.staffNotes || null,
    input_method: 'staff', arrived_at: payload.arrivedAt,
    quota_reservation_id: quotaReservationId, quota_device_id: deviceId,
  });
  let insert = await supabaseAsUser(env, user.token, '/rest/v1/guests', {
    method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(createGuestRow(reservationId!)),
  });
  let insertMessage = insert.ok ? '' : await supabaseErrorMessage(insert);
  const canReallocate = !insert.ok && insert.status !== 409
    && (insertMessage.includes('INVALID_QUOTA_RESERVATION')
      || insertMessage.includes('GUEST_QUOTA_RESERVATION_REQUIRED')
      || insertMessage.includes('GUEST_QUOTA_RESERVATION_EXHAUSTED'));
  if (canReallocate) {
    const replacement = await createReservation(payload.idempotencyKey);
    if (!replacement.ok) {
      const message = await supabaseErrorMessage(replacement);
      if (autoReserved && reservationId) await releaseReservation(reservationId);
      if (message.includes('GUEST_QUOTA_EXHAUSTED')) return respond(request, env, 409, { code: 'GUEST_QUOTA_EXHAUSTED', error: 'Kuota tamu sudah habis. Data lokal tetap aman dan dapat disinkronkan setelah kuota tersedia.' });
      if (message.includes('FEATURE_DISABLED') || message.includes('NOT_AUTHORIZED')) return respond(request, env, 403, { error: 'Akun atau acara tidak diizinkan menyinkronkan catatan.' });
      return respond(request, env, 503, { error: 'Alokasi kuota baru belum dapat dibuat. Data lokal tetap aman; coba kembali.' });
    }
    const allocated = await replacement.json() as { reservationId?: string; remainingUnits?: number };
    if (!allocated.reservationId || !UUID.test(allocated.reservationId) || typeof allocated.remainingUnits !== 'number') {
      if (autoReserved && reservationId) await releaseReservation(reservationId);
      return respond(request, env, 503, { error: 'Alokasi kuota baru belum dapat diverifikasi.' });
    }
    if (allocated.remainingUnits < payload.attendeeCount) {
      await releaseReservation(allocated.reservationId);
      if (autoReserved && reservationId) await releaseReservation(reservationId);
      return respond(request, env, 409, { code: 'GUEST_QUOTA_EXHAUSTED', error: 'Kuota tamu sudah habis. Data lokal tetap aman dan dapat disinkronkan setelah kuota tersedia.' });
    }
    reservationId = allocated.reservationId;
    autoReserved = true;
    insert = await supabaseAsUser(env, user.token, '/rest/v1/guests', {
      method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(createGuestRow(reservationId)),
    });
    insertMessage = insert.ok ? '' : await supabaseErrorMessage(insert);
  }
  if (insert.status === 409) {
    const replay = await supabaseAsUser(env, user.token, `/rest/v1/guests?idempotency_key=eq.${payload.idempotencyKey}&select=id,event_id&limit=1`);
    const matches = replay.ok ? await replay.json() as Array<{ id: string; event_id: string }> : [];
    if (matches[0]?.id === payload.id && matches[0].event_id === payload.eventId) return respond(request, env, 200, { ok: true, id: payload.id, duplicate: true });
    if (autoReserved && reservationId) await releaseReservation(reservationId);
    return respond(request, env, 409, { code: 'IDEMPOTENCY_CONFLICT', error: 'ID transaksi sudah digunakan untuk catatan lain.' });
  }
  if (!insert.ok) {
    if (autoReserved && reservationId) await releaseReservation(reservationId);
    if (insertMessage.includes('GUEST_QUOTA_EXHAUSTED') || insertMessage.includes('GUEST_QUOTA_RESERVATION_EXHAUSTED')) {
      return respond(request, env, 409, { code: 'GUEST_QUOTA_EXHAUSTED', error: 'Kuota tamu sudah habis. Data lokal tetap aman dan dapat disinkronkan setelah kuota tersedia.' });
    }
    if (insertMessage.includes('INVALID_QUOTA_RESERVATION') || insertMessage.includes('GUEST_QUOTA_RESERVATION_REQUIRED')) {
      return respond(request, env, 409, { code: 'GUEST_QUOTA_RESERVATION_REQUIRED', error: 'Alokasi offline belum dapat diperbarui. Data lokal tetap aman; coba sinkronkan kembali.' });
    }
    return respond(request, env, insert.status === 401 || insert.status === 403 ? 403 : 422, { error: 'Catatan belum diterima. Periksa izin acara dan coba kembali.' });
  }
  return respond(request, env, 201, { ok: true, id: payload.id, duplicate: false });
}

async function postGuestQuotaReservation(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(request, env);
  if (!env.RATE_LIMIT) return respond(request, env, 503, { error: 'Alokasi kuota offline belum tersedia.' });
  const limited = await checkRateLimit(env, `guest-quota:${user.id}`, 30, 60);
  if (!limited.allowed) return respond(request, env, 429, { error: 'Terlalu banyak permintaan alokasi kuota.' }, { 'Retry-After': String(limited.retryAfter) });
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) return respond(request, env, 415, { error: 'Format permintaan alokasi tidak valid.' });
  let raw: string;
  try { raw = await readBoundedRequestText(request, 4096); } catch { return respond(request, env, 413, { error: 'Permintaan alokasi terlalu besar.' }); }
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return respond(request, env, 400, { error: 'Permintaan alokasi tidak valid.' }); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return respond(request, env, 400, { error: 'Permintaan alokasi tidak valid.' });
  const body = input as Record<string, unknown>;
  if (typeof body.eventId !== 'string' || !UUID.test(body.eventId) || typeof body.deviceId !== 'string' || !UUID.test(body.deviceId)
    || typeof body.requestKey !== 'string' || !UUID.test(body.requestKey)
    || !Number.isInteger(body.units) || Number(body.units) < 1 || Number(body.units) > 1000) {
    return respond(request, env, 400, { error: 'Acara, perangkat, atau jumlah alokasi tidak valid.' });
  }
  const result = await supabaseAsUser(env, user.token, '/rest/v1/rpc/reserve_guest_quota', {
    method: 'POST', body: JSON.stringify({
      p_event_id: body.eventId, p_device_id: body.deviceId,
      p_request_key: body.requestKey, p_units: body.units,
    }),
  });
  if (!result.ok) {
    const message = await supabaseErrorMessage(result);
    if (message.includes('GUEST_QUOTA_EXHAUSTED')) return respond(request, env, 409, { code: 'GUEST_QUOTA_EXHAUSTED', error: 'Kuota tamu sudah habis. Catatan lokal yang ada tetap aman.' });
    if (message.includes('FEATURE_DISABLED') || message.includes('NOT_AUTHORIZED')) return respond(request, env, 403, { error: 'Akun atau acara tidak diizinkan mengambil alokasi kuota.' });
    return respond(request, env, 503, { error: 'Alokasi kuota belum dapat dibuat. Coba kembali.' });
  }
  const allocation = await result.json() as { reservationId?: string; units?: number; remainingUnits?: number };
  if (!allocation.reservationId || !UUID.test(allocation.reservationId) || typeof allocation.units !== 'number' || !Number.isInteger(allocation.units) || allocation.units < 1) {
    return respond(request, env, 502, { error: 'Alokasi kuota belum dapat diverifikasi.' });
  }
  return respond(request, env, 201, { reservationId: allocation.reservationId, units: allocation.units, remainingUnits: allocation.remainingUnits ?? allocation.units });
}

function r2Response(request: Request, env: Env, object: R2ObjectBody, privateResponse: boolean): Response {
  const headers = new Headers({
    'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
    'Cache-Control': privateResponse ? 'private, max-age=300' : 'public, max-age=300',
  });
  const origin = allowedOrigin(request, env);
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  }
  if (object.etag) headers.set('ETag', object.etag);
  return new Response(object.body, { headers });
}

async function getPrivateMedia(request: Request, env: Env, key: string): Promise<Response> {
  const user = await requireUser(request, env);
  const limited = await mediaRateLimit(request, env, `read:${user.id}`, 120);
  if (limited) return limited;
  const parsed = parseMediaKey(key);
  if (!parsed) return respond(request, env, 404, { error: 'Media tidak ditemukan.' });
  const eventResult = await supabaseAsUser(env, user.token, `/rest/v1/events?id=eq.${parsed.eventId}&select=id,owner_id&limit=1`);
  if (!eventResult.ok) return respond(request, env, 403, { error: 'Media tidak dapat diakses.' });
  const events = await eventResult.json() as Array<{ owner_id?: string }>;
  if (!events.length || events[0].owner_id?.toLowerCase() !== parsed.ownerId) return respond(request, env, 404, { error: 'Media tidak ditemukan.' });
  const object = await env.BukuTamu.get(key);
  return object ? r2Response(request, env, object, true) : respond(request, env, 404, { error: 'Media tidak ditemukan.' });
}

async function getPublicMedia(request: Request, env: Env, key: string): Promise<Response> {
  const limited = await mediaRateLimit(request, env, `public:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 120);
  if (limited) return limited;
  const parsed = parseMediaKey(key);
  if (!parsed) return respond(request, env, 404, { error: 'Media tidak ditemukan.' });
  const result = await supabaseRest(env, `/events?id=eq.${parsed.eventId}&select=id,owner_id,status,photo_path,event_profiles(id,photo_path,show_on_public_page)&limit=1`);
  if (!result.ok) return respond(request, env, 502, { error: 'Media belum dapat diverifikasi.' });
  const events = await result.json() as any[];
  const event = events[0];
  const allowed = event && (event.photo_path === key || (event.event_profiles || []).some((profile: any) => profile.show_on_public_page && profile.photo_path === key));
  if (!allowed || event.status !== 'active' || parsed.ownerId !== event.owner_id?.toLowerCase() || !await isActiveOwner(env, event.owner_id)) return respond(request, env, 404, { error: 'Media tidak ditemukan.' });
  const object = await env.BukuTamu.get(key);
  return object ? r2Response(request, env, object, false) : respond(request, env, 404, { error: 'Media tidak ditemukan.' });
}

async function removeLegacyWithUser(env: Env, token: string, path: string): Promise<void> {
  const response = await supabaseAsUser(env, token, '/storage/v1/object/event-media', { method: 'DELETE', body: JSON.stringify({ prefixes: [path] }) });
  if (!response.ok) throw new Error('LEGACY_DELETE_FAILED');
}

async function uploadMedia(request: Request, env: Env, eventId: string, targetPath: string): Promise<Response> {
  const user = await requireUser(request, env);
  const limited = await mediaRateLimit(request, env, `upload:${user.id}`, 60);
  if (limited) return limited;
  if (!UUID.test(eventId)) return respond(request, env, 400, { error: 'Acara tidak valid.' });
  const target = targetPath === 'cover' ? { kind: 'cover' as const } : (() => {
    const profileId = targetPath.match(/^profiles\/([0-9a-f-]+)$/i)?.[1];
    return profileId && UUID.test(profileId) ? { kind: 'profile' as const, profileId } : null;
  })();
  if (!target) return respond(request, env, 400, { error: 'Tujuan foto tidak valid.' });
  const declaredLength = Number(request.headers.get('Content-Length') || 0);
  if (declaredLength > MAX_MEDIA_BYTES) return respond(request, env, 413, { error: 'Ukuran foto maksimal 2 MiB.' });
  const eventResult = await supabaseAsUser(env, user.token, `/rest/v1/events?id=eq.${eventId}&select=id,owner_id,photo_path,event_profiles(id,photo_path)&limit=1`);
  if (!eventResult.ok) return respond(request, env, 403, { error: 'Acara tidak dapat diverifikasi.' });
  const events = await eventResult.json() as any[];
  const event = events[0];
  if (!event || event.owner_id?.toLowerCase() !== user.id) return respond(request, env, 403, { error: 'Hanya pemilik acara yang dapat mengubah foto.' });
  const profile = target.kind === 'profile' ? (event.event_profiles || []).find((item: any) => item.id.toLowerCase() === target.profileId.toLowerCase()) : null;
  if (target.kind === 'profile' && !profile) return respond(request, env, 404, { error: 'Profil acara tidak ditemukan.' });
  let validated: ReturnType<typeof validateImageBytes>;
  let bytes: ArrayBuffer;
  try {
    bytes = await request.arrayBuffer();
    validated = validateImageBytes(request.headers.get('Content-Type')?.toLowerCase() || '', bytes);
  } catch (error) {
    return respond(request, env, 400, { error: error instanceof Error ? error.message : 'Foto tidak valid.' });
  }
  const key = createMediaKey(event.owner_id, eventId, target, mediaExtension(validated.contentType), crypto.randomUUID());
  await env.BukuTamu.put(key, bytes, { httpMetadata: { contentType: validated.contentType } });
  const oldPath = target.kind === 'cover' ? event.photo_path : profile.photo_path;
  const table = target.kind === 'cover' ? 'events' : 'event_profiles';
  const rowId = target.kind === 'cover' ? eventId : profile.id;
  const update = await supabaseAsUser(env, user.token, `/rest/v1/${table}?id=eq.${rowId}`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ photo_path: key }),
  });
  if (!update.ok || (await update.json() as unknown[]).length !== 1) {
    await env.BukuTamu.delete(key);
    return respond(request, env, 502, { error: 'Metadata foto belum dapat diperbarui. Upload baru sudah dibatalkan.' });
  }
  let previousObjectDeleted = true;
  if (oldPath && oldPath !== key) {
    try {
      const oldParsed = parseMediaKey(oldPath);
      if (oldParsed && oldParsed.ownerId === event.owner_id.toLowerCase() && oldParsed.eventId === eventId.toLowerCase()) await env.BukuTamu.delete(oldPath);
      else if (!oldParsed) await removeLegacyWithUser(env, user.token, oldPath);
      else previousObjectDeleted = false;
    } catch { previousObjectDeleted = false; }
  }
  return respond(request, env, 201, { path: key, previousObjectDeleted });
}

async function deleteMedia(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(request, env);
  let input: { eventId?: string; path?: string };
  try { input = await request.json() as typeof input; } catch { return respond(request, env, 400, { error: 'Data penghapusan tidak valid.' }); }
  if (!input.eventId || !UUID.test(input.eventId) || typeof input.path !== 'string') return respond(request, env, 400, { error: 'Acara atau path media tidak valid.' });
  const parsed = parseMediaKey(input.path);
  const legacy = !parsed && new RegExp(`^${input.eventId}/(cover|profiles)/[a-zA-Z0-9/_-]+\\.(jpg|jpeg|png|webp)$`, 'i').test(input.path);
  if (!parsed && !legacy) return respond(request, env, 400, { error: 'Path media tidak valid.' });
  if (parsed && parsed.eventId !== input.eventId.toLowerCase()) return respond(request, env, 400, { error: 'Path tidak sesuai dengan acara.' });
  const eventResult = await supabaseAsUser(env, user.token, `/rest/v1/events?id=eq.${input.eventId}&select=id,owner_id,photo_path,event_profiles(id,photo_path)&limit=1`);
  if (!eventResult.ok) return respond(request, env, 403, { error: 'Acara tidak dapat diverifikasi.' });
  const events = await eventResult.json() as any[];
  const event = events[0];
  if (!event || event.owner_id?.toLowerCase() !== user.id || (parsed && parsed.ownerId !== user.id)) return respond(request, env, 403, { error: 'Hanya pemilik acara yang dapat menghapus foto.' });
  if (event.photo_path === input.path) {
    const update = await supabaseAsUser(env, user.token, `/rest/v1/events?id=eq.${input.eventId}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ photo_path: null }) });
    if (!update.ok) return respond(request, env, 502, { error: 'Metadata foto belum dapat dihapus.' });
  } else {
    const profile = (event.event_profiles || []).find((item: any) => item.photo_path === input.path);
    if (profile) {
      const update = await supabaseAsUser(env, user.token, `/rest/v1/event_profiles?id=eq.${profile.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ photo_path: null }) });
      if (!update.ok) return respond(request, env, 502, { error: 'Metadata foto belum dapat dihapus.' });
    }
  }
  if (parsed) await env.BukuTamu.delete(input.path);
  else await removeLegacyWithUser(env, user.token, input.path);
  return respond(request, env, 200, { ok: true });
}

async function deletePlatformEvent(request: Request, env: Env, eventId: string): Promise<Response> {
  const admin = await requirePlatformAdmin(request, env);
  if (!UUID.test(eventId)) return respond(request, env, 400, { error: 'ID acara tidak valid.' });
  eventId = eventId.toLowerCase();
  const limited = await mediaRateLimit(request, env, `admin-event-delete:${admin.id}`, 20);
  if (limited) return limited;
  const eventResult = await supabaseRest(env, `/events?id=eq.${eventId}&select=id,owner_id&limit=1`);
  if (!eventResult.ok) return respond(request, env, 502, { error: 'Acara belum dapat diverifikasi.' });
  const events = await eventResult.json() as Array<{ id: string; owner_id: string }>;
  const event = events[0];
  if (!event) return respond(request, env, 404, { error: 'Acara tidak ditemukan.' });

  try {
    // Never remove the database row before every media prefix is verified empty.
    await emptyR2Prefix(env, eventMediaPrefix(event.owner_id, eventId));
    await emptyLegacySupabaseEventMedia(env, eventId);
  } catch {
    return respond(request, env, 502, { error: 'Media acara belum dapat dibersihkan. Data acara tetap tersimpan; silakan coba lagi.' });
  }

  const deletion = await supabaseAsUser(env, admin.token, '/rest/v1/rpc/delete_platform_event', {
    method: 'POST', body: JSON.stringify({ p_event_id: eventId }),
  });
  if (!deletion.ok) return respond(request, env, 502, { error: 'Media sudah bersih, tetapi penghapusan database belum selesai. Silakan coba lagi.' });
  return respond(request, env, 200, { ok: true, eventId });
}

async function runPlatformPurge(request: Request, env: Env): Promise<Response> {
  const admin = await requirePlatformAdmin(request, env);
  const limited = await mediaRateLimit(request, env, `admin-purge:${admin.id}`, 10);
  if (limited) return limited;
  const summary = await purgeDueAccounts(env, 10);
  return respond(request, env, 200, { ok: true, summary });
}

interface ErrorReportInput {
  fingerprint: string;
  errorName: string;
  message: string;
  stack?: string;
  route: string;
  platform: 'web' | 'pwa' | 'android';
  source: string;
  appVersion: string;
}

function diagnosticText(value: unknown, maxLength: number, required = false): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, '[redacted-token]')
    .replace(/((?:password|token|secret|authorization|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .slice(0, maxLength).trim();
  return required && !clean ? null : clean;
}

async function parseErrorReport(request: Request): Promise<ErrorReportInput | null> {
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) return null;
  const raw = await readBoundedRequestText(request, 12_000);
  if (!raw) return null;
  let input: Record<string, unknown>;
  try { input = JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
  const errorName = diagnosticText(input.errorName, 120, true);
  const message = diagnosticText(input.message, 600, true);
  const stack = diagnosticText(input.stack || '', 5000);
  const route = diagnosticText(input.route, 240, true);
  const source = diagnosticText(input.source, 40, true);
  const appVersion = diagnosticText(input.appVersion, 50, true);
  if (typeof input.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(input.fingerprint)
    || !errorName || !message || stack === null || !route || route.includes('?') || route.includes('#')
    || !source || !/^[a-zA-Z0-9:_-]+$/.test(source) || !appVersion
    || !['web', 'pwa', 'android'].includes(String(input.platform))) return null;
  return { fingerprint: input.fingerprint, errorName, message, stack: stack || undefined, route,
    platform: input.platform as ErrorReportInput['platform'], source, appVersion };
}

async function markGithub(env: Env, fingerprint: string, status: string, issue?: { number: number; html_url: string }, errorCode?: string): Promise<void> {
  await supabaseRest(env, '/rpc/mark_error_github', { method: 'POST', body: JSON.stringify({
    p_fingerprint: fingerprint, p_status: status, p_issue_number: issue?.number || null,
    p_issue_url: issue?.html_url || null, p_error_code: errorCode || null,
  }) });
}

function githubConfiguration(env: Env): boolean {
  return Boolean(env.GITHUB_ISSUE_TOKEN && /^[A-Za-z0-9_.-]+$/.test(env.GITHUB_ISSUE_OWNER || '')
    && /^[A-Za-z0-9_.-]+$/.test(env.GITHUB_ISSUE_REPO || ''));
}

async function githubApi(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`https://api.github.com${path}`, { ...init, headers: {
    Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.GITHUB_ISSUE_TOKEN}`,
    'User-Agent': 'BukuTamu-Error-Reporter', 'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json', ...init.headers,
  } });
}

async function syncGithubIssue(env: Env, report: Record<string, unknown>): Promise<void> {
  const fingerprint = String(report.fingerprint);
  if (!githubConfiguration(env)) { await markGithub(env, fingerprint, 'not_configured'); return; }
  const owner = env.GITHUB_ISSUE_OWNER!; const repo = env.GITHUB_ISSUE_REPO!;
  try {
    let issue: { number: number; html_url: string } | undefined;
    if (typeof report.github_issue_url === 'string' && typeof report.github_issue_number === 'number') {
      issue = { number: report.github_issue_number, html_url: report.github_issue_url };
    } else {
      const query = encodeURIComponent(`repo:${owner}/${repo} is:issue in:body ${fingerprint}`);
      const found = await githubApi(env, `/search/issues?q=${query}&per_page=1`);
      if (!found.ok) { await markGithub(env, fingerprint, 'failed', undefined, `GITHUB_SEARCH_${found.status}`); return; }
      const data = await found.json() as { items?: Array<{ number: number; html_url: string }> };
      if (data.items?.[0]?.html_url.startsWith(`https://github.com/${owner}/${repo}/issues/`)) issue = data.items[0];
    }
    if (!issue) {
      const quota = await checkRateLimit(env, 'github:new-issues', 20, 86400);
      if (!quota.allowed) { await markGithub(env, fingerprint, 'pending', undefined, 'DAILY_ISSUE_QUOTA'); return; }
      const body = [
        '## Laporan otomatis BukuTamu', '', `Fingerprint: \`${fingerprint}\``,
        `Platform: ${String(report.platform)} · Versi: ${String(report.app_version)}`,
        `Rute: ${String(report.route)} · Sumber: ${String(report.source)}`,
        `Kejadian: ${String(report.occurrences)} · Terakhir: ${String(report.last_seen_at)}`,
        '', '### Pesan', String(report.message), '',
        ...(report.stack ? ['### Stack yang sudah disanitasi', '```text', String(report.stack).replace(/```/g, '` ` `'), '```', ''] : []),
        'Laporan ini memerlukan peninjauan developer. Sistem tidak mengklaim perbaikan otomatis.',
      ].join('\n');
      const created = await githubApi(env, `/repos/${owner}/${repo}/issues`, { method: 'POST', body: JSON.stringify({
        title: `[BukuTamu][${fingerprint.slice(0, 12)}] ${String(report.error_name).slice(0, 80)}`,
        body,
      }) });
      if (!created.ok) { await markGithub(env, fingerprint, 'failed', undefined, `GITHUB_${created.status}`); return; }
      issue = await created.json() as { number: number; html_url: string };
    }
    if (!issue?.html_url.startsWith(`https://github.com/${owner}/${repo}/issues/`)) {
      await markGithub(env, fingerprint, 'failed', undefined, 'INVALID_ISSUE_URL'); return;
    }
    await markGithub(env, fingerprint, 'linked', issue);
  } catch {
    await markGithub(env, fingerprint, 'failed', undefined, 'GITHUB_UNAVAILABLE');
  }
}

interface PaymentProviderRow {
  provider: PaymentProvider;
  enabled: boolean;
  public_config: Record<string, unknown>;
  updated_at: string;
}

async function getPaymentProviders(request: Request, env: Env): Promise<Response> {
  await requirePlatformAdmin(request, env);
  const [settingsResult, receiptsResult] = await Promise.all([
    supabaseRest(env, '/payment_provider_settings?select=provider,enabled,public_config,updated_at&order=provider.asc'),
    supabaseRest(env, '/payment_webhook_events?select=provider,external_id,status,detail,received_at,processed_at&order=received_at.desc&limit=30'),
  ]);
  if (!settingsResult.ok || !receiptsResult.ok) throw new HttpError(502, 'Konfigurasi pembayaran belum dapat dimuat.');
  const settings = await settingsResult.json() as PaymentProviderRow[];
  const runtime = paymentProviderRuntime(env);
  return respond(request, env, 200, {
    providers: settings.map((setting) => ({
      ...setting, public_config: setting.public_config,
      serverConfigured: runtime[setting.provider]?.configured === true,
      verificationAvailable: setting.provider === 'google_play' && googlePlayDeveloperApiConfigured(env),
      rtdnConfigured: setting.provider === 'google_play' && googlePlayRtdnConfigured(env),
      readinessAcknowledged: setting.provider === 'google_play' && env.GOOGLE_PLAY_CONFIG_VERIFIED === 'verified',
      checkoutImplemented: runtime[setting.provider]?.checkoutImplemented === true,
      operational: setting.enabled && runtime[setting.provider]?.configured === true
        && (setting.provider === 'trakteer' || runtime[setting.provider]?.checkoutImplemented === true),
    })),
    receipts: await receiptsResult.json(),
  });
}

async function setPaymentProvider(request: Request, env: Env): Promise<Response> {
  const admin = await requirePlatformAdmin(request, env);
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 10_000) throw new HttpError(413, 'Konfigurasi terlalu besar.');
  let body: { provider?: PaymentProvider; enabled?: boolean; publicConfig?: Record<string, unknown> };
  try { body = await request.json() as typeof body; } catch { throw new HttpError(400, 'Konfigurasi tidak valid.'); }
  if (!body || !['trakteer', 'xendit', 'midtrans', 'google_play'].includes(body.provider || '') || typeof body.enabled !== 'boolean' || !body.publicConfig || typeof body.publicConfig !== 'object' || Array.isArray(body.publicConfig)) throw new HttpError(400, 'Konfigurasi tidak valid.');
  const provider = body.provider as PaymentProvider;
  const allowedKeys = ['profileUrl', 'note'];
  if (Object.keys(body.publicConfig).some((key) => !allowedKeys.includes(key)) || Object.values(body.publicConfig).some((value) => typeof value !== 'string' || value.length > 1000)) throw new HttpError(400, 'Hanya URL profil dan catatan publik yang dapat disimpan. Secret wajib melalui Cloudflare.');
  if (body.enabled && !['trakteer', 'midtrans', 'google_play'].includes(provider)) throw new HttpError(409, 'Checkout provider ini belum diimplementasikan; status aktif tidak diizinkan.');
  const runtime = paymentProviderRuntime(env)[provider];
  if (body.enabled && !runtime.configured) throw new HttpError(409, provider === 'google_play'
    ? googlePlayDeveloperApiConfigured(env)
      ? 'GOOGLE_PLAY_CONFIG_VERIFIED=verified belum diatur. Checkout baru tetap nonaktif; RTDN tidak diwajibkan.'
      : 'Service account Google Play Developer API atau nama paket belum lengkap. Provider tetap nonaktif.'
    : 'Secret server, environment, atau acknowledgement keamanan belum lengkap. Provider tetap nonaktif.');
  if (body.enabled && !runtime.checkoutImplemented && provider !== 'trakteer') throw new HttpError(409, 'Checkout provider belum tersedia.');
  const result = body.provider === 'midtrans'
    ? await supabaseRest(env, '/rpc/set_midtrans_provider_setting_by_worker', {
      method: 'POST', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ p_updated_by: admin.id, p_enabled: body.enabled, p_public_config: body.publicConfig }),
    })
    : body.provider === 'google_play'
      ? await supabaseRest(env, '/rpc/set_google_play_provider_setting_by_worker', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ p_updated_by: admin.id, p_enabled: body.enabled, p_public_config: body.publicConfig }),
      })
      : await supabaseAsUser(env, admin.token, '/rest/v1/rpc/set_payment_provider_setting', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ p_provider: body.provider, p_enabled: body.enabled, p_public_config: body.publicConfig }),
      });
  if (!result.ok) throw new HttpError(502, 'Konfigurasi ditolak database dan tidak dianggap tersimpan.');
  return getPaymentProviders(request, env);
}

async function postTrakteerWebhook(request: Request, env: Env): Promise<Response> {
  if (!env.RATE_LIMIT) throw new HttpError(503, 'Penerimaan webhook belum dikonfigurasi.');
  const limited = await checkRateLimit(env, `payment:trakteer:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 60, 60);
  if (!limited.allowed) throw new HttpError(429, 'Terlalu banyak webhook.');
  const receivedToken = request.headers.get('X-Webhook-Token') || '';
  if (!await verifyWebhookToken(receivedToken, env.TRAKTEER_WEBHOOK_TOKEN)) throw new HttpError(401, 'Webhook tidak diizinkan.');
  let raw: string;
  try { raw = await readBoundedRequestText(request); } catch { throw new HttpError(413, 'Payload webhook terlalu besar.'); }
  const enabledResult = await supabaseRest(env, '/payment_provider_settings?provider=eq.trakteer&select=enabled&limit=1');
  const enabledRows = enabledResult.ok ? await enabledResult.json() as Array<{ enabled: boolean }> : [];
  if (enabledRows[0]?.enabled !== true) throw new HttpError(409, 'Integrasi Trakteer sedang nonaktif.');
  const receipt = await parseTrakteerReceipt(raw);
  if (!receipt) throw new HttpError(400, 'Receipt webhook tidak valid.');
  const inserted = await supabaseRest(env, '/payment_webhook_events?on_conflict=provider,external_id', {
    method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ provider: 'trakteer', external_id: receipt.transactionId, payload_sha256: receipt.payloadHash, status: 'review_required', detail: 'Token valid; pembayaran menunggu pencocokan order. Tidak ada entitlement otomatis.', processed_at: new Date().toISOString() }),
  });
  if (!inserted.ok) throw new HttpError(502, 'Receipt belum dapat disimpan; pengirim dapat mencoba kembali.');
  const rows = await inserted.json() as Array<{ id: string }>;
  if (!rows.length) {
    const existing = await supabaseRest(env, `/payment_webhook_events?provider=eq.trakteer&external_id=eq.${encodeURIComponent(receipt.transactionId)}&select=payload_sha256&limit=1`);
    const hashes = existing.ok ? await existing.json() as Array<{ payload_sha256: string }> : [];
    if (hashes[0]?.payload_sha256 !== receipt.payloadHash) throw new HttpError(409, 'ID receipt sudah digunakan untuk payload berbeda.');
    return respond(request, env, 200, { ok: true, duplicate: true, entitlementGranted: false });
  }
  return respond(request, env, 202, { ok: true, duplicate: false, status: 'review_required', entitlementGranted: false });
}

interface BillingProductRow {
  product_code: string;
  display_name: string;
  price_idr: number | string;
  currency: string;
  guest_limit: number | null;
  duration_months: number | null;
  google_play_product_id: string | null;
  google_play_base_plan_id: string | null;
}

interface WorkerBillingOrder {
  id: string;
  ownerId: string | null;
  provider: string;
  productCode: string;
  productName: string;
  amountIdr: number | string;
  currency: string;
  externalOrderId: string;
  status: string;
  snapToken?: string | null;
  redirectUrl?: string | null;
  guestLimit?: number | null;
  durationMonths?: number;
  paidAt?: string | null;
  licenseExpiresAt?: string | null;
  googlePlayProductId?: string | null;
  googlePlayBasePlanId?: string | null;
  googlePlayAccountId?: string | null;
  googlePlayExpiryTime?: string | null;
  createdAt?: string;
}

async function providerEnabled(env: Env, provider: PaymentProvider): Promise<boolean> {
  const result = await supabaseRest(env, `/payment_provider_settings?provider=eq.${provider}&select=enabled&limit=1`);
  if (!result.ok) return false;
  const rows = await result.json() as Array<{ enabled: boolean }>;
  return rows[0]?.enabled === true;
}

async function supabaseErrorMessage(response: Response): Promise<string> {
  try {
    const body = await response.clone().json() as { message?: unknown; code?: unknown };
    return typeof body.message === 'string' ? body.message : typeof body.code === 'string' ? body.code : '';
  } catch { return ''; }
}

async function loadWorkerBillingOrder(env: Env, orderId: string): Promise<WorkerBillingOrder | null> {
  const result = await supabaseRest(env, '/rpc/get_billing_order_for_worker', {
    method: 'POST', body: JSON.stringify({ p_order_id: orderId }),
  });
  if (!result.ok) throw new HttpError(503, 'Status pesanan belum dapat dimuat.');
  return await result.json() as WorkerBillingOrder | null;
}

function midtransOrderMatches(order: WorkerBillingOrder, status: ReturnType<typeof parseMidtransStatus>): boolean {
  if (!status || status.orderId !== order.externalOrderId || status.currency !== order.currency) return false;
  return normalizeIdrGrossAmount(status.grossAmount) === String(order.amountIdr);
}

async function applyVerifiedMidtransStatus(
  env: Env, order: WorkerBillingOrder, status: NonNullable<ReturnType<typeof parseMidtransStatus>>,
  source: 'notification' | 'status_reconciliation',
): Promise<Record<string, unknown>> {
  const eventKey = await sha256(JSON.stringify([
    'midtrans', status.orderId, status.transactionId, status.statusCode, status.grossAmount,
    status.currency, status.transactionStatus, status.fraudStatus || '', status.paymentType || '',
  ]));
  const result = await supabaseRest(env, '/rpc/apply_midtrans_status', {
    method: 'POST', body: JSON.stringify({
      p_order_id: order.id, p_external_order_id: status.orderId, p_transaction_id: status.transactionId,
      p_status_code: status.statusCode, p_gross_amount: status.grossAmount, p_currency: status.currency,
      p_transaction_status: status.transactionStatus, p_fraud_status: status.fraudStatus || null,
      p_payment_type: status.paymentType || null, p_event_key: eventKey, p_source: source,
    }),
  });
  if (!result.ok) throw new HttpError(503, 'Status pembayaran belum dapat dicatat. Midtrans dapat mengirim ulang notifikasi.');
  return await result.json() as Record<string, unknown>;
}

async function flagMidtransOrderReview(env: Env, order: WorkerBillingOrder, status: NonNullable<ReturnType<typeof parseMidtransStatus>>, source: 'notification' | 'status_reconciliation'): Promise<void> {
  const eventKey = await sha256(JSON.stringify(['midtrans-review', order.id, status.orderId, status.transactionId,
    status.statusCode, status.grossAmount, status.currency, status.transactionStatus, source]));
  const result = await supabaseRest(env, '/rpc/flag_midtrans_order_review', {
    method: 'POST', body: JSON.stringify({
      p_order_id: order.id, p_external_order_id: status.orderId, p_transaction_id: status.transactionId,
      p_provider_status: 'order_mismatch', p_event_key: eventKey, p_source: source,
    }),
  });
  if (!result.ok) throw new HttpError(503, 'Pembayaran perlu ditinjau; status belum dapat disimpan.');
}

async function getPaymentCatalog(request: Request, env: Env): Promise<Response> {
  const [productsResult, settingsResult] = await Promise.all([
    supabaseRest(env, '/rpc/list_billing_products', { method: 'POST', body: '{}' }),
    supabaseRest(env, '/payment_provider_settings?select=provider,enabled'),
  ]);
  if (!productsResult.ok || !settingsResult.ok) throw new HttpError(503, 'Katalog paket belum dapat dimuat.');
  const products = await productsResult.json() as BillingProductRow[];
  const settings = await settingsResult.json() as Array<{ provider: PaymentProvider; enabled: boolean }>;
  const enabled = new Map(settings.map((setting) => [setting.provider, setting.enabled]));
  const runtime = paymentProviderRuntime(env);
  const midtransOperational = enabled.get('midtrans') === true && runtime.midtrans.configured && runtime.midtrans.checkoutImplemented;
  const playOperational = enabled.get('google_play') === true && runtime.google_play.configured && runtime.google_play.checkoutImplemented;
  return respond(request, env, 200, {
    products: products.map((product) => ({
      productCode: product.product_code, name: product.display_name, amountIdr: Number(product.price_idr),
      currency: product.currency, guestLimit: product.guest_limit, durationMonths: product.duration_months,
      purchasable: product.product_code !== 'free',
      webAvailable: product.product_code !== 'free' && midtransOperational,
      androidAvailable: product.product_code !== 'free' && playOperational
        && Boolean(product.google_play_product_id && product.google_play_base_plan_id),
      googlePlayProductId: product.google_play_product_id,
      googlePlayBasePlanId: product.google_play_base_plan_id,
    })),
    providers: {
      midtrans: { enabled: enabled.get('midtrans') === true, configured: runtime.midtrans.configured, operational: midtransOperational },
      googlePlay: {
        enabled: enabled.get('google_play') === true, configured: runtime.google_play.configured,
        verificationAvailable: googlePlayDeveloperApiConfigured(env),
        rtdnConfigured: googlePlayRtdnConfigured(env),
        operational: playOperational, alternativeBillingEnabled: false,
      },
    },
  });
}

async function postMidtransCheckout(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(request, env);
  if (!env.RATE_LIMIT) throw new HttpError(503, 'Checkout belum dapat digunakan.');
  const limited = await checkRateLimit(env, `payment:checkout:${user.id}`, 10, 60);
  if (!limited.allowed) throw new HttpError(429, 'Terlalu banyak percobaan checkout. Coba kembali sebentar lagi.');
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) throw new HttpError(415, 'Format permintaan checkout tidak valid.');
  let raw: string;
  try { raw = await readBoundedRequestText(request, 4096); } catch { throw new HttpError(413, 'Permintaan checkout terlalu besar.'); }
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new HttpError(400, 'Permintaan checkout tidak valid.'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Permintaan checkout tidak valid.');
  const body = input as Record<string, unknown>;
  const productCode = body.productCode;
  const idempotencyKey = body.idempotencyKey;
  if (!['starter', 'basic', 'standard', 'plus', 'pro', 'unlimited'].includes(String(productCode)) || typeof idempotencyKey !== 'string' || !UUID.test(idempotencyKey)
    || request.headers.get('Idempotency-Key') !== idempotencyKey) throw new HttpError(400, 'Paket atau idempotency key tidak valid.');
  if (!paymentProviderRuntime(env).midtrans.configured) throw new HttpError(503, 'Konfigurasi Midtrans server belum lengkap.');
  if (!await providerEnabled(env, 'midtrans')) throw new HttpError(409, 'Checkout Web Midtrans sedang dinonaktifkan.');

  const created = await supabaseAsUser(env, user.token, '/rest/v1/rpc/create_billing_order', {
    method: 'POST', body: JSON.stringify({ p_provider: 'midtrans', p_product_code: productCode, p_idempotency_key: idempotencyKey }),
  });
  if (!created.ok) {
    const message = await supabaseErrorMessage(created);
    if (message.includes('NOT_AUTHORIZED')) throw new HttpError(403, 'Akun tidak diizinkan membuat pesanan.');
    if (message.includes('PROVIDER_DISABLED')) throw new HttpError(409, 'Checkout Web Midtrans sedang dinonaktifkan.');
    if (message.includes('PRODUCT_UNAVAILABLE')) throw new HttpError(409, 'Paket belum tersedia untuk dibeli.');
    if (message.includes('IDEMPOTENCY_KEY_REUSED')) throw new HttpError(409, 'ID checkout sudah dipakai untuk paket lain.');
    throw new HttpError(502, 'Pesanan belum dapat dibuat. Coba kembali.');
  }
  const publicOrder = await created.json() as Record<string, unknown>;
  if (typeof publicOrder.id !== 'string' || !UUID.test(publicOrder.id)) throw new HttpError(502, 'Pesanan belum dapat diverifikasi.');
  let order = await loadWorkerBillingOrder(env, publicOrder.id);
  if (!order || order.ownerId !== user.id || order.provider !== 'midtrans' || order.productCode !== productCode) throw new HttpError(502, 'Pesanan belum dapat diverifikasi.');
  if (['created', 'pending'].includes(order.status) && order.snapToken && order.redirectUrl) {
    return respond(request, env, 200, { order: { id: order.id, productCode: order.productCode, amountIdr: Number(order.amountIdr), currency: order.currency, status: order.status }, redirectUrl: order.redirectUrl });
  }
  if (order.status !== 'created') return respond(request, env, 200, { order: { id: order.id, productCode: order.productCode, amountIdr: Number(order.amountIdr), currency: order.currency, status: order.status } });
  const amountIdr = Number(order.amountIdr);
  if (!Number.isSafeInteger(amountIdr) || amountIdr <= 0 || typeof order.productName !== 'string') throw new HttpError(502, 'Paket pesanan tidak valid.');
  let session;
  try {
    session = await createMidtransSnapSession(env, { orderId: order.externalOrderId, productCode: order.productCode, productName: order.productName, amountIdr });
  } catch {
    throw new HttpError(503, 'Sesi pembayaran belum dapat dibuat. Pesanan tetap tersimpan; coba kembali.');
  }
  const attached = await supabaseRest(env, '/rpc/attach_midtrans_snap_session', {
    method: 'POST', body: JSON.stringify({ p_order_id: order.id, p_snap_token: session.token, p_redirect_url: session.redirectUrl }),
  });
  if (!attached.ok) throw new HttpError(503, 'Sesi pembayaran dibuat tetapi belum dapat disimpan. Coba kembali dari paket yang sama.');
  const stored = await attached.json() as { redirectUrl?: string };
  if (typeof stored.redirectUrl !== 'string') throw new HttpError(503, 'Sesi pembayaran belum dapat dipastikan.');
  order = { ...order, status: 'pending', redirectUrl: stored.redirectUrl };
  return respond(request, env, 201, { order: { id: order.id, productCode: order.productCode, amountIdr, currency: order.currency, status: order.status }, redirectUrl: order.redirectUrl });
}

async function getUserBillingOrder(request: Request, env: Env, orderId: string): Promise<Response> {
  const user = await requireUser(request, env);
  if (!UUID.test(orderId)) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  if (!env.RATE_LIMIT) throw new HttpError(503, 'Status pembayaran belum dapat dimuat.');
  const limited = await checkRateLimit(env, `payment:status:${user.id}`, 30, 60);
  if (!limited.allowed) throw new HttpError(429, 'Pemeriksaan status terlalu sering. Coba kembali sebentar lagi.');
  const ownOrderResult = await supabaseAsUser(env, user.token, '/rest/v1/rpc/get_my_billing_order', {
    method: 'POST', body: JSON.stringify({ p_order_id: orderId }),
  });
  if (!ownOrderResult.ok) throw new HttpError(502, 'Status pesanan belum dapat dimuat.');
  let ownOrder = await ownOrderResult.json() as Record<string, unknown> | null;
  if (!ownOrder) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  if (ownOrder.provider === 'midtrans' && paymentProviderRuntime(env).midtrans.configured) {
    const order = await loadWorkerBillingOrder(env, orderId);
    if (order && order.ownerId === user.id && order.snapToken) {
      let status;
      try { status = await getMidtransStatus(env, order.externalOrderId); }
      catch { throw new HttpError(503, 'Status Midtrans belum dapat diperiksa. Coba kembali sebentar lagi.'); }
      if (status && !midtransOrderMatches(order, status)) {
        await flagMidtransOrderReview(env, order, status, 'status_reconciliation');
        throw new HttpError(409, 'Nominal atau ID pesanan tidak cocok; status pembayaran ditahan untuk pemeriksaan.');
      }
      if (status) await applyVerifiedMidtransStatus(env, order, status, 'status_reconciliation');
      const refreshed = await supabaseAsUser(env, user.token, '/rest/v1/rpc/get_my_billing_order', {
        method: 'POST', body: JSON.stringify({ p_order_id: orderId }),
      });
      if (refreshed.ok) ownOrder = await refreshed.json() as Record<string, unknown> | null;
    }
  }
  return respond(request, env, 200, { order: ownOrder });
}

async function postGooglePlayCheckout(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(request, env);
  if (!env.RATE_LIMIT) throw new HttpError(503, 'Checkout Google Play belum dapat digunakan.');
  const limited = await checkRateLimit(env, `payment:google-play:checkout:${user.id}`, 10, 60);
  if (!limited.allowed) throw new HttpError(429, 'Terlalu banyak percobaan checkout. Coba kembali sebentar lagi.');
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) throw new HttpError(415, 'Format permintaan checkout tidak valid.');
  let raw: string;
  try { raw = await readBoundedRequestText(request, 4096); } catch { throw new HttpError(413, 'Permintaan checkout terlalu besar.'); }
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new HttpError(400, 'Permintaan checkout tidak valid.'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Permintaan checkout tidak valid.');
  const body = input as Record<string, unknown>;
  const productCode = body.productCode;
  const idempotencyKey = body.idempotencyKey;
  if (!['starter', 'basic', 'standard', 'plus', 'pro', 'unlimited'].includes(String(productCode))
    || typeof idempotencyKey !== 'string' || !UUID.test(idempotencyKey)
    || request.headers.get('Idempotency-Key') !== idempotencyKey) {
    throw new HttpError(400, 'Paket atau idempotency key tidak valid.');
  }
  if (!paymentProviderRuntime(env).google_play.configured) throw new HttpError(503, 'Google Play Developer API atau pengakuan readiness checkout belum siap.');
  if (!await providerEnabled(env, 'google_play')) throw new HttpError(409, 'Checkout Google Play sedang dinonaktifkan.');

  const created = await supabaseAsUser(env, user.token, '/rest/v1/rpc/create_billing_order', {
    method: 'POST', body: JSON.stringify({ p_provider: 'google_play', p_product_code: productCode, p_idempotency_key: idempotencyKey }),
  });
  if (!created.ok) {
    const message = await supabaseErrorMessage(created);
    if (message.includes('NOT_AUTHORIZED') || message.includes('NOT_TENANT_OWNER')) throw new HttpError(403, 'Akun tidak diizinkan membuat pesanan.');
    if (message.includes('PROVIDER_DISABLED')) throw new HttpError(409, 'Checkout Google Play sedang dinonaktifkan.');
    if (message.includes('PRODUCT_UNAVAILABLE')) throw new HttpError(409, 'Paket belum tersedia untuk dibeli.');
    if (message.includes('IDEMPOTENCY_KEY_REUSED')) throw new HttpError(409, 'ID checkout sudah dipakai untuk paket lain.');
    throw new HttpError(502, 'Pesanan Google Play belum dapat dibuat. Coba kembali.');
  }
  const publicOrder = await created.json() as Record<string, unknown>;
  if (typeof publicOrder.id !== 'string' || !UUID.test(publicOrder.id)) throw new HttpError(502, 'Pesanan belum dapat diverifikasi.');
  const order = await loadWorkerBillingOrder(env, publicOrder.id);
  if (!order || order.ownerId !== user.id || order.provider !== 'google_play' || order.productCode !== productCode
    || !order.googlePlayProductId || !order.googlePlayBasePlanId
    || typeof order.googlePlayAccountId !== 'string' || !googlePlayValidation.accountIdPattern.test(order.googlePlayAccountId)
    || publicOrder.googlePlayAccountId !== order.googlePlayAccountId
    || publicOrder.googlePlayProductId !== order.googlePlayProductId
    || publicOrder.googlePlayBasePlanId !== order.googlePlayBasePlanId) {
    throw new HttpError(502, 'Pesanan Google Play belum dapat diverifikasi.');
  }
  const result = {
    order: {
      id: order.id, productCode: order.productCode, productName: order.productName,
      amountIdr: Number(order.amountIdr), currency: order.currency, status: order.status,
      licenseExpiresAt: order.licenseExpiresAt || null,
    },
  };
  if (order.status !== 'created') return respond(request, env, 200, result);
  return respond(request, env, 201, { ...result, googlePlayAccountId: order.googlePlayAccountId });
}

function googlePlayPeriodMatches(startTime: string, expiryTime: string, durationMonths: number): boolean {
  const start = new Date(startTime);
  const expiry = new Date(expiryTime);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(expiry.getTime()) || durationMonths < 1 || durationMonths > 36) return false;
  const expected = new Date(start);
  const dayOfMonth = expected.getUTCDate();
  expected.setUTCDate(1);
  expected.setUTCMonth(expected.getUTCMonth() + durationMonths);
  const lastDay = new Date(Date.UTC(expected.getUTCFullYear(), expected.getUTCMonth() + 1, 0)).getUTCDate();
  expected.setUTCDate(Math.min(dayOfMonth, lastDay));
  return Math.abs(expiry.getTime() - expected.getTime()) <= 3 * 24 * 60 * 60 * 1000;
}

async function flagGooglePlayOrderReview(
  env: Env, order: WorkerBillingOrder, reason: string, tokenHash: string, source: 'play_verification' | 'play_rtdn',
): Promise<Record<string, unknown>> {
  const eventKey = await sha256(JSON.stringify(['google-play-review', order.id, tokenHash, reason, source]));
  const result = await supabaseRest(env, '/rpc/flag_google_play_order_review', {
    method: 'POST', body: JSON.stringify({
      p_order_id: order.id, p_provider_status: reason, p_event_key: eventKey, p_source: source,
    }),
  });
  if (!result.ok) throw new HttpError(503, 'Pembelian perlu ditinjau; status belum dapat disimpan.');
  return await result.json() as Record<string, unknown>;
}

interface GooglePlayApplyResult {
  status: string;
  entitlementGranted: boolean;
  licenseExpiresAt?: string | null;
  reviewRequired?: boolean;
}

async function applyVerifiedGooglePlayPurchase(
  env: Env,
  order: WorkerBillingOrder,
  purchaseToken: string,
  tokenHash: string,
  subscription: NonNullable<Awaited<ReturnType<typeof getGooglePlaySubscription>>>,
  source: 'play_verification' | 'play_rtdn',
  forceRevoked = false,
): Promise<GooglePlayApplyResult> {
  const expectedAccountId = order.googlePlayAccountId;
  if (!expectedAccountId || !googlePlayValidation.accountIdPattern.test(expectedAccountId)
    || subscription.obfuscatedExternalAccountId !== expectedAccountId) {
    await flagGooglePlayOrderReview(env, order, 'ACCOUNT_MISMATCH', tokenHash, source);
    return { status: 'review_required', entitlementGranted: false, reviewRequired: true };
  }
  const matchingItems = subscription.lineItems.filter((item) =>
    item.productId === order.googlePlayProductId && item.basePlanId === order.googlePlayBasePlanId);
  if (matchingItems.length !== 1) {
    const hasProduct = subscription.lineItems.some((item) => item.productId === order.googlePlayProductId);
    await flagGooglePlayOrderReview(env, order, hasProduct ? 'BASE_PLAN_MISMATCH' : 'PRODUCT_MISMATCH', tokenHash, source);
    return { status: 'review_required', entitlementGranted: false, reviewRequired: true };
  }
  const lineItem = matchingItems[0];
  if (lineItem.offerId !== null) {
    await flagGooglePlayOrderReview(env, order, 'OFFER_NOT_SUPPORTED', tokenHash, source);
    return { status: 'review_required', entitlementGranted: false, reviewRequired: true };
  }
  if (!lineItem.prepaid || lineItem.autoRenewing) {
    await flagGooglePlayOrderReview(env, order, 'NOT_PREPAID', tokenHash, source);
    return { status: 'review_required', entitlementGranted: false, reviewRequired: true };
  }
  const expiryTime = lineItem.expiryTime;
  const expiryEpoch = Date.parse(expiryTime);
  const startTime = subscription.startTime;
  const startEpoch = startTime ? Date.parse(startTime) : Number.NaN;
  const now = Date.now();
  const active = subscription.subscriptionState === 'SUBSCRIPTION_STATE_ACTIVE';
  if (active && (!startTime || !Number.isFinite(startEpoch) || !googlePlayPeriodMatches(startTime, expiryTime, order.durationMonths || 0)
    || (order.createdAt && startEpoch < Date.parse(order.createdAt) - 5 * 60 * 1000)
    || startEpoch > now + 5 * 60 * 1000)) {
    await flagGooglePlayOrderReview(env, order, 'EXPIRY_MISMATCH', tokenHash, source);
    return { status: 'review_required', entitlementGranted: false, reviewRequired: true };
  }
  if (active && expiryEpoch <= now) {
    // Google remains authoritative about the purchase token; an elapsed expiry never grants access.
  }
  let orderStatus: 'active' | 'pending' | 'failed' | 'expired' | 'revoked' | 'review_required';
  let providerStatus = subscription.subscriptionState;
  if (forceRevoked) {
    orderStatus = 'revoked';
    providerStatus = 'SUBSCRIPTION_REVOKED_BY_RTDN';
  } else if (active) {
    orderStatus = expiryEpoch > now ? 'active' : 'expired';
  } else if (subscription.subscriptionState === 'SUBSCRIPTION_STATE_PENDING') {
    orderStatus = 'pending';
  } else if (subscription.subscriptionState === 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED') {
    orderStatus = 'failed';
  } else if (subscription.subscriptionState === 'SUBSCRIPTION_STATE_EXPIRED') {
    // An EXPIRED state with a future Play expiry is an early revoke/refund signal.
    // Without RTDN, this API re-check is the only server-side evidence available.
    orderStatus = expiryEpoch > now ? 'revoked' : 'expired';
  } else {
    orderStatus = 'review_required';
  }
  const transactionId = lineItem.latestOrderId || subscription.latestOrderId;
  const eventKey = await sha256(JSON.stringify([
    'google-play', order.id, tokenHash, subscription.subscriptionState, orderStatus,
    lineItem.productId, lineItem.basePlanId, expiryTime, startTime || '', transactionId || '',
    subscription.acknowledgementState, source,
  ]));
  const applied = await supabaseRest(env, '/rpc/apply_google_play_status', {
    method: 'POST', body: JSON.stringify({
      p_order_id: order.id,
      p_google_play_account_id: expectedAccountId,
      p_purchase_token_hash: tokenHash,
      p_product_id: lineItem.productId,
      p_base_plan_id: lineItem.basePlanId,
      p_order_status: orderStatus,
      p_provider_status: providerStatus,
      p_expiry_time: Number.isFinite(expiryEpoch) ? new Date(expiryEpoch).toISOString() : null,
      p_start_time: Number.isFinite(startEpoch) ? new Date(startEpoch).toISOString() : null,
      p_transaction_id: transactionId,
      p_acknowledgement_state: subscription.acknowledgementState,
      p_event_key: eventKey,
      p_source: source,
    }),
  });
  if (!applied.ok) throw new HttpError(503, 'Status Google Play belum dapat dicatat. Verifikasi dapat dicoba kembali.');
  const result = await applied.json() as GooglePlayApplyResult;
  if (orderStatus === 'active' && result.entitlementGranted === true
    && subscription.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING') {
    try { await acknowledgeGooglePlaySubscription(env, lineItem.productId, purchaseToken); }
    catch { throw new HttpError(503, 'Lisensi sudah diverifikasi; konfirmasi Google Play belum selesai. Periksa status kembali untuk mencoba ulang.'); }
  }
  return result;
}

async function loadGooglePlayOrderByAccountId(env: Env, accountId: string): Promise<WorkerBillingOrder | null> {
  if (!googlePlayValidation.accountIdPattern.test(accountId)) return null;
  const lookup = await supabaseRest(env, `/billing_orders?provider=eq.google_play&google_play_account_id=eq.${accountId}&select=id&limit=1`);
  if (!lookup.ok) throw new HttpError(503, 'Pesanan Google Play belum dapat dicocokkan.');
  const rows = await lookup.json() as Array<{ id: string }>;
  if (!rows[0] || !UUID.test(rows[0].id)) return null;
  return await loadWorkerBillingOrder(env, rows[0].id);
}

async function postGooglePlayVerify(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(request, env);
  if (!env.RATE_LIMIT) throw new HttpError(503, 'Verifikasi pembelian belum dapat digunakan.');
  const limited = await checkRateLimit(env, `payment:google-play:verify:${user.id}`, 30, 60);
  if (!limited.allowed) throw new HttpError(429, 'Verifikasi terlalu sering. Coba kembali sebentar lagi.');
  if (!googlePlayDeveloperApiConfigured(env)) throw new HttpError(503, 'Verifikasi Google Play Developer API belum dikonfigurasi.');
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) throw new HttpError(415, 'Format permintaan verifikasi tidak valid.');
  let raw: string;
  try { raw = await readBoundedRequestText(request, 8192); } catch { throw new HttpError(413, 'Permintaan verifikasi terlalu besar.'); }
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new HttpError(400, 'Permintaan verifikasi tidak valid.'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Permintaan verifikasi tidak valid.');
  const body = input as Record<string, unknown>;
  const orderId = body.orderId;
  const purchaseToken = body.purchaseToken;
  if ((orderId !== undefined && (typeof orderId !== 'string' || !UUID.test(orderId)))
    || typeof purchaseToken !== 'string' || !googlePlayValidation.purchaseTokenPattern.test(purchaseToken)) {
    throw new HttpError(400, 'Pesanan atau token Google Play tidak valid.');
  }
  const tokenHash = await sha256(purchaseToken);
  let order: WorkerBillingOrder | null = null;
  if (typeof orderId === 'string') {
    order = await loadWorkerBillingOrder(env, orderId);
    if (!order || order.ownerId !== user.id || order.provider !== 'google_play') throw new HttpError(404, 'Pesanan Google Play tidak ditemukan.');
  }
  let subscription;
  try { subscription = await getGooglePlaySubscription(env, purchaseToken); }
  catch { throw new HttpError(503, 'Transaksi belum dapat diverifikasi oleh Google Play. Coba kembali.'); }
  if (!subscription) throw new HttpError(404, 'Google Play tidak menemukan transaksi ini.');
  if (!order) {
    const accountId = subscription.obfuscatedExternalAccountId;
    if (!accountId || !googlePlayValidation.accountIdPattern.test(accountId)) throw new HttpError(404, 'Transaksi tidak terhubung dengan pesanan BukuTamu.');
    order = await loadGooglePlayOrderByAccountId(env, accountId);
    if (!order || order.ownerId !== user.id || order.provider !== 'google_play') throw new HttpError(404, 'Pesanan Google Play tidak ditemukan.');
  }
  const result = await applyVerifiedGooglePlayPurchase(env, order, purchaseToken, tokenHash, subscription, 'play_verification');
  if (result.reviewRequired) throw new HttpError(409, 'Detail pembelian tidak cocok dengan pesanan. Status ditahan untuk pemeriksaan dan kuota belum diaktifkan.');
  const ownOrder = await supabaseAsUser(env, user.token, '/rest/v1/rpc/get_my_billing_order', {
    method: 'POST', body: JSON.stringify({ p_order_id: order.id }),
  });
  if (!ownOrder.ok) throw new HttpError(503, 'Status pesanan belum dapat dimuat.');
  return respond(request, env, 200, { order: await ownOrder.json(), entitlementGranted: result.entitlementGranted === true });
}

async function postGooglePlayRtdn(request: Request, env: Env): Promise<Response> {
  if (!env.RATE_LIMIT) throw new HttpError(503, 'Penerimaan notifikasi Google Play belum tersedia.');
  const limited = await checkRateLimit(env, `payment:google-play:rtdn:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 120, 60);
  if (!limited.allowed) throw new HttpError(429, 'Terlalu banyak notifikasi Google Play.');
  if (!googlePlayRtdnConfigured(env)) throw new HttpError(503, 'Endpoint RTDN opsional belum dikonfigurasi.');
  if (!await verifyGooglePlayRtdnAuthorization(env, request.headers.get('Authorization'))) throw new HttpError(401, 'Notifikasi Pub/Sub tidak diizinkan.');
  let raw: string;
  try { raw = await readBoundedRequestText(request, 16_384); } catch { throw new HttpError(413, 'Notifikasi terlalu besar.'); }
  const notification = parseGooglePlayRtdn(raw);
  if (!notification) throw new HttpError(400, 'Notifikasi Google Play tidak valid.');
  if (notification.packageName !== googlePlayValidation.packageName) return respond(request, env, 200, { ok: true, ignored: true });
  if (notification.testNotification) return respond(request, env, 200, { ok: true, testNotification: true });
  if (!notification.purchaseToken || !notification.subscriptionId || notification.notificationType === null) {
    return respond(request, env, 200, { ok: true, ignored: true });
  }
  let subscription;
  try { subscription = await getGooglePlaySubscription(env, notification.purchaseToken); }
  catch { throw new HttpError(503, 'Status pembelian belum dapat dimuat dari Google Play; Pub/Sub dapat mencoba ulang.'); }
  if (!subscription) return respond(request, env, 200, { ok: true, ignored: true });
  const accountId = subscription.obfuscatedExternalAccountId;
  if (!accountId || !googlePlayValidation.accountIdPattern.test(accountId)) return respond(request, env, 200, { ok: true, ignored: true });
  const order = await loadGooglePlayOrderByAccountId(env, accountId);
  if (!order || order.provider !== 'google_play' || order.googlePlayAccountId !== accountId) return respond(request, env, 200, { ok: true, ignored: true });
  const tokenHash = await sha256(notification.purchaseToken);
  if (order.googlePlayProductId !== notification.subscriptionId) {
    await flagGooglePlayOrderReview(env, order, 'RTDN_PRODUCT_MISMATCH', tokenHash, 'play_rtdn');
    return respond(request, env, 200, { ok: true, reviewRequired: true, entitlementGranted: false });
  }
  const result = await applyVerifiedGooglePlayPurchase(
    env, order, notification.purchaseToken, tokenHash, subscription, 'play_rtdn', notification.notificationType === 12,
  );
  return respond(request, env, 200, {
    ok: true, status: result.status, reviewRequired: result.reviewRequired === true,
    entitlementGranted: result.entitlementGranted === true,
  });
}

async function postMidtransWebhook(request: Request, env: Env): Promise<Response> {
  if (!env.RATE_LIMIT) throw new HttpError(503, 'Penerimaan notifikasi pembayaran belum tersedia.');
  const limited = await checkRateLimit(env, `payment:midtrans:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 120, 60);
  if (!limited.allowed) throw new HttpError(429, 'Terlalu banyak notifikasi.');
  if (!paymentProviderRuntime(env).midtrans.configured) throw new HttpError(503, 'Verifikasi Midtrans belum dikonfigurasi.');
  let raw: string;
  try { raw = await readBoundedRequestText(request, 16_384); } catch { throw new HttpError(413, 'Notifikasi terlalu besar.'); }
  const notification = parseMidtransNotification(raw);
  if (!notification) throw new HttpError(400, 'Notifikasi Midtrans tidak valid.');
  if (!await verifyMidtransNotification(notification, env.MIDTRANS_SIGNATURE_SECRET_KEY, env.MIDTRANS_SIGNATURE_PREVIOUS_SECRET_KEY)) throw new HttpError(401, 'Tanda tangan notifikasi tidak valid.');
  const lookup = await supabaseRest(env, `/billing_orders?provider=eq.midtrans&external_order_id=eq.${encodeURIComponent(notification.orderId)}&select=id&limit=1`);
  if (!lookup.ok) throw new HttpError(503, 'Pesanan belum dapat dicocokkan.');
  const rows = await lookup.json() as Array<{ id: string }>;
  if (!rows[0]) return respond(request, env, 200, { ok: true, ignored: true });
  const order = await loadWorkerBillingOrder(env, rows[0].id);
  if (!order || order.provider !== 'midtrans' || order.externalOrderId !== notification.orderId) return respond(request, env, 200, { ok: true, ignored: true });
  let status;
  try { status = await getMidtransStatus(env, notification.orderId); }
  catch { throw new HttpError(503, 'Status transaksi belum dapat diverifikasi. Midtrans dapat mengirim ulang notifikasi.'); }
  if (!status) throw new HttpError(503, 'Status transaksi belum tersedia. Midtrans dapat mengirim ulang notifikasi.');
  if (!midtransOrderMatches(order, status)) {
    await flagMidtransOrderReview(env, order, status, 'notification');
    return respond(request, env, 202, { ok: true, reviewRequired: true, entitlementGranted: false });
  }
  const result = await applyVerifiedMidtransStatus(env, order, status, 'notification');
  return respond(request, env, 200, { ok: true, status: result.status, entitlementGranted: result.entitlementGranted === true });
}

async function postErrorReport(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!env.RATE_LIMIT || !env.SUPABASE_SERVICE_ROLE_KEY) return respond(request, env, 503, { error: 'Pelaporan belum dikonfigurasi.' });
  const limited = await checkRateLimit(env, `errors:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 30, 60);
  if (!limited.allowed) return respond(request, env, 429, { error: 'Batas pelaporan tercapai.' }, { 'Retry-After': String(limited.retryAfter) });
  let report: ErrorReportInput | null;
  try { report = await parseErrorReport(request); }
  catch (error) {
    if (error instanceof RangeError) return respond(request, env, 413, { error: 'Laporan terlalu besar.' });
    throw error;
  }
  if (!report) return respond(request, env, 400, { error: 'Laporan tidak valid.' });
  if (report.platform === 'android') {
    // Capacitor's HTTPS WebView origin is not a secret and is never treated as
    // authentication. This endpoint only accepts bounded, sanitized diagnostics.
    if (request.headers.get('Origin') !== 'https://localhost') return respond(request, env, 403, { error: 'Origin Android tidak diizinkan.' });
  } else if (!allowedOrigin(request, env)) {
    return respond(request, env, 403, { error: 'Origin pelapor tidak diizinkan.' });
  }
  const inserted = await supabaseRest(env, '/rpc/record_error_report', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
    p_fingerprint: report.fingerprint, p_error_name: report.errorName, p_message: report.message,
    p_stack: report.stack || '', p_route: report.route, p_platform: report.platform,
    p_source: report.source, p_app_version: report.appVersion,
  }) });
  if (!inserted.ok) return respond(request, env, 502, { error: 'Laporan belum dapat disimpan.' });
  ctx.waitUntil((async () => {
    const pending = await supabaseRest(env, '/error_reports?select=fingerprint,error_name,message,stack,route,platform,source,app_version,occurrences,last_seen_at,github_issue_number,github_issue_url&status=eq.open&github_issue_number=is.null&order=last_seen_at.desc&limit=5');
    if (!pending.ok) return;
    const reports = await pending.json() as Array<Record<string, unknown>>;
    for (const item of reports) await syncGithubIssue(env, item);
  })());
  return respond(request, env, 202, { ok: true, github: githubConfiguration(env) ? 'queued' : 'not_configured' });
}

interface ServiceHealth {
  operational: boolean;
  latencyMs: number;
}

async function healthProbe(check: () => Promise<boolean>): Promise<ServiceHealth> {
  const startedAt = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<boolean>((resolve) => { timeout = setTimeout(() => resolve(false), 4000); });
    const operational = await Promise.race([check(), deadline]);
    return { operational, latencyMs: Date.now() - startedAt };
  } catch {
    return { operational: false, latencyMs: Date.now() - startedAt };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

/** Detailed, read-only probes are admin-only to avoid unauthenticated service amplification. */
async function getPlatformHealth(request: Request, env: Env): Promise<Response> {
  await requirePlatformAdmin(request, env);
  const [postgres, auth, storage, config, rateLimit] = await Promise.all([
    healthProbe(async () => Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY)
      && (await supabaseRest(env, '/profiles?select=id&limit=1')).ok),
    healthProbe(async () => {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return false;
      const response = await fetch(`${supabaseBase(env)}/auth/v1/health`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY } });
      return response.ok;
    }),
    healthProbe(async () => {
      if (!env.BukuTamu) return false;
      await env.BukuTamu.list({ prefix: 'bukutamu/health-check/', limit: 1 });
      return true;
    }),
    healthProbe(async () => {
      if (!env.APP_CONFIG) return false;
      await env.APP_CONFIG.get('config:public');
      return true;
    }),
    healthProbe(async () => {
      if (!env.RATE_LIMIT) return false;
      await env.RATE_LIMIT.get('health:read-only-probe');
      return true;
    }),
  ]);
  const services = { postgres, auth, worker: { operational: true, latencyMs: 0 }, storage, config, rateLimit };
  return respond(request, env, 200, {
    ok: Object.values(services).every((service) => service.operational),
    checkedAt: new Date().toISOString(),
    services,
    bindings: { rateLimit: Boolean(env.RATE_LIMIT), config: Boolean(env.APP_CONFIG), r2: Boolean(env.BukuTamu) },
    reporting: { web: true, android: true, github: githubConfiguration(env) },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      const origin = allowedOrigin(request, env);
      if (!origin) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: {
        'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Idempotency-Key, Authorization', 'Access-Control-Max-Age': '86400', Vary: 'Origin',
      } });
    }
    if (request.headers.get('Origin') && !allowedOrigin(request, env)) return respond(request, env, 403, { error: 'Origin tidak diizinkan.' });
    try {
      if (url.pathname === '/api/health' && request.method === 'GET') return respond(request, env, 200, {
        check: 'bindings-only',
        ok: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.RATE_LIMIT && env.APP_CONFIG && env.BukuTamu),
        bindings: { rateLimit: Boolean(env.RATE_LIMIT), config: Boolean(env.APP_CONFIG), r2: Boolean(env.BukuTamu) },
        reporting: { web: true, android: true, github: githubConfiguration(env) },
      });
      if (url.pathname === '/api/errors' && request.method === 'POST') return await postErrorReport(request, env, ctx);
      if (url.pathname === '/api/webhooks/trakteer' && request.method === 'POST') return await postTrakteerWebhook(request, env);
      if (url.pathname === '/api/webhooks/midtrans' && request.method === 'POST') return await postMidtransWebhook(request, env);
      if (url.pathname === '/api/webhooks/google-play' && request.method === 'POST') return await postGooglePlayRtdn(request, env);
      if (url.pathname === '/api/payments/catalog' && request.method === 'GET') return await getPaymentCatalog(request, env);
      if (url.pathname === '/api/payments/midtrans/checkout' && request.method === 'POST') return await postMidtransCheckout(request, env);
      if (url.pathname === '/api/payments/google-play/checkout' && request.method === 'POST') return await postGooglePlayCheckout(request, env);
      if (url.pathname === '/api/payments/google-play/verify' && request.method === 'POST') return await postGooglePlayVerify(request, env);
      const paymentOrderMatch = url.pathname.match(/^\/api\/payments\/orders\/([0-9a-f-]+)$/i);
      if (paymentOrderMatch && request.method === 'GET') return await getUserBillingOrder(request, env, paymentOrderMatch[1]);
      if (url.pathname === '/api/platform/health' && request.method === 'GET') return await getPlatformHealth(request, env);
      if (url.pathname === '/api/platform/payments' && request.method === 'GET') return await getPaymentProviders(request, env);
      if (url.pathname === '/api/platform/payments' && request.method === 'PUT') return await setPaymentProvider(request, env);
      const eventMatch = url.pathname.match(/^\/api\/public\/events\/([a-z0-9-]+)$/);
      if (eventMatch && request.method === 'GET') return await getPublicEvent(request, env, eventMatch[1]);
      if (url.pathname === '/api/public/guests' && request.method === 'POST') return await postPublicGuest(request, env);
      if (url.pathname === '/api/guest-quota/reservations' && request.method === 'POST') return await postGuestQuotaReservation(request, env);
      if (url.pathname === '/api/sync/guests' && request.method === 'POST') return await postStaffGuest(request, env);
      const platformEventMatch = url.pathname.match(/^\/api\/platform\/events\/([0-9a-f-]+)$/i);
      if (platformEventMatch && request.method === 'DELETE') return await deletePlatformEvent(request, env, platformEventMatch[1]);
      if (url.pathname === '/api/platform/purge' && request.method === 'POST') return await runPlatformPurge(request, env);
      if (url.pathname.startsWith('/api/public/media/') && request.method === 'GET') return await getPublicMedia(request, env, decodeURIComponent(url.pathname.slice('/api/public/media/'.length)));
      if (url.pathname.startsWith('/api/media/') && request.method === 'GET') return await getPrivateMedia(request, env, decodeURIComponent(url.pathname.slice('/api/media/'.length)));
      const uploadMatch = url.pathname.match(/^\/api\/media\/events\/([0-9a-f-]+)\/(cover|profiles\/[0-9a-f-]+)$/i);
      if (uploadMatch && request.method === 'POST') return await uploadMedia(request, env, uploadMatch[1], uploadMatch[2]);
      if (url.pathname === '/api/media' && request.method === 'DELETE') return await deleteMedia(request, env);
      return respond(request, env, 404, { error: 'Endpoint tidak ditemukan.' });
    } catch (error) {
      if (error instanceof HttpError) return respond(request, env, error.status, { error: error.message });
      return respond(request, env, 500, { error: 'Layanan sedang mengalami kendala. Silakan coba kembali.' });
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(purgeDueAccounts(env));
  },
} satisfies ExportedHandler<Env>;
