import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clearAccountLocalData, db, prepareAccountSwitch, reconcileRemoteCache } from '../lib/db';
import { DEMO_EVENTS, DEMO_GUESTS, DEMO_STAFF, DEMO_USER } from '../lib/demo-data';
import { deleteMediaOnWorker, resolveEventMedia, uploadMediaToR2 } from '../lib/media';
import { getNativePersistenceStatus, initializeNativePersistence, persistNativeSnapshotNow, scheduleNativeSnapshot } from '../lib/native-sqlite';
import { collectSyncedOutbox } from '../lib/offline-recovery';
import { fetchAllGuestRows } from '../lib/guest-pagination';
import { canCreateEvents, deriveEventPermissions, type EventPermissions } from '../lib/permissions';
import { getSyncFailureNotificationsEnabled } from '../lib/preferences';
import { stopPlatformPreview } from '../lib/platform-access';
import { DEFAULT_FEATURE_FLAGS, FREE_ENTITLEMENT, normalizeEntitlement, normalizeFeatureFlags, parseCachedEntitlement, type Entitlement, type FeatureFlags } from '../lib/entitlement';
import { canApplyTheme, getDefaultTheme, getTheme, resolveEventTheme } from '../lib/themes';
import { isSupabaseConfigured, mapGuestRow, pushOutboxItem, supabase } from '../lib/supabase';
import { queueGuest, syncPending, type SyncResult } from '../lib/sync';
import { slugify } from '../lib/validation';
import type { AppUser, AuditLog, EventItem, EventType, GuestDraft, GuestEntry, StaffMember } from '../types';

export interface CreateEventInput {
  name: string;
  type: EventType;
  organizer: string;
  startsAt: string;
  location: string;
  description: string;
  selfServiceEnabled: boolean;
  photoMediaId?: string;
  photoUrl?: string;
  profiles: Array<{ name: string; roleLabel: string; photoMediaId?: string; photoUrl?: string }>;
}

export interface ToastMessage {
  id: number;
  title: string;
  description?: string;
  tone: 'success' | 'error' | 'info';
}

