import type { EventType } from '../types';

export interface PurposeOption {
  label: string;
  description: string;
}

export interface GuestFormProfile {
  welcomeText: string;
  nameLabel: string;
  nameHint: string;
  namePlaceholder: string;
  originLabel: string;
  originHint: string;
  originPlaceholder: string;
  purposeLabel: string;
  purposeHint: string;
  purposes: PurposeOption[];
  messageLabel: string;
  messageHint: string;
  messagePlaceholder: string;
  eventNamePlaceholder: string;
  organizerPlaceholder: string;
}

const purpose = (label: string, description: string): PurposeOption => ({ label, description });

const genericPurposes = [
  purpose('Menghadiri acara', 'Saya datang sebagai tamu atau undangan.'),
  purpose('Bertamu / silaturahmi', 'Saya datang untuk bertemu tuan rumah.'),
  purpose('Keperluan administrasi', 'Saya memiliki urusan surat atau pencatatan.'),
  purpose('Lainnya', 'Keperluan saya tidak ada dalam pilihan di atas.'),
];

const baseProfile: GuestFormProfile = {
  welcomeText: 'Isi dua langkah singkat berikut. Anda tidak perlu membuat akun atau masuk.',
  nameLabel: 'Nama Anda',
  nameHint: 'Gunakan nama yang mudah dikenali oleh petugas atau tuan rumah.',
  namePlaceholder: 'Contoh: Budi Santoso',
  originLabel: 'Asal / instansi',
  originHint: 'Opsional. Isi kota, alamat, komunitas, atau nama instansi Anda.',
  originPlaceholder: 'Contoh: Tasikmalaya / PT Maju Bersama',
  purposeLabel: 'Apa tujuan kunjungan Anda?',
  purposeHint: 'Pilih satu yang paling sesuai. Pilihan ini membantu petugas melayani Anda.',
  purposes: genericPurposes,
  messageLabel: 'Pesan atau catatan tambahan',
  messageHint: 'Opsional. Jangan tuliskan PIN, kata sandi, atau informasi yang sangat rahasia.',
  messagePlaceholder: 'Contoh: Saya sudah membuat janji dengan petugas.',
  eventNamePlaceholder: 'Contoh: Buku Tamu Kegiatan Warga',
  organizerPlaceholder: 'Nama penyelenggara, komunitas, atau instansi',
};

function profile(overrides: Partial<GuestFormProfile>): GuestFormProfile {
  return { ...baseProfile, ...overrides };
}

const socialProfile = profile({
  welcomeText: 'Konfirmasi kehadiran Anda dalam dua langkah singkat. Tidak perlu login.',
  nameLabel: 'Nama Anda / rombongan',
  nameHint: 'Bisa diisi nama pribadi atau nama keluarga/rombongan.',
  namePlaceholder: 'Contoh: Keluarga Bapak Dede',
  originLabel: 'Asal / kelompok keluarga',
  originHint: 'Opsional. Contohnya kota asal, keluarga besar, atau komunitas.',
  originPlaceholder: 'Contoh: Keluarga besar Tasikmalaya',
  purposeLabel: 'Anda hadir sebagai siapa?',
  purposeHint: 'Pilih hubungan yang paling sesuai dengan tuan rumah.',
  purposes: [
    purpose('Keluarga', 'Saya bagian dari keluarga tuan rumah.'),
    purpose('Teman / kolega', 'Saya teman, sahabat, atau rekan kerja.'),
    purpose('Tetangga / komunitas', 'Saya tetangga atau anggota komunitas.'),
    purpose('Tamu undangan lainnya', 'Saya hadir atas undangan tuan rumah.'),
  ],
  messageLabel: 'Ucapan & doa',
  messageHint: 'Opsional. Tuliskan sambutan singkat atau doa terbaik Anda.',
  messagePlaceholder: 'Contoh: Semoga acara berjalan lancar dan penuh berkah.',
  eventNamePlaceholder: 'Contoh: Syukuran Keluarga Bapak Dede',
  organizerPlaceholder: 'Nama keluarga atau penyelenggara',
});

