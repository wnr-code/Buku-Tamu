# BukuTamu

**Buku Tamu Digital — Universal Guestbook.** Platform multi-tenant untuk acara, kantor desa, sekolah, pesantren, perusahaan, hotel, petugas, dan pengunjung—melalui **Web/PWA** dan satu aplikasi **Android** publik. Mobile-first, formulir adaptif, tanpa login untuk pengunjung, dan antrean offline.

> **Status:** fondasi produk dan mode pratinjau lokal. Free memiliki 50 attendee lintas acara akun, berlaku selamanya, tanpa batas jumlah acara paket. Satu-satunya tema Free adalah Modern Green (universal); 14 tema lainnya memerlukan Premium. History read-only Supabase production terverifikasi sampai `202612030018`; migration verifikasi API-only `202612030017` dan provider tunggal Google Play `202612030018` diterapkan setelah PR #29 digabung ke `main`. Satu-satunya konfigurasi pembayaran production adalah Google Play dengan `enabled=false`; checkout tetap tertutup dan tidak ada perubahan produk/base plan Play Console. Belum dinyatakan siap Google Play, multilingual penuh, Nearby-ready, atau memiliki modul VIP/seating/souvenir/doorprize. Lihat [matriks spesifikasi](docs/SPESIFIKASI-FINAL.md) dan [laporan pengujian](docs/PENGUJIAN.md).

## Menjalankan pratinjau

Persyaratan: Node.js 22+ dan npm.

```bash
npm ci
cp .env.example .env
npm run dev
```

Buka `http://localhost:5173`. Tanpa konfigurasi Supabase, aplikasi otomatis memakai **mode pratinjau lokal** dengan data contoh berlabel jelas. Perubahan disimpan di IndexedDB browser dan tidak dikirim ke server.

Route penting:

| Route | Tujuan |
| --- | --- |
| `/app` | Dashboard pemilik/petugas |
| `/app/events` | Multi-acara/layanan dan pembuatan buku tamu |
| `/app/guests` | Pencarian, filter, edit, hapus, dan CSV |
| `/app/reports` | Rekap entri vs orang hadir |
| `/app/themes` | 15 tema (Modern Green Free universal + 14 Premium), empat preview, filter, dan apply per acara |
| `/app/team` | Undangan dan izin petugas per acara |
| `/platform/access` | Gerbang admin terpisah; satu-satunya jalan masuk preview admin demo |
| `/platform` | Control Center Super Admin; pengguna biasa ditolak, termasuk pencarian/penghapusan acara dan purge pengguna |
| `/e/nadia-bima` | Contoh form publik pernikahan dua langkah |
| `/e/pelayanan-desa` | Contoh form pelayanan kantor desa yang adaptif |
| `/login` | Login/registrasi/pemulihan |

Kredensial demo sudah terisi pada halaman login. Ini bukan autentikasi nyata.

Form pengunjung menampilkan satu kolom, petunjuk dan contoh pada setiap pertanyaan, pilihan tujuan sesuai jenis acara/instansi, detail opsional yang tidak langsung memenuhi layar, tombol sentuh besar, serta halaman konfirmasi. QR dibagikan menuju `/e/:slug#formulir`. Input mandiri dan petugas memakai rekap yang sama; tujuan kunjungan tersimpan pada kolom `visit_purpose`, masuk ke outbox offline, Worker, pencarian, detail, dan CSV.

## Teknologi

- **React 19, TypeScript, Vite** — satu codebase Web/PWA.
- **Dexie/IndexedDB** — cache persisten Web/PWA, media Blob, outbox per akun/acara/perangkat.
- **SQLite native Android** — salinan pemulihan cache/outbox melalui `@capacitor-community/sqlite`; bukan label untuk IndexedDB.
- **Supabase PostgreSQL/Auth/RLS** — sumber kebenaran online; migrasi tersedia di `supabase/migrations`.
- **Cloudflare Worker + KV + R2** — sinkronisasi, public API, rate limit/config, media pada bucket `cloud/bukutamu/`, diagnostik/error issue opsional, dan lifecycle purge; tanpa service-role/GitHub key di frontend.
- **Tema & entitlement backend** — 15 tema presentasi: satu Free universal Modern Green dan 14 Premium; Free/Pro/Premium, grant admin, feature flags, fallback offline. Kuota tamu Free 50 attendee berlaku lintas acara; jumlah acara paket tidak dibatasi kecuali ada override admin eksplisit.
- **Pembayaran Google Play fail-closed** — satu-satunya provider pembayaran; Web/PWA tidak menawarkan checkout. Android memakai katalog server, Developer API verification, acknowledgement server, serta pemulihan token dari Play saat pembelian, pembukaan status paket, app resume, koneksi pulih, atau diminta. Checkout memerlukan service account, migration, dan readiness operator. Provider tetap nonaktif; refund/revoke diperbarui saat token diverifikasi ulang dan kegagalan API tidak menghapus entitlement terverifikasi. Purchase token mentah tidak disimpan, jadi tidak ada polling terjadwal. Route/config provider alternatif dihapus; ledger finansial historis tetap dipertahankan. Lihat [panduan pembayaran](docs/PEMBAYARAN.md).
- **Capacitor Android** — satu `applicationId`: `id.bukutamu.app`.
- **Vitest + fake-indexeddb** — unit test validasi, statistik, CSV, dan outbox.

