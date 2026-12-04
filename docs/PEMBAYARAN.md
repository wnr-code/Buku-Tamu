# Pembayaran, lisensi, dan kuota tamu

## Status dan batas perubahan

Google Play Billing adalah satu-satunya provider pembayaran aplikasi. Checkout hanya tersedia di aplikasi Android, tetap **nonaktif**, dan tidak akan dibuka sampai kesiapan server/database diuji serta operator memberi persetujuan terpisah. Web/PWA hanya menampilkan katalog dan informasi bahwa pembelian dilakukan melalui aplikasi Android.

PR #29 menghapus route, kode runtime, konfigurasi, dan UI provider lama. Migration `202612030017`/`018` sudah diterapkan di production setelah merge dan tercatat pada remote history sampai `202612030018`. Migration `018` menghapus baris konfigurasi provider lama dan menutup pembuatan order/event/receipt baru untuk jalur lama, tetapi mempertahankan ledger, lisensi, katalog, dan migrasi historis; migration terapan `202612020012`, `202612020015`, dan `202612020016` tidak ditulis ulang. Read-back sebelum/sesudah penerapan menunjukkan nol order, event, dan receipt historis; setelahnya hanya ada setting Google Play dengan `enabled=false` dan tujuh produk aktif. Worker production build dan smoke read-only lulus. Tidak ada aktivasi Google Play, transaksi, atau perubahan produk/base plan Play Console.

File export Play Console yang diberikan dibandingkan: enam product/base-plan ID, harga, durasi prepaid, dan ketentuan tetap sama; hanya status base plan berubah dari `draft` menjadi `active` pada export terbaru. Tidak ada produk, base plan, harga, kapasitas, durasi, atau term Play Console yang diubah.

## Katalog yang dipertahankan

Katalog server tetap menjadi sumber harga, kuota, durasi, product ID, dan base-plan ID. Tidak ada perubahan nilai katalog:

| Paket | Batas attendee | Harga IDR | Durasi lisensi | Product ID | Base plan |
| --- | ---: | ---: | ---: | --- | --- |
| Free | 50 | Rp0 | Selamanya | — | — |
| Starter | 200 | Rp19.000 | 2 bulan | `starter` | `prepaid-2m` |
| Basic | 350 | Rp29.000 | 2 bulan | `basic` | `prepaid-2m` |
| Standard | 850 | Rp49.000 | 2 bulan | `standard` | `prepaid-2m` |
| Plus | 1.500 | Rp99.999 | 2 bulan | `plus` | `prepaid-2m` |
| Pro | 3.000 | Rp149.000 | 3 bulan | `pro` | `prepaid-3m` |
| Unlimited | Tanpa batas | Rp500.000 | 6 bulan | `unlimited` | `prepaid-6m` |

Free adalah paket bawaan aplikasi yang berlaku selamanya: 50 attendee lintas semua acara dan satu tema universal Modern Green. Pembelian prepaid tidak memperpanjang otomatis; pembelian ulang membuat order/lisensi baru. Lisensi tumpang tindih memakai limit tertinggi, bukan penjumlahan. Tidak ada produk Play untuk Free.

## Kuota dan entitlement

- Kuota menghitung `attendee_count` pada seluruh catatan tamu semua acara milik akun, bukan jumlah baris tamu.
- Tanpa lisensi aktif atau setelah expiry, kuota kembali ke Free 50. Kuota habis, expiry, atau revoke tidak menghapus data tamu maupun outbox lokal.
- `reserve_guest_quota` mengalokasikan attendee units secara atomik di bawah advisory lock akun. Trigger mengonsumsi alokasi saat insert dan menolak insert tanpa reservasi valid. Kegagalan kuota mempertahankan baris lokal untuk dicoba kembali saat kapasitas tersedia.
- Order, lisensi, dan status pembayaran ditulis server-side. Harga, kuota, product/base plan, purchase status, serta masa berlaku dari klien tidak menjadi bukti entitlement.
- Migration baru tidak menghapus ledger finansial/entitlement historis. Status konfigurasi provider lama dibersihkan; data order/event/receipt lama tetap tersedia sebagai arsip.

## Google Play prepaid — alur tanpa RTDN