const profiles: Partial<Record<EventType, GuestFormProfile>> = {
  Pernikahan: profile({
    ...socialProfile,
    originPlaceholder: 'Contoh: Keluarga besar Tasikmalaya',
    purposes: [
      purpose('Keluarga mempelai perempuan', 'Saya keluarga atau rombongan mempelai perempuan.'),
      purpose('Keluarga mempelai laki-laki', 'Saya keluarga atau rombongan mempelai laki-laki.'),
      purpose('Teman / kolega', 'Saya teman, sahabat, atau rekan kerja.'),
      purpose('Tetangga / undangan lainnya', 'Saya tetangga atau tamu undangan lainnya.'),
    ],
    messagePlaceholder: 'Tuliskan doa dan ucapan terbaik untuk kedua mempelai.',
    eventNamePlaceholder: 'Contoh: Pernikahan Nadia & Bima',
  }),
  Khitanan: socialProfile,
  Aqiqah: socialProfile,
  'Ulang tahun': socialProfile,
  Syukuran: socialProfile,
  Pengajian: profile({
    ...socialProfile,
    purposes: [
      purpose('Jamaah pengajian', 'Saya hadir untuk mengikuti pengajian.'),
      purpose('Keluarga / kerabat', 'Saya keluarga atau kerabat tuan rumah.'),
      purpose('Tetangga / komunitas', 'Saya tetangga atau anggota komunitas.'),
      purpose('Tamu undangan lainnya', 'Saya hadir atas undangan tuan rumah.'),
    ],
    messageLabel: 'Pesan atau doa',
    messagePlaceholder: 'Tuliskan pesan atau doa singkat (opsional).',
    eventNamePlaceholder: 'Contoh: Pengajian Keluarga Al-Ikhlas',
  }),
  'Acara formal': profile({
    welcomeText: 'Daftarkan kehadiran Anda dalam dua langkah. Tidak perlu login.',
    purposeLabel: 'Kapasitas kehadiran Anda',
    purposeHint: 'Pilih kapasitas yang paling sesuai untuk kegiatan ini.',
    purposes: [
      purpose('Peserta', 'Saya terdaftar sebagai peserta kegiatan.'),
      purpose('Tamu undangan / VIP', 'Saya hadir berdasarkan undangan khusus.'),
      purpose('Pembicara / narasumber', 'Saya mengisi sesi atau materi kegiatan.'),
      purpose('Media / mitra', 'Saya mewakili media atau mitra penyelenggara.'),
      purpose('Lainnya', 'Kapasitas saya tidak ada dalam pilihan di atas.'),
    ],
    eventNamePlaceholder: 'Contoh: Seminar Pelayanan Publik 2026',
  }),
  'Kantor desa': profile({
    welcomeText: 'Catat kunjungan Anda agar petugas dapat membantu dengan lebih cepat.',
    purposeLabel: 'Apa keperluan Anda di kantor desa?',
    purposes: [
      purpose('Surat & administrasi', 'Pengurusan surat pengantar atau dokumen lain.'),
      purpose('Pelayanan kependudukan', 'Urusan KTP, KK, akta, atau data penduduk.'),
      purpose('Bantuan sosial', 'Informasi atau pengurusan bantuan sosial.'),
      purpose('Pengaduan / konsultasi', 'Menyampaikan masukan atau berkonsultasi.'),
      purpose('Lainnya', 'Keperluan saya tidak ada dalam pilihan di atas.'),
    ],
    messagePlaceholder: 'Contoh: Saya ingin mengurus surat keterangan domisili.',
    eventNamePlaceholder: 'Contoh: Pelayanan Desa Sukamaju',
    organizerPlaceholder: 'Contoh: Pemerintah Desa Sukamaju',
  }),
  Sekolah: profile({
    welcomeText: 'Catat kunjungan Anda sebelum menuju ruang guru atau tata usaha.',
    purposes: [
      purpose('Administrasi / tata usaha', 'Urusan surat, dokumen, atau pembayaran.'),
      purpose('Bertemu guru / staf', 'Saya memiliki keperluan dengan guru atau staf.'),
      purpose('Urusan siswa', 'Keperluan terkait siswa atau kegiatan belajar.'),
      purpose('Kunjungan orang tua', 'Konsultasi atau kunjungan sebagai orang tua/wali.'),
      purpose('Lainnya', 'Keperluan saya tidak ada dalam pilihan di atas.'),
    ],
    messagePlaceholder: 'Contoh: Saya ingin bertemu wali kelas sesuai janji.',
    eventNamePlaceholder: 'Contoh: Buku Tamu SMA Negeri 1 Tasikmalaya',
    organizerPlaceholder: 'Nama sekolah atau yayasan penyelenggara',
  }),
  Pesantren: profile({
    welcomeText: 'Catat kunjungan Anda agar pengurus dapat mengarahkan keperluan Anda.',
    purposes: [
      purpose('Bertamu / silaturahmi', 'Kunjungan keluarga, alumni, atau masyarakat.'),
      purpose('Administrasi santri', 'Pendaftaran, perizinan, atau urusan santri.'),
      purpose('Kegiatan pengajian', 'Hadir untuk pengajian atau kegiatan keagamaan.'),
      purpose('Bertemu pengurus', 'Keperluan dengan pengasuh, ustadz, atau pengurus.'),
      purpose('Lainnya', 'Keperluan saya tidak ada dalam pilihan di atas.'),
    ],
    messagePlaceholder: 'Contoh: Saya ingin bertemu pengurus sesuai janji.',
    eventNamePlaceholder: 'Contoh: Buku Tamu Pesantren Al-Amanah',
    organizerPlaceholder: 'Nama pesantren atau yayasan',
  }),
  Perusahaan: profile({
    welcomeText: 'Catat kunjungan Anda agar resepsionis dapat menghubungi pihak yang tepat.',
    originLabel: 'Perusahaan / instansi asal',
    originPlaceholder: 'Contoh: PT Maju Bersama',
    purposes: [
      purpose('Janji temu', 'Saya memiliki janji dengan karyawan atau manajemen.'),
      purpose('Interview / rekrutmen', 'Saya hadir untuk proses seleksi atau wawancara.'),
      purpose('Vendor / pengiriman', 'Saya mengantar barang atau keperluan vendor.'),
      purpose('Kunjungan mitra', 'Saya mewakili mitra atau instansi lain.'),
      purpose('Lainnya', 'Keperluan saya tidak ada dalam pilihan di atas.'),
    ],
    messagePlaceholder: 'Contoh: Janji temu dengan Ibu Rani pukul 10.00.',
    eventNamePlaceholder: 'Contoh: Resepsionis PT Maju Bersama',
    organizerPlaceholder: 'Nama perusahaan atau kantor cabang',
  }),
  Hotel: profile({
    welcomeText: 'Catat kunjungan Anda agar petugas hotel dapat membantu dengan tepat.',
    originLabel: 'Asal kota / instansi',
    originPlaceholder: 'Contoh: Bandung / PT Maju Bersama',
    purposes: [
      purpose('Check-in tamu hotel', 'Saya akan menginap atau melakukan check-in.'),
      purpose('Mengunjungi tamu hotel', 'Saya bertemu tamu yang sedang menginap.'),
      purpose('Reservasi / informasi', 'Saya ingin bertanya atau membuat reservasi.'),
      purpose('Vendor / keperluan kerja', 'Saya hadir untuk pekerjaan atau pengiriman.'),
      purpose('Lainnya', 'Keperluan saya tidak ada dalam pilihan di atas.'),
    ],
    messagePlaceholder: 'Contoh: Reservasi atas nama Budi untuk dua malam.',
    eventNamePlaceholder: 'Contoh: Buku Tamu Hotel Santika',
    organizerPlaceholder: 'Nama hotel atau pengelola',
  }),
};

export const EVENT_TYPE_GROUPS: Array<{ label: string; values: EventType[] }> = [
  { label: 'Acara & keluarga', values: ['Pernikahan', 'Khitanan', 'Aqiqah', 'Ulang tahun', 'Pengajian', 'Syukuran', 'Acara formal'] },
  { label: 'Instansi & layanan', values: ['Kantor desa', 'Sekolah', 'Pesantren', 'Perusahaan', 'Hotel'] },
  { label: 'Lainnya', values: ['Lainnya'] },
];

const institutionTypes = new Set<EventType>(['Kantor desa', 'Sekolah', 'Pesantren', 'Perusahaan', 'Hotel']);

export function isInstitutionType(type: EventType | string | undefined): boolean {
  return institutionTypes.has(type as EventType);
}

export function getGuestFormProfile(type: EventType | string | undefined): GuestFormProfile {
  return profiles[type as EventType] || baseProfile;
}
