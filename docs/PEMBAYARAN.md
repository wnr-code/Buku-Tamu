# Pembayaran, lisensi, dan kuota tamu

## Status implementasi

Pembaruan RTDN ini berada di branch Arena dan belum di-deploy. Query Supabase read-only terakhir mencatat migration sampai `202612020015_google_play_prepaid_billing.sql`, provider Google Play `enabled=false`, dan 7 produk aktif. Migration baru `202612020016_google_play_optional_rtdn.sql` serta revisi test SQL `009_google_play_prepaid_billing.sql` yang memerlukannya masih lokal dan belum dijalankan pada PostgreSQL/pgTAP. Tidak ada migration remote baru, perubahan konfigurasi production, aktivasi provider, atau transaksi live dalam pekerjaan ini.

- Web/PWA: backend Midtrans Snap checkout, rekonsiliasi status, webhook handler, katalog, dan panel paket sudah dibuat. Rumus tanda tangan telah dicocokkan dengan dokumentasi resmi Midtrans terkini: verifikasi memakai **Signature Secret Key**, sementara Server Key mengotorisasi API server. Runtime tetap **fail-closed** sampai secret Worker, environment sandbox/production, dan acknowledgement `MIDTRANS_SIGNATURE_CONFIG_VERIFIED=verified` siap. Super Admin hanya dapat mengaktifkan provider ketika readiness Worker lulus. URL notifikasi publik dan pengujian sandbox adalah prasyarat operasional sebelum production, tetapi tidak dapat diverifikasi otomatis oleh Worker. Belum ada secret production, checkout aktif, atau transaksi live.
- Android Google Play: plugin `@capgo/native-purchases@7.19.3` telah dipasang dan disinkronkan ke Gradle Android, izin Billing ditambahkan, checkout native, verifikasi token Developer API, server acknowledgement, pemulihan pembelian, dan entitlement kuota telah diimplementasikan. RTDN Pub/Sub/OIDC tetap didukung secara opsional, tetapi tidak menjadi syarat checkout/readiness. Hook `postinstall` mem-patch pemanggilan Android `Log` upstream agar purchase/offer token dan objek transaksi tidak tercetak; test regresi memeriksa source plugin terpasang. Migration 016 dan revisi test SQL yang mengujinya masih lokal; belum ada pengujian end-to-end di Play atau deployment. Provider tercatat nonaktif pada query Supabase read-only terakhir dan readiness memerlukan flag operator `GOOGLE_PLAY_CONFIG_VERIFIED=verified` setelah API, migration/tes, katalog, dan internal-test diverifikasi. Play Console/base plan tetap dikelola operator. Export Play Console terbaru yang diberikan pengguna menunjukkan keenam base plan berstatus `active` dan `prepaid`, dengan durasi/harga yang cocok dengan katalog final serta tanpa `offerId`. Ini membuktikan data export yang diberikan, bukan akses API atau transaksi internal-test. Alternative billing tetap nonaktif. Integrasi checkout ini tidak memerlukan penautan Cloud Billing; tanpa RTDN, deteksi refund/revoke dapat tertunda sampai token diverifikasi ulang.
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

Pemetaan ID Google Play final disimpan di migrasi lokal. Export Play Console terbaru yang diberikan pengguna menunjukkan keenam base plan `active`/`prepaid`, seluruh durasi dan harga sesuai katalog, serta kolom offer ID kosong. Mapping database ini tetap tidak membuktikan transaksi internal-test atau mengaktifkan checkout Android:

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

Worker endpoints:

- `POST /api/payments/google-play/checkout` — membuat order idempotent melalui RPC dengan product ID/base plan, harga, durasi, dan kuota dari katalog database. Server memberi obfuscated account ID acak khusus order; klien tidak dapat mengirim nominal atau entitlement.
- `POST /api/payments/google-play/verify` — menerima purchase token, lalu mengambil status terkini lewat Google Play Developer API `purchases.subscriptionsv2.get`. Order dapat dipulihkan dengan token saja; server mencocokkan account ID, pemilik akun, product ID, base plan, prepaid flag, status, waktu pembelian, dan masa berlaku dengan snapshot order.
- `POST /api/webhooks/google-play` — endpoint opsional untuk Pub/Sub RTDN. Jika dipakai, Worker memverifikasi OIDC/JWT Google (signature JWKS, issuer, audience, email service account terverifikasi, dan masa berlaku), lalu membaca ulang status subscription melalui Developer API. Notifikasi revoke mempercepat pencabutan lisensi; payload RTDN sendiri tidak dianggap bukti entitlement. Checkout dan verifikasi purchase token tetap berjalan tanpa endpoint/konfigurasi RTDN.