Tidak ada RTDN, Pub/Sub, webhook, audience, atau push/email notification yang digunakan atau diperlukan. Perubahan status dilakukan saat aplikasi menyediakan purchase token dan server memverifikasi token secara langsung melalui `purchases.subscriptionsv2.get`.

Worker endpoints:

- `GET /api/payments/catalog` — katalog server dan status readiness Google Play; tidak mengiklankan provider lain atau checkout Web.
- `POST /api/payments/google-play/checkout` — membuat order idempoten dengan snapshot harga, kuota, durasi, product/base plan, dan obfuscated account ID dari server.
- `POST /api/payments/google-play/verify` — memverifikasi token ke Developer API. Dapat dipanggil dengan order ID saat pembelian baru atau token saja untuk pemulihan/reinstall/perangkat lain.
- `GET /api/payments/orders/:id` — membaca order milik pengguna. Status entitlement tetap bersumber dari verifikasi server.

Saat verifikasi, backend mencocokkan pemilik order dan obfuscated account ID, purchase token yang belum digunakan pada order lain, package, product ID, base plan, prepaid/no-offer, status, purchase/start time, expiry, serta acknowledgement. Waktu server menjadi otoritas. Token mentah tidak disimpan; ledger hanya menyimpan hash token, status/event idempoten, expiry, dan snapshot order. Acknowledgement dilakukan server setelah perubahan database berhasil. Status/API yang tidak pasti menampilkan verifikasi tertunda, bukan menghapus entitlement yang sudah terverifikasi.

Aplikasi Android mencoba memulihkan token yang tersedia dari Play ketika pengguna meminta pemulihan, membuka status paket, aplikasi kembali aktif, koneksi pulih, dan setelah pembelian. Token dari Play hanya kandidat: server tetap mencari order yang cocok dengan akun, product, serta base plan, lalu meminta status terkini ke Developer API. Pemulihan lintas perangkat tidak bergantung pada local order ID. Duplicate/reused tokens ditolak dan tidak dapat memberikan lisensi kedua. Refund/revoke terdeteksi ketika token tersedia kembali dan Developer API mengonfirmasi status terminal; tanpa token yang dapat diperiksa, pembaruan dapat tertunda. Expiry server tetap membatasi akses.

Harga pada UI Android diambil dari Play Store dan dibandingkan dengan katalog sebelum tombol beli tersedia. Produk tidak ditawarkan jika product/base plan/harga tidak cocok atau tidak tersedia. Web/PWA dan platform native non-Android tidak memiliki checkout lain.

## Readiness dan credential server

Konfigurasi dibaca oleh **runtime Worker**, bukan environment build:

- `GOOGLE_PLAY_PACKAGE_NAME=id.bukutamu.app` adalah binding runtime non-secret yang dideklarasikan di `wrangler.jsonc`. Dengan begitu nama paket selalu ikut deployment Worker dan tidak bergantung pada Build Environment variable.
- **Secret** `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` tetap berada di pengaturan **Worker Runtime > Variables and Secrets** dengan tipe **Secret**. Jangan menyimpannya sebagai Build variable, variable biasa, `VITE_*`, atau memasukkannya ke Git.
- Hapus marker lama `GOOGLE_PLAY_CONFIG_VERIFIED`; kode saat ini tidak menggunakannya. Setelah Worker dideploy, muat ulang status dari `/platform`. Jika private key pernah tersimpan sebagai Variable atau terpapar, cabut key tersebut dan buat key baru tanpa membagikan nilainya. Aktivasi dari halaman `/platform` melalui Worker adalah persetujuan eksplisit Super Admin dan ditulis ke `audit_logs` dalam transaksi yang sama dengan perubahan provider (`platform.google_play_readiness_acknowledged`). Browser tidak dapat memanggil RPC aktivasi langsung.

Pengecekan konfigurasi Worker memvalidasi bentuk credential dan kecocokan package; itu **bukan** bukti akses Developer API berhasil atau pembelian internal-test. Verifikasi akses API, lakukan pembelian internal-test, dan cocokkan product/base plan/harga Play Console sebelum Super Admin mengaktifkan provider. Aktivasi hanya tersedia jika credential/package check lolos. Tanpa credential Developer API, verifikasi/pemulihan tidak tersedia; saat provider nonaktif, checkout baru tertutup sementara verifikasi dan pemulihan transaksi lama tetap dapat berjalan. RTDN/Pub/Sub tidak digunakan atau diperlukan. Service-account key tidak boleh masuk APK, `VITE_*`, Git, database publik, log, atau chat. Alur ini tidak membutuhkan Cloud Billing. Provider production terakhir dibaca sebagai nonaktif; migration audit sudah diterapkan dan Cloudflare production build setelah merge berhasil. Aktivasi belum dilakukan.

