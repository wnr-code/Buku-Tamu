# Konfigurasi pembayaran dan entitlement

Dokumen ini mengikuti implementasi migrasi `0010` dan Worker pada branch `1.1.0`. **Belum ada checkout pengguna atau aktivasi Premium otomatis.** Status ini sengaja fail-closed: redirect, receipt, atau klaim browser tidak pernah menjadi bukti pembayaran.

## Batas yang berfungsi

- Super Admin dapat membaca konfigurasi publik provider dan status boolean secret server melalui `GET /api/platform/payments` setelah verifikasi JWT + profil admin aktif.
- Super Admin dapat menyimpan catatan/URL profil tanpa secret melalui `PUT /api/platform/payments` dan RPC `set_payment_provider_setting`.
- Secret, server key, private key, service account, dan webhook token ditolak dari tabel `payment_provider_settings`.
- Webhook `POST /api/webhooks/trakteer` memverifikasi `X-Webhook-Token`, memeriksa status integrasi, membatasi payload 16 KiB, membatasi rate, dan melakukan deduplikasi `(provider, transaction_id)`.
- Hanya ID transaksi, SHA-256 payload, waktu, dan status yang disimpan. Nama/email/pesan pendukung serta payload mentah dibuang.
- Receipt valid berstatus `review_required`; `entitlementGranted` selalu `false` pada tahap ini. Replay identik mendapat respons sukses idempoten. ID sama dengan payload berbeda ditolak `409`.
- Xendit, Midtrans, dan Play Billing tidak dapat diaktifkan sebelum checkout + verifikasi entitlement diimplementasikan. Status secret `true` bukan berarti checkout tersedia.
- Aktivasi manual yang sudah ada melalui `set_account_entitlement` tetap merupakan jalur admin yang diaudit, bukan simulasi pembayaran.

## Trakteer — langkah resmi