interface AppContextValue {
  user: AppUser | null;
  loading: boolean;
  isDemo: boolean;
  isOnline: boolean;
  syncing: boolean;
  events: EventItem[];
  guests: GuestEntry[];
  staff: StaffMember[];
  selectedEvent: EventItem | null;
  selectedEventId: string | null;
  entitlement: Entitlement;
  features: FeatureFlags;
  setSelectedEventId: (id: string) => void;
  applyEventTheme: (eventId: string, themeId: string) => Promise<void>;
  canCreateEvent: boolean;
  eventCreationBlockedReason: string | null;
  ownedEventCount: number;
  eventLimit: number | null;
  getEventPermissions: (eventId?: string) => EventPermissions;
  addGuest: (draft: GuestDraft) => Promise<GuestEntry>;
  updateGuest: (id: string, changes: Partial<GuestEntry>) => Promise<void>;
  deleteGuest: (id: string) => Promise<void>;
  addEvent: (input: CreateEventInput) => Promise<void>;
  updateEvent: (id: string, changes: Partial<EventItem>) => Promise<void>;
  changeEventPhoto: (id: string, mediaId?: string) => Promise<void>;
  inviteStaff: (eventId: string, name: string, email: string, options?: { role: StaffMember['role']; canManageGuests: boolean; canExport: boolean }) => Promise<void>;
  revokeStaff: (id: string) => Promise<void>;
  syncNow: () => Promise<void>;
  refreshData: () => Promise<void>;
  refreshLocalData: () => Promise<void>;
  notify: (title: string, description?: string, tone?: ToastMessage['tone']) => void;
  toasts: ToastMessage[];
  dismissToast: (id: number) => void;
  logout: () => Promise<void>;
  loginDemo: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function mapEventRow(row: any, accountId: string, premiumAllowed: boolean, serverThemeId?: string): EventItem {
  return {
    id: row.id,
    ownerId: accountId,
    isOwnEvent: row.owner_id === accountId,
    name: row.name,
    type: row.event_type,
    organizer: row.organizer || '',
    startsAt: row.starts_at,
    endsAt: row.ends_at || undefined,
    location: row.location || '',
    description: row.description || '',
    publicSlug: row.public_slug,
    status: row.status,
    selfServiceEnabled: row.self_service_enabled,
    requestedThemeId: row.theme_id || undefined,
    themeId: serverThemeId ? resolveEventTheme(serverThemeId, row.event_type, true).id : resolveEventTheme(row.theme_id, row.event_type, premiumAllowed).id,
    photoUrl: row.photo_path || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    profiles: (row.event_profiles || []).map((profile: any) => ({
      id: profile.id,
      eventId: row.id,
      name: profile.name,
      roleLabel: profile.role_label,
      photoUrl: profile.photo_path || undefined,
      showOnPublicPage: profile.show_on_public_page,
      position: profile.position,
    })),
  };
}

async function seedDemoData(): Promise<void> {
  const seeded = await db.meta.get('demo.seeded.v1');
  if (seeded) return;
  await db.transaction('rw', [db.events, db.guests, db.staff, db.meta], async () => {
    await db.events.bulkPut(DEMO_EVENTS);
    await db.guests.bulkPut(DEMO_GUESTS);
    await db.staff.bulkPut(DEMO_STAFF);
    await db.meta.put({ key: 'demo.seeded.v1', value: new Date().toISOString() });
  });
}

export function AppProvider({ children }: { children: ReactNode }) {
  const isDemo = !isSupabaseConfigured;
  const [user, setUser] = useState<AppUser | null>(isDemo && sessionStorage.getItem('demo.logged-out') !== '1' ? DEMO_USER : null);
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [guests, setGuests] = useState<GuestEntry[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [selectedEventId, setSelectedEventIdState] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [entitlement, setEntitlement] = useState<Entitlement>(FREE_ENTITLEMENT);
  const [features, setFeatures] = useState<FeatureFlags>(DEFAULT_FEATURE_FLAGS);
  const entitlementRef = useRef<Entitlement>(FREE_ENTITLEMENT);
  entitlementRef.current = entitlement;
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastCounter = useRef(0);
  const userRef = useRef(user);
  userRef.current = user;

  const notify = useCallback((title: string, description?: string, tone: ToastMessage['tone'] = 'success') => {
    const id = ++toastCounter.current;
    setToasts((current) => [...current, { id, title, description, tone }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 5000);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notifyBackgroundFailure = useCallback((accountId: string, result: SyncResult) => {
    if (result.failed > 0 && getSyncFailureNotificationsEnabled(accountId)) {
      notify('Pengiriman latar belakang belum berhasil', `${result.failed} perubahan tetap tersimpan di perangkat. Buka Offline & sinkronisasi untuk mencoba kembali.`, 'error');
    }
  }, [notify]);

  const loadEntitlement = useCallback(async (accountId: string): Promise<Entitlement> => {
    if (isDemo || !supabase) {
      entitlementRef.current = FREE_ENTITLEMENT;
      setEntitlement(FREE_ENTITLEMENT);
      setFeatures(DEFAULT_FEATURE_FLAGS);
      return FREE_ENTITLEMENT;
    }
    const [cachedEntitlement, cachedFeatures] = await Promise.all([
      db.meta.get(`entitlement:${accountId}`), db.meta.get(`features:${accountId}`),
    ]);
    let effective = parseCachedEntitlement(cachedEntitlement?.value) || { ...FREE_ENTITLEMENT, source: 'cache' as const };
    entitlementRef.current = effective;
    setEntitlement(effective);
    if (cachedFeatures?.value) {
      try { setFeatures(normalizeFeatureFlags(JSON.parse(cachedFeatures.value))); } catch { setFeatures(DEFAULT_FEATURE_FLAGS); }
    }
    if (navigator.onLine) {
      const [entitlementResult, featureResult] = await Promise.all([
        supabase.rpc('get_my_entitlement'), supabase.rpc('get_my_feature_flags'),
      ]);
      if (!entitlementResult.error) {
        effective = normalizeEntitlement(entitlementResult.data, 'server');
        entitlementRef.current = effective;
        setEntitlement(effective);
        await db.meta.put({ key: `entitlement:${accountId}`, value: JSON.stringify(effective) });
      }
      if (!featureResult.error) {
        const flags = normalizeFeatureFlags(featureResult.data);
        setFeatures(flags);
        await db.meta.put({ key: `features:${accountId}`, value: JSON.stringify(flags) });
      }
    }
    return effective;
  }, [isDemo]);

  const loadLocal = useCallback(async (accountId: string) => {
    // Confirmed queue envelopes are retained for seven days, then collected.
    // Guest rows and every unsent envelope remain untouched.
    await collectSyncedOutbox(accountId);
    const [localEvents, localGuests, eventIds] = await Promise.all([
      db.events.where('ownerId').equals(accountId).sortBy('startsAt'),
      db.guests.where('ownerId').equals(accountId).toArray(),
      db.events.where('ownerId').equals(accountId).primaryKeys(),
    ]);
    const localStaff = (await db.staff.toArray()).filter((member) => eventIds.includes(member.eventId));
    for (const event of localEvents) {
      event.requestedThemeId = event.requestedThemeId || event.themeId || getDefaultTheme(event.type).id;
      event.themeId = event.isOwnEvent
        ? resolveEventTheme(event.requestedThemeId, event.type, entitlementRef.current.premium).id
        : resolveEventTheme(event.themeId, event.type, true).id;
    }
    localEvents.sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime());
    localGuests.sort((a, b) => new Date(b.arrivedAt).getTime() - new Date(a.arrivedAt).getTime());
    await resolveEventMedia(localEvents, isDemo ? null : supabase);
    setEvents(localEvents);
    setGuests(localGuests);
    setStaff(localStaff);
    setSelectedEventIdState((current) => {
      if (current && localEvents.some((event) => event.id === current)) return current;
      const saved = localStorage.getItem(`bukutamu.selected-event.${accountId}`);
      if (saved && localEvents.some((event) => event.id === saved)) return saved;
      const active = localEvents.filter((event) => event.status === 'active');
      const now = Date.now();
      const currentOrRecent = active.filter((event) => new Date(event.startsAt).getTime() <= now)
        .sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime())[0];
      const nextUpcoming = active.filter((event) => new Date(event.startsAt).getTime() > now)
        .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())[0];
      return (currentOrRecent || nextUpcoming || localEvents[0])?.id || null;
    });
    scheduleNativeSnapshot();
  }, [isDemo]);

  const refreshData = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    const client = supabase;
    if (isDemo || !client || !navigator.onLine) {
      await loadLocal(currentUser.id);
      return;
    }
    const currentEntitlement = await loadEntitlement(currentUser.id);
    try {
      const guestRowsPromise = fetchAllGuestRows<any>(async (afterId, pageSize) => {
        let query = client.from('guests').select('*');
        if (afterId) query = query.gt('id', afterId);
        const { data, error } = await query.order('id', { ascending: true }).limit(pageSize);
        if (error) throw error;
        return data || [];
      });
      // A rejected page aborts the whole refresh before any destructive cache
      // reconciliation. UUID keysets avoid offset shifts during concurrent writes.
      const [{ data: eventRows, error: eventError }, guestRows, { data: staffRows, error: staffError }, { data: serverThemes }] = await Promise.all([
        client.from('events').select('*, event_profiles(*)').order('starts_at', { ascending: false }),
        guestRowsPromise,
        client.from('event_staff').select('*'),
        client.rpc('get_accessible_event_themes'),
      ]);
      if (eventError) throw eventError;
      if (staffError) throw staffError;
      const remoteEvents = (eventRows || []).map((row) => mapEventRow(row, currentUser.id, currentEntitlement.premium,
        (serverThemes || []).find((item: any) => item.event_id === row.id)?.theme_id));
      const remoteGuests = (guestRows || []).map((row) => mapGuestRow(row, currentUser.id));
      const cachedEvents = await db.events.where('ownerId').equals(currentUser.id).toArray();
      for (const remoteEvent of remoteEvents) {
        const cached = cachedEvents.find((item) => item.id === remoteEvent.id);
        remoteEvent.photoMediaId = cached?.photoMediaId;
        for (const profile of remoteEvent.profiles) profile.photoMediaId = cached?.profiles.find((item) => item.id === profile.id)?.photoMediaId;
      }
      const remoteStaff: StaffMember[] = (staffRows || []).map((row: any) => ({
        id: row.id, eventId: row.event_id, userId: row.user_id || undefined,
        name: row.display_name || row.invited_email, email: row.invited_email,
        role: row.role, status: row.status, canManageGuests: row.can_manage_guests,
        canExport: row.can_export, invitedAt: row.invited_at,
      }));
      if (currentUser.role !== 'platform_admin') {
        const ownsEvent = (eventRows || []).some((row) => row.owner_id === currentUser.id);
        const onlyStaff = !ownsEvent && remoteStaff.some((member) => member.userId === currentUser.id && member.status === 'active');
        const nextRole: AppUser['role'] = onlyStaff ? 'staff' : 'owner';
        if (currentUser.role !== nextRole) {
          const updatedUser = { ...currentUser, role: nextRole };
          userRef.current = updatedUser;
          setUser(updatedUser);
        }
      }
      const reconciliation = await reconcileRemoteCache(
        currentUser.id,
        remoteEvents,
        remoteGuests,
        remoteStaff,
        true,
      );
      if (reconciliation.removedEvents > 0) {
        notify(
          'Akses lokal diperbarui',
          `${reconciliation.removedEvents} acara tidak lagi tersedia.${reconciliation.quarantinedItems ? ` ${reconciliation.quarantinedItems} antrean belum terkirim disimpan untuk pemulihan.` : ''}`,
          'info',
        );
      }
      await loadLocal(currentUser.id);
    } catch (error) {
      notify('Data online belum dapat dimuat', error instanceof Error ? error.message : 'Menampilkan data lokal yang tersedia.', 'error');
      await loadLocal(currentUser.id);
    }
  }, [isDemo, loadEntitlement, loadLocal, notify]);