## Migration dan validasi

- `202612020012` membuat katalog, order ledger, kuota attendee, serta jalur provider lama. File tersebut adalah migration historis dan tidak diubah.
- `202612020015` menambahkan verifikasi Google Play prepaid, snapshot, idempotency, acknowledgement, dan entitlement; tidak ditulis ulang.
- `202612020016` adalah migration historis RTDN opsional yang sudah tercatat pada history remote. Integrasi runtime saat ini tidak memakai RTDN.
- `202612030017` membatasi status Google Play pada hasil verifikasi Developer API.
- `202612030018` menghapus konfigurasi alternatif, membatasi operasi provider baru ke Google Play, dan mempertahankan ledger/record lama.
- `20261204005041` mengganti readiness marker dengan pencatatan persetujuan aktivasi Super Admin secara atomik di audit log; migration ini hanya memperbarui Worker RPC dan grants, tidak mengubah katalog atau mengaktifkan provider.

Migration `202612030017`/`018` dan pgTAP `006`, `008`–`010` lulus pada database disposable di CI PR #29 ([run 47229218772](https://github.com/wnr-code/Buku-Tamu/actions/runs/47229218772)) dan CI `main` setelah merge ([run 47229853787](https://github.com/wnr-code/Buku-Tamu/actions/runs/47229853787)). Migration audit `20261204005041` dan pgTAP `011` lulus di CI PR #31 ([run 47237948536](https://github.com/wnr-code/Buku-Tamu/actions/runs/47237948536)); migration tersebut kini tercatat di Supabase production. Read-back mengonfirmasi Google Play tetap `enabled=false`; migration tidak mengubah katalog, setting, atau ledger. Cloudflare production build setelah merge lulus (build `9d8d1dac-0bc8-4623-895c-2c65f0b702d5`). Production read-only smoke ([run 47240826674](https://github.com/wnr-code/Buku-Tamu/actions/runs/47240826674)) juga lulus untuk event publik dan API; test tersebut tidak menguji sesi Super Admin `/platform` atau transaksi Google Play. Akses Developer API, pembelian internal-test, aktivasi, dan perubahan Play Console tetap belum diverifikasi.

## Checklist uji sebelum rilis di masa depan

1. Jalankan semua migration dan pgTAP pada PostgreSQL/Supabase disposable; tinjau RLS, function grants, trigger, dan data-retention assertions.
2. Verifikasi akses service account, package ID, Developer API response, dan acknowledgement melalui internal testing.
3. Uji first purchase, prepaid renewal, duplicate token, reinstall/cross-device recovery, serta offline/API failure dan retry.
4. Uji mismatch account/product/base plan/offer, expiry, refund/revoke, dan kegagalan acknowledgement tanpa menghapus entitlement lama saat verifikasi tertunda.
5. Pastikan harga dan term tetap cocok dengan konfigurasi Play Console yang disetujui. Tidak ada perubahan pada Play Console yang menjadi bagian dari migration/code ini.
6. Aktifkan provider hanya dengan persetujuan eksplisit terpisah setelah seluruh pemeriksaan lulus.

Validasi lokal pembersihan provider: `npm test` lulus 188/188 test pada 30 file; lint, Worker typecheck, production build, Wrangler dry-run, dan `git diff --check` lulus. CI PR #29 dan `main` lulus, termasuk pgTAP database disposable, browser smoke, dan Android debug build. Production Worker build serta workflow smoke read-only juga lulus. Browser smoke lokal tetap tidak dapat meluncurkan Chromium karena `libnspr4.so` tidak tersedia di sandbox. Google Play Developer API nyata, transaksi internal-test, dan perangkat APK belum diuji; provider tetap `enabled=false` dan Play Console tidak diubah. Rincian dan batas validasi: [laporan pengujian](PENGUJIAN.md).