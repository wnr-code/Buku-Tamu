import type { AppUser, EventItem, StaffMember } from '../types';

export interface EventPermissions {
  manageEvent: boolean;
  manageGuests: boolean;
  exportGuests: boolean;
  manageStaff: boolean;
}

export const NO_EVENT_PERMISSIONS: EventPermissions = {
  manageEvent: false,
  manageGuests: false,
  exportGuests: false,
  manageStaff: false,
};

/** UI capability derivation only; Supabase RLS remains the enforcement boundary. */
export function deriveEventPermissions(
  event: EventItem | null | undefined,
  user: AppUser | null,
  memberships: StaffMember[],
  isDemo: boolean,
): EventPermissions {
  if (!event || !user || user.role === 'platform_admin' || (!isDemo && user.accountStatus === 'suspended')) return NO_EVENT_PERMISSIONS;
  // Undefined supports demo records and caches created before ownership metadata existed.
  const ownsEvent = isDemo || event.isOwnEvent === true || (event.isOwnEvent === undefined && user.role === 'owner');
  if (ownsEvent) return { manageEvent: true, manageGuests: true, exportGuests: true, manageStaff: true };
  const membership = memberships.find((member) =>
    member.eventId === event.id && member.userId === user.id && member.status === 'active',
  );
  if (!membership) return NO_EVENT_PERMISSIONS;
  return {
    manageEvent: false,
    manageGuests: membership.canManageGuests,
    exportGuests: membership.canExport,
    manageStaff: false,
  };
}

export function canCreateEvents(user: AppUser | null, isDemo: boolean): boolean {
  return Boolean(user) && (isDemo || (user?.role === 'owner' && user.accountStatus !== 'suspended'));
}
