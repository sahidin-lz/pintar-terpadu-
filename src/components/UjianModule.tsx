import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  ClipboardCheck,
  FileDown,
  Play,
  Printer,
  RefreshCw,
  Save,
  Search,
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  AttendanceStatus,
  ExamScheduleItem,
  Gender,
  ReportOptions,
  StudentFormEntry,
  TeacherPublic,
} from '../types';
import {
  downloadTableReportPdf,
  formatTanggalIndo,
  getTodayDateStr,
} from '../utils/exportHelpers';
import { emitDataMutated, loadSubTab, saveSubTab } from '../utils/sessionPersistence';

interface UjianModuleProps {
  teachers: TeacherPublic[];
  ruanganUjian: string[];
  kelasList: string[];
  options?: ReportOptions | null;
  examSchedules?: ExamScheduleItem[];
  onDataUpdated?: () => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const JENIS_UJIAN_LIST = [
  'ASTS GANJIL',
  'ASAS GANJIL',
  'ASTS GENAP',
  'ASAS GENAP',
  'TRY OUT',
  'UJIAN SEKOLAH',
  'UJIAN PRAKTEK',
];

const DEFAULT_MAPEL_LIST = [
  'AL-QURAN / TAHFIDZ',
  'BAHASA ARAB',
  'BAHASA INDONESIA',
  'BAHASA INGGRIS',
  'BIOLOGI',
  'EKONOMI',
  'FISIKA',
  'GEOGRAFI',
  'KIMIA',
  'MATEMATIKA',
  'PAI',
  'PJOK',
  'PPKN / PENDIDIKAN PANCASILA',
  'SEJARAH',
  'SENI BUDAYA',
  'SOSIOLOGI',
  'TIK / INFORMATIKA',
];

function isPureSuperAdminPlaceholder(t: TeacherPublic): boolean {
  const n = (t.nama || '').trim().toUpperCase();
  return t.peran === 'Admin Super' && (n === 'ADMIN SUPER' || n === 'ADMINISTRATOR' || n === 'ADMIN');
}

export const UjianModule: React.FC<UjianModuleProps> = ({
  teachers,
  ruanganUjian,
  kelasList,
  options = null,
  examSchedules = [],
  onDataUpdated,
  notify,
}) => {
  const [subTab, setSubTab] = useState<'pelaksanaan' | 'jadwal' | 'susulan'>(() =>
    loadSubTab('pintar_ujian_subtab_v2', ['pelaksanaan', 'jadwal', 'susulan'] as const, 'pelaksanaan'),
  );
  const [gender, setGender] = useState<Gender>(() =>
    loadSubTab('pintar_ujian_gender_v1', ['Putra', 'Putri'] as const, 'Putri'),
  );
  useEffect(() => {
    saveSubTab('pintar_ujian_subtab_v2', subTab);
  }, [subTab]);
  useEffect(() => {
    saveSubTab('pintar_ujian_gender_v1', gender);
  }, [gender]);

  // Live synced data from server (stays linked with Admin edits immediately)
  const [liveTeachers, setLiveTeachers] = useState<TeacherPublic[]>(teachers);
  const [liveRuangan, setLiveRuangan] = useState<string[]>(ruanganUjian);
  const [liveSchedules, setLiveSchedules] = useState<ExamScheduleItem[]>(examSchedules);
  const [liveMapelAll, setLiveMapelAll] = useState<string[]>([]);
  const [liveMapelByWilayah, setLiveMapelByWilayah] = useState<{ Putra: string[]; Putri: string[] }>({
    Putra: [],
    Putri: [],
  });
  const [customMapelMode, setCustomMapelMode] = useState(false);
  const [loadingMaster, setLoadingMaster] = useState(false);

  useEffect(() => {
    if (teachers.length > 0) setLiveTeachers(teachers);
  }, [teachers]);

  useEffect(() => {
    setLiveRuangan(ruanganUjian);
  }, [ruanganUjian]);

  useEffect(() => {
    setLiveSchedules(examSchedules);
  }, [examSchedules]);

  const syncMasterFromServer = useCallback(async () => {
    setLoadingMaster(true);
    try {
      const res = await fetch('/api/ujian/jadwal');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.examSchedules)) setLiveSchedules(data.examSchedules);
        if (Array.isArray(data.ruanganUjian)) setLiveRuangan(data.ruanganUjian);
        if (Array.isArray(data.mapelList)) setLiveMapelAll(data.mapelList);
        if (data.mapelByWilayah) {
          setLiveMapelByWilayah({
            Putra: Array.isArray(data.mapelByWilayah.Putra) ? data.mapelByWilayah.Putra : [],
            Putri: Array.isArray(data.mapelByWilayah.Putri) ? data.mapelByWilayah.Putri : [],
          });
        }
      }
      if (teachers.length === 0) {
        const bootRes = await fetch('/api/bootstrap');
        if (bootRes.ok) {
          const boot = await bootRes.json();
          if (Array.isArray(boot.teachers)) setLiveTeachers(boot.teachers);
          if (Array.isArray(boot.options?.ruanganUjian)) setLiveRuangan(boot.options.ruanganUjian);
          if (Array.isArray(boot.options?.akademik?.mapel)) setLiveMapelAll(boot.options.akademik.mapel);
          if (Array.isArray(boot.examSchedules)) setLiveSchedules(boot.examSchedules);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoadingMaster(false);
    }
  }, [teachers.length]);

