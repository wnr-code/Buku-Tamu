import { describe, expect, it } from 'vitest';
import { canCreateEvents, deriveEventPermissions, NO_EVENT_PERMISSIONS } from './permissions';
import type { AppUser, EventItem, StaffMember } from '../types';

const owner: AppUser = { id: 'owner-a', name: 'Owner', email: 'owner@example.com', initials: 'OW', role: 'owner' };
const staffUser: AppUser = { id: 'staff-a', name: 'Staff', email: 'staff@example.com', initials: 'ST', role: 'staff' };
const admin: AppUser = { id: 'admin-a', name: 'Admin', email: 'admin@example.com', initials: 'AD', role: 'platform_admin' };
const event = (isOwnEvent?: boolean): EventItem => ({
  id: 'event-a', ownerId: 'local-account', isOwnEvent, name: 'Acara', type: 'Lainnya', organizer: '',
  startsAt: '2026-12-01T10:00:00.000Z', location: '', description: '', publicSlug: 'acara-a', status: 'active',
  selfServiceEnabled: true, profiles: [], createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z',
});
const membership = (overrides: Partial<StaffMember> = {}): StaffMember => ({
  id: 'membership-a', eventId: 'event-a', userId: staffUser.id, name: 'Staff', email: staffUser.email,
  role: 'staff', status: 'active', canManageGuests: true, canExport: false,
  invitedAt: '2026-12-01T09:00:00.000Z', ...overrides,
});

describe('event permission derivation', () => {
  it('grants every event capability to its owner', () => {
    expect(deriveEventPermissions(event(true), owner, [], false)).toEqual({
      manageEvent: true, manageGuests: true, exportGuests: true, manageStaff: true,
    });
  });

  it('does not treat a staff event as owned merely because it shares a local account scope', () => {
    expect(deriveEventPermissions(event(false), staffUser, [membership()], false)).toEqual({
      manageEvent: false, manageGuests: true, exportGuests: false, manageStaff: false,
    });
  });

  it('keeps viewer membership read-only', () => {
    expect(deriveEventPermissions(event(false), staffUser, [membership({ role: 'viewer', canManageGuests: false })], false)).toEqual(NO_EVENT_PERMISSIONS);
  });

  it('allows manager export without granting ownership or staff administration', () => {
    expect(deriveEventPermissions(event(false), staffUser, [membership({ role: 'manager', canExport: true })], false)).toEqual({
      manageEvent: false, manageGuests: true, exportGuests: true, manageStaff: false,
    });
  });

  it('denies revoked and other-user memberships', () => {
    expect(deriveEventPermissions(event(false), staffUser, [membership({ status: 'revoked' })], false)).toEqual(NO_EVENT_PERMISSIONS);
    expect(deriveEventPermissions(event(false), staffUser, [membership({ userId: 'someone-else' })], false)).toEqual(NO_EVENT_PERMISSIONS);
  });

  it('blocks every tenant capability for suspended owners and staff', () => {
    expect(deriveEventPermissions(event(true), { ...owner, accountStatus: 'suspended' }, [], false)).toEqual(NO_EVENT_PERMISSIONS);
    expect(deriveEventPermissions(event(false), { ...staffUser, accountStatus: 'suspended' }, [membership()], false)).toEqual(NO_EVENT_PERMISSIONS);
    expect(canCreateEvents({ ...owner, accountStatus: 'suspended' }, false)).toBe(false);
  });

  it('keeps platform administration out of tenant workspace permissions', () => {
    expect(deriveEventPermissions(event(true), admin, [], false)).toEqual(NO_EVENT_PERMISSIONS);
    expect(canCreateEvents(admin, false)).toBe(false);
    expect(canCreateEvents(staffUser, false)).toBe(false);
    expect(canCreateEvents(owner, false)).toBe(true);
  });
});