Tidak ada Cloudflare D1 atau database utama kedua. Organisasi/tim lintas-acara sengaja belum ditambahkan sebelum aturan hak aksesnya jelas.

## Pemeriksaan lokal

```bash
npm run lint          # ESLint
npm test              # Unit test
npm run worker:check  # TypeScript Cloudflare Worker
npm run build         # TypeScript + Web/PWA production build
npm run worker:dry-run # Validasi bundle Worker + assets, tanpa deploy
npx cap sync android # Sinkronisasi Web build ke proyek Android

# Opsional, dependency browser test terpisah:
npm --prefix tests/browser ci
npm run test:browser # memerlukan production preview pada port 4173
```

Build APK membutuhkan JDK 21 dan Android SDK:

```bash
npm run android:build
# atau
npm run android:open
```

## Konfigurasi mode online

Isi hanya URL dan **anon/publishable key** pada environment frontend:

```dotenv
VITE_SUPABASE_URL=https://PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=PUBLISHABLE_KEY
VITE_PUBLIC_API_URL=
VITE_APP_MODE=production
```

Build Android CI secara eksplisit memakai `VITE_APP_MODE=production` dan konfigurasi publik pada `config/public-runtime.json`, sehingga tidak diam-diam membuka data demo. Publishable key memang boleh berada di client dan tetap tunduk pada RLS. Mode demo hanya untuk pratinjau lokal yang disengaja (`VITE_APP_MODE=demo`).

Deployment gabungan memakai satu Worker `buku-tamu` untuk Web/PWA dan `/api`, sehingga `VITE_PUBLIC_API_URL` dikosongkan. Isi dengan origin API HTTPS hanya jika sengaja memakai Worker API terpisah. **Jangan pernah** memakai `SUPABASE_SERVICE_ROLE_KEY` pada variabel `VITE_*`, Android, GitHub Pages, atau kode browser.

Ikuti:

1. [Arsitektur dan batas implementasi](docs/ARSITEKTUR.md)
2. [Panduan Supabase dan bootstrap admin](docs/SUPABASE.md)
3. [Panduan Cloudflare Worker + Web/PWA](docs/CLOUDFLARE.md)
4. [Offline, outbox, dan konflik](docs/OFFLINE.md)
5. [Backup dan pemulihan](docs/BACKUP-PEMULIHAN.md)
6. [Tema, entitlement, feature flags, dan error reporting](docs/TEMA-ENTITLEMENT.md)
7. [Status pengujian PASS / FAIL / NOT TESTED](docs/PENGUJIAN.md)
8. [Konfigurasi pembayaran dan sumber resmi](docs/PEMBAYARAN.md)
9. [Matriks spesifikasi final dan gap](docs/SPESIFIKASI-FINAL.md)
10. [Checklist publikasi](docs/PUBLIKASI.md)

## Struktur

```text
src/
  components/     Layout, dialog, form acara/tamu, kontrol UI
  context/        Sesi, data, sinkronisasi, dan aksi aplikasi
  lib/            IndexedDB, SQLite native, outbox, media, Supabase, validasi
  pages/          Dashboard pengguna, admin, publik, auth, legal
  styles/         UI responsif dan print
supabase/
  migrations/     Skema, RLS, RPC admin/staff, lifecycle purge terjadwal/segera
  tests/          Uji isolasi tenant, otorisasi admin, dan lifecycle (Supabase lokal)
cloudflare/
  worker.ts       Public/staff sync, R2 media API, hapus acara admin, scheduled purge
  purge.ts        Verifikasi dan retry penghapusan Supabase/R2
wrangler.jsonc    Satu Worker buku-tamu untuk Web/PWA, API, KV/R2, dan cron
android/          Satu pembungkus aplikasi Android publik
.github/workflows CI Web/Android/database/security and manual production deploy
docs/             Dokumentasi Bahasa Indonesia
tests/browser/    Smoke test production dan dependency Chromium terpisah
```

## Privasi dan pengelolaan data

Dokumen awal tersedia pada `/legal/privacy`, `/legal/terms`, dan `/legal/data-deletion`. Dokumen tersebut perlu ditinjau oleh pengelola/penasihat hukum sebelum publikasi. Jangan memasukkan data pribadi nyata ke mode demo atau issue GitHub.

Workflow CI biasa tidak melakukan deployment. Worker production hanya dapat dideploy secara manual melalui workflow **Deploy production Worker** pada branch `main`, setelah konfirmasi eksplisit dan konfigurasi secret `CLOUDFLARE_API_TOKEN` pada GitHub Actions. Lihat [panduan Cloudflare](docs/CLOUDFLARE.md).
