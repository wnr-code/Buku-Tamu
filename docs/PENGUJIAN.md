# Laporan pengujian dan kesiapan rilis

Tanggal pemeriksaan final: **1 Desember 2026**. Status hanya merujuk pada pemeriksaan yang benar-benar dijalankan di sandbox ini.

## Ringkasan hasil akhir

| Area | Status | Bukti / batas |
| --- | --- | --- |
| ESLint | PASS | `npm run lint` selesai tanpa error/warning. |
| Unit/contract test | PASS | `npm test`: **14 file, 67 test** lulus. Meliputi validasi, outbox, izin, cache, R2, Worker, purge, SQLite revision, tema, entitlement, sanitasi diagnostik, dan cache acara publik. |
| TypeScript Web/PWA | PASS | Bagian dari `npm run build` / `tsc -b`. |
| TypeScript Cloudflare Worker | PASS | `npm run worker:check`. |
| Production build Web/PWA | PASS | Manifest, service worker, dan lazy chunks dihasilkan; 52 entry precache, sekitar 1,48 MiB. |
| Wrangler dry-run | PASS | 42,69 KiB / gzip 10,71 KiB. Binding KV yang diberikan user dan R2 `cloud` terbaca; owner/repo GitHub non-secret terbaca. Tidak ada deploy atau runtime cloud test. |
| Dependency production audit | PASS | `npm audit --omit=dev`: **0 vulnerability** dilaporkan. |
| Capacitor sync | PASS | `npm run android:sync`: build disalin, `@capacitor-community/sqlite@7.0.3` ditemukan. Bukan build APK. |
| Browser smoke production | PASS | **21/21 assertion**, tanpa runtime/page error. Source: `tests/browser/smoke.mjs`. |
| Registry dan tier tema | PASS (unit + browser) | Tepat 15 tema, ID unik, 4 Free + 11 Premium, empat preview, kategori/universal fallback. |
| Free vs Premium | PASS (unit + demo browser) | Free dapat preview Premium tetapi tombol apply terkunci; Clean Ivory dapat diterapkan tanpa langganan. Entitlement PostgreSQL nyata tetap NOT TESTED. |
| Persistensi tema | PASS (demo browser) | Clean Ivory bertahan setelah full reload; pemeriksaan langsung IndexedDB mengonfirmasi `requestedThemeId` dan `themeId`. |
| Pencatatan tamu tidak berubah | PASS (demo browser) | Input petugas dan publik berhasil; catatan lama tetap ada setelah perubahan tema; pencarian, persistensi, dan CSV tetap lulus. |
| Galeri/tema offline | PASS (demo browser) | App shell, IndexedDB, galeri, dan tema aktif termuat setelah reload offline. Cache metadata publik production diuji pada level unit, bukan cloud end-to-end. |
| Tampilan ukuran Android | PASS (browser viewport) | Tidak ada horizontal overflow pada dashboard/galeri 390 px. Native-only bottom sheet/transisi belum diuji pada WebView/perangkat. |
| Public API theme resolver | PASS (Worker mock) | Respons memakai `resolve_event_theme`, termasuk fallback Free. PostgREST/Supabase production belum diuji. |
| Entitlement Free/Pro/Premium/grant | PASS (unit + pgTAP source) | Normalisasi/expiry/cache tujuh hari diuji; 18 assertion pgTAP tersedia untuk backend. Database nyata belum dijalankan. |
| Error reporting Worker | PASS (mock) | Sanitasi, Web origin, Android secret, deduplikasi, pencarian fingerprint, issue mock, dan status link diuji. Bukan issue GitHub nyata. |
| Error boundary/reporter frontend | PASS (unit terbatas) | Sanitasi credential/JWT/query dan batas ukuran diuji. Pengiriman browser ke Worker production belum diuji. |
| Cache acara publik | PASS (unit) | Round-trip, expiry tujuh hari, malformed data, eviction di atas 10 acara, dan removal setelah 403/404. |
| Isolasi RLS dua owner | NOT TESTED (database) | pgTAP tersedia; perlu PostgreSQL/Supabase dan dua token nyata. |
| Migrasi `0004`–`0006` | NOT TESTED (database) | Tidak ada PostgreSQL/Docker lokal. Tidak ada migrasi cloud yang diterapkan. Enum `Acara formal` dipisahkan ke `0005`; tema/entitlement/error berada di `0006`. |
| pgTAP lifecycle/tema | NOT TESTED | 14 assertion lifecycle dan 18 assertion tema/entitlement/reporting tersedia. Jalankan `supabase db test` pada database sekali pakai. |
| Registrasi/login/reset email | NOT TESTED | Memerlukan project Auth BukuTamu dan provider email. Mode demo bukan auth nyata. |
| Bootstrap akun developer | BELUM DILAKUKAN | Target yang disetujui kini `bukutamu` (`gicdhnetxwnsptjicxpu`, `ap-northeast-1`). Konektor tidak memiliki izin organisasi target; migrasi disiapkan melalui GitHub Integration. Tidak ada password yang disimpan dan belum ada perubahan Auth/cloud oleh agent. |
| GitHub issue otomatis | BELUM AKTIF | Token backend belum tersedia; tidak ada issue nyata yang dibuat. Dashboard menampilkan `not_configured`. Tidak ada klaim auto-fix Arena. |
| Public API/CORS/KV/R2/Turnstile cloud | NOT TESTED | Handler/typecheck/mock/dry-run lulus; tidak ada deployment atau resource nyata yang disentuh. Turnstile frontend belum terintegrasi. |
| Sinkronisasi Supabase/Worker production | NOT TESTED | Tidak ada project BukuTamu yang aman dan credential runtime untuk pengujian end-to-end. |
| Build APK/AAB | NOT TESTED | JDK/Java dan Android SDK tidak tersedia di sandbox. CI menyediakan job build, tetapi job tersebut belum dijalankan. |
| Native crash capture | NOT TESTED (perangkat) | Plugin Java dan konsumsi crash pada peluncuran berikutnya tersedia; compile, process death, dan pengiriman nyata belum diuji. |
| SQLite native/process death | NOT TESTED | Source dan `cap sync` lulus; perlu APK, emulator/perangkat, dan restore drill. |
| Audit aksesibilitas | NOT TESTED | Smoke visual/overflow bukan pengganti keyboard, screen reader, contrast audit, dan assistive technology. |
| Backup/pemulihan/purge produksi | NOT TESTED | Runbook tersedia; tidak ada restore drill atau penghapusan resource nyata. |
| Pembayaran/Google Play | BELUM DIIMPLEMENTASIKAN / NOT TESTED | Hanya model grant satu kali. Checkout/payment sengaja belum dibuat sebelum kebijakan entitlement dan Google Play ditetapkan. |

