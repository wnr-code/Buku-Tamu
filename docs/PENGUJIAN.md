# Laporan pengujian dan kesiapan rilis

Validasi branch aktif: `npm test` lulus **184/184 test pada 31 file**, bersama ESLint, TypeScript Worker, production build, Capacitor sync, parity 59/59 asset Android, pemeriksaan patch `postinstall`, dan `git diff --check`. Build web memberi peringatan nonfatal untuk chunk utama >500 kB. PR CI run [47119804590](https://github.com/wnr-code/Buku-Tamu/actions/runs/47119804590) lulus Web/PWA/Worker checks, browser smoke demo, Android debug build, serta seluruh suite Supabase/pgTAP `000`–`009` pada database Supabase lokal sementara di GitHub Actions. Ini bukan penerapan atau pengujian pada project Supabase remote. Read-only query project remote tidak menemukan `public.billing_products` maupun `public.list_billing_products()`; migrasi `202612020012` adalah prerequisite katalog. Tidak ada migrasi remote, Worker deployment, atau live endpoint probe. Log Cloudflare sebelumnya menunjukkan `npx wrangler preview` gagal karena `previews` block belum ada. Empty `previews: {}` ditambahkan untuk mengisolasi Preview dari resource production, tetapi check Cloudflare baru tetap gagal (Build ID [`bb707d4a-a319-4f9b-b5d0-401f1b22a89f`](https://dash.cloudflare.com/880c5e424f64b605d1f118776956fd0b/workers/services/view/buku-tamu/production/builds/bb707d4a-a319-4f9b-b5d0-401f1b22a89f)); output GitHub tidak berisi log/anotasi, sehingga perlu error dari run terbaru untuk melanjutkan diagnosis. Supabase Auth Redirect URLs mencakup callback Android `id.bukutamu.app://auth/callback` dan read-back menunjukkan provider Google enabled, tetapi ini bukan bukti login nyata. APK debug serta signed release artifacts dengan Google login aktif untuk build uji tersedia pada Actions run [47109096862](https://github.com/wnr-code/Buku-Tamu/actions/runs/47109096862); belum ada uji WebView/perangkat, login end-to-end, atau transaksi Google Play.

Riwayat pemeriksaan main/PR #20 sebelum audit branch aktif: PR #20 telah dimerge sebagai `8595b14`; main CI [`46897260661`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46897260661) PASS. Aset aktif membuktikan health `bindings-only`, logika Ingat saya, paket/cache/demo, dan panel health admin versi PR #20 sudah ter-deploy. Perilaku dengan sesi production tetap NOT TESTED. Production smoke [`46897260670`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46897260670) tetap FAIL karena 403 Managed Challenge.

Riwayat CI terdahulu (bukan hasil validasi branch aktif): PR #21 memperbaiki registrasi service worker, kartu paket sidebar, persistent-storage status, retensi outbox, pemulihan antrean terisolasi, pagination seluruh tamu, dan aksesibilitas. CI baseline [`46914995813`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995813) PASS lengkap sebelum gerbang axe: **26 file/132 test**, **65 browser assertion**, Supabase/pgTAP, Android debug, dan APK parity. Security [`46914995604`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995604) PASS untuk secret-scan pada baseline tersebut. Head perbaikan axe diverifikasi lokal dengan **133 test**, **65 browser assertion**, dan empat audit WCAG tanpa pelanggaran; hasil CI untuk setiap head berikutnya harus dibaca dari checks PR, bukan diwariskan dari baseline. Cloudflare Workers Build PR #21 tetap FAILURE tanpa log yang dapat dibaca. PR #21 belum dimerge/dideploy dan tidak memiliki migrasi atau perubahan data production.

## Ringkasan hasil akhir

| Area | Status | Bukti / batas |
| --- | --- | --- |
| ESLint | PASS | `npm run lint` selesai tanpa error/warning. |
| Unit/contract test | PASS (branch aktif) | `npm test`: **31 file, 184 test** lulus. Termasuk pencarian/kecocokan tema, normalisasi entitlement, kontras seluruh 15 tema, pagination, lifecycle/R2, kuota, sesi, Google OAuth callback, pembayaran, dan contract Worker. |
| TypeScript Web/PWA | PASS | Bagian dari `npm run build` / `tsc -b`. |
| TypeScript Cloudflare Worker | PASS | `npm run worker:check`. |
| Production build Web/PWA | PASS | Manifest, service worker, dan lazy chunks dihasilkan; **61 entry precache**, sekitar 2,53 MiB. Build masih memberi peringatan chunk JavaScript utama >500 kB. Registrasi native tidak lagi memakai wrapper client `workbox-window`; worker hasil generateSW tetap memakai `skipWaiting`/`clientsClaim`. |
| Wrangler dry-run | PASS (branch `1.1.0`) | 56,62 KiB / gzip 13,74 KiB; 56 static asset terbaca. Root config menggabungkan Web+API pada `buku-tamu`, `/api/*` Worker-first, fallback SPA native, serta binding KV/R2/cron tetap terbaca. Tidak ada auto-setup, deploy, atau runtime cloud test dari perintah ini. |
| Workers Assets routing lokal | PASS (simulasi lokal) | `/app` menghasilkan React `index.html`; `/api/health` menghasilkan JSON dengan binding R2 lokal; `/api/*` tidak dikenal menghasilkan JSON 404; manifest PWA 200. Wrangler `--local` dihentikan setelah pemeriksaan; bukan runtime cloud. |
| Dependency audit | PASS (lokal branch aktif) | `npm audit --audit-level=low`: **0 vulnerability** dilaporkan untuk dependency tree lengkap. |
| CI secret scan | PASS (PR #21) | TruffleHog pada commit upstream yang dipin lulus pada security run [`46914995604`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995604). Dependency Review di-skip sampai Dependency Graph dan `DEPENDENCY_REVIEW_ENABLED=true` diaktifkan pemilik repository. |
| Capacitor sync | PASS | `npm run android:sync`: build disalin; `@capacitor-community/sqlite@7.0.3`, `@capacitor/app@7.1.2`, `@capacitor/browser@7.0.5`, dan `@capgo/native-purchases@7.19.3` ditemukan. Sync bukan bukti APK/AAB native berhasil dibangun. |
| Browser smoke build production | PASS (lokal branch aktif) / PRODUCTION DATA NOT TESTED | Browser smoke terbaru lulus **87/87 assertion** tanpa runtime/page error; mencakup tautan publik web, navigasi Android lima tujuan, shortcut Dashboard, tab Pengaturan 2×2, form staf ringkas, pencarian/filter tema, detail dan konfirmasi apply, preservasi konfigurasi/tamu, Modern Green sebagai satu-satunya tema Free, serta PWA offline. Simulasi Android 390 × 844/320 px memastikan galeri dua kolom, preview vertikal, scroll internal, bottom nav fixed, dan reset scroll tab/rute. Baseline CI PR #21 sebelumnya memiliki 65 assertion; smoke data production belum dijalankan. |
| Kontrol penghapusan Super Admin `0009` | PASS (unit + pgTAP CI) / DATABASE TERDAFTAR / RUNTIME NOT TESTED | Migrasi menambah daftar/hapus acara dan purge akun segera. pgTAP `005` memiliki 25 assertion untuk otorisasi, self/admin protection, cascade, Auth deletion, tombstone, dan audit. Migrasi production `0001`–`0010` terdaftar; tidak ada penghapusan akun/acara production yang dilakukan dalam audit sehingga runtime lifecycle tetap NOT TESTED. |
| Universal Guestbook mobile-first | PASS (unit + demo browser) / NOT TESTED (production cloud) | Form dua langkah, satu kolom, petunjuk/contoh, pilihan tujuan per kategori, layar 320/390 px, tombol ≥52 px, QR `#formulir`, konfirmasi, serta alur pernikahan dan kantor desa lulus. Profil sekolah/pesantren/perusahaan/hotel diuji pada konfigurasi unit; alur online production tetap belum diuji. |
| Pemisahan pengguna/Super Admin | PASS (unit + demo browser) | Menu pengguna tidak memiliki tautan admin; pengguna demo biasa dialihkan ke `/platform/access`, bukan portal; preview admin memerlukan aksi eksplisit; `/app` terkunci selama preview; keluar preview membersihkan sesi dan memulihkan workspace pengguna. Role Supabase production tetap NOT TESTED. |
| Registry, tier, dan kontras tema | PASS (unit + browser) | Tepat 15 tema, ID unik, satu Modern Green Free universal + 14 Premium, empat preview, kategori/universal fallback. Pencarian dan filter tetap mengecualikan tema tak-kompatibel; detail menampilkan palet, tipografi, ornamen, fitur, dan kecocokan acara. Pilihan lama tersimpan dan fallback Free menjadi Modern Green. Unit test menghitung rasio WCAG untuk foreground, muted, accent, dan accent-foreground pada background/surface/soft; 69 kombinasi yang semula di bawah AA diperbaiki pada sumber palet tanpa mematikan pemeriksaan. |
| Free vs Premium | PASS (unit + pgTAP CI) / PRODUCTION BELUM DIUBAH | Registry frontend memberi Free hanya pada Modern Green universal; 14 tema lain Premium. Unit/browser test memeriksa tier, fallback, preview, dan apply. Migrasi `202612020014` serta suite tema pgTAP lulus pada database CI lokal di PR run [47115880652](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880652); tidak diterapkan pada production. |
| Batas jumlah acara paket Free | PASS (pgTAP CI) / PRODUCTION BELUM DIUBAH | Free memiliki kuota tamu 50 account-wide, tanpa batas jumlah acara paket yang disepakati. UI hanya memakai `eventLimitOverride` eksplisit sebagai batas; nilai paket lama tetap dilaporkan sebagai peringatan. Migrasi `202612020013`, pgTAP `006`, dan override eksplisit `007` lulus pada database CI lokal di PR run [47115880652](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880652). Belum ada migrasi/deploy production. |
| Kartu paket & preferensi sinkronisasi | PASS (unit + browser demo) / ASET PR #20 AKTIF / AKUN BERBAYAR NOT TESTED | Paket/status/quota dibaca dari entitlement server/cache; mode demo diberi label pengecualian kuota. Sidebar memakai sumber yang sama pada PR #21. Peringatan background disimpan per akun, sedangkan hasil sync manual tetap tampil. Belum diverifikasi dengan akun Pro/Premium production. |
| Ingat saya Supabase Auth | PASS (unit adapter PR #20) / PRODUCTION NOT TESTED | Pilihan mengarahkan penulisan sesi ke localStorage atau sessionStorage, memindahkan sesi saat refresh, dan menghapus kedua salinan saat logout. Login nyata serta perilaku tutup-browser tetap perlu diuji. |
| Super Admin deep health | PASS (Worker mock + browser demo PR #20) / PRODUCTION NOT TESTED | `GET /api/platform/health` dilindungi admin dan menguji PostgreSQL/Auth/R2/config KV/rate-limit KV secara read-only dengan timeout. UI membedakan loading, operational, degraded, dan fetch error. Endpoint baru belum dipanggil pada production; probe ini bukan test RLS/submission/perangkat. |
| Persistensi tema & restore akses | PASS (apply/persistensi demo browser) / PREMIUM RESTORE NOT TESTED | Konfirmasi pergantian tema diuji; Modern Green bertahan setelah full reload, konfigurasi event dan tamu tetap utuh. Aset Premium terbundel offline. Tombol Pulihkan pembelian memanggil refresh entitlement/tema server melalui jalur aplikasi yang ada, tetapi pemulihan entitlement production belum diuji. |
| Pencatatan dan rekap tamu | PASS (demo browser + Worker mock) | Input petugas dan publik berhasil; catatan lama tetap ada setelah perubahan tema; pencarian, persistensi, tujuan pada konfirmasi/CSV, serta payload `visit_purpose` Worker lulus. |
| Pagination tamu >5.000 baris | PASS (unit + CI PR #21) / PRODUCTION DATASET BESAR NOT TESTED | Keyset `id` ascending menarik 1.000 baris per halaman tanpa offset. Tujuh unit test mencakup 5.001 baris, halaman tepat penuh/kosong, cursor, error halaman kedua, ID duplikat/mundur, dan kontrak halaman invalid. Partial snapshot tidak direkonsiliasi. Full scan production dan incremental sync masih belum diuji/diimplementasikan. |
| Registrasi service worker | PASS (unit + browser CI PR #21) / PRODUCTION NOT TESTED | Enam unit test membuktikan tidak ada pembacaan `registration.waiting`, rejection tertampung, instalasi pertama tidak reload, dan update yang lebih cepat dari promise tetap memicu satu reload. Browser CI kembali membuktikan app shell/form offline. Dua error production lama berasal dari `0.1.0`; belum ada bukti runtime baru menghilangkan seluruh kegagalan registrasi. |
| Pemulihan antrean & persistent storage | PASS (unit + browser CI PR #21) / PRODUCTION NOT TESTED | Antrean akun/perangkat dari acara yang tidak lagi dapat diakses dapat diekspor sebagai JSON. Penghapusan terkunci sebelum ekspor dan memerlukan HAPUS serta validasi ulang scope. Outbox `SYNCED` dipungut setelah tujuh hari tanpa menghapus tamu/PENDING/FAILED. Status persistent storage dibaca fail-safe dan permintaan hanya melalui tombol; tidak dijanjikan sebagai backup. |
| Dialog keyboard & ARIA | PASS (browser smoke + axe lokal) / SCREEN READER & ZOOM NOT TESTED | Judul/deskripsi memakai ID unik, fokus masuk ke dialog, Tab dan Shift+Tab terperangkap, Escape menutup, fokus kembali ke pembuka, dan autoFocus form dipertahankan. Tab preview menghubungkan tab dengan panel; dialog QR dan detail tema lulus axe. Ini belum menggantikan audit screen reader, zoom, dan perangkat nyata. |
| Audit WCAG otomatis | PASS (lokal production build, tujuh keadaan) / CI GATE | `axe-core@4.14.1` memeriksa dashboard, dialog QR, galeri tema, detail tema, konfirmasi tema, langkah identitas, dan langkah tujuan pada browser demo dengan tag WCAG 2 A/AA, 2.1 A/AA, dan 2.2 AA. Ketujuhnya 0 violation dan tidak ada browser error. Tidak ada rule yang dinonaktifkan; audit tidak menekan submit atau mengirim data. Cakupan ini bukan audit seluruh rute/tema/state, bukan pengganti pengujian manual, dan bukan production smoke. |
| Form dan galeri offline | PASS (demo browser) / NOT TESTED (reconnect production) | App shell, IndexedDB, galeri, dan tema aktif termuat setelah reload offline. Form desa dapat diisi dalam kondisi offline yang diverifikasi CDP, menghasilkan status Menunggu sinkronisasi serta outbox PENDING dengan `id === idempotencyKey` dan tujuan yang utuh. Reconnect ke Supabase production belum diuji. |
| Tampilan ukuran Android | PASS (Chromium simulasi Android, 390 × 844) / PERANGKAT NYATA NOT TESTED | Tidak ada horizontal overflow; `.page-content` menjadi scroll container, bottom nav tetap di bawah, dan perubahan tab/rute mereset scroll. Safe-area dan WebView native masih perlu diuji pada perangkat. |
| Public API theme resolver | PASS (Worker mock) | Respons memakai `resolve_event_theme`, termasuk fallback Free. PostgREST/Supabase production belum diuji. |
| Entitlement Free/Pro/Premium/grant | PASS (unit + pgTAP CI) / REMOTE NOT TESTED | Normalisasi/expiry/cache tujuh hari diuji. Suite pgTAP `003` termasuk dalam PR CI run [47115880652](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880652) pada Supabase PostgreSQL lokal CI. Production Supabase belum diuji. |
| Error reporting Worker | PASS (mock/source branch) | Sanitasi, Web/Capacitor origin, oversized body `413`, deduplikasi, pencarian fingerprint, issue mock, dan status link diuji. Tidak ada reporter secret pada APK. Ini bukan issue GitHub nyata atau bukti deploy Worker baru. |
| Error boundary/reporter frontend | PASS (unit terbatas) | Sanitasi credential/JWT/query dan batas ukuran diuji. Audit read-only production menemukan dua laporan `service-worker` dari app `0.1.0` (`waiting` dan `Rejected`); Auth/DB/REST/Storage Supabase saat diperiksa sehat. Pengiriman browser dan registrasi versi PR #21 ke production belum diuji. |
| Cache acara publik | PASS (unit) | Round-trip, expiry tujuh hari, malformed data, eviction di atas 10 acara, dan removal setelah 403/404. |
| Isolasi RLS dua owner | PASS (pgTAP CI) | 17 assertion lulus pada database lokal CI dengan dua owner, staff, dan anon. PostgREST production dengan dua token nyata tetap NOT TESTED. |
| Migrasi `0001`–`0006` | PASS (database lokal CI) / REMOTE HISTORY TIDAK DIPERBARUI | Migrasi baseline berjalan pada database CI sementara. Read-only check sebelumnya melihat `0001`–`0010` terdaftar pada project remote; status remote sejak itu tidak diverifikasi ulang. Perilaku data plane production belum diuji menyeluruh. |
| Migrasi universal `0007`–`0008` + pgTAP | PASS (database lokal CI) / TERDAFTAR (production) | Menambahkan lima kategori instansi dan `guests.visit_purpose` opsional beserta batas 120 karakter. Job **Supabase migrations and RLS isolation** lulus pada CI PR #15 run [`46824056627`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46824056627), termasuk langkah `Supabase pgTAP`. Delapan assertion universal berada pada `004_universal_guest_form.sql`. `supabase db start` tidak dapat dijalankan di sandbox karena Docker service tidak tersedia; database CI bersifat lokal dan bukan production. |
| pgTAP lifecycle/tema | PASS (PR #26 CI) / PRODUCTION NOT TESTED | PR CI run [47115880652](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880652) berhasil menjalankan `003_themes_entitlements_reporting.sql` (22 assertion), termasuk guard direct-theme-write, setelah migrasi `202612020014` pada database CI sementara. Ini bukan verifikasi terhadap database Supabase remote. Baseline CI terdahulu lulus 18 assertion sebelum perubahan Modern Green/otorisasi. |
| Registrasi/login/reset email | SEBAGIAN | Registrasi dan email konfirmasi Supabase Auth production telah terbukti; satu akun target email-confirmed. Login Control Center, reset, redirect Site URL production, dan refresh token belum diverifikasi menyeluruh. Mode demo bukan auth nyata. |
| Google OAuth Android | CALLBACK/REDIRECT UNIT TEST / PROVIDER READ-BACK / DEVICE NOT TESTED | Unit test memeriksa callback parser serta mensimulasikan pertukaran code berhasil/gagal; setelah sukses helper meminta full-page reload ke `/app` agar AppProvider memuat sesi baru. Tombol nyata, browser sistem, listener Android, PKCE Supabase, dan sesi setelah login belum diuji end-to-end. Read-back Supabase 1 Desember 2026 menunjukkan provider enabled, kolom kredensial terisi, dan callback di Redirect URLs; validitas Authorized redirect URI Google Cloud serta login perangkat belum diverifikasi. File OAuth yang diberikan bertipe `installed` tanpa `client_secret` dan tidak digunakan sebagai kredensial provider. Lihat `docs/ANDROID_GOOGLE_LOGIN.md`. |
| Bootstrap akun developer | PASS (SQL + read-back) / LOGIN UI BELUM DIVERIFIKASI | Satu akun yang dipilih pengguna pada project `bukutamu` (`gicdhnetxwnsptjicxpu`, `ap-northeast-1`) telah memiliki email confirmed, profil, dan `is_platform_admin=true`. Tidak ada kredensial yang disimpan/diubah. Login nyata `/platform` tetap perlu verifikasi terpisah. |
| GitHub issue otomatis | BELUM AKTIF | Token backend belum tersedia; tidak ada issue nyata yang dibuat. Dashboard menampilkan `not_configured`. Tidak ada klaim auto-fix Arena. |
| Payments catalog API | PASS (Worker contract + URL builder unit) / PRODUCTION ROUTE NOT VERIFIED | Klien membentuk tepat `/api/payments/catalog`; Worker contract mock melayani rute tersebut, UI membedakan JSON 404 dari kegagalan lain dan tidak menawarkan retry untuk route yang hilang. Origin/Worker production yang menghasilkan 404 pada screenshot belum diverifikasi. |
| Public API/CORS/KV/R2/Turnstile cloud | SEBAGIAN / NOT TESTED | `/api/health` production terakhir merespons `ok:true` dengan KV/config/R2 `true`; ini bukan deep database check. Sinkronisasi, CORS lintas-origin, media, dan Turnstile end-to-end belum diuji. |
| Cloudflare Workers Builds | FAILURE PERSISTED / CURRENT ERROR DETAILS NEEDED | Log Build ID [`4f9379ae-456b-41bb-88b2-48c94481947f`](https://dash.cloudflare.com/880c5e424f64b605d1f118776956fd0b/workers/services/view/buku-tamu/production/builds/4f9379ae-456b-41bb-88b2-48c94481947f) menunjukkan deploy command `npx wrangler preview` gagal karena `wrangler.jsonc` tidak punya `previews` block. Empty `previews: {}` kini ditambahkan beserta regression test agar Preview tidak mewarisi binding produksi; build lokal, typecheck, dan Wrangler deploy dry-run lulus. Namun check pada head `22dbf18` tetap gagal, Build ID [`bb707d4a-a319-4f9b-b5d0-401f1b22a89f`](https://dash.cloudflare.com/880c5e424f64b605d1f118776956fd0b/workers/services/view/buku-tamu/production/builds/bb707d4a-a319-4f9b-b5d0-401f1b22a89f); GitHub tidak memuat log/anotasi run baru. Perlu error terbaru dari dashboard untuk diagnosis lanjutan. Tidak ada production deployment. |
| Sinkronisasi Supabase/Worker production | NOT TESTED (data plane terbaru) | Migrasi `0001`–`0010` terdaftar dan satu entri tamu lama membuktikan submission pernah berhasil. Namun submission versi terbaru, PostgREST/RLS dua token, media, dan lifecycle production belum diuji end-to-end. |
| Build APK/AAB | PASS (GitHub Actions) / DEVICE, PAYMENT & PLAY CONSOLE NOT TESTED | PR CI run [47115880652](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880652) lulus Android unit tests, debug APK build, dan verifikasi bahwa APK memuat build Web yang sama. Uji login Google tersendiri sebelumnya menghasilkan APK debug dan signed release artifacts pada [run 47109096862](https://github.com/wnr-code/Buku-Tamu/actions/runs/47109096862). Build bukan bukti WebView/perangkat, login, transaksi Play, submission production, instrumented test, atau upload ke Google Play Console. |
| UI build terbaru + data production | BLOCKED (Cloudflare Managed Challenge) | Workflow `Production read-only smoke` menyajikan `dist` production melalui proxy GET-only untuk dua acara nyata pada 320/390 px dan memblok semua request non-GET. Run [`46883152252`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46883152252) membuktikan API `ja-far-iklimah` menerima **403 Managed Challenge** sebelum browser dijalankan; ini bukan PASS dan bukan regresi selector UI. Kanal web terpisah berhasil membaca kedua event nyata. Smoke tetap pada `main`/manual, bukan disembunyikan sebagai sukses. |
| Native crash capture | PASS (compile CI) / NOT TESTED (perangkat) | Plugin Java ikut compile pada build CI; process death, penyimpanan crash, dan pengiriman nyata belum diuji pada perangkat. |
| SQLite native/process death | NOT TESTED | Source dan `cap sync` lulus; perlu APK, emulator/perangkat, dan restore drill. |
| Tipografi/target sentuh | PASS (browser smoke + audit kontras tujuh keadaan) / AUDIT MANUAL DIPERLUKAN | Font kecil dinaikkan, input 16 px, target sentuh ≥44 px dan submit publik ≥52 px, safe-area Android. Tidak ada overflow 320/390 px; galeri memakai dua kolom dan preview vertikal sampai lebar 320 px. Kontras shell/modal dan seluruh palet diperiksa otomatis pada cakupan yang dijelaskan di atas; screen reader, zoom, dan assistive technology tetap NOT TESTED. |
| Backup/pemulihan/purge produksi | NOT TESTED | Runbook tersedia; tidak ada restore drill atau penghapusan resource nyata. |
| Konfigurasi pembayaran/Trakteer | PASS (unit + Worker mock) / NOT TESTED (production) | Receipt Trakteer tetap review-only; token, payload bounds, sanitasi PII, replay/konflik, dan `entitlementGranted:false` diuji. Belum ada webhook production atau grant otomatis. |
| Midtrans checkout | PASS (unit + Worker mock) / NOT TESTED (production) | Order/server catalog, status API, signature gate, readiness RPC, mismatch/review dan reconciliation diuji. Provider nonaktif; tidak ada deployment atau transaksi live. |
| Google Play prepaid | PASS (unit + Worker mock + pgTAP CI) / REMOTE, PLAY & PURCHASE NOT TESTED | OAuth assertion, Subscriptions v2, token/product/base-plan/account checks, promo-offer rejection, expiry, post-commit acknowledgement, restore candidate, RTDN OIDC/authenticated route, revocation, provider readiness, dan redaksi purchase/offer token pada log plugin Android diuji. Migration `202612020015` dan test SQL `009` lulus pada database CI lokal di PR run [47115880652](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880652). Export terbaru yang diberikan pengguna menunjukkan keenam base plan active/prepaid dan sesuai katalog, tetapi tidak memverifikasi transaksi internal-test, service account/RTDN production, atau pembelian nyata. Lihat `docs/PEMBAYARAN.md`. |

PR #26 CI run [47115880652](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880652) lulus semua job CI yang dieksekusi: 183 unit tests, lint, Worker typecheck, production build, demo browser smoke, database migrations dan pgTAP tests, serta Android debug build. Security run [47115880654](https://github.com/wnr-code/Buku-Tamu/actions/runs/47115880654) meluluskan secret scan; Dependency Review dilewati karena Dependency Graph tidak aktif. Integrasi Cloudflare Workers Builds pada PR tetap gagal. Ini tidak mengubah status remote: migration billing belum diterapkan, Worker belum dideploy, production payments/API belum diprobe, dan tidak ada login Android nyata atau transaksi Play yang diuji. Browser smoke serta migration/pgTAP berjalan di environment CI lokal sementara, bukan terhadap data production. Google OAuth callback/device, service account/RTDN, Play Console, dan purchase production masih belum diverifikasi.

## Browser smoke: 87 assertion

1. Dashboard demo termuat.
2. Menu akun pengguna tidak memiliki tautan Super Admin.
3. QR mengarah langsung ke anchor formulir tamu.
4. Entri tamu petugas muncul pada rekap.
5. Tamu bertahan setelah reload dan pencarian.
6. Satu file CSV berhasil diunduh.
7. CSV memuat tamu hasil filter dan tidak memuat tamu lain.
8. Filter pernikahan menampilkan tiga tema kategori dan dua tema universal (Modern Green Free, Clean Ivory Premium).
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
66. Status kuota demo menyatakan server tidak dihubungi dan tidak mengarang data server.
67. Kartu Free menunjukkan kuota 50 tamu tanpa batas acara paket.
68. Shell Android menggulir konten secara internal dengan bottom navigation tetap di bawah.
69. Kartu paket tidak overflow pada viewport 320 px.
70. Perubahan tab/rute mereset scroll konten tanpa menggulir dokumen.
71. Filter “Semua kategori” tetap menampilkan hanya tema yang kompatibel dengan acara pernikahan.
72. Pencarian berdasarkan nama menemukan Royal Gold.
73. Pencarian tema yang tidak cocok (Sky Blue pada acara pernikahan) menghasilkan hasil kosong.
74. Filter Premium diterapkan di dalam kumpulan tema yang kompatibel.
75. Filter Free menampilkan satu tema, Modern Green.
76. Galeri 320 px mempertahankan dua kolom.
77. Preview vertikal tetap tinggi dan tanpa horizontal overflow pada ponsel sempit.
78. Detail tema terbuka penuh layar pada viewport 320 × 720.
79. Detail tema menampilkan kecocokan acara, palet, tipografi, ornamen, dan fitur.
80. Menerapkan tema memerlukan konfirmasi dan tema aktif belum berubah sebelum konfirmasi.
81. Nama, pengaturan, profil, dan referensi media acara tetap sama setelah tema diterapkan.
82. Dashboard web mempertahankan tautan halaman tamu publik dan aksi QR.
83. Pengaturan Android menampilkan keempat tab dalam kisi tanpa scroll horizontal.
84. Navigasi bawah Android menampilkan lima tujuan inti.
85. Dashboard Android memprioritaskan Catat tamu dan Bagikan QR.
86. Form staf Android memulai dengan detail opsional terlipat.
87. Detail opsional form tetap dapat dibuka dan menampilkan kontak serta ucapan.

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
