# Laporan pengujian dan kesiapan rilis

Tanggal pemeriksaan perubahan terbaru: **2 Desember 2026**. Baseline `main` setelah PR #14: CI run [`46812243119`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46812243119) PASS pada merge commit `8131a243`; security run [`46810646966`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46810646966) PASS pada commit `53b6b89`. Perubahan pemisahan Super Admin berikutnya diperiksa terpisah melalui PR dan CI-nya. Database CI bersifat lokal/sekali pakai; status production cloud tetap dipisahkan.

## Ringkasan hasil akhir

| Area | Status | Bukti / batas |
| --- | --- | --- |
| ESLint | PASS | `npm run lint` selesai tanpa error/warning. |
| Unit/contract test | PASS | `npm test`: **16 file, 76 test** lulus pada pemeriksaan lokal pemisahan Super Admin. Meliputi validasi, outbox, izin, cache, R2, Worker, kontrak config Web+API, akses workspace admin, purge, SQLite revision, tema, entitlement, sanitasi diagnostik, dan cache acara publik. |
| TypeScript Web/PWA | PASS | Bagian dari `npm run build` / `tsc -b`. |
| TypeScript Cloudflare Worker | PASS | `npm run worker:check`. |
| Production build Web/PWA | PASS | Manifest, service worker, dan lazy chunks dihasilkan; 54 entry precache, sekitar 1,49 MiB. |
| Wrangler dry-run | PASS | 42,79 KiB / gzip 10,73 KiB; 56 static asset terbaca. Root config menggabungkan Web+API pada `buku-tamu`, `/api/*` Worker-first, fallback SPA native, serta binding KV/R2/cron tetap terbaca. Tidak ada auto-setup, deploy, atau runtime cloud test dari perintah ini. |
| Workers Assets routing lokal | PASS (simulasi lokal) | `/app` menghasilkan React `index.html`; `/api/health` menghasilkan JSON dengan binding R2 lokal; `/api/*` tidak dikenal menghasilkan JSON 404; manifest PWA 200. Wrangler `--local` dihentikan setelah pemeriksaan; bukan runtime cloud. |
| Dependency production audit | PASS | `npm audit --omit=dev`: **0 vulnerability** dilaporkan. |
| CI secret scan | PASS | TruffleHog pada commit upstream yang dipin lulus pada security run `46810646966`. Dependency Review di-skip sampai Dependency Graph dan `DEPENDENCY_REVIEW_ENABLED=true` diaktifkan pemilik repository. |
| Capacitor sync | PASS | `npm run android:sync`: build disalin, `@capacitor-community/sqlite@7.0.3` ditemukan. Build APK dibuktikan terpisah oleh CI di bawah. |
| Browser smoke production | PASS | **26/26 assertion**, tanpa runtime/page error. Source: `tests/browser/smoke.mjs`. |
| Pemisahan pengguna/Super Admin | PASS (unit + demo browser) | Menu pengguna tidak memiliki tautan admin; pengguna demo biasa dialihkan ke `/platform/access`, bukan portal; preview admin memerlukan aksi eksplisit; `/app` terkunci selama preview; keluar preview membersihkan sesi dan memulihkan workspace pengguna. Role Supabase production tetap NOT TESTED. |
| Registry dan tier tema | PASS (unit + browser) | Tepat 15 tema, ID unik, 4 Free + 11 Premium, empat preview, kategori/universal fallback. |
| Free vs Premium | PASS (unit + demo browser) | Free dapat preview Premium tetapi tombol apply terkunci; Clean Ivory dapat diterapkan tanpa langganan. Entitlement pada production Supabase tetap NOT TESTED. |
| Persistensi tema | PASS (demo browser) | Clean Ivory bertahan setelah full reload; pemeriksaan langsung IndexedDB mengonfirmasi `requestedThemeId` dan `themeId`. |
| Pencatatan tamu tidak berubah | PASS (demo browser) | Input petugas dan publik berhasil; catatan lama tetap ada setelah perubahan tema; pencarian, persistensi, dan CSV tetap lulus. |
| Galeri/tema offline | PASS (demo browser) | App shell, IndexedDB, galeri, dan tema aktif termuat setelah reload offline. Cache metadata publik production diuji pada level unit, bukan cloud end-to-end. |
| Tampilan ukuran Android | PASS (browser viewport) | Tidak ada horizontal overflow pada dashboard/galeri 390 px. Native-only bottom sheet/transisi belum diuji pada WebView/perangkat. |
| Public API theme resolver | PASS (Worker mock) | Respons memakai `resolve_event_theme`, termasuk fallback Free. PostgREST/Supabase production belum diuji. |
| Entitlement Free/Pro/Premium/grant | PASS (unit + pgTAP CI) | Normalisasi/expiry/cache tujuh hari diuji; 18 assertion pgTAP lulus pada PostgreSQL lokal CI. Production Supabase belum diuji. |
| Error reporting Worker | PASS (mock) | Sanitasi, Web origin, Android secret, deduplikasi, pencarian fingerprint, issue mock, dan status link diuji. Bukan issue GitHub nyata. |
| Error boundary/reporter frontend | PASS (unit terbatas) | Sanitasi credential/JWT/query dan batas ukuran diuji. Pengiriman browser ke Worker production belum diuji. |
| Cache acara publik | PASS (unit) | Round-trip, expiry tujuh hari, malformed data, eviction di atas 10 acara, dan removal setelah 403/404. |
| Isolasi RLS dua owner | PASS (pgTAP CI) | 17 assertion lulus pada database lokal CI dengan dua owner, staff, dan anon. PostgREST production dengan dua token nyata tetap NOT TESTED. |
| Migrasi `0001`–`0006` | PASS (database lokal CI) / BELUM DIVERIFIKASI (production) | Semua migrasi berhasil diterapkan oleh `supabase db start` pada CI `main` run `46812243119`; enum `Acara formal` dipisahkan ke `0005`. Supabase GitHub App memberi check success setelah merge, tetapi check tidak memuat log/history sehingga isi database production belum diverifikasi. |
| pgTAP lifecycle/tema | PASS (database lokal CI) | 1 setup helper, 14 assertion lifecycle, dan 18 assertion tema/entitlement/reporting lulus. CI juga menemukan dan membuktikan perbaikan guard direct-theme-write untuk JWT user. |
| Registrasi/login/reset email | NOT TESTED | Memerlukan project Auth BukuTamu dan provider email. Mode demo bukan auth nyata. |
| Bootstrap akun developer | BELUM DILAKUKAN | Target yang disetujui `bukutamu` (`gicdhnetxwnsptjicxpu`, `ap-northeast-1`). PR #1 sudah merged dan Supabase GitHub App memberi success, tetapi migration history/skema production belum diverifikasi. Tidak ada password yang disimpan atau perubahan Auth oleh agent. |
| GitHub issue otomatis | BELUM AKTIF | Token backend belum tersedia; tidak ada issue nyata yang dibuat. Dashboard menampilkan `not_configured`. Tidak ada klaim auto-fix Arena. |
| Public API/CORS/KV/R2/Turnstile cloud | SEBAGIAN / NOT TESTED | `/api/health` production merespons dan melaporkan KV/config/R2 `true`, tetapi `ok:false` karena konfigurasi Supabase runtime belum lengkap. Sinkronisasi, CORS lintas-origin, media, dan Turnstile end-to-end belum diuji. |
| Cloudflare Workers Builds | PASS (deploy production) / BELUM SIAP (mode online) | Build `51e2bf75-eb03-44e2-b111-0c9c8a10472c` SUCCESS. `https://bukutamu.cgs.my.id/app` dan `/api/health` telah diperiksa; SPA dan API same-origin bekerja. Frontend masih menampilkan label data contoh sampai variabel Supabase build/runtime dilengkapi. |
| Sinkronisasi Supabase/Worker production | NOT TESTED | Supabase GitHub App success pada `main`, tetapi migration history/skema production belum diperiksa. Health Worker masih `ok:false` dan end-to-end Supabase/Worker belum diuji. |
| Build APK/AAB | PASS (debug APK CI) / NOT TESTED (AAB) | `testDebugUnitTest assembleDebug` dan upload `app-debug.apk` lulus pada CI `main` run `46812243119`. AAB release, signing, dan perangkat belum diuji. |
| Native crash capture | PASS (compile CI) / NOT TESTED (perangkat) | Plugin Java ikut compile pada build CI; process death, penyimpanan crash, dan pengiriman nyata belum diuji pada perangkat. |
| SQLite native/process death | NOT TESTED | Source dan `cap sync` lulus; perlu APK, emulator/perangkat, dan restore drill. |
| Audit aksesibilitas | NOT TESTED | Smoke visual/overflow bukan pengganti keyboard, screen reader, contrast audit, dan assistive technology. |
| Backup/pemulihan/purge produksi | NOT TESTED | Runbook tersedia; tidak ada restore drill atau penghapusan resource nyata. |
| Pembayaran/Google Play | BELUM DIIMPLEMENTASIKAN / NOT TESTED | Hanya model grant satu kali. Checkout/payment sengaja belum dibuat sebelum kebijakan entitlement dan Google Play ditetapkan. |

