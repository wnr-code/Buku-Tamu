# BukuTamu Android — rencana pembangunan ulang

## Keputusan produk

- Android menjadi platform utama; Web tidak dirombak. Pengaturan mendapat alur backup yang sama dengan fallback unduh/pilih file browser.
- Dashboard Super Admin tidak dipakai di Android. Route `/platform` dan `/platform/access` hanya dinonaktifkan pada build native Android; Web tetap memakai route platform yang ada. Backend produk yang sudah ada tidak diubah dalam tahap ini.
- Data acara dan tamu harus tetap tersedia offline setelah pernah tersimpan di perangkat. Penulisan lokal dilakukan lebih dahulu; sinkronisasi menjadi antrean yang bisa diulang dan tidak boleh menghapus data saat gagal.
- Backup bersifat manual dan terenkripsi: Android System File Picker → pengguna memilih Google Drive atau provider dokumen lain → restore juga melalui pemilih file. Tidak ada Drive API, login tambahan, unggah diam-diam, atau secret OAuth Drive.
- Migrasi bersifat non-destruktif: jangan menghapus IndexedDB, SQLite, antrean, data Supabase, order, atau lisensi lama ketika jalur baru dibuat.

## Identitas Google Play yang tidak boleh berubah

- Application/package ID: `id.bukutamu.app`.
- Starter: `starter` / `prepaid-2m`.
- Basic: `basic` / `prepaid-2m`.
- Standard: `standard` / `prepaid-2m`.
- Plus: `plus` / `prepaid-2m`.
- Pro: `pro` / `prepaid-3m`.
- Unlimited: `unlimited` / `prepaid-6m`.

Tidak membuat product/base-plan baru, tidak mengganti harga/durasi, tidak menaikkan `versionCode`, dan tidak membuat rilis Play pada pekerjaan ini.

## Alur utama Android

1. **Buka aplikasi:** tampilkan data lokal terlebih dahulu dan indikator status lokal/offline. Jika aplikasi belum pernah disiapkan atau belum ada salinan lokal, jelaskan bahwa sinkronisasi awal memerlukan koneksi.
2. **Catat tamu:** validasi → simpan row lokal dan outbox secara atomik → tampilkan keberhasilan lokal → kirim saat online. Retry memakai idempotency key. Gagal jaringan tidak menghapus atau menggandakan catatan.
3. **Acara:** pilih acara yang tersimpan lokal. Perubahan harus masuk antrean lokal sebelum server; konflik/deletion tidak boleh menimpa diam-diam. Sinkronisasi menampilkan tindakan yang jelas bila server menolak.
4. **Google Play:** tampilkan produk dengan SKU/base plan yang dibekukan di atas. Setelah Play menyelesaikan transaksi, Worker memverifikasi token dengan Developer API; hanya hasil server yang valid mengubah entitlement. Offline tidak memulai verifikasi baru dan tidak mencabut lisensi yang sudah tervalidasi.
5. **Backup:** Pengaturan → masukkan dan konfirmasi frasa sandi → file terenkripsi dibuat → Android System File Picker membuka `ACTION_CREATE_DOCUMENT` → pengguna memilih Drive/provider yang tersedia. Tidak ada upload ke server aplikasi.
6. **Pemulihan:** Pengaturan → pilih file lewat `ACTION_OPEN_DOCUMENT` → masukkan frasa sandi → file divalidasi untuk akun dan versi yang sama → record yang belum ada ditambahkan dalam transaksi lokal. Record yang bertabrakan dipertahankan; data tidak ditimpa atau dihapus. Outbox tertunda yang dipulihkan mengikuti alur sinkronisasi biasa dan otorisasi server. Antrean untuk acara yang tidak tersedia tetap masuk pemulihan lokal.

## Format backup yang diterapkan

- File JSON berisi envelope terenkripsi `AES-256-GCM`, kunci diturunkan dari frasa sandi memakai `PBKDF2-SHA256` 310.000 iterasi, salt 16 byte dan IV 12 byte.
- Frasa sandi 12–128 karakter; batas file terenkripsi 32 MiB.
- Data: acara, tamu lokal, petugas, antrean (termasuk payload antrean karantina), audit log, dan media lokal. Auth token, cached entitlement/feature flags, meta aplikasi, dan teks error sinkronisasi tidak diekspor.
- Restore hanya untuk account ID yang sama. Transaksi add-only menjaga row lama; duplikasi primary ID/kunci idempotensi diabaikan, sementara benturan constraint unik membatalkan seluruh transaksi.
- Outbox yang dipulihkan ditandai sebagai restore manual agar dapat dicoba pada perangkat baru. ID perangkat asli tetap untuk menjaga ikatan kuota; retry lokal dimulai ulang dan backend tetap memvalidasi setiap kiriman.

## Tahapan dan gerbang aman

### Tahap 1 — fondasi Android dan pemulihan manual

- [x] Dokumentasikan kontrak data, flow, identitas produk, batasan backend, serta skema backup.
- [x] Sediakan backup lokal terenkripsi, UI Pengaturan, dan plugin picker Android berbasis Storage Access Framework.
- [x] Nonaktifkan route dashboard Super Admin pada Android tanpa menghapus data lokal, mengubah Web, atau mengubah backend Play.
- [x] Tambahkan tes untuk enkripsi, password salah, akun berbeda, restore add-only, ID/idempotency konflik, antrean karantina, dan retry lintas perangkat.
- [ ] Uji fisik Android: Drive/provider dokumen, cancel picker, file besar, process death, dan pemulihan SQLite.
- [ ] Build APK/AAB Android (lingkungan kerja ini tidak memiliki Java/JDK, jadi Gradle belum dapat dijalankan di sini).

### Tahap 2 — local-first end-to-end

- Audit semua write path acara/tamu/tim/media.
- Pastikan operasi yang didukung offline disimpan lokal/outbox dahulu; online refresh tidak menghapus kerja lokal yang belum terkonfirmasi.
- Tetapkan aturan konflik dan mekanisme retry satu per satu dengan test multi-perangkat.

### Tahap 3 — uji penerimaan Android

- Uji airplane mode, force-stop/process death, low storage, pergantian akun, restore backup, konflik sinkronisasi, dan pemulihan Play.
- Build APK/AAB baru hanya setelah pengguna menyetujui tahap rilis; versi Play tetap memakai package/SKU di atas.

## Kriteria penerimaan

- Tidak ada route atau akses dashboard Super Admin di Android; Web tidak berubah; backend tetap memverifikasi Google Play dan menangani data/sinkronisasi produk yang ada.
- Catatan tamu yang dibuat offline tetap ada setelah aplikasi ditutup paksa dan dibuka kembali; satu retry tidak menggandakan data server.
- File backup memuat data akun yang dipilih, terenkripsi, tidak menyimpan password, token auth, purchase token, atau cached entitlement; restore untuk akun lain ditolak.
- Drive/provider dokumen dipilih secara eksplisit oleh pengguna; cancel tidak mengubah data lokal/server dan file backup tidak diunggah otomatis.
- ID paket/base-plan Google Play tetap persis sama; entitlement tetap fail-closed pada backend.

## Status verifikasi saat ini

- Tes unit backup, sinkronisasi outbox, dan pemulihan antrean lokal: lulus pada lingkungan kerja.
- TypeScript dan lint terkait: lulus pada lingkungan kerja.
- Build web production dan seluruh suite akan dijalankan sebelum pekerjaan tahap ini ditutup.
- APK/Gradle dan uji picker Google Drive fisik belum diverifikasi; tidak ada rilis atau perubahan katalog Play.
