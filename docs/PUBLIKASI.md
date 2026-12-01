# Checklist publikasi Web, Android, dan operasional

## Sebelum beta tertutup

- [ ] Semua item keamanan/RLS pada `docs/PENGUJIAN.md` berstatus PASS pada instance nyata.
- [ ] Tidak ada service-role key, secret, signing key, atau data pribadi pada repository/log.
- [ ] Dependency Graph diaktifkan pada repository dan `DEPENDENCY_REVIEW_ENABLED=true` ditetapkan agar Dependency Review CI berjalan; sebelum itu job tersebut di-skip secara eksplisit, sedangkan secret scan dan audit dependency tetap wajib.
- [ ] Auth production, redirect domain, reset password, dan email undangan telah diuji.
- [ ] Worker memiliki KV final, origin allowlist, anti-abuse, monitoring, dan alert.
- [ ] R2 `cloud/bukutamu/` melalui binding `BukuTamu`, signature/ukuran, CORS, media privat/publik, replace/delete telah diuji; legacy Storage ikut diverifikasi.
- [ ] Offline/reconnect/account switch diuji pada perangkat nyata, termasuk outbox belum terkirim saat logout dan restore SQLite setelah process death.
- [ ] Suspend 30 hari, reaktivasi sebelum klaim, pagination purge, kegagalan/retry R2, finalisasi Supabase/Auth, dan tombstone telah diuji pada akun uji.
- [ ] Ekspor dan penghapusan hanya berjalan untuk data berhak.
- [ ] Backup, retensi, deletion tombstone, dan restore drill telah didokumentasikan.
- [ ] Kebijakan privasi/syarat/penghapusan telah ditinjau pengelola dan penasihat hukum.
- [ ] Kanal dukungan dan alamat penghapusan resmi telah ditentukan.

## Web/PWA

- [ ] Domain HTTPS, SPA fallback, security headers, dan CSP domain final.
- [ ] Manifest/icons/maskable diperiksa pada Android dan desktop.
- [ ] Install prompt, update service worker, offline app shell, dan cache migration diuji.
- [ ] Audit Lighthouse/accessibility tidak menggantikan pengujian pengguna.
- [ ] Error boundary, observability, analytics yang sadar privasi, dan status page disiapkan.

## Android

- [ ] JDK 21 + Android SDK 35 build berhasil pada CI dan lokal.
- [ ] Satu application ID `id.bukutamu.app`; tidak ada APK per acara/pelanggan.
- [ ] Version code/name dan changelog diperbarui.
- [ ] Release signing disimpan di Play App Signing/secret manager; tidak pernah di Git/log.
- [ ] `minifyEnabled`/resource shrinking dievaluasi dan diuji sebelum diaktifkan.
- [ ] Deep link domain publik ditambahkan hanya setelah domain final dan asset links diverifikasi.
- [ ] Offline, process death, storage penuh, permission, rotasi, keyboard, dan WebView update diuji.
- [ ] Data safety form, privacy policy URL, account deletion requirement, dan target audience dilengkapi.
- [ ] Internal testing → closed testing → production review dilakukan bertahap.

## Operasional SaaS

- [ ] Bootstrap Super Admin menggunakan prosedur SQL terkontrol, bukan registrasi.
- [ ] Tidak ada impersonasi pelanggan; tindakan admin sensitif memiliki audit.
- [ ] Incident response, key rotation, abuse report, dan moderasi memiliki pemilik.
- [ ] Kuota/paket hanya diaktifkan setelah aturan jelas dan ditegakkan backend.
- [ ] Deployment memerlukan approval; rollback dan migrasi mundur telah direncanakan.
- [ ] Status rilis hanya diumumkan setelah seluruh gerbang wajib PASS.
