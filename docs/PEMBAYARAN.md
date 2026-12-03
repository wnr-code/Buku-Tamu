# Pembayaran, lisensi, dan kuota tamu

## Status implementasi

Pekerjaan ini berada di branch Arena dan belum di-deploy. Migrasi `202612020012_midtrans_guest_quota_checkout.sql`, tes SQL `008_midtrans_guest_quota_checkout.sql`, koreksi batas acara `202612020013_remove_unapproved_free_event_limit.sql`, dan kebijakan tema tunggal `202612020014_single_universal_free_theme_modern_green.sql` adalah **file lokal saja**; tidak ada migrasi remote, konfigurasi production, atau transaksi live yang dijalankan.

- Web/PWA: backend Midtrans Snap checkout, rekonsiliasi status, webhook handler, katalog, dan panel paket sudah dibuat. Rumus tanda tangan telah dicocokkan dengan dokumentasi resmi Midtrans terkini: verifikasi memakai **Signature Secret Key**, sementara Server Key mengotorisasi API server. Runtime tetap **fail-closed** sampai secret Worker, environment sandbox/production, dan acknowledgement `MIDTRANS_SIGNATURE_CONFIG_VERIFIED=verified` siap. Super Admin hanya dapat mengaktifkan provider ketika readiness Worker lulus. URL notifikasi publik dan pengujian sandbox adalah prasyarat operasional sebelum production, tetapi tidak dapat diverifikasi otomatis oleh Worker. Belum ada secret production, checkout aktif, atau transaksi live.
- Android Google Play: katalog harga, kuota, product ID, dan base-plan ID final telah dicatat di migrasi lokal. Produk masih harus dibuat/diaktifkan di Play Console setelah app bundle pertama diunggah ke app. Plugin billing dan verifikasi purchase server belum dipasang. Android checkout tetap nonaktif; Midtrans checkout hanya ditawarkan pada Web/PWA dan disembunyikan di app native. Alternative billing tetap nonaktif.
- Server selalu menjadi sumber harga, status pembayaran, lisensi, dan kuota. Redirect/callback browser, token di klien, atau status `pending` tidak memberi lisensi.
- Tidak ada akses ke `wnr-code/donation-blog`, hubungan antar-repository, atau dependency dari repo tersebut.

## Katalog final yang dikonfirmasi

Katalog server disimpan di `billing_products`; checkout tidak menerima harga/limit dari klien. Katalog bersama untuk paket Web/PWA dan Google Play prepaid:

| Paket | Batas attendee | Harga IDR | Durasi lisensi |
| --- | ---: | ---: | ---: |
| Free | 50 | Rp0 | Selamanya |
| Starter | 200 | Rp19.000 | 2 bulan |
| Basic | 350 | Rp29.000 | 2 bulan |
| Standard | 850 | Rp49.000 | 2 bulan |
| Plus | 1.500 | Rp99.999 | 2 bulan |
| Pro | 3.000 | Rp149.000 | 3 bulan |
| Unlimited | Tanpa batas | Rp500.000 | 6 bulan |

Pemetaan ID Google Play final sudah disimpan di migrasi lokal. ID belum diregistrasikan di Play Console dan tetap tidak membuat checkout Android aktif:

| Paket | Product ID | Base Plan ID |
| --- | --- | --- |
| Starter | `starter` | `prepaid-2m` |
| Basic | `basic` | `prepaid-2m` |
| Standard | `standard` | `prepaid-2m` |
| Plus | `plus` | `prepaid-2m` |
| Pro | `pro` | `prepaid-3m` |
| Unlimited | `unlimited` | `prepaid-6m` |

Free adalah paket bawaan aplikasi yang berlaku selamanya: 50 attendee lintas semua acara dan satu tema universal Modern Green. Tidak ada produk Google Play berbayar untuk Free. Empat desain yang sebelumnya Free kini berstatus Premium; tema tersimpan pengguna tetap dicatat, tetapi pengguna tanpa entitlement Premium melihat fallback Modern Green. Perubahan tema tidak mengubah harga, masa aktif, atau batas produk berbayar.

## Model kuota bersama