  useEffect(() => {
    let mounted = true;
    const initialize = async () => {
      await initializeNativePersistence();
      if (isDemo) {
        await seedDemoData();
        if (userRef.current) await loadLocal(userRef.current.id);
        if (mounted) setLoading(false);
        return;
      }
      if (!supabase) return;
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) {
        const authUser = data.session.user;
        const { data: profile } = await supabase.from('profiles').select('*').eq('id', authUser.id).single();
        const { data: deletion } = await supabase.from('account_deletions').select('requested_at, purge_after, status').eq('user_id', authUser.id).eq('status', 'scheduled').maybeSingle();
        const appUser: AppUser = {
          id: authUser.id,
          name: profile?.full_name || authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'Pengguna',
          email: authUser.email || '',
          initials: (profile?.full_name || authUser.email || 'P').split(' ').map((word: string) => word[0]).slice(0, 2).join('').toUpperCase(),
          role: profile?.is_platform_admin ? 'platform_admin' : 'owner',
          accountStatus: profile?.account_status || 'suspended',
          deletionRequestedAt: deletion?.requested_at,
          purgeAfter: deletion?.purge_after,
        };
        const previousAccount = await db.meta.get('active-account-id');
        if (previousAccount && previousAccount.value !== appUser.id) {
          const accountSwitch = await prepareAccountSwitch(previousAccount.value, appUser.id);
          if (accountSwitch.preservedPending > 0) {
            notify(
              'Antrean akun sebelumnya dipertahankan',
              `${accountSwitch.preservedPending} perubahan belum terkirim tidak dihapus dan tidak ditampilkan pada akun ini.`,
              'info',
            );
          }
        }
        await db.meta.put({ key: 'active-account-id', value: appUser.id });
        if (mounted) setUser(appUser);
        userRef.current = appUser;
        if (appUser.role === 'platform_admin') {
          // The platform portal is not a tenant workspace; never bulk-load tenant rows here.
          await reconcileRemoteCache(appUser.id, [], [], [], true);
          if (mounted) setLoading(false);
          return;
        }
        await loadEntitlement(appUser.id);
        if (appUser.accountStatus !== 'suspended') await supabase.rpc('accept_pending_invitations');
        await loadLocal(appUser.id);
        if (mounted) setLoading(false);
        if (appUser.accountStatus !== 'suspended') {
          const initialSync = await syncPending(appUser.id, pushOutboxItem, navigator.onLine);
          notifyBackgroundFailure(appUser.id, initialSync);
          await refreshData();
        }
      } else if (mounted) setLoading(false);
    };
    void initialize();
    return () => { mounted = false; };
    // Initialization must run once; auth changes use a full navigation after sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const online = () => {
      setIsOnline(true);
      const currentUser = userRef.current;
      if (!isDemo && currentUser && currentUser.accountStatus !== 'suspended') {
        void syncPending(currentUser.id, pushOutboxItem, true).then((result) => {
          notifyBackgroundFailure(currentUser.id, result);
          return refreshData();
        });
      }
    };
    const offline = () => setIsOnline(false);
    const nativeWarning = () => notify('Pemulihan SQLite perlu diperiksa', getNativePersistenceStatus().error, 'error');
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    window.addEventListener('bukutamu:native-persistence-error', nativeWarning);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      window.removeEventListener('bukutamu:native-persistence-error', nativeWarning);
    };
  }, [isDemo, notify, notifyBackgroundFailure, refreshData]);

  const setSelectedEventId = useCallback((id: string) => {
    setSelectedEventIdState(id);
    if (userRef.current) localStorage.setItem(`bukutamu.selected-event.${userRef.current.id}`, id);
  }, []);

  const refreshLocalData = useCallback(async () => {
    const currentUser = userRef.current;
    if (currentUser) await loadLocal(currentUser.id);
  }, [loadLocal]);

  const syncNow = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser || syncing) return;
    if (currentUser.accountStatus === 'suspended') {
      notify('Akun sedang nonaktif', 'Sinkronisasi diblokir. Simpan catatan perangkat dan minta admin memulihkan akun sebelum tenggat.', 'error');
      return;
    }
    setSyncing(true);
    try {
      if (isDemo) {
        const pending = await db.outbox.where('ownerId').equals(currentUser.id).and((item) => item.status !== 'SYNCED').toArray();
        await db.transaction('rw', [db.outbox, db.guests], async () => {
          for (const item of pending) {
            await db.outbox.update(item.id, { status: 'SYNCED', updatedAt: new Date().toISOString() });
            await db.guests.update(item.payload.id, { syncStatus: 'SYNCED' });
          }
        });
        notify('Data lokal sudah diperbarui', 'Mode pratinjau tidak mengirim data ke server.', 'info');
      } else {
        const result = await syncPending(currentUser.id, pushOutboxItem, isOnline, true);
        if (result.skippedOffline) notify('Anda sedang offline', 'Data tetap aman di perangkat dan akan dikirim saat koneksi pulih.', 'info');
        else if (result.failed) notify('Sebagian data belum terkirim', `${result.synced} berhasil, ${result.failed} perlu dicoba kembali.`, 'error');
        else notify('Sinkronisasi selesai', `${result.synced} perubahan dikonfirmasi server.`);
        await refreshData();
      }
      await loadLocal(currentUser.id);
    } finally {
      setSyncing(false);
    }
  }, [isDemo, isOnline, loadLocal, notify, refreshData, syncing]);

  const assertEventPermission = useCallback((eventId: string, permission: keyof EventPermissions) => {
    const currentUser = userRef.current;
    if (!isDemo && currentUser?.accountStatus === 'suspended') throw new Error('Akun nonaktif tidak dapat mengubah data. Minta pemulihan sebelum tenggat penghapusan.');
    const event = events.find((item) => item.id === eventId);
    if (!currentUser || !deriveEventPermissions(event, currentUser, staff, isDemo)[permission]) {
      throw new Error('Peran Anda tidak mengizinkan tindakan ini pada acara tersebut.');
    }
  }, [events, isDemo, staff]);

  const addGuest = useCallback(async (draft: GuestDraft) => {
    const currentUser = userRef.current;
    if (!currentUser) throw new Error('Sesi tidak tersedia.');
    assertEventPermission(draft.eventId, 'manageGuests');
    const entry = await queueGuest(draft, currentUser, currentUser.id, { reserveQuota: !isDemo, online: navigator.onLine });
    await db.auditLogs.add({
      id: crypto.randomUUID(), ownerId: currentUser.id, eventId: entry.eventId,
      actorId: currentUser.id, actorName: currentUser.name, action: 'guest.created',
      entityType: 'guest', entityId: entry.id, summary: `Mencatat ${entry.guestName} (${entry.attendeeCount} orang)`,
      createdAt: new Date().toISOString(),
    } satisfies AuditLog);
    await loadLocal(currentUser.id);
    if (isDemo) {
      await db.outbox.where('eventId').equals(entry.eventId).and((item) => item.payload.id === entry.id)
        .modify({ status: 'SYNCED', updatedAt: new Date().toISOString() });
      await db.guests.update(entry.id, { syncStatus: 'SYNCED' });
      await loadLocal(currentUser.id);
    } else if (navigator.onLine) {
      void syncPending(currentUser.id, pushOutboxItem).then((result) => {
        notifyBackgroundFailure(currentUser.id, result);
        return loadLocal(currentUser.id);
      });
    }
    return entry;
  }, [assertEventPermission, isDemo, loadLocal, notifyBackgroundFailure]);

  const updateGuest = useCallback(async (id: string, changes: Partial<GuestEntry>) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    const existing = await db.guests.get(id);
    if (!existing || existing.ownerId !== currentUser.id) throw new Error('Catatan tidak tersedia pada akun ini.');
    assertEventPermission(existing.eventId, 'manageGuests');
    if (!isDemo && supabase) {
      if (!navigator.onLine) throw new Error('Penyuntingan online memerlukan koneksi. Data asli tidak ditimpa secara diam-diam.');
      const { error } = await supabase.from('guests').update({
        guest_name: changes.guestName, origin: changes.origin, visit_purpose: changes.visitPurpose || null, attendee_count: changes.attendeeCount,
        whatsapp: changes.whatsapp || null, wishes: changes.wishes || null, staff_notes: changes.staffNotes || null,
      }).eq('id', id);
      if (error) throw new Error(error.message);
    }
    await db.guests.update(id, { ...changes, syncStatus: isDemo ? 'SYNCED' : 'SYNCED' });
    await loadLocal(currentUser.id);
  }, [assertEventPermission, isDemo, loadLocal]);

  const deleteGuest = useCallback(async (id: string) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    const existing = await db.guests.get(id);
    if (!existing || existing.ownerId !== currentUser.id) throw new Error('Catatan tidak tersedia pada akun ini.');
    assertEventPermission(existing.eventId, 'manageGuests');
    if (!isDemo && supabase) {
      if (!navigator.onLine) throw new Error('Penghapusan online memerlukan koneksi.');
      const { error } = await supabase.from('guests').delete().eq('id', id);
      if (error) throw new Error(error.message);
    }
    await db.guests.delete(id);
    await db.outbox.where('eventId').anyOf(events.map((event) => event.id)).and((item) => item.payload.id === id).delete();
    await loadLocal(currentUser.id);
    notify('Catatan tamu dihapus', 'Tindakan ini telah dicatat pada riwayat lokal.', 'info');
  }, [assertEventPermission, events, isDemo, loadLocal, notify]);

  const ownedEventCount = useMemo(() => events.filter((event) => event.isOwnEvent).length, [events]);
  const eventLimit = isDemo ? null : (entitlement.eventLimit ?? null);
  const eventCreationBlockedReason = useMemo(() => {
    if (!user) return 'Masuk ke akun untuk membuat buku tamu.';
    if (!canCreateEvents(user, isDemo) || (!isDemo && features.event_creation === false)) return 'Pembuatan acara tidak tersedia untuk akun atau konfigurasi saat ini.';
    if (eventLimit !== null && ownedEventCount >= eventLimit) return `Batas khusus ${eventLimit} acara pada akun ini telah tercapai. Hubungi Super Admin untuk meninjau pengaturan; acara lama tetap aman.`;
    return null;
  }, [eventLimit, features.event_creation, isDemo, ownedEventCount, user]);
  const canCreateEvent = eventCreationBlockedReason === null;

  const addEvent = useCallback(async (input: CreateEventInput) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    if (eventCreationBlockedReason) throw new Error(eventCreationBlockedReason);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    let publicSlug = slugify(input.name) || `acara-${id.slice(0, 8)}`;
    if (events.some((event) => event.publicSlug === publicSlug)) publicSlug = `${publicSlug}-${id.slice(0, 6)}`;
    const event: EventItem = {
      ...input, id, ownerId: currentUser.id, isOwnEvent: true, publicSlug, status: 'active', createdAt: now, updatedAt: now,
      themeId: getDefaultTheme(input.type).id, requestedThemeId: getDefaultTheme(input.type).id,
      profiles: input.profiles.filter((profile) => profile.name.trim()).map((profile, position) => ({
        ...profile, id: crypto.randomUUID(), eventId: id, showOnPublicPage: true, position,
      })),
    };
    if (!isDemo && supabase) {
      if (!navigator.onLine) throw new Error('Pembuatan acara online memerlukan koneksi. Tidak ada perubahan yang dianggap tersimpan di server.');
      const { error } = await supabase.rpc('create_owned_event', {
        p_id: id, p_name: event.name, p_event_type: event.type, p_organizer: event.organizer,
        p_starts_at: event.startsAt, p_location: event.location, p_description: event.description,
        p_public_slug: event.publicSlug, p_self_service_enabled: event.selfServiceEnabled, p_theme_id: event.requestedThemeId,
      });
      if (error?.message.includes('ACCOUNT_EVENT_LIMIT_REACHED')) {
        throw new Error('Batas khusus jumlah acara pada akun ini telah tercapai. Hubungi Super Admin untuk meninjau pengaturan; acara lama tetap aman.');
      }
      if (error?.message.includes('FREE_EVENT_LIMIT_REACHED')) {
        throw new Error('Server yang terhubung masih menolak acara berdasarkan batas Free lama. Jumlah acara bukan batas paket yang disepakati; backend perlu diselaraskan. Acara yang sudah ada tetap aman.');
      }
      if (error) throw new Error(error.message);
      const uploadedPaths: string[] = [];
      try {
        if (event.photoMediaId) {
          const media = await uploadMediaToR2(supabase, id, event.photoMediaId, { kind: 'cover' });
          uploadedPaths.push(media.path);
          event.photoUrl = media.path;
        }
        if (event.profiles.length) {
          const { error: profileError } = await supabase.from('event_profiles').insert(event.profiles.map((profile) => ({
            id: profile.id, event_id: id, name: profile.name, role_label: profile.roleLabel,
            show_on_public_page: true, position: profile.position,
          })));
          if (profileError) throw profileError;
          for (const profile of event.profiles) {
            if (!profile.photoMediaId) continue;
            const media = await uploadMediaToR2(supabase, id, profile.photoMediaId, { kind: 'profile', profileId: profile.id });
            uploadedPaths.push(media.path);
            profile.photoUrl = media.path;
          }
        }
      } catch (error) {
        // Best-effort compensation removes uploaded objects before deleting their event.
        for (const path of uploadedPaths) await deleteMediaOnWorker(supabase, id, path).catch(() => undefined);
        await supabase.from('events').delete().eq('id', id);
        throw error;
      }
    }
    if (event.photoMediaId) await db.media.update(event.photoMediaId, { eventId: id });
    await Promise.all(event.profiles.filter((profile) => profile.photoMediaId).map((profile) => db.media.update(profile.photoMediaId!, { eventId: id })));
    await db.events.add(event);
    setSelectedEventId(id);
    await loadLocal(currentUser.id);
    notify('Acara berhasil dibuat', isDemo ? 'Tersimpan di perangkat pada mode pratinjau.' : 'Acara sudah tersimpan di Supabase.');
  }, [events, eventCreationBlockedReason, isDemo, loadLocal, notify, setSelectedEventId]);

  const applyEventTheme = useCallback(async (eventId: string, themeId: string) => {
    const currentUser = userRef.current;
    if (!currentUser) throw new Error('Sesi tidak tersedia.');
    assertEventPermission(eventId, 'manageEvent');
    if (events.find((event) => event.id === eventId)?.isOwnEvent === false) throw new Error('Hanya pemilik acara yang dapat mengganti tema.');
    const theme = getTheme(themeId);
    if (!theme) throw new Error('Tema tidak tersedia. Muat ulang galeri.');
    if (!canApplyTheme(theme, entitlementRef.current.premium, features.theme_gallery !== false)) throw new Error(theme.tier === 'premium' ? 'Entitlement Premium aktif diperlukan untuk tema ini.' : 'Galeri tema sedang dinonaktifkan.');
    if (!isDemo && !navigator.onLine) throw new Error('Pergantian tema online memerlukan koneksi untuk validasi entitlement.');
    let effectiveThemeId = theme.id;
    if (!isDemo && supabase) {
      const { data, error } = await supabase.rpc('set_event_theme', { p_event_id: eventId, p_theme_id: theme.id });
      if (error) throw new Error(error.message);
      effectiveThemeId = typeof data === 'string' ? data : theme.id;
      await loadEntitlement(currentUser.id);
    }
    await db.events.update(eventId, { requestedThemeId: theme.id, themeId: effectiveThemeId, updatedAt: new Date().toISOString() });
    await loadLocal(currentUser.id);
  }, [assertEventPermission, events, features.theme_gallery, isDemo, loadEntitlement, loadLocal]);

  const updateEvent = useCallback(async (id: string, changes: Partial<EventItem>) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    assertEventPermission(id, 'manageEvent');
    if (!isDemo && supabase) {
      if (!navigator.onLine) throw new Error('Perubahan acara online memerlukan koneksi.');
      const { error } = await supabase.from('events').update({
        name: changes.name, organizer: changes.organizer, location: changes.location,
        description: changes.description, status: changes.status,
        self_service_enabled: changes.selfServiceEnabled, starts_at: changes.startsAt,
      }).eq('id', id);
      if (error) throw new Error(error.message);
    }
    await db.events.update(id, { ...changes, updatedAt: new Date().toISOString() });
    await loadLocal(currentUser.id);
    notify('Pengaturan acara disimpan');
  }, [assertEventPermission, isDemo, loadLocal, notify]);

  const changeEventPhoto = useCallback(async (id: string, mediaId?: string) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    assertEventPermission(id, 'manageEvent');
    let photoUrl: string | undefined;
    let previousObjectDeleted = true;
    if (!isDemo && supabase) {
      if (!navigator.onLine) throw new Error('Perubahan foto online memerlukan koneksi.');
      if (mediaId) {
        const uploaded = await uploadMediaToR2(supabase, id, mediaId, { kind: 'cover' });
        photoUrl = uploaded.path;
        previousObjectDeleted = uploaded.previousObjectDeleted;
      } else {
        const { data: current } = await supabase.from('events').select('photo_path').eq('id', id).single();
        if (current?.photo_path) await deleteMediaOnWorker(supabase, id, current.photo_path);
      }
    }
    const previous = await db.events.get(id);
    const media = mediaId ? await db.media.get(mediaId) : null;
    if (media) photoUrl = URL.createObjectURL(media.blob);
    await db.events.update(id, { photoMediaId: mediaId, photoUrl, updatedAt: new Date().toISOString() });
    if (previous?.photoMediaId && previous.photoMediaId !== mediaId) await db.media.delete(previous.photoMediaId);
    await loadLocal(currentUser.id);
    notify(
      mediaId ? 'Foto acara diperbarui' : 'Foto acara dihapus',
      isDemo ? 'Perubahan tersimpan sebagai Blob lokal.' : previousObjectDeleted ? 'Object R2 dan metadata acara telah diperbarui.' : 'Foto baru tersimpan, tetapi object lama belum terhapus dan tetap masuk cakupan purge akun.',
      previousObjectDeleted ? 'success' : 'info',
    );
  }, [assertEventPermission, isDemo, loadLocal, notify]);

  const inviteStaff = useCallback(async (eventId: string, name: string, email: string, options = { role: 'staff' as StaffMember['role'], canManageGuests: true, canExport: false }) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    assertEventPermission(eventId, 'manageStaff');
    if (!isDemo && features.team_management === false) throw new Error('Pengelolaan tim sedang dinonaktifkan oleh Super Admin.');
    if (!isDemo && supabase) {
      if (!navigator.onLine) throw new Error('Undangan petugas memerlukan koneksi.');
      const { data, error } = await supabase.rpc('invite_event_staff', {
        p_event_id: eventId, p_email: email, p_display_name: name, p_role: options.role,
        p_can_manage_guests: options.canManageGuests, p_can_export: options.canExport,
      });
      if (error) throw new Error(error.message);
      await db.staff.put({ id: data, eventId, name, email, role: options.role, status: 'invited', canManageGuests: options.canManageGuests, canExport: options.canExport, invitedAt: new Date().toISOString() });
    } else {
      await db.staff.add({ id: crypto.randomUUID(), eventId, name, email, role: options.role, status: 'invited', canManageGuests: options.canManageGuests, canExport: options.canExport, invitedAt: new Date().toISOString() });
    }
    await loadLocal(currentUser.id);
    notify('Undangan petugas dibuat', `Undangan untuk ${email} berstatus menunggu.`);
  }, [assertEventPermission, features.team_management, isDemo, loadLocal, notify]);

  const revokeStaff = useCallback(async (id: string) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    const membership = await db.staff.get(id);
    if (!membership) throw new Error('Petugas tidak ditemukan pada akun ini.');
    assertEventPermission(membership.eventId, 'manageStaff');
    if (!isDemo && features.team_management === false) throw new Error('Pengelolaan tim sedang dinonaktifkan oleh Super Admin.');
    if (!isDemo && supabase) {
      const { error } = await supabase.from('event_staff').update({ status: 'revoked' }).eq('id', id);
      if (error) throw new Error(error.message);
    }
    await db.staff.update(id, { status: 'revoked' });
    await loadLocal(currentUser.id);
    notify('Akses petugas dicabut', 'Perubahan hak akses ditegakkan oleh RLS pada server.', 'info');
  }, [assertEventPermission, features.team_management, isDemo, loadLocal, notify]);

  const logout = useCallback(async () => {
    if (isDemo) {
      stopPlatformPreview();
      sessionStorage.setItem('demo.logged-out', '1');
      setUser(null);
      return;
    }
    const currentUser = userRef.current;
    if (currentUser) {
      const pending = await db.outbox.where('ownerId').equals(currentUser.id).and((item) => item.status !== 'SYNCED').count();
      if (pending > 0) throw new Error(`${pending} perubahan belum terkirim. Sinkronkan dahulu agar data lokal tidak hilang saat logout.`);
    }
    if (supabase) await supabase.auth.signOut({ scope: 'local' });
    if (currentUser) await clearAccountLocalData(currentUser.id);
    await db.meta.delete('active-account-id');
    await persistNativeSnapshotNow();
    setUser(null);
  }, [isDemo]);

  const loginDemo = useCallback(() => {
    stopPlatformPreview();
    sessionStorage.removeItem('demo.logged-out');
    userRef.current = DEMO_USER;
    setUser(DEMO_USER);
    void loadLocal(DEMO_USER.id);
  }, [loadLocal]);

  const selectedEvent = useMemo(() => events.find((event) => event.id === selectedEventId) || null, [events, selectedEventId]);
  const getEventPermissions = useCallback((eventId?: string) => deriveEventPermissions(
    events.find((event) => event.id === (eventId || selectedEventId)),
    userRef.current,
    staff,
    isDemo,
  ), [events, isDemo, selectedEventId, staff]);

  const value: AppContextValue = {
    user, loading, isDemo, isOnline, syncing, events, guests, staff, selectedEvent, selectedEventId, entitlement, features,
    setSelectedEventId, applyEventTheme, canCreateEvent, eventCreationBlockedReason, ownedEventCount, eventLimit, getEventPermissions, addGuest, updateGuest, deleteGuest, addEvent, updateEvent, changeEventPhoto, inviteStaff, revokeStaff,
    syncNow, refreshData, refreshLocalData, notify, toasts, dismissToast, logout, loginDemo,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp harus digunakan di dalam AppProvider.');
  return context;
}