Aplikasi Android hanya menampilkan paket jika Play Store mengembalikan product/base plan yang tepat, tanpa promo offer yang bridge ini tidak dapat pilih eksplisit, serta harga IDR sama dengan katalog. Developer API response juga diperiksa server-side untuk memastikan `offerId` kosong; purchase promo/offer yang tidak didukung ditahan untuk review, bukan diberi entitlement. Di perangkat, purchase token hanya menjadi input verifikasi; server tidak mempercayai status pembelian, product mapping, nominal, atau kuota dari klien. Purchase yang lolos API Google disimpan sebagai hash token, entitlement diproses atomik dari snapshot order, dan acknowledgement server baru dipanggil setelah commit database berhasil. Jika acknowledgement gagal, verifikasi dapat dicoba kembali. Pemulihan memakai riwayat Play sebagai kandidat token, lalu server tetap memverifikasi dan mencocokkan order serta user sebelum lisensi diberikan. Alternative billing tetap nonaktif.

Migration `202612020015_google_play_prepaid_billing.sql` menambahkan snapshot order, idempotency/token-dedup, RPC service-role, dan entitlement; history read-only Supabase terakhir mencatat migration remote sampai versi ini. Migration lanjutan `202612020016_google_play_optional_rtdn.sql` memungkinkan Developer API verification mencabut order saat status `EXPIRED` memiliki expiry yang masih di masa depan, merekonsiliasi order lama yang sempat ditandai expired dengan expiry future, menonaktifkan lisensi terminal yang masih stale-active, dan mencegah respons aktif terlambat memulihkan entitlement. RTDN tetap didukung sebagai jalur notifikasi opsional. Migration 016 belum diterapkan remote, dan revisi test SQL `009_google_play_prepaid_billing.sql` belum dieksekusi dengan PostgreSQL/pgTAP; CI historis menguji migration 015 dan versi test sebelum perubahan ini. Provider tercatat nonaktif; tidak ada perubahan status provider otomatis.

### Konfigurasi dan gerbang readiness

Sebelum mengaktifkan provider, terapkan dan uji migration; pastikan app `id.bukutamu.app` memiliki produk/base plan prepaid yang aktif dan harga benar di Play Console; uji akses service account ke Google Play Developer API; dan verifikasi pembelian internal-test end-to-end. Produk/base plan dan publikasi track Play Console menjadi tanggung jawab operator; integrasi tidak mengaktifkannya. Pub/Sub/RTDN **tidak wajib** dan bukan bagian gerbang checkout. Integrasi Google Play ini juga tidak meminta, mengaktifkan, atau mengubah Cloud Billing.

Simpan hanya di Cloudflare Worker:

- Secret `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` — JSON service account dengan akses yang diperlukan ke Google Play Developer API. Ini wajib untuk checkout dan verifikasi server.
- Variable `GOOGLE_PLAY_PACKAGE_NAME=id.bukutamu.app` — harus sama dengan package name aplikasi.
- Variable `GOOGLE_PLAY_CONFIG_VERIFIED=verified` — pengakuan eksplisit operator setelah migration/tes database, akses Developer API, pembelian internal-test, semua product/base plan aktif, dan harga Play sudah diperiksa. RTDN tidak termasuk syarat acknowledgement ini. Tanpa nilai persis ini, checkout baru dan tombol enable di panel Super Admin tetap tertutup.
- **Opsional saja:** `GOOGLE_PLAY_RTDN_AUDIENCE=https://<host-publik-worker>/api/webhooks/google-play` (URL HTTPS persis pada konfigurasi Pub/Sub push OIDC; tanpa query/fragment) dan `GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL=<email-service-account-push>` (harus sama dengan email pada token OIDC). Isi keduanya hanya bila memilih RTDN; jika salah satu tidak ada, webhook RTDN tetap tertutup tetapi checkout dan Developer API verification tidak terpengaruh.

Service-account key tidak boleh dimasukkan ke APK, Vite env, database, Git, log, atau chat. Menghapus pengakuan readiness menghentikan checkout baru, tetapi tidak mematikan verifikasi order lama selama kredensial Developer API masih tersedia. RTDN hanya berjalan jika dua variabel opsional di atas lengkap. Tanpa RTDN, server tidak menyimpan purchase token mentah (hanya hash) dan tidak dapat melakukan polling terjadwal/mengetahui refund atau revoke secara spontan. Status baru diproses saat aplikasi mengirim ulang token untuk verifikasi—misalnya melalui Pulihkan pembelian—dan token masih dapat diperoleh dari Play. Karena itu, pencabutan/refund dini dapat terlambat; lisensi tetap berhenti saat expiry tersimpan tercapai. Tombol enable tetap memakai RPC Worker service-role setelah gerbang konfigurasi lulus; provider seeded nonaktif secara default. Produk unavailable di Play Store tetap tidak bisa dibeli walaupun mapping database benar.

### Menyiapkan app bundle untuk Play Console

