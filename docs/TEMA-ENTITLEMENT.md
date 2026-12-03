# Tema, paket, entitlement, dan diagnostik

Status dokumen: implementasi repository 1 Desember 2026. Tidak ada migrasi/deploy cloud yang dilakukan oleh dokumen ini.

## 1. Registry 15 tema

Sumber kebenaran frontend: `src/lib/themes.ts`. Migrasi `202612020014_single_universal_free_theme_modern_green.sql` memperbarui otorisasi/default database agar sama dengan registry; query `list_migrations` read-only terakhir mencatat migration remote sampai `202612020016`, termasuk migration 014. Tidak ada penulisan ulang preferensi/data tema dalam migration tersebut.

| Kategori | Free | Premium |
| --- | --- | --- |
| Pernikahan | Modern Green (universal) | Royal Gold, Blush Romance, Burgundy |
| Khitanan | Modern Green (universal) | Islamic Emerald, Sky Blue, Little Prince |
| Aqiqah | Modern Green (universal) | Soft Pastel, Botanical, Islamic |
| Syukuran/kategori umum | Modern Green (universal) | Clean Ivory, Earth Tone |
| Acara formal | Modern Green (universal) | Black Luxury, Modern Navy, Executive Mono |

Total: **1 Free + 14 Premium = 15**. Modern Green adalah satu-satunya Free theme, berlaku selamanya, dan dapat digunakan lintas seluruh kategori. Empat desain yang sebelumnya berstatus Free kini memerlukan Premium; pilihan lama tetap tersimpan dan pengguna tanpa Premium melihat fallback Modern Green. Tema tidak mengubah struktur tamu, UUID/idempotency key, outbox, validasi, maupun hak akses.

Setiap kartu memiliki empat preview: form tamu, check-in petugas, layar sukses, serta QR/papan petunjuk. Thumbnail dibuat dari CSS/DOM ringan, memakai `content-visibility`, tanpa paket gambar besar. Route galeri dilazy-load dan masuk precache PWA setelah build. QR selalu memakai bidang putih dan modul gelap agar dapat dipindai.

Android memiliki bottom sheet preview, target sentuh lebih besar, transisi native-only, dan safe-area. Opsi reduced-motion tetap dihormati.

## 2. Requested vs effective theme

- `requestedThemeId`: pilihan yang disimpan pengguna; tidak dihapus ketika hak berakhir.
- `themeId`: tema efektif yang sudah diresolver dan aman ditampilkan.
- Backend `resolve_event_theme` memeriksa registry, kategori, status pemilik, feature flag, langganan, dan grant.
- Worker `/api/public/events/:slug` mengembalikan tema efektif, bukan mempercayai `theme_id` mentah.
- Petugas memakai `get_accessible_event_themes`, sehingga entitlement pemilik acara tidak tertukar dengan paket akun petugas.
- Hanya pemilik acara yang dapat menjalankan `set_event_theme`. Perubahan tabel langsung oleh pengguna authenticated ditolak trigger.

Free dapat melihat semua preview Premium tetapi tidak dapat menerapkannya. Penggantian tema online memerlukan koneksi untuk validasi ulang. Tema dan registry yang sudah tersedia tetap dapat ditampilkan offline.

## 3. Paket dan masa aktif

Paket akun yang dapat dikelola Super Admin: **Free, Pro, Premium**. Free adalah akses dasar seumur hidup dengan kuota 50 attendee lintas acara dan satu tema Modern Green; jumlah acara paket tidak dibatasi. Sesuai permintaan galeri yang hanya memiliki dua tier, **Pro tidak otomatis membuka tema Premium**. Tema Premium memerlukan paket Premium aktif, grant satu kali aktif, atau akun platform admin aktif.

- Status langganan efektif: `active` dan `trialing`.
- `past_due`, `cancelled`, dan periode yang sudah berakhir tidak membuka Premium.
- `entitlement_grants` menyiapkan pembelian satu kali/manual grant, refund, revocation, periode, dan referensi eksternal.
- Google Play adalah satu-satunya provider pembayaran dan hanya ditawarkan di Android. Order prepaid diverifikasi server melalui Developer API dan terpisah dari entitlement tema. Aplikasi memeriksa token saat pembelian, pembukaan status paket, app resume, koneksi pulih, serta pemulihan; API yang gagal menghasilkan verifikasi tertunda tanpa menghapus akses yang sudah terverifikasi. Hanya hash token yang disimpan, sehingga refund/revoke diproses saat pemeriksaan token berikutnya, bukan polling terjadwal. Tidak ada RTDN/Pub/Sub/webhook. Migration verifikasi-only `202612030017` dan provider tunggal `202612030018` sudah tercatat di production setelah PR #29; pgTAP terkait lulus di CI disposable. Provider tetap disabled; tidak ada perubahan Play Console atau klaim readiness, compliance, maupun transaksi production.
- Jika langganan kedaluwarsa tetapi grant masih aktif, tanggal grant yang berlaku digunakan; tanggal kedaluwarsa lama tidak menutupi hak aktif lainnya.

Frontend menyimpan entitlement per akun pada IndexedDB. Cache Premium tanpa tanggal akhir tetap kedaluwarsa setelah tujuh hari dan wajib diverifikasi online. Cache dengan `currentPeriodEndsAt` berakhir pada tanggal tersebut. Perubahan tema tidak pernah mengandalkan boolean buatan client tanpa RPC backend.

