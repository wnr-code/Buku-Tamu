# Login Google di Android

## Keputusan implementasi

Android menampilkan tombol **Lanjutkan dengan Google** dan membuka OAuth di browser sistem melalui Supabase Auth dengan PKCE. Supabase menerbitkan sesi aplikasi dan membuat identitas di `auth.users`; trigger `on_auth_user_created` membuat profil dan subscription awal. Google tetap menjadi penyedia identitas yang dipilih pengguna. Web/PWA tetap memakai alur login yang sudah ada. Tombol dikunci secara default; set `VITE_GOOGLE_ANDROID_LOGIN_ENABLED=true` hanya setelah provider Google dan client Web dikonfigurasi. Workflow Android membaca repository variable `GOOGLE_ANDROID_LOGIN_ENABLED` (bukan secret) pada push build; untuk build uji manual, input `google_android_login_enabled` pada `workflow_dispatch` dapat menyalakan tombol hanya untuk build itu. Local build dapat memakai `.env`.

Alur browser ini sengaja tidak menanam client secret atau OAuth client ID ke APK. File OAuth credential yang dilampirkan berisi objek `installed` dan **tidak memiliki field `client_secret`**. Itu bukan pasangan kredensial Web client yang dibutuhkan untuk konfigurasi Google provider Supabase, sehingga file tersebut tidak disalin ke repository atau aplikasi.

## Status konfigurasi dan verifikasi operator

Read-back Supabase pada **1 Desember 2026** mengonfirmasi Google provider **enabled**, kolom client ID/secret terisi, dan callback aplikasi ada pada Redirect URLs. Ini hanya memastikan nilai konfigurasi tersimpan di Supabase; validitas kredensial, Authorized redirect URI di Google Cloud, dan login end-to-end belum diuji. Tombol tetap off secara default (`VITE_GOOGLE_ANDROID_LOGIN_ENABLED=false`); workflow test dapat mengaktifkannya hanya untuk satu build agar alur nyata bisa dicoba. Build uji tersebut bukan tanda kesiapan produksi; pertahankan variable build release nonaktif sampai redirect dan login pada perangkat lulus.

1. Di Google Cloud project `buku-tamu-516610`, buka **Google Auth Platform → Clients** dan pastikan client yang dipakai provider Supabase bertipe **Web application**. Jika belum ada atau tidak valid, buat/ganti dengan Web client yang benar.
2. Pada Web client tersebut, pastikan Authorized redirect URI sama persis dengan nilai yang ditampilkan Supabase di **Authentication → Providers → Google**. Untuk project saat ini bentuknya `https://gicdhnetxwnsptjicxpu.supabase.co/auth/v1/callback`; cocokkan dengan dashboard, jangan menebak.
3. Jika mengganti client, masukkan Web client ID dan secret baru ke kolom Google provider di Supabase Dashboard. Simpan secret hanya di Supabase Auth, bukan di APK, frontend, Cloudflare, atau repository.
4. `id.bukutamu.app://auth/callback` sudah ditambahkan ke daftar **Redirect URLs** Supabase Auth project `bukutamu`; pastikan tetap ada jika konfigurasi diubah. Callback tersebut juga didaftarkan di Android Manifest oleh perubahan lokal ini.
5. Periksa OAuth consent screen/branding dan akun penguji saat aplikasi masih berstatus Testing. Uji login dengan tester sebelum mengubah status publikasi.

OAuth client Android berisi package name dan sidik jari sertifikat. Client semacam itu digunakan bila aplikasi memakai SDK Google Sign-In native; alur browser OAuth di implementasi ini memakai konfigurasi Web client di Supabase. Client Android yang telah dibuat tidak menggantikan Web client.

## Batas kredensial

- Jangan memasukkan client secret ke `google-services.json`, `.env` frontend, APK, Cloudflare Worker, atau Git.
- Jika secret Web client terlihat pada transcript/log yang dapat dibagikan, rotasi secret di Google Cloud lalu perbarui Supabase Auth. File `installed` yang diperiksa di lampiran ini tidak berisi secret.
- OAuth client Google ini terpisah dari service-account JSON yang dipakai Worker untuk Google Play Developer API.
- Jangan mengaktifkan konfigurasi production atau menganggap login siap sebelum Web client/provider Supabase diatur dan pengujian Android nyata berhasil.

## Pemeriksaan

Test parser menguji callback scheme/host/path dan menolak URL lain; `npm run build`, `npm test`, lint, Worker check, dan `npm run android:sync` memeriksa kode lokal. GitHub Actions run [47105736481](https://github.com/wnr-code/Buku-Tamu/actions/runs/47105736481) berhasil membangun debug APK dan signed release artifacts dengan input `google_android_login_enabled=true` untuk pengujian. Ambil artifact `bukutamu-debug-apk` dari halaman run tersebut. APK/AAB sudah terbangun, tetapi belum diuji pada perangkat; login nyata tetap perlu membuktikan browser, deep-link, pertukaran code, dan sesi Supabase.