Sumber: [Panduan Webhook Trakteer](https://help.trakteer.id/help-center/articles/70/panduan-webhook).

1. Buat token acak yang panjang di secret manager lokal/CI. Jangan menaruhnya pada `.env`, URL, kode, atau chat.
2. Simpan sebagai Cloudflare Worker Secret melalui dashboard **Workers & Pages → buku-tamu → Settings → Variables and Secrets**, atau perintah interaktif berikut:

   ```bash
   npx wrangler secret put TRAKTEER_WEBHOOK_TOKEN
   ```

3. Pada dashboard Trakteer, buka **Integrasi → Webhook**, lalu isi URL produksi:

   ```text
   https://bukutamu.cgs.my.id/api/webhooks/trakteer
   ```

4. Salin token yang sama ke konfigurasi `X-Webhook-Token` sesuai antarmuka resmi Trakteer. Jangan mengirim token melalui body atau query URL.
5. Migrasikan database, deploy Worker, lalu buka **Super Admin → Fitur & konfigurasi → Pembayaran & entitlement**. Aktifkan hanya setelah status **Secret server: terkonfigurasi** muncul.
6. Kirim webhook uji dari fasilitas resmi provider. Periksa receipt pada panel admin. Respons HTTP sukses harus `<300`; provider dapat mengirim ulang kegagalan. Uji replay harus menghasilkan `duplicate:true` tanpa receipt baru.
7. Cocokkan transaksi secara manual sebelum memakai kontrol entitlement admin yang sudah ada. Jangan memberi Premium hanya karena receipt diterima.

Mengganti/menghapus secret membuat integrasi tidak operasional walaupun requested state database masih aktif. Nonaktifkan integrasi dahulu saat rotasi, kemudian uji kembali.

## Xendit — belum mengaktifkan checkout

Sumber resmi:

- [Create Payment Session](https://docs.xendit.co/apidocs/create-session)
- [Migrasi ke Payment Session](https://docs.xendit.co/docs/migrate-to-payment-session)

Implementasi yang disyaratkan sebelum toggle dapat aktif:

1. Backend membuat `POST /sessions` dengan `session_type=PAY`; klien hanya menerima hosted `PAYMENT_LINK` dan order ID internal.
2. Simpan order internal, jumlah, mata uang, produk, pemilik, expiry, dan idempotency key pada tabel terproteksi RLS.
3. Jangan memakai legacy `/v2/invoices` untuk integrasi baru.
4. Verifikasi webhook dan ambil status final secara server-side. Jangan percaya `success_url`, amount dari browser, atau client claim.
5. Grant entitlement harus idempoten dan hanya dari order `PAID` yang jumlah/produknya cocok.

Nama secret yang sudah dikenali readiness Worker: `XENDIT_SECRET_KEY` dan `XENDIT_WEBHOOK_TOKEN`. Menambahkannya sekarang **tidak** mengaktifkan checkout.

## Midtrans — belum mengaktifkan checkout

Sumber resmi:

- [Panduan integrasi Snap](https://docs.midtrans.com/docs/snap-snap-integration-guide)
- [Access Keys](https://docs.midtrans.com/docs/access-keys)

Implementasi yang disyaratkan:

1. Backend membuat transaksi/token Snap dengan Server Key. Server Key tidak pernah masuk PWA/APK.
2. HTTP Notification diproses sebagai sinyal untuk validasi server; order internal tetap menjadi sumber relasi pengguna/produk.
3. Ikuti jenis kunci yang aktif pada akun. Dokumentasi terbaru membedakan Server Key dan Signature Secret Key; bila Signature Secret Key digunakan, verifikasi `SHA512(order_id + status_code + gross_amount + SignatureSecretKey)` dan tetap rekonsiliasi status ke API resmi.
4. Tangani settlement, pending, expiry, deny, cancel, refund, dan replay secara idempoten. Jangan grant pada redirect `finish`.

Nama secret readiness: `MIDTRANS_SERVER_KEY` dan `MIDTRANS_SIGNATURE_SECRET_KEY`. Mode production/sandbox harus dipisahkan dan diuji tanpa mencampur order.

## Google Pay dan Google Play Billing — berbeda

Sumber resmi:

- [Google Pay untuk Android](https://developers.google.com/pay/api/android/overview)
- [Panduan setup Google Pay](https://developers.google.com/pay/api/android/guides/setup)
- [Google Play Billing](https://developer.android.com/google/play/billing)

Google Pay menghasilkan payment token untuk diproses gateway/backend; token itu bukan bukti entitlement dan bukan gateway independen. Untuk fitur digital/langganan di dalam APK yang didistribusikan melalui Google Play, evaluasi dan gunakan **Google Play In-app Billing** sesuai kebijakan yang berlaku. Jangan mengganti Play Billing dengan tautan Google Pay untuk menghindari kebijakan.

Implementasi Play Billing nantinya memerlukan produk Play Console, license tester, purchase token, acknowledgement, server verification, realtime developer notifications, pemulihan pembelian, dan penanganan refund/revoke. `GOOGLE_PLAY_PACKAGE_NAME` dan `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` hanya nama readiness awal; service account harus mengikuti least privilege dan tidak dibundel dalam APK.

## Deployment dan verifikasi

1. Terapkan seluruh migrasi melalui pipeline resmi, bukan mengedit production manual.
2. Deploy Worker dengan secret melalui Cloudflare secret manager. `wrangler.jsonc` tidak memuat nilai rahasia.
3. Buka `/api/health` hanya untuk liveness; health bukan bukti pembayaran/data plane.
4. Login Super Admin nyata dan periksa empat provider. Nilai secret tidak pernah muncul dalam JSON maupun UI.
5. Uji webhook tanpa token (`401`), token salah (`401`), payload rusak (`400`), receipt valid (`202`), replay (`200 duplicate`), dan konflik ID (`409`). Uji tersebut tidak boleh mengubah entitlement.
6. Sampai checkout dan rekonsiliasi order selesai serta diuji, jangan menyatakan integrasi pembayaran siap produksi atau aplikasi siap Play Store.
