# Matriks spesifikasi BukuTamu Digital

Diperbarui untuk pekerjaan branch `arena/0fe48ef3-buku-tamu`, versi aplikasi Android `1.1.1`. Matriks ini membedakan kode yang berfungsi, hasil test lokal, dan pekerjaan yang belum ada. **Belum ada deklarasi siap rilis/Play Store.**

## Status implementasi

| Kapabilitas | Status saat ini | Batas / langkah berikutnya |
| --- | --- | --- |
| Web/PWA + satu APK Android | ADA | Satu codebase React/Capacitor. APK/AAB uji berikutnya `versionCode 6`, `versionName 1.2.0` (code 4 dan 5 sudah dipakai); compile perangkat tetap melalui CI. |
| Offline guest outbox + idempotency | ADA | IndexedDB/Dexie, salinan SQLite native, UUID replay, scoped account cleanup. Reconnect production dan process death perangkat masih NOT TESTED. |
| Pagination tamu >5.000 baris | ADA PADA PR #21 / PRODUCTION DATASET BESAR NOT TESTED | Keyset `id` ascending, 1.000 baris/halaman; error/pagination tidak stabil menggagalkan refresh sebelum rekonsiliasi. Tujuh unit test termasuk 5.001 baris PASS. Incremental/delta sync belum ada. |
| Registrasi service worker fail-safe | ADA PADA PR #21 / PRODUCTION NOT TESTED | Tidak membaca `registration.waiting`; listener menangani update cepat, instalasi pertama tidak reload, update reload sekali, dan rejection dilaporkan. Enam unit test + browser CI PASS; dua laporan production lama `0.1.0` belum terbukti hilang. |
| Pemulihan outbox & persistent storage | ADA PADA PR #21 / PRODUCTION NOT TESTED | Ekspor JSON untuk antrean akses-dicabut, hapus dengan ekspor + HAPUS + validasi ulang, GC SYNCED tujuh hari, dan status/permintaan persistent storage fail-safe. Bukan backup atau auto-upload. |
| Batas jumlah acara per paket | TIDAK DITETAPKAN / MIGRATION TERCATAT REMOTE | Paket final mengatur kuota attendee lintas semua acara; batas dua acara Free tidak disepakati. Migration `202612020013_remove_unapproved_free_event_limit.sql` membuat akun bebas membuat acara tanpa batas paket dan mempertahankan override Super Admin yang diisi eksplisit. History read-only Supabase terakhir mencatat migration sampai 016, termasuk 013; runtime/kuota production belum diverifikasi oleh pekerjaan ini. |
| Kartu paket & kuota pengguna | ASET PR #20 AKTIF / SIDEBAR PR #21 / AKUN BERBAYAR NOT TESTED | Membaca entitlement server/cache, status berbayar, quota, masa berlaku, dan label cache/demo. Sidebar kini memakai sumber yang sama; belum diverifikasi dengan akun Pro/Premium production. |
| Ingat saya & preferensi sync | ASET PR #20 AKTIF / RUNTIME SESI NOT TESTED | Penyimpanan sesi memilih local/session storage; preferensi warning background tersimpan per akun. Login/tutup browser production tetap perlu E2E. |
| Deep health Super Admin | ASET PR #20 AKTIF / ENDPOINT ADMIN NOT TESTED | Endpoint admin menguji PostgreSQL, Auth, R2, dan dua KV secara read-only. Health publik tetap bindings-only; probe bukan pengganti RLS/data-plane/device test. |
| Jumlah tema Free | MIGRATION 014 TERCATAT REMOTE / RUNTIME BELUM DIVERIFIKASI | Pengguna memilih Modern Green sebagai satu-satunya tema Free universal; 14 desain lain Premium. Registry frontend dan migration `202612020014_single_universal_free_theme_modern_green.sql` mengubah tier/default/fallback serta otorisasi SQL. History read-only Supabase terakhir mencatat migration sampai 016, termasuk 014; migration tidak menulis ulang pilihan tema lama. Perilaku runtime production belum diuji melalui pekerjaan ini. |
| Keamanan/privasi dasar tidak berbayar | ADA | RLS, auth, lifecycle, rate limit, validasi, R2 verification, sanitasi. Tidak dipindahkan ke entitlement Premium. |
| Aksesibilitas dialog keyboard | ADA PADA PR #21 / AUDIT MANUAL DIPERLUKAN | ID ARIA unik, fokus awal, focus trap dua arah, Escape, dan pengembalian fokus lulus browser CI. Canvas QR dan tautan ikon memiliki accessible name. Screen reader, zoom, dan perangkat nyata masih diperlukan. |
| Audit WCAG otomatis & kontras tema | ADA PADA PR #21 / EMPAT KEADAAN LOKAL PASS | Gerbang `axe-core@4.14.1` mengaudit dashboard, dialog QR, identitas, dan tujuan pada build production dengan data demo tanpa submit. Keempat keadaan 0 violation secara lokal; invariant unit menjaga rasio teks seluruh 15 tema. Bukan audit seluruh rute/state, screen reader, atau production smoke. |
| Tipografi/target sentuh | DIIMPLEMENTASIKAN | Skala 9–14 px dinaikkan, input 16 px, target sentuh ≥44 px, safe area; browser smoke terbaru 70 assertion lulus. Kontras otomatis lulus pada cakupan empat keadaan; audit manual assistive technology masih diperlukan. |
| Super Admin payment configuration | ADA / FAIL-CLOSED | Panel hanya mengonfigurasi Google Play. Checkout tetap disabled sampai readiness Worker dan persetujuan operasional terpisah; tidak ada provider atau checkout pembayaran lain. Migration `202612030018` menghapus konfigurasi alternatif tetapi mempertahankan order/event/receipt/lisensi historis. |
| Google Play prepaid | KODE ADA / NONAKTIF | Android billing plugin, product/base-plan/price gate, service-account Developer API verification, post-commit server acknowledgement, token-only restore, dan entitlement RPC tersedia. Aplikasi menyinkronkan token pada pembelian, pembukaan status paket, app resume, koneksi pulih, dan pemulihan; API failure tetap pending dan tidak menghapus entitlement terverifikasi sebelumnya. Hanya hash token disimpan, jadi polling terjadwal tidak dilakukan; refund/revoke terdeteksi saat token tersedia. Tidak memakai RTDN/Pub/Sub/webhook. History production sampai `202612030018`; migration 017/018 dan pgTAP `006`, `008`–`010` diterapkan/diluluskan melalui PR #29 dan CI disposable. Provider tetap `enabled=false`. Export Play Console bukan bukti transaksi internal-test atau akses API; tidak ada perubahan produk, base plan, harga, durasi, atau term. |
| Bahasa Indonesia + English penuh | BELUM LENGKAP | Default UI saat ini Indonesia. Perlu message catalog ID/EN untuk semua layar, error backend, tanggal/laporan dan test larangan campuran. |
| Nearby Bluetooth/Wi-Fi Direct | BELUM | Tidak ada izin/toggle palsu. Desain di bawah; perlu plugin native, pairing terautentikasi, store-and-forward, multi-perangkat nyata. |
| VIP/check-in notification/area/history | BELUM | Harus memakai tamu/outbox/RLS yang sama; offline-first dan audit. |
| Seating/zona/kapasitas | BELUM | Perlu transaksi assignment, occupancy atomik, pencarian, anti-overcapacity online maupun reconciliasi offline. |
| Gift/souvenir/receipt/history | BELUM | Perlu ledger satu kali, idempotency, stok/konflik dan bukti penerimaan; bukan flag pada kartu. |
| Doorprize/no-repeat-winner | BELUM | Perlu eligible checked-in, RNG server yang diaudit, unique winner per event, display read-only. |
| Relay Error → GitHub Issues | ADA, KONFIGURASI PRODUCTION TERBATAS | Sanitasi/fingerprint/dedup/status sudah ada. Health production setelah PR #19 menunjukkan Web/Android reporter aktif, tetapi GitHub Issues `false` karena token backend belum dikonfigurasi. |
| Smart protection/anomaly/audit lanjutan | SEBAGIAN | Rate limit, idempotency, lifecycle dan audit penting tersedia; instalasi acak/anomaly join-leave Nearby belum ada. |
| Galeri foto/video/live wall | BELUM | Referensi kapabilitas saja; jangan menambah upload video sebelum consent, moderation, quota, media scanning dan retention jelas. |

