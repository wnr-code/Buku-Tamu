import type { AppUser, EventItem, GuestEntry, StaffMember } from '../types';

export const DEMO_USER: AppUser = {
  id: 'demo-owner-rani',
  name: 'Rani Putri',
  email: 'rani@demo.bukutamu.id',
  initials: 'RP',
  role: 'owner',
  avatarColor: '#e8d9c6',
};

const isoAt = (dayOffset: number, hour: number, minute = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
};

export const DEMO_EVENTS: EventItem[] = [
  {
    id: 'demo-event-nadia-bima',
    ownerId: DEMO_USER.id,
    name: 'Pernikahan Nadia & Bima',
    type: 'Pernikahan',
    organizer: 'Keluarga Nadia & Bima',
    startsAt: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
    endsAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    location: 'Pendopo Agung, Tasikmalaya',
    description: 'Dengan penuh syukur, kami mengundang Bapak/Ibu/Saudara/i untuk hadir dan memberikan doa restu pada hari bahagia kami.',
    publicSlug: 'nadia-bima',
    status: 'active',
    selfServiceEnabled: true,
    photoUrl: '/images/event-wedding.jpg',
    createdAt: isoAt(-90, 10),
    updatedAt: isoAt(-1, 16),
    profiles: [
      { id: 'profile-nadia', eventId: 'demo-event-nadia-bima', name: 'Nadia Aulia', roleLabel: 'Mempelai Perempuan', showOnPublicPage: true, position: 0 },
      { id: 'profile-bima', eventId: 'demo-event-nadia-bima', name: 'Bima Pratama', roleLabel: 'Mempelai Laki-laki', showOnPublicPage: true, position: 1 },
    ],
  },
  {
    id: 'demo-event-aqiqah',
    ownerId: DEMO_USER.id,
    name: 'Aqiqah Keenan',
    type: 'Aqiqah',
    organizer: 'Keluarga Rani & Dimas',
    startsAt: isoAt(18, 10),
    location: 'Rumah Keluarga, Cihideung',
    description: 'Syukuran aqiqah putra kami, Keenan Alfarizi.',
    publicSlug: 'aqiqah-keenan',
    status: 'active',
    selfServiceEnabled: true,
    createdAt: isoAt(-8, 11),
    updatedAt: isoAt(-2, 14),
    profiles: [{ id: 'profile-keenan', eventId: 'demo-event-aqiqah', name: 'Keenan Alfarizi', roleLabel: 'Ananda', showOnPublicPage: true, position: 0 }],
  },
  {
    id: 'demo-event-pelayanan-desa',
    ownerId: DEMO_USER.id,
    name: 'Pelayanan Desa Sukamaju',
    type: 'Kantor desa',
    organizer: 'Pemerintah Desa Sukamaju',
    startsAt: isoAt(0, 8),
    endsAt: isoAt(0, 15),
    location: 'Kantor Desa Sukamaju, Tasikmalaya',
    description: 'Buku tamu pelayanan dan kunjungan warga Desa Sukamaju.',
    publicSlug: 'pelayanan-desa',
    status: 'active',
    selfServiceEnabled: true,
    createdAt: isoAt(-12, 9),
    updatedAt: isoAt(-1, 10),
    profiles: [],
  },
  {
    id: 'demo-event-pengajian',
    ownerId: DEMO_USER.id,
    name: 'Pengajian Keluarga',
    type: 'Pengajian',
    organizer: 'Keluarga Besar H. Mahmud',
    startsAt: isoAt(-32, 19, 30),
    location: 'Masjid Al-Ikhlas',
    description: 'Pengajian rutin keluarga besar.',
    publicSlug: 'pengajian-keluarga',
    status: 'completed',
    selfServiceEnabled: false,
    createdAt: isoAt(-60, 9),
    updatedAt: isoAt(-32, 21),
    profiles: [],
  },
];

