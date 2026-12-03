# Cloudflare Worker, R2, dan KV

The primary deployment configuration is **`wrangler.jsonc` at the repository root**. A single **`buku-tamu`** Worker serves the Web/PWA from `dist` and the API from `cloudflare/worker.ts`. Production deployment is automated through the existing **Cloudflare Workers Builds GitHub integration**; Cloudflare manages its authorization, so GitHub Actions does not need a `CLOUDFLARE_API_TOKEN` secret. Repository GitHub Actions run CI and a manually triggered, read-only smoke test only. The namespace, domain, and deployment commands below are reference instructions and require approval before use.

## 1. Arsitektur API

Entry point: `cloudflare/worker.ts`; binding/runtime: `cloudflare/env.ts`.

- `GET /api/health`: ketersediaan binding, **bukan** deep health check.
- `GET /api/payments/catalog`: katalog server dan readiness provider Midtrans/Google Play.
- `POST /api/payments/midtrans/checkout` dan `GET /api/payments/orders/:id`: checkout serta rekonsiliasi order yang selalu diverifikasi server.
- `GET /api/public/events/:slug`: metadata acara publik yang disanitasi.
- `POST /api/public/guests`: input mandiri, validasi, rate-limit, idempotency.
- `POST /api/sync/guests`: input petugas dengan Bearer JWT pengguna; PostgREST/RLS tetap menegakkan hak akses.
- `POST /api/errors`: diagnostik Web/PWA/Android yang disanitasi, deduplikasi database, dan antrean issue GitHub opsional.
- `POST /api/media/events/:eventId/cover` dan `/profiles/:profileId`: upload gambar privat milik owner.
- `GET /api/media/bukutamu/...`: media privat dengan JWT dan pemeriksaan event/tenant.
- `GET /api/public/media/bukutamu/...`: object acara publik setelah status acara dan owner diverifikasi.
- `DELETE /api/media`: hapus object milik owner berdasarkan `eventId` dan `path`.
- `DELETE /api/platform/events/:eventId`: khusus Super Admin aktif; bersihkan/verifikasi R2 + legacy Storage sebelum RPC hapus acara.
- `POST /api/platform/purge`: khusus Super Admin aktif; picu hingga 10 job purge yang sudah jatuh tempo, dengan rate limit terpisah.
- Scheduled handler setiap 15 menit: klaim dan proses purge akun yang jatuh tempo.

Untuk APK Android, `VITE_PUBLIC_API_URL` adalah origin Worker; klien membentuk `GET {origin}/api/payments/catalog`. Respons JSON 404 `Endpoint tidak ditemukan.` berarti route tidak ada pada Worker/origin yang sedang dipakai (misalnya deployment tertinggal atau domain menunjuk Worker lain); permintaan belum mencapai RPC Supabase. Respons 503 dari route katalog berbeda: Worker ada tetapi katalog/database belum siap. Kuota yang ditampilkan aplikasi berasal dari RPC `get_my_entitlement` di Supabase, terpisah dari katalog pembelian. Jangan menafsirkan 404 katalog sebagai hilangnya lisensi atau mengulang request tanpa memperbarui routing/deployment yang disetujui.

Service-role key hanya ada di Worker. Request sinkronisasi petugas memakai JWT pengguna sebagai `Authorization`, bukan Bearer service role. Error internal tidak dikirim sebagai SQL/stack trace ke browser.

## 2. R2: bucket `cloud`, prefix `bukutamu/`

`wrangler.jsonc` mendeklarasikan binding:

```json
"r2_buckets": [
  { "binding": "BukuTamu", "bucket_name": "cloud" }
]
```

User melaporkan binding dashboard sudah dipasang, tetapi hal itu **belum diverifikasi oleh sandbox** dan tidak menggantikan ID namespace/secrets/deployment yang benar. Seluruh object baru memakai key:

```text
bukutamu/tenants/{ACCOUNT_UUID}/events/{EVENT_UUID}/cover/{OBJECT_UUID}.jpg
bukutamu/tenants/{ACCOUNT_UUID}/events/{EVENT_UUID}/profiles/{PROFILE_UUID}/{OBJECT_UUID}.webp
```

Dengan demikian lokasi logisnya `cloud/bukutamu/`, bukan object di root bucket. Binding wajib fail-closed: upload/media/purge tidak dianggap tersedia bila `BukuTamu` tidak ada.