## Hasil audit 2 Desember 2026

- **PR #20 dimerge sebagai `8595b14`**; aset aktif membuktikan bundle ter-deploy, tetapi sesi production, pembayaran, dan deep health admin belum E2E.
- **PR #21 belum dimerge/dideploy.** CI baseline [`46914995813`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995813) PASS lengkap sebelum gerbang axe: 26 file/132 test, 65 browser assertion, Supabase/pgTAP, Android debug, dan APK parity. Head perbaikan aksesibilitas lulus lokal dengan 133 test, 65 browser assertion, serta empat audit axe tanpa pelanggaran; checks CI head tetap harus diverifikasi terpisah. Tidak ada migrasi atau mutasi data production.
- Cloudflare Workers Build PR #21 tetap FAILURE tanpa log yang dapat dibaca. Production smoke [`46897260670`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46897260670) terblokir 403 Managed Challenge.
- `npm audit --omit=dev` 0 vulnerability; audit lengkap masih 10 temuan dev/build (4 moderate, 4 high, 2 critical). Tidak ada force major update yang diterapkan.
- Migrasi production tetap `0001`–`0010`; Supabase saat diperiksa ACTIVE_HEALTHY. Ini bukan pengganti data-plane/device E2E.

## Referensi produk — kapabilitas, bukan aset/desain

Penelusuran dilakukan pada halaman publik resmi; tidak ada aset, kode, teks pemasaran, atau desain proprietary yang disalin.

