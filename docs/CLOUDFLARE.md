# Cloudflare Worker, R2, dan KV

Workflow GitHub Actions pada repository ini tidak melakukan deployment. Integrasi eksternal seperti Cloudflare Workers Builds memiliki trigger dan kredensial sendiri; konfigurasinya harus diverifikasi pemilik resource. Perintah pembuatan namespace/domain/deploy hanya panduan setelah approval.

## 1. Arsitektur API

Entry point: `cloudflare/worker.ts`; binding/runtime: `cloudflare/env.ts`.

- `GET /api/health`: ketersediaan binding, **bukan** deep health check.
- `GET /api/public/events/:slug`: metadata acara publik yang disanitasi.
- `POST /api/public/guests`: input mandiri, validasi, rate-limit, idempotency.
- `POST /api/sync/guests`: input petugas dengan Bearer JWT pengguna; PostgREST/RLS tetap menegakkan hak akses.
- `POST /api/errors`: diagnostik Web/PWA/Android yang disanitasi, deduplikasi database, dan antrean issue GitHub opsional.
- `POST /api/media/events/:eventId/cover` dan `/profiles/:profileId`: upload gambar privat milik owner.
- `GET /api/media/bukutamu/...`: media privat dengan JWT dan pemeriksaan event/tenant.
- `GET /api/public/media/bukutamu/...`: object acara publik setelah status acara dan owner diverifikasi.
- `DELETE /api/media`: hapus object milik owner berdasarkan `eventId` dan `path`.
- Scheduled handler setiap 15 menit: klaim dan proses purge akun yang jatuh tempo.

Service-role key hanya ada di Worker. Request sinkronisasi petugas memakai JWT pengguna sebagai `Authorization`, bukan Bearer service role. Error internal tidak dikirim sebagai SQL/stack trace ke browser.

## 2. R2: bucket `cloud`, prefix `bukutamu/`

`wrangler.toml` mendeklarasikan binding:

```toml
[[r2_buckets]]
binding = "BukuTamu"
bucket_name = "cloud"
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
cd cloudflare
npx wrangler kv namespace create RATE_LIMIT
npx wrangler kv namespace create RATE_LIMIT --preview
npx wrangler kv namespace create APP_CONFIG
npx wrangler kv namespace create APP_CONFIG --preview
```

ID aktual sudah dicatat pada `wrangler.toml`, tetapi dry-run tidak membuktikan akses runtime. KV bukan database tamu dan tidak menyimpan secret. Penghitung KV tidak transaksional secara global; untuk risiko abuse tinggi gunakan Durable Object atau Cloudflare rate-limiting rule yang atomik.

Batas awal: 20 request/menit/IP umum, 5 submit/menit/IP/acara, 120 sinkronisasi/menit/user, 60 upload/menit/user, serta 120 pembacaan media/menit/user atau IP publik. Pengiriman/media gagal `503` bila binding proteksi tidak tersedia.

## 4. Secrets dan origin

```bash
cd cloudflare
cp .dev.vars.example .dev.vars
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
# Opsional untuk Android/internal reporter:
npx wrangler secret put ERROR_REPORTER_SECRET
# Wajib hanya untuk mengaktifkan pembuatan issue GitHub:
npx wrangler secret put GITHUB_ISSUE_TOKEN
```

`GITHUB_ISSUE_OWNER` dan `GITHUB_ISSUE_REPO` adalah konfigurasi non-secret pada `wrangler.toml`. Tanpa token, endpoint tetap dapat menyimpan laporan tetapi status issue harus `not_configured`; tidak boleh diklaim aktif. Web/PWA memakai origin allowlist + validasi/rate limit tanpa secret di bundle. Android/internal memakai reporter secret. Kuota global awal adalah 20 issue baru/hari; fingerprint dicari sebelum create untuk mencegah duplikasi.

Jangan menaruh secret pada chat, `wrangler.toml`, `VITE_*`, screenshot, atau log. `ALLOWED_ORIGINS` berisi origin eksak yang dipisahkan koma; wildcard hanya fallback development dan tidak disarankan produksi.

## 5. Menjalankan lokal

```bash
cd cloudflare
npx wrangler dev --port 8787
# terminal lain, dari root
npm run dev
```

