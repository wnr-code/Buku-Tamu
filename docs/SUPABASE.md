# Supabase: konfigurasi, migrasi, dan RLS

> Perintah yang membuat/mengubah project cloud hanya boleh dijalankan setelah pemilik resource memberi persetujuan. Target tetap project **`bukutamu`** (`gicdhnetxwnsptjicxpu`, region `ap-northeast-1`). Migrasi `0001`–`0010` telah diverifikasi terdaftar di production dan bootstrap Super Admin telah diverifikasi melalui read-back. Project saat diperiksa berstatus ACTIVE_HEALTHY; ini bukan pengganti E2E data-plane/RLS. PR #21 tidak menambah migrasi atau mengubah data production.

## 1. Menjalankan database lokal sekali pakai

Persyaratan: Docker, Supabase CLI, dan port lokal yang bebas.

```bash
npx supabase@3.4.0 start
npx supabase@3.4.0 db reset
npx supabase@3.4.0 db test
```

`db reset` menjalankan migrasi dari `supabase/migrations`. `db test` menjalankan pgTAP di `supabase/tests`: helper Auth lokal pada `000_test_helpers.sql`, isolasi dua tenant, lifecycle suspend/reactivate/purge pada `002_account_lifecycle.sql`, 22 assertion tema/entitlement/error pada `003_themes_entitlements_reporting.sql`, delapan assertion kategori instansi dan `visit_purpose` pada `004_universal_guest_form.sql`, 25 assertion otorisasi/penghapusan admin pada `005_platform_deletion_controls.sql`, serta 23 assertion kuota acara/konfigurasi pembayaran fail-closed pada `006_event_limits_and_payment_configuration.sql`. Helper hanya untuk database sekali pakai dan tidak berada dalam migrasi production. Sandbox tidak menyediakan Docker/Postgres; migrasi `0001`–`0008` dan job `Supabase pgTAP` telah lulus pada CI PR #15 run [`46824056627`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46824056627). Migrasi `0001`–`0010` dan seluruh pgTAP PASS pada CI PR #21 run [`46914995813`](https://github.com/wnr-code/Buku-Tamu/actions/runs/46914995813); ini tetap pengujian database sekali pakai, bukan production.

Jangan menjalankan `db reset` pada database berisi data yang ingin dipertahankan.

## 2. Environment frontend

Salin `.env.example` menjadi `.env`:

```dotenv
VITE_SUPABASE_URL=https://PROJECT_ID.supabase.co
VITE_SUPABASE_ANON_KEY=ANON_OR_PUBLISHABLE_KEY
VITE_PUBLIC_API_URL=
```

Hanya anon/publishable key yang boleh berada di sini. Service-role key bersifat rahasia dan hanya digunakan oleh Cloudflare Worker melalui `wrangler secret`.

Setelah environment berubah, restart Vite. Keluar dan bersihkan cache akun sebelum berganti project agar data lokal dari tenant/project lama tidak tercampur.

## 3. Migrasi project cloud (dengan persetujuan)

```bash
npx supabase@3.4.0 login
npx supabase@3.4.0 link --project-ref PROJECT_ID
npx supabase@3.4.0 db push --dry-run
# Tinjau output dan backup dahulu.
npx supabase@3.4.0 db push
```

Jangan menjalankan perintah tersebut dari preview atau CI tanpa approval eksplisit. Periksa enum/constraint jika project telah memiliki skema lain; migrasi ini dirancang untuk project baru.

### Migrasi melalui Supabase GitHub Integration

Pemilik telah mengonfigurasi integrasi project `bukutamu` dengan repository `wnr-code/Buku-Tamu`, working directory `.`, dan production branch `main`. Karena folder `supabase/` berada di root repository, working directory tersebut sudah sesuai.

Dengan **Deploy to production** aktif, perubahan migrasi yang digabung ke `main` dapat diterapkan oleh Supabase ke database production. Alurnya:

