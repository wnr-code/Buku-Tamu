export type EventStatus = 'active' | 'completed' | 'archived' | 'disabled';
export type EventType = 'Pernikahan' | 'Khitanan' | 'Aqiqah' | 'Ulang tahun' | 'Pengajian' | 'Syukuran' | 'Acara formal' | 'Kantor desa' | 'Sekolah' | 'Pesantren' | 'Perusahaan' | 'Hotel' | 'Lainnya';
export type InputMethod = 'staff' | 'self';
export type SyncStatus = 'PENDING' | 'SYNCED' | 'FAILED';
export type StaffRole = 'manager' | 'staff' | 'viewer';

export interface EventProfile {
  id: string;
  eventId: string;
  name: string;
  roleLabel: string;
  photoUrl?: string;
  photoMediaId?: string;
  showOnPublicPage: boolean;
  position: number;
}

export interface EventItem {
  id: string;
  ownerId: string;
  /** Online ownership is distinct from ownerId, which scopes the local account cache. */
  isOwnEvent?: boolean;
  name: string;
  type: EventType;
  organizer: string;
  startsAt: string;
  endsAt?: string;
  location: string;
  description: string;
  publicSlug: string;
  status: EventStatus;
  selfServiceEnabled: boolean;
  /** Effective theme after entitlement/category fallback. */
  themeId?: string;
  /** Stored preference, retained if a premium entitlement later expires. */
  requestedThemeId?: string;
  photoUrl?: string;
  photoMediaId?: string;
  profiles: EventProfile[];
  createdAt: string;
  updatedAt: string;
}

export interface GuestEntry {
  id: string;
  eventId: string;
  ownerId: string;
  idempotencyKey: string;
  /** Server-issued attendee quota reservation consumed when this local row syncs. */
  quotaReservationId?: string;
  guestName: string;
  origin: string;
  visitPurpose?: string;
  attendeeCount: number;
  whatsapp?: string;
  wishes?: string;
  staffNotes?: string;
  inputMethod: InputMethod;
  createdBy?: string;
  createdByName?: string;
  arrivedAt: string;
  createdAt: string;
  syncStatus: SyncStatus;
  lastSyncError?: string;
}

export interface GuestDraft {
  eventId: string;
  guestName: string;
  origin?: string;
  visitPurpose?: string;
  attendeeCount: number;
  whatsapp?: string;
  wishes?: string;
  staffNotes?: string;
  inputMethod: InputMethod;
  idempotencyKey?: string;
}

export interface StaffMember {
  id: string;
  eventId: string;
  userId?: string;
  name: string;
  email: string;
  role: StaffRole;
  status: 'active' | 'invited' | 'revoked';
  canManageGuests: boolean;
  canExport: boolean;
  invitedAt: string;
}

export interface OutboxItem {
  id: string;
  ownerId: string;
  eventId: string;
  deviceId: string;
  operation: 'guest.insert';
  payload: GuestEntry;
  status: SyncStatus;
  /** Set only after a user explicitly restores a backup; permits cross-device retry. */
  restoredFromBackup?: boolean;
  attempts: number;
  nextAttemptAt: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  ownerId: string;
  eventId?: string;
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface AppUser {
  id: string;
  name: string;
  email: string;
  initials: string;
  role: 'owner' | 'staff' | 'platform_admin';
  accountStatus?: 'active' | 'suspended';
  deletionRequestedAt?: string;
  purgeAfter?: string;
  avatarColor?: string;
}

export interface EventStats {
  entryCount: number;
  attendeeCount: number;
  staffCount: number;
  selfCount: number;
  pendingCount: number;
}

export interface PublicEventPayload {
  id: string;
  name: string;
  type: EventType;
  organizer: string;
  startsAt: string;
  endsAt?: string;
  location: string;
  description: string;
  status: EventStatus;
  selfServiceEnabled: boolean;
  themeId?: string;
  photoUrl?: string;
  profiles: Array<Pick<EventProfile, 'id' | 'name' | 'roleLabel' | 'photoUrl' | 'position'>>;
}
