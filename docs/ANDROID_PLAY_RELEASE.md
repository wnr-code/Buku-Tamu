# Menyiapkan app bundle BukuTamu untuk Google Play Console

## Status build pada branch ini

Project Android sudah disinkronkan dengan web build saat ini: **55/55 file dist cocok byte-for-byte** dengan asset Capacitor. Namun, app bundle `.aab` belum berhasil dibuat di sandbox ini: Java/JDK, Android SDK, dan upload keystore tidak tersedia. Percobaan `npm run android:bundle` berhenti karena `JAVA_HOME`/`java` tidak ada, sebelum Gradle dapat memulai build native. Jangan mengunggah file web `dist` atau APK debug sebagai pengganti AAB rilis.

## Konfigurasi aplikasi

- Application ID: `id.bukutamu.app`
- Version saat ini: `versionCode 2`, `versionName 1.1.0`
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

Setelah secrets tersedia, jalankan workflow **Android APK and Play AAB** pada branch ini. Unduh artifact `bukutamu-play-release` untuk `app-release.aab` dan `app-release.apk`. Artifact `bukutamu-debug-apk` hanya untuk instalasi/pengujian, bukan upload Play. Tanpa secrets signing lengkap, workflow hanya menghasilkan debug APK dan memberi catatan bahwa release bundle dilewati.

## Batas aktivasi pembayaran

Mengunggah app bundle hanya memungkinkan penyiapan app dan katalog Play Console; **itu tidak mengaktifkan pembelian di aplikasi**. Google Play Billing, purchase-token verification/acknowledgement, restore/refund handling, dan validasi server masih belum diimplementasikan. Di app native, Midtrans checkout tidak ditawarkan; Android checkout tetap fail-closed. Jangan aktifkan pembayaran Play atau mengubah harga/kuota/durasi tanpa persetujuan baru dan pengujian server terlebih dahulu.