1. Jalankan seluruh pemeriksaan lokal dan buka pull request dari branch kerja; jangan push branch kerja langsung ke `main`.
2. Pastikan CI **Supabase migrations and RLS isolation** lulus dan tinjau sepuluh migrasi `202612010001`–`202612020010`. Migrasi `0007` menambah kategori instansi; `0008` menambah `visit_purpose`; `0009` menambah kontrol penghapusan Super Admin; `0010` menambah kuota Free dan konfigurasi pembayaran. Terapkan migrasi database sebelum Worker/frontend baru digunakan agar PostgREST sudah mengenal RPC tersebut.
3. Pastikan target dashboard tetap `bukutamu` / `gicdhnetxwnsptjicxpu`, lalu backup atau buat titik pemulihan sesuai fasilitas project.
4. Merge hanya dengan persetujuan pemilik. Periksa hasil deployment pada **Supabase Dashboard → Integrations/GitHub** dan riwayat migrasi.
5. Verifikasi tabel, RLS, RPC, Auth, serta PostgREST setelah deployment. Keberhasilan push/merge GitHub saja bukan bukti migrasi production berhasil.

Jangan mengaktifkan integrasi pada project yang memuat skema aplikasi lain. Migrasi awal ini membuat tabel dan enum BukuTamu serta dirancang untuk database baru yang kompatibel, bukan untuk digabungkan dengan skema yang tidak dikenal.

## 4. Membuat Super Admin pertama

Tidak ada registrasi atau field metadata yang dapat membuat admin. Gunakan SQL Editor sebagai pemilik database/service role yang sudah berwenang:

```sql
-- Pilih akun yang sudah diverifikasi; jangan bagikan perintah ini ke frontend.
update public.profiles
set is_platform_admin = true
where id = 'UUID_AUTH_USER_YANG_DITUJU';
```

Cabut akses hanya melalui administrator lain yang sah:

```sql
update public.profiles set is_platform_admin = false where id = 'UUID_ADMIN';
```

Column privilege mencegah pengguna authenticated memperbarui `is_platform_admin` dan `account_status` melalui PostgREST. Perubahan status akun untuk portal admin disediakan melalui RPC `set_platform_account_status` yang mencatat audit.

## 5. Auth

- Aktifkan konfirmasi email untuk produksi.
- Tambahkan domain Web/PWA pada **Site URL** dan **Redirect URLs**.
- Gunakan provider email produksi; batas default bukan untuk skala publik.
- Uji registrasi, login, logout, refresh token, reset password, dan undangan staff dengan dua akun berbeda.
- `accept_pending_invitations` menghubungkan undangan berdasarkan email sesi yang sudah login; pengguna tidak dapat memilih email orang lain melalui parameter RPC.
- Login Google Android menggunakan Supabase Auth OAuth melalui browser sistem, PKCE, dan callback `id.bukutamu.app://auth/callback` yang sudah ditambahkan ke Redirect URLs project. Read-back 1 Desember 2026 mengonfirmasi Google provider enabled dan kolom client ID/secret terisi; ini belum membuktikan Authorized redirect URI Google Cloud atau login end-to-end. Verifikasi client Web dan uji perangkat mengikuti [`ANDROID_GOOGLE_LOGIN.md`](ANDROID_GOOGLE_LOGIN.md). Jangan menaruh client secret di APK atau frontend.

## 6. RLS yang harus diuji

- Owner A tidak dapat select/insert/update/delete tenant Owner B.
- Staff hanya melihat event dengan membership aktif.
- `viewer` tidak dapat menulis meskipun UI dimanipulasi.
- Staff tanpa `can_export` harus ditolak oleh endpoint export server jika ekspor server ditambahkan. Ekspor saat ini berjalan di browser dari baris yang sudah difilter RLS.
- Anon tidak memiliki grant select/insert pada tabel tenant. Form publik wajib melalui Worker.
- Update `profiles.is_platform_admin` oleh akun biasa harus gagal.
- Mencabut staff menghilangkan akses pada request berikutnya.
- `account_status='suspended'` menolak select/write tenant, update profil, penerimaan undangan, pembuatan acara, dan sinkronisasi melalui JWT.
- Suspension membuat job 30 hari; reaktivasi hanya berhasil saat `scheduled`, bukan `processing/failed/completed`.
- RPC purge hanya dapat dieksekusi service role; finalisasi tanpa `media_purged_at` harus gagal.
- Pengguna biasa tidak dapat memakai RPC daftar/hapus acara atau purge akun admin; self-delete dan target Super Admin harus ditolak.

Skrip tersedia di `supabase/tests/001_rls_isolation.sql` hingga `005_platform_deletion_controls.sql`; tetap lakukan pengujian integrasi PostgREST, bukan hanya SQL langsung. Untuk tema juga uji Premium kedaluwarsa, grant satu kali, paket Pro, flag global, pemilik vs petugas, serta direct-table write yang harus ditolak.

