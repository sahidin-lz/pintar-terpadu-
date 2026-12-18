import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  BookCheck,
  BookMarked,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileDown,
  Home,
  Monitor,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AnalyticsTerpadu,
  PembinaanJalur,
  PresensiType,
  SystemCounts,
  TeacherPublic,
  WilayahFilter,
} from '../types';
import {
  downloadAnalyticsDashboardPdf,
  formatTanggalIndo,
  getTodayDateStr,
} from '../utils/exportHelpers';
import {
  ensureServerHydratedFromMirror,
  loadSubTab,
  saveSubTab,
} from '../utils/sessionPersistence';
import { STATUS_STAMPS } from '../utils/statusStamps';

export type DashboardTargetModule =
  | 'dashboard'
  | 'presensi'
  | 'walikelas'
  | 'labkom'
  | 'jadwal'
  | 'akunguru'
  | 'ujian'
  | 'piket'
  | 'monitoring'
  | 'parentportal'
  | 'import'
  | 'quota';

interface DasborTerpaduModuleProps {
  currentUser: TeacherPublic | null;
  counts: SystemCounts | null;
  onNavigate: (
    mod: DashboardTargetModule,
    opts?: { presensiJenis?: PresensiType; pembinaanJalur?: PembinaanJalur; wilayah?: WilayahFilter }
  ) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const DasborTerpaduModule: React.FC<DasborTerpaduModuleProps> = ({
  currentUser,
  counts,
  onNavigate,
  notify,
}) => {
  const [wilayah, setWilayah] = useState<WilayahFilter>(() =>
    loadSubTab('pintar_dasbor_wilayah_v1', ['Semua', 'Putra', 'Putri'] as const, 'Semua')
  );
  const [tanggal, setTanggal] = useState<string>(getTodayDateStr());
  const [analisis, setAnalisis] = useState<AnalyticsTerpadu | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    saveSubTab('pintar_dasbor_wilayah_v1', wilayah);
  }, [wilayah]);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      let res = await fetch(`/api/analisis?tanggal=${encodeURIComponent(tanggal)}`);
      if (!res.ok) throw new Error();
      let data = (await res.json()) as AnalyticsTerpadu;
      if (
        (data.pembinaanAnalisis?.Putra?.totalSantri || 0) +
          (data.pembinaanAnalisis?.Putri?.totalSantri || 0) ===
        0
      ) {
        const restored = await ensureServerHydratedFromMirror();
        if (restored) {
          res = await fetch(`/api/analisis?tanggal=${encodeURIComponent(tanggal)}`);
          if (res.ok) {
            data = (await res.json()) as AnalyticsTerpadu;
          }
        }
      }
      setAnalisis(data);
    } catch {
      notify('Gagal memuat ringkasan dasbor terpadu.', 'error');
    } finally {
      setLoading(false);
    }
  }, [tanggal, notify]);

  useEffect(() => {
    loadAnalytics();
    const onSync = () => {
      loadAnalytics();
    };
    window.addEventListener('pintar:data-restored', onSync);
    window.addEventListener('pintar:data-mutated', onSync);
    return () => {
      window.removeEventListener('pintar:data-restored', onSync);
      window.removeEventListener('pintar:data-mutated', onSync);
    };
  }, [loadAnalytics]);

  const presensiChartData = useMemo(() => {
    if (!analisis) return [];
    const pa = analisis.divisiByWilayah.Putra;
    const pi = analisis.divisiByWilayah.Putri;
    return [
      {
        komponen: 'Asrama',
        Putra: pa.Asrama.persenHadir,
        Putri: pi.Asrama.persenHadir,
        SesiPutra: pa.Asrama.total,
        SesiPutri: pi.Asrama.total,
      },
      {
        komponen: "Al-Qur'an",
        Putra: pa.AlQuran.persenHadir,
        Putri: pi.AlQuran.persenHadir,
        SesiPutra: pa.AlQuran.total,
        SesiPutri: pi.AlQuran.total,
      },
      {
        komponen: 'Akademik',
        Putra: pa.Belajar.persenHadir,
        Putri: pi.Belajar.persenHadir,
        SesiPutra: pa.Belajar.total,
        SesiPutri: pi.Belajar.total,
      },
    ];
  }, [analisis]);

  const pembinaanTrackChartData = useMemo(() => {
    if (!analisis) return [];
    const pa = analisis.pembinaanAnalisis.Putra.jalurCounts || {
      waliKelasMingguan: 0,
      guruWaliTentatif: 0,
      roomVisitAsrama: 0,
    };
    const pi = analisis.pembinaanAnalisis.Putri.jalurCounts || {
      waliKelasMingguan: 0,
      guruWaliTentatif: 0,
      roomVisitAsrama: 0,
    };
    return [
      {
        jalur: 'Wali Kelas (Mingguan)',
        Putra: pa.waliKelasMingguan,
        Putri: pi.waliKelasMingguan,
      },
      {
        jalur: 'Guru Wali (Tentatif)',
        Putra: pa.guruWaliTentatif,
        Putri: pi.guruWaliTentatif,
      },
      {
        jalur: 'Room Visit (Tentatif)',
        Putra: pa.roomVisitAsrama,
        Putri: pi.roomVisitAsrama,
      },
    ];
  }, [analisis]);

  const labkomChartData = useMemo(() => {
    return analisis?.labkomRingkasan?.byLab || [];
  }, [analisis]);

  const showPutra = wilayah === 'Semua' || wilayah === 'Putra';
  const showPutri = wilayah === 'Semua' || wilayah === 'Putri';

  const activePembinaan = analisis?.pembinaanAnalisis[wilayah];
  const activeJalurCounts = activePembinaan?.jalurCounts || {
    waliKelasMingguan: 0,
    guruWaliTentatif: 0,
    roomVisitAsrama: 0,
  };

  const putraRooms = analisis?.waliAsramaSummary?.Putra || [];
  const putriRooms = analisis?.waliAsramaSummary?.Putri || [];
  const putraRoomsFilled = putraRooms.filter((r) => r.filledToday).length;
  const putriRoomsFilled = putriRooms.filter((r) => r.filledToday).length;

  const avgPresenceToday = useMemo(() => {
    if (!analisis) return null;
    const items: number[] = [];
    if (showPutra) {
      if (analisis.divisiByWilayah.Putra.Asrama.total > 0) items.push(analisis.divisiByWilayah.Putra.Asrama.persenHadir);
      if (analisis.divisiByWilayah.Putra.AlQuran.total > 0) items.push(analisis.divisiByWilayah.Putra.AlQuran.persenHadir);
      if (analisis.divisiByWilayah.Putra.Belajar.total > 0) items.push(analisis.divisiByWilayah.Putra.Belajar.persenHadir);
    }
    if (showPutri) {
      if (analisis.divisiByWilayah.Putri.Asrama.total > 0) items.push(analisis.divisiByWilayah.Putri.Asrama.persenHadir);
      if (analisis.divisiByWilayah.Putri.AlQuran.total > 0) items.push(analisis.divisiByWilayah.Putri.AlQuran.persenHadir);
      if (analisis.divisiByWilayah.Putri.Belajar.total > 0) items.push(analisis.divisiByWilayah.Putri.Belajar.persenHadir);
    }
    if (items.length === 0) return null;
    return Math.round(items.reduce((a, b) => a + b, 0) / items.length);
  }, [analisis, showPutra, showPutri]);

  const totalRoomsActive =
    (showPutra ? putraRooms.length : 0) + (showPutri ? putriRooms.length : 0);
  const totalRoomsFilled =
    (showPutra ? putraRoomsFilled : 0) + (showPutri ? putriRoomsFilled : 0);
  const totalKbmFilled =
    (showPutra ? analisis?.monitoringRingkasan.Putra.diisiKbm ?? 0 : 0) +
    (showPutri ? analisis?.monitoringRingkasan.Putri.diisiKbm ?? 0 : 0);
  const totalKbmScheduled =
    (showPutra ? analisis?.monitoringRingkasan.Putra.totalJadwalKbm ?? 0 : 0) +
    (showPutri ? analisis?.monitoringRingkasan.Putri.totalJadwalKbm ?? 0 : 0);

  return (
    <div className="space-y-6 min-w-0">
      {/* Buku Absen Hero Summary & Filter Bar */}
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
        <div className="border-b border-[#e8edf5] dark:border-[#24314f] px-5 py-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold tracking-tight text-[#16233f] dark:text-white">
              Ringkasan Harian · {formatTanggalIndo(tanggal)}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pantauan absen harian, catatan pembinaan santri, kamar asrama, dan penggunaan ruang belajar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="grid grid-cols-3 rounded-lg bg-[#f4f6f9] dark:bg-[#0e1424] p-1 border border-[#dde3ec] dark:border-[#24314f]">
              {(['Semua', 'Putra', 'Putri'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWilayah(w)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    wilayah === w
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#16233f] dark:hover:text-white'
                  }`}
                >
                  {w === 'Semua' ? 'Semua' : w}
                </button>
              ))}
            </div>

            <input
              type="date"
              value={tanggal}
              onChange={(e) => setTanggal(e.target.value)}
              className="h-9 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-semibold font-mono-num text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
            />

            <button
              type="button"
              onClick={loadAnalytics}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#1a243e] px-3 py-2 text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223052] disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Segarkan
            </button>

            <button
              type="button"
              disabled={!analisis || loading}
              onClick={() => {
                if (!analisis) return;
                downloadAnalyticsDashboardPdf(analisis, null, wilayah);
                notify('Laporan PDF Dasbor berhasil diunduh.', 'success');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 py-2 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:opacity-50 transition-colors"
            >
              <FileDown className="h-3.5 w-3.5" />
              Unduh PDF
            </button>
          </div>
        </div>

        {/* Focal Daily Register Highlight + Wilayah Split */}
        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Primary Ink Highlight Card */}
          <div className="lg:col-span-4 rounded-xl bg-[#16233f] dark:bg-[#0a0f1d] border border-[#243b73]/40 p-5 text-white flex flex-col justify-between relative overflow-hidden">
            <div className="absolute inset-y-0 left-0 w-1 bg-[#f0c24b]" aria-hidden="true" />
            <div className="pl-2 space-y-2">
              <div className="text-xs font-semibold text-[#f0c24b]">Kehadiran hari ini</div>
              <div className="flex items-baseline gap-2">
                <span className="font-mono-num text-4xl font-bold tracking-tight">
                  {avgPresenceToday !== null ? `${avgPresenceToday}%` : '—'}
                </span>
                <span className="text-xs text-slate-300">rata-rata tercatat</span>
              </div>
              <div className="pt-2 grid grid-cols-2 gap-3 border-t border-white/10 text-xs">
                <div>
                  <div className="text-slate-400">Kamar terisi</div>
                  <div className="font-mono-num text-base font-bold text-white mt-0.5">
                    {totalRoomsFilled}/{totalRoomsActive}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">KBM terisi</div>
                  <div className="font-mono-num text-base font-bold text-white mt-0.5">
                    {totalKbmFilled}/{totalKbmScheduled}
                  </div>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('presensi')}
              className="mt-4 ml-2 inline-flex items-center justify-between rounded-lg bg-[#f0c24b] px-3.5 py-2.5 text-xs font-bold text-[#16233f] hover:bg-[#e5b53b] transition-colors"
            >
              <span>Isi presensi sekarang</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Wilayah Putra & Putri Cards */}
          <div className={`lg:col-span-8 grid grid-cols-1 gap-4 ${showPutra && showPutri ? 'md:grid-cols-2' : ''}`}>
            {showPutra && (
              <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192c] p-4 flex flex-col justify-between space-y-3">
                <div className="flex items-center justify-between border-b border-[#e8edf5] dark:border-[#24314f] pb-2.5">
                  <div>
                    <div className="font-display text-sm font-bold text-[#16233f] dark:text-white">
                      Wilayah Putra
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Kamar asrama, jadwal KBM &amp; pembinaan
                    </div>
                  </div>
                  <span className="font-mono-num text-xs font-bold text-[#2b6cb0] dark:text-[#6aa6ec]">
                    {counts?.byWilayah?.Putra.students ?? analisis?.pembinaanAnalisis.Putra.totalSantri ?? 0} santri
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Kamar terisi</div>
                    <div className="font-mono-num text-lg font-bold text-[#16233f] dark:text-white">
                      {putraRoomsFilled}/{putraRooms.length || counts?.byWilayah?.Putra.rooms || 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Jadwal KBM</div>
                    <div className="font-mono-num text-lg font-bold text-[#16233f] dark:text-white">
                      {analisis?.monitoringRingkasan.Putra.diisiKbm ?? 0}/
                      {analisis?.monitoringRingkasan.Putra.totalJadwalKbm ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Catatan pembinaan</div>
                    <div className="font-mono-num text-lg font-bold text-[#6b46c1] dark:text-[#a58af0]">
                      {analisis?.pembinaanAnalisis.Putra.totalCatatan ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Booking labkom</div>
                    <div className="font-mono-num text-lg font-bold text-[#243b73] dark:text-[#9bb4f5]">
                      {analisis?.labkomRingkasan?.putraTotal ?? 0}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {showPutri && (
              <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192c] p-4 flex flex-col justify-between space-y-3">
                <div className="flex items-center justify-between border-b border-[#e8edf5] dark:border-[#24314f] pb-2.5">
                  <div>
                    <div className="font-display text-sm font-bold text-[#16233f] dark:text-white">
                      Wilayah Putri
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Kamar asrama, jadwal KBM &amp; pembinaan
                    </div>
                  </div>
                  <span className="font-mono-num text-xs font-bold text-[#6b46c1] dark:text-[#a58af0]">
                    {counts?.byWilayah?.Putri.students ?? analisis?.pembinaanAnalisis.Putri.totalSantri ?? 0} santri
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Kamar terisi</div>
                    <div className="font-mono-num text-lg font-bold text-[#16233f] dark:text-white">
                      {putriRoomsFilled}/{putriRooms.length || counts?.byWilayah?.Putri.rooms || 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Jadwal KBM</div>
                    <div className="font-mono-num text-lg font-bold text-[#16233f] dark:text-white">
                      {analisis?.monitoringRingkasan.Putri.diisiKbm ?? 0}/
                      {analisis?.monitoringRingkasan.Putri.totalJadwalKbm ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Catatan pembinaan</div>
                    <div className="font-mono-num text-lg font-bold text-[#6b46c1] dark:text-[#a58af0]">
                      {analisis?.pembinaanAnalisis.Putri.totalCatatan ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Booking labkom</div>
                    <div className="font-mono-num text-lg font-bold text-[#243b73] dark:text-[#9bb4f5]">
                      {analisis?.labkomRingkasan?.putriTotal ?? 0}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 1 & 2: ABSEN HARIAN & PEMBINAAN SANTRI */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* Absen Harian */}
        <div className="xl:col-span-6 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
          <div className="border-b border-[#e8edf5] dark:border-[#24314f] px-5 py-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">
                Kehadiran per Jalur Presensi
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Asrama, Al-Qur&apos;an, dan Akademik antara Putra dan Putri.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('presensi')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1f8a5b] dark:bg-[#4cc38a] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:opacity-90 whitespace-nowrap shrink-0 transition-opacity"
            >
              <BookCheck className="h-3.5 w-3.5" />
              Buka presensi
            </button>
          </div>

          <div className="p-5 space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                {
                  jenis: 'Asrama' as const,
                  title: 'Asrama',
                  sub: 'Wali Asrama per kamar',
                  icon: Home,
                  pa: analisis?.divisiByWilayah.Putra.Asrama,
                  pi: analisis?.divisiByWilayah.Putri.Asrama,
                },
                {
                  jenis: 'Al-Quran' as const,
                  title: "Al-Qur'an",
                  sub: 'Halaqah & setoran',
                  icon: BookMarked,
                  pa: analisis?.divisiByWilayah.Putra.AlQuran,
                  pi: analisis?.divisiByWilayah.Putri.AlQuran,
                },
                {
                  jenis: 'Belajar' as const,
                  title: 'Akademik',
                  sub: 'KBM kelas per JP',
                  icon: BookOpen,
                  pa: analisis?.divisiByWilayah.Putra.Belajar,
                  pi: analisis?.divisiByWilayah.Putri.Belajar,
                },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.jenis}
                    type="button"
                    onClick={() =>
                      onNavigate('presensi', {
                        presensiJenis: card.jenis,
                        wilayah: wilayah === 'Semua' ? undefined : wilayah,
                      })
                    }
                    className="text-left rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192c] p-3.5 hover:border-[#243b73] dark:hover:border-[#9bb4f5] transition-colors"
                  >
                    <div className="flex items-center justify-between text-[#243b73] dark:text-[#9bb4f5]">
                      <span className="text-xs font-bold">{card.title}</span>
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <div className="mt-2 font-mono-num text-xs text-slate-700 dark:text-slate-300 space-y-0.5">
                      {showPutra && (
                        <div>
                          Putra: <b className="text-[#16233f] dark:text-white">{card.pa?.persenHadir ?? 100}%</b>{' '}
                          <span className="text-slate-400">({card.pa?.total ?? 0})</span>
                        </div>
                      )}
                      {showPutri && (
                        <div>
                          Putri: <b className="text-[#16233f] dark:text-white">{card.pi?.persenHadir ?? 100}%</b>{' '}
                          <span className="text-slate-400">({card.pi?.total ?? 0})</span>
                        </div>
                      )}
                    </div>
                    <div className="mt-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">{card.sub} →</div>
                  </button>
                );
              })}
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={presensiChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                  <XAxis dataKey="komponen" tick={{ fontSize: 12, fill: '#64748b' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} unit="%" />
                  <Tooltip
                    formatter={(value) => [`${value ?? 0}%`, 'Kehadiran']}
                    contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#cbd5e1' }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {showPutra && <Bar dataKey="Putra" name="Putra (%)" fill={STATUS_STAMPS.S.hexLight} radius={[4, 4, 0, 0]} />}
                  {showPutri && <Bar dataKey="Putri" name="Putri (%)" fill={STATUS_STAMPS.I.hexLight} radius={[4, 4, 0, 0]} />}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Pembinaan Santri */}
        <div className="xl:col-span-6 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
          <div className="border-b border-[#e8edf5] dark:border-[#24314f] px-5 py-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">
                Catatan Pembinaan Santri
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Wali Kelas rutin mingguan, Guru Wali dan kunjungan kamar sesuai kebutuhan.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('walikelas')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:opacity-90 whitespace-nowrap shrink-0 transition-opacity"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Buka pembinaan
            </button>
          </div>

          <div className="p-5 space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                {
                  jalur: 'Wali Kelas' as const,
                  title: 'Wali Kelas',
                  sub: 'Mingguan rutin',
                  val: activeJalurCounts.waliKelasMingguan,
                },
                {
                  jalur: 'Guru Wali' as const,
                  title: 'Guru Wali',
                  sub: 'Pendampingan personal',
                  val: activeJalurCounts.guruWaliTentatif,
                },
                {
                  jalur: 'Room Visit Asrama' as const,
                  title: 'Kunjungan Kamar',
                  sub: 'Wali Asrama',
                  val: activeJalurCounts.roomVisitAsrama,
                },
              ].map((item) => (
                <button
                  key={item.jalur}
                  type="button"
                  onClick={() =>
                    onNavigate('walikelas', {
                      pembinaanJalur: item.jalur,
                      wilayah: wilayah === 'Semua' ? undefined : wilayah,
                    })
                  }
                  className="text-left rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192c] p-3.5 hover:border-[#243b73] dark:hover:border-[#9bb4f5] transition-colors"
                >
                  <div className="text-xs font-bold text-[#16233f] dark:text-white">{item.title}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{item.sub}</div>
                  <div className="mt-2 font-mono-num text-2xl font-bold text-[#243b73] dark:text-[#9bb4f5]">
                    {item.val}
                  </div>
                  <div className="mt-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">Lihat catatan →</div>
                </button>
              ))}
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={pembinaanTrackChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                  <XAxis dataKey="jalur" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#cbd5e1' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {showPutra && <Bar dataKey="Putra" name="Putra" fill={STATUS_STAMPS.S.hexLight} radius={[4, 4, 0, 0]} />}
                  {showPutri && <Bar dataKey="Putri" name="Putri" fill={STATUS_STAMPS.I.hexLight} radius={[4, 4, 0, 0]} />}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 3: LABKOM & STATUS PENGISIAN KAMAR ASRAMA */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* Peminjaman Labkom */}
        <div className="xl:col-span-5 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
          <div className="border-b border-[#e8edf5] dark:border-[#24314f] px-5 py-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">Labkom &amp; Ruang SMA</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pemakaian ruang komputer &amp; ruang belajar.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('labkom')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#1a243e] px-3 py-1.5 text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223052] whitespace-nowrap shrink-0 transition-colors"
            >
              <Monitor className="h-3.5 w-3.5" />
              Kelola
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192c] p-3">
                <div className="text-slate-500 dark:text-slate-400 font-medium">Kampus Putra</div>
                <div className="mt-1 font-mono-num text-2xl font-bold text-[#16233f] dark:text-white">
                  {analisis?.labkomRingkasan?.putraTotal ?? 0}
                </div>
                <div className="text-[11px] text-[#2b6cb0] dark:text-[#6aa6ec] font-mono-num">
                  Hari ini: {analisis?.labkomRingkasan?.putraHariIni ?? 0} sesi
                </div>
              </div>
              <div className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192c] p-3">
                <div className="text-slate-500 dark:text-slate-400 font-medium">Kampus Putri</div>
                <div className="mt-1 font-mono-num text-2xl font-bold text-[#16233f] dark:text-white">
                  {analisis?.labkomRingkasan?.putriTotal ?? 0}
                </div>
                <div className="text-[11px] text-[#6b46c1] dark:text-[#a58af0] font-mono-num">
                  Hari ini: {analisis?.labkomRingkasan?.putriHariIni ?? 0} sesi
                </div>
              </div>
            </div>

            {labkomChartData.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#d4dce8] dark:border-[#2b395c] bg-[#f8fafc] dark:bg-[#0e1424] p-6 text-center space-y-2">
                <Monitor className="h-6 w-6 text-slate-400 mx-auto" />
                <div className="text-xs font-semibold text-[#16233f] dark:text-slate-200">
                  Belum ada peminjaman labkom
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Jadwal tetap, denah 40 PC, dan formulir peminjaman tersedia di menu Labkom &amp; Ruang.
                </p>
              </div>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height={224}>
                  <BarChart data={labkomChartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                    <XAxis dataKey="lab" tick={{ fontSize: 10, fill: '#64748b' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#cbd5e1' }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {showPutra && <Bar dataKey="putra" name="Kampus Putra" fill={STATUS_STAMPS.S.hexLight} radius={[4, 4, 0, 0]} />}
                    {showPutri && <Bar dataKey="putri" name="Kampus Putri" fill={STATUS_STAMPS.I.hexLight} radius={[4, 4, 0, 0]} />}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>

        {/* Status Pengisian Kamar Asrama */}
        <div className="xl:col-span-7 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
          <div className="border-b border-[#e8edf5] dark:border-[#24314f] px-5 py-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">
                Status Presensi Kamar Asrama
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pantau kamar yang sudah dan belum mengisi absen asrama hari ini.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('monitoring')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#1a243e] px-3 py-1.5 text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223052] whitespace-nowrap shrink-0 transition-colors"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Monitoring
            </button>
          </div>

          <div className={`grid grid-cols-1 divide-y divide-[#e8edf5] dark:divide-[#24314f] ${showPutra && showPutri ? 'md:grid-cols-2 md:divide-y-0 md:divide-x' : ''}`}>
            {showPutra && (
              <div className="p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#16233f] dark:text-white">Asrama Putra ({putraRooms.length})</span>
                  <span className="font-mono-num font-semibold text-slate-500 dark:text-slate-400">
                    {putraRoomsFilled}/{putraRooms.length} terisi
                  </span>
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-[#e8edf5] dark:divide-[#24314f] border border-[#e8edf5] dark:border-[#24314f] rounded-lg">
                  {putraRooms.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">Belum ada kamar Putra terdaftar.</div>
                  ) : (
                    putraRooms.map((rm) => (
                      <div key={`putra-${rm.kamar}`} className="flex items-center justify-between px-3 py-2 text-xs hover:bg-[#f8fafc] dark:hover:bg-[#1a243e]">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#16233f] dark:text-slate-100 truncate">{rm.kamar}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {rm.waliAsrama} · <span className="font-mono-num">{rm.studentCount} santri</span>
                          </div>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold shrink-0 ml-2 ${
                            rm.filledToday ? STATUS_STAMPS.H.stamp : STATUS_STAMPS.T.stamp
                          }`}
                        >
                          {rm.filledToday ? 'Sudah' : 'Belum'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {showPutri && (
              <div className="p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#16233f] dark:text-white">Asrama Putri ({putriRooms.length})</span>
                  <span className="font-mono-num font-semibold text-slate-500 dark:text-slate-400">
                    {putriRoomsFilled}/{putriRooms.length} terisi
                  </span>
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-[#e8edf5] dark:divide-[#24314f] border border-[#e8edf5] dark:border-[#24314f] rounded-lg">
                  {putriRooms.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">Belum ada kamar Putri terdaftar.</div>
                  ) : (
                    putriRooms.map((rm) => (
                      <div key={`putri-${rm.kamar}`} className="flex items-center justify-between px-3 py-2 text-xs hover:bg-[#f8fafc] dark:hover:bg-[#1a243e]">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#16233f] dark:text-slate-100 truncate">{rm.kamar}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {rm.waliAsrama} · <span className="font-mono-num">{rm.studentCount} santri</span>
                          </div>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold shrink-0 ml-2 ${
                            rm.filledToday ? STATUS_STAMPS.H.stamp : STATUS_STAMPS.T.stamp
                          }`}
                        >
                          {rm.filledToday ? 'Sudah' : 'Belum'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 4: AKSES CEPAT PER PERAN */}
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
        <div className="border-b border-[#e8edf5] dark:border-[#24314f] px-5 py-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">
              Akses Cepat Berdasarkan Tugas
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {currentUser
                ? `Masuk sebagai ${currentUser.nama} (${currentUser.peran} · ${currentUser.genderScope})`
                : 'Pilih halaman kerja sesuai peran harian Anda.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('akunguru')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-[#f8fafc] dark:bg-[#1a243e] px-3 py-1.5 text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#223052] whitespace-nowrap shrink-0 transition-colors"
          >
            <UserCheck className="h-3.5 w-3.5 text-[#243b73] dark:text-[#9bb4f5]" />
            Rekapan saya
          </button>
        </div>

        <div className="grid grid-cols-1 divide-y divide-[#e8edf5] dark:divide-[#24314f] md:grid-cols-2 lg:grid-cols-3 md:divide-y-0 md:gap-px md:bg-[#e8edf5] dark:md:bg-[#24314f]">
          {[
            {
              title: 'Wali Asrama',
              jadwal: 'Absen kamar · Kunjungan kamar',
              tugas: 'Mengisi absen kamar asrama serta mencatat kunjungan kamar dan pemantauan ibadah.',
              cta: 'Isi absen asrama',
              icon: Home,
              action: () => onNavigate('presensi', { presensiJenis: 'Asrama' }),
            },
            {
              title: 'Wali Kelas',
              jadwal: 'Pembinaan mingguan',
              tugas: 'Pembinaan rutin pekanan per kelas, pantauan ibadah santri, dan rekap kehadiran kelas.',
              cta: 'Buka pembinaan',
              icon: ShieldCheck,
              action: () => onNavigate('walikelas', { pembinaanJalur: 'Wali Kelas' }),
            },
            {
              title: 'Guru Wali',
              jadwal: 'Pendampingan personal',
              tugas: 'Pendampingan personal santri perwalian dan koordinasi bersama Wali Kelas & Asrama.',
              cta: 'Catat pendampingan',
              icon: Users,
              action: () => onNavigate('walikelas', { pembinaanJalur: 'Guru Wali' }),
            },
            {
              title: "Pengampu Al-Qur'an",
              jadwal: 'Halaqah harian',
              tugas: 'Mencatat kehadiran halaqah, tilawah, murajaah, serta setoran harian santri.',
              cta: "Isi absen Al-Qur'an",
              icon: BookMarked,
              action: () => onNavigate('presensi', { presensiJenis: 'Al-Quran' }),
            },
            {
              title: 'Guru Akademik',
              jadwal: 'KBM per jam pelajaran',
              tugas: 'Mengisi presensi kelas per mata pelajaran, mencatat materi, serta mengecek jadwal.',
              cta: 'Isi absen akademik',
              icon: CalendarClock,
              action: () => onNavigate('presensi', { presensiJenis: 'Belajar' }),
            },
            {
              title: 'Labkom, Ujian & Piket',
              jadwal: 'Operasional harian',
              tugas: 'Peminjaman ruang labkom, berita acara ujian, serta piket guru inval.',
              cta: 'Buka labkom & ruang',
              icon: Monitor,
              action: () => onNavigate('labkom'),
            },
          ].map((role) => {
            const Icon = role.icon;
            return (
              <div key={role.title} className="bg-white dark:bg-[#151d33] p-5 flex flex-col justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-display text-sm font-bold text-[#16233f] dark:text-white">{role.title}</div>
                    <Icon className="h-4 w-4 text-[#243b73] dark:text-[#9bb4f5] shrink-0 mt-0.5" />
                  </div>
                  <div className="text-xs font-medium text-[#243b73] dark:text-[#9bb4f5]">{role.jadwal}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{role.tugas}</p>
                </div>
                <button
                  type="button"
                  onClick={role.action}
                  className="inline-flex items-center justify-between w-full rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] px-3 py-2 text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:border-[#243b73] dark:hover:border-[#9bb4f5] transition-colors"
                >
                  <span>{role.cta}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Secondary operational links */}
        <div className="border-t border-[#e8edf5] dark:border-[#24314f] bg-[#f8fafc] dark:bg-[#11192c] px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400 font-medium">Layanan lainnya:</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('monitoring')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-2.5 py-1.5 font-semibold text-[#16233f] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1a243e] transition-colors"
            >
              <BarChart3 className="h-3.5 w-3.5 text-[#243b73] dark:text-[#9bb4f5]" />
              Monitoring &amp; Laporan
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ujian')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-2.5 py-1.5 font-semibold text-[#16233f] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1a243e] transition-colors"
            >
              <ClipboardCheck className="h-3.5 w-3.5 text-[#b7791f] dark:text-[#e0ac4c]" />
              Ujian &amp; Berita Acara
            </button>
            <button
              type="button"
              onClick={() => onNavigate('piket')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-2.5 py-1.5 font-semibold text-[#16233f] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1a243e] transition-colors"
            >
              <UserX className="h-3.5 w-3.5 text-[#c53030] dark:text-[#f27a7a]" />
              Piket &amp; Guru Inval
            </button>
            <button
              type="button"
              onClick={() => onNavigate('parentportal')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-2.5 py-1.5 font-semibold text-[#16233f] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1a243e] transition-colors"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-[#1f8a5b] dark:text-[#4cc38a]" />
              Portal Wali Santri
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
