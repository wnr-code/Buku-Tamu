# Offline-first, outbox, dan isolasi lokal

## 1. Yang disimpan lokal

Dexie membuat database `buku-tamu-local-v1` dengan tabel:

- `events`, `guests`, `staff`: cache data yang telah tersedia;
- `outbox`: operasi yang belum/sudah dikirim dan percobaan retry;
- `auditLogs`: aktivitas lokal mode pratinjau;
- `media`: Blob foto tervalidasi, bukan base64 pada event;
- `meta`: penanda seed, akun aktif, dan preferensi perangkat.

`localStorage` aplikasi menyimpan device ID, pilihan acara, dan preferensi notifikasi per akun, bukan secret backend. Pada mode online, Supabase Auth menyimpan sesi/JWT sesuai pilihan **Ingat saya**: persistent pada localStorage atau hanya tab aktif pada sessionStorage. Token tidak diduplikasi ke keduanya dan logout menghapus kedua lokasi. Sesi ini berbeda dari service-role key dan harus diperlakukan sebagai kredensial.

## 2. Urutan pencatatan

1. Validasi dan normalisasi draft.
2. Buat UUID catatan dan idempotency key (keduanya sama untuk input mandiri).
3. Dalam satu transaksi IndexedDB, periksa idempotency lokal, insert `guests`, insert `outbox`.
4. Tampilkan data dengan status `PENDING` jika menunggu server.
5. Kirim melalui Worker `/api/sync/guests` dengan JWT petugas (RLS ditegakkan PostgREST) atau Worker publik untuk input mandiri.
6. Setelah acknowledgement, tandai `SYNCED`. Jika gagal, simpan error, status `FAILED`, dan jadwal backoff.
7. Data lokal tidak dihapus sebelum konfirmasi.

Pengulangan tombol/retry dengan key sama tidak boleh membuat dua catatan. Nama yang sama dengan key berbeda tetap diperbolehkan karena dapat merupakan orang/rombongan berbeda.

## 3. Retry

- Saat aplikasi dibuka dan ada sesi online.
- Saat event `online` diterima.
- Saat tombol sinkronisasi manual ditekan.
- Pada form publik ketika koneksi pulih; tidak bergantung pada Background Sync.

Backoff: 1, 2, 4, … detik, dibatasi 15 menit. Maksimal delapan percobaan dalam siklus antrean. Item yang belum jatuh tempo tidak dikirim. Kegagalan tetap terlihat dan tidak dihapus diam-diam.

## 4. Arti status pada mode demo

Mode demo tidak memiliki server. Antrean lokal dapat ditandai selesai secara lokal agar alur UI dapat diperagakan, tetapi label yang ditampilkan adalah **Lokal/Tersimpan lokal**. Ini bukan bukti sinkronisasi server. Pengujian integrasi wajib memakai Supabase/Worker nyata atau lokal.

## 5. Isolasi akun/perangkat

- Queue dan cache diberi scope akun (`ownerId` pada model lokal), acara, dan device ID.
- Input publik memakai scope `public:EVENT_UUID` agar tidak bercampur dengan cache akun.
- Saat logout online, cache akun, staff, audit, media, dan outbox akun dibersihkan.
- Saat inisialisasi menemukan akun berbeda, cache akun sebelumnya hanya dibersihkan jika tidak ada antrean yang belum terkirim. Jika ada, cache/outbox lama dipertahankan dalam scope akunnya dan tidak ditampilkan kepada akun baru.
- Setelah pull online berhasil, acara yang tidak lagi dikembalikan RLS (dihapus/dicabut) dibuang dari tampilan dan cache biasa. Payload outbox yang belum terkirim tetap disimpan untuk pemulihan, sedangkan antrean yang sudah `SYNCED` untuk acara tersebut dibersihkan.
- PR #21 menyediakan **Pengaturan → Offline → Pemulihan antrean** untuk envelope `PENDING`/`FAILED` dari acara yang aksesnya telah dicabut. Pengguna dapat mengekspor JSON; penghapusan memerlukan ekspor terbaru, konfirmasi `HAPUS`, dan validasi ulang scope. Logout tetap ditolak selagi antrean akun aktif belum selesai; jangan membersihkan data situs sebagai jalan pintas.
- Pada akun suspended, workspace diganti layar status sehingga cache tenant tidak ditampilkan. Data/outbox tetap berada di scope lokal untuk pemulihan, tetapi sinkronisasi diblokir sampai admin memulihkan akun.
- Android Auto Backup dinonaktifkan agar cache tidak dipulihkan ke perangkat lain di luar alur sinkronisasi.