- Kuota adalah jumlah `attendee_count` pada semua catatan tamu di semua acara milik akun; bukan jumlah baris tamu.
- Lisensi aktif yang tumpang tindih memakai limit tertinggi, bukan penjumlahan. Paket berbayar adalah prepaid tanpa perpanjangan otomatis; pembelian ulang dilakukan manual dan membuat order/lisensi baru. Tanpa lisensi aktif atau setelah lisensi berakhir, kuota kembali ke Free 50.
- Kuota habis, masa aktif berakhir, refund, atau revoke tidak menghapus catatan/data tamu maupun outbox lokal. Baris yang tertahan tetap dapat dicoba sync kembali sesuai kapasitas berikutnya.
- Harga, kuota, masa aktif, dan ID produk adalah keputusan FINAL. Jangan ubah konfigurasi/katalog tanpa persetujuan bisnis baru; aplikasi dan backend wajib memakai nilai serta ID yang sama.
- RPC `reserve_guest_quota` mengalokasikan attendee units di bawah advisory lock akun. Trigger mengonsumsi alokasi saat insert, menghitung ulang penggunaan, mengunci perubahan kuota saat update, dan menolak insert yang tidak memiliki alokasi valid.
- Alokasi lokal per perangkat mengurangi risiko perangkat offline saling menghabiskan kuota. Alokasi memiliki masa berlaku 30 hari; sync dapat meminta alokasi baru bila alokasi lama kedaluwarsa. Jika kuota tidak cukup, baris dan outbox lokal dipertahankan untuk retry; tidak ada penghapusan otomatis.
- Pengiriman publik online diperiksa secara atomik saat insert sehingga tidak dapat melampaui kapasitas yang tersisa setelah alokasi perangkat.
- Tabel `guest_quota_licenses`, `guest_quota_reservations`, `billing_orders`, `billing_provider_events`, dan `billing_products` memakai RLS/revoke/grant; pengguna memperoleh status sendiri lewat RPC entitlement/order, bukan akses tulis ke ledger.

## Web/PWA — Midtrans Snap

Worker endpoints:

- `GET /api/payments/catalog` — katalog server dan readiness provider.
- `POST /api/payments/midtrans/checkout` — membuat order internal melalui RPC, lalu membuat sesi Snap memakai nominal dari order tersebut.
- `GET /api/payments/orders/:id` — memeriksa order milik pengguna dan mengambil status Midtrans server-to-server bila siap.
- `POST /api/webhooks/midtrans` — memvalidasi notifikasi, mencocokkan order, lalu mengambil Get Status Midtrans sebelum menerapkan status.
- `POST /api/guest-quota/reservations` — meminta alokasi attendee units terikat akun/acara/perangkat.
- Staff guest sync tetap melalui `/api/sync/guests`; endpoint publik tetap `/api/public/guests`.

Webhook/status hanya memberi lisensi untuk status final yang cocok dengan order ID, nominal, mata uang, status code, fraud status, dan transaksi yang valid. Pembayaran/refund/revoke dicatat idempoten. Order yang tidak cocok masuk pemeriksaan dan tidak diberi lisensi baru. Raw notification dan credential tidak disimpan/dilog.

### Kunci tanda tangan — dokumentasi terkini telah dicocokkan