Tidak ada FAIL pada hasil akhir rangkaian lokal di atas. Kegagalan fixture awal—selector nama tema, data demo lama tanpa `isOwnEvent`, dan assertion yang berjalan selama transisi—diperbaiki/ditunggu dengan kondisi DOM yang benar lalu dijalankan ulang sampai lulus. Persistensi juga diverifikasi langsung pada IndexedDB, bukan hanya screenshot.

## Browser smoke: 21 assertion

1. Dashboard demo termuat.
2. Entri tamu petugas muncul pada rekap.
3. Tamu bertahan setelah reload dan pencarian.
4. Satu file CSV berhasil diunduh.
5. CSV memuat tamu hasil filter dan tidak memuat tamu lain.
6. Filter kategori pernikahan + Clean Ivory universal menghasilkan empat kartu.
7. Setiap tema memiliki empat mode preview.
8. Free dapat preview Premium tetapi tidak dapat apply.
9. Tema Free bertahan setelah full reload.
10. Tema terpilih mencapai halaman publik.
11. Konfirmasi sukses tamu publik tampil.
12. Halaman publik tidak memiliki horizontal overflow.
13. Perubahan tema tidak menghapus catatan tamu.
14. Portal Super Admin demo terpisah termuat.
15. Portal menampilkan status GitHub `not_configured` secara jujur.
16. Bottom navigation mobile terlihat.
17. Dashboard mobile tidak overflow.
18. Galeri ukuran Android tidak overflow.
19. App shell PWA dan IndexedDB termuat offline.
20. Galeri dan tema aktif tetap tersedia offline.
21. Tidak ada runtime/page error browser.

## Perintah reproduksi

```bash
npm ci
npm run lint
npm test
npm run worker:check
npm run build
npx cap sync android
npx wrangler deploy --config cloudflare/wrangler.toml --dry-run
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