## 7. Media baru R2 dan legacy Storage

Media baru disimpan di Cloudflare R2 bucket `cloud`, prefix `bukutamu/tenants/{account}/events/{event}/`, melalui Worker. `photo_path` tetap menjadi referensi object, bukan data gambar di PostgreSQL.

Migrasi lama membuat bucket privat `event-media` dengan batas 2 MiB dan MIME JPG/PNG/WebP. Bucket tersebut kini hanya untuk kompatibilitas object sebelum migrasi R2 dan pembersihan legacy. Frontend tidak lagi mengunggah media baru ke sana. Worker dapat menerbitkan signed URL lama berumur satu jam setelah memeriksa acara/profil.

Signature file dan ukuran diperiksa Worker untuk R2. Tambahkan antivirus/CDR sesuai risiko sebelum produksi. Jangan membuat R2 maupun Supabase Storage menjadi public untuk mempermudah tampilan.

## 8. Audit dan keamanan fungsi

- Helper security definer memakai `set search_path = ''` dan mengembalikan boolean/data agregat minimum.
- RPC admin memeriksa `is_platform_admin()` di dalam fungsi.
- `guests` memiliki trigger audit insert/update/delete.
- Jangan memberikan grant execute fungsi admin kepada `anon`.
- Rotasi key jika pernah tercetak pada log atau terkirim ke client; hapus dari log bukan berarti key aman kembali.

## 9. Migrasi lifecycle `202612010004`

Migrasi ini menambahkan `account_deletions`, helper active-account pada seluruh capability tenant, RPC request/claim/retry/finalize, dan deletion tombstone. Ia juga mengganti bentuk return `list_platform_users`; deploy migrasi sebelum frontend baru agar kolom lifecycle tersedia.

`complete_account_purge` menghapus profil, membership staff milik akun, tenant melalui cascade, dan `auth.users` dalam transaksi setelah Worker mencatat verifikasi media. Job R2 tidak boleh diuji pada akun nyata. Gunakan project sekali pakai dan periksa hak eksekusi penghapusan Auth di lingkungan target.

Migrasi lifecycle `0004` telah terverifikasi terdaftar di production. Ini bukan bukti bahwa purge production telah dijalankan; dry-run dan backup tetap wajib sebelum perubahan berikutnya.

## 10. Migrasi tema/entitlement/diagnostik `202612010005`–`0006`

Migrasi `0005` hanya menambah enum `Acara formal` agar nilai tersebut selesai sebelum digunakan. Migrasi `0006` menambahkan `events.theme_id`, registry/validator SQL, resolver efektif, RPC perubahan tema, paket Free/Pro/Premium, `entitlement_grants`, feature flags, dan `error_reports`.

Portal admin menggunakan bentuk return baru `list_platform_users` yang menyertakan paket/periode. Deploy database sebelum Worker dan frontend baru. Lihat [kontrak tema dan entitlement](TEMA-ENTITLEMENT.md).

Target yang disetujui adalah project `bukutamu` (`gicdhnetxwnsptjicxpu`), bukan project lama. Konektor Supabase telah berhasil membaca daftar migrasi `0001`–`0010` dan melakukan bootstrap admin yang diminta. Verifikasi tersebut tidak menggantikan pengujian PostgREST/RLS dengan token tenant nyata.

## 11. Kontrol penghapusan Super Admin `202612020009`

`list_platform_events` hanya dapat dipakai admin aktif untuk menampilkan acara beserta pemilik dan jumlah tamu. `DELETE /api/platform/events/:id` pada Worker memverifikasi admin, mengosongkan serta memeriksa ulang prefix R2 acara dan legacy Supabase Storage, baru kemudian memanggil `delete_platform_event` dengan **JWT admin**. RPC mencatat audit dan menghapus acara beserta data terkait melalui cascade. Kegagalan media menghentikan operasi sebelum RPC database.

`schedule_platform_account_purge` menangguhkan akun dan membuat purge jatuh tempo segera. Self-delete dan akun platform admin lain ditolak. Frontend kemudian memanggil `POST /api/platform/purge`; cron tetap menjadi mekanisme retry yang durable bila pemanggilan langsung gagal. Audit penjadwalan disimpan sebagai `platform_account` dengan `owner_id=NULL` agar bukti tindakan admin tidak ikut terhapus ketika privasi akun target dibersihkan.

