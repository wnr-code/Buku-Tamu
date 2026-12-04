import { ArrowLeft, FileText, Mail, ShieldCheck, Trash2 } from '../icons';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';

const documents = {
  privacy: {
    title: 'Kebijakan Privasi', updated: '1 Desember 2026', icon: ShieldCheck,
    intro: 'BukuTamu menghargai privasi pemilik acara, petugas, dan tamu. Dokumen awal ini menjelaskan data yang diproses dan pilihan yang tersedia. Tinjau kembali bersama penasihat hukum sebelum publikasi produksi.',
    sections: [
      ['Data yang kami proses', 'Kami dapat memproses data akun (nama, email, dan kredensial autentikasi yang dikelola Supabase Auth), data acara, data kehadiran yang diisi pemilik/petugas/tamu, ucapan, nomor WhatsApp opsional, serta data teknis untuk keamanan dan pencegahan penyalahgunaan.'],
      ['Tujuan penggunaan', 'Data digunakan untuk menyediakan buku tamu, rekap kehadiran, sinkronisasi perangkat, keamanan platform, dukungan, dan kewajiban hukum. Kami tidak menjual data pribadi tamu.'],
      ['Akses dan isolasi', 'Pemilik hanya dapat mengakses acaranya. Petugas dibatasi oleh undangan dan izin per acara. Halaman publik tidak menyediakan daftar tamu. Kebijakan Row Level Security diterapkan pada database; hasil pengujian produksi harus didokumentasikan sebelum rilis.'],
      ['Penyimpanan lokal dan sinkronisasi', 'Perangkat dapat menyimpan app shell, data acara, dan outbox di IndexedDB pada Web/PWA serta salinan SQLite pada Android native. Logout/pembersihan cache mengikuti perlindungan outbox. Data lokal belum tentu diterima server sampai status SYNCED.'],
      ['Berbagi dan penyimpanan', 'Penyedia infrastruktur seperti Supabase dan Cloudflare dapat memproses data untuk menjalankan layanan. Retensi ditentukan oleh kebutuhan layanan, pengaturan pemilik, permintaan penghapusan, dan kewajiban hukum.'],
      ['Hak dan permintaan', 'Pengguna dapat meminta akses, koreksi, ekspor, atau penghapusan data sesuai hukum yang berlaku. Tamu dapat menghubungi pemilik acara terlebih dahulu karena pemilik mengendalikan data acara.'],
    ],
  },
  terms: {
    title: 'Syarat Penggunaan', updated: '1 Desember 2026', icon: FileText,
    intro: 'Dengan menggunakan BukuTamu, Anda setuju untuk memakai platform secara sah dan menghormati privasi orang lain. Versi ini adalah draf produk yang perlu ditinjau sebelum peluncuran publik.',
    sections: [
      ['Akun dan tanggung jawab', 'Pemilik akun bertanggung jawab menjaga kredensial, mengelola akses petugas, dan memastikan bahwa pengumpulan data tamu dilakukan dengan dasar yang sah serta pemberitahuan yang memadai.'],
      ['Penggunaan yang dilarang', 'Dilarang mengirim spam, malware, konten melanggar hukum, mencoba mengakses tenant lain, menguji beban tanpa izin, menghindari rate limit, atau memperoleh hak akses administrator platform melalui manipulasi klien.'],
      ['Ketersediaan dan offline', 'Fitur offline bergantung pada app shell dan data yang telah dimuat pada perangkat. Koneksi diperlukan untuk sinkronisasi lintas perangkat. Jangan menganggap catatan lokal telah diterima penyelenggara sebelum konfirmasi server.'],
      ['Data dan ekspor', 'Pemilik dapat mengekspor data yang berhak diaksesnya. Pengguna wajib menjaga file ekspor karena berada di luar kontrol platform setelah diunduh.'],
      ['Perubahan layanan', 'Fitur, paket, dan batas layanan dapat dikembangkan. Batas paket hanya diberlakukan setelah aturan produk jelas dan ditegakkan di backend.'],
      ['Penghentian akses', 'Akses dapat dibatasi untuk keamanan atau pelanggaran ketentuan, dengan prosedur peninjauan yang wajar. Permintaan penghapusan mengikuti panduan yang tersedia.'],
    ],
  },
  'data-deletion': {
    title: 'Penghapusan Akun & Data', updated: '1 Desember 2026', icon: Trash2,
    intro: 'Anda dapat meminta penghapusan akun atau data acara. Prosedur produksi harus memverifikasi identitas pemohon sebelum data dihapus secara permanen.',
    sections: [
      ['Menghapus data lokal', 'Keluar dari akun, gunakan pengaturan perangkat/browser untuk menghapus data situs, lalu pastikan outbox tidak berisi perubahan yang masih ingin Anda kirim. Mode pratinjau menyediakan tombol atur ulang data demo.'],
      ['Menghapus acara atau catatan tamu', 'Pemilik yang berwenang dapat menghapus catatan melalui dashboard. Penghapusan server harus tunduk pada RLS dan tercatat pada audit log. Petugas hanya dapat melakukan tindakan sesuai izinnya.'],
      ['Menonaktifkan dan menghapus akun', 'Pengguna dapat memilih Nonaktifkan akun di Pengaturan setelah outbox tersinkron. Akses diblokir dan purge Supabase/R2 dijadwalkan 30 hari kemudian. Admin dapat memulihkan sebelum job diklaim; setelah purge dimulai tidak dapat dibatalkan.'],
      ['Tamu pada acara orang lain', 'Tamu dapat meminta penghapusan kepada pemilik acara. Jika tidak dapat menghubungi pemilik, kirim permintaan dukungan dengan nama acara dan informasi yang cukup untuk menemukan catatan tanpa membuka data tamu lain.'],
      ['Cadangan dan masa retensi', 'Penghapusan pada sistem aktif dapat berbeda waktunya dari penghapusan pada backup terenkripsi. Backup harus memiliki jadwal kedaluwarsa dan tidak dipulihkan ke sistem aktif tanpa menerapkan kembali daftar penghapusan.'],
      ['Status implementasi', 'Antarmuka, migrasi lifecycle, dan Worker purge tersedia pada kode. Migrasi cloud, cron nyata, purge akun uji, dan penghapusan backup produksi berstatus NOT TESTED sampai diverifikasi pada infrastruktur operasional.'],
    ],
  },
};

export default function Legal({ type }: { type: keyof typeof documents }) {
  const doc = documents[type];
  const Icon = doc.icon;
  return <div className="legal-page"><header><Logo to="/" /><Link to="/app"><ArrowLeft size={16} />Kembali ke aplikasi</Link></header><main><aside><span><Icon size={27} /></span><p>DOKUMEN BUKUTAMU</p><h1>{doc.title}</h1><small>Terakhir diperbarui: {doc.updated}</small><nav><Link to="/legal/privacy">Privasi</Link><Link to="/legal/terms">Syarat penggunaan</Link><Link to="/legal/data-deletion">Penghapusan data</Link></nav></aside><article><p className="legal-intro">{doc.intro}</p>{doc.sections.map(([title, body], index) => <section key={title}><h2>{index + 1}. {title}</h2><p>{body}</p></section>)}<div className="legal-contact"><Mail size={20} /><div><strong>Butuh bantuan?</strong><p>Hubungi kanal dukungan resmi yang dicantumkan pengelola platform. Jangan pernah mengirim kata sandi atau secret key.</p></div></div></article></main><footer>© 2026 BukuTamu · Dokumen awal produk, bukan nasihat hukum.</footer></div>;
}
