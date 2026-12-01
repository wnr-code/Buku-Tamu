# Backup, pemulihan, dan penghapusan data

## 1. Prinsip

- Gunakan backup terenkripsi Supabase/PostgreSQL sesuai paket dan kebutuhan retensi.
- Backup bukan alasan untuk mempertahankan data tanpa batas; tetapkan jadwal kedaluwarsa.
- IndexedDB/SQLite native bukan backup utama dan tidak otomatis tersedia di perangkat lain.
- Uji pemulihan secara berkala. Backup yang belum pernah dipulihkan berstatus belum terverifikasi.

## 2. Yang harus dicadangkan

- Seluruh tabel tenant, Auth users sesuai kemampuan Supabase, relasi dan constraint.
- Audit log dan pengaturan platform.
- Object R2 `cloud/bukutamu/` beserta metadata path, dan object legacy Supabase Storage `event-media` selama masa transisi.
- Dokumentasi versi migrasi, konfigurasi non-secret, daftar environment, dan prosedur akses.
- Secret disimpan di password manager/secret manager, bukan di backup repository.

## 3. Contoh backup logis lokal/terkelola

Gunakan kredensial database melalui secret manager dan jangan menuliskan password pada command history:

```bash
export PGPASSWORD='DIBACA_MELALUI_SECRET_MANAGER'
pg_dump "$SUPABASE_DB_URL" \
  --format=custom --no-owner --no-privileges \
  --file="bukutamu-$(date +%Y%m%d-%H%M%S).dump"
unset PGPASSWORD
```

Enkripsi file dump sebelum dipindahkan. Jangan mengunggah dump ke GitHub artifact biasa atau issue.

## 4. Uji pemulihan di lingkungan terpisah

1. Buat project/database pemulihan terpisah, bukan production.
2. Pulihkan dump dan terapkan migrasi yang sesuai urutannya.
3. Verifikasi jumlah owner/event/guest, constraint, enum, RLS, dan relasi Auth.
4. Pulihkan object ke prefix tenant R2/legacy Storage yang sesuai; jangan mengubah bucket menjadi public.
5. Jalankan test isolasi dua tenant.
6. Terapkan kembali daftar penghapusan yang terjadi setelah snapshot agar data terhapus tidak hidup lagi tanpa dasar.
7. Catat RPO/RTO aktual, masalah, dan persetujuan sebelum cutover.

## 5. Ekspor pemilik

Pemilik dapat mengunduh CSV dari data yang telah difilter hak aksesnya. CSV memuat data pribadi dan harus disimpan terenkripsi/terbatas. Formula spreadsheet diawali apostrof untuk mengurangi CSV injection; pengguna tetap harus membuka file pada aplikasi yang diperbarui.

## 6. Nonaktif, masa tenggang, dan purge permanen

Kebijakan yang dipilih: **nonaktif + masa tenggang 30 hari**.

1. Pengguna terverifikasi dapat memanggil `request_account_deletion`, atau admin memanggil `set_platform_account_status(..., 'suspended')`.
2. Akun segera `suspended`: helper RLS memblokir akses tenant dan UI menghentikan sinkronisasi. Outbox yang belum terkirim pada perangkat harus diselesaikan sebelum tindakan.
3. Job `scheduled` menyimpan `purge_after = now + 30 days`. Admin dapat memulihkan selama status masih scheduled.
4. Cron Worker setiap 15 menit mengklaim job jatuh tempo secara atomik. Setelah `processing`, reaktivasi ditolak agar data yang sudah dihapus sebagian tidak aktif kembali.
5. Worker menghapus **semua halaman** object R2 `bukutamu/tenants/{account}/` dan melakukan list verifikasi kosong.
6. Worker menghapus prefix legacy `event-media/{event}/` dan memverifikasi kosong.
7. Hanya setelah kedua media terverifikasi, RPC mencatat `media_purged_at`, lalu finalisasi SQL menghapus audit tenant sendiri, menganonimkan aktor pada audit tenant lain, menghapus membership/profile/cascade tenant dan Auth user dalam transaksi.
8. Tombstone tanpa FK disimpan sebagai `completed`. Kegagalan mencatat `failed`, error code, dan waktu retry; purge dapat diulang tanpa menganggap list kosong sebagai kegagalan.

Job yang kehabisan waktu saat `processing` dapat diklaim ulang setelah 15 menit. Penghapusan Auth dan R2 tidak atomik lintas-layanan, sehingga urutan verifikasi dan tombstone adalah mekanisme konsistensinya; jangan menggantinya dengan satu request delete tanpa verifikasi.

Pembersihan cache/outbox perangkat terjadi melalui logout sukses/aturan lokal, tetapi Worker tidak dapat mengakses perangkat yang offline. Pengguna harus diberi tahu bahwa ekspor dan salinan perangkat berada di kendali mereka. Logout tetap ditolak bila perubahan belum tersinkron.

## 7. Verifikasi dan pencegahan kebangkitan data

- Jalankan pgTAP lifecycle pada database sekali pakai dan test Worker dengan mock R2/Supabase.
- Pada akun uji cloud, buat >1 halaman object, legacy object, tamu, staff, dan Auth user; pastikan semuanya hilang dan tombstone completed tersisa.
- Paksa kegagalan R2/Storage/finalisasi untuk membuktikan retry dan bahwa database tidak dihapus sebelum media kosong.
- Saat restore backup, terapkan seluruh tombstone penghapusan setelah snapshot **sebelum** membuka akses/RLS. Jangan memulihkan kembali `auth.users` yang tombstonenya completed.
- R2/versioning/replikasi/backup provider mungkin memiliki retensi sendiri; verifikasi kebijakan tersebut pada resource aktual.

Kode dan unit test lokal tersedia, tetapi migrasi cloud, cron nyata, purge akun uji, pemulihan backup, dan kedaluwarsa backup produksi saat ini **NOT TESTED**.