- Android Gradle project menargetkan `id.bukutamu.app`, `compileSdk/targetSdk 36`, AGP 8.9.1 dan Gradle wrapper 8.11.1. `npm run android:bundle` membangun web app, sync Capacitor, lalu menjalankan task `bundleRelease`.
- Bundle release wajib ditandatangani dengan upload key milik pemilik app. Gradle menerima `BUKUTAMU_UPLOAD_STORE_FILE`, `BUKUTAMU_UPLOAD_STORE_PASSWORD`, `BUKUTAMU_UPLOAD_KEY_ALIAS`, dan `BUKUTAMU_UPLOAD_KEY_PASSWORD` melalui environment; task release berhenti jika signing tidak dikonfigurasi. Simpan keystore/password di luar repository dan backup aman; jangan commit atau mengirimkannya ke chat.
- AAB yang dihasilkan berada di `android/app/build/outputs/bundle/release/app-release.aab`. Setelah itu unggah ke internal testing, lalu buat katalog prepaid menggunakan ID final. Naikkan `versionCode` untuk setiap upload lanjutan.
- Sandbox lokal tidak memiliki Java/JDK atau Android SDK. Namun GitHub Actions run [47105736481](https://github.com/wnr-code/Buku-Tamu/actions/runs/47105736481) berhasil menghasilkan debug APK, signed release APK, dan signed AAB. Unduh artifact `bukutamu-debug-apk` untuk uji instalasi; `bukutamu-play-release` berisi AAB/APK bertanda tangan. Build ini bukan bukti upload Play Console, uji transaksi, atau aktivasi billing.

## Pengujian dan aktivasi yang masih tertunda

Validasi branch aktif: `npm test` lulus **188/188 test pada 31 file**, `npm run lint`, `npm run worker:check`, `npm run build`, `npm run worker:dry-run`, dan `git diff --check` lulus. Build tetap memberi peringatan nonfatal untuk chunk >500 kB. Pglast menerima syntax migration `202612020016` dan test SQL `009`, tetapi Supabase CLI/Docker/`psql`/`pg_prove` tidak tersedia sehingga pgTAP belum dieksekusi. Browser smoke terhenti karena Chromium kehilangan `libnspr4.so`; Android APK parity tidak dapat berjalan karena APK debug belum tersedia. CI terdahulu pada [run 47122531659](https://github.com/wnr-code/Buku-Tamu/actions/runs/47122531659) lulus 185 test, browser demo, Android debug, dan pgTAP `000`–`009`, tetapi tidak mencakup migration 016. Cloudflare Preview Build [ae9a235d-abd9-4438-8db1-56c72c72a837](https://dash.cloudflare.com/880c5e424f64b605d1f118776956fd0b/workers/services/view/buku-tamu/production/previews/arena-0fe48ef3-buku-tamu/builds/ae9a235d-abd9-4438-8db1-56c72c72a837) hanya Preview. Read-only query Supabase sebelumnya mencatat migration sampai `202612020015`, provider `google_play` `enabled=false`, dan 7 produk katalog aktif; tidak ada data yang diubah. Migration 016 belum diterapkan remote, akses service account Developer API dan transaksi Play nyata belum diverifikasi. Tidak ada Cloud Billing yang ditautkan atau konfigurasi production yang diubah.

Sebelumnya migration sampai `202612020012` dan pgTAP tests 007/008 pernah dijalankan dalam PGlite lokal dengan schema Auth/Storage tiruan dan shim assertion TAP. Itu hanya simulasi, **bukan** eksekusi Supabase PostgreSQL/pgTAP sebenarnya. PR CI run historis [47115880652](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880652) berhasil menerapkan migration dan menjalankan seluruh suite Supabase/pgTAP `000`–`009` pada database PostgreSQL sementara di GitHub Actions, termasuk migration `202612020015` dan versi test `009` sebelum perubahan ini. Query Supabase read-only yang lebih baru mencatat history remote sampai migration 015; migration 016 belum diterapkan. Supabase CLI, Docker, `psql`, dan `pg_prove` tidak tersedia di sandbox ini sehingga perubahan 016/revisi test belum dapat dijalankan lokal.

Sebelum enable/deploy: jalankan seluruh migration dan pgTAP tests di database disposable Supabase/Postgres sebenarnya; tinjau RLS/RPC/grants dan hasil constraint; pastikan keenam product/base plan aktif dengan harga tepat di Play Console; uji akses service account ke Google Play Developer API dan checkout/verifikasi internal-test, mismatch, retry/acknowledgement, pemulihan, expiry, serta revoke. Pub/Sub/OIDC RTDN hanya perlu diuji bila operator memilih mengonfigurasikannya; tanpa RTDN, terima bahwa deteksi refund/revoke tidak otomatis dan dapat tertunda. Penautan Cloud Billing bukan bagian dari readiness checkout Google Play ini. Jangan menyalakan provider production sebelum pemeriksaan wajib lulus. Tidak ada deployment, aktivasi provider, checkout, atau transaksi live yang dilakukan.
