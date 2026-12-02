import { describe, expect, it } from 'vitest';
import { normalizePhone, slugify, validateGuestDraft } from './validation';
import type { GuestDraft } from '../types';

const validDraft: GuestDraft = {
  eventId: crypto.randomUUID(), guestName: '  Keluarga   Bapak Dede  ', origin: ' Tasikmalaya ',
  attendeeCount: 3, visitPurpose: '  Surat   & administrasi  ', whatsapp: '+62 812 3456 7890', wishes: 'Semoga bahagia.', inputMethod: 'staff',
};

describe('validateGuestDraft', () => {
  it('normalizes safe values without merging people who share a name', () => {
    const first = validateGuestDraft(validDraft);
    const second = validateGuestDraft({ ...validDraft, idempotencyKey: crypto.randomUUID() });
    expect(first.valid).toBe(true);
    expect(first.value?.guestName).toBe('Keluarga Bapak Dede');
    expect(first.value?.origin).toBe('Tasikmalaya');
    expect(first.value?.visitPurpose).toBe('Surat & administrasi');
    expect(second.valid).toBe(true);
  });

  it.each([0, -1, 1.5, 101])('rejects invalid attendee count %s', (attendeeCount) => {
    const result = validateGuestDraft({ ...validDraft, attendeeCount });
    expect(result.valid).toBe(false);
    expect(result.errors.attendeeCount).toBeTruthy();
  });

  it('requires a name and event', () => {
    const result = validateGuestDraft({ ...validDraft, guestName: ' ', eventId: '' });
    expect(result.valid).toBe(false);
    expect(result.errors.guestName).toBeTruthy();
    expect(result.errors.eventId).toBeTruthy();
  });

  it('rejects malformed WhatsApp and oversized wishes', () => {
    const result = validateGuestDraft({ ...validDraft, whatsapp: 'abc', wishes: 'a'.repeat(1001) });
    expect(result.valid).toBe(false);
    expect(result.errors.whatsapp).toBeTruthy();
    expect(result.errors.wishes).toBeTruthy();
  });

  it('accepts optional contact fields when empty', () => {
    expect(validateGuestDraft({ ...validDraft, whatsapp: '', wishes: '', origin: '', visitPurpose: '' }).valid).toBe(true);
  });

  it('rejects oversized structured visit purposes', () => {
    const result = validateGuestDraft({ ...validDraft, visitPurpose: 'a'.repeat(121) });
    expect(result.valid).toBe(false);
    expect(result.errors.visitPurpose).toBeTruthy();
  });
});

describe('format helpers', () => {
  it('normalizes Indonesian local phone numbers', () => {
    expect(normalizePhone('0812-3456-7890')).toBe('6281234567890');
    expect(normalizePhone('+62 812 3456 7890')).toBe('6281234567890');
  });

  it('creates bounded URL slugs', () => {
    expect(slugify('Pernikahan Nadia & Bima!')).toBe('pernikahan-nadia-bima');
    expect(slugify('  ')).toBe('');
  });
});
