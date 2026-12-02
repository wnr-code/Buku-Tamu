# Laporan pengujian dan kesiapan rilis

Tanggal pemeriksaan perubahan terbaru: **2 Desember 2026**. PR #20 telah dimerge sebagai `8595b14`; main CI [`46897260661`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46897260661) PASS. Aset aktif membuktikan health `bindings-only`, logika Ingat saya, paket/cache/demo, dan panel health admin versi PR #20 sudah ter-deploy. Perilaku dengan sesi production tetap NOT TESTED. Production smoke [`46897260670`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46897260670) tetap FAIL karena 403 Managed Challenge.

PR #21 memperbaiki registrasi service worker, kartu paket sidebar, persistent-storage status, retensi outbox, pemulihan antrean terisolasi, pagination seluruh tamu, dan aksesibilitas. CI baseline [`46914995813`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995813) PASS lengkap sebelum gerbang axe: **26 file/132 test**, **65 browser assertion**, Supabase/pgTAP, Android debug, dan APK parity. Security [`46914995604`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995604) PASS untuk secret-scan pada baseline tersebut. Head perbaikan axe diverifikasi lokal dengan **133 test**, **65 browser assertion**, dan empat audit WCAG tanpa pelanggaran; hasil CI untuk setiap head berikutnya harus dibaca dari checks PR, bukan diwariskan dari baseline. Cloudflare Workers Build PR #21 tetap FAILURE tanpa log yang dapat dibaca. PR #21 belum dimerge/dideploy dan tidak memiliki migrasi atau perubahan data production.

## Ringkasan hasil akhir