  useEffect(() => {
    syncMasterFromServer();
  }, [syncMasterFromServer]);

  const [tanggal, setTanggal] = useState<string>(getTodayDateStr());
  const [jenisUjian, setJenisUjian] = useState<string>('ASTS GANJIL');
  const [ruangan, setRuangan] = useState<string>(ruanganUjian[0] || '');
  const [kelas, setKelas] = useState<string>('');
  const [mapel, setMapel] = useState<string>('');
  const [pengawas1, setPengawas1] = useState<string>('');
  const [pengawas2, setPengawas2] = useState<string>('');
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>('');

  // Jadwal tab filters
  const [jadwalDateFilter, setJadwalDateFilter] = useState<string>('');
  const [jadwalSearch, setJadwalSearch] = useState<string>('');

  const [siswaUjian, setSiswaUjian] = useState<StudentFormEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [riwayat, setRiwayat] = useState<
    Array<{
      ruang: string;
      pengawas: string;
      pengawas2: string;
      jenisUjian: string;
      kelas: string;
      mapel: string;
      totalSiswa: number;
      hadir: number;
    }>
  >([]);
  const [susulan, setSusulan] = useState<
    Array<{
      tgl: string;
      jenis: string;
      nama: string;
      kelas: string;
      mapel: string;
      status: AttendanceStatus;
      keterangan: string;
    }>
  >([]);
  const [loadingRiwayat, setLoadingRiwayat] = useState(false);

  // Merge rooms from Admin + rooms referenced by exam schedules
  const allRuangan = useMemo(() => {
    const merged = [
      ...liveRuangan,
      ...ruanganUjian,
      ...liveSchedules.map((s) => s.ruangan),
    ]
      .map((r) => String(r || '').trim().toUpperCase())
      .filter(Boolean);
    return Array.from(new Set(merged)).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  }, [liveRuangan, ruanganUjian, liveSchedules]);

  const filteredRuangan = useMemo(() => {
    const other = gender === 'Putra' ? 'PUTRI' : 'PUTRA';
    const matching = allRuangan.filter((r) => !r.toUpperCase().includes(other));
    return matching.length > 0 ? matching : allRuangan;
  }, [allRuangan, gender]);