Migrasi `0009` sudah terdaftar di production dan lulus pgTAP CI, tetapi runtime lifecycle/purge tetap NOT TESTED. Jangan menjalankan test purge pada akun nyata; dry-run, backup, dan persetujuan tetap wajib sebelum operasi berikutnya.

## 12. Kuota Free dan konfigurasi pembayaran `202612020010`

`get_my_entitlement` menghitung entitlement dan lisensi tamu dari server. Kuota tamu Free adalah 50 attendee lintas semua acara; jumlah acara per paket tidak ditetapkan. Migration `202612020013_remove_unapproved_free_event_limit.sql` mengubah resolver agar hanya override Super Admin yang eksplisit membatasi jumlah acara; query `list_migrations` read-only terakhir mencatat history remote sampai 016, termasuk migration 013. `create_owned_event` tetap memakai advisory lock, direct insert pada `events` tetap dicabut dari `authenticated`, dan data acara lama tidak dihapus. Tidak ada perubahan data kuota dalam pekerjaan ini.

Migration historis `202612020010` menambahkan tabel setting provider dan receipt webhook; migration `202612020012`–`202612020016` membangun ledger, kuota, dan jalur Google Play bersama integrasi lama pada saat itu. Migration terapan tersebut tidak diedit. Migration `202612030017` membatasi status Google Play pada verifikasi Developer API dan `202612030018` menyimpan hanya setting Google Play, menutup order/event/receipt baru untuk jalur lama, menjatuhkan RPC checkout usang, serta membatasi order baru dan status customer-facing ke Google Play. Keduanya sudah diterapkan di production melalui integrasi Supabase setelah PR #29; history remote terverifikasi sampai `202612030018`. Baris ledger/order/event/receipt historis, lisensi, serta katalog dipertahankan. Read-back setelah penerapan menemukan hanya setting Google Play (`enabled=false`), tujuh produk aktif, dan tidak ada order/event/receipt yang terhapus atau ditulis ulang (ketiga tabel ledger kosong sebelum maupun sesudah). RPC browser tetap tidak dapat mengaktifkan Google Play. Jalur ini tidak memakai RTDN/Pub/Sub atau webhook dan tidak memerlukan penautan Cloud Billing.

Migration `202612030017`/`018` dan suite pgTAP termasuk dalam job **Supabase migrations and RLS isolation** yang lulus pada CI PR #29 ([run `47229218772`](https://github.com/wnr-code/Buku-Tamu/actions/runs/47229218772)) serta CI `main` setelah merge ([run `47229853787`](https://github.com/wnr-code/Buku-Tamu/actions/runs/47229853787)); pengujian berjalan pada database disposable CI, bukan production. History `list_migrations` read-only sesudah penerapan mencatat migration sampai `202612030018`. Read-back production mengonfirmasi setting tunggal Google Play `enabled=false`, tujuh produk aktif, dan nol baris pada ledger order, event provider, serta receipt webhook sebelum maupun sesudah migration; DB/REST `ACTIVE_HEALTHY`. `pglast` hanya melakukan parsing outer SQL lokal untuk migration 017 (9 statement), 018 (24), serta pgTAP 006 (38), 008 (93), 009 (94), dan 010 (27); eksekusi body PL/pgSQL/pgTAP dibuktikan oleh CI. Supabase CLI/Docker/`psql`/`pg_prove` tetap tidak tersedia pada sandbox lokal. Tidak ada perubahan kuota, aktivasi Google Play, transaksi, atau perubahan Play Console.

## 13. Satu tema Free universal `202612020014`

Kebijakan yang dikonfirmasi adalah Modern Green sebagai satu-satunya tema Free dan fallback lintas kategori; 14 tema lain memerlukan entitlement Premium. Migrasi `202612020014_single_universal_free_theme_modern_green.sql` mengganti default SQL, validator kategori, resolver entitlement, guard insert, dan RPC `set_event_theme`. Kolom tema acara hanya mendapat default baru; baris `events.theme_id`, preferensi tema tersimpan, dan data tamu tidak ditulis ulang. Akun tanpa Premium melihat Modern Green sebagai tema efektif, sementara Premium mempertahankan desain lama.

Migration `202612020014_single_universal_free_theme_modern_green.sql` tercatat di history Supabase remote terakhir. pgTAP `003_themes_entitlements_reporting.sql` (22 assertion) termasuk dalam suite CI disposable yang lulus pada PR #26; hasil itu bukan verifikasi runtime atau data production. Tidak ada migrasi/deploy production baru dalam perubahan ini.
