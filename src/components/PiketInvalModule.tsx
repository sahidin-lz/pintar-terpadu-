import React, { useEffect, useState } from 'react';
import { Copy, FileDown, Megaphone, Search, Send, UserX } from 'lucide-react';
import type { Gender, TeacherAbsenceLog, TeacherPublic } from '../types';
import {
  downloadTableReportPdf,
  formatTanggalIndo,
  getNamaHariFromDate,
  getTodayDateStr,
} from '../utils/exportHelpers';
import { emitDataMutated, loadSubTab, saveSubTab } from '../utils/sessionPersistence';
import { STATUS_STAMPS } from '../utils/statusStamps';

interface PiketInvalModuleProps {
  teachers: TeacherPublic[];
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const PiketInvalModule: React.FC<PiketInvalModuleProps> = ({ teachers, notify }) => {
  const [subTab, setSubTab] = useState<'piket' | 'inval'>(() =>
    loadSubTab('pintar_piket_subtab_v1', ['piket', 'inval'] as const, 'piket'),
  );
  useEffect(() => {
    saveSubTab('pintar_piket_subtab_v1', subTab);
  }, [subTab]);

  // Piket state
  const [tglPiket, setTglPiket] = useState<string>(getTodayDateStr());
  const [namaGuruPiket, setNamaGuruPiket] = useState<string>(teachers[0]?.nama || '');
  const [statusPiket, setStatusPiket] = useState<TeacherAbsenceLog['status']>('Sakit');
  const [ketPiket, setKetPiket] = useState<string>('');
  const [savingPiket, setSavingPiket] = useState(false);
  const [absentList, setAbsentList] = useState<TeacherAbsenceLog[]>([]);

  // Broadcast state
  const [bcGender, setBcGender] = useState<Gender>('Putri');
  const [broadcastText, setBroadcastText] = useState<string>('');
  const [generatingBc, setGeneratingBc] = useState(false);

  // Inval state
  const [tglInval, setTglInval] = useState<string>(getTodayDateStr());
  const [genderInval, setGenderInval] = useState<string>('SEMUA');
  const [jenjangInval, setJenjangInval] = useState<string>('SEMUA');
  const [selectedJams, setSelectedJams] = useState<number[]>([1, 2]);
  const [invalList, setInvalList] = useState<Array<{ nama: string; jabatan: string; whatsapp: string }>>([]);
  const [searchingInval, setSearchingInval] = useState(false);
  const [searchedInval, setSearchedInval] = useState(false);

  const loadAbsentTeachers = () => {
    fetch(`/api/piket?tanggal=${encodeURIComponent(tglPiket)}`)
      .then((r) => r.json())
      .then((data: TeacherAbsenceLog[]) => setAbsentList(data))
      .catch(() => {});
  };

  useEffect(() => {
    loadAbsentTeachers();
  }, [tglPiket]);

  useEffect(() => {
    if (!namaGuruPiket && teachers.length > 0) setNamaGuruPiket(teachers[0].nama);
  }, [teachers, namaGuruPiket]);

  const handleSavePiket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!namaGuruPiket) {
      notify('Pilih nama guru yang tidak hadir.', 'error');
      return;
    }
    setSavingPiket(true);
    try {
      const res = await fetch('/api/piket/simpan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tanggal: tglPiket,
          namaGuru: namaGuruPiket,
          status: statusPiket,
          keterangan: ketPiket,
        }),
      });
      const data = await res.json();
      emitDataMutated();
      notify(data.message || 'Data piket guru disimpan.', 'success');
      setKetPiket('');
      loadAbsentTeachers();
    } catch {
      notify('Gagal menyimpan data piket.', 'error');
    } finally {
      setSavingPiket(false);
    }
  };

  const handleGenerateBroadcast = async () => {
    setGeneratingBc(true);
    try {
      const res = await fetch(
        `/api/piket/broadcast?tanggal=${encodeURIComponent(tglPiket)}&gender=${encodeURIComponent(bcGender)}`
      );
      const data = await res.json();
      setBroadcastText(data.text || '');
      notify(`Teks broadcast WhatsApp (${bcGender}) berhasil dibuat.`, 'success');
    } catch {
      notify('Gagal membuat teks broadcast.', 'error');
    } finally {
      setGeneratingBc(false);
    }
  };

  const handleCopyBroadcast = () => {
    if (!broadcastText) return;
    navigator.clipboard.writeText(broadcastText);
    notify('Teks broadcast disalin! Siap ditempel ke WhatsApp Wali Murid.', 'success');
  };

  const toggleJam = (jam: number) => {
    setSelectedJams((prev) =>
      prev.includes(jam) ? prev.filter((j) => j !== jam) : [...prev, jam].sort((a, b) => a - b)
    );
  };

  const handleSearchInval = async () => {
    if (selectedJams.length === 0) {
      notify('Pilih minimal satu jam pelajaran untuk mencari guru inval.', 'error');
      return;
    }
    setSearchingInval(true);
    try {
      const res = await fetch(
        `/api/inval?tanggal=${encodeURIComponent(tglInval)}&jam=${encodeURIComponent(selectedJams.join(','))}&gender=${encodeURIComponent(genderInval)}&jenjang=${encodeURIComponent(jenjangInval)}`
      );
      const data = await res.json();
      setInvalList(data || []);
      setSearchedInval(true);
    } catch {
      notify('Gagal menganalisis jadwal guru inval.', 'error');
    } finally {
      setSearchingInval(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between border-b border-[#dde3ec] dark:border-[#24314f] pb-4">
        <div className="grid grid-cols-2 sm:inline-flex gap-1 rounded-xl bg-[#e9eef6] dark:bg-[#151d33] p-1 border border-[#dde3ec] dark:border-[#273454] w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setSubTab('piket')}
            className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg px-3 sm:px-4 py-2 min-h-[40px] text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
              subTab === 'piket'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-[#1e2947] hover:text-[#16233f] dark:hover:text-white'
            }`}
          >
            <UserX className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Piket &amp; Broadcast WA</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('inval')}
            className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg px-3 sm:px-4 py-2 min-h-[40px] text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
              subTab === 'inval'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-[#1e2947] hover:text-[#16233f] dark:hover:text-white'
            }`}
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Cari Guru Inval</span>
          </button>
        </div>
      </div>

      {subTab === 'piket' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Input Guru Tidak Hadir */}
          <div className="lg:col-span-5 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5 space-y-4">
            <div>
              <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">Catat Guru Tidak Hadir</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Hari {getNamaHariFromDate(tglPiket)} · {formatTanggalIndo(tglPiket)}
              </p>
            </div>
            <form onSubmit={handleSavePiket} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Tanggal Piket</label>
                <input
                  type="date"
                  value={tglPiket}
                  onChange={(e) => setTglPiket(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-mono-num text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Nama Guru / Pembina</label>
                <select
                  value={namaGuruPiket}
                  onChange={(e) => setNamaGuruPiket(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-medium text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                >
                  {teachers.map((t) => (
                    <option key={t.id} value={t.nama}>
                      {t.nama}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Status Ketidakhadiran</label>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(['Sakit', 'Izin', 'Dinas Luar', 'Tanpa Keterangan'] as const).map((st) => {
                    const active = statusPiket === st;
                    const activeStyle =
                      st === 'Sakit'
                        ? STATUS_STAMPS.S.activeBtn
                        : st === 'Izin'
                        ? STATUS_STAMPS.I.activeBtn
                        : st === 'Dinas Luar'
                        ? STATUS_STAMPS.T.activeBtn
                        : STATUS_STAMPS.A.activeBtn;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatusPiket(st)}
                        className={`rounded-lg border px-2 py-2 min-h-[38px] text-xs font-semibold transition-colors ${
                          active
                            ? activeStyle
                            : 'border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1a243e]'
                        }`}
                      >
                        {st === 'Tanpa Keterangan' ? 'Alfa' : st}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Keterangan Tambahan</label>
                <textarea
                  rows={2}
                  value={ketPiket}
                  onChange={(e) => setKetPiket(e.target.value)}
                  placeholder="Contoh: Tugas pengganti sudah dikirim ke kelas..."
                  className="w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] p-2.5 text-xs text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={savingPiket}
                className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 py-2.5 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:opacity-50 transition-colors"
              >
                <Send className="h-3.5 w-3.5" />
                {savingPiket ? 'Menyimpan...' : 'Simpan Laporan Piket'}
              </button>
            </form>

            {/* Daftar Guru Absen Hari Ini */}
            <div className="border-t border-[#e8edf5] dark:border-[#24314f] pt-4">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="text-xs font-bold text-[#16233f] dark:text-white">
                  Guru Tidak Hadir ({formatTanggalIndo(tglPiket)})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    downloadTableReportPdf({
                      filename: `Laporan_Piket_Guru_${tglPiket}`,
                      title: 'LAPORAN KETIDAKHADIRAN & PIKET GURU',
                      subtitle: `Hari ${getNamaHariFromDate(tglPiket)} · ${formatTanggalIndo(tglPiket)}`,
                      headers: ['No', 'Tanggal', 'Nama Guru / Pembina', 'Status Ketidakhadiran', 'Keterangan'],
                      rows:
                        absentList.length === 0
                          ? [['-', formatTanggalIndo(tglPiket), 'Tidak ada guru tercatat absen', '-', '-']]
                          : absentList.map((a, idx) => [
                              String(idx + 1),
                              formatTanggalIndo(a.tanggal),
                              a.namaGuru,
                              a.status,
                              a.keterangan || '-',
                            ]),
                    });
                    notify('File PDF Laporan Piket Guru berhasil diunduh.', 'success');
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#1a243e] px-2.5 py-1 text-[11px] font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223052] transition-colors"
                >
                  <FileDown className="h-3 w-3" />
                  Unduh PDF
                </button>
              </div>
              {absentList.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">Belum ada guru tercatat tidak hadir pada tanggal ini.</p>
              ) : (
                <div className="space-y-2">
                  {absentList.map((a) => {
                    const stCls =
                      a.status === 'Sakit'
                        ? STATUS_STAMPS.S.stamp
                        : a.status === 'Izin'
                        ? STATUS_STAMPS.I.stamp
                        : a.status === 'Dinas Luar'
                        ? STATUS_STAMPS.T.stamp
                        : STATUS_STAMPS.A.stamp;
                    return (
                      <div key={a.id} className="rounded-lg border border-[#e8edf5] dark:border-[#24314f] bg-[#f8fafc] dark:bg-[#11192c] p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#16233f] dark:text-slate-100">{a.namaGuru}</span>
                          <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${stCls}`}>{a.status}</span>
                        </div>
                        {a.keterangan && <div className="mt-1 text-slate-600 dark:text-slate-400">{a.keterangan}</div>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Broadcast Generator */}
          <div className="lg:col-span-7 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">Susun Pesan Broadcast Harian</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Menghimpun santri Sakit, Izin, dan Alfa dari absen asrama pagi per kelas.
                </p>
              </div>
              <div className="inline-flex rounded-lg bg-[#f4f6f9] dark:bg-[#0e1424] border border-[#dde3ec] dark:border-[#24314f] p-1 shrink-0">
                {(['Putri', 'Putra'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setBcGender(g)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      bcGender === g
                        ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Wilayah {g}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleGenerateBroadcast}
                disabled={generatingBc}
                className="inline-flex items-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 py-2 min-h-[40px] text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:opacity-50 transition-colors"
              >
                <Megaphone className="h-3.5 w-3.5" />
                {generatingBc ? 'Menyusun pesan...' : `Buat pesan broadcast (${bcGender})`}
              </button>
              {broadcastText && (
                <button
                  type="button"
                  onClick={handleCopyBroadcast}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#1a243e] px-4 py-2 min-h-[40px] text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223052] transition-colors"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Salin pesan
                </button>
              )}
            </div>

            <textarea
              rows={13}
              readOnly
              value={broadcastText}
              placeholder="Klik 'Buat pesan broadcast' untuk menyusun laporan kehadiran harian..."
              className="w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-[#f8fafc] dark:bg-[#0e1424] p-3.5 text-xs font-mono-num text-[#16233f] dark:text-slate-200 focus:outline-none"
            />
          </div>
        </div>
      ) : (
        /* Analisis Guru Inval */
        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5 space-y-5">
          <div>
            <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">Cari Guru Pengganti (Inval)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Menampilkan daftar guru yang tidak memiliki jadwal mengajar dan tidak sedang berhalangan pada jam pilihan.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Tanggal ({getNamaHariFromDate(tglInval)})
              </label>
              <input
                type="date"
                value={tglInval}
                onChange={(e) => setTglInval(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-mono-num text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Wilayah</label>
              <select
                value={genderInval}
                onChange={(e) => setGenderInval(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-medium text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              >
                <option value="SEMUA">Semua Wilayah</option>
                <option value="PUTRA">Wilayah Putra</option>
                <option value="PUTRI">Wilayah Putri</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Jenjang</label>
              <select
                value={jenjangInval}
                onChange={(e) => setJenjangInval(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-medium text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              >
                <option value="SEMUA">Semua Jenjang</option>
                <option value="10">Kelas 10</option>
                <option value="11">Kelas 11</option>
                <option value="12">Kelas 12</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Jam Pelajaran Ke-</label>
            <div className="flex flex-wrap items-center gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((jam) => {
                const active = selectedJams.includes(jam);
                return (
                  <button
                    key={jam}
                    type="button"
                    onClick={() => toggleJam(jam)}
                    className={`h-10 w-11 rounded-lg border font-mono-num text-xs font-bold transition-colors ${
                      active
                        ? 'border-[#243b73] bg-[#243b73] text-white dark:border-[#9bb4f5] dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                        : 'border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1a243e]'
                    }`}
                  >
                    {jam}
                  </button>
                );
              })}
              <div className="ml-auto flex flex-wrap items-center gap-2 pt-2 sm:pt-0">
                <button
                  type="button"
                  onClick={handleSearchInval}
                  disabled={searchingInval}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-5 min-h-[40px] text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:opacity-50 transition-colors"
                >
                  <Search className="h-3.5 w-3.5" />
                  {searchingInval ? 'Mencari...' : 'Cari guru kosong'}
                </button>
                {searchedInval && (
                  <button
                    type="button"
                    onClick={() => {
                      downloadTableReportPdf({
                        filename: `Laporan_Guru_Inval_${tglInval}`,
                        title: 'DAFTAR GURU INVAL TERSEDIA (JADWAL KOSONG)',
                        subtitle: `${getNamaHariFromDate(tglInval)}, ${formatTanggalIndo(tglInval)} · Jam Ke: ${selectedJams.join(', ')} · Wilayah: ${genderInval}`,
                        headers: ['No', 'Nama Guru Tersedia', 'Jabatan / Peran', 'Kontak WhatsApp'],
                        rows:
                          invalList.length === 0
                            ? [['-', 'Tidak ada guru kosong pada jam tersebut', '-', '-']]
                            : invalList.map((g, idx) => [
                                String(idx + 1),
                                g.nama,
                                g.jabatan,
                                g.whatsapp || '-',
                              ]),
                      });
                      notify('File PDF Daftar Guru Inval berhasil diunduh.', 'success');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#1a243e] px-3.5 min-h-[40px] text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223052] transition-colors"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    Unduh PDF
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#dde3ec] dark:border-[#273454]">
            <table className="ledger-table w-full text-left text-xs">
              <thead className="border-b border-[#e8edf5] dark:border-[#24314f] bg-[#f8fafc] dark:bg-[#11192c] text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3 font-semibold w-12">No</th>
                  <th className="px-4 py-3 font-semibold">Nama Guru Tersedia</th>
                  <th className="px-4 py-3 font-semibold">Jabatan</th>
                  <th className="px-4 py-3 text-right font-semibold">Kontak</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e8edf5] dark:divide-[#24314f]">
                {!searchedInval ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      Pilih tanggal dan jam pelajaran lalu klik <b>Cari guru kosong</b>.
                    </td>
                  </tr>
                ) : invalList.length === 0 ? (
                  <tr>
                    <td colSpan={4} className={`px-4 py-8 text-center font-medium ${STATUS_STAMPS.A.text}`}>
                      Tidak ada guru yang kosong sesuai filter pada jam tersebut.
                    </td>
                  </tr>
                ) : (
                  invalList.map((g, i) => (
                    <tr key={g.nama} className="hover:bg-[#f8fafc] dark:hover:bg-[#1a243e]">
                      <td className="px-4 py-3 font-mono-num text-slate-500 dark:text-slate-400">{i + 1}</td>
                      <td className="px-4 py-3 font-semibold text-[#16233f] dark:text-slate-100">{g.nama}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{g.jabatan}</td>
                      <td className={`px-4 py-3 text-right font-mono-num font-medium ${STATUS_STAMPS.H.text}`}>
                        {g.whatsapp ? `WA ${g.whatsapp}` : '-'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