  // Properly scoped class list by Wilayah (fixes bug where classes without literal "PUTRA"/"PUTRI" got dropped)
  const scopedKelasList = useMemo(() => {
    const fromOptions = options?.byWilayah?.[gender]?.akademik.kelas || [];
    const fromSchedules = liveSchedules.filter((s) => s.gender === gender).map((s) => s.kelas);
    const base = fromOptions.length > 0 ? fromOptions : kelasList;
    return Array.from(new Set([...base, ...fromSchedules].filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true }),
    );
  }, [options, gender, kelasList, liveSchedules]);

  // Subject list from master database + schedules (with standard SMA fallback if DB has no schedules yet)
  const scopedMapelList = useMemo(() => {
    const dbSubjects = [
      ...(options?.byWilayah?.[gender]?.akademik.mapel || []),
      ...(options?.akademik.mapel || []),
      ...(liveMapelByWilayah[gender] || []),
      ...liveMapelAll,
      ...liveSchedules.map((s) => s.mapel),
    ]
      .map((m) => String(m || '').trim().toUpperCase())
      .filter(Boolean);
    const merged = dbSubjects.length > 0 ? dbSubjects : DEFAULT_MAPEL_LIST;
    return Array.from(new Set([...merged, ...(mapel ? [mapel.trim().toUpperCase()] : [])].filter(Boolean))).sort(
      (a, b) => a.localeCompare(b, 'id'),
    );
  }, [options, gender, liveMapelByWilayah, liveMapelAll, liveSchedules, mapel]);

  // Complete list of real teachers (prioritizing active Wilayah first, then all others)
  const orderedTeachers = useMemo(() => {
    const nonPlaceholder = liveTeachers.filter((t) => !isPureSuperAdminPlaceholder(t));
    const base = nonPlaceholder.length > 0 ? nonPlaceholder : liveTeachers;
    const matched = base
      .filter((t) => t.genderScope === gender || t.genderScope === 'Semua')
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    const others = base
      .filter((t) => t.genderScope !== gender && t.genderScope !== 'Semua')
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    return [...matched, ...others];
  }, [liveTeachers, gender]);

  // Schedules for active Wilayah
  const wilayahSchedules = useMemo(() => {
    return liveSchedules.filter((s) => s.gender === gender);
  }, [liveSchedules, gender]);

  const todayWilayahSchedules = useMemo(() => {
    return wilayahSchedules.filter((s) => s.tanggal === tanggal);
  }, [wilayahSchedules, tanggal]);

  const jadwalTabDates = useMemo(() => {
    return Array.from(new Set(wilayahSchedules.map((s) => s.tanggal))).sort();
  }, [wilayahSchedules]);

  const filteredJadwalTab = useMemo(() => {
    const q = jadwalSearch.trim().toUpperCase();
    return wilayahSchedules.filter((s) => {
      if (jadwalDateFilter && s.tanggal !== jadwalDateFilter) return false;
      if (q) {
        const hay = `${s.ruangan} ${s.kelas} ${s.mapel} ${s.pengawas1} ${s.pengawas2 || ''} ${s.jenisUjian} ${s.jam}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [wilayahSchedules, jadwalDateFilter, jadwalSearch]);

  useEffect(() => {
    if (filteredRuangan.length > 0 && (!ruangan || !filteredRuangan.includes(ruangan))) {
      setRuangan(filteredRuangan[0]);
    }
  }, [filteredRuangan, ruangan]);

  useEffect(() => {
    if (scopedKelasList.length > 0 && (!kelas || !scopedKelasList.includes(kelas))) {
      setKelas(scopedKelasList[0]);
    }
  }, [scopedKelasList, kelas]);

  useEffect(() => {
    if (!mapel && scopedMapelList.length > 0) {
      setMapel(scopedMapelList[0]);
    } else if (!mapel) {
      setMapel('BAHASA INDONESIA');
    }
  }, [scopedMapelList, mapel]);

  useEffect(() => {
    if (!pengawas1 && orderedTeachers.length > 0) {
      setPengawas1(orderedTeachers[0].nama);
    }
  }, [orderedTeachers, pengawas1]);

  const loadRiwayatDanSusulan = useCallback(() => {
    setLoadingRiwayat(true);
    fetch(`/api/ujian/riwayat?tanggal=${encodeURIComponent(tanggal)}&gender=${encodeURIComponent(gender)}`)
      .then((r) => r.json())
      .then((data) => {
        setRiwayat(data.riwayat || []);
        setSusulan(data.susulan || []);
      })
      .finally(() => setLoadingRiwayat(false));
  }, [tanggal, gender]);

  useEffect(() => {
    if (subTab === 'susulan') loadRiwayatDanSusulan();
  }, [subTab, loadRiwayatDanSusulan]);

  const fetchRoster = async (params: {
    tgl: string;
    kls: string;
    mpl: string;
    gdr: Gender;
  }) => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/ujian/siswa?tanggal=${encodeURIComponent(params.tgl)}&kelas=${encodeURIComponent(params.kls)}&mapel=${encodeURIComponent(params.mpl)}&gender=${encodeURIComponent(params.gdr)}`,
      );
      const data = await res.json();
      setSiswaUjian(data.siswa || []);
      notify(`${(data.siswa || []).length} peserta ujian dimuat.`, 'success');
    } catch {
      notify('Gagal menarik daftar peserta ujian.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleTarikPeserta = async () => {
    if (!ruangan || !kelas || !mapel.trim() || !pengawas1.trim()) {
      notify('Lengkapi Ruang, Kelas, Mata Pelajaran, dan Pengawas 1.', 'error');
      return;
    }
    await fetchRoster({ tgl: tanggal, kls: kelas, mpl: mapel, gdr: gender });
  };

  const applyScheduleAndLoad = async (sc: ExamScheduleItem) => {
    setSelectedScheduleId(sc.id);
    setGender(sc.gender);
    setTanggal(sc.tanggal);
    setJenisUjian(sc.jenisUjian);
    setRuangan(sc.ruangan);
    setKelas(sc.kelas);
    setCustomMapelMode(false);
    setMapel(sc.mapel);
    setPengawas1(sc.pengawas1);
    setPengawas2(sc.pengawas2 || '');
    setSubTab('pelaksanaan');
    await fetchRoster({
      tgl: sc.tanggal,
      kls: sc.kelas,
      mpl: sc.mapel,
      gdr: sc.gender,
    });
  };

  const handleSaveUjian = async () => {
    if (siswaUjian.length === 0) return;
    setSaving(true);
    try {
      const res = await fetch('/api/ujian/simpan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gender,
          tanggal,
          jenisUjian,
          ruangan,
          kelas,
          mapel,
          pengawas1,
          pengawas2,
          siswa: siswaUjian,
        }),
      });
      const data = await res.json();
      emitDataMutated();
      onDataUpdated?.();
      notify(data.message || 'Kehadiran ujian disimpan.', 'success');
    } catch {
      notify('Gagal menyimpan kehadiran ujian.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePrintBeritaAcara = () => {
    if (siswaUjian.length === 0) return;
    const hadir = siswaUjian.filter((s) => s.status === 'H' || s.status === 'T').length;
    const absenList = siswaUjian.filter((s) => s.status !== 'H' && s.status !== 'T');

    downloadTableReportPdf({
      filename: `Berita_Acara_Wilayah_${gender}_${ruangan}_${mapel}`,
      title: `BERITA ACARA PELAKSANAAN UJIAN (${jenisUjian}) · WILAYAH ${gender.toUpperCase()}`,
      subtitle: `${formatTanggalIndo(tanggal)} · ${ruangan} · ${kelas}`,
      metaRows: [
        { label: 'Wilayah / Hari, Tanggal', value: `Wilayah ${gender} · ${formatTanggalIndo(tanggal)}` },
        { label: 'Mata Pelajaran', value: mapel.toUpperCase() },
        { label: 'Kelas / Ruang', value: `${kelas.toUpperCase()} / ${ruangan.toUpperCase()}` },
        { label: 'Jumlah Peserta', value: `${siswaUjian.length} Orang (Hadir: ${hadir} · Tidak Hadir: ${absenList.length})` },
      ],
      headers: ['No', 'Nama Peserta Tidak Hadir', 'Kelas', 'Status', 'Keterangan'],
      rows:
        absenList.length === 0
          ? [['-', 'NIHIL / SELURUH PESERTA HADIR', kelas, 'H', '-']]
          : absenList.map((s, i) => [
              String(i + 1),
              s.nama,
              s.kelasAsli,
              s.status,
              s.keterangan || '-',
            ]),
      signatures: [
        { role: 'Pengawas 1', name: pengawas1.toUpperCase() },
        { role: 'Pengawas 2', name: (pengawas2 || '-').toUpperCase() },
      ],
    });
    notify('File PDF Berita Acara Ujian berhasil diunduh.', 'success');
  };

  const handleDownloadRekapUjianPdf = () => {
    downloadTableReportPdf({
      filename: `Laporan_Ujian_Susulan_${gender}_${tanggal}`,
      title: `LAPORAN PELAKSANAAN & SUSULAN UJIAN · WILAYAH ${gender.toUpperCase()}`,
      subtitle: `Tanggal: ${formatTanggalIndo(tanggal)} · Ruang Tersimpan: ${riwayat.length} · Peserta Susulan: ${susulan.length}`,
      headers: ['No', 'Kategori', 'Ruang / Santri', 'Kelas & Mapel', 'Pengawas / Status', 'Kehadiran / Keterangan'],
      rows: [
        ...riwayat.map((item, i) => [
          String(i + 1),
          'Pelaksanaan Ruang',
          item.ruang,
          `${item.kelas} · ${item.mapel}`,
          item.pengawas,
          `${item.hadir}/${item.totalSiswa} Hadir`,
        ]),
        ...susulan.map((s, i) => [
          String(riwayat.length + i + 1),
          `Susulan (${s.jenis})`,
          s.nama,
          `${s.kelas} · ${s.mapel}`,
          s.status,
          s.keterangan || '-',
        ]),
      ],
    });
    notify('File PDF Laporan Ujian & Susulan berhasil diunduh.', 'success');
  };

  const handleDownloadJadwalPdf = () => {
    if (filteredJadwalTab.length === 0) {
      notify('Belum ada jadwal ujian untuk dicetak.', 'error');
      return;
    }
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.text(`JADWAL UJIAN & PENGAWAS · WILAYAH ${gender.toUpperCase()}`, 148, 14, { align: 'center' });
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Tanggal: ${jadwalDateFilter ? formatTanggalIndo(jadwalDateFilter) : 'Semua Tanggal'} · Total Sesi: ${filteredJadwalTab.length}`,
      148,
      20,
      { align: 'center' },
    );
    autoTable(doc, {
      startY: 25,
      head: [['No', 'Tanggal', 'Jam / Sesi', 'Jenis', 'Ruangan', 'Kelas', 'Mata Pelajaran', 'Pengawas 1', 'Pengawas 2']],
      body: filteredJadwalTab.map((s, idx) => [
        String(idx + 1),
        s.tanggal,
        s.sesi ? `${s.sesi} (${s.jam})` : s.jam,
        s.jenisUjian,
        s.ruangan,
        s.kelas,
        s.mapel,
        s.pengawas1,
        s.pengawas2 || '-',
      ]),
      theme: 'grid',
      headStyles: { fillColor: [13, 148, 136], textColor: 255, fontSize: 8.5 },
      styles: { fontSize: 8, cellPadding: 2.2 },
    });
    doc.save(`Jadwal_Ujian_Wilayah_${gender}_${jadwalDateFilter || 'Semua'}.pdf`);
    notify('PDF Jadwal Ujian berhasil diunduh.', 'success');
  };

  const openFromHistory = async (item: (typeof riwayat)[number]) => {
    setRuangan(item.ruang);
    setKelas(item.kelas);
    setMapel(item.mapel);
    setPengawas1(item.pengawas);
    setPengawas2(item.pengawas2 === '-' ? '' : item.pengawas2);
    setSubTab('pelaksanaan');
    await fetchRoster({ tgl: tanggal, kls: item.kelas, mpl: item.mapel, gdr: gender });
  };

  const jenisOptions = useMemo(() => {
    return Array.from(new Set([...JENIS_UJIAN_LIST, jenisUjian].filter(Boolean)));
  }, [jenisUjian]);

  const ruanganSelectOptions = useMemo(() => {
    return Array.from(new Set([...filteredRuangan, ruangan].filter(Boolean)));
  }, [filteredRuangan, ruangan]);

  const kelasSelectOptions = useMemo(() => {
    return Array.from(new Set([...scopedKelasList, kelas].filter(Boolean)));
  }, [scopedKelasList, kelas]);

  const teacherNamesSet = useMemo(() => new Set(orderedTeachers.map((t) => t.nama)), [orderedTeachers]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4">
        <div className="grid grid-cols-3 sm:inline-flex gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200/80 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setSubTab('pelaksanaan')}
            className={`rounded-lg px-2.5 sm:px-4 py-2 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate ${
              subTab === 'pelaksanaan'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
            }`}
          >
            Pelaksanaan Ujian
          </button>
          <button
            type="button"
            onClick={() => setSubTab('jadwal')}
            className={`rounded-lg px-2.5 sm:px-4 py-2 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate ${
              subTab === 'jadwal'
                ? 'bg-teal-700 text-white shadow-sm'
                : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
            }`}
          >
            Jadwal Ujian ({wilayahSchedules.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('susulan')}
            className={`rounded-lg px-2.5 sm:px-4 py-2 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate ${
              subTab === 'susulan'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
            }`}
          >
            Rekap &amp; Susulan
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={syncMasterFromServer}
            disabled={loadingMaster}
            title="Sinkronkan ruangan, nama guru, dan jadwal ujian terbaru dari Admin"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingMaster ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Segarkan</span>
          </button>
          <div className="grid grid-cols-2 sm:inline-flex gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200/80 w-full sm:w-auto">
            {(['Putri', 'Putra'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGender(g)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  gender === g
                    ? g === 'Putri'
                      ? 'bg-rose-600 text-white shadow-sm'
                      : 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
                }`}
              >
                Wilayah {g}
              </button>
            ))}
          </div>
        </div>
      </div>

      {subTab === 'pelaksanaan' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left Controls */}
          <div className="lg:col-span-4 xl:col-span-3 rounded-xl border border-slate-200 bg-white p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Kontrol Ruang Ujian</h3>
              <span className="text-[11px] font-medium text-teal-700">
                {allRuangan.length} ruang · {orderedTeachers.length} guru
              </span>
            </div>

            {/* Quick pick from Admin Exam Schedules */}
            {wilayahSchedules.length > 0 && (
              <div className="rounded-lg border border-teal-200 bg-teal-50/60 p-2.5 space-y-1.5">
                <label className="flex items-center gap-1.5 text-[11px] font-bold text-teal-900">
                  <CalendarClock className="h-3.5 w-3.5 text-teal-700" />
                  Pilih dari Jadwal Ujian Admin
                </label>
                <select
                  value={selectedScheduleId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedScheduleId(id);
                    const found = wilayahSchedules.find((sc) => sc.id === id);
                    if (found) applyScheduleAndLoad(found);
                  }}
                  className="h-9 w-full rounded-lg border border-teal-200 bg-white px-2.5 text-xs font-medium text-slate-800"
                >
                  <option value="">-- Pilih sesi jadwal (otomatis isi) --</option>
                  {wilayahSchedules.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.tanggal} ({sc.jam}) · {sc.ruangan} · {sc.kelas} · {sc.mapel}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Ujian</label>
              <input
                type="date"
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Ujian</label>
              <select
                value={jenisUjian}
                onChange={(e) => setJenisUjian(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs font-medium"
              >
                {jenisOptions.map((j) => (
                  <option key={j} value={j}>{j}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Ruangan {ruanganSelectOptions.length > 0 ? `(${ruanganSelectOptions.length})` : ''}
              </label>
              <select
                value={ruangan}
                onChange={(e) => setRuangan(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs font-medium"
              >
                {ruanganSelectOptions.length === 0 ? (
                  <option value="">-- Belum ada ruangan (isi di Menu Admin) --</option>
                ) : (
                  ruanganSelectOptions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kelas Peserta ({gender})
              </label>
              <select
                value={kelas}
                onChange={(e) => setKelas(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs font-medium"
              >
                {kelasSelectOptions.length === 0 ? (
                  <option value="">-- Belum ada data kelas --</option>
                ) : (
                  kelasSelectOptions.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mata Pelajaran ({scopedMapelList.length} mapel)
              </label>
              <select
                value={customMapelMode ? '__CUSTOM__' : mapel}
                onChange={(e) => {
                  if (e.target.value === '__CUSTOM__') {
                    setCustomMapelMode(true);
                    setMapel('');
                  } else {
                    setCustomMapelMode(false);
                    setMapel(e.target.value);
                  }
                }}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900"
              >
                <option value="">-- Pilih Mata Pelajaran --</option>
                {scopedMapelList.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                <option value="__CUSTOM__">+ Ketik Mapel Lainnya...</option>
              </select>
              {customMapelMode && (
                <input
                  type="text"
                  value={mapel}
                  onChange={(e) => setMapel(e.target.value.toUpperCase())}
                  placeholder="Ketik nama mata pelajaran..."
                  className="mt-1.5 h-9 w-full rounded-lg border border-teal-300 bg-teal-50/30 px-2.5 text-xs font-medium"
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pengawas 1 ({orderedTeachers.length} guru)
              </label>
              <select
                value={pengawas1}
                onChange={(e) => setPengawas1(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs font-medium"
              >
                {orderedTeachers.length === 0 && <option value="">-- Belum ada data guru --</option>}
                {pengawas1 && !teacherNamesSet.has(pengawas1) && (
                  <option value={pengawas1}>{pengawas1}</option>
                )}
                {orderedTeachers.map((t) => (
                  <option key={t.id} value={t.nama}>
                    {t.nama}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Pengawas 2 (Opsional)</label>
              <select
                value={pengawas2}
                onChange={(e) => setPengawas2(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs font-medium"
              >
                <option value="">-- Tidak ada --</option>
                {pengawas2 && !teacherNamesSet.has(pengawas2) && (
                  <option value={pengawas2}>{pengawas2}</option>
                )}
                {orderedTeachers.map((t) => (
                  <option key={t.id} value={t.nama}>
                    {t.nama}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleTarikPeserta}
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <ClipboardCheck className="h-4 w-4" />
              {loading ? 'Memuat...' : 'Tarik Daftar Peserta'}
            </button>
          </div>

          {/* Right Roster */}
          <div className="lg:col-span-8 xl:col-span-9 space-y-4">
            {/* Today's scheduled exam rooms quick cards */}
            {todayWilayahSchedules.length > 0 && (
              <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-teal-900">
                    Jadwal Ujian Tanggal {formatTanggalIndo(tanggal)} · Wilayah {gender} ({todayWilayahSchedules.length} sesi)
                  </h4>
                  <button
                    type="button"
                    onClick={() => setSubTab('jadwal')}
                    className="text-[11px] font-semibold text-teal-700 hover:underline"
                  >
                    Lihat Semua Jadwal →
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {todayWilayahSchedules.map((sc) => (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => applyScheduleAndLoad(sc)}
                      className={`text-left rounded-lg border p-2.5 transition-colors ${
                        selectedScheduleId === sc.id
                          ? 'border-teal-600 bg-white ring-1 ring-teal-500'
                          : 'border-slate-200 bg-white hover:border-teal-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-teal-800 truncate">{sc.ruangan}</span>
                        <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap">{sc.jam}</span>
                      </div>
                      <div className="mt-0.5 text-xs font-semibold text-slate-900 truncate">{sc.mapel}</div>
                      <div className="text-[11px] text-slate-600 truncate">
                        {sc.kelas} · {sc.pengawas1}
                        {sc.pengawas2 ? ` & ${sc.pengawas2}` : ''}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Peserta Ujian {kelas ? `· ${kelas}` : ''}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {ruangan || 'Belum pilih ruang'} · {mapel || '-'} · Pengawas: {pengawas1 || '-'}
                    {pengawas2 ? ` & ${pengawas2}` : ''}
                  </p>
                </div>
                <span className="font-mono-num text-xs text-slate-600">{siswaUjian.length} peserta</span>
              </div>

              <div className="p-5">
                {siswaUjian.length === 0 ? (
                  <div className="py-14 text-center text-xs text-slate-500">
                    Pilih salah satu <b>Jadwal Ujian</b> atau lengkapi kontrol ruang ujian di sebelah kiri lalu klik <b>Tarik Daftar Peserta</b>.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {siswaUjian.map((s, idx) => (
                      <div
                        key={s.nama}
                        className={`rounded-lg border p-3.5 ${
                          s.status !== 'H' ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-slate-900">
                              {idx + 1}. {s.nama}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {s.kelasAsli}
                              {s.syncedFromAsrama ? ' · Sinkron Asrama' : ''}
                            </div>
                          </div>
                          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
                            {(['H', 'S', 'I', 'A'] as const).map((code) => (
                              <button
                                key={code}
                                type="button"
                                onClick={() =>
                                  setSiswaUjian((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            status: code,
                                            keterangan: code === 'H' ? '' : item.keterangan,
                                          }
                                        : item,
                                    ),
                                  )
                                }
                                className={`h-7 w-7 rounded text-xs font-bold ${
                                  s.status === code
                                    ? code === 'H'
                                      ? 'bg-emerald-600 text-white'
                                      : code === 'S'
                                      ? 'bg-amber-600 text-white'
                                      : code === 'I'
                                      ? 'bg-sky-600 text-white'
                                      : 'bg-rose-600 text-white'
                                    : 'text-slate-500 hover:bg-slate-200'
                                }`}
                              >
                                {code}
                              </button>
                            ))}
                          </div>
                        </div>
                        <input
                          type="text"
                          value={s.keterangan}
                          onChange={(e) =>
                            setSiswaUjian((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, keterangan: e.target.value } : item)),
                            )
                          }
                          placeholder="Keterangan ujian..."
                          className="mt-2 h-8 w-full rounded border border-slate-200 px-2.5 text-xs"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                disabled={saving || siswaUjian.length === 0}
                onClick={handleSaveUjian}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-3 text-xs font-semibold text-white hover:bg-teal-800 disabled:bg-slate-300"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Menyimpan...' : 'Simpan Kehadiran Ujian'}
              </button>
              <button
                type="button"
                disabled={siswaUjian.length === 0}
                onClick={handlePrintBeritaAcara}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:bg-slate-300"
              >
                <Printer className="h-4 w-4" />
                Cetak Berita Acara (PDF)
              </button>
            </div>
          </div>
        </div>
      ) : subTab === 'jadwal' ? (
        /* TAB JADWAL UJIAN (DARI ADMIN) */
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Jadwal Ujian &amp; Pengawas · Wilayah {gender} ({filteredJadwalTab.length} sesi)
              </h3>
              <p className="text-xs text-slate-500">
                Data ruangan, kelas, mata pelajaran, dan pengawas terhubung langsung dari Menu Admin. Klik <b>Buka Ruang</b> untuk langsung mengisi absen &amp; Berita Acara.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={jadwalDateFilter}
                onChange={(e) => setJadwalDateFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="">Semua Tanggal</option>
                {jadwalTabDates.map((d) => (
                  <option key={d} value={d}>
                    {formatTanggalIndo(d)} ({d})
                  </option>
                ))}
              </select>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={jadwalSearch}
                  onChange={(e) => setJadwalSearch(e.target.value)}
                  placeholder="Cari ruang / mapel / guru..."
                  className="w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 py-1.5 text-xs text-slate-800"
                />
              </div>
              <button
                type="button"
                onClick={handleDownloadJadwalPdf}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <FileDown className="h-3.5 w-3.5" />
                Unduh PDF Jadwal
              </button>
            </div>
          </div>

          {filteredJadwalTab.length === 0 ? (
            <div className="p-10 text-center space-y-1">
              <p className="text-sm font-semibold text-slate-700">
                Belum ada jadwal ujian untuk Wilayah {gender}
              </p>
              <p className="text-xs text-slate-500">
                Silakan tambahkan ruangan dan jadwal ujian di <b>Menu Admin → Tab 4. Ruangan &amp; Jadwal Ujian</b>, maka jadwal otomatis tampil di sini.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Tanggal &amp; Jam</th>
                    <th className="px-3 py-3 font-semibold">Jenis</th>
                    <th className="px-3 py-3 font-semibold">Ruangan</th>
                    <th className="px-3 py-3 font-semibold">Kelas</th>
                    <th className="px-3 py-3 font-semibold">Mata Pelajaran</th>
                    <th className="px-3 py-3 font-semibold">Pengawas 1 &amp; 2</th>
                    <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredJadwalTab.map((sc) => (
                    <tr key={sc.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{formatTanggalIndo(sc.tanggal)}</div>
                        <div className="text-[11px] text-slate-500">
                          {sc.sesi ? `${sc.sesi} · ` : ''}{sc.jam}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-slate-700 font-medium">{sc.jenisUjian}</td>
                      <td className="px-3 py-3 whitespace-nowrap font-bold text-teal-800">{sc.ruangan}</td>
                      <td className="px-3 py-3 font-medium text-slate-800">{sc.kelas}</td>
                      <td className="px-3 py-3 font-semibold text-slate-900">
                        {sc.mapel}
                        {sc.catatan && <div className="text-[10px] font-normal text-slate-500">{sc.catatan}</div>}
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-900">{sc.pengawas1}</div>
                        {sc.pengawas2 && <div className="text-[11px] text-slate-500">2. {sc.pengawas2}</div>}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => applyScheduleAndLoad(sc)}
                          className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800"
                        >
                          <Play className="h-3 w-3" />
                          Buka Ruang
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Rekap Tersimpan & Daftar Susulan */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Data Ujian Tersimpan ({formatTanggalIndo(tanggal)})
                </h3>
                <p className="text-xs text-slate-500">Klik Buka BA untuk mencetak Berita Acara</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadRekapUjianPdf}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  Unduh PDF Ujian
                </button>
                <button
                  type="button"
                  onClick={loadRiwayatDanSusulan}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingRiwayat ? 'animate-spin' : ''}`} />
                  Muat Ulang
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Kelas &amp; Mapel</th>
                    <th className="px-3 py-3 font-semibold">Ruang &amp; Pengawas</th>
                    <th className="px-4 py-3 text-right font-semibold">Kehadiran</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {riwayat.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-8 text-center text-slate-500">
                        Belum ada data ujian tersimpan untuk tanggal dan gender ini.
                      </td>
                    </tr>
                  ) : (
                    riwayat.map((item, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{item.kelas}</div>
                          <div className="text-slate-600">{item.mapel}</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-800">{item.ruang}</div>
                          <div className="text-[11px] text-slate-500">{item.pengawas}</div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="font-mono-num font-semibold text-emerald-700 mb-1">
                            {item.hadir}/{item.totalSiswa} Hadir
                          </div>
                          <button
                            type="button"
                            onClick={() => openFromHistory(item)}
                            className="rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                          >
                            Buka BA
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Daftar Susulan Ujian Otomatis ({gender})
              </h3>
              <p className="text-xs text-slate-500">
                Santri dengan status Sakit, Izin, atau Alfa otomatis terdeteksi di sini.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Tanggal &amp; Jenis</th>
                    <th className="px-3 py-3 font-semibold">Nama Santri</th>
                    <th className="px-3 py-3 font-semibold">Kelas &amp; Mapel</th>
                    <th className="px-4 py-3 font-semibold">Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {susulan.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                        Tidak ada santri susulan yang tercatat.
                      </td>
                    </tr>
                  ) : (
                    susulan.map((s, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-mono-num font-medium">{s.tgl}</div>
                          <div className="text-[11px] text-slate-500">{s.jenis}</div>
                        </td>
                        <td className="px-3 py-3 font-semibold text-slate-900">{s.nama}</td>
                        <td className="px-3 py-3">
                          <div>{s.kelas}</div>
                          <div className="text-[11px] font-medium text-rose-700">{s.mapel}</div>
                        </td>
                        <td className="px-4 py-3 text-rose-700">{s.keterangan}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