Vite mem-proxy `/api` ke Worker lokal. Browser live preview tidak boleh memanggil `localhost`; produksi memakai Worker HTTPS melalui `VITE_PUBLIC_API_URL` atau proxy same-origin.

## 6. Lifecycle dan cron

`[triggers] crons = ["*/15 * * * *"]` menjalankan job yang sudah jatuh tempo. Grace period akun adalah 30 hari, bukan cron itu sendiri.

Untuk setiap akun, Worker:

1. Mengklaim job secara atomik melalui RPC database.
2. Menghapus seluruh halaman object R2 pada prefix tenant dan memverifikasi prefix kosong.
3. Menghapus object legacy Supabase Storage untuk semua event dan memverifikasi prefix kosong.
4. Mencatat `media_purged_at` melalui RPC.
5. Memanggil finalisasi database/Auth dalam transaksi SQL; tombstone `completed` dipertahankan.

Kegagalan salah satu tahap menyebabkan retry dengan backoff dan **tidak** memanggil finalisasi. Setelah job diklaim, reaktivasi ditolak agar akun tidak aktif kembali dengan media yang sudah terhapus sebagian. Lihat `docs/BACKUP-PEMULIHAN.md`.

Cron hanya berjalan setelah Worker benar-benar dideploy dengan trigger. Test unit lokal tidak membuktikan scheduler produksi.

## 7. Turnstile dan Pages

Worker mendukung `TURNSTILE_SECRET_KEY`, tetapi widget/token frontend belum terpasang. **Jangan aktifkan secret tersebut** karena pengiriman publik akan ditolak sampai integrasi selesai.

Cloudflare Pages: build `npm ci && npm run build`, output `dist`. `public/_redirects` menyediakan SPA fallback; `_headers` memuat baseline keamanan.

```dotenv
VITE_SUPABASE_URL=https://PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=PUBLISHABLE_KEY
VITE_PUBLIC_API_URL=https://API_DOMAIN_ANDA
```

Deploy hanya setelah approval:

```bash
npx wrangler deploy --config cloudflare/wrangler.toml
npx wrangler pages deploy dist
```

## 8. Cloudflare Workers Builds dari GitHub

Pada PR #1, check eksternal **`Workers Builds: buku-tamu`** gagal, sedangkan konfigurasi repository menamai Worker **`buku-tamu-public-api`**. Arena tidak memiliki akses ke log/dashboard Cloudflare tersebut. Jangan mengganti nama Worker atau men-deploy ulang hanya untuk membuat check tampak hijau.

Pemilik perlu memeriksa pada Cloudflare Dashboard:

1. Service yang dihubungkan ke repository memang Worker API BukuTamu yang dituju; bedakan dari Worker aplikasi lain bernama `buku-tamu`.
2. Working/root directory adalah root repository (`.`) dan deploy command menunjuk config yang sama: `npx wrangler deploy --config cloudflare/wrangler.toml`.
3. Build/check dapat memakai `npm ci --no-audit --no-fund && npm run worker:check`; dry-run lokal yang sudah PASS adalah `npx wrangler deploy --config cloudflare/wrangler.toml --dry-run`.
4. Pull request tidak boleh memicu deploy production. Deploy production hanya dari branch dan approval yang disepakati.
5. KV/R2/secrets dipasang pada service target yang sama, tanpa menyalin nilainya ke Git atau chat.

Setelah konfigurasi diperbaiki, jalankan ulang check dari dashboard dan tinjau log build. Check yang masih gagal harus tetap diperlakukan sebagai gerbang deployment Worker, meskipun GitHub Actions Web/Worker typecheck dan Wrangler dry-run sudah PASS.

## 9. Verifikasi setelah deploy

- CORS origin sah/ditolak, binding health, R2 private object 401/403/404 yang tepat.
- Upload signature palsu, ukuran berlebih, path tenant lain, dan profile acara lain ditolak.
- Sinkronisasi owner/staff/viewer/suspended sesuai RLS; retry idempotency tidak menggandakan tamu.
- Acara nonaktif/selesai dan `self_service_enabled=false` tidak menerima submit.
- Job dry-run pada akun uji: R2 dan legacy kosong, database/Auth terhapus, tombstone completed, retry idempotent.
- Periksa log tanpa WhatsApp, ucapan, isi file, atau secret. Tambahkan alert kegagalan purge dan dead-letter/manual runbook sebelum produksi.
