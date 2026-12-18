import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Building2,
  ChevronRight,
  Cloud,
  CloudUpload,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  LayoutGrid,
  Loader2,
  LogIn,
  RefreshCw,
  Search,
  Table2,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  auth,
  fetchPresensiKelasList,
  fetchPresensiSiswaById,
  firebaseConfig,
  formatFirebaseAuthError,
  getPresensiKelasAndSiswaCounts,
  googleProvider,
  importPresensiKelasJsonToFirestore,
  importPresensiSiswaJsonToFirestore,
  onAuthStateChanged,
  signInWithPopup,
  type PresensiSesiImportProgress,
  type User,
} from '../firebase';
import type {
  Gender,
  KomponenRingkasanCount,
  PresensiKelasDoc,
  PresensiKelasSiswaRow,
  PresensiSiswaDoc,
} from '../types';
import { downloadCsv, downloadExcelSheets, downloadTableReportPdf } from '../utils/exportHelpers';
import { preloadKopAssets } from '../utils/pdfKopHelper';

interface PresensiKelasSiswaPanelProps {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const STATUS_STAMPS: Record<string, { label: string; cls: string }> = {
  H: {
    label: 'Hadir',
    cls: 'border-[#bde5d3] bg-[#f2fbf7] text-[#176944] dark:border-[#215940] dark:bg-[#10291e] dark:text-[#6ee7b7]',
  },
  T: {
    label: 'Terlambat',
    cls: 'border-[#f3d9a4] bg-[#fdf8ec] text-[#9c6515] dark:border-[#684a16] dark:bg-[#2a1f0c] dark:text-[#f6c969]',
  },
  S: {
    label: 'Sakit',
    cls: 'border-[#bfd7f4] bg-[#eff6fe] text-[#215691] dark:border-[#234872] dark:bg-[#102238] dark:text-[#84baf4]',
  },
  I: {
    label: 'Izin',
    cls: 'border-[#d5c6f7] bg-[#f6f2fe] text-[#5837a6] dark:border-[#422f78] dark:bg-[#1e1638] dark:text-[#b7a2f4]',
  },
  A: {
    label: 'Alfa',
    cls: 'border-[#f3bcbc] bg-[#fdf1f1] text-[#a72424] dark:border-[#6e2424] dark:bg-[#2c1212] dark:text-[#f59090]',
  },
};

function fmtNum(n: number): string {
  return n.toLocaleString('id-ID');
}

function fmtPct(n: number): string {
  return `${Number.isFinite(n) ? n.toFixed(1) : '0.0'}%`;
}

function pctToneClass(pct: number): string {
  if (pct >= 90) return 'text-[#1f8a5b] dark:text-[#4cc38a]';
  if (pct >= 80) return 'text-[#b7791f] dark:text-[#e0ac4c]';
  return 'text-[#c53030] dark:text-[#f27a7a]';
}

function pctBarClass(pct: number): string {
  if (pct >= 90) return 'bg-[#1f8a5b] dark:bg-[#4cc38a]';
  if (pct >= 80) return 'bg-[#b7791f] dark:bg-[#e0ac4c]';
  return 'bg-[#c53030] dark:bg-[#f27a7a]';
}

const RingkasanStatCard: React.FC<{
  title: string;
  data: KomponenRingkasanCount;
  highlight?: boolean;
}> = ({ title, data, highlight }) => (
  <div
    className={`min-w-0 rounded-xl border p-3.5 ${
      highlight
        ? 'border-[#243b73]/40 dark:border-[#9bb4f5]/40 bg-[#f6f8fc] dark:bg-[#192647]'
        : 'border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33]'
    }`}
  >
    <div className="flex items-center justify-between gap-2 min-w-0">
      <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-[#556275] dark:text-[#98a6c0]">
        {title}
      </span>
      <span className={`shrink-0 font-mono-num text-base font-bold ${pctToneClass(data.persen_hadir)}`}>
        {fmtPct(data.persen_hadir)}
      </span>
    </div>
    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#e2e8f0] dark:bg-[#273454]">
      <div
        className={`h-full transition-all ${pctBarClass(data.persen_hadir)}`}
        style={{ width: `${Math.min(100, Math.max(0, data.persen_hadir))}%` }}
      />
    </div>
    <div className="mt-2.5 grid grid-cols-5 gap-1 font-mono-num text-[10px] text-center">
      <div className="rounded border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] py-1 px-0.5 text-[#176944] dark:text-[#6ee7b7]">
        <div className="text-[9px] opacity-75">H</div>
        <div className="font-bold truncate">{fmtNum(data.H)}</div>
      </div>
      <div className="rounded border border-[#f3d9a4] dark:border-[#684a16] bg-[#fdf8ec] dark:bg-[#2a1f0c] py-1 px-0.5 text-[#9c6515] dark:text-[#f6c969]">
        <div className="text-[9px] opacity-75">T</div>
        <div className="font-bold truncate">{fmtNum(data.T)}</div>
      </div>
      <div className="rounded border border-[#bfd7f4] dark:border-[#234872] bg-[#eff6fe] dark:bg-[#102238] py-1 px-0.5 text-[#215691] dark:text-[#84baf4]">
        <div className="text-[9px] opacity-75">S</div>
        <div className="font-bold truncate">{fmtNum(data.S)}</div>
      </div>
      <div className="rounded border border-[#d5c6f7] dark:border-[#422f78] bg-[#f6f2fe] dark:bg-[#1e1638] py-1 px-0.5 text-[#5837a6] dark:text-[#b7a2f4]">
        <div className="text-[9px] opacity-75">I</div>
        <div className="font-bold truncate">{fmtNum(data.I)}</div>
      </div>
      <div className="rounded border border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] py-1 px-0.5 text-[#a72424] dark:text-[#f59090]">
        <div className="text-[9px] opacity-75">A</div>
        <div className="font-bold truncate">{fmtNum(data.A)}</div>
      </div>
    </div>
    <div className="mt-1.5 text-right font-mono-num text-[10px] text-[#64748b] dark:text-[#98a6c0]">
      Total {fmtNum(data.total)} catatan
    </div>
  </div>
);

export const PresensiKelasSiswaPanel: React.FC<PresensiKelasSiswaPanelProps> = ({ notify }) => {
  const [fbUser, setFbUser] = useState<User | null>(auth.currentUser);
  const [kelasList, setKelasList] = useState<PresensiKelasDoc[]>([]);
  const [counts, setCounts] = useState<{ kelasCount: number; siswaCount: number } | null>(null);
  const [loadingKelas, setLoadingKelas] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Dashboard filters
  const [tingkatFilter, setTingkatFilter] = useState<'Semua' | '10' | '11' | '12'>('Semua');
  const [genderFilter, setGenderFilter] = useState<'Semua' | Gender>('Semua');
  const [sortBy, setSortBy] = useState<'nama' | 'pct_desc' | 'pct_asc' | 'siswa_desc'>('nama');
  const [searchQuery, setSearchQuery] = useState('');
  const [layoutMode, setLayoutMode] = useState<'cards' | 'table'>('cards');

  // Selected Class drill-down
  const [selectedKelasId, setSelectedKelasId] = useState<string | null>(null);
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterSort, setRosterSort] = useState<'nama' | 'pct_asc' | 'pct_desc' | 'alfa_desc'>('nama');

  // Selected Student report card (fetched 1 doc from `presensi_siswa` on click + cached in memory)
  const studentCacheRef = useRef<Map<string, PresensiSiswaDoc>>(new Map());
  const [selectedSiswa, setSelectedSiswa] = useState<PresensiSiswaDoc | null>(null);
  const [loadingSiswa, setLoadingSiswa] = useState(false);
  const [raporTab, setRaporTab] = useState<'belajar' | 'asrama' | 'alquran'>('belajar');
  const [raporStatusFilter, setRaporStatusFilter] = useState<'ALL' | 'NON_H' | 'H' | 'T' | 'S' | 'I' | 'A'>('ALL');
  const [raporSearch, setRaporSearch] = useState('');

  // Importer state
  const [showImporter, setShowImporter] = useState(false);
  const [importingTarget, setImportingTarget] = useState<'kelas' | 'siswa' | null>(null);
  const [importProgress, setImportProgress] = useState<PresensiSesiImportProgress | null>(null);
  const kelasFileRef = useRef<HTMLInputElement | null>(null);
  const siswaFileRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
    });
    return () => unsub();
  }, []);

  const loadKelasData = useCallback(async () => {
    if (!auth.currentUser) return;
    setLoadingKelas(true);
    setErrorMsg(null);
    try {
      const [list, cnt] = await Promise.all([
        fetchPresensiKelasList(),
        getPresensiKelasAndSiswaCounts().catch(() => null),
      ]);
      setKelasList(list);
      if (cnt) setCounts(cnt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat presensi_kelas dari Firestore.');
    } finally {
      setLoadingKelas(false);
    }
  }, []);

  useEffect(() => {
    if (!fbUser) {
      setKelasList([]);
      setCounts(null);
      setSelectedKelasId(null);
      setSelectedSiswa(null);
      return;
    }
    loadKelasData();
  }, [fbUser, loadKelasData]);

  const handleGoogleLogin = async () => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      setFbUser(res.user);
      notify(`Terhubung ke Firestore (${firebaseConfig.projectId}) sebagai ${res.user.email}.`, 'success');
    } catch (err) {
      notify(formatFirebaseAuthError(err), 'error');
    }
  };

  // School-wide KPIs from all loaded classes
  const schoolSummary = useMemo(() => {
    const agg = (key: 'belajar' | 'asrama' | 'alquran' | 'total') => {
      let H = 0,
        S = 0,
        I = 0,
        A = 0,
        T = 0,
        total = 0;
      for (const k of kelasList) {
        const r = k.ringkasan[key];
        H += r.H;
        S += r.S;
        I += r.I;
        A += r.A;
        T += r.T;
        total += r.total;
      }
      const persen_hadir = total > 0 ? Math.round((H / total) * 10000) / 100 : 0;
      return { H, S, I, A, T, total, persen_hadir };
    };
    const totalSiswa = kelasList.reduce((sum, k) => sum + k.jumlah_siswa, 0);
    return {
      totalKelas: kelasList.length,
      totalSiswa,
      belajar: agg('belajar'),
      asrama: agg('asrama'),
      alquran: agg('alquran'),
      total: agg('total'),
    };
  }, [kelasList]);

  // Filtered classes
  const filteredKelas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = kelasList.filter((k) => {
      if (tingkatFilter !== 'Semua' && k.tingkat !== tingkatFilter) return false;
      if (genderFilter !== 'Semua' && k.gender !== genderFilter) return false;
      if (!q) return true;
      if (k.nama_kelas.toLowerCase().includes(q)) return true;
      return k.daftar_siswa.some(
        (s) =>
          s.nama_siswa.toLowerCase().includes(q) ||
          s.kamar.toLowerCase().includes(q) ||
          s.kelompok_alquran.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sortBy === 'pct_desc') {
      sorted.sort((a, b) => b.ringkasan.total.persen_hadir - a.ringkasan.total.persen_hadir);
    } else if (sortBy === 'pct_asc') {
      sorted.sort((a, b) => a.ringkasan.total.persen_hadir - b.ringkasan.total.persen_hadir);
    } else if (sortBy === 'siswa_desc') {
      sorted.sort((a, b) => b.jumlah_siswa - a.jumlah_siswa);
    } else {
      sorted.sort((a, b) => a.nama_kelas.localeCompare(b.nama_kelas, 'id', { numeric: true }));
    }
    return sorted;
  }, [kelasList, tingkatFilter, genderFilter, searchQuery, sortBy]);

  // Instant cross-class student matches when user types >= 2 chars in dashboard search
  const quickStudentMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    const results: Array<{ kelas: PresensiKelasDoc; siswa: PresensiKelasSiswaRow }> = [];
    for (const k of kelasList) {
      if (tingkatFilter !== 'Semua' && k.tingkat !== tingkatFilter) continue;
      if (genderFilter !== 'Semua' && k.gender !== genderFilter) continue;
      for (const s of k.daftar_siswa) {
        if (s.nama_siswa.toLowerCase().includes(q)) {
          results.push({ kelas: k, siswa: s });
          if (results.length >= 12) return results;
        }
      }
    }
    return results;
  }, [kelasList, tingkatFilter, genderFilter, searchQuery]);

  const selectedKelas = useMemo(
    () => kelasList.find((k) => k.id === selectedKelasId) || null,
    [kelasList, selectedKelasId]
  );

  // Filtered & sorted roster inside selected class
  const filteredRoster = useMemo(() => {
    if (!selectedKelas) return [];
    const q = rosterSearch.trim().toLowerCase();
    const list = selectedKelas.daftar_siswa.filter((s) => {
      if (!q) return true;
      return (
        s.nama_siswa.toLowerCase().includes(q) ||
        s.kamar.toLowerCase().includes(q) ||
        s.kelompok_alquran.toLowerCase().includes(q)
      );
    });
    const sorted = [...list];
    if (rosterSort === 'pct_asc') {
      sorted.sort((a, b) => a.ringkasan.total.persen_hadir - b.ringkasan.total.persen_hadir);
    } else if (rosterSort === 'pct_desc') {
      sorted.sort((a, b) => b.ringkasan.total.persen_hadir - a.ringkasan.total.persen_hadir);
    } else if (rosterSort === 'alfa_desc') {
      sorted.sort((a, b) => b.ringkasan.total.A - a.ringkasan.total.A);
    } else {
      sorted.sort((a, b) => a.nama_siswa.localeCompare(b.nama_siswa, 'id'));
    }
    return sorted;
  }, [selectedKelas, rosterSearch, rosterSort]);

  // Open individual student report card (1 read from `presensi_siswa/{id_siswa}` with cache)
  const handleOpenStudentRapor = async (siswaId: string, parentKelasId?: string) => {
    if (parentKelasId) setSelectedKelasId(parentKelasId);
    setRaporTab('belajar');
    setRaporStatusFilter('ALL');
    setRaporSearch('');

    const cached = studentCacheRef.current.get(siswaId);
    if (cached) {
      setSelectedSiswa(cached);
      return;
    }

    setLoadingSiswa(true);
    try {
      const docData = await fetchPresensiSiswaById(siswaId);
      if (!docData) {
        notify(
          `Dokumen rapor santri (${siswaId}) belum ditemukan di koleksi presensi_siswa. Pastikan presensi_persiswa_firestore.json sudah diimpor.`,
          'error'
        );
        return;
      }
      studentCacheRef.current.set(siswaId, docData);
      setSelectedSiswa(docData);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat rapor santri dari Firestore.', 'error');
    } finally {
      setLoadingSiswa(false);
    }
  };

  // Filtered logs inside Student Report Card active tab
  const filteredRaporBelajar = useMemo(() => {
    if (!selectedSiswa) return [];
    const q = raporSearch.trim().toLowerCase();
    return selectedSiswa.riwayat.belajar.filter((item) => {
      if (raporStatusFilter === 'NON_H' && item.status === 'H') return false;
      if (raporStatusFilter !== 'ALL' && raporStatusFilter !== 'NON_H' && item.status !== raporStatusFilter) {
        return false;
      }
      if (!q) return true;
      return `${item.tanggal} ${item.mapel} ${item.guru} ${item.keterangan || ''} ${item.materi || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [selectedSiswa, raporStatusFilter, raporSearch]);

  const filteredRaporAsrama = useMemo(() => {
    if (!selectedSiswa) return [];
    const q = raporSearch.trim().toLowerCase();
    return selectedSiswa.riwayat.asrama.filter((item) => {
      if (raporStatusFilter === 'NON_H' && item.status === 'H') return false;
      if (raporStatusFilter !== 'ALL' && raporStatusFilter !== 'NON_H' && item.status !== raporStatusFilter) {
        return false;
      }
      if (!q) return true;
      return `${item.tanggal} ${item.kegiatan} ${item.musyrif} ${item.keterangan || ''} ${item.catatan || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [selectedSiswa, raporStatusFilter, raporSearch]);

  const filteredRaporAlquran = useMemo(() => {
    if (!selectedSiswa) return [];
    const q = raporSearch.trim().toLowerCase();
    return selectedSiswa.riwayat.alquran.filter((item) => {
      if (raporStatusFilter === 'NON_H' && item.status === 'H') return false;
      if (raporStatusFilter !== 'ALL' && raporStatusFilter !== 'NON_H' && item.status !== raporStatusFilter) {
        return false;
      }
      if (!q) return true;
      return `${item.tanggal} ${item.pengampu} ${item.keterangan || ''} ${item.tilawah || ''} ${item.murajaah || ''} ${item.setoran || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [selectedSiswa, raporStatusFilter, raporSearch]);

  // Exports (CSV, Excel, PDF)
  const handleExportAllClassesPdf = async () => {
    if (filteredKelas.length === 0) {
      notify('Belum ada data kelas yang dapat diunduh.', 'error');
      return;
    }
    await preloadKopAssets();
    const headers = [
      'No',
      'Nama Kelas',
      'Tingkat',
      'Wilayah',
      'Santri',
      'Belajar %',
      'Asrama %',
      'Al-Quran %',
      'Total %',
      'H',
      'T',
      'S',
      'I',
      'A',
    ];
    const rows = filteredKelas.map((k, idx) => [
      String(idx + 1),
      k.nama_kelas,
      `Kelas ${k.tingkat}`,
      k.gender,
      String(k.jumlah_siswa),
      fmtPct(k.ringkasan.belajar.persen_hadir),
      fmtPct(k.ringkasan.asrama.persen_hadir),
      fmtPct(k.ringkasan.alquran.persen_hadir),
      fmtPct(k.ringkasan.total.persen_hadir),
      fmtNum(k.ringkasan.total.H),
      fmtNum(k.ringkasan.total.T),
      fmtNum(k.ringkasan.total.S),
      fmtNum(k.ringkasan.total.I),
      fmtNum(k.ringkasan.total.A),
    ]);
    downloadTableReportPdf({
      title: 'REKAP PRESENSI SEMUA KELAS (CLOUD FIRESTORE)',
      subtitle: `Tingkat: ${tingkatFilter} · Wilayah: ${genderFilter} · Total ${filteredKelas.length} Kelas`,
      metaRows: [
        ['Total Kelas', `${filteredKelas.length} Kelas`],
        ['Total Santri', `${fmtNum(filteredKelas.reduce((acc, k) => acc + k.jumlah_siswa, 0))} Santri`],
        ['Rata-Rata Kehadiran Total', fmtPct(schoolSummary.total.persen_hadir)],
      ],
      headers,
      rows,
      filename: `rekap_presensi_semua_kelas_${tingkatFilter.toLowerCase()}_${genderFilter.toLowerCase()}.pdf`,
      landscape: true,
    });
    notify(`Rekap PDF ${filteredKelas.length} kelas berhasil diunduh.`, 'success');
  };

  const handleExportAllClassesExcel = () => {
    if (filteredKelas.length === 0) {
      notify('Belum ada data kelas yang dapat diunduh.', 'error');
      return;
    }
    const kelasHeaders = [
      'No',
      'Nama Kelas',
      'Tingkat',
      'Wilayah',
      'Jumlah Santri',
      'Belajar (%)',
      'Asrama (%)',
      'Al-Quran (%)',
      'Total (%)',
      'H',
      'T',
      'S',
      'I',
      'A',
      'Total Log',
    ];
    const kelasRows = filteredKelas.map((k, idx) => [
      idx + 1,
      k.nama_kelas,
      `Kelas ${k.tingkat}`,
      k.gender,
      k.jumlah_siswa,
      k.ringkasan.belajar.persen_hadir,
      k.ringkasan.asrama.persen_hadir,
      k.ringkasan.alquran.persen_hadir,
      k.ringkasan.total.persen_hadir,
      k.ringkasan.total.H,
      k.ringkasan.total.T,
      k.ringkasan.total.S,
      k.ringkasan.total.I,
      k.ringkasan.total.A,
      k.ringkasan.total.total,
    ]);

    const siswaHeaders = [
      'No',
      'Kelas',
      'Tingkat',
      'Wilayah',
      'Nama Santri',
      'Kamar',
      'Kelompok Al-Quran',
      'Belajar (%)',
      'Asrama (%)',
      'Al-Quran (%)',
      'Total (%)',
      'H',
      'T',
      'S',
      'I',
      'A',
      'Total Log',
    ];
    const siswaRows: Array<Array<string | number>> = [];
    let no = 1;
    for (const k of filteredKelas) {
      for (const s of k.daftar_siswa) {
        siswaRows.push([
          no++,
          k.nama_kelas,
          `Kelas ${k.tingkat}`,
          k.gender,
          s.nama_siswa,
          s.kamar || '-',
          s.kelompok_alquran || '-',
          s.ringkasan.belajar.persen_hadir,
          s.ringkasan.asrama.persen_hadir,
          s.ringkasan.alquran.persen_hadir,
          s.ringkasan.total.persen_hadir,
          s.ringkasan.total.H,
          s.ringkasan.total.T,
          s.ringkasan.total.S,
          s.ringkasan.total.I,
          s.ringkasan.total.A,
          s.ringkasan.total.total,
        ]);
      }
    }

    downloadExcelSheets(
      `rekap_presensi_semua_kelas_${tingkatFilter.toLowerCase()}_${genderFilter.toLowerCase()}.xlsx`,
      [
        { name: 'Rekap_Semua_Kelas', rows: [kelasHeaders, ...kelasRows] },
        { name: 'Rekap_Semua_Santri', rows: [siswaHeaders, ...siswaRows] },
      ],
    );
    notify(
      `Excel 2 sheet (${filteredKelas.length} kelas & ${fmtNum(siswaRows.length)} santri) berhasil diunduh.`,
      'success',
    );
  };

  const handleExportClassCsv = (kls: PresensiKelasDoc) => {
    const headers = [
      'No',
      'Nama Santri',
      'Kamar',
      'Kelompok Al-Quran',
      'Belajar (%)',
      'Asrama (%)',
      'Al-Quran (%)',
      'Total (%)',
      'H',
      'T',
      'S',
      'I',
      'A',
      'Total Log',
    ];
    const rows = kls.daftar_siswa.map((s, idx) => [
      String(idx + 1),
      s.nama_siswa,
      s.kamar || '-',
      s.kelompok_alquran || '-',
      String(s.ringkasan.belajar.persen_hadir),
      String(s.ringkasan.asrama.persen_hadir),
      String(s.ringkasan.alquran.persen_hadir),
      String(s.ringkasan.total.persen_hadir),
      String(s.ringkasan.total.H),
      String(s.ringkasan.total.T),
      String(s.ringkasan.total.S),
      String(s.ringkasan.total.I),
      String(s.ringkasan.total.A),
      String(s.ringkasan.total.total),
    ]);
    downloadCsv(`rekap_presensi_${kls.id}.csv`, [headers, ...rows]);
    notify(`Rekap kelas ${kls.nama_kelas} berhasil diunduh sebagai CSV.`, 'success');
  };

  const handleExportClassPdf = async (kls: PresensiKelasDoc) => {
    await preloadKopAssets();
    const headers = [
      'No',
      'Nama Santri',
      'Kamar',
      'Halaqah',
      'Belajar',
      'Asrama',
      'Al-Quran',
      'Total',
      'H',
      'T',
      'S',
      'I',
      'A',
    ];
    const rows = kls.daftar_siswa.map((s, idx) => [
      String(idx + 1),
      s.nama_siswa,
      s.kamar || '-',
      s.kelompok_alquran || '-',
      fmtPct(s.ringkasan.belajar.persen_hadir),
      fmtPct(s.ringkasan.asrama.persen_hadir),
      fmtPct(s.ringkasan.alquran.persen_hadir),
      fmtPct(s.ringkasan.total.persen_hadir),
      String(s.ringkasan.total.H),
      String(s.ringkasan.total.T),
      String(s.ringkasan.total.S),
      String(s.ringkasan.total.I),
      String(s.ringkasan.total.A),
    ]);
    downloadTableReportPdf({
      title: `REKAP PRESENSI PER KELAS — ${kls.nama_kelas}`,
      subtitle: `Tingkat ${kls.tingkat} · Wilayah ${kls.gender} · ${kls.jumlah_siswa} Santri`,
      metaRows: [
        ['Kelas', kls.nama_kelas],
        ['Wilayah / Tingkat', `${kls.gender} / Kelas ${kls.tingkat}`],
        [
          'Capaian Kehadiran',
          `Total ${fmtPct(kls.ringkasan.total.persen_hadir)} (Belajar ${fmtPct(kls.ringkasan.belajar.persen_hadir)} · Asrama ${fmtPct(kls.ringkasan.asrama.persen_hadir)} · Al-Quran ${fmtPct(kls.ringkasan.alquran.persen_hadir)})`,
        ],
      ],
      headers,
      rows,
      filename: `rekap_presensi_${kls.id}.pdf`,
      landscape: true,
    });
    notify(`Rekap PDF kelas ${kls.nama_kelas} berhasil diunduh.`, 'success');
  };

  const handleExportClassExcel = (kls: PresensiKelasDoc) => {
    const headers = [
      'No',
      'Nama Santri',
      'Kamar',
      'Kelompok Al-Quran',
      'Belajar (%)',
      'Asrama (%)',
      'Al-Quran (%)',
      'Total (%)',
      'H',
      'T',
      'S',
      'I',
      'A',
      'Total Log',
    ];
    const rows = kls.daftar_siswa.map((s, idx) => [
      idx + 1,
      s.nama_siswa,
      s.kamar || '-',
      s.kelompok_alquran || '-',
      s.ringkasan.belajar.persen_hadir,
      s.ringkasan.asrama.persen_hadir,
      s.ringkasan.alquran.persen_hadir,
      s.ringkasan.total.persen_hadir,
      s.ringkasan.total.H,
      s.ringkasan.total.T,
      s.ringkasan.total.S,
      s.ringkasan.total.I,
      s.ringkasan.total.A,
      s.ringkasan.total.total,
    ]);
    const summaryRows: Array<Array<string | number>> = [
      ['Komponen', 'Hadir (H)', 'Terlambat (T)', 'Sakit (S)', 'Izin (I)', 'Alfa (A)', 'Total Catatan', '% Hadir'],
      [
        'Total Gabungan',
        kls.ringkasan.total.H,
        kls.ringkasan.total.T,
        kls.ringkasan.total.S,
        kls.ringkasan.total.I,
        kls.ringkasan.total.A,
        kls.ringkasan.total.total,
        kls.ringkasan.total.persen_hadir,
      ],
      [
        'Belajar (Akademik)',
        kls.ringkasan.belajar.H,
        kls.ringkasan.belajar.T,
        kls.ringkasan.belajar.S,
        kls.ringkasan.belajar.I,
        kls.ringkasan.belajar.A,
        kls.ringkasan.belajar.total,
        kls.ringkasan.belajar.persen_hadir,
      ],
      [
        'Asrama',
        kls.ringkasan.asrama.H,
        kls.ringkasan.asrama.T,
        kls.ringkasan.asrama.S,
        kls.ringkasan.asrama.I,
        kls.ringkasan.asrama.A,
        kls.ringkasan.asrama.total,
        kls.ringkasan.asrama.persen_hadir,
      ],
      [
        'Al-Quran',
        kls.ringkasan.alquran.H,
        kls.ringkasan.alquran.T,
        kls.ringkasan.alquran.S,
        kls.ringkasan.alquran.I,
        kls.ringkasan.alquran.A,
        kls.ringkasan.alquran.total,
        kls.ringkasan.alquran.persen_hadir,
      ],
    ];
    downloadExcelSheets(`rekap_presensi_${kls.id}.xlsx`, [
      { name: 'Daftar_Santri', rows: [headers, ...rows] },
      { name: 'Ringkasan_Kelas', rows: summaryRows },
    ]);
    notify(`Rekap Excel kelas ${kls.nama_kelas} berhasil diunduh.`, 'success');
  };

  const handleExportStudentRaporCsv = (siswa: PresensiSiswaDoc) => {
    const headers = ['Komponen', 'Tanggal', 'Aktivitas/Mapel', 'Petugas', 'Status', 'Keterangan', 'Catatan/Materi/Capaian'];
    const rows: string[][] = [];
    for (const r of siswa.riwayat.belajar) {
      rows.push(['Belajar', r.tanggal, r.mapel, r.guru, r.status, r.keterangan || '', r.materi || '']);
    }
    for (const r of siswa.riwayat.asrama) {
      rows.push(['Asrama', r.tanggal, r.kegiatan, r.musyrif, r.status, r.keterangan || '', r.catatan || '']);
    }
    for (const r of siswa.riwayat.alquran) {
      const cap = [
        r.tilawah ? `Tilawah: ${r.tilawah}` : '',
        r.murajaah ? `Murajaah: ${r.murajaah}` : '',
        r.setoran ? `Setoran: ${r.setoran}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      rows.push(['Al-Quran', r.tanggal, 'Halaqah Al-Quran', r.pengampu, r.status, r.keterangan || '', cap]);
    }
    downloadCsv(`rapor_presensi_${siswa.id}.csv`, [headers, ...rows]);
    notify(`Rapor presensi ${siswa.identitas.nama_siswa} berhasil diunduh sebagai CSV.`, 'success');
  };

  const handleExportStudentRaporPdf = async (siswa: PresensiSiswaDoc) => {
    await preloadKopAssets();
    const headers = ['No', 'Komponen', 'Tanggal', 'Aktivitas / Mapel', 'Petugas', 'Status', 'Keterangan / Catatan'];
    const rows: string[][] = [];
    let no = 1;
    for (const r of siswa.riwayat.belajar) {
      rows.push([
        String(no++),
        'Belajar',
        r.tanggal,
        r.mapel,
        r.guru || '-',
        r.status,
        [r.keterangan, r.materi].filter(Boolean).join(' · ') || '-',
      ]);
    }
    for (const r of siswa.riwayat.asrama) {
      rows.push([
        String(no++),
        'Asrama',
        r.tanggal,
        r.kegiatan,
        r.musyrif || '-',
        r.status,
        [r.keterangan, r.catatan].filter(Boolean).join(' · ') || '-',
      ]);
    }
    for (const r of siswa.riwayat.alquran) {
      const cap = [
        r.keterangan || '',
        r.tilawah ? `Tilawah: ${r.tilawah}` : '',
        r.murajaah ? `Murajaah: ${r.murajaah}` : '',
        r.setoran ? `Setoran: ${r.setoran}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      rows.push([String(no++), 'Al-Quran', r.tanggal, 'Halaqah Al-Quran', r.pengampu || '-', r.status, cap || '-']);
    }
    downloadTableReportPdf({
      title: `RAPOR PRESENSI INDIVIDU SANTRI — ${siswa.identitas.nama_siswa}`,
      subtitle: `Kelas ${siswa.identitas.kelas} · Wilayah ${siswa.identitas.gender} · Kamar ${siswa.identitas.kamar || '-'}`,
      metaRows: [
        ['Nama Santri', siswa.identitas.nama_siswa],
        ['Kelas / Kamar', `${siswa.identitas.kelas} · ${siswa.identitas.kamar || '-'}`],
        [
          'Halaqah & Pengampu',
          `${siswa.identitas.kelompok_alquran || '-'} (${siswa.identitas.pengampu_alquran || '-'})`,
        ],
        [
          'Ringkasan Kehadiran',
          `Total ${fmtPct(siswa.ringkasan.total.persen_hadir)} (H:${siswa.ringkasan.total.H} · T:${siswa.ringkasan.total.T} · S:${siswa.ringkasan.total.S} · I:${siswa.ringkasan.total.I} · A:${siswa.ringkasan.total.A})`,
        ],
      ],
      headers,
      rows,
      filename: `rapor_presensi_${siswa.id}.pdf`,
      landscape: true,
    });
    notify(`Rapor PDF ${siswa.identitas.nama_siswa} berhasil diunduh.`, 'success');
  };

  const handleExportStudentRaporExcel = (siswa: PresensiSiswaDoc) => {
    const ringkasanRows: Array<Array<string | number>> = [
      ['Identitas', 'Nilai'],
      ['Nama Santri', siswa.identitas.nama_siswa],
      ['Kelas', siswa.identitas.kelas],
      ['Wilayah', siswa.identitas.gender],
      ['Kamar', siswa.identitas.kamar || '-'],
      ['Halaqah Al-Quran', siswa.identitas.kelompok_alquran || '-'],
      ['Pengampu Al-Quran', siswa.identitas.pengampu_alquran || '-'],
      ['', ''],
      ['Komponen', 'H', 'T', 'S', 'I', 'A', 'Total', '% Hadir'],
      [
        'Total Gabungan',
        siswa.ringkasan.total.H,
        siswa.ringkasan.total.T,
        siswa.ringkasan.total.S,
        siswa.ringkasan.total.I,
        siswa.ringkasan.total.A,
        siswa.ringkasan.total.total,
        siswa.ringkasan.total.persen_hadir,
      ],
      [
        'Belajar',
        siswa.ringkasan.belajar.H,
        siswa.ringkasan.belajar.T,
        siswa.ringkasan.belajar.S,
        siswa.ringkasan.belajar.I,
        siswa.ringkasan.belajar.A,
        siswa.ringkasan.belajar.total,
        siswa.ringkasan.belajar.persen_hadir,
      ],
      [
        'Asrama',
        siswa.ringkasan.asrama.H,
        siswa.ringkasan.asrama.T,
        siswa.ringkasan.asrama.S,
        siswa.ringkasan.asrama.I,
        siswa.ringkasan.asrama.A,
        siswa.ringkasan.asrama.total,
        siswa.ringkasan.asrama.persen_hadir,
      ],
      [
        'Al-Quran',
        siswa.ringkasan.alquran.H,
        siswa.ringkasan.alquran.T,
        siswa.ringkasan.alquran.S,
        siswa.ringkasan.alquran.I,
        siswa.ringkasan.alquran.A,
        siswa.ringkasan.alquran.total,
        siswa.ringkasan.alquran.persen_hadir,
      ],
    ];
    const belajarRows: Array<Array<string | number>> = [
      ['Tanggal', 'Mata Pelajaran', 'Guru', 'Status', 'Keterangan', 'Materi'],
      ...siswa.riwayat.belajar.map((r) => [r.tanggal, r.mapel, r.guru || '-', r.status, r.keterangan || '', r.materi || '']),
    ];
    const asramaRows: Array<Array<string | number>> = [
      ['Tanggal', 'Kegiatan', 'Musyrif/Musyrifah', 'Status', 'Keterangan', 'Catatan'],
      ...siswa.riwayat.asrama.map((r) => [r.tanggal, r.kegiatan, r.musyrif || '-', r.status, r.keterangan || '', r.catatan || '']),
    ];
    const quranRows: Array<Array<string | number>> = [
      ['Tanggal', 'Pengampu', 'Status', 'Keterangan', 'Tilawah', 'Murajaah', 'Setoran'],
      ...siswa.riwayat.alquran.map((r) => [
        r.tanggal,
        r.pengampu || '-',
        r.status,
        r.keterangan || '',
        r.tilawah || '',
        r.murajaah || '',
        r.setoran || '',
      ]),
    ];
    downloadExcelSheets(`rapor_presensi_${siswa.id}.xlsx`, [
      { name: 'Ringkasan_Santri', rows: ringkasanRows },
      { name: 'Riwayat_Belajar', rows: belajarRows },
      { name: 'Riwayat_Asrama', rows: asramaRows },
      { name: 'Riwayat_AlQuran', rows: quranRows },
    ]);
    notify(`Rapor Excel 4 sheet (${siswa.identitas.nama_siswa}) berhasil diunduh.`, 'success');
  };

  // Direct Browser JSON Importers
  const handleImportJson = async (
    target: 'kelas' | 'siswa',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingTarget(target);
    setImportProgress(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        throw new Error('File JSON harus berupa array dokumen Firestore.');
      }
      notify(
        `Mengunggah ${fmtNum(parsed.length)} dokumen ke koleksi "${target === 'kelas' ? 'presensi_kelas' : 'presensi_siswa'}"...`,
        'info'
      );
      const res =
        target === 'kelas'
          ? await importPresensiKelasJsonToFirestore(parsed, (p) => setImportProgress(p), controller.signal)
          : await importPresensiSiswaJsonToFirestore(parsed, (p) => setImportProgress(p), controller.signal);

      studentCacheRef.current.clear();
      await loadKelasData();
      notify(
        `Selesai! ${fmtNum(res.imported)} dokumen masuk ke koleksi "${
          target === 'kelas' ? 'presensi_kelas' : 'presensi_siswa'
        }"${res.skipped > 0 ? ` (${fmtNum(res.skipped)} dilewati)` : ''}.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengimpor file JSON.', 'error');
    } finally {
      setImportingTarget(null);
      abortRef.current = null;
      if (kelasFileRef.current) kelasFileRef.current.value = '';
      if (siswaFileRef.current) siswaFileRef.current.value = '';
    }
  };

  // Auth gate
  if (!fbUser) {
    return (
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-6 sm:p-8 text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#eef2fa] dark:bg-[#1c2742] text-[#243b73] dark:text-[#9bb4f5]">
          <Cloud className="h-6 w-6" />
        </div>
        <div className="max-w-lg mx-auto space-y-1.5">
          <h3 className="font-display text-base font-bold text-[#16233f] dark:text-white">
            Hubungkan Google Auth untuk Membuka Rapor Kelas &amp; Siswa Cloud
          </h3>
          <p className="text-xs text-[#556275] dark:text-[#98a6c0] leading-relaxed">
            Koleksi <span className="font-mono-num font-semibold text-[#16233f] dark:text-white">presensi_kelas</span> (22 kelas) dan{' '}
            <span className="font-mono-num font-semibold text-[#16233f] dark:text-white">presensi_siswa</span> (642 santri) tersimpan
            aman di Firestore proyek <span className="font-mono-num font-semibold">{firebaseConfig.projectId}</span>.
          </p>
        </div>
        <button
          type="button"
          onClick={handleGoogleLogin}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-5 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] transition-colors cursor-pointer"
        >
          <LogIn className="h-4 w-4" />
          Login Google (Firebase Auth)
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 min-w-0">
      {/* Top Header + Breadcrumbs + Importer Toggle */}
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-4 sm:p-5 space-y-4 min-w-0">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between min-w-0">
          <div className="flex items-start gap-3 min-w-0">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eef2fa] dark:bg-[#1c2742] text-[#243b73] dark:text-[#9bb4f5]">
              <GraduationCap className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm sm:text-base font-bold text-[#16233f] dark:text-white">
                  Dashboard Kelas &amp; Rapor Presensi Santri
                </h3>
                {counts && (
                  <>
                    <span className="rounded-md border border-[#c7d6f2] dark:border-[#2d406d] bg-[#eef2fa] dark:bg-[#192647] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5]">
                      {fmtNum(counts.kelasCount)} kelas
                    </span>
                    <span className="rounded-md border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#176944] dark:text-[#6ee7b7]">
                      {fmtNum(counts.siswaCount)} rapor santri
                    </span>
                  </>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#556275] dark:text-[#98a6c0]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSiswa(null);
                    setSelectedKelasId(null);
                  }}
                  className={`font-semibold hover:underline cursor-pointer ${
                    !selectedKelas && !selectedSiswa ? 'text-[#243b73] dark:text-[#9bb4f5]' : ''
                  }`}
                >
                  Daftar Kelas
                </button>
                {selectedKelas && (
                  <>
                    <ChevronRight className="h-3.5 w-3.5" />
                    <button
                      type="button"
                      onClick={() => setSelectedSiswa(null)}
                      className={`font-semibold hover:underline cursor-pointer ${
                        !selectedSiswa ? 'text-[#243b73] dark:text-[#9bb4f5]' : ''
                      }`}
                    >
                      {selectedKelas.nama_kelas}
                    </button>
                  </>
                )}
                {selectedSiswa && (
                  <>
                    <ChevronRight className="h-3.5 w-3.5" />
                    <span className="font-semibold text-[#243b73] dark:text-[#9bb4f5]">
                      {selectedSiswa.identitas.nama_siswa}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowImporter((v) => !v)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                showImporter
                  ? 'border-[#243b73] bg-[#243b73] text-white dark:border-[#9bb4f5] dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                  : 'border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] text-[#16233f] dark:text-[#e6ecf7] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742]'
              }`}
            >
              <CloudUpload className="h-3.5 w-3.5" />
              Import JSON Kelas &amp; Siswa
            </button>

            <button
              type="button"
              disabled={loadingKelas}
              onClick={loadKelasData}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-semibold text-[#16233f] dark:text-[#e6ecf7] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingKelas ? 'animate-spin' : ''}`} />
              Muat Ulang
            </button>
          </div>
        </div>

        {/* Collapsible Direct Browser JSON Importer for BOTH presensi_kelas & presensi_siswa */}
        {showImporter && (
          <div className="rounded-xl border border-[#c7d6f2] dark:border-[#2d406d] bg-[#f6f8fc] dark:bg-[#0e1424] p-4 space-y-3 min-w-0">
            <div className="flex items-start gap-2.5 min-w-0">
              <FileJson className="h-4 w-4 mt-0.5 text-[#243b73] dark:text-[#9bb4f5] shrink-0" />
              <div className="text-xs text-[#16233f] dark:text-[#e6ecf7] min-w-0">
                <div className="font-bold">
                  Import Langsung ke Firestore Cloud ({firebaseConfig.projectId})
                </div>
                <p className="mt-0.5 text-[11px] text-[#556275] dark:text-[#98a6c0]">
                  Unggah <span className="font-mono-num">presensi_perkelas_firestore.json</span> (22 dok) dan{' '}
                  <span className="font-mono-num">presensi_persiswa_firestore.json</span> (642 dok) langsung dari browser tanpa perlu skrip Node.js.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                ref={kelasFileRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => handleImportJson('kelas', e)}
                className="hidden"
              />
              <input
                ref={siswaFileRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => handleImportJson('siswa', e)}
                className="hidden"
              />

              <button
                type="button"
                disabled={importingTarget !== null}
                onClick={() => kelasFileRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 py-2.5 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] disabled:opacity-40 cursor-pointer"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                1. Import presensi_perkelas_firestore.json (22 dok)
              </button>

              <button
                type="button"
                disabled={importingTarget !== null}
                onClick={() => siswaFileRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-lg border border-[#243b73] dark:border-[#9bb4f5] bg-white dark:bg-[#151d33] px-4 py-2.5 text-xs font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-[#eef2fa] dark:hover:bg-[#1c2742] disabled:opacity-40 cursor-pointer"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                2. Import presensi_persiswa_firestore.json (642 dok)
              </button>
            </div>

            {importingTarget && importProgress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] font-mono-num text-[#16233f] dark:text-[#e6ecf7]">
                  <span>
                    Mengunggah {importingTarget === 'kelas' ? 'presensi_kelas' : 'presensi_siswa'} · Batch{' '}
                    {importProgress.batchIndex}/{importProgress.totalBatches} ({fmtNum(importProgress.imported)}/
                    {fmtNum(importProgress.total)})
                  </span>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="font-sans font-semibold text-[#a72424] dark:text-[#f59090] hover:underline cursor-pointer"
                  >
                    Batalkan
                  </button>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#dde3ec] dark:bg-[#273454]">
                  <div
                    className="h-full bg-[#243b73] dark:bg-[#9bb4f5] transition-all duration-200"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round((importProgress.processed / Math.max(1, importProgress.total)) * 100)
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] p-4 text-xs text-[#a72424] dark:text-[#f59090]">
          <div className="font-bold">Gagal memuat data Firestore</div>
          <div className="mt-1 font-mono-num break-all">{errorMsg}</div>
        </div>
      )}

      {/* Loading overlay when fetching 1 student doc */}
      {loadingSiswa && (
        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-12 flex items-center justify-center gap-2 text-xs text-[#556275] dark:text-[#98a6c0]">
          <Loader2 className="h-4 w-4 animate-spin text-[#243b73] dark:text-[#9bb4f5]" />
          Mengambil dokumen rapor santri dari Firestore (presensi_siswa)...
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 3: PROFIL / RAPOR PRESENSI SISWA (`presensi_siswa/{id_siswa}`) */}
      {/* =================================================================== */}
      {!loadingSiswa && selectedSiswa && (
        <div className="space-y-4">
          {/* Student Identity Header */}
          <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setSelectedSiswa(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Kembali ke {selectedKelas ? selectedKelas.nama_kelas : 'Daftar Kelas'}
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="font-display text-lg font-bold text-[#16233f] dark:text-white">
                    {selectedSiswa.identitas.nama_siswa}
                  </h4>
                  <span className="rounded-md border border-[#c7d6f2] dark:border-[#2d406d] bg-[#eef2fa] dark:bg-[#192647] px-2 py-0.5 text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5]">
                    {selectedSiswa.identitas.kelas}
                  </span>
                  <span className="rounded-md border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] px-2 py-0.5 text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">
                    {selectedSiswa.identitas.gender}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[#556275] dark:text-[#98a6c0]">
                  <span>
                    Kamar: <strong className="text-[#16233f] dark:text-white">{selectedSiswa.identitas.kamar || '-'}</strong>
                  </span>
                  <span>
                    Halaqah Al-Quran:{' '}
                    <strong className="text-[#16233f] dark:text-white">
                      {selectedSiswa.identitas.kelompok_alquran || '-'}
                    </strong>
                  </span>
                  <span>
                    Pengampu:{' '}
                    <strong className="text-[#16233f] dark:text-white">
                      {selectedSiswa.identitas.pengampu_alquran || '-'}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start">
                <button
                  type="button"
                  onClick={() => handleExportStudentRaporPdf(selectedSiswa)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] cursor-pointer whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Unduh PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleExportStudentRaporExcel(selectedSiswa)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-3 text-xs font-semibold text-[#176944] dark:text-[#6ee7b7] hover:bg-[#e1f6ec] dark:hover:bg-[#163829] cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Excel (4 Sheet)
                </button>
                <button
                  type="button"
                  onClick={() => handleExportStudentRaporCsv(selectedSiswa)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-semibold text-[#16233f] dark:text-white hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </button>
              </div>
            </div>

            {/* 4-card multi-component summary */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <RingkasanStatCard title="Kehadiran Total" data={selectedSiswa.ringkasan.total} highlight />
              <RingkasanStatCard title="Belajar (Akademik)" data={selectedSiswa.ringkasan.belajar} />
              <RingkasanStatCard title="Asrama" data={selectedSiswa.ringkasan.asrama} />
              <RingkasanStatCard title="Al-Quran" data={selectedSiswa.ringkasan.alquran} />
            </div>
          </div>

          {/* 3 History Tabs: Belajar | Asrama | Al-Quran */}
          <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden min-w-0">
            <div className="flex flex-col gap-3 border-b border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192d] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5">
                  {[
                    { id: 'belajar', label: `Belajar (${fmtNum(selectedSiswa.riwayat.belajar.length)})` },
                    { id: 'asrama', label: `Asrama (${fmtNum(selectedSiswa.riwayat.asrama.length)})` },
                    { id: 'alquran', label: `Al-Quran (${fmtNum(selectedSiswa.riwayat.alquran.length)})` },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setRaporTab(t.id as typeof raporTab);
                        setRaporStatusFilter('ALL');
                      }}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        raporTab === t.id
                          ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                          : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
                  <input
                    type="text"
                    value={raporSearch}
                    onChange={(e) => setRaporSearch(e.target.value)}
                    placeholder="Cari tanggal / mapel / catatan..."
                    className="h-8 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] pl-8 pr-2.5 text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {[
                  { id: 'ALL', label: 'Semua' },
                  { id: 'NON_H', label: 'Tidak Hadir' },
                  { id: 'H', label: 'H' },
                  { id: 'T', label: 'T' },
                  { id: 'S', label: 'S' },
                  { id: 'I', label: 'I' },
                  { id: 'A', label: 'A' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setRaporStatusFilter(f.id as typeof raporStatusFilter)}
                    className={`rounded-md px-2.5 py-1 font-mono-num text-[11px] font-semibold transition-colors cursor-pointer ${
                      raporStatusFilter === f.id
                        ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                        : 'border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] text-[#556275] dark:text-[#98a6c0]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-h-[560px]">
              {raporTab === 'belajar' && (
                <table className="ledger-table w-full text-left text-xs border-collapse">
                  <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Tanggal</th>
                      <th className="px-4 py-2.5 font-semibold">Mata Pelajaran</th>
                      <th className="px-4 py-2.5 font-semibold">Guru</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Keterangan</th>
                      <th className="px-4 py-2.5 font-semibold">Materi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                    {filteredRaporBelajar.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-xs text-[#64748b] dark:text-[#98a6c0]">
                          Tidak ada riwayat presensi Belajar yang sesuai filter.
                        </td>
                      </tr>
                    ) : (
                      filteredRaporBelajar.map((row, idx) => {
                        const stamp = STATUS_STAMPS[row.status] || {
                          label: row.status,
                          cls: 'border-[#dde3ec] bg-[#eef1f6] text-[#16233f]',
                        };
                        return (
                          <tr key={`${row.tanggal}-${row.mapel}-${idx}`} className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]">
                            <td className="px-4 py-2.5 font-mono-num whitespace-nowrap text-[#16233f] dark:text-white">
                              {row.tanggal}
                            </td>
                            <td className="px-4 py-2.5 font-semibold text-[#16233f] dark:text-white">{row.mapel}</td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea]">{row.guru || '—'}</td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-bold ${stamp.cls}`}
                              >
                                {row.status} · <span className="font-sans font-medium">{stamp.label}</span>
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea]">{row.keterangan || '—'}</td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea] max-w-xs">{row.materi || '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}

              {raporTab === 'asrama' && (
                <table className="ledger-table w-full text-left text-xs border-collapse">
                  <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Tanggal</th>
                      <th className="px-4 py-2.5 font-semibold">Kegiatan Asrama</th>
                      <th className="px-4 py-2.5 font-semibold">Musyrif / Musyrifah</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Keterangan</th>
                      <th className="px-4 py-2.5 font-semibold">Catatan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                    {filteredRaporAsrama.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-xs text-[#64748b] dark:text-[#98a6c0]">
                          Tidak ada riwayat presensi Asrama yang sesuai filter.
                        </td>
                      </tr>
                    ) : (
                      filteredRaporAsrama.map((row, idx) => {
                        const stamp = STATUS_STAMPS[row.status] || {
                          label: row.status,
                          cls: 'border-[#dde3ec] bg-[#eef1f6] text-[#16233f]',
                        };
                        return (
                          <tr key={`${row.tanggal}-${row.kegiatan}-${idx}`} className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]">
                            <td className="px-4 py-2.5 font-mono-num whitespace-nowrap text-[#16233f] dark:text-white">
                              {row.tanggal}
                            </td>
                            <td className="px-4 py-2.5 font-semibold text-[#16233f] dark:text-white">{row.kegiatan}</td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea]">{row.musyrif || '—'}</td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-bold ${stamp.cls}`}
                              >
                                {row.status} · <span className="font-sans font-medium">{stamp.label}</span>
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea]">{row.keterangan || '—'}</td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea] max-w-xs">{row.catatan || '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}

              {raporTab === 'alquran' && (
                <table className="ledger-table w-full text-left text-xs border-collapse">
                  <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Tanggal</th>
                      <th className="px-4 py-2.5 font-semibold">Pengampu</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Keterangan</th>
                      <th className="px-4 py-2.5 font-semibold">Tilawah</th>
                      <th className="px-4 py-2.5 font-semibold">Murajaah</th>
                      <th className="px-4 py-2.5 font-semibold">Setoran</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                    {filteredRaporAlquran.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-xs text-[#64748b] dark:text-[#98a6c0]">
                          Tidak ada riwayat presensi Al-Quran yang sesuai filter.
                        </td>
                      </tr>
                    ) : (
                      filteredRaporAlquran.map((row, idx) => {
                        const stamp = STATUS_STAMPS[row.status] || {
                          label: row.status,
                          cls: 'border-[#dde3ec] bg-[#eef1f6] text-[#16233f]',
                        };
                        return (
                          <tr key={`${row.tanggal}-${idx}`} className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]">
                            <td className="px-4 py-2.5 font-mono-num whitespace-nowrap text-[#16233f] dark:text-white">
                              {row.tanggal}
                            </td>
                            <td className="px-4 py-2.5 font-semibold text-[#16233f] dark:text-white">
                              {row.pengampu || '—'}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-bold ${stamp.cls}`}
                              >
                                {row.status} · <span className="font-sans font-medium">{stamp.label}</span>
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea]">{row.keterangan || '—'}</td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea]">{row.tilawah || '—'}</td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea]">{row.murajaah || '—'}</td>
                            <td className="px-4 py-2.5 text-[#4a5a75] dark:text-[#c7d3ea]">{row.setoran || '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 2: DAFTAR SISWA PER KELAS (`daftar_siswa` inside `presensi_kelas`) */}
      {/* =================================================================== */}
      {!loadingSiswa && !selectedSiswa && selectedKelas && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedKelasId(null);
                    setRosterSearch('');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Kembali ke Daftar 22 Kelas
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="font-display text-lg font-bold text-[#16233f] dark:text-white">
                    {selectedKelas.nama_kelas}
                  </h4>
                  <span className="rounded-md border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] px-2 py-0.5 text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">
                    Tingkat {selectedKelas.tingkat} · Wilayah {selectedKelas.gender}
                  </span>
                  <span className="rounded-md border border-[#c7d6f2] dark:border-[#2d406d] bg-[#eef2fa] dark:bg-[#192647] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5]">
                    {selectedKelas.jumlah_siswa} Santri
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start">
                <button
                  type="button"
                  onClick={() => handleExportClassPdf(selectedKelas)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] cursor-pointer whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Unduh PDF Kelas
                </button>
                <button
                  type="button"
                  onClick={() => handleExportClassExcel(selectedKelas)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-3 text-xs font-semibold text-[#176944] dark:text-[#6ee7b7] hover:bg-[#e1f6ec] dark:hover:bg-[#163829] cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Unduh Excel
                </button>
                <button
                  type="button"
                  onClick={() => handleExportClassCsv(selectedKelas)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-semibold text-[#16233f] dark:text-white hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <RingkasanStatCard title="Kehadiran Total Kelas" data={selectedKelas.ringkasan.total} highlight />
              <RingkasanStatCard title="Belajar (Akademik)" data={selectedKelas.ringkasan.belajar} />
              <RingkasanStatCard title="Asrama" data={selectedKelas.ringkasan.asrama} />
              <RingkasanStatCard title="Al-Quran" data={selectedKelas.ringkasan.alquran} />
            </div>
          </div>

          <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
            <div className="flex flex-col gap-2.5 border-b border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192d] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs font-semibold text-[#16233f] dark:text-white">
                Daftar Santri ({filteredRoster.length} / {selectedKelas.daftar_siswa.length}) — Klik nama santri untuk membuka rapor detail
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={rosterSort}
                  onChange={(e) => setRosterSort(e.target.value as typeof rosterSort)}
                  className="h-8 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-2.5 text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                >
                  <option value="nama">Urut: Nama A–Z</option>
                  <option value="pct_asc">Urut: % Hadir Terendah</option>
                  <option value="pct_desc">Urut: % Hadir Tertinggi</option>
                  <option value="alfa_desc">Urut: Alfa Terbanyak</option>
                </select>
                <div className="relative w-full sm:w-56">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
                  <input
                    type="text"
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                    placeholder="Cari nama, kamar, halaqah..."
                    className="h-8 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] pl-8 pr-2.5 text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto max-h-[600px]">
              <table className="ledger-table w-full text-left text-xs border-collapse">
                <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                  <tr>
                    <th className="w-10 px-3.5 py-2.5 font-semibold">No</th>
                    <th className="px-3.5 py-2.5 font-semibold">Nama Santri</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Kamar &amp; Halaqah</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Belajar</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Asrama</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Al-Quran</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Total</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">S · I · A · T</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Rapor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                  {filteredRoster.map((s, idx) => {
                    const tot = s.ringkasan.total;
                    return (
                      <tr
                        key={s.id_siswa || `${s.nama_siswa}-${idx}`}
                        onClick={() => handleOpenStudentRapor(s.id_siswa, selectedKelas.id)}
                        className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f] transition-colors cursor-pointer"
                      >
                        <td className="px-3.5 py-2.5 font-mono-num text-[#64748b] dark:text-[#98a6c0]">{idx + 1}</td>
                        <td className="px-3.5 py-2.5 font-semibold text-[#16233f] dark:text-white">{s.nama_siswa}</td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="text-[#16233f] dark:text-[#e6ecf7]">{s.kamar || '—'}</div>
                          <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">
                            {s.kelompok_alquran || '—'}
                          </div>
                        </td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono-num font-semibold ${pctToneClass(
                            s.ringkasan.belajar.persen_hadir
                          )}`}
                        >
                          {fmtPct(s.ringkasan.belajar.persen_hadir)}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono-num font-semibold ${pctToneClass(
                            s.ringkasan.asrama.persen_hadir
                          )}`}
                        >
                          {fmtPct(s.ringkasan.asrama.persen_hadir)}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono-num font-semibold ${pctToneClass(
                            s.ringkasan.alquran.persen_hadir
                          )}`}
                        >
                          {fmtPct(s.ringkasan.alquran.persen_hadir)}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono-num font-bold ${pctToneClass(tot.persen_hadir)}`}
                        >
                          {fmtPct(tot.persen_hadir)}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap font-mono-num text-[11px] text-[#4a5a75] dark:text-[#c7d3ea]">
                          S:{tot.S} · I:{tot.I} ·{' '}
                          <span className={tot.A > 0 ? 'font-bold text-[#c53030] dark:text-[#f27a7a]' : ''}>
                            A:{tot.A}
                          </span>{' '}
                          · T:{tot.T}
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenStudentRapor(s.id_siswa, selectedKelas.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-2.5 py-1 text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-[#eef2fa] dark:hover:bg-[#1c2742] cursor-pointer"
                          >
                            <UserCheck className="h-3 w-3" />
                            Buka Rapor
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 1: DASHBOARD & DAFTAR KELAS (`presensi_kelas`, 22 dokumen)     */}
      {/* =================================================================== */}
      {!loadingSiswa && !selectedSiswa && !selectedKelas && (
        <div className="space-y-4">
          {/* School-wide KPI summary strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <RingkasanStatCard
              title={`Sekolah (${schoolSummary.totalKelas} Kls · ${fmtNum(schoolSummary.totalSiswa)} Santri)`}
              data={schoolSummary.total}
              highlight
            />
            <RingkasanStatCard title="Belajar (Akademik)" data={schoolSummary.belajar} />
            <RingkasanStatCard title="Asrama" data={schoolSummary.asrama} />
            <RingkasanStatCard title="Al-Quran" data={schoolSummary.alquran} />
          </div>

          {/* Filter Toolbar (clean 2-row responsive layout, never overflows horizontally) */}
          <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5 space-y-2.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5">
                  {(['Semua', '10', '11', '12'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTingkatFilter(t)}
                      className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                        tingkatFilter === t
                          ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                          : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                      }`}
                    >
                      {t === 'Semua' ? 'Semua' : `Kelas ${t}`}
                    </button>
                  ))}
                </div>

                <div className="inline-flex rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5">
                  {(['Semua', 'Putra', 'Putri'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGenderFilter(g)}
                      className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                        genderFilter === g
                          ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                          : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="h-9 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-2.5 text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                >
                  <option value="nama">Urut: Nama Kelas</option>
                  <option value="pct_desc">Urut: % Hadir Tertinggi</option>
                  <option value="pct_asc">Urut: % Hadir Terendah</option>
                  <option value="siswa_desc">Urut: Jumlah Santri</option>
                </select>

                <div className="inline-flex rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5 shrink-0">
                  <button
                    type="button"
                    title="Tampilan Kartu"
                    onClick={() => setLayoutMode('cards')}
                    className={`flex h-8 w-8 items-center justify-center rounded-md cursor-pointer ${
                      layoutMode === 'cards'
                        ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                        : 'text-[#556275] dark:text-[#98a6c0]'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Tampilan Tabel"
                    onClick={() => setLayoutMode('table')}
                    className={`flex h-8 w-8 items-center justify-center rounded-md cursor-pointer ${
                      layoutMode === 'table'
                        ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                        : 'text-[#556275] dark:text-[#98a6c0]'
                    }`}
                  >
                    <Table2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama kelas, kamar, atau langsung ketik nama santri untuk membuka rapornya..."
                  className="h-9 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] pl-9 pr-3 text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
              </div>
              {filteredKelas.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportAllClassesPdf}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    PDF Semua Kelas
                  </button>
                  <button
                    type="button"
                    onClick={handleExportAllClassesExcel}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-3 text-xs font-semibold text-[#176944] dark:text-[#6ee7b7] hover:bg-[#e1f6ec] dark:hover:bg-[#163829] cursor-pointer whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Excel Semua Kelas
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Instant Student Search Results Banner */}
          {quickStudentMatches.length > 0 && (
            <div className="rounded-xl border border-[#c7d6f2] dark:border-[#2d406d] bg-[#f6f8fc] dark:bg-[#11192d] p-4 space-y-2.5">
              <div className="text-xs font-bold text-[#243b73] dark:text-[#9bb4f5]">
                Santri cocok dengan &ldquo;{searchQuery}&rdquo; — Klik untuk langsung buka Rapor Presensi
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {quickStudentMatches.map(({ kelas, siswa }) => (
                  <button
                    key={siswa.id_siswa}
                    type="button"
                    onClick={() => handleOpenStudentRapor(siswa.id_siswa, kelas.id)}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-3 py-2 text-left hover:border-[#243b73] dark:hover:border-[#9bb4f5] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#16233f] dark:text-white">
                        {siswa.nama_siswa}
                      </div>
                      <div className="truncate text-[10px] text-[#556275] dark:text-[#98a6c0]">
                        {kelas.nama_kelas} · {siswa.kamar || '—'}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 font-mono-num text-xs font-bold ${pctToneClass(
                        siswa.ringkasan.total.persen_hadir
                      )}`}
                    >
                      {fmtPct(siswa.ringkasan.total.persen_hadir)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Main Class List */}
          {loadingKelas ? (
            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] py-14 flex items-center justify-center gap-2 text-xs text-[#556275] dark:text-[#98a6c0]">
              <Loader2 className="h-4 w-4 animate-spin text-[#243b73] dark:text-[#9bb4f5]" />
              Memuat daftar kelas dari Firestore (presensi_kelas)...
            </div>
          ) : filteredKelas.length === 0 ? (
            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] py-14 px-6 text-center space-y-2">
              <Database className="mx-auto h-7 w-7 text-[#94a3b8]" />
              <div className="text-sm font-semibold text-[#16233f] dark:text-white">
                {kelasList.length === 0
                  ? 'Koleksi presensi_kelas masih kosong'
                  : 'Tidak ada kelas yang sesuai dengan filter'}
              </div>
              <p className="text-xs text-[#556275] dark:text-[#98a6c0] max-w-md mx-auto">
                {kelasList.length === 0
                  ? 'Klik tombol "Import JSON Kelas & Siswa" di atas untuk mengunggah presensi_perkelas_firestore.json dan presensi_persiswa_firestore.json langsung ke Firestore.'
                  : 'Coba ubah filter tingkat, wilayah, atau kata kunci pencarian.'}
              </p>
            </div>
          ) : layoutMode === 'cards' ? (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
              {filteredKelas.map((kls) => {
                const tot = kls.ringkasan.total;
                return (
                  <button
                    key={kls.id}
                    type="button"
                    onClick={() => setSelectedKelasId(kls.id)}
                    className="group min-w-0 text-left rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-4 hover:border-[#243b73] dark:hover:border-[#9bb4f5] transition-colors cursor-pointer space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="font-display text-sm font-bold text-[#16233f] dark:text-white group-hover:text-[#243b73] dark:group-hover:text-[#9bb4f5] transition-colors truncate" title={kls.nama_kelas}>
                          {kls.nama_kelas}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#556275] dark:text-[#98a6c0]">
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3 w-3" />
                            {kls.jumlah_siswa} santri
                          </span>
                          <span>·</span>
                          <span>{kls.gender}</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`font-mono-num text-lg font-bold ${pctToneClass(tot.persen_hadir)}`}>
                          {fmtPct(tot.persen_hadir)}
                        </div>
                        <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">Total Hadir</div>
                      </div>
                    </div>

                    {/* 3 component mini bars */}
                    <div className="space-y-1.5 border-t border-[#e8edf5] dark:border-[#24314f] pt-2.5">
                      {[
                        { label: 'Belajar', icon: BookOpen, data: kls.ringkasan.belajar },
                        { label: 'Asrama', icon: Building2, data: kls.ringkasan.asrama },
                        { label: 'Al-Quran', icon: GraduationCap, data: kls.ringkasan.alquran },
                      ].map((row) => (
                        <div key={row.label} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                          <span className="col-span-3 text-[#556275] dark:text-[#98a6c0] font-medium">
                            {row.label}
                          </span>
                          <div className="col-span-6 h-1.5 overflow-hidden rounded-full bg-[#e8edf5] dark:bg-[#24314f]">
                            <div
                              className={`h-full ${pctBarClass(row.data.persen_hadir)}`}
                              style={{ width: `${Math.min(100, Math.max(0, row.data.persen_hadir))}%` }}
                            />
                          </div>
                          <span
                            className={`col-span-3 text-right font-mono-num font-semibold ${pctToneClass(
                              row.data.persen_hadir
                            )}`}
                          >
                            {fmtPct(row.data.persen_hadir)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between border-t border-[#e8edf5] dark:border-[#24314f] pt-2 text-[11px]">
                      <span className="font-mono-num text-[#64748b] dark:text-[#98a6c0]">
                        S:{fmtNum(tot.S)} · I:{fmtNum(tot.I)} · A:{fmtNum(tot.A)} · T:{fmtNum(tot.T)}
                      </span>
                      <span className="inline-flex items-center gap-0.5 font-semibold text-[#243b73] dark:text-[#9bb4f5]">
                        Lihat Santri
                        <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="ledger-table w-full text-left text-xs border-collapse">
                  <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Nama Kelas</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Wilayah</th>
                      <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Santri</th>
                      <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Belajar</th>
                      <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Asrama</th>
                      <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Al-Quran</th>
                      <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Total</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">S · I · A · T</th>
                      <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                    {filteredKelas.map((kls) => {
                      const tot = kls.ringkasan.total;
                      return (
                        <tr
                          key={kls.id}
                          onClick={() => setSelectedKelasId(kls.id)}
                          className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f] cursor-pointer"
                        >
                          <td className="px-4 py-2.5 font-semibold text-[#16233f] dark:text-white">{kls.nama_kelas}</td>
                          <td className="px-4 py-2.5 text-[#556275] dark:text-[#98a6c0]">{kls.gender}</td>
                          <td className="px-4 py-2.5 text-right font-mono-num text-[#16233f] dark:text-white">
                            {kls.jumlah_siswa}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono-num font-semibold ${pctToneClass(
                              kls.ringkasan.belajar.persen_hadir
                            )}`}
                          >
                            {fmtPct(kls.ringkasan.belajar.persen_hadir)}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono-num font-semibold ${pctToneClass(
                              kls.ringkasan.asrama.persen_hadir
                            )}`}
                          >
                            {fmtPct(kls.ringkasan.asrama.persen_hadir)}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono-num font-semibold ${pctToneClass(
                              kls.ringkasan.alquran.persen_hadir
                            )}`}
                          >
                            {fmtPct(kls.ringkasan.alquran.persen_hadir)}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono-num font-bold ${pctToneClass(
                              tot.persen_hadir
                            )}`}
                          >
                            {fmtPct(tot.persen_hadir)}
                          </td>
                          <td className="px-4 py-2.5 font-mono-num text-[11px] text-[#556275] dark:text-[#98a6c0] whitespace-nowrap">
                            S:{fmtNum(tot.S)} · I:{fmtNum(tot.I)} · A:{fmtNum(tot.A)} · T:{fmtNum(tot.T)}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#243b73] dark:text-[#9bb4f5]">
                              Buka
                              <ChevronRight className="h-3.5 w-3.5" />
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
