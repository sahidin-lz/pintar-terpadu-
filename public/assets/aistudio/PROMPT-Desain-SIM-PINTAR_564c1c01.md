# Prompt: Percantik tampilan SIM PINTAR v2

Salin semua isi di bawah garis ini ke AI pembuat kode/desain (Claude Code, Claude Design, Cursor, dll.).
Lampirkan juga folder `sim-pintar` agar AI bisa membaca kodenya.

---

## Peran dan tujuan

Kamu adalah desainer produk sekaligus front-end engineer senior. Tugasmu: **mempercantik tampilan (UI/UX) aplikasi SIM PINTAR v2** — sistem informasi pesantren/sekolah — tanpa mengubah logika yang sudah berfungsi.

Pengguna utamanya guru, musyrif, wali kelas, dan pimpinan. Mereka sering memakai HP, sering terburu-buru (mengabsen 12–30 santri dalam hitungan menit), dan tidak semuanya akrab dengan teknologi. Utamakan **kecepatan input, keterbacaan, dan kejelasan** di atas dekorasi.

## Aturan keras (jangan dilanggar)

1. **Jangan ubah** isi `server/`, `shared/`, `scripts/smoke.ts`, dan kontrak API di `src/api.ts`. Perubahan hanya di `src/` (komponen, halaman, CSS).
2. Setelah setiap tahap jalankan `npm run typecheck` dan `npm test`. **39 tes harus tetap lulus.**
3. Jangan menambah fitur baru dan jangan membuat halaman untuk fitur yang belum ada (Ujian, Labkom, WhatsApp, rapor, kenaikan kelas, dll. — itu fase berikutnya).
4. Semua teks antarmuka berbahasa Indonesia, kalimat sederhana, kapitalisasi kalimat biasa. Tombol memakai kata kerja jelas ("Simpan presensi", bukan "Submit"). Nama aksi sama di seluruh alur (tombol "Simpan" → toast "Tersimpan").
5. Pesan error menjelaskan apa yang salah dan cara memperbaikinya. Tidak minta maaf, tidak samar.
6. Tetap ringan: tanpa library UI besar baru. Boleh tambah font/ikon kecil bila perlu; yang sudah ada: React 19, Tailwind 4, recharts, lucide-react.

## Fitur yang SUDAH berfungsi (hanya ini yang boleh dipoles)

| Halaman (file) | Fungsi yang berjalan |
|---|---|
| Login (`Login.tsx`) | Masuk username + PIN 6–12 digit, "ingat saya", daftar akun (selalu nonaktif sampai admin menyetujui), wajib ganti PIN pertama kali |
| Portal wali (`Portal.tsx`, `#/portal`) | Wali cek perkembangan anak lewat NIS + tanggal lahir, tanpa login |
| Dashboard (`Dashboard.tsx`) | Ringkasan kehadiran hari ini, grafik tren 14 hari, santri perlu perhatian, pembinaan berjalan. Pimpinan hanya-baca |
| Presensi (`Presensi.tsx`) | 3 jenis: Asrama, Kelas, Al-Qur'an. Status H/T/S/I/A per santri, simpan massal (upsert, tanpa duplikat), dibatasi sesuai wilayah pengguna |
| Pembinaan (`Pembinaan.tsx`) | Catatan per santri, 5 kategori, status Proses/Eskalasi/Selesai ("Selesai" terkunci untuk non-admin), poin, portofolio santri |
| Jadwal (`Jadwal.tsx`) | Matriks hari × JP, form dengan peringatan bentrok langsung, mode persetujuan guru (admin menyetujui) |
| Piket (`Piket.tsx`) | Daftar guru piket + saran guru pengganti |
| Data santri (`Santri.tsx`) | CRUD, impor CSV dengan laporan baris bermasalah, pindah kelas/kamar |
| Akun (`Akun.tsx`) | Kelola pengguna per peran, cadangan & pemulihan, log audit (admin) |

Peran: Admin Super, Admin SIM, Pimpinan (hanya-baca), Guru, Guru Wali, Wali Kelas, Wali Asrama, Musyrif, Musyrifah, Pengampu Al-Qur'an. Menu yang tampil sudah disaring per peran — pertahankan perilaku itu.

## Arah desain: "buku absen" modern

Identitasnya diambil dari dunia kerja nyata pengguna: **buku absen/register kelas dan kitab**. Bukan template SaaS generik.

- **Satu hal yang paling diingat:** kode status presensi **H · T · S · I · A** sebagai "stempel/penanda" yang konsisten di seluruh aplikasi — di tombol input, tabel, grafik, dashboard, dan portal. Warna selalu sama untuk arti yang sama.
- Sisanya tenang dan disiplin. Hilangkan dekorasi yang tidak membawa informasi.

### Token (sudah ada di `src/index.css`, pertahankan dan perhalus)

