import type { EventStats, GuestEntry } from '../types';

export function calculateEventStats(entries: GuestEntry[]): EventStats {
  return entries.reduce<EventStats>((stats, entry) => {
    stats.entryCount += 1;
    stats.attendeeCount += entry.attendeeCount;
    stats[entry.inputMethod === 'staff' ? 'staffCount' : 'selfCount'] += 1;
    if (entry.syncStatus === 'PENDING') stats.pendingCount += 1;
    return stats;
  }, { entryCount: 0, attendeeCount: 0, staffCount: 0, selfCount: 0, pendingCount: 0 });
}

export interface HourlyStat {
  hour: string;
  entries: number;
  attendees: number;
}

export function calculateHourlyStats(entries: GuestEntry[], startHour = 7, endHour = 21): HourlyStat[] {
  const result: HourlyStat[] = Array.from({ length: endHour - startHour + 1 }, (_, index) => ({
    hour: `${String(startHour + index).padStart(2, '0')}:00`,
    entries: 0,
    attendees: 0,
  }));
  for (const entry of entries) {
    const hour = new Date(entry.arrivedAt).getHours();
    if (hour >= startHour && hour <= endHour) {
      result[hour - startHour].entries += 1;
      result[hour - startHour].attendees += entry.attendeeCount;
    }
  }
  return result;
}

function csvCell(value: string | number | undefined): string {
  const text = String(value ?? '');
  // Prevent spreadsheet formula execution while preserving human-readable content.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function guestEntriesToCsv(entries: GuestEntry[]): string {
  const header = ['ID Transaksi', 'Waktu Kedatangan', 'Nama Tamu/Rombongan', 'Asal/Keluarga/Instansi', 'Tujuan Kunjungan', 'Jumlah Orang', 'WhatsApp', 'Pesan/Ucapan', 'Metode Input', 'Petugas', 'Catatan Petugas', 'Status Sinkronisasi'];
  const rows = entries.map((entry) => [
    entry.id,
    new Date(entry.arrivedAt).toISOString(),
    entry.guestName,
    entry.origin,
    entry.visitPurpose,
    entry.attendeeCount,
    entry.whatsapp,
    entry.wishes,
    entry.inputMethod === 'staff' ? 'Petugas' : 'Mandiri',
    entry.createdByName,
    entry.staffNotes,
    entry.syncStatus,
  ]);
  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}

export function downloadCsv(entries: GuestEntry[], eventName: string): void {
  const csv = guestEntriesToCsv(entries);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const safeName = eventName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  anchor.href = url;
  anchor.download = `buku-tamu-${safeName || 'acara'}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
