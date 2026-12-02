import { describe, expect, it } from 'vitest';
import { calculateEventStats, calculateHourlyStats, guestEntriesToCsv } from './stats';
import type { GuestEntry } from '../types';

const guest = (id: string, method: 'staff' | 'self', attendeeCount: number, arrivedAt: string): GuestEntry => ({
  id, eventId: 'event-1', ownerId: 'owner-1', idempotencyKey: `key-${id}`, guestName: `Tamu ${id}`,
  origin: 'Keluarga', attendeeCount, inputMethod: method, arrivedAt, createdAt: arrivedAt, syncStatus: 'PENDING',
});

describe('attendance statistics', () => {
  const entries = [
    guest('1', 'staff', 2, new Date(2026, 11, 1, 9, 15).toISOString()),
    guest('2', 'self', 4, new Date(2026, 11, 1, 9, 45).toISOString()),
  ];

  it('keeps entry count separate from people attending', () => {
    expect(calculateEventStats(entries)).toEqual({ entryCount: 2, attendeeCount: 6, staffCount: 1, selfCount: 1, pendingCount: 2 });
  });

  it('groups both methods into the same hourly recap', () => {
    const result = calculateHourlyStats(entries, 7, 12);
    const localHour = new Date(entries[0].arrivedAt).getHours();
    expect(result[localHour - 7]).toMatchObject({ entries: 2, attendees: 6 });
    expect(result.reduce((sum, item) => sum + item.entries, 0)).toBe(2);
  });

  it('handles an empty data set', () => {
    expect(calculateEventStats([]).entryCount).toBe(0);
    expect(calculateHourlyStats([], 7, 9)).toHaveLength(3);
  });
});

describe('CSV export', () => {
  it('escapes quotes and neutralizes spreadsheet formulas', () => {
    const entry = { ...guest('1', 'staff', 1, '2026-12-01T09:15:00+07:00'), guestName: '=HYPERLINK("bad")', visitPurpose: 'Surat & administrasi', wishes: 'Halo "semua"' };
    const csv = guestEntriesToCsv([entry]);
    expect(csv).toContain('"\'=HYPERLINK(""bad"")"');
    expect(csv).toContain('"Halo ""semua"""');
    expect(csv).toContain('"Tujuan Kunjungan"');
    expect(csv).toContain('"Surat & administrasi"');
    expect(csv.startsWith('\uFEFF')).toBe(true);
  });
});
