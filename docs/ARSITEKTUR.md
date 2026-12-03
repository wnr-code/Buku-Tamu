# Arsitektur BukuTamu

## 1. Hasil audit dan keputusan

Repository awal hanya memiliki `README.md` dan commit inisial. Tidak ada framework, skema, atau fitur lama yang perlu dipertahankan. Karena itu fondasi dipilih tanpa migrasi dari aplikasi sebelumnya.

Satu codebase React/TypeScript dipakai untuk Web/PWA dan WebView Android melalui Capacitor. Kemampuan Web tidak diasumsikan otomatis terbukti pada Android; penyimpanan, PWA, lifecycle, dan build native memiliki checklist pengujian tersendiri.

## 2. Batas kepercayaan

```text
Browser / Android WebView
  ├── UI pemilik/petugas (/app), Super Admin (/platform), tamu (/e/:slug)
  ├── IndexedDB: cache WebView + Blob + outbox perangkat
  ├── SQLite native Android: salinan pemulihan cache/outbox (bukan Web/PWA)
  └── Supabase anon key (bukan secret)
            │
            ├── Auth + PostgREST dengan RLS
            └── Cloudflare Worker API
                  ├── Sinkronisasi petugas memakai JWT pengguna + RLS
                  ├── Public submit + idempotency + validasi
                  ├── KV RATE_LIMIT dan APP_CONFIG (non-secret)
                  ├── R2 binding BukuTamu → bucket cloud/bukutamu/
                  ├── Legacy Supabase Storage hanya untuk transisi
                  └── Scheduled purge Supabase + R2 + legacy Storage
```

PostgreSQL Supabase adalah satu-satunya sumber kebenaran online untuk data terstruktur. R2 adalah object storage media, bukan database tamu. IndexedDB/SQLite native adalah cache/outbox perangkat, bukan database cloud kedua. KV hanya menyimpan rate-limit dan konfigurasi non-secret, bukan data tamu.

## 3. Model tenant

- `profiles`: identitas akun; `is_platform_admin` tidak dapat ditulis melalui update profil biasa.
- `events`: `owner_id` menentukan tenant; `public_slug` untuk halaman tamu.
- `event_profiles`: profil/foto fleksibel, tidak dikunci oleh jenis acara.
- `event_staff`: undangan, peran, status, dan izin per acara.
- `guests`: satu rekap untuk `staff` dan `self`; UUID `idempotency_key` unik serta `visit_purpose` opsional untuk tujuan kunjungan terstruktur. Pada input mandiri, `id` dan `idempotency_key` sengaja sama sesuai kontrak anti-replay Worker.
- `audit_logs`: append-only untuk perubahan penting.
- `subscriptions`: fondasi paket, belum menjadi mekanisme penguncian.
- `platform_settings`: hanya admin melalui RLS.

RLS dan security-definer helpers mengevaluasi akses di server. Filter frontend tidak dianggap sebagai kontrol keamanan.

## 4. Dashboard dan hak akses

- `/app` dilindungi sesi. Pemilik/petugas memperoleh acara sesuai RLS; izin catat/edit/hapus/ekspor diturunkan per acara, termasuk saat satu akun menjadi owner pada satu acara dan petugas pada acara lain.
- `/platform` memerlukan `profiles.is_platform_admin` pada mode online. Ringkasan/pengguna dimuat lewat RPC yang memeriksa ulang admin. Akun Super Admin produksi diarahkan keluar dari `/app`, dan inisialisasi portal tidak memuat bulk data tenant ke cache workspace.
- Mode demo tidak lagi memberi role admin kepada pengguna biasa. Tidak ada tautan admin pada menu pengguna. Preview admin hanya dapat dimulai eksplisit melalui `/platform/access`; selama preview aktif `/app` tidak dapat dibuka sampai pengguna memilih **Keluar preview admin**. Login/logout pengguna demo membersihkan sesi preview tersebut. Semua data preview tetap contoh dan tidak membuktikan hak admin server.
- `/e/:slug` tidak memerlukan akun dan hanya menerima metadata acara yang disanitasi Worker. Form mobile-first dibagi menjadi identitas singkat lalu tujuan & kirim; kontak/pesan bersifat opsional dan tersembunyi sampai diminta. `src/lib/guest-form.ts` menyediakan label, contoh, dan pilihan tujuan untuk acara keluarga serta kantor desa, sekolah, pesantren, perusahaan, dan hotel. QR mengarah ke `/e/:slug#formulir`.
- Kategori instansi adalah jenis buku tamu pada tenant yang sama, bukan hierarki organisasi baru. Isolasi tetap berbasis `owner_id`, keanggotaan petugas, RLS, dan Worker.
- Tidak ada fitur impersonasi pelanggan pada portal admin.
- Mode demo boleh memperlihatkan seluruh tampilan, tetapi diberi label demo dan tidak menjadi bukti otorisasi server.