| Area | Status | Bukti / batas |
| --- | --- | --- |
| ESLint | PASS | `npm run lint` selesai tanpa error/warning. |
| Unit/contract test | PASS (lokal head terbaru + CI baseline PR #21) | `npm test`: **26 file, 133 test** lulus secara lokal. Termasuk invariant kontras seluruh 15 tema, tujuh test keyset pagination (salah satunya 5.001 baris), enam test registrasi service worker, empat test persistent storage, empat test pemulihan/retensi outbox, serta seluruh contract Worker, R2/lifecycle, kuota, sesi, health, pembayaran, dan konfigurasi Android sebelumnya. CI baseline sebelum penambahan invariant kontras membuktikan 132 test. |
| TypeScript Web/PWA | PASS | Bagian dari `npm run build` / `tsc -b`. |
| TypeScript Cloudflare Worker | PASS | `npm run worker:check`. |
| Production build Web/PWA | PASS | Manifest, service worker, dan lazy chunks dihasilkan; **53 entry precache**, sekitar 1,75 MiB. Registrasi native tidak lagi memakai wrapper client `workbox-window`; worker hasil generateSW tetap memakai `skipWaiting`/`clientsClaim`. |
| Wrangler dry-run | PASS (branch `1.1.0`) | 56,62 KiB / gzip 13,74 KiB; 56 static asset terbaca. Root config menggabungkan Web+API pada `buku-tamu`, `/api/*` Worker-first, fallback SPA native, serta binding KV/R2/cron tetap terbaca. Tidak ada auto-setup, deploy, atau runtime cloud test dari perintah ini. |
| Workers Assets routing lokal | PASS (simulasi lokal) | `/app` menghasilkan React `index.html`; `/api/health` menghasilkan JSON dengan binding R2 lokal; `/api/*` tidak dikenal menghasilkan JSON 404; manifest PWA 200. Wrangler `--local` dihentikan setelah pemeriksaan; bukan runtime cloud. |
| Dependency production audit | PASS | `npm audit --omit=dev`: **0 vulnerability** dilaporkan. |
| CI secret scan | PASS (PR #21) | TruffleHog pada commit upstream yang dipin lulus pada security run [`46914995604`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995604). Dependency Review di-skip sampai Dependency Graph dan `DEPENDENCY_REVIEW_ENABLED=true` diaktifkan pemilik repository. |
| Capacitor sync | PASS | `npm run android:sync`: build disalin, `@capacitor-community/sqlite@7.0.3` ditemukan. Build APK dibuktikan terpisah oleh CI di bawah. |
| Browser smoke build production | PASS (CI PR #21) / BLOCKED (data production) | **65/65 assertion** lulus pada CI run `46914995813`, tanpa runtime/page error. Mencakup paket/sidebar, persistensi preferensi, health panel, pemulihan JSON + konfirmasi HAPUS, PWA offline, dan regresi mobile/admin. Ini build lokal CI dengan data demo; smoke data production tetap terblokir Managed Challenge. |
| Kontrol penghapusan Super Admin `0009` | PASS (unit + pgTAP CI) / DATABASE TERDAFTAR / RUNTIME NOT TESTED | Migrasi menambah daftar/hapus acara dan purge akun segera. pgTAP `005` memiliki 25 assertion untuk otorisasi, self/admin protection, cascade, Auth deletion, tombstone, dan audit. Migrasi production `0001`–`0010` terdaftar; tidak ada penghapusan akun/acara production yang dilakukan dalam audit sehingga runtime lifecycle tetap NOT TESTED. |
| Universal Guestbook mobile-first | PASS (unit + demo browser) / NOT TESTED (production cloud) | Form dua langkah, satu kolom, petunjuk/contoh, pilihan tujuan per kategori, layar 320/390 px, tombol ≥52 px, QR `#formulir`, konfirmasi, serta alur pernikahan dan kantor desa lulus. Profil sekolah/pesantren/perusahaan/hotel diuji pada konfigurasi unit; alur online production tetap belum diuji. |
| Pemisahan pengguna/Super Admin | PASS (unit + demo browser) | Menu pengguna tidak memiliki tautan admin; pengguna demo biasa dialihkan ke `/platform/access`, bukan portal; preview admin memerlukan aksi eksplisit; `/app` terkunci selama preview; keluar preview membersihkan sesi dan memulihkan workspace pengguna. Role Supabase production tetap NOT TESTED. |
| Registry, tier, dan kontras tema | PASS (unit + browser) | Tepat 15 tema, ID unik, 4 Free + 11 Premium, empat preview, kategori/universal fallback. Unit test menghitung rasio WCAG untuk foreground, muted, accent, dan accent-foreground pada background/surface/soft; 69 kombinasi yang semula di bawah AA diperbaiki pada sumber palet tanpa mematikan pemeriksaan. |
| Free vs Premium | PASS (unit + demo browser) | Free dapat preview Premium tetapi tombol apply terkunci; Clean Ivory dapat diterapkan tanpa langganan. Entitlement pada production Supabase tetap NOT TESTED. |
| Kuota dua acara Free `0010` | PASS (unit + pgTAP CI) / DATABASE & UI PRODUCTION ADA | Normalisasi quota/cache/expiry diuji. RPC memakai advisory lock per owner, direct insert dicabut, dan UI menampilkan pemakaian/alasan blokir. Migrasi production terdaftar dan aset UI kuota sudah aktif. Aset kartu PR #20 sudah terverifikasi aktif. Kartu sidebar yang masih hard-coded diperbaiki pada PR #21 dan baru terbukti pada browser CI, belum pada production. |
| Kartu paket & preferensi sinkronisasi | PASS (unit + browser demo) / ASET PR #20 AKTIF / AKUN BERBAYAR NOT TESTED | Paket/status/quota dibaca dari entitlement server/cache; mode demo diberi label pengecualian kuota. Sidebar memakai sumber yang sama pada PR #21. Peringatan background disimpan per akun, sedangkan hasil sync manual tetap tampil. Belum diverifikasi dengan akun Pro/Premium production. |
| Ingat saya Supabase Auth | PASS (unit adapter PR #20) / PRODUCTION NOT TESTED | Pilihan mengarahkan penulisan sesi ke localStorage atau sessionStorage, memindahkan sesi saat refresh, dan menghapus kedua salinan saat logout. Login nyata serta perilaku tutup-browser tetap perlu diuji. |
| Super Admin deep health | PASS (Worker mock + browser demo PR #20) / PRODUCTION NOT TESTED | `GET /api/platform/health` dilindungi admin dan menguji PostgreSQL/Auth/R2/config KV/rate-limit KV secara read-only dengan timeout. UI membedakan loading, operational, degraded, dan fetch error. Endpoint baru belum dipanggil pada production; probe ini bukan test RLS/submission/perangkat. |
| Persistensi tema | PASS (demo browser) | Clean Ivory bertahan setelah full reload; pemeriksaan langsung IndexedDB mengonfirmasi `requestedThemeId` dan `themeId`. |
| Pencatatan dan rekap tamu | PASS (demo browser + Worker mock) | Input petugas dan publik berhasil; catatan lama tetap ada setelah perubahan tema; pencarian, persistensi, tujuan pada konfirmasi/CSV, serta payload `visit_purpose` Worker lulus. |
| Pagination tamu >5.000 baris | PASS (unit + CI PR #21) / PRODUCTION DATASET BESAR NOT TESTED | Keyset `id` ascending menarik 1.000 baris per halaman tanpa offset. Tujuh unit test mencakup 5.001 baris, halaman tepat penuh/kosong, cursor, error halaman kedua, ID duplikat/mundur, dan kontrak halaman invalid. Partial snapshot tidak direkonsiliasi. Full scan production dan incremental sync masih belum diuji/diimplementasikan. |
| Registrasi service worker | PASS (unit + browser CI PR #21) / PRODUCTION NOT TESTED | Enam unit test membuktikan tidak ada pembacaan `registration.waiting`, rejection tertampung, instalasi pertama tidak reload, dan update yang lebih cepat dari promise tetap memicu satu reload. Browser CI kembali membuktikan app shell/form offline. Dua error production lama berasal dari `0.1.0`; belum ada bukti runtime baru menghilangkan seluruh kegagalan registrasi. |
| Pemulihan antrean & persistent storage | PASS (unit + browser CI PR #21) / PRODUCTION NOT TESTED | Antrean akun/perangkat dari acara yang tidak lagi dapat diakses dapat diekspor sebagai JSON. Penghapusan terkunci sebelum ekspor dan memerlukan HAPUS serta validasi ulang scope. Outbox `SYNCED` dipungut setelah tujuh hari tanpa menghapus tamu/PENDING/FAILED. Status persistent storage dibaca fail-safe dan permintaan hanya melalui tombol; tidak dijanjikan sebagai backup. |
| Dialog keyboard & ARIA | PASS (65 browser assertion + axe lokal) / SCREEN READER & ZOOM NOT TESTED | Judul/deskripsi memakai ID unik, fokus masuk ke dialog, Tab dan Shift+Tab terperangkap, Escape menutup, fokus kembali ke pembuka, dan autoFocus form dipertahankan. Dialog QR lulus axe setelah canvas diberi alternatif teks dan kontras diperbaiki. Ini belum menggantikan audit screen reader, zoom, dan perangkat nyata. |
| Audit WCAG otomatis | PASS (lokal production build, empat keadaan) / CI GATE | `axe-core@4.14.1` memeriksa dashboard, dialog QR, langkah identitas, dan langkah tujuan pada browser demo dengan tag WCAG 2 A/AA, 2.1 A/AA, dan 2.2 AA. Keempatnya 0 violation dan tidak ada browser error. Tidak ada rule yang dinonaktifkan; audit tidak menekan submit atau mengirim data. Cakupan ini bukan audit seluruh rute/tema/state, bukan pengganti pengujian manual, dan bukan production smoke. |
| Form dan galeri offline | PASS (demo browser) / NOT TESTED (reconnect production) | App shell, IndexedDB, galeri, dan tema aktif termuat setelah reload offline. Form desa dapat diisi dalam kondisi offline yang diverifikasi CDP, menghasilkan status Menunggu sinkronisasi serta outbox PENDING dengan `id === idempotencyKey` dan tujuan yang utuh. Reconnect ke Supabase production belum diuji. |
| Tampilan ukuran Android | PASS (browser viewport) | Tidak ada horizontal overflow pada dashboard/galeri 390 px. Native-only bottom sheet/transisi belum diuji pada WebView/perangkat. |
| Public API theme resolver | PASS (Worker mock) | Respons memakai `resolve_event_theme`, termasuk fallback Free. PostgREST/Supabase production belum diuji. |
| Entitlement Free/Pro/Premium/grant | PASS (unit + pgTAP CI) | Normalisasi/expiry/cache tujuh hari diuji; 18 assertion pgTAP lulus pada PostgreSQL lokal CI. Production Supabase belum diuji. |
| Error reporting Worker | PASS (mock/source branch) | Sanitasi, Web/Capacitor origin, oversized body `413`, deduplikasi, pencarian fingerprint, issue mock, dan status link diuji. Tidak ada reporter secret pada APK. Ini bukan issue GitHub nyata atau bukti deploy Worker baru. |
| Error boundary/reporter frontend | PASS (unit terbatas) | Sanitasi credential/JWT/query dan batas ukuran diuji. Audit read-only production menemukan dua laporan `service-worker` dari app `0.1.0` (`waiting` dan `Rejected`); Auth/DB/REST/Storage Supabase saat diperiksa sehat. Pengiriman browser dan registrasi versi PR #21 ke production belum diuji. |
| Cache acara publik | PASS (unit) | Round-trip, expiry tujuh hari, malformed data, eviction di atas 10 acara, dan removal setelah 403/404. |
| Isolasi RLS dua owner | PASS (pgTAP CI) | 17 assertion lulus pada database lokal CI dengan dua owner, staff, dan anon. PostgREST production dengan dua token nyata tetap NOT TESTED. |
| Migrasi `0001`–`0006` | PASS (database lokal CI) / TERDAFTAR (production) | Migrasi baseline berhasil diterapkan pada database CI; seluruh `0001`–`0010` terverifikasi terdaftar di production. Perilaku data plane production tetap belum diuji menyeluruh. |
| Migrasi universal `0007`–`0008` + pgTAP | PASS (database lokal CI) / TERDAFTAR (production) | Menambahkan lima kategori instansi dan `guests.visit_purpose` opsional beserta batas 120 karakter. Job **Supabase migrations and RLS isolation** lulus pada CI PR #15 run [`46824056627`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46824056627), termasuk langkah `Supabase pgTAP`. Delapan assertion universal berada pada `004_universal_guest_form.sql`. `supabase db start` tidak dapat dijalankan di sandbox karena Docker service tidak tersedia; database CI bersifat lokal dan bukan production. |
| pgTAP lifecycle/tema | PASS (database lokal CI baseline) | 1 setup helper, 14 assertion lifecycle, dan 18 assertion tema/entitlement/reporting lulus. CI juga menemukan dan membuktikan perbaikan guard direct-theme-write untuk JWT user. |
| Registrasi/login/reset email | SEBAGIAN | Registrasi dan email konfirmasi Supabase Auth production telah terbukti; satu akun target email-confirmed. Login Control Center, reset, redirect Site URL production, dan refresh token belum diverifikasi menyeluruh. Mode demo bukan auth nyata. |
| Bootstrap akun developer | PASS (SQL + read-back) / LOGIN UI BELUM DIVERIFIKASI | Satu akun yang dipilih pengguna pada project `bukutamu` (`gicdhnetxwnsptjicxpu`, `ap-northeast-1`) telah memiliki email confirmed, profil, dan `is_platform_admin=true`. Tidak ada kredensial yang disimpan/diubah. Login nyata `/platform` tetap perlu verifikasi terpisah. |
| GitHub issue otomatis | BELUM AKTIF | Token backend belum tersedia; tidak ada issue nyata yang dibuat. Dashboard menampilkan `not_configured`. Tidak ada klaim auto-fix Arena. |
| Public API/CORS/KV/R2/Turnstile cloud | SEBAGIAN / NOT TESTED | `/api/health` production terakhir merespons `ok:true` dengan KV/config/R2 `true`; ini bukan deep database check. Sinkronisasi, CORS lintas-origin, media, dan Turnstile end-to-end belum diuji. |
| Cloudflare Workers Builds | ASET PR #20 AKTIF / CHECK TERBARU FAIL | Aset PR #20 sudah terbaca aktif. Check main dan PR #21 tetap FAILURE tanpa log/annotation yang dapat dibaca. Kondisi aktif dan status check harus dilaporkan terpisah; penyebab merah memerlukan dashboard Cloudflare. |
| Sinkronisasi Supabase/Worker production | NOT TESTED (data plane terbaru) | Migrasi `0001`–`0010` terdaftar dan satu entri tamu lama membuktikan submission pernah berhasil. Namun submission versi terbaru, PostgREST/RLS dua token, media, dan lifecycle production belum diuji end-to-end. |
| Build APK/AAB | PASS (debug APK + aset CI) / RUNTIME DEVICE & AAB NOT TESTED | Audit menemukan workflow APK lama tidak mengisi konfigurasi Supabase/API sehingga dapat jatuh ke demo; APK CI lama tidak boleh dianggap build data nyata. Branch menetapkan `VITE_APP_MODE=production` dan konfigurasi publishable/API native. CI PR #21 [`46914995813`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995813) PASS: Cap sync production, Gradle, serta verifikasi APK final terhadap seluruh `dist` byte-for-byte. Ini belum membuktikan WebView/device, login, submission, AAB release, atau signing. |
| UI build terbaru + data production | BLOCKED (Cloudflare Managed Challenge) | Workflow `Production read-only smoke` menyajikan `dist` production melalui proxy GET-only untuk dua acara nyata pada 320/390 px dan memblok semua request non-GET. Run [`46883152252`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46883152252) membuktikan API `ja-far-iklimah` menerima **403 Managed Challenge** sebelum browser dijalankan; ini bukan PASS dan bukan regresi selector UI. Kanal web terpisah berhasil membaca kedua event nyata. Smoke tetap pada `main`/manual, bukan disembunyikan sebagai sukses. |
| Native crash capture | PASS (compile CI) / NOT TESTED (perangkat) | Plugin Java ikut compile pada build CI; process death, penyimpanan crash, dan pengiriman nyata belum diuji pada perangkat. |
| SQLite native/process death | NOT TESTED | Source dan `cap sync` lulus; perlu APK, emulator/perangkat, dan restore drill. |
| Tipografi/target sentuh | PASS (65 browser assertion + audit kontras empat keadaan) / AUDIT MANUAL DIPERLUKAN | Font kecil dinaikkan, input 16 px, target sentuh ≥44 px dan submit publik ≥52 px, safe-area Android. Tidak ada overflow 320/390 px. Kontras shell/modal dan seluruh palet diperiksa otomatis pada cakupan yang dijelaskan di atas; screen reader, zoom, dan assistive technology tetap NOT TESTED. |
| Backup/pemulihan/purge produksi | NOT TESTED | Runbook tersedia; tidak ada restore drill atau penghapusan resource nyata. |
| Konfigurasi pembayaran/Trakteer | PASS (unit + Worker mock) / NOT TESTED (production) | Tujuh test membuktikan token, readiness boolean tanpa secret, batas payload, sanitasi PII, replay/konflik, dan `entitlementGranted:false`. Panel Super Admin nyata tersedia. Belum ada webhook Trakteer production, checkout, order matching, atau grant otomatis. |
| Xendit/Midtrans/Google Pay/Play Billing | BELUM / FAIL-CLOSED | Panduan resmi dan nama secret readiness tersedia. Backend menolak enable provider yang checkout-nya belum diimplementasikan; secret tidak masuk browser/APK/tabel pengaturan. Lihat `docs/PEMBAYARAN.md`. |

CI baseline PR #21 lulus: lint, **132 unit/contract test**, TypeScript Web/Worker, production build/PWA, Wrangler dry-run, **65 browser assertion**, Supabase/pgTAP, Capacitor/Gradle, dan APK parity. Head perbaikan aksesibilitas lulus lokal dengan **133 test**, 65 browser assertion, dan empat audit axe tanpa pelanggaran; CI head tersebut tetap merupakan bukti terpisah. PR #20 sudah dimerge dan asetnya terbukti aktif; PR #21 belum dimerge/dideploy. Migrasi production tetap `0001`–`0010` dan tidak berubah oleh PR #21. Smoke production terbaru tetap FAIL karena 403 Managed Challenge. Check Cloudflare terbaru merah tanpa log; tidak ada data production yang dihapus/dibuat oleh audit atau perbaikan ini. Dependency production audit 0, sedangkan audit lengkap masih memiliki **10 temuan dev/build** (4 moderate, 4 high, 2 critical) dan tidak diselesaikan dengan force major upgrade.

## Browser smoke: 65 assertion

1. Dashboard demo termuat.
2. Menu akun pengguna tidak memiliki tautan Super Admin.
3. QR mengarah langsung ke anchor formulir tamu.
4. Entri tamu petugas muncul pada rekap.
5. Tamu bertahan setelah reload dan pencarian.
6. Satu file CSV berhasil diunduh.
7. CSV memuat tamu hasil filter dan tidak memuat tamu lain.
8. Filter kategori pernikahan + Clean Ivory universal menghasilkan empat kartu.
9. Setiap tema memiliki empat mode preview.
10. Free dapat preview Premium tetapi tidak dapat apply.
11. Tema Free bertahan setelah full reload.
12. Tema terpilih mencapai halaman publik.
13. Form publik dimulai hanya dengan langkah identitas singkat.
14. Form pada lebar 320 px tidak memiliki horizontal overflow.
15. Form pernikahan menyediakan empat pilihan hubungan yang jelas.
16. Pilihan tujuan mobile tetap satu kolom.
17. Target tombol kirim mobile minimal 52 px.
18. Konfirmasi sukses tamu publik tampil.
19. Tujuan terstruktur muncul pada konfirmasi.
20. Halaman publik tidak memiliki horizontal overflow.
21. Form kantor desa menyesuaikan tujuan dan contoh, tanpa istilah mempelai.
22. Tamu desa berhasil mengirim dan melihat layanan yang dipilih.
23. Perubahan tema tidak menghapus catatan tamu.
24. Pengguna demo biasa tidak dapat membuka portal admin secara langsung.
25. Portal Super Admin demo terpisah termuat setelah aksi eksplisit.
26. Control Center Super Admin mobile tidak memiliki horizontal page overflow.
27. Super Admin dapat mencari acara pengguna.
28. Administrasi acara mobile tetap berada dalam viewport.
29. Penghapusan acara yang tidak dapat dibatalkan memerlukan konfirmasi ketik.
30. Mengetik HAPUS mengaktifkan konfirmasi eksplisit hapus acara.
31. Akun pengguna eligible memiliki kontrol hapus eksplisit.
32. Dialog akun menjelaskan penghapusan Auth dan sifat tidak dapat dibatalkan.
33. Penghapusan akun juga memerlukan konfirmasi HAPUS.
34. Preview admin aktif mengunci akses ke workspace `/app`.
35. Portal menampilkan status GitHub `not_configured` secara jujur.
36. Keluar preview admin membersihkan sesi dan memulihkan workspace pengguna.
37. Bottom navigation mobile terlihat.
38. Dashboard mobile tidak overflow.
39. Galeri ukuran Android tidak overflow.
40. App shell PWA dan IndexedDB termuat offline.
41. Galeri dan tema aktif tetap tersedia offline.
42. Browser terverifikasi benar-benar offline sebelum pengiriman publik.
43. Tamu publik dapat menyelesaikan form dan mendapat konfirmasi antrean offline.
44. Outbox IndexedDB menyimpan status PENDING, ID replay yang sama, dan tujuan terstruktur.
45. Tidak ada runtime/page error browser.
46. Kartu paket memakai entitlement dan menjelaskan pengecualian kuota demo.
47. Peringatan sinkronisasi otomatis dapat dinonaktifkan.
48. Preferensi disimpan pada key per akun.
49. Preferensi bertahan setelah full reload.
50. Overview admin menampilkan health panel dengan label demo eksplisit.
51. Health lengkap mencakup PostgreSQL, Auth, Worker, R2, config KV, dan rate-limit KV.
52. Kartu paket sidebar memakai entitlement dan menjelaskan pengecualian kuota demo.
53. Antrean dari acara yang aksesnya dicabut muncul pada UI pemulihan.
54. Penghapusan antrean terkunci sebelum ekspor JSON.
55. Status persistent storage tampil tanpa mengasumsikan jaminan.
56. Tepat satu file JSON pemulihan diunduh.
57. JSON mempertahankan payload tamu yang terisolasi.
58. Ekspor berhasil membuka kontrol penghapusan eksplisit.
59. Konfirmasi HAPUS hanya menghapus baris outbox yang disetujui.
60. Judul dan deskripsi dialog memakai ID ARIA unik dan terhubung.
61. Fokus keyboard masuk ke dialog saat dibuka.
62. Tab dari kontrol terakhir kembali ke kontrol pertama.
63. Shift+Tab dari kontrol pertama kembali ke kontrol terakhir.
64. Penutupan dialog mengembalikan fokus ke tombol pembuka.
65. Form dialog mempertahankan fokus awal pada field yang ditentukan.

## Perintah reproduksi

```bash
npm ci
npm run lint
npm test
npm run worker:check
npm run build
npx cap sync android
npm run worker:dry-run
npm audit --omit=dev
```

Browser smoke memakai dependency terpisah agar binary Chromium tidak menjadi dependency aplikasi atau masuk Git:

```bash
npm --prefix tests/browser ci
npm run build
npm run preview -- --host 0.0.0.0 --port 4173
# terminal lain
npm run test:browser
npm run test:accessibility
```

Di sandbox ini Chromium memerlukan `AWS_EXECUTION_ENV=nodejs22.x`; pada image yang library NSS-nya tidak berada di path default, gunakan juga `LD_LIBRARY_PATH=/tmp/al2023/lib`. `SMOKE_BASE` dapat diisi untuk memilih preview port lain, misalnya `SMOKE_BASE=http://127.0.0.1:4174`. Screenshot dan unduhan smoke ditulis ke `.cache/browser-check` yang diabaikan Git. Audit axe menulis laporan per keadaan dan `summary.json` ke `.cache/browser-check/accessibility`; screenshot audit hanya dibuat saat ada pelanggaran. CI mengunggah laporan sukses sebagai `browser-accessibility-report` dan seluruh diagnostic sebagai `browser-smoke-failure` saat gagal.

## Gerbang sebelum klaim “aman/offline-ready/siap rilis”

1. Gunakan hanya project `bukutamu` (`gicdhnetxwnsptjicxpu`), pastikan CI migrasi/pgTAP lulus, backup/dry-run sesuai jalur deployment, lalu verifikasi hasil GitHub Integration dan migrasi production.
2. Setelah database berhasil dimigrasi, bootstrap akun developer melalui Auth project tersebut tanpa mencatat password; segera ganti password dari dashboard dan uji pencabutan admin.
3. Uji PostgREST/RLS dengan dua tenant, owner/staff/viewer/suspended, entitlement kedaluwarsa, grant, Pro, feature flag, serta direct-write denial.
4. Jalankan Worker dengan KV/R2 dan origin production; uji form anon, idempotency, abuse, lifecycle, dan media.
5. Pasang secret GitHub backend hanya setelah repository/scope disetujui; buat issue uji nyata, periksa deduplikasi/kuota, lalu hapus uji sesuai prosedur yang sah. Tidak ada auto-fix tanpa API resmi.
6. Uji cache metadata publik, outbox, tema offline, process death, dan reconnect pada Chrome Android serta perangkat Capacitor.
7. Build APK debug/AAB release, compile native crash plugin, dan lakukan instrumented/device test.
8. Audit aksesibilitas, privasi, restore drill, legal, dan kebijakan pembelian Google Play sebelum produksi.
