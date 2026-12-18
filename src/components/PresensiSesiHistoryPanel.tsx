import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudUpload,
  Database,
  Download,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  Loader2,
  LogIn,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  fetchPresensiSesiPage,
  firebaseConfig,
  formatFirebaseAuthError,
  getPresensiSesiTotalCount,
  googleProvider,
  importPresensiSesiJsonToFirestore,
  onAuthStateChanged,
  signInWithPopup,
  type DocumentData,
  type DocumentSnapshot,
  type PresensiSesiImportProgress,
  type User,
} from '../firebase';
import type { Gender, PresensiSesiDoc, PresensiSesiKomponen } from '../types';
import {
  downloadCsv,
  downloadExcelSheets,
  downloadTableReportPdf,
  formatTanggalIndo,
  shiftDateStr,
} from '../utils/exportHelpers';
import { preloadKopAssets } from '../utils/pdfKopHelper';

interface PresensiSesiHistoryPanelProps {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const STATUS_STAMP_CLASSES: Record<string, { label: string; cls: string }> = {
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

const KOMPONEN_BADGE: Record<PresensiSesiKomponen, string> = {
  Belajar:
    'border-[#c7d6f2] bg-[#eef2fa] text-[#243b73] dark:border-[#2d406d] dark:bg-[#192647] dark:text-[#9bb4f5]',
  Asrama:
    'border-[#bde5d3] bg-[#f2fbf7] text-[#176944] dark:border-[#215940] dark:bg-[#10291e] dark:text-[#6ee7b7]',
  'Al-Quran':
    'border-[#d5c6f7] bg-[#f6f2fe] text-[#5837a6] dark:border-[#422f78] dark:bg-[#1e1638] dark:text-[#b7a2f4]',
  Ujian:
    'border-[#f3d9a4] bg-[#fdf8ec] text-[#9c6515] dark:border-[#684a16] dark:bg-[#2a1f0c] dark:text-[#f6c969]',
};

function formatNumber(n: number): string {
  return n.toLocaleString('id-ID');
}

export const PresensiSesiHistoryPanel: React.FC<PresensiSesiHistoryPanelProps> = ({ notify }) => {
  const [fbUser, setFbUser] = useState<User | null>(auth.currentUser);
  const [sessions, setSessions] = useState<PresensiSesiDoc[]>([]);
  const [lastDoc, setLastDoc] = useState<DocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [totalCloudCount, setTotalCloudCount] = useState<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters & Admin Recap Tab
  const [tanggal, setTanggal] = useState<string>('');
  const [komponenFilter, setKomponenFilter] = useState<'Semua' | PresensiSesiKomponen>('Semua');
  const [genderFilter, setGenderFilter] = useState<'Semua' | Gender>('Semua');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'sesi' | 'per_kelas' | 'per_guru' | 'per_mapel'>('sesi');

  // Detail modal state
  const [selectedSession, setSelectedSession] = useState<PresensiSesiDoc | null>(null);
  const [detailStatusFilter, setDetailStatusFilter] = useState<'ALL' | 'NON_H' | 'H' | 'T' | 'S' | 'I' | 'A'>('ALL');
  const [detailSearch, setDetailSearch] = useState('');

  // Browser JSON Importer state
  const [showImporter, setShowImporter] = useState(false);
  const [parsedJsonSessions, setParsedJsonSessions] = useState<unknown[] | null>(null);
  const [parsedFileName, setParsedFileName] = useState<string>('');
  const [parsedStats, setParsedStats] = useState<{
    total: number;
    belajar: number;
    asrama: number;
    alquran: number;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<PresensiSesiImportProgress | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
    });
    return () => unsub();
  }, []);

  const loadTotalCount = useCallback(async () => {
    if (!auth.currentUser) {
      setTotalCloudCount(null);
      return;
    }
    try {
      const count = await getPresensiSesiTotalCount();
      setTotalCloudCount(count);
    } catch {
      setTotalCloudCount(null);
    }
  }, []);

  const loadSessions = useCallback(
    async (opts?: { reset?: boolean; tanggalOverride?: string }) => {
      if (!auth.currentUser) return;
      const isReset = opts?.reset !== false;
      const activeTanggal = opts?.tanggalOverride !== undefined ? opts.tanggalOverride : tanggal;

      if (isReset) {
        setLoading(true);
        setErrorMsg(null);
      } else {
        setLoadingMore(true);
      }

      try {
        const res = await fetchPresensiSesiPage({
          tanggal: activeTanggal || undefined,
          pageSize: activeTanggal ? 200 : 60,
          cursor: isReset ? null : lastDoc,
        });

        if (isReset) {
          setSessions(res.items);
        } else {
          setSessions((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const merged = [...prev];
            for (const item of res.items) {
              if (!seen.has(item.id)) {
                seen.add(item.id);
                merged.push(item);
              }
            }
            return merged;
          });
        }
        setLastDoc(res.lastDoc);
        setHasMore(res.hasMore);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat sesi presensi dari Firestore.';
        setErrorMsg(msg);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [lastDoc, tanggal]
  );

  useEffect(() => {
    if (!fbUser) {
      setSessions([]);
      setLastDoc(null);
      setHasMore(false);
      setTotalCloudCount(null);
      return;
    }
    loadTotalCount();
    loadSessions({ reset: true, tanggalOverride: tanggal });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fbUser, tanggal]);

  const handleGoogleLogin = async () => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      setFbUser(res.user);
      notify(`Terhubung ke Firestore (${firebaseConfig.projectId}) sebagai ${res.user.email}.`, 'success');
    } catch (err) {
      notify(formatFirebaseAuthError(err), 'error');
    }
  };

  // Filtered sessions (client-side over the loaded page / full-day result)
  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (komponenFilter !== 'Semua' && s.komponen !== komponenFilter) return false;
      if (genderFilter !== 'Semua' && s.gender !== genderFilter) return false;
      if (!q) return true;
      const hay = `${s.unit} ${s.aktivitas_mapel} ${s.petugas} ${s.catatan_materi || ''} ${s.tanggal}`.toLowerCase();
      if (hay.includes(q)) return true;
      return s.siswa.some((st) => st.nama.toLowerCase().includes(q));
    });
  }, [sessions, komponenFilter, genderFilter, searchQuery]);

  // Aggregate KPI strictly from `ringkasan` (no need to traverse `siswa`)
  const summaryKpi = useMemo(() => {
    let totalH = 0;
    let totalT = 0;
    let totalS = 0;
    let totalI = 0;
    let totalA = 0;
    let totalRecords = 0;
    for (const s of filteredSessions) {
      totalH += s.ringkasan.H;
      totalT += s.ringkasan.T;
      totalS += s.ringkasan.S;
      totalI += s.ringkasan.I;
      totalA += s.ringkasan.A;
      totalRecords += s.ringkasan.total;
    }
    const hadirPct =
      totalRecords > 0 ? Math.round(((totalH + totalT) / totalRecords) * 1000) / 10 : 0;
    return { totalH, totalT, totalS, totalI, totalA, totalRecords, hadirPct };
  }, [filteredSessions]);

  // Admin Rekap Aggregations (Per Kelas / Unit, Per Guru / Petugas, Per Mapel / Aktivitas)
  const rekapPerKelas = useMemo(() => {
    const map = new Map<
      string,
      {
        unit: string;
        komponen: string;
        gender: string;
        sesi: number;
        petugasSet: Set<string>;
        mapelSet: Set<string>;
        H: number;
        T: number;
        S: number;
        I: number;
        A: number;
        total: number;
      }
    >();
    for (const s of filteredSessions) {
      const unit = s.unit || 'Umum / Lintas Unit';
      const key = `${unit}||${s.komponen}||${s.gender}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          unit,
          komponen: s.komponen,
          gender: s.gender,
          sesi: 0,
          petugasSet: new Set(),
          mapelSet: new Set(),
          H: 0,
          T: 0,
          S: 0,
          I: 0,
          A: 0,
          total: 0,
        };
        map.set(key, entry);
      }
      entry.sesi += 1;
      if (s.petugas) entry.petugasSet.add(s.petugas);
      if (s.aktivitas_mapel) entry.mapelSet.add(s.aktivitas_mapel);
      entry.H += s.ringkasan.H;
      entry.T += s.ringkasan.T;
      entry.S += s.ringkasan.S;
      entry.I += s.ringkasan.I;
      entry.A += s.ringkasan.A;
      entry.total += s.ringkasan.total;
    }
    return Array.from(map.values())
      .map((e) => ({
        ...e,
        pct: e.total > 0 ? Math.round(((e.H + e.T) / e.total) * 1000) / 10 : 0,
      }))
      .sort((a, b) => a.unit.localeCompare(b.unit, 'id', { numeric: true }));
  }, [filteredSessions]);

  const rekapPerGuru = useMemo(() => {
    const map = new Map<
      string,
      {
        petugas: string;
        komponenSet: Set<string>;
        unitSet: Set<string>;
        mapelSet: Set<string>;
        sesi: number;
        H: number;
        T: number;
        S: number;
        I: number;
        A: number;
        total: number;
      }
    >();
    for (const s of filteredSessions) {
      const petugas = s.petugas || 'Tanpa Nama Petugas';
      let entry = map.get(petugas);
      if (!entry) {
        entry = {
          petugas,
          komponenSet: new Set(),
          unitSet: new Set(),
          mapelSet: new Set(),
          sesi: 0,
          H: 0,
          T: 0,
          S: 0,
          I: 0,
          A: 0,
          total: 0,
        };
        map.set(petugas, entry);
      }
      entry.sesi += 1;
      entry.komponenSet.add(s.komponen);
      if (s.unit) entry.unitSet.add(s.unit);
      if (s.aktivitas_mapel) entry.mapelSet.add(s.aktivitas_mapel);
      entry.H += s.ringkasan.H;
      entry.T += s.ringkasan.T;
      entry.S += s.ringkasan.S;
      entry.I += s.ringkasan.I;
      entry.A += s.ringkasan.A;
      entry.total += s.ringkasan.total;
    }
    return Array.from(map.values())
      .map((e) => ({
        ...e,
        pct: e.total > 0 ? Math.round(((e.H + e.T) / e.total) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.sesi - a.sesi || a.petugas.localeCompare(b.petugas, 'id'));
  }, [filteredSessions]);

  const rekapPerMapel = useMemo(() => {
    const map = new Map<
      string,
      {
        mapel: string;
        komponen: string;
        petugasSet: Set<string>;
        unitSet: Set<string>;
        sesi: number;
        H: number;
        T: number;
        S: number;
        I: number;
        A: number;
        total: number;
      }
    >();
    for (const s of filteredSessions) {
      const mapel = s.aktivitas_mapel || 'Aktivitas Umum';
      const key = `${mapel}||${s.komponen}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          mapel,
          komponen: s.komponen,
          petugasSet: new Set(),
          unitSet: new Set(),
          sesi: 0,
          H: 0,
          T: 0,
          S: 0,
          I: 0,
          A: 0,
          total: 0,
        };
        map.set(key, entry);
      }
      entry.sesi += 1;
      if (s.petugas) entry.petugasSet.add(s.petugas);
      if (s.unit) entry.unitSet.add(s.unit);
      entry.H += s.ringkasan.H;
      entry.T += s.ringkasan.T;
      entry.S += s.ringkasan.S;
      entry.I += s.ringkasan.I;
      entry.A += s.ringkasan.A;
      entry.total += s.ringkasan.total;
    }
    return Array.from(map.values())
      .map((e) => ({
        ...e,
        pct: e.total > 0 ? Math.round(((e.H + e.T) / e.total) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.sesi - a.sesi || a.mapel.localeCompare(b.mapel, 'id'));
  }, [filteredSessions]);

  // Detail modal student rows
  const selectedStudents = useMemo(() => {
    if (!selectedSession) return [];
    const q = detailSearch.trim().toLowerCase();
    return selectedSession.siswa.filter((st) => {
      if (detailStatusFilter === 'NON_H' && st.status === 'H') return false;
      if (
        detailStatusFilter !== 'ALL' &&
        detailStatusFilter !== 'NON_H' &&
        st.status !== detailStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        st.nama.toLowerCase().includes(q) ||
        (st.keterangan || '').toLowerCase().includes(q) ||
        (st.tilawah || '').toLowerCase().includes(q) ||
        (st.murajaah || '').toLowerCase().includes(q) ||
        (st.setoran || '').toLowerCase().includes(q)
      );
    });
  }, [selectedSession, detailStatusFilter, detailSearch]);

  const hasQuranColumns = useMemo(() => {
    if (!selectedSession) return false;
    if (selectedSession.komponen === 'Al-Quran') return true;
    return selectedSession.siswa.some((st) => Boolean(st.tilawah || st.murajaah || st.setoran));
  }, [selectedSession]);

  const handleOpenDetail = (sesi: PresensiSesiDoc) => {
    setSelectedSession(sesi);
    setDetailStatusFilter('ALL');
    setDetailSearch('');
  };

  const handleExportSessionCsv = (sesi: PresensiSesiDoc) => {
    const headers = hasQuranColumns
      ? ['No', 'Tanggal', 'Komponen', 'Wilayah', 'Unit', 'Aktivitas/Mapel', 'Petugas', 'Nama Santri', 'Status', 'Keterangan', 'Tilawah', 'Murajaah', 'Setoran']
      : ['No', 'Tanggal', 'Komponen', 'Wilayah', 'Unit', 'Aktivitas/Mapel', 'Petugas', 'Nama Santri', 'Status', 'Keterangan'];

    const rows = sesi.siswa.map((st, idx) =>
      hasQuranColumns
        ? [
            String(idx + 1),
            sesi.tanggal,
            sesi.komponen,
            sesi.gender,
            sesi.unit || '-',
            sesi.aktivitas_mapel,
            sesi.petugas || '-',
            st.nama,
            st.status,
            st.keterangan || '',
            st.tilawah || '',
            st.murajaah || '',
            st.setoran || '',
          ]
        : [
            String(idx + 1),
            sesi.tanggal,
            sesi.komponen,
            sesi.gender,
            sesi.unit || '-',
            sesi.aktivitas_mapel,
            sesi.petugas || '-',
            st.nama,
            st.status,
            st.keterangan || '',
          ]
    );
    const safeUnit = (sesi.unit || 'umum').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
    downloadCsv(`presensi_sesi_${sesi.tanggal}_${sesi.komponen}_${safeUnit}.csv`, [headers, ...rows]);
    notify('Detail sesi presensi berhasil diunduh sebagai CSV.', 'success');
  };

  const handleExportSessionPdf = async (sesi: PresensiSesiDoc) => {
    await preloadKopAssets();
    const isQuran =
      sesi.komponen === 'Al-Quran' || sesi.siswa.some((st) => Boolean(st.tilawah || st.murajaah || st.setoran));
    const headers = isQuran
      ? ['No', 'Nama Santri', 'Status', 'Keterangan', 'Tilawah', 'Murajaah', 'Setoran']
      : ['No', 'Nama Santri', 'Status', 'Keterangan'];
    const rows = sesi.siswa.map((st, idx) =>
      isQuran
        ? [
            String(idx + 1),
            st.nama,
            st.status,
            st.keterangan || '-',
            st.tilawah || '-',
            st.murajaah || '-',
            st.setoran || '-',
          ]
        : [String(idx + 1), st.nama, st.status, st.keterangan || '-'],
    );
    const safeUnit = (sesi.unit || 'umum').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
    downloadTableReportPdf({
      title: `DETAIL SESI PRESENSI — ${sesi.aktivitas_mapel}`,
      subtitle: `${sesi.komponen} · Wilayah ${sesi.gender} · Unit ${sesi.unit || 'Umum'} · ${formatTanggalIndo(sesi.tanggal)}`,
      metaRows: [
        ['Tanggal / Waktu', `${formatTanggalIndo(sesi.tanggal)}${sesi.timestamp_terakhir ? ` (${sesi.timestamp_terakhir})` : ''}`],
        ['Petugas / Guru', sesi.petugas || '-'],
        [
          'Ringkasan Sesi',
          `H:${sesi.ringkasan.H} · T:${sesi.ringkasan.T} · S:${sesi.ringkasan.S} · I:${sesi.ringkasan.I} · A:${sesi.ringkasan.A} (Total ${sesi.ringkasan.total})`,
        ],
        ...(sesi.catatan_materi ? [['Catatan / Materi', sesi.catatan_materi] as [string, string]] : []),
      ],
      headers,
      rows,
      filename: `presensi_sesi_${sesi.tanggal}_${sesi.komponen}_${safeUnit}.pdf`,
      landscape: isQuran,
    });
    notify('Detail sesi presensi berhasil diunduh sebagai PDF.', 'success');
  };

  const buildTableForView = (mode: 'sesi' | 'per_kelas' | 'per_guru' | 'per_mapel') => {
    if (mode === 'per_kelas') {
      return {
        title: 'REKAP PRESENSI PER KELAS / UNIT (CLOUD SESI)',
        slug: 'rekap_per_kelas_sesi',
        headers: ['No', 'Unit / Kelas', 'Komponen', 'Wilayah', 'Jml Sesi', 'Mapel/Aktivitas', 'H', 'T', 'S', 'I', 'A', 'Total', '% Hadir'],
        rows: rekapPerKelas.map((r, idx) => [
          String(idx + 1),
          r.unit,
          r.komponen,
          r.gender,
          String(r.sesi),
          String(r.mapelSet.size),
          String(r.H),
          String(r.T),
          String(r.S),
          String(r.I),
          String(r.A),
          String(r.total),
          `${r.pct.toFixed(1)}%`,
        ]),
      };
    }
    if (mode === 'per_guru') {
      return {
        title: 'REKAP PRESENSI PER GURU / PETUGAS (CLOUD SESI)',
        slug: 'rekap_per_guru_sesi',
        headers: ['No', 'Nama Guru / Petugas', 'Komponen', 'Jml Sesi', 'Jml Unit', 'Mapel / Aktivitas', 'H', 'T', 'S', 'I', 'A', 'Total', '% Hadir'],
        rows: rekapPerGuru.map((r, idx) => [
          String(idx + 1),
          r.petugas,
          Array.from(r.komponenSet).join(', '),
          String(r.sesi),
          String(r.unitSet.size),
          Array.from(r.mapelSet).slice(0, 4).join(', '),
          String(r.H),
          String(r.T),
          String(r.S),
          String(r.I),
          String(r.A),
          String(r.total),
          `${r.pct.toFixed(1)}%`,
        ]),
      };
    }
    if (mode === 'per_mapel') {
      return {
        title: 'REKAP PRESENSI PER MAPEL / AKTIVITAS (CLOUD SESI)',
        slug: 'rekap_per_mapel_sesi',
        headers: ['No', 'Mata Pelajaran / Aktivitas', 'Komponen', 'Jml Sesi', 'Jml Unit', 'Guru / Petugas', 'H', 'T', 'S', 'I', 'A', 'Total', '% Hadir'],
        rows: rekapPerMapel.map((r, idx) => [
          String(idx + 1),
          r.mapel,
          r.komponen,
          String(r.sesi),
          String(r.unitSet.size),
          Array.from(r.petugasSet).slice(0, 4).join(', '),
          String(r.H),
          String(r.T),
          String(r.S),
          String(r.I),
          String(r.A),
          String(r.total),
          `${r.pct.toFixed(1)}%`,
        ]),
      };
    }
    return {
      title: 'DAFTAR SESI PRESENSI HARIAN (CLOUD FIRESTORE)',
      slug: 'daftar_sesi_presensi',
      headers: ['No', 'Tanggal', 'Komponen', 'Wilayah', 'Unit / Kelas', 'Aktivitas / Mapel', 'Petugas', 'H', 'T', 'S', 'I', 'A', 'Total', '% Hadir'],
      rows: filteredSessions.map((s, idx) => {
        const pct = s.ringkasan.total > 0 ? Math.round(((s.ringkasan.H + s.ringkasan.T) / s.ringkasan.total) * 1000) / 10 : 0;
        return [
          String(idx + 1),
          s.tanggal,
          s.komponen,
          s.gender,
          s.unit || 'Umum',
          s.aktivitas_mapel,
          s.petugas || '-',
          String(s.ringkasan.H),
          String(s.ringkasan.T),
          String(s.ringkasan.S),
          String(s.ringkasan.I),
          String(s.ringkasan.A),
          String(s.ringkasan.total),
          `${pct.toFixed(1)}%`,
        ];
      }),
    };
  };

  const handleExportActiveViewPdf = async () => {
    if (filteredSessions.length === 0) {
      notify('Belum ada data sesi yang dapat diunduh.', 'error');
      return;
    }
    await preloadKopAssets();
    const spec = buildTableForView(viewMode);
    downloadTableReportPdf({
      title: spec.title,
      subtitle: `Komponen: ${komponenFilter} · Wilayah: ${genderFilter} · Tanggal: ${tanggal ? formatTanggalIndo(tanggal) : 'Semua Termuat'}`,
      metaRows: [
        ['Total Sesi Terfilter', `${formatNumber(filteredSessions.length)} Sesi (${formatNumber(summaryKpi.totalRecords)} entri)`],
        ['Capaian Kehadiran (H+T)', `${summaryKpi.hadirPct}% (H:${formatNumber(summaryKpi.totalH)} · T:${formatNumber(summaryKpi.totalT)} · S:${formatNumber(summaryKpi.totalS)} · I:${formatNumber(summaryKpi.totalI)} · A:${formatNumber(summaryKpi.totalA)})`],
      ],
      headers: spec.headers,
      rows: spec.rows,
      filename: `${spec.slug}_${tanggal || 'terbaru'}.pdf`,
      landscape: true,
    });
    notify(`Laporan PDF (${spec.rows.length} baris) berhasil diunduh.`, 'success');
  };

  const handleExportActiveViewCsv = () => {
    if (filteredSessions.length === 0) {
      notify('Belum ada data sesi yang dapat diunduh.', 'error');
      return;
    }
    const spec = buildTableForView(viewMode);
    downloadCsv(`${spec.slug}_${tanggal || 'terbaru'}.csv`, [spec.headers, ...spec.rows]);
    notify(`Laporan CSV (${spec.rows.length} baris) berhasil diunduh.`, 'success');
  };

  const handleExportAllRecapsExcel = () => {
    if (filteredSessions.length === 0) {
      notify('Belum ada data sesi yang dapat diunduh.', 'error');
      return;
    }
    const sesiSpec = buildTableForView('sesi');
    const kelasSpec = buildTableForView('per_kelas');
    const guruSpec = buildTableForView('per_guru');
    const mapelSpec = buildTableForView('per_mapel');
    downloadExcelSheets(`paket_laporan_sesi_cloud_${tanggal || 'terbaru'}.xlsx`, [
      { name: 'Rekap_Per_Kelas', rows: [kelasSpec.headers, ...kelasSpec.rows] },
      { name: 'Rekap_Per_Guru', rows: [guruSpec.headers, ...guruSpec.rows] },
      { name: 'Rekap_Per_Mapel', rows: [mapelSpec.headers, ...mapelSpec.rows] },
      { name: 'Daftar_Sesi', rows: [sesiSpec.headers, ...sesiSpec.rows] },
    ]);
    notify('Paket Excel lengkap 4 sheet (Per Kelas, Per Guru, Per Mapel, Daftar Sesi) berhasil diunduh.', 'success');
  };

  // JSON file reader for direct browser upload to Firestore
  const handleSelectJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        notify('Format file JSON harus berupa array dokumen sesi (presensi_sesi_firestore.json).', 'error');
        return;
      }
      let belajar = 0;
      let asrama = 0;
      let alquran = 0;
      for (const item of parsed) {
        if (item && typeof item === 'object') {
          const k = String((item as Record<string, unknown>).komponen || '');
          if (k === 'Asrama') asrama += 1;
          else if (k === 'Al-Quran') alquran += 1;
          else belajar += 1;
        }
      }
      setParsedJsonSessions(parsed);
      setParsedFileName(file.name);
      setParsedStats({ total: parsed.length, belajar, asrama, alquran });
      setImportProgress(null);
      notify(`File "${file.name}" terbaca (${formatNumber(parsed.length)} dokumen sesi). Siap diunggah ke Firestore.`, 'info');
    } catch {
      notify('Gagal membaca file JSON. Pastikan file adalah JSON valid.', 'error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleStartImport = async () => {
    if (!parsedJsonSessions || parsedJsonSessions.length === 0) return;
    setImporting(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await importPresensiSesiJsonToFirestore(
        parsedJsonSessions,
        (prog) => setImportProgress(prog),
        controller.signal
      );
      notify(
        `Selesai! ${formatNumber(result.imported)} sesi berhasil masuk ke Firestore koleksi "presensi_sesi"${
          result.skipped > 0 ? ` (${formatNumber(result.skipped)} dilewati)` : ''
        }.`,
        'success'
      );
      setParsedJsonSessions(null);
      setParsedStats(null);
      setParsedFileName('');
      await loadTotalCount();
      await loadSessions({ reset: true, tanggalOverride: tanggal });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengimpor sesi ke Firestore.', 'error');
    } finally {
      setImporting(false);
      abortControllerRef.current = null;
    }
  };

  const handleCancelImport = () => {
    abortControllerRef.current?.abort();
  };

  // Auth gate if not signed in to Firebase
  if (!fbUser) {
    return (
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-6 sm:p-8 text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#eef2fa] dark:bg-[#1c2742] text-[#243b73] dark:text-[#9bb4f5]">
          <Cloud className="h-6 w-6" />
        </div>
        <div className="max-w-lg mx-auto space-y-1.5">
          <h3 className="font-display text-base font-bold text-[#16233f] dark:text-white">
            Hubungkan Akun Google untuk Membaca Riwayat Sesi Firestore
          </h3>
          <p className="text-xs text-[#556275] dark:text-[#98a6c0] leading-relaxed">
            Koleksi <span className="font-mono-num font-semibold text-[#16233f] dark:text-white">presensi_sesi</span> pada
            proyek <span className="font-mono-num font-semibold">{firebaseConfig.projectId}</span> dilindungi aturan keamanan
            Firestore. Masuk dengan akun Google terverifikasi untuk melihat ringkasan harian, detail santri, atau mengimpor{' '}
            <span className="font-mono-num">presensi_sesi_firestore.json</span>.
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
      {/* Header Strip & Cloud Status */}
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eef2fa] dark:bg-[#1c2742] text-[#243b73] dark:text-[#9bb4f5]">
              <Database className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm sm:text-base font-bold text-[#16233f] dark:text-white">
                  Riwayat Sesi Presensi Harian (Firestore)
                </h3>
                <span className="rounded-md border border-[#c7d6f2] dark:border-[#2d406d] bg-[#eef2fa] dark:bg-[#192647] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5]">
                  presensi_sesi
                </span>
                {totalCloudCount !== null && (
                  <span className="rounded-md border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#176944] dark:text-[#6ee7b7]">
                    {formatNumber(totalCloudCount)} sesi tersimpan
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-[#556275] dark:text-[#98a6c0]">
                Ringkasan kehadiran dibaca langsung dari field <span className="font-mono-num">ringkasan</span>. Klik baris sesi untuk membuka daftar santri (<span className="font-mono-num">siswa</span>).
              </p>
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
              Import JSON Sesi
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => {
                loadTotalCount();
                loadSessions({ reset: true, tanggalOverride: tanggal });
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-semibold text-[#16233f] dark:text-[#e6ecf7] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Muat Ulang
            </button>
          </div>
        </div>

        {/* Collapsible Direct Browser JSON Importer */}
        {showImporter && (
          <div className="rounded-xl border border-[#c7d6f2] dark:border-[#2d406d] bg-[#f6f8fc] dark:bg-[#0e1424] p-4 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <FileJson className="h-4 w-4 mt-0.5 text-[#243b73] dark:text-[#9bb4f5] shrink-0" />
                <div>
                  <div className="text-xs font-bold text-[#16233f] dark:text-white">
                    Unggah Langsung <span className="font-mono-num">presensi_sesi_firestore.json</span> ke Firestore
                  </div>
                  <p className="text-[11px] text-[#556275] dark:text-[#98a6c0] mt-0.5">
                    Target: <span className="font-mono-num font-semibold">Firestore ({firebaseConfig.projectId}) · presensi_sesi</span> · Menulis 400 dokumen per batch dengan ID deterministik (aman diulang tanpa duplikat).
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleSelectJsonFile}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#151d33] px-3 text-xs font-semibold text-[#16233f] dark:text-white hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <FileJson className="h-3.5 w-3.5" />
                  Pilih File JSON
                </button>
              </div>
            </div>

            {parsedStats && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3">
                <div className="text-xs text-[#16233f] dark:text-[#e6ecf7] space-y-0.5">
                  <div className="font-semibold">
                    {parsedFileName} —{' '}
                    <span className="font-mono-num text-[#243b73] dark:text-[#9bb4f5]">
                      {formatNumber(parsedStats.total)} sesi siap diunggah
                    </span>
                  </div>
                  <div className="font-mono-num text-[11px] text-[#556275] dark:text-[#98a6c0]">
                    Belajar: {formatNumber(parsedStats.belajar)} · Asrama: {formatNumber(parsedStats.asrama)} · Al-Quran: {formatNumber(parsedStats.alquran)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {importing ? (
                    <button
                      type="button"
                      onClick={handleCancelImport}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#f3bcbc] bg-[#fdf1f1] px-3 text-xs font-semibold text-[#a72424] hover:bg-[#fbe2e2] cursor-pointer"
                    >
                      Batalkan
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStartImport}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] cursor-pointer whitespace-nowrap"
                    >
                      <CloudUpload className="h-3.5 w-3.5" />
                      Mulai Import ke Firestore
                    </button>
                  )}
                </div>
              </div>
            )}

            {importProgress && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono-num text-[#16233f] dark:text-[#e6ecf7]">
                  <span>
                    Batch {importProgress.batchIndex} / {importProgress.totalBatches} · Terkirim{' '}
                    <strong>{formatNumber(importProgress.imported)}</strong> / {formatNumber(importProgress.total)}
                  </span>
                  <span className="font-bold">
                    {Math.min(100, Math.round((importProgress.processed / Math.max(1, importProgress.total)) * 100))}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#dde3ec] dark:bg-[#273454]">
                  <div
                    className="h-full bg-[#243b73] dark:bg-[#9bb4f5] transition-all duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((importProgress.processed / Math.max(1, importProgress.total)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Filter Bar (clean 2-row layout, never crowds or overflows) */}
        <div className="space-y-2.5 pt-2 border-t border-[#e8edf5] dark:border-[#24314f]">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {/* Date selector */}
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                title="Hari Sebelumnya"
                disabled={!tanggal}
                onClick={() => tanggal && setTanggal(shiftDateStr(tanggal, -1))}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] text-[#556275] dark:text-[#98a6c0] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="relative flex-1 min-w-0">
                <Calendar className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
                <input
                  type="date"
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  aria-label="Filter tanggal sesi"
                  className="h-9 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] pl-8 pr-2.5 font-mono-num text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
              </div>
              <button
                type="button"
                title="Hari Berikutnya"
                disabled={!tanggal}
                onClick={() => tanggal && setTanggal(shiftDateStr(tanggal, 1))}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] text-[#556275] dark:text-[#98a6c0] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              {tanggal && (
                <button
                  type="button"
                  onClick={() => setTanggal('')}
                  className="h-9 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-[#eef1f6] dark:bg-[#1c2742] px-2.5 text-[11px] font-semibold text-[#16233f] dark:text-[#e6ecf7] hover:bg-[#dde3ec] dark:hover:bg-[#273454] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Semua
                </button>
              )}
            </div>

            {/* Komponen filter */}
            <div className="flex rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5 min-w-0">
              {(['Semua', 'Belajar', 'Asrama', 'Al-Quran', 'Ujian'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKomponenFilter(k)}
                  className={`flex-1 rounded-md py-1.5 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    komponenFilter === k
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                      : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>

            {/* Wilayah filter */}
            <div className="flex rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5 min-w-0 md:col-span-2 xl:col-span-1">
              {(['Semua', 'Putra', 'Putri'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGenderFilter(g)}
                  className={`flex-1 rounded-md py-1.5 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    genderFilter === g
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                      : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                  }`}
                >
                  {g === 'Semua' ? 'Semua Wilayah' : g}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari unit (kelas/kamar/halaqah), mapel, aktivitas, petugas, atau nama santri..."
              className="h-9 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] pl-9 pr-3 text-xs text-[#16233f] dark:text-[#e6ecf7] placeholder:text-[#94a3b8] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* KPI Summary Strip aggregated directly from `ringkasan` */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
          <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Sesi Ditampilkan</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-[#16233f] dark:text-white">
            {formatNumber(filteredSessions.length)}
          </div>
          <div className="text-[10px] font-mono-num text-[#64748b] dark:text-[#98a6c0]">
            {formatNumber(summaryKpi.totalRecords)} entri santri
          </div>
        </div>

        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
          <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Hadir (H)</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-[#1f8a5b] dark:text-[#4cc38a]">
            {formatNumber(summaryKpi.totalH)}
          </div>
          <div className="text-[10px] font-mono-num text-[#176944] dark:text-[#6ee7b7]">
            {summaryKpi.hadirPct}% kehadiran (H+T)
          </div>
        </div>

        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
          <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Terlambat (T)</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-[#b7791f] dark:text-[#e0ac4c]">
            {formatNumber(summaryKpi.totalT)}
          </div>
          <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">Dari field ringkasan</div>
        </div>

        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
          <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Sakit (S)</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-[#2b6cb0] dark:text-[#6aa6ec]">
            {formatNumber(summaryKpi.totalS)}
          </div>
          <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">Dari field ringkasan</div>
        </div>

        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
          <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Izin (I)</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-[#6b46c1] dark:text-[#a58af0]">
            {formatNumber(summaryKpi.totalI)}
          </div>
          <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">Dari field ringkasan</div>
        </div>

        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
          <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Alfa (A)</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-[#c53030] dark:text-[#f27a7a]">
            {formatNumber(summaryKpi.totalA)}
          </div>
          <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">Dari field ringkasan</div>
        </div>
      </div>

      {/* Error Box */}
      {errorMsg && (
        <div className="rounded-xl border border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] p-4 text-xs text-[#a72424] dark:text-[#f59090]">
          <div className="font-bold">Gagal membaca koleksi Firestore presensi_sesi</div>
          <div className="mt-1 font-mono-num break-all">{errorMsg}</div>
        </div>
      )}

      {/* Sessions & Admin Rekap Ledger Table */}
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden min-w-0">
        <div className="flex flex-col gap-3 border-b border-[#dde3ec] dark:border-[#273454] px-4 py-3 bg-[#f8fafc] dark:bg-[#11192d]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5">
              {[
                { id: 'sesi', label: `Daftar Sesi (${formatNumber(filteredSessions.length)})` },
                { id: 'per_kelas', label: `Per Kelas (${formatNumber(rekapPerKelas.length)})` },
                { id: 'per_guru', label: `Per Guru (${formatNumber(rekapPerGuru.length)})` },
                { id: 'per_mapel', label: `Per Mapel (${formatNumber(rekapPerMapel.length)})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id as typeof viewMode)}
                  className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    viewMode === tab.id
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                      : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filteredSessions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportActiveViewPdf}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-2.5 text-[11px] font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] cursor-pointer whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5" />
                  PDF Tab Ini
                </button>
                <button
                  type="button"
                  onClick={handleExportAllRecapsExcel}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-2.5 text-[11px] font-semibold text-[#176944] dark:text-[#6ee7b7] hover:bg-[#e1f6ec] dark:hover:bg-[#163829] cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Excel Semua (4 Sheet)
                </button>
                <button
                  type="button"
                  onClick={handleExportActiveViewCsv}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#151d33] px-2.5 text-[11px] font-semibold text-[#16233f] dark:text-white hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#556275] dark:text-[#98a6c0]">
            <span className="font-semibold text-[#16233f] dark:text-white">
              {viewMode === 'sesi'
                ? `Daftar Sesi Presensi ${tanggal ? `— ${formatTanggalIndo(tanggal)}` : '— Terbaru'}`
                : viewMode === 'per_kelas'
                  ? 'Rekap Kehadiran Per Kelas / Unit (Cek Admin)'
                  : viewMode === 'per_guru'
                    ? 'Rekap Kehadiran Per Guru / Petugas (Cek Admin)'
                    : 'Rekap Kehadiran Per Mata Pelajaran / Aktivitas (Cek Admin)'}
            </span>
            <span className="font-mono-num">
              Berbasis {formatNumber(filteredSessions.length)} dari {formatNumber(sessions.length)} sesi termuat
            </span>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-[#556275] dark:text-[#98a6c0]">
            <Loader2 className="h-4 w-4 animate-spin text-[#243b73] dark:text-[#9bb4f5]" />
            Memuat riwayat sesi dari Firestore...
          </div>
        ) : filteredSessions.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2">
            <BookOpen className="mx-auto h-7 w-7 text-[#94a3b8]" />
            <div className="text-sm font-semibold text-[#16233f] dark:text-white">
              Belum ada sesi presensi yang cocok
            </div>
            <p className="text-xs text-[#556275] dark:text-[#98a6c0] max-w-md mx-auto">
              {sessions.length === 0
                ? 'Koleksi presensi_sesi pada filter ini masih kosong. Gunakan tombol "Import JSON Sesi" di atas untuk mengunggah presensi_sesi_firestore.json langsung ke Firestore.'
                : 'Ubah filter komponen, wilayah, tanggal, atau kata kunci pencarian untuk melihat sesi lainnya.'}
            </p>
          </div>
        ) : viewMode === 'per_kelas' ? (
          <div className="w-full overflow-x-auto max-h-[620px]">
            <table className="ledger-table w-full text-left text-xs border-collapse">
              <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold w-10">No</th>
                  <th className="px-3.5 py-2.5 font-semibold">Unit / Kelas</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Komponen</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Sesi</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Mapel/Akt.</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">H · T · S · I · A</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">% Hadir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                {rekapPerKelas.map((row, idx) => (
                  <tr key={`${row.unit}-${row.komponen}-${row.gender}`} className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]">
                    <td className="px-3.5 py-2.5 font-mono-num text-[#64748b] dark:text-[#98a6c0]">{idx + 1}</td>
                    <td className="px-3.5 py-2.5">
                      <div className="font-semibold text-[#16233f] dark:text-white">{row.unit}</div>
                      <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">Wilayah {row.gender}</div>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${KOMPONEN_BADGE[row.komponen as PresensiSesiKomponen] || ''}`}>
                        {row.komponen}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num font-semibold text-[#16233f] dark:text-white">{formatNumber(row.sesi)}</td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num text-[#556275] dark:text-[#98a6c0]">{row.mapelSet.size}</td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap font-mono-num text-[11px] text-[#4a5a75] dark:text-[#c7d3ea]">
                      H:{formatNumber(row.H)} · T:{formatNumber(row.T)} · S:{formatNumber(row.S)} · I:{formatNumber(row.I)} ·{' '}
                      <span className={row.A > 0 ? 'font-bold text-[#c53030] dark:text-[#f27a7a]' : ''}>A:{formatNumber(row.A)}</span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num font-bold whitespace-nowrap">
                      <span className={row.pct >= 90 ? 'text-[#1f8a5b] dark:text-[#4cc38a]' : row.pct >= 75 ? 'text-[#b7791f] dark:text-[#e0ac4c]' : 'text-[#c53030] dark:text-[#f27a7a]'}>
                        {row.pct.toFixed(1)}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : viewMode === 'per_guru' ? (
          <div className="w-full overflow-x-auto max-h-[620px]">
            <table className="ledger-table w-full text-left text-xs border-collapse">
              <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold w-10">No</th>
                  <th className="px-3.5 py-2.5 font-semibold">Nama Guru / Petugas</th>
                  <th className="px-3.5 py-2.5 font-semibold">Mapel / Aktivitas</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Sesi</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Unit</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">H · T · S · I · A</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">% Hadir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                {rekapPerGuru.map((row, idx) => (
                  <tr key={row.petugas} className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]">
                    <td className="px-3.5 py-2.5 font-mono-num text-[#64748b] dark:text-[#98a6c0]">{idx + 1}</td>
                    <td className="px-3.5 py-2.5">
                      <div className="font-semibold text-[#16233f] dark:text-white">{row.petugas}</div>
                      <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">{Array.from(row.komponenSet).join(' · ')}</div>
                    </td>
                    <td className="px-3.5 py-2.5 max-w-xs truncate text-[#4a5a75] dark:text-[#c7d3ea]" title={Array.from(row.mapelSet).join(', ')}>
                      {Array.from(row.mapelSet).slice(0, 3).join(', ') || '—'}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num font-semibold text-[#16233f] dark:text-white">{formatNumber(row.sesi)}</td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num text-[#556275] dark:text-[#98a6c0]">{row.unitSet.size}</td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap font-mono-num text-[11px] text-[#4a5a75] dark:text-[#c7d3ea]">
                      H:{formatNumber(row.H)} · T:{formatNumber(row.T)} · S:{formatNumber(row.S)} · I:{formatNumber(row.I)} ·{' '}
                      <span className={row.A > 0 ? 'font-bold text-[#c53030] dark:text-[#f27a7a]' : ''}>A:{formatNumber(row.A)}</span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num font-bold whitespace-nowrap">
                      <span className={row.pct >= 90 ? 'text-[#1f8a5b] dark:text-[#4cc38a]' : row.pct >= 75 ? 'text-[#b7791f] dark:text-[#e0ac4c]' : 'text-[#c53030] dark:text-[#f27a7a]'}>
                        {row.pct.toFixed(1)}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : viewMode === 'per_mapel' ? (
          <div className="w-full overflow-x-auto max-h-[620px]">
            <table className="ledger-table w-full text-left text-xs border-collapse">
              <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold w-10">No</th>
                  <th className="px-3.5 py-2.5 font-semibold">Mata Pelajaran / Aktivitas</th>
                  <th className="px-3.5 py-2.5 font-semibold">Guru / Petugas</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Sesi</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Unit</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">H · T · S · I · A</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">% Hadir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                {rekapPerMapel.map((row, idx) => (
                  <tr key={`${row.mapel}-${row.komponen}`} className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]">
                    <td className="px-3.5 py-2.5 font-mono-num text-[#64748b] dark:text-[#98a6c0]">{idx + 1}</td>
                    <td className="px-3.5 py-2.5">
                      <div className="font-semibold text-[#16233f] dark:text-white">{row.mapel}</div>
                      <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">{row.komponen}</div>
                    </td>
                    <td className="px-3.5 py-2.5 max-w-xs truncate text-[#4a5a75] dark:text-[#c7d3ea]" title={Array.from(row.petugasSet).join(', ')}>
                      {Array.from(row.petugasSet).slice(0, 3).join(', ') || '—'}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num font-semibold text-[#16233f] dark:text-white">{formatNumber(row.sesi)}</td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num text-[#556275] dark:text-[#98a6c0]">{row.unitSet.size}</td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap font-mono-num text-[11px] text-[#4a5a75] dark:text-[#c7d3ea]">
                      H:{formatNumber(row.H)} · T:{formatNumber(row.T)} · S:{formatNumber(row.S)} · I:{formatNumber(row.I)} ·{' '}
                      <span className={row.A > 0 ? 'font-bold text-[#c53030] dark:text-[#f27a7a]' : ''}>A:{formatNumber(row.A)}</span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono-num font-bold whitespace-nowrap">
                      <span className={row.pct >= 90 ? 'text-[#1f8a5b] dark:text-[#4cc38a]' : row.pct >= 75 ? 'text-[#b7791f] dark:text-[#e0ac4c]' : 'text-[#c53030] dark:text-[#f27a7a]'}>
                        {row.pct.toFixed(1)}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="w-full overflow-x-auto max-h-[620px]">
            <table className="ledger-table w-full text-left text-xs border-collapse">
              <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Tanggal</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Komponen</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Unit</th>
                  <th className="px-3.5 py-2.5 font-semibold">Aktivitas / Mapel &amp; Petugas</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Ringkasan (H · T · S · I · A)</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">% Hadir</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                {filteredSessions.map((sesi) => {
                  const r = sesi.ringkasan;
                  const pct = r.total > 0 ? Math.round(((r.H + r.T) / r.total) * 100) : 0;
                  const timePart = sesi.timestamp_terakhir.includes(' ')
                    ? sesi.timestamp_terakhir.split(' ')[1]?.slice(0, 5)
                    : '';

                  return (
                    <tr
                      key={sesi.id}
                      onClick={() => handleOpenDetail(sesi)}
                      className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f] transition-colors cursor-pointer"
                    >
                      <td className="px-3.5 py-2.5 whitespace-nowrap align-top">
                        <div className="font-mono-num font-semibold text-[#16233f] dark:text-white">
                          {sesi.tanggal}
                        </div>
                        {timePart && (
                          <div className="font-mono-num text-[10px] text-[#64748b] dark:text-[#98a6c0]">
                            {timePart} WIB
                          </div>
                        )}
                      </td>

                      <td className="px-3.5 py-2.5 whitespace-nowrap align-top">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${KOMPONEN_BADGE[sesi.komponen]}`}
                          >
                            {sesi.komponen}
                          </span>
                          <span className="text-[10px] font-medium text-[#556275] dark:text-[#98a6c0]">
                            Wilayah {sesi.gender}
                          </span>
                        </div>
                      </td>

                      <td className="px-3.5 py-2.5 whitespace-nowrap align-top">
                        <span className="font-semibold text-[#16233f] dark:text-white">
                          {sesi.unit || 'Umum / Lintas Unit'}
                        </span>
                      </td>

                      <td className="px-3.5 py-2.5 align-top max-w-xs">
                        <div className="font-semibold text-[#16233f] dark:text-white leading-snug">
                          {sesi.aktivitas_mapel}
                        </div>
                        <div className="text-[11px] text-[#556275] dark:text-[#98a6c0] mt-0.5 truncate">
                          {sesi.petugas || 'Tanpa nama petugas'}
                        </div>
                        {sesi.catatan_materi && (
                          <div className="text-[10px] text-[#64748b] dark:text-[#8ea0c2] mt-0.5 truncate">
                            Materi: {sesi.catatan_materi}
                          </div>
                        )}
                      </td>

                      <td className="px-3.5 py-2.5 whitespace-nowrap align-top">
                        <div className="flex items-center gap-1 font-mono-num text-[11px]">
                          <span className="rounded border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-1.5 py-0.5 font-bold text-[#176944] dark:text-[#6ee7b7]">
                            H:{r.H}
                          </span>
                          {r.T > 0 && (
                            <span className="rounded border border-[#f3d9a4] dark:border-[#684a16] bg-[#fdf8ec] dark:bg-[#2a1f0c] px-1.5 py-0.5 font-bold text-[#9c6515] dark:text-[#f6c969]">
                              T:{r.T}
                            </span>
                          )}
                          {r.S > 0 && (
                            <span className="rounded border border-[#bfd7f4] dark:border-[#234872] bg-[#eff6fe] dark:bg-[#102238] px-1.5 py-0.5 font-bold text-[#215691] dark:text-[#84baf4]">
                              S:{r.S}
                            </span>
                          )}
                          {r.I > 0 && (
                            <span className="rounded border border-[#d5c6f7] dark:border-[#422f78] bg-[#f6f2fe] dark:bg-[#1e1638] px-1.5 py-0.5 font-bold text-[#5837a6] dark:text-[#b7a2f4]">
                              I:{r.I}
                            </span>
                          )}
                          {r.A > 0 && (
                            <span className="rounded border border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] px-1.5 py-0.5 font-bold text-[#a72424] dark:text-[#f59090]">
                              A:{r.A}
                            </span>
                          )}
                          <span className="ml-1 text-[10px] text-[#64748b] dark:text-[#98a6c0]">
                            ({r.total})
                          </span>
                        </div>
                      </td>

                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap align-top font-mono-num">
                        <span
                          className={`font-bold ${
                            pct >= 90
                              ? 'text-[#1f8a5b] dark:text-[#4cc38a]'
                              : pct >= 75
                                ? 'text-[#b7791f] dark:text-[#e0ac4c]'
                                : 'text-[#c53030] dark:text-[#f27a7a]'
                          }`}
                        >
                          {pct}%
                        </span>
                      </td>

                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap align-top">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenDetail(sesi);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-2.5 py-1 text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-[#eef2fa] dark:hover:bg-[#1c2742] transition-colors cursor-pointer"
                        >
                          <Eye className="h-3 w-3" />
                          Siswa ({sesi.siswa.length})
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {hasMore && !loading && (
          <div className="border-t border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192d] px-4 py-3 flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => loadSessions({ reset: false })}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#151d33] px-4 text-xs font-semibold text-[#16233f] dark:text-white hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-50 cursor-pointer"
            >
              {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {loadingMore ? 'Memuat sesi berikutnya...' : 'Muat Sesi Lebih Lama'}
            </button>
          </div>
        )}
      </div>

      {/* Expandable Student Detail Modal (reads `siswa` array with 0 extra Firestore reads) */}
      {selectedSession && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0f1d]/60 backdrop-blur-[2px] p-3 sm:p-6"
          onClick={() => setSelectedSession(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192d] px-5 py-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${KOMPONEN_BADGE[selectedSession.komponen]}`}
                  >
                    {selectedSession.komponen}
                  </span>
                  <span className="rounded-md border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-2 py-0.5 text-[11px] font-semibold text-[#16233f] dark:text-white">
                    Wilayah {selectedSession.gender}
                  </span>
                  <span className="font-mono-num text-xs font-semibold text-[#556275] dark:text-[#98a6c0]">
                    {formatTanggalIndo(selectedSession.tanggal)}
                  </span>
                </div>
                <h4 className="font-display text-base font-bold text-[#16233f] dark:text-white">
                  {selectedSession.aktivitas_mapel}
                  {selectedSession.unit ? ` · ${selectedSession.unit}` : ''}
                </h4>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#556275] dark:text-[#98a6c0]">
                  <span>
                    Petugas: <strong className="text-[#16233f] dark:text-white">{selectedSession.petugas || '-'}</strong>
                  </span>
                  {selectedSession.timestamp_terakhir && (
                    <span className="font-mono-num">
                      Rekam terakhir: {selectedSession.timestamp_terakhir}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleExportSessionPdf(selectedSession)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-2.5 text-[11px] font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleExportSessionCsv(selectedSession)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#151d33] px-2.5 text-[11px] font-semibold text-[#16233f] dark:text-white hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSession(null)}
                  aria-label="Tutup detail sesi"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#151d33] text-[#556275] dark:text-[#98a6c0] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Session Note + Ringkasan Strip */}
            <div className="border-b border-[#dde3ec] dark:border-[#273454] px-5 py-3 space-y-3 bg-white dark:bg-[#151d33]">
              {selectedSession.catatan_materi && (
                <div className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] px-3 py-2 text-xs text-[#16233f] dark:text-[#e6ecf7]">
                  <span className="font-semibold text-[#243b73] dark:text-[#9bb4f5]">Catatan / Materi: </span>
                  {selectedSession.catatan_materi}
                </div>
              )}

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'ALL', label: `Semua (${selectedSession.ringkasan.total})` },
                    { id: 'NON_H', label: `Tidak Hadir (${selectedSession.ringkasan.total - selectedSession.ringkasan.H})` },
                    { id: 'H', label: `H: ${selectedSession.ringkasan.H}` },
                    { id: 'T', label: `T: ${selectedSession.ringkasan.T}` },
                    { id: 'S', label: `S: ${selectedSession.ringkasan.S}` },
                    { id: 'I', label: `I: ${selectedSession.ringkasan.I}` },
                    { id: 'A', label: `A: ${selectedSession.ringkasan.A}` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDetailStatusFilter(f.id as typeof detailStatusFilter)}
                      className={`rounded-md px-2.5 py-1 font-mono-num text-[11px] font-semibold transition-colors cursor-pointer ${
                        detailStatusFilter === f.id
                          ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                          : 'border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-56">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
                  <input
                    type="text"
                    value={detailSearch}
                    onChange={(e) => setDetailSearch(e.target.value)}
                    placeholder="Cari nama santri..."
                    className="h-8 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] pl-8 pr-2.5 text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Students Table */}
            <div className="flex-1 overflow-auto">
              <table className="ledger-table w-full text-left text-xs border-collapse">
                <thead className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                  <tr>
                    <th className="w-12 px-4 py-2.5 font-semibold">No</th>
                    <th className="px-4 py-2.5 font-semibold">Nama Santri</th>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Status</th>
                    <th className="px-4 py-2.5 font-semibold">Keterangan</th>
                    {hasQuranColumns && (
                      <>
                        <th className="px-4 py-2.5 font-semibold">Tilawah</th>
                        <th className="px-4 py-2.5 font-semibold">Murajaah</th>
                        <th className="px-4 py-2.5 font-semibold">Setoran</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                  {selectedStudents.length === 0 ? (
                    <tr>
                      <td
                        colSpan={hasQuranColumns ? 7 : 4}
                        className="px-4 py-10 text-center text-xs text-[#64748b] dark:text-[#98a6c0]"
                      >
                        Tidak ada santri yang sesuai dengan filter.
                      </td>
                    </tr>
                  ) : (
                    selectedStudents.map((st, idx) => {
                      const stamp = STATUS_STAMP_CLASSES[st.status] || {
                        label: st.status,
                        cls: 'border-[#dde3ec] bg-[#eef1f6] text-[#16233f] dark:border-[#273454] dark:bg-[#1c2742] dark:text-white',
                      };
                      return (
                        <tr key={`${st.nama}-${idx}`} className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]">
                          <td className="px-4 py-2 font-mono-num text-[#64748b] dark:text-[#98a6c0]">
                            {idx + 1}
                          </td>
                          <td className="px-4 py-2 font-semibold text-[#16233f] dark:text-white">
                            {st.nama}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-bold ${stamp.cls}`}
                            >
                              <span>{st.status}</span>
                              <span className="font-sans font-medium opacity-90">· {stamp.label}</span>
                            </span>
                          </td>
                          <td className="px-4 py-2 text-[#4a5a75] dark:text-[#c7d3ea]">
                            {st.keterangan || '—'}
                          </td>
                          {hasQuranColumns && (
                            <>
                              <td className="px-4 py-2 text-[#4a5a75] dark:text-[#c7d3ea]">
                                {st.tilawah || '—'}
                              </td>
                              <td className="px-4 py-2 text-[#4a5a75] dark:text-[#c7d3ea]">
                                {st.murajaah || '—'}
                              </td>
                              <td className="px-4 py-2 text-[#4a5a75] dark:text-[#c7d3ea]">
                                {st.setoran || '—'}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192d] px-5 py-2.5 text-[11px] text-[#556275] dark:text-[#98a6c0]">
              <span className="inline-flex items-center gap-1.5 font-mono-num">
                <Users className="h-3.5 w-3.5" />
                Doc ID: {selectedSession.id}
              </span>
              <span className="font-mono-num">
                {selectedStudents.length} / {selectedSession.siswa.length} santri ditampilkan
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
