import type { GuestDraft } from '../types';

export interface ValidationResult {
  valid: boolean;
  errors: Partial<Record<'guestName' | 'origin' | 'visitPurpose' | 'attendeeCount' | 'whatsapp' | 'wishes' | 'staffNotes' | 'eventId', string>>;
  value?: GuestDraft;
}

export function validateGuestDraft(draft: GuestDraft): ValidationResult {
  const errors: ValidationResult['errors'] = {};
  const guestName = draft.guestName.trim().replace(/\s+/g, ' ');
  const origin = (draft.origin || '').trim();
  const visitPurpose = (draft.visitPurpose || '').trim().replace(/\s+/g, ' ');
  const whatsapp = (draft.whatsapp || '').trim();
  const wishes = (draft.wishes || '').trim();
  const staffNotes = (draft.staffNotes || '').trim();

  if (!draft.eventId) errors.eventId = 'Acara wajib dipilih.';
  if (guestName.length < 2) errors.guestName = 'Nama minimal 2 karakter.';
  else if (guestName.length > 120) errors.guestName = 'Nama maksimal 120 karakter.';
  if (origin.length > 120) errors.origin = 'Asal/rombongan maksimal 120 karakter.';
  if (visitPurpose.length > 120) errors.visitPurpose = 'Tujuan kunjungan maksimal 120 karakter.';
  if (!Number.isInteger(draft.attendeeCount) || draft.attendeeCount < 1 || draft.attendeeCount > 100) {
    errors.attendeeCount = 'Jumlah orang harus berupa angka 1–100.';
  }
  if (whatsapp && !/^\+?[0-9][0-9\s()-]{7,19}$/.test(whatsapp)) {
    errors.whatsapp = 'Gunakan nomor WhatsApp yang valid, contoh +62 812 3456 7890.';
  }
  if (wishes.length > 1000) errors.wishes = 'Ucapan maksimal 1.000 karakter.';
  if (staffNotes.length > 1000) errors.staffNotes = 'Catatan maksimal 1.000 karakter.';

  if (Object.keys(errors).length) return { valid: false, errors };
  return {
    valid: true,
    errors: {},
    value: {
      ...draft,
      guestName,
      origin,
      visitPurpose: visitPurpose || undefined,
      whatsapp: whatsapp || undefined,
      wishes: wishes || undefined,
      staffNotes: staffNotes || undefined,
    },
  };
}

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

export function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70);
}