| Token | Terang | Gelap |
|---|---|---|
| Tinta / sidebar | `#16233f` | `#0a0f1d` |
| Latar | `#f4f6f9` | `#0e1424` |
| Kartu | `#ffffff` | `#151d33` |
| Brand | `#243b73` | `#9bb4f5` |
| Aksen "kitab" | `#f0c24b` | `#f0c24b` |
| Hadir (H) | `#1f8a5b` | `#4cc38a` |
| Terlambat (T) | `#b7791f` | `#e0ac4c` |
| Sakit (S) | `#2b6cb0` | `#6aa6ec` |
| Izin (I) | `#6b46c1` | `#a58af0` |
| Alfa (A) | `#c53030` | `#f27a7a` |

Hindari: krem + serif + terakota, hitam + hijau neon, gradien sebagai hiasan, semua kartu sama bentuk dan bayangannya, label HURUF KAPITAL ber-spasi di atas setiap judul, panah "→" di semua tombol.

### Tipografi
Heading **Bricolage Grotesque**, isi **Figtree** (sudah terpasang). Tetapkan skala tegas (misal 12/14/16/20/28/40), angka pakai `tabular-nums`, panjang baris < 80 karakter. Judul halaman boleh punya karakter, bukan sekadar teks netral.

### Layout
- Desktop: sidebar tinta di kiri, konten maksimal ±1200 px, rata kiri.
- Mobile: **tab bar bawah** untuk 4–5 menu utama, bar simpan menempel di bawah pada layar presensi, area sentuh minimal 44 px.
- Beda bobot visual antar komponen: kartu utama, daftar biasa, dan strip data tidak boleh seragam.

## Yang harus dipercantik, per halaman

1. **Login** — Sambut dengan nuansa buku absen (mis. deretan penanda H T S I A halus di latar), bukan ilustrasi stok. Fokus ke form. Pesan error jelas ("PIN salah. Sisa 3 percobaan").
2. **Dashboard** — Angka kehadiran hari ini sebagai pusat perhatian dengan rincian H/T/S/I/A berwarna; grafik tren 14 hari memakai warna status yang sama; daftar "perlu perhatian" bisa diklik langsung ke catatan pembinaan. Jangan pakai pola angka besar + gradien + 3 kartu identik.
3. **Presensi** — Layar terpenting. Satu santri = satu baris dengan 5 tombol status besar; tombol "Semua hadir" lalu ubah yang berbeda saja; penghitung hidup ("9 H · 1 A · 2 belum"); santri yang belum ditandai terlihat jelas; bar simpan menempel di mobile. Gerakan/animasi hanya sebagai respons atas aksi pengguna.
4. **Pembinaan** — Daftar bergaya timeline atau catatan; kategori dan status dibedakan dengan penanda yang konsisten; form berupa panel/modal rapi; status "Selesai" terkunci diberi petunjuk kenapa.
5. **Jadwal** — Matriks hari × JP mudah dipindai (kolom rata, sel jelas); peringatan bentrok muncul langsung dan menyebut jam/guru/kelas yang bentrok; status "menunggu persetujuan" terlihat.
6. **Piket** — Daftar sederhana, saran pengganti sebagai aksi satu ketukan.
7. **Data santri** — Tabel dengan pencarian dan filter yang nyaman; di mobile berubah menjadi daftar kartu; alur impor CSV: unggah → pratinjau → laporan baris error yang bisa dibaca.
8. **Akun & sistem** — Tabel akun dengan lencana peran dan status aktif; cadangan/pemulihan diberi konfirmasi tegas karena berbahaya.
9. **Portal wali** — Ditujukan untuk orang tua awam: bahasa hangat dan jelas, ringkasan kehadiran dan perkembangan santri, ramah HP, tanpa istilah teknis.

## Kualitas wajib

- Terang dan gelap sama-sama rapi; kontras teks memenuhi WCAG AA.
- Fokus keyboard terlihat; semua kontrol bisa dioperasikan tanpa mouse.
- Menghormati `prefers-reduced-motion`.
- Tidak ada scroll horizontal pada halaman di lebar 360 px.
- **Keadaan kosong, memuat, dan gagal** dirancang untuk setiap daftar (arahkan ke aksi, mis. "Belum ada santri. Impor dari CSV.").
- Tabel panjang tetap terbaca: header menempel, angka rata kanan.

## Cara kerja

1. Baca `src/index.css`, `src/ui.tsx`, `src/App.tsx`, lalu semua file di `src/pages/`.
2. Tulis rencana desain singkat (warna, tipografi, layout, 3 prinsip). Periksa: adakah bagian yang terasa seperti template generik? Bila ya, revisi dulu.
3. Kerjakan berurutan: **komponen dasar (`ui.tsx`) → shell & navigasi → Presensi → Dashboard → halaman lain → Login & Portal**.
4. Setelah tiap tahap: `npm run typecheck`, `npm test`, lalu ambil tangkapan layar di 1280 px dan 390 px, terang dan gelap. Perbaiki yang janggal sebelum lanjut.
5. Akhiri dengan ringkasan: apa yang berubah per halaman, dan konfirmasi 39 tes masih lulus.

## Di luar cakupan (jangan dikerjakan sekarang)

Ujian & Berita Acara, kenaikan kelas, rapor, Labkom, penjadwalan CSP, notifikasi WhatsApp, lampiran file, template Excel, sinkronisasi Firebase.
