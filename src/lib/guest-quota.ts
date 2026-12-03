import { db, getDeviceId } from './db';
import { workerApiFetch } from './supabase';

interface LocalQuotaReservation {
  reservationId: string;
  reservedUnits: number;
  remainingUnits: number;
}

interface LocalQuotaState {
  deviceId: string;
  pendingRequestKey?: string;
  reservations: LocalQuotaReservation[];
}

export interface GuestQuotaClaim {
  deviceId: string;
  reservationId?: string;
  quotaExhausted?: boolean;
}

function metaKey(ownerId: string, eventId: string, deviceId: string): string {
  return `guest-quota-reservations:${ownerId}:${eventId}:${deviceId}`;
}

function parseState(raw: string | undefined, deviceId: string): LocalQuotaState {
  if (!raw) return { deviceId, reservations: [] };
  try {
    const value = JSON.parse(raw) as Partial<LocalQuotaState>;
    const reservations = Array.isArray(value.reservations) ? value.reservations.filter((item): item is LocalQuotaReservation =>
      Boolean(item && typeof item.reservationId === 'string' && /^[0-9a-f-]{36}$/i.test(item.reservationId)
        && Number.isInteger(item.reservedUnits) && item.reservedUnits > 0
        && Number.isInteger(item.remainingUnits) && item.remainingUnits >= 0 && item.remainingUnits <= item.reservedUnits)) : [];
    return {
      deviceId,
      pendingRequestKey: typeof value.pendingRequestKey === 'string' && /^[0-9a-f-]{36}$/i.test(value.pendingRequestKey) ? value.pendingRequestKey : undefined,
      reservations,
    };
  } catch { return { deviceId, reservations: [] }; }
}

async function claimFromLocal(ownerId: string, eventId: string, deviceId: string, units: number): Promise<string | undefined> {
  return db.transaction('rw', [db.meta], async () => {
    const key = metaKey(ownerId, eventId, deviceId);
    const meta = await db.meta.get(key);
    const state = parseState(meta?.value, deviceId);
    const reservation = state.reservations.find((item) => item.remainingUnits >= units);
    if (!reservation) return undefined;
    reservation.remainingUnits -= units;
    await db.meta.put({ key, value: JSON.stringify(state) });
    return reservation.reservationId;
  });
}

async function getPendingRequestKey(ownerId: string, eventId: string, deviceId: string): Promise<string> {
  return db.transaction('rw', [db.meta], async () => {
    const key = metaKey(ownerId, eventId, deviceId);
    const meta = await db.meta.get(key);
    const state = parseState(meta?.value, deviceId);
    state.pendingRequestKey ||= crypto.randomUUID();
    await db.meta.put({ key, value: JSON.stringify(state) });
    return state.pendingRequestKey;
  });
}

/**
 * Claim an allocation already issued to this device, or request one from the Worker.
 * A stable request key survives lost responses so an ambiguous network retry cannot
 * reserve the same capacity twice. Captures must still be stored locally if no claim
 * is available; synchronization will request an atomic server allocation later.
 */
export async function claimGuestQuotaReservation(
  ownerId: string, eventId: string, units: number, online = navigator.onLine,
): Promise<GuestQuotaClaim> {
  const deviceId = getDeviceId();
  const existing = await claimFromLocal(ownerId, eventId, deviceId, units);
  if (existing) return { deviceId, reservationId: existing };
  if (!online) return { deviceId };

  const requestKey = await getPendingRequestKey(ownerId, eventId, deviceId);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  let response: Response;
  try {
    response = await workerApiFetch('/guest-quota/reservations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ eventId, deviceId, requestKey, units: Math.max(10, units) }),
    });
  } catch { return { deviceId }; }
  finally { clearTimeout(timeout); }

  if (!response.ok) {
    const body = await response.json().catch(() => null) as { code?: string } | null;
    return { deviceId, quotaExhausted: body?.code === 'GUEST_QUOTA_EXHAUSTED' };
  }
  const allocation = await response.json().catch(() => null) as { reservationId?: string; units?: number; remainingUnits?: number } | null;
  if (!allocation?.reservationId || !/^[0-9a-f-]{36}$/i.test(allocation.reservationId)
    || !Number.isInteger(allocation.units) || Number(allocation.units) < 1) return { deviceId };
  const reservedUnits = Number(allocation.units);
  const remainingUnits = Number.isInteger(allocation.remainingUnits)
    ? Math.max(0, Math.min(reservedUnits, Number(allocation.remainingUnits))) : reservedUnits;
  const key = metaKey(ownerId, eventId, deviceId);
  const claimed = await db.transaction('rw', [db.meta], async () => {
    const currentMeta = await db.meta.get(key);
    const state = parseState(currentMeta?.value, deviceId);
    if (!state.reservations.some((item) => item.reservationId === allocation.reservationId)) {
      state.reservations.push({ reservationId: allocation.reservationId!, reservedUnits, remainingUnits });
    }
    if (state.pendingRequestKey === requestKey) state.pendingRequestKey = undefined;
    const reservation = state.reservations.find((item) => item.remainingUnits >= units);
    if (!reservation) {
      await db.meta.put({ key, value: JSON.stringify(state) });
      return undefined;
    }
    reservation.remainingUnits -= units;
    await db.meta.put({ key, value: JSON.stringify(state) });
    return reservation.reservationId;
  });
  return { deviceId, reservationId: claimed, quotaExhausted: !claimed && remainingUnits < units };
}

/** Restore an unused local claim when queue creation fails or an unsynced row is discarded. */
export async function restoreGuestQuotaClaim(
  ownerId: string, eventId: string, deviceId: string, reservationId: string | undefined, units: number,
): Promise<void> {
  if (!reservationId || !Number.isInteger(units) || units < 1) return;
  await db.transaction('rw', [db.meta], async () => {
    const key = metaKey(ownerId, eventId, deviceId);
    const meta = await db.meta.get(key);
    const state = parseState(meta?.value, deviceId);
    const reservation = state.reservations.find((item) => item.reservationId === reservationId);
    if (!reservation) return;
    reservation.remainingUnits = Math.min(reservation.reservedUnits, reservation.remainingUnits + units);
    await db.meta.put({ key, value: JSON.stringify(state) });
  });
}