Upload dibatasi 2 MiB, hanya JPG/PNG/WebP, dan signature isi file diperiksa di Worker. Ini bukan pengganti antivirus/CDR untuk file berisiko. Worker memverifikasi owner acara sebelum menulis; path tenant dan event juga dicocokkan saat membaca/menghapus.

Supabase Storage `event-media` hanya dipertahankan untuk kompatibilitas baca/hapus object lama. Purge akun membersihkan R2 dan prefix legacy tersebut.

## 3. KV

Dua binding diperlukan:

- `RATE_LIMIT`: penghitung publik, sinkronisasi, media, diagnostik, dan kuota issue;
- `APP_CONFIG`: konfigurasi runtime non-secret. Key `config:public` dapat berisi `{"publicFormEnabled":false}` untuk menutup form publik.

Konfigurasi saat ini memakai namespace yang diberikan pemilik resource untuk kedua binding. Key dipisahkan: rate limit memakai prefix `v1:` dan konfigurasi memakai `config:`. Namespace terpisah boleh digunakan kemudian bila kebutuhan akses/retensi berbeda.

Buat namespace baru hanya bila memang diperlukan melalui akun berwenang:

```bash
npx wrangler kv namespace create RATE_LIMIT --config wrangler.jsonc
npx wrangler kv namespace create RATE_LIMIT --preview --config wrangler.jsonc
npx wrangler kv namespace create APP_CONFIG --config wrangler.jsonc
npx wrangler kv namespace create APP_CONFIG --preview --config wrangler.jsonc
```

ID aktual sudah dicatat pada `wrangler.jsonc`, tetapi dry-run tidak membuktikan akses runtime. KV bukan database tamu dan tidak menyimpan secret. Penghitung KV tidak transaksional secara global; untuk risiko abuse tinggi gunakan Durable Object atau Cloudflare rate-limiting rule yang atomik.

Batas awal: 20 request/menit/IP umum, 5 submit/menit/IP/acara, 120 sinkronisasi/menit/user, 60 upload/menit/user, serta 120 pembacaan media/menit/user atau IP publik. Pengiriman/media gagal `503` bila binding proteksi tidak tersedia.

## 4. Secrets dan origin

```bash
cp cloudflare/.dev.vars.example .dev.vars
npx wrangler secret put SUPABASE_URL --config wrangler.jsonc
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config wrangler.jsonc
# Wajib hanya untuk mengaktifkan pembuatan issue GitHub:
npx wrangler secret put GITHUB_ISSUE_TOKEN --config wrangler.jsonc
```

`GITHUB_ISSUE_OWNER` dan `GITHUB_ISSUE_REPO` adalah konfigurasi non-secret pada `wrangler.jsonc`. Tanpa token, endpoint tetap dapat menyimpan laporan tetapi status issue harus `not_configured`; tidak boleh diklaim aktif. Web/PWA memakai validasi origin, payload, dan rate limit tanpa secret di bundle. Android memakai origin WebView Capacitor `https://localhost`, payload diagnostik maksimal 12 KiB yang dibaca secara streaming, sanitasi, dan rate limit yang sama; **tidak ada reporter secret di APK**. Origin adalah pembatas browser/WebView, bukan autentikasi rahasia. Kuota global awal adalah 20 issue baru/hari; fingerprint dicari sebelum create untuk mencegah duplikasi.

Jangan menaruh secret pada chat, `wrangler.jsonc`, `VITE_*`, screenshot, atau log. Request yang origin-nya sama dengan Worker diterima sebagai same-origin. Origin Capacitor HTTPS `https://localhost` diterima agar APK dapat memakai API production; `ALLOWED_ORIGINS` hanya diperlukan untuk origin Web tambahan, berisi origin eksak yang dipisahkan koma. Wildcard tidak disarankan produksi. `keep_vars=true` mempertahankan variabel dashboard yang tidak dideklarasikan di Git, dan Wrangler tidak menghapus secrets yang tidak disebutkan saat deploy.

### Managed Challenge pada API

Production smoke run `46875307596` menemukan hostname mengembalikan **403 Cloudflare Managed Challenge** pada `GET /api/public/events/ja-far-iklimah` dari runner GitHub. Ini bukan respons JSON aplikasi dan menghalangi automation/API client; WebView native juga tidak boleh bergantung pada challenge browser.