Logout online ditolak dengan peringatan jika outbox akun masih memiliki perubahan yang belum terkirim. Pengguna harus menyinkronkan atau memulihkan koneksi dahulu agar pembersihan cache tidak menghapus satu-satunya salinan lokal. Status ini tetap bukan bukti bahwa data sudah ada di server.

## 6. Konflik dan batas saat ini

- Insert tamu bersifat idempotent.
- Edit/hapus pada mode online ditolak saat offline, bukan last-write-wins.
- Pembuatan acara, perubahan staff, dan upload R2 memerlukan koneksi.
- Pull dilakukan dari Supabase dengan RLS; cache lokal tetap menjadi tampilan awal jika pull gagal.
- PR #21 menarik seluruh tamu dengan keyset pagination `id` ascending, maksimal 1.000 baris per halaman. Cursor `id > afterId` menghindari pergeseran offset saat ada insert/delete. Error, ID duplikat, atau urutan yang mundur menggagalkan refresh sebelum rekonsiliasi; cache lokal dan pending insert tetap dipertahankan. Ini masih full scan, bukan incremental/delta sync, dan performa dataset besar di production belum diuji.
- Belum ada resolver three-way merge untuk perubahan field bersamaan.
- GC PR #21 hanya menghapus envelope `SYNCED` milik akun/perangkat aktif setelah tujuh hari. Envelope invalid, milik akun/perangkat lain, `PENDING`/`FAILED`, dan catatan tamu tetap dipertahankan.
- Browser dapat menghapus data situs pada tekanan storage. Settings menampilkan status `persistent`, `best-effort`, `unknown`, atau `unsupported`; `navigator.storage.persist()` hanya diminta melalui tombol. Penolakan/error tidak diklaim persisten dan persistent storage bukan jaminan backup.

## 7. SQLite native Android

`@capacitor-community/sqlite@7.0.3` dipasang untuk Capacitor 7. Pada Android native, `src/lib/native-sqlite.ts` membuka database aplikasi `bukutamu-offline` dengan tabel `local_records` dan `native_meta`.

- Setiap catat tamu/outbox baru segera disalin ke SQLite setelah transaksi IndexedDB berhasil.
- Perubahan hasil retry dan media ikut disalin; snapshot cache lain dijadwalkan setelah `loadLocal`.
- Pada startup, snapshot native dipulihkan hanya jika revisinya lebih baru daripada metadata WebView.
- Revisi monotonik mencegah dua penulisan pada milidetik sama terlewat.
- Logout yang berhasil dan reset demo menulis snapshot baru agar data yang dibersihkan tidak hidup kembali.
- Kegagalan native memunculkan peringatan; kegagalan itu tidak disamarkan sebagai sinkronisasi server.

SQLite adalah **lapisan pemulihan native**, bukan satu-satunya sumber kebenaran dan bukan pengganti server. Web/PWA tetap memakai IndexedDB dan tidak diklaim sebagai SQLite. Database native saat ini memakai mode `no-encryption` di penyimpanan privat aplikasi; perlindungan perangkat/full-disk encryption tetap diperlukan. Enkripsi field/backup terkelola dapat ditambahkan sebagai hardening lanjutan.

