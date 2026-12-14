import React, { useEffect, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  FileText,
  Home,
  MessageSquare,
  Paperclip,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type {
  AttendanceStatus,
  CloudAttachmentItem,
  PembinaanRecord,
  PortfolioSummary,
  WhatsAppLogEntry,
} from '../types';
import { STATUS_STAMPS } from '../utils/statusStamps';

interface SampleStudent {
  nis: string;
  nama: string;
  kelas: string;
  kamar: string;
  gender: 'Putra' | 'Putri';
  tanggalLahir: string;
}

interface ParentPortalResponse {
  ok: boolean;
  error?: string;
  portfolio: PortfolioSummary;
  halaqahLogs: Array<{
    tanggal: string;
    guru: string;
    kelompok: string;
    status: AttendanceStatus;
    tilawah: string;
    murajaah: string;
    setoran: string;
  }>;
  attachments: CloudAttachmentItem[];
  whatsappAlerts: WhatsAppLogEntry[];
}

export const ParentPortalModule: React.FC = () => {
  const [nisOrName, setNisOrName] = useState('');
  const [tanggalLahir, setTanggalLahir] = useState('2009-05-12');
  const [samples, setSamples] = useState<SampleStudent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ParentPortalResponse | null>(null);
  const [activeTab, setActiveTab] = useState<'ringkasan' | 'presensi' | 'quran' | 'pembinaan' | 'lampiran'>('ringkasan');

  const handleLookup = async (customNis?: string, customDob?: string) => {
    const queryVal = (customNis ?? nisOrName).trim();
    const dobVal = (customDob ?? tanggalLahir).trim();
    if (!queryVal) {
      setError('Masukkan Nomor Induk Santri (NIS) atau Nama Lengkap Santri.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/parent-portal/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nisOrName: queryVal,
          tanggalLahir: dobVal,
        }),
      });
      const data: ParentPortalResponse = await r.json();
      if (!r.ok || !data.ok) {
        throw new Error(data.error || 'Data santri tidak ditemukan.');
      }
      setResult(data);
    } catch (err) {
      setError((err as Error).message || 'Data santri tidak ditemukan.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetch('/api/parent-portal/samples')
      .then((r) => r.json())
      .then((res: { samples: SampleStudent[] }) => {
        const list = res.samples || [];
        setSamples(list);
        if (list.length > 0) {
          const firstNis = list[0].nis || list[0].nama;
          const firstDob = list[0].tanggalLahir || '2009-05-12';
          setNisOrName(firstNis);
          setTanggalLahir(firstDob);
          handleLookup(firstNis, firstDob);
        }
      })
      .catch(() => {});
  }, []);

  const portfolio = result?.portfolio;
  const student = portfolio?.santri;

  const computeOverallPct = () => {
    if (!portfolio) return 100;
    const divs = [
      portfolio.rekapPresensi.akademik,
      portfolio.rekapPresensi.asrama,
      portfolio.rekapPresensi.alquran,
      portfolio.rekapPresensi.ujian,
    ];
    let hadir = 0;
    let total = 0;
    for (const d of divs) {
      hadir += (d.H || 0) + (d.T || 0);
      total += (d.H || 0) + (d.T || 0) + (d.S || 0) + (d.I || 0) + (d.A || 0);
    }
    return total > 0 ? Math.round((hadir / total) * 100) : 100;
  };

  const overallPct = computeOverallPct();
  const halaqahLogs = result?.halaqahLogs || [];
  const attachments = result?.attachments || [];
  const whatsappAlerts = result?.whatsappAlerts || [];

  return (
    <div className="space-y-6">
      {/* Header & Form Verifikasi Wali Santri */}
      <div className="bg-white dark:bg-[#151d33] border border-[#dde3ec] dark:border-[#273454] rounded-xl overflow-hidden">
        <div className="bg-[#16233f] dark:bg-[#0a0f1d] text-white px-5 sm:px-6 py-5 relative">
          <div className="absolute inset-y-0 left-0 w-1 bg-[#f0c24b]" aria-hidden="true" />
          <div className="pl-2 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f0c24b]">
                <ShieldCheck className="w-3.5 h-3.5" />
                Portal Wali Santri
              </div>
              <h2 className="mt-1 font-display text-xl font-bold text-white leading-snug">
                Pantau Kehadiran &amp; Perkembangan Ananda
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl leading-relaxed">
                Masukkan Nomor Induk Santri (NIS) atau nama lengkap beserta tanggal lahir untuk melihat catatan kehadiran kelas, asrama, halaqah Al-Qur&apos;an, dan pembinaan.
              </p>
            </div>
            <div className="bg-white/10 border border-white/15 rounded-lg px-4 py-3 text-xs text-slate-200 max-w-xs shrink-0">
              <div className="font-semibold text-[#f0c24b] mb-0.5">Langsung Terhubung</div>
              Data diperbarui otomatis dari catatan guru, wali kelas, dan wali asrama.
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6">
          {/* Form Lookup */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleLookup();
            }}
            className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
          >
            <div className="md:col-span-5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                NIS atau Nama Lengkap Santri
              </label>
              <input
                type="text"
                value={nisOrName}
                onChange={(e) => setNisOrName(e.target.value)}
                placeholder="Contoh: 1001 atau nama santri..."
                className="h-11 w-full px-3.5 text-sm bg-[#f8fafc] dark:bg-[#0e1424] border border-[#d4dce8] dark:border-[#2b395c] rounded-lg focus:outline-none focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:bg-white dark:focus:bg-[#151d33] font-medium text-[#16233f] dark:text-slate-100"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Tanggal Lahir Santri
              </label>
              <input
                type="date"
                value={tanggalLahir}
                onChange={(e) => setTanggalLahir(e.target.value)}
                className="h-11 w-full px-3.5 text-sm bg-[#f8fafc] dark:bg-[#0e1424] border border-[#d4dce8] dark:border-[#2b395c] rounded-lg focus:outline-none focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:bg-white dark:focus:bg-[#151d33] font-mono-num text-[#16233f] dark:text-slate-100"
              />
            </div>
            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] px-4 py-2.5 bg-[#243b73] dark:bg-[#9bb4f5] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:opacity-50 text-white dark:text-[#0a0f1d] font-semibold text-sm rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="w-4 h-4" />
                {loading ? 'Memuat...' : 'Lihat Laporan'}
              </button>
            </div>
          </form>

          {/* Quick Sample Selector */}
          {samples.length > 0 && (
            <div className="mt-4 pt-4 border-t border-[#e8edf5] dark:border-[#24314f] flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-[#b7791f] dark:text-[#e0ac4c]" />
                Pilih cepat santri:
              </span>
              {samples.map((s) => (
                <button
                  key={`${s.nis}-${s.nama}`}
                  type="button"
                  onClick={() => {
                    const q = s.nis || s.nama;
                    const dob = s.tanggalLahir || '2009-05-12';
                    setNisOrName(q);
                    setTanggalLahir(dob);
                    handleLookup(q, dob);
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    student?.nama === s.nama
                      ? 'bg-[#243b73] text-white border-[#243b73] dark:bg-[#9bb4f5] dark:text-[#0a0f1d] dark:border-[#9bb4f5]'
                      : 'bg-[#f8fafc] dark:bg-[#0e1424] hover:bg-slate-100 dark:hover:bg-[#1a243e] text-[#16233f] dark:text-slate-200 border-[#dde3ec] dark:border-[#273454]'
                  }`}
                >
                  <span className="font-mono-num">{s.nis}</span> — {s.nama} ({s.kelas})
                </button>
              ))}
            </div>
          )}

          {error && (
            <div className={`mt-4 p-3.5 rounded-lg text-sm font-medium ${STATUS_STAMPS.A.stamp}`}>
              {error}
            </div>
          )}
        </div>
      </div>

      {/* Hasil Portofolio Santri */}
      {student && portfolio && (
        <div className="space-y-6">
          {/* Kartu Identitas & Ringkasan Indikator Utama */}
          <div className="bg-white dark:bg-[#151d33] border border-[#dde3ec] dark:border-[#273454] rounded-xl p-5 sm:p-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#e8edf5] dark:border-[#24314f]">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-[#16233f] dark:bg-[#0a0f1d] text-[#f0c24b] border border-[#243b73]/40 flex items-center justify-center font-display font-bold text-lg shrink-0">
                  {student.nama.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg font-bold text-[#16233f] dark:text-white">{student.nama}</h3>
                    <span className="px-2 py-0.5 text-xs font-semibold rounded-md bg-[#f4f6f9] dark:bg-[#0e1424] text-[#16233f] dark:text-slate-200 border border-[#dde3ec] dark:border-[#273454] font-mono-num">
                      NIS {student.nis || student.id}
                    </span>
                    <span className="px-2 py-0.5 text-xs font-semibold rounded-md bg-[#243b73]/10 dark:bg-[#9bb4f5]/15 text-[#243b73] dark:text-[#9bb4f5]">
                      Wilayah {student.gender}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-1.5 mt-2.5 text-xs text-slate-600 dark:text-slate-400">
                    <div>
                      Kelas: <strong className="text-[#16233f] dark:text-slate-100">{student.kelas}</strong>
                    </div>
                    <div>
                      Wali Kelas: <strong className="text-[#16233f] dark:text-slate-100">{student.waliKelas || '-'}</strong>
                    </div>
                    <div>
                      Kamar: <strong className="text-[#16233f] dark:text-slate-100">{student.kamar || '-'}</strong>
                    </div>
                    <div>
                      Wali Asrama: <strong className="text-[#16233f] dark:text-slate-100">{student.musyrif || '-'}</strong>
                    </div>
                    <div>
                      Halaqah: <strong className="text-[#16233f] dark:text-slate-100">{student.kelompokQuran || '-'}</strong>
                    </div>
                    <div>
                      Pengampu: <strong className="text-[#16233f] dark:text-slate-100">{student.pengampuQuran || '-'}</strong>
                    </div>
                    <div>
                      Tgl Lahir:{' '}
                      <strong className="text-[#16233f] dark:text-slate-100 font-mono-num">{student.tanggalLahir || '-'}</strong>
                    </div>
                    <div>
                      Kontak Wali: <strong className="text-[#16233f] dark:text-slate-100 font-mono-num">{student.waOrtu || 'Terdaftar'}</strong>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className={`px-4 py-2.5 rounded-lg text-right ${STATUS_STAMPS.H.stamp}`}>
                  <div className="text-[11px] font-semibold">Kehadiran</div>
                  <div className="text-2xl font-bold font-mono-num">{overallPct}%</div>
                </div>
                <div
                  className={`px-4 py-2.5 rounded-lg text-right ${
                    portfolio.netPoin >= 0 ? STATUS_STAMPS.S.stamp : STATUS_STAMPS.A.stamp
                  }`}
                >
                  <div className="text-[11px] font-semibold">Poin Karakter</div>
                  <div className="text-2xl font-bold font-mono-num">
                    {portfolio.netPoin > 0 ? `+${portfolio.netPoin}` : portfolio.netPoin}
                  </div>
                </div>
              </div>
            </div>

            {/* 4 Metrik Presensi + Ibadah */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 pt-5">
              {(
                [
                  { label: 'KBM Akademik', key: 'akademik', icon: BookOpen },
                  { label: 'Kamar Asrama', key: 'asrama', icon: Home },
                  { label: "Halaqah Al-Qur'an", key: 'alquran', icon: Award },
                  { label: 'Presensi Ujian', key: 'ujian', icon: Calendar },
                ] as const
              ).map((item) => {
                const stat = portfolio.rekapPresensi[item.key];
                const Icon = item.icon;
                return (
                  <div key={item.key} className="p-3.5 rounded-lg bg-[#f8fafc] dark:bg-[#11192c] border border-[#dde3ec] dark:border-[#273454]">
                    <div className="flex items-center justify-between text-xs font-bold text-[#16233f] dark:text-slate-100 mb-2.5">
                      <span>{item.label}</span>
                      <Icon className="w-4 h-4 text-slate-400" />
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 text-center">
                      <div className="bg-white dark:bg-[#151d33] border border-[#e8edf5] dark:border-[#24314f] rounded py-1.5">
                        <div className={`text-[10px] font-bold font-mono-num ${STATUS_STAMPS.H.text}`}>H</div>
                        <div className="text-xs font-bold font-mono-num text-[#16233f] dark:text-white">
                          {(stat.H || 0) + (stat.T || 0)}
                        </div>
                      </div>
                      <div className="bg-white dark:bg-[#151d33] border border-[#e8edf5] dark:border-[#24314f] rounded py-1.5">
                        <div className={`text-[10px] font-bold font-mono-num ${STATUS_STAMPS.S.text}`}>S</div>
                        <div className="text-xs font-bold font-mono-num text-[#16233f] dark:text-white">{stat.S || 0}</div>
                      </div>
                      <div className="bg-white dark:bg-[#151d33] border border-[#e8edf5] dark:border-[#24314f] rounded py-1.5">
                        <div className={`text-[10px] font-bold font-mono-num ${STATUS_STAMPS.I.text}`}>I</div>
                        <div className="text-xs font-bold font-mono-num text-[#16233f] dark:text-white">{stat.I || 0}</div>
                      </div>
                      <div className="bg-white dark:bg-[#151d33] border border-[#e8edf5] dark:border-[#24314f] rounded py-1.5">
                        <div className={`text-[10px] font-bold font-mono-num ${STATUS_STAMPS.A.text}`}>A</div>
                        <div className="text-xs font-bold font-mono-num text-[#16233f] dark:text-white">{stat.A || 0}</div>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="p-3.5 rounded-lg bg-[#f8fafc] dark:bg-[#11192c] border border-[#dde3ec] dark:border-[#273454]">
                <div className="flex items-center justify-between text-xs font-bold text-[#16233f] dark:text-slate-100 mb-2.5">
                  <span>Pemantauan Ibadah</span>
                  <UserCheck className={`w-4 h-4 ${STATUS_STAMPS.H.text}`} />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Sholat Wajib</span>
                    <span className={`font-bold font-mono-num ${STATUS_STAMPS.H.text}`}>{portfolio.persenSholatWajib}%</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Amalan Sunnah</span>
                    <span className={`font-bold font-mono-num ${STATUS_STAMPS.H.text}`}>{portfolio.persenSholatSunnah}%</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Sub-Tab Navigasi Portofolio */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5 rounded-xl bg-[#e9eef6] dark:bg-[#151d33] p-1 border border-[#dde3ec] dark:border-[#273454]">
            {[
              { id: 'ringkasan', label: 'Ringkasan & WA', icon: MessageSquare },
              { id: 'presensi', label: `Ketidakhadiran (${portfolio.recentAbsenIssues.length})`, icon: CheckCircle2 },
              { id: 'quran', label: `Al-Qur'an (${halaqahLogs.length})`, icon: BookOpen },
              { id: 'pembinaan', label: `Pembinaan (${portfolio.riwayatPembinaan.length})`, icon: FileText },
              { id: 'lampiran', label: `Lampiran (${attachments.length})`, icon: Paperclip },
            ].map((t, idx) => {
              const Icon = t.icon;
              const isActive = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id as typeof activeTab)}
                  className={`${
                    idx === 4 ? 'col-span-2 sm:col-span-1' : ''
                  } px-3 py-2 min-h-[40px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap min-w-0 ${
                    isActive
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-[#1e2947] hover:text-[#16233f] dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate font-mono-num">{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Konten Tab */}
          {activeTab === 'ringkasan' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Pembinaan Terakhir */}
              <div className="bg-white dark:bg-[#151d33] border border-[#dde3ec] dark:border-[#273454] rounded-xl p-5">
                <h4 className="font-display text-sm font-bold text-[#16233f] dark:text-white mb-3 flex items-center justify-between">
                  <span>Catatan Pembinaan Terbaru</span>
                  <span className="text-xs font-mono-num font-normal text-slate-500 dark:text-slate-400">
                    {portfolio.riwayatPembinaan.length} catatan
                  </span>
                </h4>
                {portfolio.riwayatPembinaan.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                    Belum ada catatan pembinaan khusus untuk ananda. Alhamdulillah kondisi baik.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {portfolio.riwayatPembinaan.slice(0, 5).map((rec: PembinaanRecord) => (
                      <div key={rec.id} className="p-3.5 rounded-lg bg-[#f8fafc] dark:bg-[#11192c] border border-[#e8edf5] dark:border-[#24314f] space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#16233f] dark:text-white">
                            {rec.kategori} · <span className="font-mono-num font-normal text-slate-500 dark:text-slate-400">{rec.tanggal}</span>
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-bold rounded font-mono-num ${
                              rec.poin >= 0 ? STATUS_STAMPS.H.stamp : STATUS_STAMPS.A.stamp
                            }`}
                          >
                            {rec.poin > 0 ? `+${rec.poin}` : rec.poin} poin
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{rec.catatan}</p>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1.5 border-t border-[#e8edf5] dark:border-[#24314f]">
                          <span>
                            {rec.pembinaNama} ({rec.pembinaPeran})
                          </span>
                          <span className="font-semibold text-[#16233f] dark:text-slate-200">{rec.statusTindakLanjut}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Log Notifikasi WhatsApp */}
              <div className="bg-white dark:bg-[#151d33] border border-[#dde3ec] dark:border-[#273454] rounded-xl p-5">
                <h4 className="font-display text-sm font-bold text-[#16233f] dark:text-white mb-3 flex items-center justify-between">
                  <span>Riwayat Pesan WhatsApp ke Orang Tua</span>
                  <span className={`text-xs font-semibold ${STATUS_STAMPS.H.text}`}>Otomatis</span>
                </h4>
                {whatsappAlerts.length === 0 ? (
                  <div className="p-6 rounded-lg bg-[#f8fafc] dark:bg-[#11192c] border border-[#e8edf5] dark:border-[#24314f] text-center space-y-1">
                    <div className="text-xs font-semibold text-[#16233f] dark:text-slate-200">
                      Tidak ada peringatan ketidakhadiran
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      Pemberitahuan WhatsApp dikirimkan secara otomatis apabila ananda tercatat Alfa atau memerlukan perhatian khusus.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {whatsappAlerts.map((w) => (
                      <div key={w.id} className="p-3.5 rounded-lg bg-[#f8fafc] dark:bg-[#11192c] border border-[#e8edf5] dark:border-[#24314f] space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-[#16233f] dark:text-white">{w.triggerType}</span>
                          <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">{w.timestamp}</span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">{w.pesan}</p>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                          Tujuan: {w.nomorTujuan} · {w.status}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'presensi' && (
            <div className="bg-white dark:bg-[#151d33] border border-[#dde3ec] dark:border-[#273454] rounded-xl overflow-hidden">
              <div className="p-4 border-b border-[#e8edf5] dark:border-[#24314f] flex items-center justify-between">
                <h4 className="font-display text-sm font-bold text-[#16233f] dark:text-white">
                  Riwayat Ketidakhadiran (Sakit, Izin, Alfa)
                </h4>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                  {portfolio.recentAbsenIssues.length} catatan
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="ledger-table w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#f8fafc] dark:bg-[#11192c] border-b border-[#e8edf5] dark:border-[#24314f] text-slate-600 dark:text-slate-300">
                      <th className="py-3 px-4 font-semibold">Tanggal</th>
                      <th className="py-3 px-4 font-semibold">Bagian</th>
                      <th className="py-3 px-4 font-semibold">Kegiatan / Mapel</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf5] dark:divide-[#24314f]">
                    {portfolio.recentAbsenIssues.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-500 dark:text-slate-400">
                          Alhamdulillah, tidak ada catatan Sakit, Izin, atau Alfa.
                        </td>
                      </tr>
                    ) : (
                      portfolio.recentAbsenIssues.map((log, idx) => {
                        const st = STATUS_STAMPS[log.status as AttendanceStatus] || STATUS_STAMPS.A;
                        return (
                          <tr key={idx} className="hover:bg-[#f8fafc] dark:hover:bg-[#1a243e]">
                            <td className="py-2.5 px-4 font-mono-num font-semibold text-[#16233f] dark:text-slate-100">{log.tanggal}</td>
                            <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">{log.divisi}</td>
                            <td className="py-2.5 px-4 text-[#16233f] dark:text-slate-200 font-medium">{log.konteks}</td>
                            <td className="py-2.5 px-4">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded font-bold font-mono-num ${st.stamp}`}>
                                {st.code} · {st.label}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{log.keterangan || '-'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'quran' && (
            <div className="bg-white dark:bg-[#151d33] border border-[#dde3ec] dark:border-[#273454] rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#e8edf5] dark:border-[#24314f]">
                <div>
                  <h4 className="font-display text-sm font-bold text-[#16233f] dark:text-white">
                    Perkembangan Halaqah Al-Qur&apos;an
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Kelompok: <strong className="text-[#16233f] dark:text-slate-200">{student.kelompokQuran || '-'}</strong> · Pengampu:{' '}
                    <strong className="text-[#16233f] dark:text-slate-200">{student.pengampuQuran || '-'}</strong>
                  </p>
                </div>
              </div>
              {halaqahLogs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  Belum ada catatan setoran halaqah pada periode ini.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="ledger-table w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f8fafc] dark:bg-[#11192c] border-b border-[#e8edf5] dark:border-[#24314f] text-slate-600 dark:text-slate-300">
                        <th className="py-2.5 px-4 font-semibold">Tanggal</th>
                        <th className="py-2.5 px-4 font-semibold">Kelompok</th>
                        <th className="py-2.5 px-4 font-semibold">Pengampu</th>
                        <th className="py-2.5 px-4 font-semibold">Kehadiran</th>
                        <th className="py-2.5 px-4 font-semibold">Setoran</th>
                        <th className="py-2.5 px-4 font-semibold">Tilawah</th>
                        <th className="py-2.5 px-4 font-semibold">Murajaah</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e8edf5] dark:divide-[#24314f]">
                      {halaqahLogs.map((q, idx) => {
                        const st = STATUS_STAMPS[q.status] || STATUS_STAMPS.H;
                        return (
                          <tr key={idx} className="hover:bg-[#f8fafc] dark:hover:bg-[#1a243e]">
                            <td className="py-2.5 px-4 font-mono-num font-semibold text-[#16233f] dark:text-slate-100">{q.tanggal}</td>
                            <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{q.kelompok}</td>
                            <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{q.guru}</td>
                            <td className="py-2.5 px-4">
                              <span className={`inline-flex px-2 py-0.5 rounded font-bold font-mono-num ${st.stamp}`}>{st.code}</span>
                            </td>
                            <td className={`py-2.5 px-4 font-medium ${STATUS_STAMPS.H.text}`}>{q.setoran}</td>
                            <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{q.tilawah}</td>
                            <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{q.murajaah}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'pembinaan' && (
            <div className="bg-white dark:bg-[#151d33] border border-[#dde3ec] dark:border-[#273454] rounded-xl p-5">
              <h4 className="font-display text-sm font-bold text-[#16233f] dark:text-white mb-3">
                Daftar Lengkap Pembinaan &amp; Prestasi
              </h4>
              {portfolio.riwayatPembinaan.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">Belum ada catatan pembinaan.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="ledger-table w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f8fafc] dark:bg-[#11192c] border-b border-[#e8edf5] dark:border-[#24314f] text-slate-600 dark:text-slate-300">
                        <th className="py-2.5 px-3 font-semibold">Tanggal</th>
                        <th className="py-2.5 px-3 font-semibold">Kategori</th>
                        <th className="py-2.5 px-3 font-semibold">Catatan</th>
                        <th className="py-2.5 px-3 font-semibold">Tindak Lanjut</th>
                        <th className="py-2.5 px-3 font-semibold">Poin</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-3 font-semibold">Pembina</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e8edf5] dark:divide-[#24314f]">
                      {portfolio.riwayatPembinaan.map((rec) => (
                        <tr key={rec.id} className="hover:bg-[#f8fafc] dark:hover:bg-[#1a243e]">
                          <td className="py-2.5 px-3 font-mono-num text-[#16233f] dark:text-slate-100">{rec.tanggal}</td>
                          <td className="py-2.5 px-3 font-semibold text-[#16233f] dark:text-slate-100">{rec.kategori}</td>
                          <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">{rec.catatan}</td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{rec.tindakLanjut}</td>
                          <td className="py-2.5 px-3 font-mono-num font-bold text-[#16233f] dark:text-slate-100">
                            {rec.poin > 0 ? `+${rec.poin}` : rec.poin}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-[#16233f] dark:text-slate-200">{rec.statusTindakLanjut}</td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{rec.pembinaNama}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'lampiran' && (
            <div className="bg-white dark:bg-[#151d33] border border-[#dde3ec] dark:border-[#273454] rounded-xl p-5">
              <h4 className="font-display text-sm font-bold text-[#16233f] dark:text-white mb-3">
                Arsip Lampiran (Surat Sakit, Sertifikat, Surat Izin)
              </h4>
              {attachments.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  Belum ada file lampiran yang diunggah untuk ananda.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {attachments.map((att) => (
                    <div key={att.id} className="p-3.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192c] space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className={`px-2 py-0.5 rounded font-semibold ${STATUS_STAMPS.H.stamp}`}>
                          {att.kategoriLampiran}
                        </span>
                        <span className="font-mono-num text-slate-500 dark:text-slate-400">{att.timestamp}</span>
                      </div>
                      <div className="text-xs font-bold text-[#16233f] dark:text-white truncate">{att.fileName}</div>
                      {att.url.startsWith('data:image') && (
                        <img
                          src={att.url}
                          alt={att.fileName}
                          className="w-full h-36 object-cover rounded border border-[#dde3ec] dark:border-[#273454] bg-white"
                        />
                      )}
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Diunggah oleh {att.uploadedBy}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