Pada Cloudflare Security/WAF, tinjau rule yang men-challenge hostname. Untuk route API yang sah, gunakan rule sempit untuk melewati **Managed Challenge/Browser Integrity Check** saja, bukan mematikan seluruh WAF/security. Pertahankan managed rules yang relevan, Cloudflare Rate Limiting, serta validasi/CORS/rate limit di Worker. Jangan memberi skip global pada hostname atau menonaktifkan proteksi admin. Setelah perubahan, buktikan `/api/public/events/...` menghasilkan JSON 200/404 aplikasi, request tamu tetap dibatasi, dan origin attacker tetap ditolak Worker. Masalah WAF ini terpisah dari Cloudflare **Workers Builds** yang gagal; log build tetap diperlukan untuk diagnosis deploy.

## 5. Menjalankan lokal

```bash
cp cloudflare/.dev.vars.example .dev.vars
npm run worker:dev
# terminal lain, dari root
npm run dev
```

Vite mem-proxy `/api` ke Worker lokal. Browser live preview tidak boleh memanggil `localhost`; produksi gabungan memakai `/api` pada origin yang sama sehingga `VITE_PUBLIC_API_URL` dikosongkan.

## 6. Lifecycle dan cron

`[triggers] crons = ["*/15 * * * *"]` menjalankan job yang sudah jatuh tempo. Grace period akun adalah 30 hari, bukan cron itu sendiri.

Untuk setiap akun, Worker:

1. Mengklaim job secara atomik melalui RPC database.
2. Menghapus seluruh halaman object R2 pada prefix tenant dan memverifikasi prefix kosong.
3. Menghapus object legacy Supabase Storage untuk semua event dan memverifikasi prefix kosong.
4. Mencatat `media_purged_at` melalui RPC.
5. Memanggil finalisasi database/Auth dalam transaksi SQL; tombstone `completed` dipertahankan.

Kegagalan salah satu tahap menyebabkan retry dengan backoff dan **tidak** memanggil finalisasi. Setelah job diklaim, reaktivasi ditolak agar akun tidak aktif kembali dengan media yang sudah terhapus sebagian. Lihat `docs/BACKUP-PEMULIHAN.md`.

Cron hanya berjalan setelah Worker benar-benar dideploy dengan trigger. Test unit lokal tidak membuktikan scheduler produksi. Admin juga dapat memicu antrean melalui `POST /api/platform/purge`; respons melaporkan jumlah claimed/completed/failed dan tidak mengubah mekanisme retry cron.

Penghapusan satu acara dari Control Center memakai prefix tenant/event R2 yang dinormalisasi dan prefix legacy `{eventId}/`. Kedua object store harus terverifikasi kosong sebelum `delete_platform_event` dipanggil dengan JWT admin. Jika pembersihan gagal, row acara/tamu tetap ada dan admin dapat mencoba lagi. Audit SQL menggunakan UUID biasa sehingga penghapusan acara tidak menghapus bukti tindakan tersebut.

## 7. Turnstile dan Web/PWA pada Workers Assets

Worker mendukung `TURNSTILE_SECRET_KEY`, tetapi widget/token frontend belum terpasang. **Jangan aktifkan secret tersebut** karena pengiriman publik akan ditolak sampai integrasi selesai.

`wrangler.jsonc` melayani `dist` sebagai static assets dan memakai fallback SPA bawaan:

```json
"assets": {
  "directory": "./dist",
  "not_found_handling": "single-page-application",
  "run_worker_first": ["/api/*"]
}
```

Dengan konfigurasi ini, navigasi React seperti `/app` atau `/e/:slug` dilayani oleh `index.html`, sedangkan setiap `/api/*` tetap masuk ke Worker termasuk saat dibuka sebagai navigasi browser. `public/_headers` tetap menyediakan baseline keamanan untuk static assets. **`public/_redirects` sengaja dihapus**: jangan menambahkan kembali `/* /index.html 200`, karena Workers Assets menolaknya sebagai infinite redirect loop (kode `100324`).

Environment build Web/PWA:

```dotenv
VITE_SUPABASE_URL=https://PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=PUBLISHABLE_KEY
# Wajib kosong untuk arsitektur website + API pada Worker yang sama.
VITE_PUBLIC_API_URL=
VITE_APP_MODE=production
```

`config/public-runtime.json` memuat URL project, **publishable key**, dan origin API production untuk fallback build native. Nilai tersebut memang publik dan tetap dilindungi RLS; jangan pernah menggantinya dengan service-role/secret key. Build Android CI menetapkan `VITE_APP_MODE=production` secara eksplisit agar tidak jatuh ke data demo.

Deploy lokal production hanya untuk operator yang sudah terautentikasi:

```bash
VITE_APP_MODE=production npm run worker:deploy
# wrangler.jsonc menjalankan npm run build melalui build.command sebelum deploy
```

## 8. Cloudflare Workers Builds connected to GitHub

Production deployment is handled by the Cloudflare–GitHub integration. When a commit reaches the production branch, `main`, Cloudflare Workers Builds builds and deploys the Worker. Cloudflare manages the integration's authorization; this path does not require a `CLOUDFLARE_API_TOKEN` GitHub Actions secret.

An explicitly authorized direct branch release can instead use `.github/workflows/deploy-worker.yml`. It runs the application/Worker checks and requires a GitHub Actions `CLOUDFLARE_API_TOKEN` secret with deploy permissions. A push tagged `[preflight-production]` checks the credential without deploying; the production deploy step requires both `[deploy-production]` and `[migration-016-applied]` in the commit message. The workflow does not apply Supabase migrations: apply and verify migration 016 first. Its manual dispatch also requires confirmation that migration 016 is applied. Do not use both deployment mechanisms for the same release unless a second deployment is intentional; the Cloudflare integration still deploys commits that reach `main`.

Use these production settings for the `buku-tamu` service:

1. Production branch: `main`.
2. Root directory: `/`.
3. Cloudflare Build command: leave empty; `wrangler.jsonc` runs `npm run build` through its `build.command` before both Preview and deploy. If a dashboard build command is set, it will duplicate this build.
4. Production deploy command: `npx wrangler deploy --config wrangler.jsonc`.
5. Scope `VITE_APP_MODE=production` to production builds only. Leave it unset or set it to `demo` for PR Previews.

The Worker configuration points its static assets at `dist/`. The latest PR build log showed that Cloudflare ran `npx wrangler preview` without first running a build, so Wrangler could not find that directory. The root `build.command` now runs `npm run build` as part of Wrangler Preview/deploy, even when the Cloudflare dashboard Build command is empty. The PR log also showed that `wrangler preview` requires a `previews` block; the root config intentionally sets `"previews": {}` so Preview does not inherit production KV, R2, or vars/secrets. The preview can serve the Web assets, but API routes that require those bindings are not a production-like test and may fail closed. Do not copy production resource IDs or secrets into the Preview block. If full API preview testing is needed, first provision dedicated non-production KV/R2 resources and explicitly configure only those under `previews`.

`npx wrangler preview` is not a production deployment command. For the production branch, use the `npx wrangler deploy --config wrangler.jsonc` deploy command above. Do not treat a preview build as proof of a production deployment. Preserve the existing Worker secrets and bindings.

After Cloudflare reports a successful production build for the `main` commit, manually run the **Production read-only smoke** workflow. It uses the live production API and blocks requests other than GET/HEAD. Do not run it against preview or mock data.

GitHub CI and dry-runs help validate code and configuration, but they do not prove deployment. Verify the Cloudflare production build for the exact SHA, then confirm the read-only smoke also succeeds.

## 9. Verifikasi setelah deploy

- CORS origin sah/ditolak, binding health, R2 private object 401/403/404 yang tepat.
- Upload signature palsu, ukuran berlebih, path tenant lain, dan profile acara lain ditolak.
- Sinkronisasi owner/staff/viewer/suspended sesuai RLS; retry idempotency tidak menggandakan tamu.
- Acara nonaktif/selesai dan `self_service_enabled=false` tidak menerima submit.
- Job dry-run pada akun uji: R2 dan legacy kosong, database/Auth terhapus, tombstone completed, retry idempotent.
- Periksa log tanpa WhatsApp, ucapan, isi file, atau secret. Tambahkan alert kegagalan purge dan dead-letter/manual runbook sebelum produksi.