Tidak ada FAIL pada pemeriksaan lokal perubahan admin di atas. **Production build Cloudflare terbaru sudah SUCCESS, tetapi health Supabase masih `ok:false` dan tidak disamarkan sebagai PASS**. Kegagalan deploy sebelumnya—`_redirects`, blok preview, dan deploy command yang tidak lengkap—sudah diperbaiki melalui konfigurasi repository dan dashboard. Persistensi browser diverifikasi langsung pada IndexedDB, bukan hanya screenshot.

## Browser smoke: 26 assertion

1. Dashboard demo termuat.
2. Menu akun pengguna tidak memiliki tautan Super Admin.
3. Entri tamu petugas muncul pada rekap.
4. Tamu bertahan setelah reload dan pencarian.
5. Satu file CSV berhasil diunduh.
6. CSV memuat tamu hasil filter dan tidak memuat tamu lain.
7. Filter kategori pernikahan + Clean Ivory universal menghasilkan empat kartu.
8. Setiap tema memiliki empat mode preview.
9. Free dapat preview Premium tetapi tidak dapat apply.
10. Tema Free bertahan setelah full reload.
11. Tema terpilih mencapai halaman publik.
12. Konfirmasi sukses tamu publik tampil.
13. Halaman publik tidak memiliki horizontal overflow.
14. Perubahan tema tidak menghapus catatan tamu.
15. Pengguna demo biasa tidak dapat membuka portal admin secara langsung.
16. Portal Super Admin demo terpisah termuat setelah aksi eksplisit.
17. Control Center Super Admin mobile tidak memiliki horizontal page overflow.
18. Preview admin aktif mengunci akses ke workspace `/app`.
19. Portal menampilkan status GitHub `not_configured` secara jujur.
20. Keluar preview admin membersihkan sesi dan memulihkan workspace pengguna.
21. Bottom navigation mobile terlihat.
22. Dashboard mobile tidak overflow.
23. Galeri ukuran Android tidak overflow.
24. App shell PWA dan IndexedDB termuat offline.
25. Galeri dan tema aktif tetap tersedia offline.
26. Tidak ada runtime/page error browser.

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