## 5. Offline dan konflik

Pencatatan tamu memakai transaksi lokal atomik: `guests` dan `outbox` ditulis bersama sebelum pengiriman. Android native juga menyalinnya ke SQLite; Web/PWA tetap IndexedDB. Retry mempertahankan UUID yang sama dan mengirim melalui Worker dengan JWT petugas. Data lokal baru ditandai terkirim setelah acknowledgement server. Retry online memakai exponential backoff maksimum 15 menit dan maksimum delapan percobaan per siklus.

Saat offline:

- app shell/cache yang pernah dimuat dapat digunakan kembali;
- catatan tamu baru masuk outbox;
- edit/hapus online tidak mengantre sebagai last-write-wins—UI menolaknya agar konflik tidak ditimpa diam-diam;
- pembuatan acara dan upload cloud memerlukan koneksi;
- sinkronisasi lintas perangkat tetap memerlukan koneksi.

Rincian dan batasnya ada di [OFFLINE.md](OFFLINE.md).

## 6. Foto

Foto divalidasi sebagai JPG/PNG/WebP maksimal 2 MiB dan signature file diperiksa Worker. Browser menyimpan Blob pada tabel `media`, bukan base64 di kolom acara. Object baru disimpan di R2 melalui binding `BukuTamu`:

```text
cloud/bukutamu/tenants/ACCOUNT_UUID/events/EVENT_UUID/cover/FILE_UUID.jpg
cloud/bukutamu/tenants/ACCOUNT_UUID/events/EVENT_UUID/profiles/PROFILE_UUID/FILE_UUID.webp
```

Pemilik/petugas membaca object privat melalui Worker setelah RLS dan kecocokan tenant/event diverifikasi. Halaman publik hanya memperoleh object acara/profil yang memang boleh tampil. Object legacy `event-media/EVENT_UUID/...` masih dapat dibaca/dihapus selama transisi dan ikut dibersihkan saat purge.

## 7. Lifecycle akun

Suspend segera memblokir capability tenant pada RLS/UI dan membuat job purge 30 hari. Admin dapat memulihkan hanya sebelum Worker mengklaim job. Worker mengosongkan dan memverifikasi R2 serta legacy Storage terlebih dahulu, lalu RPC menghapus tenant/Auth dalam transaksi dan menyimpan tombstone `completed`. Kegagalan media menghentikan finalisasi dan dijadwalkan ulang. Restore backup wajib menerapkan tombstone agar data terhapus tidak hidup kembali.

## 8. Yang belum merupakan fondasi final

- Workflow moderasi penyalahgunaan belum memiliki tabel/endpoint lengkap.
- Checkout/penagihan otomatis Premium belum diaktifkan; Free berlaku seumur hidup dengan kuota 50 tamu lintas acara dan satu tema universal Modern Green. Jumlah acara per paket tidak ditetapkan; batas hanya boleh berasal dari override Super Admin eksplisit. History read-only Supabase terakhir mencatat migration koreksi batas acara `202612020013` sampai 015; runtime/kuota production belum diverifikasi oleh pekerjaan ini.
- Retry dengan Distributed Lock/Durable Object untuk rate limit global yang benar-benar atomik belum diterapkan.
- Deep health admin tersedia pada PR #20, tetapi alert, observability menyeluruh, dan verifikasi production endpoint tersebut belum dilakukan.
- Edit/hapus offline generik untuk semua entitas belum diterapkan.
- Organisasi lintas-acara sengaja ditunda.

Semua poin tersebut tidak boleh dipasarkan sebagai fitur selesai.
