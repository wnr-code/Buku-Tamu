# Laporan pengujian dan kesiapan rilis

Tanggal pemeriksaan perubahan terbaru: **2 Desember 2026**. Baseline production `main` setelah PR #19 (`26d333d`): main CI run [`46883152256`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46883152256) PASS. Production aktif telah memuat aset UI baru dan Worker dengan reporter Android; health publik tetap hanya pemeriksaan binding. Check Cloudflare `bd140e13-27ce-4f92-aea7-dbb0c487c2a9` tercatat FAILURE tanpa log yang dapat dibaca, sedangkan smoke production terblokir 403 Managed Challenge—keduanya tidak disamarkan sebagai PASS.

PR #20 menambahkan perbaikan paket/sesi/health. CI PR [`46894634313`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46894634313) PASS lengkap, termasuk 51 browser assertion dan APK parity, tetapi **belum merupakan bukti deploy production**. Cloudflare build PR `e85a40a3-8b19-400e-b731-274e717dc7d5` tetap FAILURE tanpa annotation/log. Database CI bersifat lokal/sekali pakai; tidak ada migrasi atau perubahan data production pada PR #20.

## Ringkasan hasil akhir

| Area | Status | Bukti / batas |
| --- | --- | --- |
| ESLint | PASS | `npm run lint` selesai tanpa error/warning. |
| Unit/contract test | PASS (lokal + CI PR #20) | `npm test`: **22 file, 111 test** lulus. Termasuk otorisasi endpoint hapus acara, R2/lifecycle, kuota entitlement, adapter sesi Ingat saya, preferensi sinkronisasi, deep health/degraded state, token webhook, sanitasi PII, replay idempoten, dan konfigurasi Android production. |
| TypeScript Web/PWA | PASS | Bagian dari `npm run build` / `tsc -b`. |
| TypeScript Cloudflare Worker | PASS | `npm run worker:check`. |
| Production build Web/PWA | PASS | Manifest, service worker, dan lazy chunks dihasilkan; 54 entry precache, sekitar 1,74 MiB. |
| Wrangler dry-run | PASS (branch `1.1.0`) | 56,62 KiB / gzip 13,74 KiB; 56 static asset terbaca. Root config menggabungkan Web+API pada `buku-tamu`, `/api/*` Worker-first, fallback SPA native, serta binding KV/R2/cron tetap terbaca. Tidak ada auto-setup, deploy, atau runtime cloud test dari perintah ini. |
| Workers Assets routing lokal | PASS (simulasi lokal) | `/app` menghasilkan React `index.html`; `/api/health` menghasilkan JSON dengan binding R2 lokal; `/api/*` tidak dikenal menghasilkan JSON 404; manifest PWA 200. Wrangler `--local` dihentikan setelah pemeriksaan; bukan runtime cloud. |
| Dependency production audit | PASS | `npm audit --omit=dev`: **0 vulnerability** dilaporkan. |
| CI secret scan | PASS (PR #20) | TruffleHog pada commit upstream yang dipin lulus pada security run [`46894634486`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46894634486). Dependency Review di-skip sampai Dependency Graph dan `DEPENDENCY_REVIEW_ENABLED=true` diaktifkan pemilik repository. |
| Capacitor sync | PASS | `npm run android:sync`: build disalin, `@capacitor-community/sqlite@7.0.3` ditemukan. Build APK dibuktikan terpisah oleh CI di bawah. |
| Browser smoke build production | PASS (CI PR #20) / BLOCKED (data production) | **51/51 assertion** lulus pada CI run `46894634313`, tanpa runtime/page error. Mencakup paket/demo quota, persistensi preferensi, health panel, pencarian/penghapusan admin, mobile 390 px, dan regresi offline/PWA. Ini build lokal CI dengan data demo; smoke data production tetap terblokir Managed Challenge. |
| Kontrol penghapusan Super Admin `0009` | PASS (unit + pgTAP CI) / DATABASE TERDAFTAR / RUNTIME NOT TESTED | Migrasi menambah daftar/hapus acara dan purge akun segera. pgTAP `005` memiliki 25 assertion untuk otorisasi, self/admin protection, cascade, Auth deletion, tombstone, dan audit. Migrasi production `0001`–`0010` terdaftar; tidak ada penghapusan akun/acara production yang dilakukan dalam audit sehingga runtime lifecycle tetap NOT TESTED. |
| Universal Guestbook mobile-first | PASS (unit + demo browser) / NOT TESTED (production cloud) | Form dua langkah, satu kolom, petunjuk/contoh, pilihan tujuan per kategori, layar 320/390 px, tombol ≥52 px, QR `#formulir`, konfirmasi, serta alur pernikahan dan kantor desa lulus. Profil sekolah/pesantren/perusahaan/hotel diuji pada konfigurasi unit; alur online production tetap belum diuji. |
| Pemisahan pengguna/Super Admin | PASS (unit + demo browser) | Menu pengguna tidak memiliki tautan admin; pengguna demo biasa dialihkan ke `/platform/access`, bukan portal; preview admin memerlukan aksi eksplisit; `/app` terkunci selama preview; keluar preview membersihkan sesi dan memulihkan workspace pengguna. Role Supabase production tetap NOT TESTED. |
| Registry dan tier tema | PASS (unit + browser) | Tepat 15 tema, ID unik, 4 Free + 11 Premium, empat preview, kategori/universal fallback. |
| Free vs Premium | PASS (unit + demo browser) | Free dapat preview Premium tetapi tombol apply terkunci; Clean Ivory dapat diterapkan tanpa langganan. Entitlement pada production Supabase tetap NOT TESTED. |
| Kuota dua acara Free `0010` | PASS (unit + pgTAP CI) / DATABASE & UI PRODUCTION ADA | Normalisasi quota/cache/expiry diuji. RPC memakai advisory lock per owner, direct insert dicabut, dan UI menampilkan pemakaian/alasan blokir. Migrasi production terdaftar dan aset UI kuota sudah aktif. Kartu paket lama yang menyesatkan diperbaiki pada PR #20; tampilan baru menunggu deployment PR tersebut. |
| Kartu paket & preferensi sinkronisasi | PASS (unit + browser demo PR #20) / PRODUCTION NOT TESTED | Paket/status/quota dibaca dari entitlement server/cache; mode demo diberi label pengecualian kuota. Peringatan background disimpan per akun, sedangkan hasil sync manual tetap tampil. Belum diverifikasi dengan akun Pro/Premium production. |
| Ingat saya Supabase Auth | PASS (unit adapter PR #20) / PRODUCTION NOT TESTED | Pilihan mengarahkan penulisan sesi ke localStorage atau sessionStorage, memindahkan sesi saat refresh, dan menghapus kedua salinan saat logout. Login nyata serta perilaku tutup-browser tetap perlu diuji. |
| Super Admin deep health | PASS (Worker mock + browser demo PR #20) / PRODUCTION NOT TESTED | `GET /api/platform/health` dilindungi admin dan menguji PostgreSQL/Auth/R2/config KV/rate-limit KV secara read-only dengan timeout. UI membedakan loading, operational, degraded, dan fetch error. Endpoint baru belum dipanggil pada production; probe ini bukan test RLS/submission/perangkat. |
| Persistensi tema | PASS (demo browser) | Clean Ivory bertahan setelah full reload; pemeriksaan langsung IndexedDB mengonfirmasi `requestedThemeId` dan `themeId`. |
| Pencatatan dan rekap tamu | PASS (demo browser + Worker mock) | Input petugas dan publik berhasil; catatan lama tetap ada setelah perubahan tema; pencarian, persistensi, tujuan pada konfirmasi/CSV, serta payload `visit_purpose` Worker lulus. |
| Form dan galeri offline | PASS (demo browser) / NOT TESTED (reconnect production) | App shell, IndexedDB, galeri, dan tema aktif termuat setelah reload offline. Form desa dapat diisi dalam kondisi offline yang diverifikasi CDP, menghasilkan status Menunggu sinkronisasi serta outbox PENDING dengan `id === idempotencyKey` dan tujuan yang utuh. Reconnect ke Supabase production belum diuji. |
| Tampilan ukuran Android | PASS (browser viewport) | Tidak ada horizontal overflow pada dashboard/galeri 390 px. Native-only bottom sheet/transisi belum diuji pada WebView/perangkat. |
| Public API theme resolver | PASS (Worker mock) | Respons memakai `resolve_event_theme`, termasuk fallback Free. PostgREST/Supabase production belum diuji. |
| Entitlement Free/Pro/Premium/grant | PASS (unit + pgTAP CI) | Normalisasi/expiry/cache tujuh hari diuji; 18 assertion pgTAP lulus pada PostgreSQL lokal CI. Production Supabase belum diuji. |
| Error reporting Worker | PASS (mock/source branch) | Sanitasi, Web/Capacitor origin, oversized body `413`, deduplikasi, pencarian fingerprint, issue mock, dan status link diuji. Tidak ada reporter secret pada APK. Ini bukan issue GitHub nyata atau bukti deploy Worker baru. |
| Error boundary/reporter frontend | PASS (unit terbatas) | Sanitasi credential/JWT/query dan batas ukuran diuji. Pengiriman browser ke Worker production belum diuji. |
| Cache acara publik | PASS (unit) | Round-trip, expiry tujuh hari, malformed data, eviction di atas 10 acara, dan removal setelah 403/404. |
| Isolasi RLS dua owner | PASS (pgTAP CI) | 17 assertion lulus pada database lokal CI dengan dua owner, staff, dan anon. PostgREST production dengan dua token nyata tetap NOT TESTED. |
| Migrasi `0001`–`0006` | PASS (database lokal CI) / TERDAFTAR (production) | Migrasi baseline berhasil diterapkan pada database CI; seluruh `0001`–`0010` terverifikasi terdaftar di production. Perilaku data plane production tetap belum diuji menyeluruh. |
| Migrasi universal `0007`–`0008` + pgTAP | PASS (database lokal CI) / TERDAFTAR (production) | Menambahkan lima kategori instansi dan `guests.visit_purpose` opsional beserta batas 120 karakter. Job **Supabase migrations and RLS isolation** lulus pada CI PR #15 run [`46824056627`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46824056627), termasuk langkah `Supabase pgTAP`. Delapan assertion universal berada pada `004_universal_guest_form.sql`. `supabase db start` tidak dapat dijalankan di sandbox karena Docker service tidak tersedia; database CI bersifat lokal dan bukan production. |
| pgTAP lifecycle/tema | PASS (database lokal CI baseline) | 1 setup helper, 14 assertion lifecycle, dan 18 assertion tema/entitlement/reporting lulus. CI juga menemukan dan membuktikan perbaikan guard direct-theme-write untuk JWT user. |
| Registrasi/login/reset email | SEBAGIAN | Registrasi dan email konfirmasi Supabase Auth production telah terbukti; satu akun target email-confirmed. Login Control Center, reset, redirect Site URL production, dan refresh token belum diverifikasi menyeluruh. Mode demo bukan auth nyata. |
| Bootstrap akun developer | PASS (SQL + read-back) / LOGIN UI BELUM DIVERIFIKASI | Satu akun yang dipilih pengguna pada project `bukutamu` (`gicdhnetxwnsptjicxpu`, `ap-northeast-1`) telah memiliki email confirmed, profil, dan `is_platform_admin=true`. Tidak ada kredensial yang disimpan/diubah. Login nyata `/platform` tetap perlu verifikasi terpisah. |
| GitHub issue otomatis | BELUM AKTIF | Token backend belum tersedia; tidak ada issue nyata yang dibuat. Dashboard menampilkan `not_configured`. Tidak ada klaim auto-fix Arena. |
| Public API/CORS/KV/R2/Turnstile cloud | SEBAGIAN / NOT TESTED | `/api/health` production terakhir merespons `ok:true` dengan KV/config/R2 `true`; ini bukan deep database check. Sinkronisasi, CORS lintas-origin, media, dan Turnstile end-to-end belum diuji. |
| Cloudflare Workers Builds | PRODUCTION ASET BARU AKTIF / CHECK TERBARU FAIL | Setelah PR #19, production memuat aset UI baru dan Worker dengan `reporting.android:true`. Namun check `bd140e13-27ce-4f92-aea7-dbb0c487c2a9` dan PR #20 `e85a40a3-8b19-400e-b731-274e717dc7d5` FAILURE tanpa log/annotation yang dapat dibaca. Kondisi aktif dan status check harus dilaporkan terpisah; penyebab merah memerlukan dashboard Cloudflare. |
| Sinkronisasi Supabase/Worker production | NOT TESTED (data plane terbaru) | Migrasi `0001`–`0010` terdaftar dan satu entri tamu lama membuktikan submission pernah berhasil. Namun submission versi terbaru, PostgREST/RLS dua token, media, dan lifecycle production belum diuji end-to-end. |
| Build APK/AAB | PASS (debug APK + aset CI) / RUNTIME DEVICE & AAB NOT TESTED | Audit menemukan workflow APK lama tidak mengisi konfigurasi Supabase/API sehingga dapat jatuh ke demo; APK CI lama tidak boleh dianggap build data nyata. Branch menetapkan `VITE_APP_MODE=production` dan konfigurasi publishable/API native. CI PR #20 [`46894634313`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46894634313) PASS: Cap sync production, Gradle, serta verifikasi APK final terhadap seluruh `dist` byte-for-byte. Ini belum membuktikan WebView/device, login, submission, AAB release, atau signing. |
| UI build terbaru + data production | BLOCKED (Cloudflare Managed Challenge) | Workflow `Production read-only smoke` menyajikan `dist` production melalui proxy GET-only untuk dua acara nyata pada 320/390 px dan memblok semua request non-GET. Run [`46883152252`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46883152252) membuktikan API `ja-far-iklimah` menerima **403 Managed Challenge** sebelum browser dijalankan; ini bukan PASS dan bukan regresi selector UI. Kanal web terpisah berhasil membaca kedua event nyata. Smoke tetap pada `main`/manual, bukan disembunyikan sebagai sukses. |
| Native crash capture | PASS (compile CI) / NOT TESTED (perangkat) | Plugin Java ikut compile pada build CI; process death, penyimpanan crash, dan pengiriman nyata belum diuji pada perangkat. |
| SQLite native/process death | NOT TESTED | Source dan `cap sync` lulus; perlu APK, emulator/perangkat, dan restore drill. |
| Tipografi/target sentuh | PASS (51 browser assertion) / AUDIT LANJUTAN DIPERLUKAN | Font kecil dinaikkan, input 16 px, target sentuh ≥44 px dan submit publik ≥52 px, safe-area Android. Tidak ada overflow 320/390 px. Ini bukan pengganti screen reader, contrast audit, dan assistive technology. |
| Backup/pemulihan/purge produksi | NOT TESTED | Runbook tersedia; tidak ada restore drill atau penghapusan resource nyata. |
| Konfigurasi pembayaran/Trakteer | PASS (unit + Worker mock) / NOT TESTED (production) | Tujuh test membuktikan token, readiness boolean tanpa secret, batas payload, sanitasi PII, replay/konflik, dan `entitlementGranted:false`. Panel Super Admin nyata tersedia. Belum ada webhook Trakteer production, checkout, order matching, atau grant otomatis. |
| Xendit/Midtrans/Google Pay/Play Billing | BELUM / FAIL-CLOSED | Panduan resmi dan nama secret readiness tersedia. Backend menolak enable provider yang checkout-nya belum diimplementasikan; secret tidak masuk browser/APK/tabel pengaturan. Lihat `docs/PEMBAYARAN.md`. |

Rangkaian PR #20 lulus pada CI: lint, **111 unit/contract test**, TypeScript Web/Worker, production build/PWA, Wrangler dry-run, **51 browser assertion**, Capacitor/Gradle, dan APK parity. Production setelah PR #19 sudah memuat UI/Worker baru; migrasi `0001`–`0010` terdaftar. Dua acara publik dan satu entri tamu lama berhasil dibaca tanpa write, tetapi itu bukan E2E submission terbaru. Smoke production terbaru tetap FAIL karena 403 Managed Challenge. PR #20 belum dideploy ketika laporan ini ditulis, check Cloudflare-nya merah, dan tidak ada data production yang dihapus/dibuat oleh audit atau perbaikan ini.

## Browser smoke: 51 assertion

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
```

Di sandbox ini Chromium memerlukan `AWS_EXECUTION_ENV=nodejs22.x`. `SMOKE_BASE` dapat diisi untuk memilih preview port lain, misalnya `SMOKE_BASE=http://127.0.0.1:4174`. Screenshot dan unduhan ditulis ke `.cache/browser-check` yang diabaikan Git.

## Gerbang sebelum klaim “aman/offline-ready/siap rilis”

1. Gunakan hanya project `bukutamu` (`gicdhnetxwnsptjicxpu`), pastikan CI migrasi/pgTAP lulus, backup/dry-run sesuai jalur deployment, lalu verifikasi hasil GitHub Integration dan migrasi production.
2. Setelah database berhasil dimigrasi, bootstrap akun developer melalui Auth project tersebut tanpa mencatat password; segera ganti password dari dashboard dan uji pencabutan admin.
3. Uji PostgREST/RLS dengan dua tenant, owner/staff/viewer/suspended, entitlement kedaluwarsa, grant, Pro, feature flag, serta direct-write denial.
4. Jalankan Worker dengan KV/R2 dan origin production; uji form anon, idempotency, abuse, lifecycle, dan media.
5. Pasang secret GitHub backend hanya setelah repository/scope disetujui; buat issue uji nyata, periksa deduplikasi/kuota, lalu hapus uji sesuai prosedur yang sah. Tidak ada auto-fix tanpa API resmi.
6. Uji cache metadata publik, outbox, tema offline, process death, dan reconnect pada Chrome Android serta perangkat Capacitor.
7. Build APK debug/AAB release, compile native crash plugin, dan lakukan instrumented/device test.
8. Audit aksesibilitas, privasi, restore drill, legal, dan kebijakan pembelian Google Play sebelum produksi.