Pada 1 Desember 2026, helper dicocokkan dengan [dokumentasi resmi Access Keys](https://docs.midtrans.com/docs/access-keys) dan [HTTP(S) Notification / Webhooks](https://docs.midtrans.com/docs/https-notification-webhooks). Dokumentasi Access Keys menyatakan bahwa sejak 28 Oktober 2026, rumus notifikasi adalah `SHA512(order_id + status_code + gross_amount + SignatureSecretKey)`; Signature Secret Key berbeda dari Server Key setelah key baru dibuat atau signature secret dirotasi. Kode memakai `MIDTRANS_SIGNATURE_SECRET_KEY` untuk signature dan `MIDTRANS_SERVER_KEY` untuk Basic Auth Snap/Get Status. [Get Status API](https://docs.midtrans.com/docs/get-status-api-requests) digunakan untuk membaca status terbaru dan mencocokkan order.

Saat ini belum ada secret Midtrans yang dipasang, URL notifikasi production yang dikonfigurasi, atau uji transaksi sandbox. Sebelum mengaktifkan melalui Super Admin:

1. Simpan `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, dan `MIDTRANS_ENVIRONMENT` (`sandbox` atau `production`) di Cloudflare Worker Secrets/vars yang sesuai. Tetapkan `MIDTRANS_SIGNATURE_CONFIG_VERIFIED=verified` hanya setelah konfigurasi akun dan dokumentasi signature diperiksa. Readiness Worker memerlukan secret minimal, environment valid, dan acknowledgement ini; Worker tidak dapat memvalidasi isi secret terhadap dashboard Midtrans.
2. Atur Payment Notification URL publik ke `https://<host-worker>/api/webhooks/midtrans`. Endpoint harus dapat dijangkau Midtrans tanpa Basic Auth/IP login, dan menggunakan HTTPS.
3. Gunakan secret test/sandbox terlebih dahulu. Jalankan skenario status dan refund pada environment sandbox; jangan pernah menggunakan test order pada production.
4. `MIDTRANS_SIGNATURE_PREVIOUS_SECRET_KEY` opsional untuk menerima notifikasi terlambat dengan key lama saat rotasi. Dokumentasi Access Keys menyarankan handler menerima key lama dan baru sampai retry dengan key lama berhenti; hapus previous secret setelah masa overlap selesai.
5. `SUPABASE_SERVICE_ROLE_KEY` dan semua credential provider hanya di secret manager server. Jangan pernah memasukkannya ke Vite env, APK, konfigurasi publik, tabel, log, fixture nyata, atau chat. Tabel provider hanya menyimpan status dan konfigurasi non-rahasia.

Tombol admin meminta Worker memeriksa user sebagai Super Admin aktif dan readiness runtime sebelum memanggil RPC khusus `set_midtrans_provider_setting_by_worker` dengan service-role credential. RPC admin biasa menolak enable Midtrans (`MIDTRANS_REQUIRES_WORKER_READINESS`); RPC khusus hanya dapat dipanggil role `service_role` dan menyimpan ID Super Admin untuk audit. Checkout memerlukan status provider aktif dan readiness runtime. Webhook tetap dapat merekonsiliasi order lama selama verifikasi runtime siap, meski checkout baru sudah dinonaktifkan. Tidak ada production checkout atau transaksi live yang dilakukan dalam pengerjaan ini.

## Android — Google Play Billing prepaid

Panduan workstation untuk app bundle pertama: [`docs/ANDROID_PLAY_RELEASE.md`](ANDROID_PLAY_RELEASE.md).

Product ID/base-plan ID final tercantum pada tabel katalog, tetapi belum dibuat atau diaktifkan di Play Console. Pembuatan produk menunggu app bundle pertama diunggah untuk `id.bukutamu.app`; setelah upload, buat produk/base plan persis sesuai tabel di atas. Tidak ada plugin billing, validasi purchase token melalui Google Play Developer API, acknowledgement, RTDN, refund, atau restore flow yang diaktifkan. Android tidak dapat memulai Midtrans checkout dan Google Play checkout tetap fail-closed sampai integrasi billing serta verifikasi server selesai. Jangan mengirim service-account private key ke chat; bila integrasi backend siap, credential disimpan hanya sebagai Cloudflare Worker Secret. Alternative billing tetap dimatikan.

### Menyiapkan app bundle untuk Play Console

- Android Gradle project menargetkan `id.bukutamu.app`, `compileSdk/targetSdk 36`, AGP 8.9.1 dan Gradle wrapper 8.11.1. `npm run android:bundle` membangun web app, sync Capacitor, lalu menjalankan task `bundleRelease`.
- Bundle release wajib ditandatangani dengan upload key milik pemilik app. Gradle menerima `BUKUTAMU_UPLOAD_STORE_FILE`, `BUKUTAMU_UPLOAD_STORE_PASSWORD`, `BUKUTAMU_UPLOAD_KEY_ALIAS`, dan `BUKUTAMU_UPLOAD_KEY_PASSWORD` melalui environment; task release berhenti jika signing tidak dikonfigurasi. Simpan keystore/password di luar repository dan backup aman; jangan commit atau mengirimkannya ke chat.
- AAB yang dihasilkan berada di `android/app/build/outputs/bundle/release/app-release.aab`. Setelah itu unggah ke internal testing, lalu buat katalog prepaid menggunakan ID final. Naikkan `versionCode` untuk setiap upload lanjutan.
- Bundle bertanda tangan belum dibuat di sandbox ini: Java/JDK, Android SDK dan upload keystore tidak tersedia. Build native harus dijalankan pada workstation Android yang menyiapkan JDK 21, SDK platform/build-tools 36, dan upload key; jangan menganggap source web build sebagai AAB siap unggah.

## Pengujian dan aktivasi yang masih tertunda

Validasi kode terbaru: `npm test` (151 tes/27 berkas), `npm run worker:check`, `npm run lint`, `npm run build`, dan `git diff --check` lulus; `npm audit` 0 vulnerability setelah pembaruan Vitest dan override transitive yang kompatibel. Build masih memberi peringatan bundle utama lebih dari 500 kB. Build AAB native belum tervalidasi karena JDK, Android SDK, dan upload keystore tidak ada pada sandbox.

Migrasi-migrasi sampai `202612020012` dan pgTAP tests 007/008 juga dijalankan dalam PGlite lokal dengan schema Auth/Storage tiruan dan shim assertion TAP: migrasi berhasil diparse/dijalankan, test 007 lulus 32/32 dan test 008 lulus 49/49. Ini hanya simulasi kompatibilitas, **bukan** eksekusi Supabase PostgreSQL/pgTAP sebenarnya; Supabase CLI, Docker, `psql`, dan `pg_prove` tidak tersedia. Migrasi `202612020011` dan `202612020012` tetap lokal saja dan belum diterapkan ke database.

Sebelum enable/deploy: jalankan migrasi dan test di database disposable Supabase/Postgres sebenarnya; periksa ulang RLS, RPC, dan permission; pasang secret sandbox dan jalankan end-to-end Midtrans termasuk pending/settlement, replay, amount mismatch, refund, expire, challenge, rotasi secret, dan retry; baru pertimbangkan konfigurasi production. ID produk/base-plan Google Play sudah final, tetapi produk Play Console belum dibuat (menunggu upload app bundle pertama), dan verifikasi purchase server belum tersedia. Tidak ada production migration, deployment, checkout aktif, atau transaksi live yang dilakukan.
