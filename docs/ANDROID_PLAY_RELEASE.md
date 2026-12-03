# Menyiapkan app bundle BukuTamu untuk Google Play Console

## Status build pada branch ini

`npm run android:sync` berhasil pada pemeriksaan lokal terbaru. Project Android tersinkron dengan web build saat ini: **59/59 file dist cocok byte-for-byte** dengan asset Capacitor (ditambah `cordova.js` dan `cordova_plugins.js` yang dibuat Capacitor). Capacitor mengenali plugin SQLite, App, Browser, dan `@capgo/native-purchases@7.19.3`. Sandbox lokal tidak memiliki Java/JDK atau Android SDK sehingga tidak dapat membangun native secara lokal, tetapi GitHub Actions run [47105736481](https://github.com/wnr-code/Buku-Tamu/actions/runs/47105736481) berhasil membangun debug APK dan signed release AAB/APK untuk commit `3299cdc`. Artifact `bukutamu-debug-apk` dan `bukutamu-play-release` tersedia pada halaman run tersebut. Build berhasil bukan bukti login/perangkat, transaksi, atau upload ke Play Console. Jangan mengunggah APK debug sebagai pengganti AAB rilis.

## Konfigurasi aplikasi

- Application ID: `id.bukutamu.app`
- Version saat ini: `versionCode 3`, `versionName 1.1.0` (code 2 sudah dipakai di Play Console; untuk upload berikutnya gunakan code yang lebih tinggi).
- Android compile/target SDK: 36
- Android Gradle Plugin: 8.9.1; Gradle wrapper: 8.11.1
- Capacitor native plugin mensyaratkan JDK 21 pada konfigurasi kompilasi saat ini.

Pastikan app/package di Play Console memakai Application ID yang sama. Untuk upload berikutnya, tingkatkan `versionCode`.

## Buat upload key secara lokal

Pada workstation yang memiliki JDK 21 dan Android SDK platform/build-tools 36, buat upload key memakai `keytool`:

```bash
keytool -genkeypair -v \
  -keystore /path/di-luar-repository/bukutamu-upload.jks \
  -alias bukutamu-upload \
  -keyalg RSA -keysize 2048 -validity 10000
```

Simpan keystore dan kata sandinya di password manager/backup aman. Jangan letakkan file, password, atau service-account key di Git, APK, atau chat.

Sebelum build, isi environment lokal berikut tanpa menaruh nilainya di repository:

- `BUKUTAMU_UPLOAD_STORE_FILE` — path ke file `.jks` di atas.
- `BUKUTAMU_UPLOAD_STORE_PASSWORD` — password keystore.
- `BUKUTAMU_UPLOAD_KEY_ALIAS` — alias yang dibuat.
- `BUKUTAMU_UPLOAD_KEY_PASSWORD` — password key alias.

Gradle sengaja menggagalkan task release jika signing belum lengkap agar bundle unsigned tidak keliru dianggap siap diunggah. Script Gradle wrapper mendukung Windows, macOS, dan Linux.

## Build dan lokasi file

Dari root repository:

```bash
npm ci
npm run android:bundle
```

Perintah tersebut menjalankan production web build, `cap sync android`, lalu Gradle `bundleRelease`. Hasil yang diharapkan:

```text
android/app/build/outputs/bundle/release/app-release.aab
```

Upload AAB itu ke internal testing pada app `id.bukutamu.app`. Sesudah app bundle pertama diterima Play Console, buat produk prepaid dan base plan memakai ID persis di bawah.

| Paket | Product ID | Base Plan ID |
| --- | --- | --- |
| Starter | `starter` | `prepaid-2m` |
| Basic | `basic` | `prepaid-2m` |
| Standard | `standard` | `prepaid-2m` |
| Plus | `plus` | `prepaid-2m` |
| Pro | `pro` | `prepaid-3m` |
| Unlimited | `unlimited` | `prepaid-6m` |

Free adalah kuota bawaan aplikasi, bukan produk berbayar Google Play.

## Build melalui GitHub Actions

Workflow `.github/workflows/android-artifacts.yml` membangun debug APK pada setiap push yang relevan atau saat dijalankan manual dari tab **Actions**. AAB dan release APK bertanda tangan dibuat hanya jika empat GitHub Actions repository secrets ini tersedia:

- `ANDROID_UPLOAD_KEYSTORE_BASE64`
- `ANDROID_UPLOAD_STORE_PASSWORD`
- `ANDROID_UPLOAD_KEY_ALIAS`
- `ANDROID_UPLOAD_KEY_PASSWORD`

Di komputer sendiri, ubah JKS menjadi satu baris Base64—contohnya PowerShell:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\path\bukutamu-upload.jks'))
```

Tambahkan hasil Base64 dan tiga nilai signing lainnya melalui repository GitHub → **Settings → Secrets and variables → Actions → New repository secret**. Jangan masukkan JKS/password ke chat atau commit ke repository; workflow hanya menyimpan JKS sementara di runner dan tidak mengunggahnya sebagai artifact.

Jalankan workflow **Android APK and Play AAB** pada branch ini. Unduh artifact `bukutamu-play-release` untuk `app-release.aab` dan `app-release.apk`. Artifact `bukutamu-debug-apk` hanya untuk instalasi/pengujian, bukan upload Play. Pada `workflow_dispatch`, input `google_android_login_enabled=true` menyalakan tombol Google hanya untuk build uji tersebut; default-nya tetap false. Run [47105736481](https://github.com/wnr-code/Buku-Tamu/actions/runs/47105736481) sudah menghasilkan kedua artifact dengan tombol Google aktif. Tanpa secrets signing lengkap, workflow hanya menghasilkan debug APK dan memberi catatan bahwa release bundle dilewati.

## Batas aktivasi pembayaran

Mengunggah app bundle hanya memungkinkan penyiapan app dan katalog Play Console; **itu tidak mengaktifkan pembelian di aplikasi**. Integrasi `@capgo/native-purchases@7.19.3`, pembacaan product/base plan/harga di perangkat, verifikasi purchase token melalui Google Play Developer API, acknowledgement server setelah commit entitlement, dan restore token dari Play tersedia pada branch ini. RTDN Pub/Sub/OIDC tersedia sebagai jalur notifikasi opsional, bukan prasyarat checkout. Google Play memproses pembayaran pembeli; implementasi ini tidak memerlukan penautan Cloud Billing, dan tidak mengaktifkan atau mengubah konfigurasi Cloud Billing. Helper native hanya mengirim token ke server; status Google, product/base plan, account ID, durasi, harga order, dan kuota tetap diputuskan dari API/katalog server. `npm postinstall` menjalankan patch terikat versi untuk meredaksi purchase/offer token dan objek transaksi dari log Android plugin; test lokal memverifikasi log tidak memuat nilai token.

Export Play Console terbaru yang diberikan pengguna menunjukkan keenam base plan sudah `active`/`prepaid`, dengan product/base-plan ID, harga, dan durasi yang cocok dengan katalog; kolom offer ID kosong. Ini bukti konfigurasi katalog pada export, bukan bukti transaksi internal-test atau akses API berhasil. Query read-only Supabase terakhir mencatat migration sampai `202612020015_google_play_prepaid_billing.sql`; migration lanjutan `202612020016_google_play_optional_rtdn.sql` dan revisi test `009_google_play_prepaid_billing.sql` masih lokal, belum dijalankan pada PostgreSQL/pgTAP atau diterapkan. Sebelum menandai `GOOGLE_PLAY_CONFIG_VERIFIED=verified` dan mengaktifkan provider lewat panel Super Admin, validasi migration 016 beserta seluruh tes pada database disposable, uji akses service account ke Developer API, lakukan pembelian internal-test, dan pastikan product/base plan serta harga Play Console masih cocok. RTDN boleh diuji bila memang dipilih, tetapi tidak wajib.

Tanpa RTDN, server tidak menerima pemberitahuan refund/revoke secara otomatis. Worker hanya menyimpan hash purchase token, sehingga tidak memiliki token untuk polling terjadwal; status refund/revoke diperbarui saat aplikasi mengirim token lagi untuk verifikasi (misalnya lewat Pulihkan pembelian) dan token masih dapat diperoleh dari Play. Jika itu tidak terjadi, pencabutan dini dapat terlambat dan entitlement dapat bertahan sampai masa berlaku lisensi tercatat habis. Status Developer API `EXPIRED` dengan expiry yang masih di masa depan dicatat sebagai revoke saat token diverifikasi ulang; expiry normal juga mematikan lisensi.

Aplikasi Android tidak menawarkan Midtrans checkout; Google Play tetap nonaktif secara default sampai readiness dan enablement server selesai. Pemulihan pembelian tersedia pada aplikasi Android dan tetap diverifikasi ulang server. Alternative billing tidak diaktifkan. Jangan memasang key service account di APK, repository, atau chat, dan jangan mengubah harga/kuota/durasi katalog final tanpa persetujuan baru.