## 4. Cache offline

- Pilihan tema dan tema efektif disimpan bersama event pada Dexie/SQLite mirror; tidak berada hanya dalam state React.
- Metadata acara publik yang berhasil dimuat disimpan di localStorage selama tujuh hari, maksimum 10 acara.
- Cache publik hanya berisi metadata acara/profil publik, bukan nama tamu, WhatsApp, ucapan, atau isi outbox.
- Network error dapat memakai cache publik tersebut. Respons otoritatif 403/404 menghapus cache slug.
- Foto yang gagal dimuat diganti placeholder; kegagalan gambar tidak menghalangi form.
- Menonaktifkan fitur atau mencabut entitlement secara online tidak dapat dipelajari oleh perangkat yang terus offline. Backend tetap menolak perubahan tidak sah saat perangkat kembali online.

## 5. Feature flags Super Admin

`platform_settings` menyimpan flag berikut dan perubahan dicatat pada audit:

- `theme_gallery`
- `premium_themes`
- `guest_export`
- `team_management`
- `event_creation`
- `guest_sync`
- `public_submissions`
- `error_reporting`

UI mengambil `get_my_feature_flags` dan menyimpan cache lokal. Backend menegakkan flag pada RPC/RLS/Worker yang relevan. Ekspor berjalan di browser dari data yang memang boleh dibaca; menonaktifkan ekspor tidak mencabut hak baca atau menghapus cache sah yang sudah ada.

Portal `/platform` menyediakan pengelolaan Free/Pro/Premium, periode, lifecycle akun, feature flag, status error/GitHub, dan penggantian password admin melalui `supabase.auth.updateUser`. Password tidak disimpan pada tabel aplikasi, source, dokumentasi, issue, atau log.

## 6. Error reporting dan GitHub

Frontend menangkap React error boundary, `window.error`, `unhandledrejection`, dan kegagalan service-worker registration. Antrean diagnostik dibatasi lima fingerprint di localStorage dan dikirim saat online.

Payload hanya berisi fingerprint SHA-256, nama/pesan/stack yang disanitasi, pathname tanpa query, platform, sumber, dan versi. Credential-shaped value, JWT, dan query URL dihapus. Jangan menambahkan field form tamu ke reporter.

Endpoint: `POST /api/errors`.

- Web/PWA: wajib origin yang diizinkan, validasi payload, rate limit 30/menit/IP, dan batas ukuran.
- Android: wajib origin WebView Capacitor `https://localhost`, tanpa reporter secret yang dapat diekstrak dari APK. Batas body 12 KiB ditegakkan saat streaming dan oversized request ditolak `413`. Origin bukan autentikasi rahasia; endpoint hanya menerima diagnostik tersanitasi dan tetap dibatasi 30/menit/IP.
- Native crash disimpan sebagai satu file privat Android dan dikonsumsi pada peluncuran berikutnya. Crash yang mematikan proses tidak mungkin dikirim pada saat yang sama.
- Database mendeduplikasi fingerprint dan menghitung occurrences.
- Pembuatan issue dibatasi 20 issue baru/hari global. Pencarian fingerprint dilakukan sebelum create untuk mencegah duplikat; kegagalan pencarian tidak diikuti create buta.
- Token GitHub hanya dibaca Worker. Tidak ada token pada bundle, APK config, SQL, atau dokumentasi.
- Tidak ada auto-fix atau klaim perbaikan Arena. Issue berisi kebutuhan peninjauan developer.

Status `pending`, `linked`, `failed`, dan `not_configured` terlihat pada portal. Jika token tidak tersedia, laporan database tetap dapat dibuat tetapi issue berstatus `not_configured`.

## 7. Aktivasi setelah target cloud benar

Urutan yang disarankan setelah backup dan dry-run:

1. Verifikasi project BukuTamu yang tepat dan history migration sebelum bertindak. Query read-only terakhir mencatat migration sampai `202612020016`, termasuk `202612020014_single_universal_free_theme_modern_green.sql`; jangan menerapkan ulang migration yang sudah tercatat.
2. Jalankan `supabase db test` pada database disposable setelah perubahan kebijakan. `003_themes_entitlements_reporting.sql` memiliki 22 assertion dan pernah lulus sebagai bagian dari CI database sementara; itu bukan uji runtime/data production.
3. Pasang `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` pada Worker.
4. Untuk Android, build dengan `VITE_APP_MODE=production`; konfigurasi publik native ada di `config/public-runtime.json`. Jangan menambahkan reporter secret/service-role key ke APK.
5. Untuk issue otomatis, pasang `GITHUB_ISSUE_TOKEN` dengan hak minimum menulis issue pada `wnr-code/Buku-Tamu`. Owner/repo non-secret sudah ada di `wrangler.jsonc`.
6. Set `ALLOWED_ORIGINS` ke domain produksi tambahan. Origin WebView Capacitor `https://localhost` ditangani eksplisit oleh Worker; origin development Vite tetap untuk lokal.
7. Deploy dengan approval, lalu uji error Web/PWA/Android, deduplikasi, kuota, issue nyata, pencabutan entitlement, dan fallback.

Jangan menerapkan migrasi ini pada project yang memiliki skema aplikasi lain tanpa rekonsiliasi dan backup.
