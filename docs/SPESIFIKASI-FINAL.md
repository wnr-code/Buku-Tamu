# Matriks spesifikasi BukuTamu Digital

Diperbarui untuk pekerjaan branch `arena/0fe48ef3-buku-tamu`, versi aplikasi `1.1.0`. Matriks ini membedakan kode yang berfungsi, hasil test lokal, dan pekerjaan yang belum ada. **Belum ada deklarasi siap rilis/Play Store.**

## Status implementasi

| Kapabilitas | Status saat ini | Batas / langkah berikutnya |
| --- | --- | --- |
| Web/PWA + satu APK Android | ADA | Satu codebase React/Capacitor. APK `versionCode 2`, `1.1.0`; compile perangkat tetap melalui CI. |
| Offline guest outbox + idempotency | ADA | IndexedDB/Dexie, salinan SQLite native, UUID replay, scoped account cleanup. Reconnect production dan process death perangkat masih NOT TESTED. |
| Free maksimal dua acara | ADA / DATABASE & UI PRODUCTION | RPC `create_owned_event`, advisory lock per owner, direct insert dicabut, dan UI kuota sudah aktif. Event lama tidak dihapus. Kartu paket yang lebih akurat berada pada PR #20 dan menunggu deployment. |
| Kartu paket & kuota pengguna | ADA PADA PR #20 / PRODUCTION NOT TESTED | Membaca entitlement server/cache, status berbayar, quota, masa berlaku, dan label cache/demo. Tidak menampilkan harga berbayar yang belum dikonfigurasi atau checkout palsu. |
| Ingat saya & preferensi sync | ADA PADA PR #20 / PRODUCTION NOT TESTED | Penyimpanan sesi memilih local/session storage; preferensi warning background tersimpan per akun. Login/tutup browser production tetap perlu E2E. |
| Deep health Super Admin | ADA PADA PR #20 / PRODUCTION NOT TESTED | Endpoint admin menguji PostgreSQL, Auth, R2, dan dua KV secara read-only. Health publik tetap bindings-only; probe bukan pengganti RLS/data-plane/device test. |
| Tema sederhana Free | ADA | Empat tema Free dan fallback kategori; tema Premium divalidasi RPC. |
| Keamanan/privasi dasar tidak berbayar | ADA | RLS, auth, lifecycle, rate limit, validasi, R2 verification, sanitasi. Tidak dipindahkan ke entitlement Premium. |
| Tipografi/target sentuh | DIIMPLEMENTASIKAN | Skala 9–14 px dinaikkan, input 16 px, target sentuh ≥44 px, safe area; 51 browser assertion lulus pada CI PR #20. Audit screen reader/contrast masih diperlukan. |
| Super Admin payment configuration | SEBAGIAN, NYATA | Status secret server, konfigurasi non-secret, Trakteer webhook terverifikasi + dedup tanpa PII. Bukan checkout. |
| Xendit/Midtrans checkout | BELUM | Readiness secret dan panduan resmi tersedia; enable ditolak backend sampai order/webhook/rekonsiliasi lengkap. |
| Google Pay / Play Billing | BELUM | Dokumentasi membedakan payment token dan kewajiban evaluasi Play Billing untuk fitur digital. Tidak ada klaim compliance. |
| Bahasa Indonesia + English penuh | BELUM LENGKAP | Default UI saat ini Indonesia. Perlu message catalog ID/EN untuk semua layar, error backend, tanggal/laporan dan test larangan campuran. |
| Nearby Bluetooth/Wi-Fi Direct | BELUM | Tidak ada izin/toggle palsu. Desain di bawah; perlu plugin native, pairing terautentikasi, store-and-forward, multi-perangkat nyata. |
| VIP/check-in notification/area/history | BELUM | Harus memakai tamu/outbox/RLS yang sama; offline-first dan audit. |
| Seating/zona/kapasitas | BELUM | Perlu transaksi assignment, occupancy atomik, pencarian, anti-overcapacity online maupun reconciliasi offline. |
| Gift/souvenir/receipt/history | BELUM | Perlu ledger satu kali, idempotency, stok/konflik dan bukti penerimaan; bukan flag pada kartu. |
| Doorprize/no-repeat-winner | BELUM | Perlu eligible checked-in, RNG server yang diaudit, unique winner per event, display read-only. |
| Relay Error → GitHub Issues | ADA, KONFIGURASI PRODUCTION TERBATAS | Sanitasi/fingerprint/dedup/status sudah ada. Health production setelah PR #19 menunjukkan Web/Android reporter aktif, tetapi GitHub Issues `false` karena token backend belum dikonfigurasi. |
| Smart protection/anomaly/audit lanjutan | SEBAGIAN | Rate limit, idempotency, lifecycle dan audit penting tersedia; instalasi acak/anomaly join-leave Nearby belum ada. |
| Galeri foto/video/live wall | BELUM | Referensi kapabilitas saja; jangan menambah upload video sebelum consent, moderation, quota, media scanning dan retention jelas. |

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