`cap sync` membuktikan plugin dikenali dan aset disalin. Sandbox lokal tidak memiliki JDK/perangkat, tetapi CI PR #21 [`46914995813`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995813) berhasil compile APK debug dan memverifikasi parity aset. Database native aktual, process death, dan restore perangkat tetap berstatus **NOT TESTED**.

## 8. Registrasi service worker

PR #21 mengganti wrapper registrasi client dengan modul native yang hanya berjalan pada production. Listener `controllerchange` dipasang sebelum `await navigator.serviceWorker.register('/sw.js', { scope: '/' })` agar update yang sangat cepat tidak terlewat. Modul tidak membaca `registration.waiting` dan tidak memanggil `postMessage({ type: 'SKIP_WAITING' })`; worker hasil `generateSW` tetap memiliki lifecycle plugin.

Instalasi pertama tidak me-reload halaman. Update yang mengganti controller me-reload maksimal sekali per document, bukan loop. Penolakan registrasi tertangkap dan dilaporkan melalui reporter tanpa menggagalkan bootstrap aplikasi. Enam unit test mencakup race, instalasi pertama, update, reload satu kali, dan rejection. Dua laporan service worker production lama berasal dari app `0.1.0`; perbaikan PR #21 belum dideploy sehingga belum boleh dinyatakan menyelesaikan semua kegagalan production.

## 9. Pemulihan antrean dan batasnya

Ekspor memakai format `bukutamu.outbox-recovery` versi 1 dan mempertahankan envelope serta payload tamu. Tidak ada auto-upload. Tombol hapus terkunci sebelum daftar yang sama berhasil diekspor; transaksi penghapusan memvalidasi ulang account/device/event dan status seluruh row sehingga perubahan akses tidak menyebabkan penghapusan sebagian.

JSON ini adalah salinan pemulihan, bukan sinkronisasi server atau backup penuh. Unit test membuktikan scope, ekspor, konfirmasi, validasi ulang, GC tujuh hari, dan StorageManager fail-safe. Browser CI membuktikan unduhan JSON, kunci tombol, konfirmasi `HAPUS`, dan penghapusan row pada demo. Process death dan akses dicabut di perangkat production masih memerlukan E2E manual.

## 10. Cara menguji pada perangkat nyata

1. Muat aplikasi dan acara, tutup aplikasi/browser, buka kembali.
2. Aktifkan airplane mode, catat dua tamu, lalu tutup dan buka kembali aplikasi.
3. Pastikan data dan status antrean tetap ada.
4. Pulihkan koneksi; pastikan server hanya memiliki dua catatan dan dua perangkat akhirnya memiliki rekap sama.
5. Ulangi request dengan idempotency key sama; hasil harus idempotent.
6. Logout lalu masuk akun B; data akun A tidak boleh tampil melalui UI maupun IndexedDB scope akun B.
7. Uji token kedaluwarsa, server 409/429/500, retry, dan penghentian aplikasi di tengah pengiriman.

Status pelaksanaan pengujian ada di [PENGUJIAN.md](PENGUJIAN.md).

## 11. Status verifikasi dan gerbang rilis

- **PR #21, belum dimerge/dideploy**: CI [`46914995813`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995813) PASS untuk 26 file/132 test, 65 browser assertion, Supabase/pgTAP, Android debug, dan APK parity. Tidak ada migrasi atau mutasi data production.
- **Production tetap PR #20**: aset PR #20 telah terverifikasi aktif. Main CI PR #20 PASS, tetapi smoke production terbaru terblokir 403 Managed Challenge. Check Cloudflare Workers Build PR #21 tetap FAILURE tanpa log yang dapat dibaca.
- **Tetap belum**: resolver three-way merge, incremental/delta sync, server reconnect production, process death perangkat, dan backup/restore native.
- Sebelum rilis tetap wajib: reconnect dua perangkat dengan data nyata, uji update/rollback service worker, cabut akses dengan antrean tersimpan, ekspor/pemulihan JSON, dan audit daftar outbox sebelum deploy perubahan scope.