const guestNames = [
  'Keluarga H. Dede Suparman', 'Ayu Lestari', 'Bapak Rudi & Ibu Sari', 'Keluarga besar Mang Ujang',
  'Nadia Rahma', 'Rizky Ramadhan', 'Keluarga H. Asep Saepuloh', 'Dian & Fajar',
  'Ibu Yuni Kartika', 'Keluarga Pak Hartono', 'Sinta Maharani', 'Bapak Dedi Kurniawan',
  'Keluarga Alm. Bapak Jajang', 'Rina Marlina', 'Andi Wijaya', 'Ibu Euis & Keluarga',
  'Fikri Maulana', 'Keluarga Hj. Nenen', 'Taufik Hidayat', 'Maya Puspita',
  'Bapak Agus & Ibu Rina', 'Keluarga Cirebon', 'Putri Ayudia', 'Rangga Saputra',
  'Ibu Lilis Suryani', 'Keluarga Singaparna', 'Hendra Gunawan', 'Nisa & Ilham',
  'Bapak Yayan Supriatna', 'Keluarga Ciawi', 'Desi Ratnasari', 'Gilang Akbar',
  'Ibu Ai Nurjanah', 'Keluarga Bapak Udin', 'Fauzan Abdillah', 'Ratna Kusuma',
  'Keluarga Salopa', 'Bapak Irfan & Ibu Vina', 'Lia Amelia', 'Keluarga H. Dindin',
  'Salsabila Zahra', 'Bapak Deni & Keluarga', 'Keluarga Manonjaya', 'Indra Kurnia',
  'Ibu Popong & Keluarga', 'Keluarga Rajapolah', 'Wulan Sari', 'Bapak Aang & Ibu Iis',
];

const origins = ['Keluarga mempelai perempuan', 'Teman kantor Nadia', 'Keluarga mempelai laki-laki', 'Tetangga', 'Sahabat kuliah', 'Keluarga besar'];
const wishes = [
  'Barakallahu laka wa baraka alaika wa jamaa bainakuma fii khair. Semoga menjadi keluarga yang sakinah, mawaddah, warahmah.',
  'Selamat menempuh hidup baru. Semoga senantiasa diberikan kebahagiaan dan keberkahan.',
  'Turut berbahagia untuk Nadia & Bima. Semoga samawa selalu!',
  'Semoga Allah memberkahi pernikahan ini dan melimpahkan kebahagiaan untuk keluarga.',
  'Selamat ya! Semoga langgeng, sehat selalu, dan penuh cinta.',
];

export const DEMO_GUESTS: GuestEntry[] = guestNames.map((guestName, index): GuestEntry => {
  const id = `demo-guest-${String(index + 1).padStart(3, '0')}`;
  const timelineStart = new Date(DEMO_EVENTS[0].startsAt).getTime();
  const timelineEnd = Date.now() - 2 * 60 * 1000;
  const arrived = new Date(timelineStart + (timelineEnd - timelineStart) * (index / (guestNames.length - 1)));
  const inputMethod: GuestEntry['inputMethod'] = index % 3 === 0 || index % 7 === 0 ? 'self' : 'staff';
  return {
    id,
    eventId: DEMO_EVENTS[0].id,
    ownerId: DEMO_USER.id,
    idempotencyKey: `demo-key-${id}`,
    guestName,
    origin: origins[index % origins.length],
    attendeeCount: (index * 7) % 5 + 1,
    whatsapp: index % 4 === 0 ? `+62 812 3456 ${String(1000 + index).slice(1)}` : undefined,
    wishes: index % 2 === 0 ? wishes[index % wishes.length] : undefined,
    inputMethod,
    createdBy: inputMethod === 'staff' ? 'staff-ayan' : undefined,
    createdByName: inputMethod === 'staff' ? 'Ayan Sopian' : 'Input mandiri',
    arrivedAt: arrived.toISOString(),
    createdAt: arrived.toISOString(),
    syncStatus: 'SYNCED',
  };
}).reverse();

export const DEMO_STAFF: StaffMember[] = [
  { id: 'staff-ayan', eventId: DEMO_EVENTS[0].id, userId: 'demo-user-ayan', name: 'Ayan Sopian', email: 'ayan@example.com', role: 'manager', status: 'active', canManageGuests: true, canExport: true, invitedAt: isoAt(-25, 9) },
  { id: 'staff-salsa', eventId: DEMO_EVENTS[0].id, userId: 'demo-user-salsa', name: 'Salsabila Putri', email: 'salsa@example.com', role: 'staff', status: 'active', canManageGuests: true, canExport: false, invitedAt: isoAt(-20, 10) },
  { id: 'staff-dika', eventId: DEMO_EVENTS[0].id, name: 'Dika Pratama', email: 'dika@example.com', role: 'staff', status: 'invited', canManageGuests: true, canExport: false, invitedAt: isoAt(-2, 15) },
  { id: 'staff-rina', eventId: DEMO_EVENTS[0].id, userId: 'demo-user-rina', name: 'Rina Amelia', email: 'rina@example.com', role: 'viewer', status: 'active', canManageGuests: false, canExport: true, invitedAt: isoAt(-15, 11) },
];
