# Menyiapkan app bundle BukuTamu untuk Google Play Console

## Status build pada branch ini

`npm run android:sync` berhasil pada pemeriksaan lokal terbaru. Project Android tersinkron dengan web build saat ini: **59/59 file dist cocok byte-for-byte** dengan asset Capacitor (ditambah `cordova.js` dan `cordova_plugins.js` yang dibuat Capacitor). Capacitor mengenali plugin SQLite, App, Browser, dan `@capgo/native-purchases@7.19.3`. Sandbox lokal tidak memiliki Java/JDK atau Android SDK sehingga tidak dapat membangun native secara lokal, tetapi GitHub Actions run [47105736481](https://github.com/wnr-code/Buku-Tamu/actions/runs/47105736481) berhasil membangun debug APK dan signed release AAB/APK untuk commit `3299cdc`. Artifact `bukutamu-debug-apk` dan `bukutamu-play-release` tersedia pada halaman run tersebut. Build berhasil bukan bukti login/perangkat, transaksi, atau upload ke Play Console. Jangan mengunggah APK debug sebagai pengganti AAB rilis.

## Konfigurasi aplikasi

- Application ID: `id.bukutamu.app`
- Versi upload berikutnya: `versionCode 6`, `versionName 1.2.0` (`versionCode 4` dan `5` sudah dipakai sebelumnya; artifact berikutnya wajib menggunakan code yang lebih tinggi).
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

Mengunggah app bundle hanya memungkinkan penyiapan app dan katalog Play Console; **itu tidak mengaktifkan pembelian di aplikasi**. Integrasi `@capgo/native-purchases@7.19.3`, pembacaan product/base plan/harga di perangkat, verifikasi purchase token melalui Google Play Developer API, acknowledgement server setelah commit entitlement, dan pemulihan token dari Play tersedia pada branch ini. Aplikasi menyinkronkan token setelah pembelian, ketika halaman paket/entitlement dibuka, saat aplikasi kembali aktif, dan ketika koneksi pulih. Token-only verification memungkinkan pemulihan setelah reinstall atau pada perangkat lain; backend mencocokkan account ID dan order dari respons Google. Google Play memproses pembayaran pembeli; implementasi ini tidak memerlukan penautan Cloud Billing dan tidak mengubah konfigurasi tersebut. Status, product/base plan, account ID, durasi, harga order, dan kuota tetap diputuskan server-side. `npm postinstall` menjalankan patch terikat versi untuk meredaksi purchase/offer token dan objek transaksi dari log Android plugin; test lokal memverifikasi log tidak memuat nilai token.

Export Play Console terbaru yang diberikan pengguna menunjukkan keenam base plan sudah `active`/`prepaid`, dengan product/base-plan ID, harga, dan durasi yang cocok dengan katalog; kolom offer ID kosong. Ini bukti konfigurasi katalog pada export, bukan bukti transaksi internal-test atau akses API berhasil. Read-back Supabase production kini mencatat migration audit `20261204005041` dan Google Play tetap `enabled=false`. Migration `202612030017`/`018` dan pgTAP `006`, `008`–`010` lulus pada CI disposable PR #29 ([run 47229218772](https://github.com/wnr-code/Buku-Tamu/actions/runs/47229218772)) dan diterapkan ke production setelah merge. Migration audit `20261204005041` beserta pgTAP `011` lulus pada CI PR #31 ([run 47237948536](https://github.com/wnr-code/Buku-Tamu/actions/runs/47237948536)); migration hanya menambah audit pada jalur aktivasi dan tidak mengaktifkan provider. Cloudflare production build setelah merge berhasil (build `9d8d1dac-0bc8-4623-895c-2c65f0b702d5`). Production read-only smoke ([run 47240826674](https://github.com/wnr-code/Buku-Tamu/actions/runs/47240826674)) lulus untuk halaman event publik/API, bukan sesi Super Admin `/platform` atau transaksi Google Play. Akses service account ke Developer API dan transaksi internal-test tetap belum diuji. Persetujuan Super Admin melalui `/platform` akan dicatat di audit; persetujuan tersebut bukan probe live API. Sebelum mengaktifkan provider, verifikasi akses API, lakukan pembelian internal-test, dan pastikan product/base plan serta harga Play Console tetap cocok. Aktivasi, transaksi nyata, dan perubahan Play Console belum dilakukan.

Worker hanya menyimpan hash purchase token, bukan token yang dapat dipakai kembali. Karena itu tidak ada polling status terjadwal; aplikasi mengambil token yang tersedia dari Play dan mengirimkannya untuk verifikasi ketika paket dibuka, aplikasi kembali aktif, koneksi pulih, atau pengguna meminta pemulihan. Jika Google API tidak tersedia, status dilaporkan tertunda dan entitlement yang sudah terverifikasi tidak diubah. Refund/revoke dini diproses saat Developer API mengembalikan status terminal pada pemeriksaan berikutnya; jika aplikasi tidak kembali mengirim token, deteksi itu dapat tertunda, sementara expiry server tetap membatasi masa lisensi.

Google Play adalah satu-satunya provider pembayaran dan tetap nonaktif secara default. Checkout hanya tersedia di aplikasi Android setelah kesiapan server serta persetujuan terpisah; Web/PWA tidak menyediakan checkout. Pemulihan pembelian tersedia pada aplikasi Android dan setiap token diverifikasi ulang oleh server. Tidak ada RTDN, Pub/Sub, webhook, atau alternative billing. Jangan memasang key service account di APK, repository, atau chat, dan jangan mengubah harga/kuota/durasi/term katalog final tanpa persetujuan baru.
