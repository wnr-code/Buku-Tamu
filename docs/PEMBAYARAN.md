# Pembayaran, lisensi, dan kuota tamu

## Status dan batas perubahan

Google Play Billing adalah satu-satunya provider pembayaran aplikasi. Checkout hanya tersedia di aplikasi Android, tetap **nonaktif**, dan tidak akan dibuka sampai kesiapan server/database diuji serta operator memberi persetujuan terpisah. Web/PWA hanya menampilkan katalog dan informasi bahwa pembelian dilakukan melalui aplikasi Android.

Perubahan branch ini menghapus route, kode runtime, konfigurasi, dan UI provider lama. Migration `202612030018_google_play_only_payments.sql` menonaktifkan dan menghapus baris konfigurasi provider lama, menutup pembuatan order/event baru untuk provider lama, tetapi **mempertahankan** order, event pembayaran, receipt lama, lisensi, dan migrasi historis. Migration `202612020012`, `202612020015`, serta migration RTDN historis `202612020016` tidak ditulis ulang. Migration verifikasi-only `202612030017` dan migration provider tunggal `202612030018` masih lokal serta belum diterapkan. Google Play tetap seeded `enabled=false`; perubahan ini tidak melakukan deployment, transaksi, atau perubahan Play Console.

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

Konfigurasi runtime hanya di Cloudflare Worker:

- Secret `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` — service account dengan akses yang diperlukan ke Google Play Developer API.
- Variable `GOOGLE_PLAY_PACKAGE_NAME=id.bukutamu.app` — harus cocok dengan package name aplikasi.
- Variable `GOOGLE_PLAY_CONFIG_VERIFIED=verified` — penanda operator setelah migration/test disposable, akses Developer API, pembelian internal-test, produk/base plan, dan harga dicocokkan.

Tanpa credential Developer API, pemulihan/verifikasi tidak tersedia. Tanpa readiness marker, checkout baru tertutup walaupun verifikasi token lama tetap bisa tersedia. Worker setting juga harus aktif sebelum checkout dapat dimulai. Google Play tetap disabled saat ini; jangan mengubah marker/provider ke aktif atau merilis checkout sebagai bagian dari pekerjaan ini. Service-account key tidak boleh masuk APK, `VITE_*`, Git, database publik, log, atau chat. Alur ini tidak membutuhkan Cloud Billing.

## Migration dan validasi

- `202612020012` membuat katalog, order ledger, kuota attendee, serta jalur provider lama. File tersebut adalah migration historis dan tidak diubah.
- `202612020015` menambahkan verifikasi Google Play prepaid, snapshot, idempotency, acknowledgement, dan entitlement; tidak ditulis ulang.
- `202612020016` adalah migration historis RTDN opsional yang sudah tercatat pada history remote. Integrasi runtime saat ini tidak memakai RTDN.
- `202612030017` membatasi status Google Play pada hasil verifikasi Developer API.
- `202612030018` menghapus konfigurasi alternatif, membatasi operasi provider baru ke Google Play, dan mempertahankan ledger/record lama.

Migration `202612030017`/`018` dan pgTAP `006`, `008`–`010` harus dijalankan pada database disposable sebelum migration deployment. History Supabase read-only terakhir mencatat production sampai `202612020016` dan Google Play `enabled=false`. Tidak ada perubahan database production dari pekerjaan ini.

## Checklist uji sebelum rilis di masa depan

1. Jalankan semua migration dan pgTAP pada PostgreSQL/Supabase disposable; tinjau RLS, function grants, trigger, dan data-retention assertions.
2. Verifikasi akses service account, package ID, Developer API response, dan acknowledgement melalui internal testing.
3. Uji first purchase, prepaid renewal, duplicate token, reinstall/cross-device recovery, serta offline/API failure dan retry.
4. Uji mismatch account/product/base plan/offer, expiry, refund/revoke, dan kegagalan acknowledgement tanpa menghapus entitlement lama saat verifikasi tertunda.
5. Pastikan harga dan term tetap cocok dengan konfigurasi Play Console yang disetujui. Tidak ada perubahan pada Play Console yang menjadi bagian dari migration/code ini.
6. Aktifkan provider hanya dengan persetujuan eksplisit terpisah setelah seluruh pemeriksaan lulus.

Validasi lokal pembersihan provider: `npm test` lulus 188/188 test pada 30 file; lint, Worker typecheck, production build, Wrangler dry-run, dan `git diff --check` lulus. `pglast` hanya mem-parsing SQL terluar untuk migration 017/018 dan pgTAP 006/008–010; PostgreSQL/pgTAP tidak dijalankan karena Supabase CLI, Docker, `psql`, dan `pg_prove` tidak tersedia. Browser smoke tidak berjalan karena Chromium di sandbox memerlukan `libnspr4.so` yang tidak tersedia. Tidak ada migration/deploy production, provider activation, atau transaksi. Rincian dan batas validasi: [laporan pengujian](PENGUJIAN.md).