- [Guestbook.tv](https://guestbook.tv/en) dan [halaman profesional](https://guestbook.tv/en/professionals/): QR tanpa aplikasi untuk foto/video/pesan, galeri, live screen, PDF, multi-event, moderasi, dan kebutuhan acara besar. BukuTamu dapat belajar dari alur kontribusi yang sederhana, tetapi consent/moderasi/retensi harus dirancang sendiri.
- [Einvite.id](https://event.einvite.id/features) dan [FAQ](https://event.einvite.id/faqs): referensi untuk multi-gate, kategori VIP, seating, anti-double souvenir, doorprize dari tamu hadir, serta laporan operasional. Nama/flow domain umum dapat dipelajari; UI dan aset tidak disalin.
- [Reecap](https://www.reecap.app/): QR upload, Live Wall, audio guestbook, RSVP personal, kolaborator, statistik, dan paket per acara. Fitur media/audio bukan bagian dari implementasi branch ini.

## Desain Nearby yang harus dipenuhi sebelum diklaim

1. **Identitas:** UUID instalasi acak disimpan pada penyimpanan privat; tidak memakai IMEI, Android ID, MAC address, atau nomor telepon sebagai identifier. Identitas instalasi bukan pengganti sesi pengguna.
2. **Transport Android:** Nearby Connections dapat memakai Bluetooth/Bluetooth LE/Wi-Fi Direct sesuai perangkat dan kebijakan Google Play. Dukungan aktual bergantung versi Android, hardware, izin, lokasi pada versi tertentu, dan hasil runtime permission. Web/PWA tidak boleh mengklaim Wi-Fi Direct/Bluetooth mesh yang tidak tersedia.
3. **Jangkauan:** hanya perangkat yang berada dalam jangkauan radio atau sudah memiliki jalur relay perangkat-ke-perangkat yang hidup. Tidak ada komunikasi lintas kota tanpa internet/relay online; store-and-forward menunggu perangkat pembawa benar-benar bertemu.
4. **Bukan server HP permanen:** koordinator bersifat sementara dan dapat berpindah. Election menggunakan epoch, event ID, UUID acak, waktu monotonic, dan kemampuan perangkat; bukan IP/hostname tetap. Putus koordinator tidak boleh menghapus outbox.
5. **Pairing aman:** owner mengeluarkan sesi join berumur pendek; QR berisi event ID, session ID, nonce, expiry, dan public key—bukan JWT/service key. Persetujuan eksplisit join/leave, endpoint allowlist, batas anggota, dan pencabutan sesi. Payload dienkripsi end-to-end per sesi; Nearby endpoint ID bukan bukti identitas.
6. **Data:** paket operation-based dengan UUID operasi, UUID device, sequence, event ID, timestamp, schema version, hash payload, dan signature/MAC. Tidak membagikan seluruh database, kredensial Supabase, tamu acara lain, atau media otomatis.
7. **Idempotensi/konflik:** `event_id + operation_id` unik; dedup bertahan setelah restart. Guest baru dapat digabung. Update memakai field version/vector atau aturan eksplisit; delete memakai tombstone. Capacity/seating/gift/winner memerlukan reservasi koordinator atau status `pending_reconciliation`, bukan last-write-wins yang melanggar batas.
8. **Antrean tanpa kuota buatan:** tidak ada kuota produk pada jumlah operasi Nearby, tetapi batas teknis wajib untuk ukuran paket, disk, umur, rate, dan baterai. UI menampilkan disk penuh/backpressure dan tidak pernah melaporkan sukses ketika write gagal.
9. **Baterai:** discovery/advertising hanya saat mode Nearby dibuka/diaktfikan; backoff, batas sesi, stop on background sesuai izin, serta indikator status yang jelas.
10. **QA wajib:** minimal tiga Android fisik berbeda versi, izin ditolak, Bluetooth/location off, airplane mode, coordinator mati, join/leave berulang, dua perangkat mengedit tamu sama, paket duplikat/rusak, restart/process death, disk penuh, dan reconnect cloud. Browser mock tidak dapat menggantikan test ini.

## Desain modul acara besar

- Semua tabel membawa `event_id`/`owner_id`, RLS memakai helper akses yang ada, dan aksi sensitif menulis audit tanpa PII berlebih.
- Outbox menyimpan operasi dengan schema version dan idempotency key. Worker/server adalah otoritas final saat online; UI membedakan `local_pending`, `confirmed`, dan `conflict`.
- VIP adalah kategori tamu + alert/check-in event, bukan catatan terpisah. Seating memakai zona/meja/kapasitas dan assignment transaksional. Souvenir memakai ledger distribusi unik. Doorprize memakai eligible snapshot, draw ID, random evidence yang tidak membuka data privat, dan constraint pemenang unik.
- Notifikasi VIP tidak boleh membocorkan nama tamu pada lock screen tanpa opt-in. Layar doorprize/live display hanya menerima token read-only berumur pendek dan data minimum.

## Gerbang rilis

Critical/High yang terbuka menghalangi klaim siap rilis. Minimum berikutnya: pgTAP/RLS untuk semua tabel baru, test konflik dan offline multi-device, lint/build/Worker/browser/Android CI, audit aksesibilitas ID/EN, pengujian tiga perangkat Nearby, deep data-plane production, pembayaran webhook/order idempoten, backup/restore, baterai/performa, AAB signed dan Play policy review.
