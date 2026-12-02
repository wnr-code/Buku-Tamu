# Laporan pengujian dan kesiapan rilis

Tanggal pemeriksaan perubahan terbaru: **2 Desember 2026**. Baseline `main` setelah PR #14: CI run [`46812243119`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46812243119) PASS pada merge commit `8131a243`; security run [`46810646966`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46810646966) PASS pada commit `53b6b89`. Perubahan pemisahan Super Admin dan Universal Guestbook berikutnya diperiksa terpisah melalui PR dan CI-nya. Database CI bersifat lokal/sekali pakai; status production cloud tetap dipisahkan.

## Ringkasan hasil akhir

| Area | Status | Bukti / batas |
| --- | --- | --- |
| ESLint | PASS | `npm run lint` selesai tanpa error/warning. |
| Unit/contract test | PASS | `npm test`: **17 file, 83 test** lulus pada pemeriksaan lokal Universal Guestbook. Meliputi form adaptif seluruh kategori, validasi tujuan, ID replay publik, outbox, payload Worker, CSV, izin, cache, R2, kontrak Web+API, akses admin, purge, SQLite revision, tema, entitlement, dan sanitasi diagnostik. |
| TypeScript Web/PWA | PASS | Bagian dari `npm run build` / `tsc -b`. |
| TypeScript Cloudflare Worker | PASS | `npm run worker:check`. |
| Production build Web/PWA | PASS | Manifest, service worker, dan lazy chunks dihasilkan; 54 entry precache, sekitar 1,51 MiB. |
| Wrangler dry-run | PASS | 43,01 KiB / gzip 10,77 KiB; 56 static asset terbaca. Root config menggabungkan Web+API pada `buku-tamu`, `/api/*` Worker-first, fallback SPA native, serta binding KV/R2/cron tetap terbaca. Tidak ada auto-setup, deploy, atau runtime cloud test dari perintah ini. |
| Workers Assets routing lokal | PASS (simulasi lokal) | `/app` menghasilkan React `index.html`; `/api/health` menghasilkan JSON dengan binding R2 lokal; `/api/*` tidak dikenal menghasilkan JSON 404; manifest PWA 200. Wrangler `--local` dihentikan setelah pemeriksaan; bukan runtime cloud. |
| Dependency production audit | PASS | `npm audit --omit=dev`: **0 vulnerability** dilaporkan. |
| CI secret scan | PASS | TruffleHog pada commit upstream yang dipin lulus pada security run `46824056496` untuk commit `b59d50c`. Dependency Review di-skip sampai Dependency Graph dan `DEPENDENCY_REVIEW_ENABLED=true` diaktifkan pemilik repository. |
| Capacitor sync | PASS | `npm run android:sync`: build disalin, `@capacitor-community/sqlite@7.0.3` ditemukan. Build APK dibuktikan terpisah oleh CI di bawah. |
| Browser smoke production | PASS | **38/38 assertion**, tanpa runtime/page error. Source: `tests/browser/smoke.mjs`; dijalankan pada production build lokal. |
| Universal Guestbook mobile-first | PASS (unit + demo browser) / NOT TESTED (production cloud) | Form dua langkah, satu kolom, petunjuk/contoh, pilihan tujuan per kategori, layar 320/390 px, tombol ≥52 px, QR `#formulir`, konfirmasi, serta alur pernikahan dan kantor desa lulus. Profil sekolah/pesantren/perusahaan/hotel diuji pada konfigurasi unit; alur online production tetap belum diuji. |
| Pemisahan pengguna/Super Admin | PASS (unit + demo browser) | Menu pengguna tidak memiliki tautan admin; pengguna demo biasa dialihkan ke `/platform/access`, bukan portal; preview admin memerlukan aksi eksplisit; `/app` terkunci selama preview; keluar preview membersihkan sesi dan memulihkan workspace pengguna. Role Supabase production tetap NOT TESTED. |
| Registry dan tier tema | PASS (unit + browser) | Tepat 15 tema, ID unik, 4 Free + 11 Premium, empat preview, kategori/universal fallback. |
| Free vs Premium | PASS (unit + demo browser) | Free dapat preview Premium tetapi tombol apply terkunci; Clean Ivory dapat diterapkan tanpa langganan. Entitlement pada production Supabase tetap NOT TESTED. |
| Persistensi tema | PASS (demo browser) | Clean Ivory bertahan setelah full reload; pemeriksaan langsung IndexedDB mengonfirmasi `requestedThemeId` dan `themeId`. |
| Pencatatan dan rekap tamu | PASS (demo browser + Worker mock) | Input petugas dan publik berhasil; catatan lama tetap ada setelah perubahan tema; pencarian, persistensi, tujuan pada konfirmasi/CSV, serta payload `visit_purpose` Worker lulus. |
| Form dan galeri offline | PASS (demo browser) / NOT TESTED (reconnect production) | App shell, IndexedDB, galeri, dan tema aktif termuat setelah reload offline. Form desa dapat diisi dalam kondisi offline yang diverifikasi CDP, menghasilkan status Menunggu sinkronisasi serta outbox PENDING dengan `id === idempotencyKey` dan tujuan yang utuh. Reconnect ke Supabase production belum diuji. |
| Tampilan ukuran Android | PASS (browser viewport) | Tidak ada horizontal overflow pada dashboard/galeri 390 px. Native-only bottom sheet/transisi belum diuji pada WebView/perangkat. |
| Public API theme resolver | PASS (Worker mock) | Respons memakai `resolve_event_theme`, termasuk fallback Free. PostgREST/Supabase production belum diuji. |
| Entitlement Free/Pro/Premium/grant | PASS (unit + pgTAP CI) | Normalisasi/expiry/cache tujuh hari diuji; 18 assertion pgTAP lulus pada PostgreSQL lokal CI. Production Supabase belum diuji. |
| Error reporting Worker | PASS (mock) | Sanitasi, Web origin, Android secret, deduplikasi, pencarian fingerprint, issue mock, dan status link diuji. Bukan issue GitHub nyata. |
| Error boundary/reporter frontend | PASS (unit terbatas) | Sanitasi credential/JWT/query dan batas ukuran diuji. Pengiriman browser ke Worker production belum diuji. |
| Cache acara publik | PASS (unit) | Round-trip, expiry tujuh hari, malformed data, eviction di atas 10 acara, dan removal setelah 403/404. |
| Isolasi RLS dua owner | PASS (pgTAP CI) | 17 assertion lulus pada database lokal CI dengan dua owner, staff, dan anon. PostgREST production dengan dua token nyata tetap NOT TESTED. |
| Migrasi `0001`–`0006` | PASS (database lokal CI baseline) / BELUM DIVERIFIKASI (production) | Migrasi baseline berhasil diterapkan oleh `supabase db start` pada CI `main` run `46812243119`; enum `Acara formal` dipisahkan ke `0005`. Isi database production belum diverifikasi. |
| Migrasi universal `0007`–`0008` + pgTAP baru | PASS (database lokal CI) / BELUM DIVERIFIKASI (production) | Menambahkan lima kategori instansi dan `guests.visit_purpose` opsional beserta batas 120 karakter. Job **Supabase migrations and RLS isolation** lulus pada CI PR #15 run [`46824056627`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46824056627), termasuk langkah `Supabase pgTAP`. Delapan assertion universal berada pada `004_universal_guest_form.sql`. `supabase db start` tidak dapat dijalankan di sandbox karena Docker service tidak tersedia; database CI bersifat lokal dan bukan production. |
| pgTAP lifecycle/tema | PASS (database lokal CI baseline) | 1 setup helper, 14 assertion lifecycle, dan 18 assertion tema/entitlement/reporting lulus. CI juga menemukan dan membuktikan perbaikan guard direct-theme-write untuk JWT user. |
| Registrasi/login/reset email | NOT TESTED | Memerlukan project Auth BukuTamu dan provider email. Mode demo bukan auth nyata. |
| Bootstrap akun developer | BELUM DILAKUKAN | Target yang disetujui `bukutamu` (`gicdhnetxwnsptjicxpu`, `ap-northeast-1`). PR #1 sudah merged dan Supabase GitHub App memberi success, tetapi migration history/skema production belum diverifikasi. Tidak ada password yang disimpan atau perubahan Auth oleh agent. |
| GitHub issue otomatis | BELUM AKTIF | Token backend belum tersedia; tidak ada issue nyata yang dibuat. Dashboard menampilkan `not_configured`. Tidak ada klaim auto-fix Arena. |
| Public API/CORS/KV/R2/Turnstile cloud | SEBAGIAN / NOT TESTED | `/api/health` production merespons dan melaporkan KV/config/R2 `true`, tetapi `ok:false` karena konfigurasi Supabase runtime belum lengkap. Sinkronisasi, CORS lintas-origin, media, dan Turnstile end-to-end belum diuji. |
| Cloudflare Workers Builds | PASS (deploy baseline lama) / FAIL (PR #15) | Build production baseline `51e2bf75-eb03-44e2-b111-0c9c8a10472c` SUCCESS. Build PR terbaru `192e72c2-ac96-4e91-8056-c9bcac915e07` FAILURE tanpa error text pada check GitHub; dashboard memerlukan akses pemilik. `https://bukutamu.cgs.my.id/app` dan `/api/health` telah diperiksa pada baseline; frontend masih menampilkan data contoh sampai variabel Supabase build/runtime dilengkapi. |
| Sinkronisasi Supabase/Worker production | NOT TESTED | Supabase GitHub App success pada `main`, tetapi migration history/skema production belum diperiksa. Health Worker masih `ok:false` dan end-to-end Supabase/Worker belum diuji. |
| Build APK/AAB | PASS (debug APK CI) / NOT TESTED (AAB) | `testDebugUnitTest assembleDebug` dan upload `app-debug.apk` lulus pada CI PR #15 run [`46824056627`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46824056627) untuk perubahan Universal Guestbook. AAB release, signing, dan perangkat belum diuji. |
| Native crash capture | PASS (compile CI) / NOT TESTED (perangkat) | Plugin Java ikut compile pada build CI; process death, penyimpanan crash, dan pengiriman nyata belum diuji pada perangkat. |
| SQLite native/process death | NOT TESTED | Source dan `cap sync` lulus; perlu APK, emulator/perangkat, dan restore drill. |
| Audit aksesibilitas | NOT TESTED | Smoke visual/overflow bukan pengganti keyboard, screen reader, contrast audit, dan assistive technology. |
| Backup/pemulihan/purge produksi | NOT TESTED | Runbook tersedia; tidak ada restore drill atau penghapusan resource nyata. |
| Pembayaran/Google Play | BELUM DIIMPLEMENTASIKAN / NOT TESTED | Hanya model grant satu kali. Checkout/payment sengaja belum dibuat sebelum kebijakan entitlement dan Google Play ditetapkan. |

Rangkaian Web lokal di atas lulus. pgTAP universal tidak dapat dijalankan di sandbox karena Docker service tidak tersedia, tetapi job database PR #15 run `46824056627` telah lulus; begitu pula Web/PWA/Worker dan Android debug. **Production build `main` sebelumnya SUCCESS, tetapi health Supabase masih `ok:false`. Check Cloudflare PR #15 `192e72c2-ac96-4e91-8056-c9bcac915e07` FAIL tanpa error text yang dapat diakses; dependency review dan Supabase Preview juga tetap SKIPPED. Kegagalan dan batas ini tidak disamarkan sebagai PASS.** Persistensi browser diverifikasi langsung pada IndexedDB, bukan hanya screenshot.

## Browser smoke: 38 assertion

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
27. Preview admin aktif mengunci akses ke workspace `/app`.
28. Portal menampilkan status GitHub `not_configured` secara jujur.
29. Keluar preview admin membersihkan sesi dan memulihkan workspace pengguna.
30. Bottom navigation mobile terlihat.
31. Dashboard mobile tidak overflow.
32. Galeri ukuran Android tidak overflow.
33. App shell PWA dan IndexedDB termuat offline.
34. Galeri dan tema aktif tetap tersedia offline.
35. Browser terverifikasi benar-benar offline sebelum pengiriman publik.
36. Tamu publik dapat menyelesaikan form dan mendapat konfirmasi antrean offline.
37. Outbox IndexedDB menyimpan status PENDING, ID replay yang sama, dan tujuan terstruktur.
38. Tidak ada runtime/page error browser.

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
