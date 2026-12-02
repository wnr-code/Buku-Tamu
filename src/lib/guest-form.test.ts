import { describe, expect, it } from 'vitest';
import { EVENT_TYPE_GROUPS, getGuestFormProfile, isInstitutionType } from './guest-form';

const allTypes = EVENT_TYPE_GROUPS.flatMap((group) => group.values);

describe('adaptive universal guest form', () => {
  it('provides unique event categories and a complete profile for every category', () => {
    expect(new Set(allTypes).size).toBe(allTypes.length);
    for (const type of allTypes) {
      const profile = getGuestFormProfile(type);
      expect(profile.nameHint.length).toBeGreaterThan(20);
      expect(profile.namePlaceholder).toContain('Contoh:');
      expect(profile.originHint.length).toBeGreaterThan(20);
      expect(profile.purposeHint.length).toBeGreaterThan(20);
      expect(profile.purposes.length).toBeGreaterThanOrEqual(4);
      expect(new Set(profile.purposes.map((option) => option.label)).size).toBe(profile.purposes.length);
      expect(profile.purposes.every((option) => option.description.length > 15)).toBe(true);
    }
  });

  it('uses wedding-specific relationships instead of institutional services', () => {
    const profile = getGuestFormProfile('Pernikahan');
    expect(profile.purposes.map((option) => option.label)).toContain('Keluarga mempelai perempuan');
    expect(profile.messageLabel).toBe('Ucapan & doa');
    expect(isInstitutionType('Pernikahan')).toBe(false);
  });

  it('adapts public-service purposes and examples for a village office', () => {
    const profile = getGuestFormProfile('Kantor desa');
    expect(profile.purposes.map((option) => option.label)).toEqual(expect.arrayContaining(['Surat & administrasi', 'Pelayanan kependudukan', 'Bantuan sosial']));
    expect(profile.eventNamePlaceholder).toContain('Pelayanan Desa');
    expect(isInstitutionType('Kantor desa')).toBe(true);
  });

  it('supports schools, pesantren, companies and hotels without empty choices', () => {
    for (const type of ['Sekolah', 'Pesantren', 'Perusahaan', 'Hotel'] as const) {
      expect(getGuestFormProfile(type).purposes.length).toBe(5);
      expect(isInstitutionType(type)).toBe(true);
    }
    expect(getGuestFormProfile('Kategori lama').purposes.length).toBeGreaterThanOrEqual(4);
  });
});
