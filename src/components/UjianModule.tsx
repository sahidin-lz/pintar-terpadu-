import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileDown,
  FileSpreadsheet,
  FileText,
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
  ExamLog,
  ExamScheduleItem,
  Gender,
  ReportOptions,
  StudentFormEntry,
  TeacherPublic,
} from '../types';
import {
  formatTanggalIndo,
  getTodayDateStr,
} from '../utils/exportHelpers';
import { auth, syncExamDataToFirestore } from '../firebase';
import { mergeAllMapelOptions } from '../utils/mapelCatalog';
import {
  drawOfficialKopFooterAllPages,
  drawOfficialKopHeader,
  getKopFooterReservedHeight,
  preloadKopAssets,
} from '../utils/pdfKopHelper';
import { STATUS_STAMPS } from '../utils/statusStamps';
import {
  emitDataMutated,
  ensureServerHydratedFromMirror,
  getLocalMirrorSnapshot,
  loadSubTab,
  markCloudDirty,
  mergeIntoLocalMirror,
  saveSubTab,
} from '../utils/sessionPersistence';

interface UjianModuleProps {
  teachers: TeacherPublic[];
  ruanganUjian: string[];
  kelasList: string[];
  options?: ReportOptions | null;
  examSchedules?: ExamScheduleItem[];
  examLogsCount?: number;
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

const JAM_UJIAN_PRESETS = [
  '07:30 - 09:00',
  '09:30 - 11:00',
  '11:15 - 12:45',
  '13:30 - 15:00',
];

const KONDISI_UJIAN_OPTIONS = [
  'Tertib & Lancar',
  'Ada Keterlambatan Peserta',
  'Ada Kendala Teknis / CBT',
  'Perlu Perhatian Khusus',
];

const CATATAN_BA_PRESETS = [
  'Ujian berlangsung tertib, aman, dan lancar tanpa kendala.',
  'Seluruh naskah soal dan lembar jawaban telah diterima lengkap sesuai jumlah peserta hadir.',
  'Terdapat kendala teknis ringan, namun dapat diatasi dan ujian berjalan lancar hingga selesai.',
];

interface BeritaAcaraRekapItem {
  id: string;
  tanggal: string;
  tglIndo: string;
  timestamp: string;
  jam: string;
  sesi: string;
  ruang: string;
  pengawas: string;
  pengawas2: string;
  jenisUjian: string;
  kelas: string;
  mapel: string;
  totalSiswa: number;
  hadir: number;
  sakit: number;
  izin: number;
  alfa: number;
  tidakHadir: number;
  persenHadir: number;
  kondisiUjian: string;
  catatanKejadian: string;
  tidakHadirList: Array<{ nama: string; kelas: string; status: AttendanceStatus; keterangan: string }>;
}

interface SusulanUjianItem {
  tgl: string;
  rawDate?: string;
  jenis: string;
  ruang?: string;
  pengawas?: string;
  nama: string;
  kelas: string;
  mapel: string;
  status: AttendanceStatus;
  keterangan: string;
}

async function generateOfficialBeritaAcaraPdf(params: {
  gender: Gender;
  tanggal: string;
  jam: string;
  sesi: string;
  jenisUjian: string;
  ruangan: string;
  kelas: string;
  mapel: string;
  pengawas1: string;
  pengawas2: string;
  kondisiUjian: string;
  catatanKejadian: string;
  totalSiswa: number;
  hadir: number;
  sakit: number;
  izin: number;
  alfa: number;
  tidakHadirList: Array<{ nama: string; kelas: string; status: AttendanceStatus; keterangan: string }>;
}) {
  await preloadKopAssets();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const contentW = pageW - marginX * 2;
  const footerReserved = getKopFooterReservedHeight(doc);
  const tglIndo = formatTanggalIndo(params.tanggal);
  const tidakHadir = params.sakit + params.izin + params.alfa;
  const persen = params.totalSiswa > 0 ? Math.round((params.hadir / params.totalSiswa) * 1000) / 10 : 0;

  // Kop / Header Resmi SMAIT As-Syifa Boarding School Wanareja - Subang
  let currentY = drawOfficialKopHeader(doc);

  // Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('BERITA ACARA PELAKSANAAN UJIAN', pageW / 2, currentY, { align: 'center' });
  currentY += 5;
  doc.setFontSize(9.5);
  doc.setTextColor(13, 148, 136);
  doc.text(`${params.jenisUjian.toUpperCase()} · WILAYAH ${params.gender.toUpperCase()}`, pageW / 2, currentY, { align: 'center' });
  currentY += 7;

  // Formal Opening Narrative
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(30, 41, 59);
  const sesiText = params.sesi ? `${params.sesi}, ` : '';
  const opening = `Pada hari ini, ${tglIndo}, telah diselenggarakan ${params.jenisUjian.toUpperCase()} Mata Pelajaran ${params.mapel.toUpperCase()} untuk Wilayah ${params.gender} bertempat di ${params.ruangan.toUpperCase()} pada pukul ${params.jam || '07:30 - 09:00'} (${sesiText}Kelas ${params.kelas.toUpperCase()}), dengan rincian pelaksanaan sebagai berikut:`;
  const openingLines = doc.splitTextToSize(opening, contentW);
  doc.text(openingLines, marginX, currentY);
  currentY += openingLines.length * 4.5 + 3;

  // Section 1: Detail Pelaksanaan & Statistik Kehadiran
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX, bottom: footerReserved },
    theme: 'grid',
    head: [['IDENTITAS PELAKSANAAN', 'KETERANGAN', 'STATISTIK PESERTA', 'JUMLAH']],
    body: [
      ['Hari / Tanggal', tglIndo, 'Peserta Terdaftar', `${params.totalSiswa} Orang`],
      ['Waktu / Sesi', `${params.jam || '-'} (${params.sesi || 'Sesi 1'})`, 'Peserta Hadir (H)', `${params.hadir} Orang (${persen}%)`],
      ['Ruang / Wilayah', `${params.ruangan.toUpperCase()} · ${params.gender}`, 'Sakit (S)', `${params.sakit} Orang`],
      ['Kelas Peserta', params.kelas.toUpperCase(), 'Izin (I)', `${params.izin} Orang`],
      ['Mata Pelajaran', params.mapel.toUpperCase(), 'Alfa / Tanpa Ket. (A)', `${params.alfa} Orang`],
      ['Kondisi Pelaksanaan', params.kondisiUjian || 'Tertib & Lancar', 'Total Tidak Hadir', `${tidakHadir} Orang`],
    ],
    headStyles: { fillColor: [30, 58, 95], textColor: 255, fontSize: 8, fontStyle: 'bold' },
    styles: { fontSize: 8.1, cellPadding: 2.2, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 34, fillColor: [248, 250, 252] },
      1: { cellWidth: 66 },
      2: { fontStyle: 'bold', cellWidth: 38, fillColor: [248, 250, 252] },
      3: { fontStyle: 'bold', halign: 'right', cellWidth: 40 },
    },
  });

  currentY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || currentY + 45) + 6;

  // Section 2: Daftar Peserta Tidak Hadir
  if (currentY > pageH - footerReserved - 28) {
    doc.addPage();
    currentY = drawOfficialKopHeader(doc);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('A. DAFTAR PESERTA TIDAK HADIR / SUSULAN', marginX, currentY);
  currentY += 3;

  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX, bottom: footerReserved },
    theme: 'grid',
    head: [['No', 'Nama Peserta', 'Kelas', 'Status', 'Keterangan']],
    body:
      params.tidakHadirList.length === 0
        ? [['-', 'NIHIL — Seluruh peserta hadir mengikuti ujian (100%)', params.kelas.toUpperCase(), 'H', 'Lengkap']]
        : params.tidakHadirList.map((s, idx) => [
            String(idx + 1),
            s.nama,
            s.kelas,
            s.status === 'S' ? 'Sakit (S)' : s.status === 'I' ? 'Izin (I)' : 'Alfa (A)',
            s.keterangan || '-',
          ]),
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8, fontStyle: 'bold' },
    styles: { fontSize: 8.1, cellPadding: 2.2, textColor: [15, 23, 42] },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 62 },
      2: { cellWidth: 34 },
      3: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
      4: { cellWidth: 50 },
    },
  });

  currentY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || currentY + 25) + 6;

  // Section 3: Catatan Kejadian Selama Ujian
  if (currentY > pageH - footerReserved - 52) {
    doc.addPage();
    currentY = drawOfficialKopHeader(doc);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('B. CATATAN KEJADIAN SELAMA PELAKSANAAN UJIAN', marginX, currentY);
  currentY += 3;

  const catatanText =
    params.catatanKejadian.trim() ||
    'Ujian berlangsung dengan tertib, aman, dan lancar. Tidak terdapat pelanggaran tata tertib maupun kendala berarti selama ujian berlangsung.';
  const catatanLines = doc.splitTextToSize(catatanText, contentW - 6);
  const boxH = Math.max(15, catatanLines.length * 4.6 + 6);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(marginX, currentY, contentW, boxH, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(30, 41, 59);
  doc.text(catatanLines, marginX + 3, currentY + 5.5);
  currentY += boxH + 6;

  // Closing & Signatures
  if (currentY > pageH - footerReserved - 44) {
    doc.addPage();
    currentY = drawOfficialKopHeader(doc);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text(
    'Demikian Berita Acara pelaksanaan ujian ini dibuat dengan sesungguhnya untuk dapat dipergunakan sebagaimana mestinya.',
    marginX,
    currentY,
    { maxWidth: contentW },
  );
  currentY += 9;

  doc.setFontSize(8.8);
  doc.text(`Wanareja, Subang, ${tglIndo}`, pageW - marginX, currentY, { align: 'right' });
  currentY += 6;

  const col1X = marginX + contentW * 0.17;
  const col2X = marginX + contentW * 0.5;
  const col3X = marginX + contentW * 0.83;

  doc.setFont('helvetica', 'normal');
  doc.text('Pengawas Ruang 1,', col1X, currentY, { align: 'center' });
  doc.text('Pengawas Ruang 2,', col2X, currentY, { align: 'center' });
  doc.text('Mengetahui,', col3X, currentY, { align: 'center' });
  doc.text('Ketua Panitia Ujian', col3X, currentY + 4.2, { align: 'center' });

  const sigLineY = currentY + 21;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text((params.pengawas1 || '-').toUpperCase(), col1X, sigLineY, { align: 'center', maxWidth: 54 });
  doc.text((params.pengawas2 && params.pengawas2 !== '-' ? params.pengawas2 : '.................................').toUpperCase(), col2X, sigLineY, {
    align: 'center',
    maxWidth: 54,
  });
  doc.text('.................................', col3X, sigLineY, { align: 'center' });

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.line(col1X - 24, sigLineY + 1.5, col1X + 24, sigLineY + 1.5);
  doc.line(col2X - 24, sigLineY + 1.5, col2X + 24, sigLineY + 1.5);
  doc.line(col3X - 24, sigLineY + 1.5, col3X + 24, sigLineY + 1.5);

  // Stamp official KOP Footer on every page
  drawOfficialKopFooterAllPages(doc);

  const safeFile = `Berita_Acara_${params.gender}_${params.tanggal}_${params.ruangan}_${params.mapel}`
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 95);
  doc.save(`${safeFile}.pdf`);
}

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
  examLogsCount = 0,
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
        const serverSchedules: ExamScheduleItem[] = Array.isArray(data.examSchedules)
          ? data.examSchedules
          : [];
        const mirrorSnap = getLocalMirrorSnapshot();
        const mirrorSchedules: ExamScheduleItem[] = Array.isArray(mirrorSnap?.examSchedules)
          ? (mirrorSnap.examSchedules as ExamScheduleItem[])
          : [];
        if (mirrorSchedules.length > serverSchedules.length) {
          // Merge mirror schedules so a cold container never drops another day's schedules (e.g. Selasa)
          const byId = new Map<string, ExamScheduleItem>();
          mirrorSchedules.forEach((sc) => {
            if (sc?.id) byId.set(sc.id, sc);
          });
          serverSchedules.forEach((sc) => {
            if (sc?.id) byId.set(sc.id, sc);
          });
          setLiveSchedules(Array.from(byId.values()));
          void ensureServerHydratedFromMirror(true, 'merge');
        } else if (Array.isArray(data.examSchedules)) {
          setLiveSchedules(serverSchedules);
        }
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
          if (Array.isArray(boot.examSchedules) && boot.examSchedules.length > 0) {
            setLiveSchedules((prev) => (boot.examSchedules.length >= prev.length ? boot.examSchedules : prev));
          }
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
  const [sesi, setSesi] = useState<string>('Sesi 1');
  const [jam, setJam] = useState<string>('07:30 - 09:00');
  const [jenisUjian, setJenisUjian] = useState<string>('ASTS GANJIL');
  const [ruangan, setRuangan] = useState<string>(ruanganUjian[0] || '');
  const [kelas, setKelas] = useState<string>('');
  const [mapel, setMapel] = useState<string>('');
  const [pengawas1, setPengawas1] = useState<string>('');
  const [pengawas2, setPengawas2] = useState<string>('');
  const [kondisiUjian, setKondisiUjian] = useState<string>('Tertib & Lancar');
  const [catatanKejadian, setCatatanKejadian] = useState<string>(
    'Ujian berlangsung tertib, aman, dan lancar tanpa kendala.',
  );
  const [savedBaTimestamp, setSavedBaTimestamp] = useState<string | null>(null);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>('');

  // Jadwal tab filters
  const [jadwalDateFilter, setJadwalDateFilter] = useState<string>('');
  const [jadwalSearch, setJadwalSearch] = useState<string>('');

  // Rekap Berita Acara & Susulan filters (default '' = Semua Tanggal agar semua hasil pengisian langsung terlihat)
  const [rekapTanggalFilter, setRekapTanggalFilter] = useState<string>('');
  const [rekapJenisFilter, setRekapJenisFilter] = useState<string>('');
  const [rekapSearch, setRekapSearch] = useState<string>('');
  const [availableRekapDates, setAvailableRekapDates] = useState<string[]>([]);

  const [siswaUjian, setSiswaUjian] = useState<StudentFormEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [riwayat, setRiwayat] = useState<BeritaAcaraRekapItem[]>([]);
  const [susulan, setSusulan] = useState<SusulanUjianItem[]>([]);
  const [countsByGender, setCountsByGender] = useState<{ Putra: number; Putri: number }>({
    Putra: 0,
    Putri: 0,
  });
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

  // Subject list: always combine complete school subject catalog with live DB + exam schedules
  const scopedMapelList = useMemo(() => {
    return mergeAllMapelOptions(
      options?.byWilayah?.[gender]?.akademik.mapel,
      options?.akademik.mapel,
      liveMapelByWilayah[gender],
      liveMapelAll,
      liveSchedules.map((s) => s.mapel),
      mapel ? [mapel] : undefined,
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

  const buildRiwayatFromMirrorLogs = useCallback(
    (logs: ExamLog[], targetDate: string, targetGender: Gender) => {
      const cleanDate = String(targetDate || '').trim();
      const filterAll = !cleanDate || cleanDate.toUpperCase() === 'SEMUA';
      const availableDatesSet = new Set<string>();
      const genderKeys = { Putra: new Set<string>(), Putri: new Set<string>() };
      const riwayatMap = new Map<
        string,
        BeritaAcaraRekapItem & { kelasSet: Set<string> }
      >();
      const susulanList: SusulanUjianItem[] = [];

      for (const ex of logs) {
        if (!ex?.namaSiswa) continue;
        const g: Gender = ex.gender === 'Putra' ? 'Putra' : 'Putri';
        const tgl = String(ex.tanggal || '').trim();
        const rg = String(ex.ruangan || '').trim().toUpperCase();
        const kls = String(ex.kelas || '').trim().toUpperCase();
        const mpl = String(ex.mapel || '').trim().toUpperCase();
        const jns = String(ex.jenisUjian || 'ASTS GANJIL').trim().toUpperCase();
        const baKey = `${tgl}|${rg}|${kls}|${mpl}|${jns}`;
        if (g === 'Putra') genderKeys.Putra.add(baKey);
        else genderKeys.Putri.add(baKey);

        if (g !== targetGender) continue;
        if (tgl) availableDatesSet.add(tgl);

        const matchesDate = filterAll || tgl === cleanDate;
        if (!matchesDate) continue;

        if (!riwayatMap.has(baKey)) {
          riwayatMap.set(baKey, {
            id: baKey,
            tanggal: tgl,
            tglIndo: formatTanggalIndo(tgl),
            timestamp: ex.timestamp || '',
            jam: ex.jam || '07:30 - 09:00',
            sesi: ex.sesi || 'Sesi 1',
            ruang: rg,
            pengawas: String(ex.pengawas1 || '').toUpperCase(),
            pengawas2: String(ex.pengawas2 || '-').toUpperCase(),
            jenisUjian: jns,
            kelas: String(ex.kelas || '').toUpperCase(),
            mapel: mpl,
            totalSiswa: 0,
            hadir: 0,
            sakit: 0,
            izin: 0,
            alfa: 0,
            tidakHadir: 0,
            persenHadir: 100,
            kondisiUjian: ex.kondisiUjian || 'Tertib & Lancar',
            catatanKejadian: ex.catatanKejadian || '',
            kelasSet: new Set<string>(),
            tidakHadirList: [],
          });
        }
        const obj = riwayatMap.get(baKey)!;
        if (ex.kelas) obj.kelasSet.add(String(ex.kelas).toUpperCase());
        obj.totalSiswa++;
        if (ex.status === 'H' || ex.status === 'T') {
          obj.hadir++;
        } else {
          if (ex.status === 'S') obj.sakit++;
          else if (ex.status === 'I') obj.izin++;
          else if (ex.status === 'A') obj.alfa++;
          obj.tidakHadir++;
          obj.tidakHadirList.push({
            nama: ex.namaSiswa,
            kelas: String(ex.kelas || '').toUpperCase(),
            status: ex.status,
            keterangan: ex.keterangan || '-',
          });
          susulanList.push({
            tgl: formatTanggalIndo(tgl),
            rawDate: tgl,
            jenis: jns,
            ruang: rg,
            pengawas: String(ex.pengawas1 || '').toUpperCase(),
            nama: ex.namaSiswa,
            kelas: String(ex.kelas || '').toUpperCase(),
            mapel: mpl,
            status: ex.status,
            keterangan: ex.keterangan || '-',
          });
        }
        if (ex.timestamp && ex.timestamp > obj.timestamp) obj.timestamp = ex.timestamp;
      }

      const riwayatItems: BeritaAcaraRekapItem[] = Array.from(riwayatMap.values())
        .map(({ kelasSet, ...rest }) => ({
          ...rest,
          kelas: Array.from(kelasSet)
            .sort((a, b) => a.localeCompare(b, 'id', { numeric: true }))
            .join(', ') || rest.kelas,
          persenHadir: rest.totalSiswa > 0 ? Math.round((rest.hadir / rest.totalSiswa) * 1000) / 10 : 100,
        }))
        .sort(
          (a, b) =>
            b.tanggal.localeCompare(a.tanggal) ||
            a.ruang.localeCompare(b.ruang, 'id', { numeric: true }) ||
            a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) ||
            a.mapel.localeCompare(b.mapel),
        );

      return {
        riwayat: riwayatItems,
        susulan: susulanList,
        countsByGender: { Putra: genderKeys.Putra.size, Putri: genderKeys.Putri.size },
        availableDates: Array.from(availableDatesSet).sort((a, b) => b.localeCompare(a)),
      };
    },
    [],
  );

  const loadRiwayatDanSusulan = useCallback(
    async (overrideDate?: string, allowMirrorRetry = true) => {
      const targetDate = overrideDate !== undefined ? overrideDate : rekapTanggalFilter;
      setLoadingRiwayat(true);
      try {
        const res = await fetch(
          `/api/ujian/riwayat?tanggal=${encodeURIComponent(targetDate)}&gender=${encodeURIComponent(gender)}`,
        );
        const data = await res.json();
        let nextRiwayat: BeritaAcaraRekapItem[] = Array.isArray(data.riwayat) ? data.riwayat : [];
        let nextSusulan: SusulanUjianItem[] = Array.isArray(data.susulan) ? data.susulan : [];
        let nextCounts = {
          Putra: Number(data.countsByGender?.Putra || 0),
          Putri: Number(data.countsByGender?.Putri || 0),
        };
        let nextDates: string[] = Array.isArray(data.availableDates) ? data.availableDates.map(String) : [];

        // Check if browser mirror holds examLogs for dates or BA sessions missing on this Vercel container
        // (e.g. container only has Senin while mirror also has Selasa).
        const mirrorSnap = getLocalMirrorSnapshot();
        const mirrorExamLogs: ExamLog[] = Array.isArray(mirrorSnap?.examLogs)
          ? (mirrorSnap.examLogs as ExamLog[])
          : [];
        if (mirrorExamLogs.length > 0) {
          const mirrorView = buildRiwayatFromMirrorLogs(mirrorExamLogs, targetDate, gender);
          const serverDates = new Set<string>(nextDates);
          const missingAnyDate = mirrorView.availableDates.some((d) => !serverDates.has(d));
          const serverIds = new Set<string>(nextRiwayat.map((r) => r.id));
          const missingAnySession = mirrorView.riwayat.some((r) => !serverIds.has(r.id));
          const shouldHydrate =
            (nextCounts.Putra === 0 && nextCounts.Putri === 0) ||
            missingAnyDate ||
            missingAnySession ||
            mirrorView.countsByGender.Putra > nextCounts.Putra ||
            mirrorView.countsByGender.Putri > nextCounts.Putri;

          if (allowMirrorRetry && shouldHydrate) {
            const hydrated = await ensureServerHydratedFromMirror(true, 'merge');
            if (hydrated) {
              setLoadingRiwayat(false);
              await loadRiwayatDanSusulan(overrideDate, false);
              return;
            }
          }

          // Always merge mirror sessions directly into UI view so even if Vercel routes to another cold container
          // immediately after restore, Tuesday Berita Acara is still 100% displayed without flickering.
          if (shouldHydrate) {
            const mergedById = new Map<string, BeritaAcaraRekapItem>();
            mirrorView.riwayat.forEach((r) => mergedById.set(r.id, r));
            nextRiwayat.forEach((r) => mergedById.set(r.id, r));
            nextRiwayat = Array.from(mergedById.values()).sort(
              (a, b) =>
                b.tanggal.localeCompare(a.tanggal) ||
                a.ruang.localeCompare(b.ruang, 'id', { numeric: true }) ||
                a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) ||
                a.mapel.localeCompare(b.mapel),
            );
            const susKey = (s: SusulanUjianItem) =>
              `${s.rawDate || s.tgl}|${s.ruang || ''}|${s.mapel}|${s.nama}`.toUpperCase();
            const mergedSus = new Map<string, SusulanUjianItem>();
            mirrorView.susulan.forEach((s) => mergedSus.set(susKey(s), s));
            nextSusulan.forEach((s) => mergedSus.set(susKey(s), s));
            nextSusulan = Array.from(mergedSus.values());
            nextCounts = {
              Putra: Math.max(nextCounts.Putra, mirrorView.countsByGender.Putra),
              Putri: Math.max(nextCounts.Putri, mirrorView.countsByGender.Putri),
            };
            nextDates = Array.from(new Set([...nextDates, ...mirrorView.availableDates])).sort((a, b) =>
              b.localeCompare(a),
            );
          }
        }

        setRiwayat(nextRiwayat);
        setSusulan(nextSusulan);
        setCountsByGender(nextCounts);
        setAvailableRekapDates(nextDates);
      } catch {
        // Fallback to local mirror if network call fails transiently
        const mirrorSnap = getLocalMirrorSnapshot();
        const mirrorExamLogs: ExamLog[] = Array.isArray(mirrorSnap?.examLogs)
          ? (mirrorSnap.examLogs as ExamLog[])
          : [];
        if (mirrorExamLogs.length > 0) {
          const mirrorView = buildRiwayatFromMirrorLogs(mirrorExamLogs, targetDate, gender);
          setRiwayat(mirrorView.riwayat);
          setSusulan(mirrorView.susulan);
          setCountsByGender(mirrorView.countsByGender);
          setAvailableRekapDates(mirrorView.availableDates);
        }
      } finally {
        setLoadingRiwayat(false);
      }
    },
    [rekapTanggalFilter, gender, buildRiwayatFromMirrorLogs],
  );

  useEffect(() => {
    loadRiwayatDanSusulan();
  }, [loadRiwayatDanSusulan, examLogsCount]);

  useEffect(() => {
    const handleRestored = () => {
      syncMasterFromServer();
      loadRiwayatDanSusulan(undefined, true);
    };
    window.addEventListener('pintar:data-restored', handleRestored);
    return () => window.removeEventListener('pintar:data-restored', handleRestored);
  }, [syncMasterFromServer, loadRiwayatDanSusulan]);

  // Live attendance breakdown for active Berita Acara form
  const baLiveStats = useMemo(() => {
    const total = siswaUjian.length;
    const hadir = siswaUjian.filter((s) => s.status === 'H' || s.status === 'T').length;
    const sakit = siswaUjian.filter((s) => s.status === 'S').length;
    const izin = siswaUjian.filter((s) => s.status === 'I').length;
    const alfa = siswaUjian.filter((s) => s.status === 'A').length;
    const tidakHadir = sakit + izin + alfa;
    const persen = total > 0 ? Math.round((hadir / total) * 1000) / 10 : 0;
    return { total, hadir, sakit, izin, alfa, tidakHadir, persen };
  }, [siswaUjian]);

  // Filtered Rekap Berita Acara & Susulan
  const filteredRiwayat = useMemo(() => {
    const q = rekapSearch.trim().toUpperCase();
    return riwayat.filter((r) => {
      if (rekapJenisFilter && r.jenisUjian !== rekapJenisFilter) return false;
      if (q) {
        const hay = `${r.tanggal} ${r.ruang} ${r.kelas} ${r.mapel} ${r.pengawas} ${r.pengawas2} ${r.jenisUjian} ${r.kondisiUjian} ${r.catatanKejadian}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [riwayat, rekapJenisFilter, rekapSearch]);

  const filteredSusulan = useMemo(() => {
    const q = rekapSearch.trim().toUpperCase();
    return susulan.filter((s) => {
      if (rekapJenisFilter && s.jenis !== rekapJenisFilter) return false;
      if (q) {
        const hay = `${s.tgl} ${s.nama} ${s.kelas} ${s.mapel} ${s.ruang || ''} ${s.pengawas || ''} ${s.keterangan}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [susulan, rekapJenisFilter, rekapSearch]);

  const rekapKpi = useMemo(() => {
    const totalRuang = filteredRiwayat.length;
    const totalSiswa = filteredRiwayat.reduce((sum, r) => sum + r.totalSiswa, 0);
    const totalHadir = filteredRiwayat.reduce((sum, r) => sum + r.hadir, 0);
    const totalSakit = filteredRiwayat.reduce((sum, r) => sum + r.sakit, 0);
    const totalIzin = filteredRiwayat.reduce((sum, r) => sum + r.izin, 0);
    const totalAlfa = filteredRiwayat.reduce((sum, r) => sum + r.alfa, 0);
    const totalTidakHadir = totalSakit + totalIzin + totalAlfa;
    const persenHadir = totalSiswa > 0 ? Math.round((totalHadir / totalSiswa) * 1000) / 10 : 0;
    return { totalRuang, totalSiswa, totalHadir, totalSakit, totalIzin, totalAlfa, totalTidakHadir, persenHadir };
  }, [filteredRiwayat]);

  const rekapJenisOptions = useMemo(() => {
    return Array.from(new Set(riwayat.map((r) => r.jenisUjian).filter(Boolean))).sort();
  }, [riwayat]);

  const fetchRoster = async (params: {
    tgl: string;
    kls: string;
    mpl: string;
    gdr: Gender;
    rg?: string;
  }) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        tanggal: params.tgl,
        kelas: params.kls,
        mapel: params.mpl,
        gender: params.gdr,
      });
      if (params.rg) qs.set('ruangan', params.rg);
      const res = await fetch(`/api/ujian/siswa?${qs.toString()}`);
      const data = await res.json();
      setSiswaUjian(data.siswa || []);
      if (data.isEdit && data.beritaAcaraMeta) {
        const meta = data.beritaAcaraMeta;
        if (meta.jam) setJam(meta.jam);
        if (meta.sesi) setSesi(meta.sesi);
        if (meta.jenisUjian) setJenisUjian(meta.jenisUjian);
        if (meta.pengawas1) setPengawas1(meta.pengawas1);
        setPengawas2(meta.pengawas2 || '');
        if (meta.kondisiUjian) setKondisiUjian(meta.kondisiUjian);
        setCatatanKejadian(meta.catatanKejadian || 'Ujian berlangsung tertib, aman, dan lancar tanpa kendala.');
        setSavedBaTimestamp(meta.timestamp || 'Tersimpan');
      } else {
        setSavedBaTimestamp(null);
      }
      notify(
        data.isEdit
          ? `${(data.siswa || []).length} peserta & Berita Acara tersimpan dimuat.`
          : `${(data.siswa || []).length} peserta ujian dimuat.`,
        'success',
      );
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
    await fetchRoster({ tgl: tanggal, kls: kelas, mpl: mapel, gdr: gender, rg: ruangan });
  };

  const applyScheduleAndLoad = async (sc: ExamScheduleItem) => {
    setSelectedScheduleId(sc.id);
    setGender(sc.gender);
    setTanggal(sc.tanggal);
    setJam(sc.jam || '07:30 - 09:00');
    setSesi(sc.sesi || 'Sesi 1');
    setJenisUjian(sc.jenisUjian);
    setRuangan(sc.ruangan);
    setKelas(sc.kelas);
    setCustomMapelMode(false);
    setMapel(sc.mapel);
    setPengawas1(sc.pengawas1);
    setPengawas2(sc.pengawas2 || '');
    setKondisiUjian('Tertib & Lancar');
    setCatatanKejadian(sc.catatan ? sc.catatan : 'Ujian berlangsung tertib, aman, dan lancar tanpa kendala.');
    setSubTab('pelaksanaan');
    await fetchRoster({
      tgl: sc.tanggal,
      kls: sc.kelas,
      mpl: sc.mapel,
      gdr: sc.gender,
      rg: sc.ruangan,
    });
  };

  const handleSaveUjian = async () => {
    if (siswaUjian.length === 0) return;
    if (!ruangan.trim() || !kelas.trim() || !mapel.trim() || !pengawas1.trim()) {
      notify('Harap lengkapi Ruang, Kelas, Mata Pelajaran, dan Pengawas 1 sebelum menyimpan Berita Acara.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ujian/simpan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gender,
          tanggal,
          jam: jam.trim() || '07:30 - 09:00',
          sesi: sesi.trim() || 'Sesi 1',
          jenisUjian,
          ruangan,
          kelas,
          mapel,
          pengawas1,
          pengawas2,
          kondisiUjian: kondisiUjian.trim() || 'Tertib & Lancar',
          catatanKejadian: catatanKejadian.trim(),
          siswa: siswaUjian,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal menyimpan Berita Acara ujian.');
      }

      // Immediately merge non-destructively into local browser mirror (works even when window.fetch is read-only)
      const savedRows: ExamLog[] = Array.isArray(data?.savedRows) ? (data.savedRows as ExamLog[]) : [];
      let allMergedExamLogs: ExamLog[] = Array.isArray(data?.examLogs)
        ? (data.examLogs as ExamLog[])
        : savedRows;
      const mirrorPatch: Record<string, unknown> = {};
      if (allMergedExamLogs.length > 0) mirrorPatch.examLogs = allMergedExamLogs;
      if (Array.isArray(data?.ruanganUjian) && data.ruanganUjian.length > 0) {
        mirrorPatch.ruanganUjian = data.ruanganUjian;
        setLiveRuangan(data.ruanganUjian);
      }
      if (Object.keys(mirrorPatch).length > 0) {
        const mergedSnap = mergeIntoLocalMirror(mirrorPatch);
        if (mergedSnap && Array.isArray(mergedSnap.examLogs)) {
          allMergedExamLogs = mergedSnap.examLogs as ExamLog[];
        }
      }

      setSavedBaTimestamp(new Date().toISOString().replace('T', ' ').slice(0, 19));
      emitDataMutated();
      onDataUpdated?.();
      await loadRiwayatDanSusulan(undefined, true);

      const forceLogIds = savedRows.map((r) => r.id).filter(Boolean);
      const cleanRoom = ruangan.trim().toUpperCase();
      if (auth.currentUser && allMergedExamLogs.length > 0) {
        try {
          const syncRes = await syncExamDataToFirestore(
            {
              ruanganUjian: cleanRoom ? [cleanRoom] : undefined,
              examLogs: allMergedExamLogs,
            },
            { pruneRemoved: false, forceLogIds: forceLogIds.length > 0 ? forceLogIds : undefined },
          );
          if (syncRes.examLogsSynced > 0 || forceLogIds.length === 0) {
            notify(
              `Berita Acara & kehadiran ujian (${savedRows.length || siswaUjian.length} peserta) berhasil disimpan dan tersinkron ke Firebase!`,
              'success',
            );
          } else {
            markCloudDirty();
            notify(
              'Berita Acara tersimpan lokal, sedang menunggu sinkronisasi penuh ke Firebase.',
              'info',
            );
          }
        } catch (fbErr) {
          markCloudDirty();
          notify(
            `Tersimpan lokal, namun sinkron Firebase tertunda: ${(fbErr as Error).message}`,
            'error',
          );
        }
      } else {
        markCloudDirty();
        notify(
          'Berita Acara tersimpan di perangkat ini! Klik "Hubungkan Firebase" di pojok kanan atas agar otomatis masuk ke cloud.',
          'info',
        );
      }
    } catch (err) {
      notify((err as Error).message || 'Gagal menyimpan Berita Acara ujian.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePrintBeritaAcara = async () => {
    if (siswaUjian.length === 0) return;
    const absenList = siswaUjian
      .filter((s) => s.status !== 'H' && s.status !== 'T')
      .map((s) => ({
        nama: s.nama,
        kelas: s.kelasAsli,
        status: s.status,
        keterangan: s.keterangan || '-',
      }));

    await generateOfficialBeritaAcaraPdf({
      gender,
      tanggal,
      jam: jam.trim() || '07:30 - 09:00',
      sesi: sesi.trim() || 'Sesi 1',
      jenisUjian,
      ruangan: ruangan || '-',
      kelas: kelas || '-',
      mapel: mapel || '-',
      pengawas1: pengawas1 || '-',
      pengawas2: pengawas2 || '-',
      kondisiUjian: kondisiUjian || 'Tertib & Lancar',
      catatanKejadian,
      totalSiswa: baLiveStats.total,
      hadir: baLiveStats.hadir,
      sakit: baLiveStats.sakit,
      izin: baLiveStats.izin,
      alfa: baLiveStats.alfa,
      tidakHadirList: absenList,
    });
    notify('PDF Berita Acara Resmi berhasil diunduh.', 'success');
  };

  const handlePrintRekapItemBaPdf = async (item: BeritaAcaraRekapItem) => {
    await generateOfficialBeritaAcaraPdf({
      gender,
      tanggal: item.tanggal,
      jam: item.jam || '07:30 - 09:00',
      sesi: item.sesi || 'Sesi 1',
      jenisUjian: item.jenisUjian,
      ruangan: item.ruang,
      kelas: item.kelas,
      mapel: item.mapel,
      pengawas1: item.pengawas,
      pengawas2: item.pengawas2,
      kondisiUjian: item.kondisiUjian || 'Tertib & Lancar',
      catatanKejadian: item.catatanKejadian || '',
      totalSiswa: item.totalSiswa,
      hadir: item.hadir,
      sakit: item.sakit,
      izin: item.izin,
      alfa: item.alfa,
      tidakHadirList: item.tidakHadirList || [],
    });
    notify(`PDF Berita Acara ${item.ruang} (${item.mapel}) berhasil diunduh.`, 'success');
  };

  const handleDownloadRekapUjianPdf = async () => {
    if (filteredRiwayat.length === 0 && filteredSusulan.length === 0) {
      notify('Belum ada data Berita Acara tersimpan untuk diunduh.', 'error');
      return;
    }
    await preloadKopAssets();
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const footerReserved = getKopFooterReservedHeight(doc);
    let y = drawOfficialKopHeader(doc);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(`REKAP PENGISIAN BERITA ACARA & SUSULAN UJIAN · WILAYAH ${gender.toUpperCase()}`, 148.5, y, { align: 'center' });
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(51, 65, 85);
    const periodeLabel = rekapTanggalFilter ? formatTanggalIndo(rekapTanggalFilter) : 'Semua Tanggal';
    doc.text(
      `Periode: ${periodeLabel} · BA Terisi: ${rekapKpi.totalRuang} ruang · Total Peserta: ${rekapKpi.totalSiswa} · Hadir: ${rekapKpi.totalHadir} (${rekapKpi.persenHadir}%) · Tidak Hadir: ${rekapKpi.totalTidakHadir} (S:${rekapKpi.totalSakit}, I:${rekapKpi.totalIzin}, A:${rekapKpi.totalAlfa})`,
      148.5,
      y,
      { align: 'center' },
    );

    autoTable(doc, {
      startY: y + 4,
      margin: { left: 14, right: 14, bottom: footerReserved },
      head: [['No', 'Tanggal & Jam', 'Jenis', 'Ruangan', 'Kelas', 'Mata Pelajaran', 'Pengawas 1 & 2', 'H/S/I/A', '% Hadir', 'Kondisi & Catatan BA']],
      body: filteredRiwayat.map((item, idx) => [
        String(idx + 1),
        `${item.tanggal}\n${item.sesi ? `${item.sesi} (${item.jam})` : item.jam}`,
        item.jenisUjian,
        item.ruang,
        item.kelas,
        item.mapel,
        item.pengawas2 && item.pengawas2 !== '-' ? `${item.pengawas}\n2. ${item.pengawas2}` : item.pengawas,
        `${item.hadir} / ${item.sakit} / ${item.izin} / ${item.alfa}`,
        `${item.persenHadir}%`,
        `${item.kondisiUjian}${item.catatanKejadian ? ` — ${item.catatanKejadian}` : ''}`,
      ]),
      theme: 'grid',
      headStyles: { fillColor: [30, 58, 95], textColor: 255, fontSize: 7.8 },
      styles: { fontSize: 7.5, cellPadding: 2 },
    });

    if (filteredSusulan.length > 0) {
      const nextY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 110) + 7;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`DAFTAR PESERTA TIDAK HADIR / SUSULAN (${filteredSusulan.length} Santri)`, 14, nextY);
      autoTable(doc, {
        startY: nextY + 3,
        margin: { left: 14, right: 14, bottom: footerReserved },
        head: [['No', 'Tanggal', 'Jenis Ujian', 'Ruangan', 'Nama Santri', 'Kelas', 'Mata Pelajaran', 'Status', 'Keterangan']],
        body: filteredSusulan.map((s, idx) => [
          String(idx + 1),
          s.tgl,
          s.jenis,
          s.ruang || '-',
          s.nama,
          s.kelas,
          s.mapel,
          s.status,
          s.keterangan || '-',
        ]),
        theme: 'grid',
        headStyles: { fillColor: [185, 28, 28], textColor: 255, fontSize: 7.8 },
        styles: { fontSize: 7.5, cellPadding: 2 },
      });
    }

    drawOfficialKopFooterAllPages(doc);
    doc.save(`Rekap_Berita_Acara_Ujian_${gender}_${rekapTanggalFilter || 'Semua'}.pdf`);
    notify('File PDF Rekap Berita Acara & Susulan berhasil diunduh.', 'success');
  };

  const handleDownloadRekapCsv = () => {
    if (filteredRiwayat.length === 0) {
      notify('Belum ada data Rekap Berita Acara untuk diekspor.', 'error');
      return;
    }
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'Tanggal',
      'Sesi',
      'Jam',
      'Jenis Ujian',
      'Wilayah',
      'Ruangan',
      'Kelas',
      'Mata Pelajaran',
      'Pengawas 1',
      'Pengawas 2',
      'Total Peserta',
      'Hadir',
      'Sakit',
      'Izin',
      'Alfa',
      'Tidak Hadir',
      'Persen Hadir (%)',
      'Kondisi Pelaksanaan',
      'Catatan Kejadian',
      'Daftar Tidak Hadir',
    ];
    const rows = filteredRiwayat.map((r) => [
      r.tanggal,
      r.sesi,
      r.jam,
      r.jenisUjian,
      gender,
      r.ruang,
      r.kelas,
      r.mapel,
      r.pengawas,
      r.pengawas2 || '-',
      r.totalSiswa,
      r.hadir,
      r.sakit,
      r.izin,
      r.alfa,
      r.tidakHadir,
      r.persenHadir,
      r.kondisiUjian,
      r.catatanKejadian,
      (r.tidakHadirList || []).map((x) => `${x.nama} (${x.status}: ${x.keterangan})`).join('; ') || 'NIHIL',
    ]);
    const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows.map((row) => row.map(esc).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Rekap_Berita_Acara_Ujian_${gender}_${rekapTanggalFilter || 'Semua'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify('File Rekap Berita Acara (CSV/Excel) berhasil diunduh.', 'success');
  };

  const handleDownloadJadwalPdf = async () => {
    if (filteredJadwalTab.length === 0) {
      notify('Belum ada jadwal ujian untuk dicetak.', 'error');
      return;
    }
    await preloadKopAssets();
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const footerReserved = getKopFooterReservedHeight(doc);
    let y = drawOfficialKopHeader(doc);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`JADWAL UJIAN & PENGAWAS · WILAYAH ${gender.toUpperCase()}`, 148.5, y, { align: 'center' });
    y += 5;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Tanggal: ${jadwalDateFilter ? formatTanggalIndo(jadwalDateFilter) : 'Semua Tanggal'} · Total Sesi: ${filteredJadwalTab.length}`,
      148.5,
      y,
      { align: 'center' },
    );
    autoTable(doc, {
      startY: y + 4,
      margin: { left: 14, right: 14, bottom: footerReserved },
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
      headStyles: { fillColor: [30, 58, 95], textColor: 255, fontSize: 8.5 },
      styles: { fontSize: 8, cellPadding: 2.2 },
    });
    drawOfficialKopFooterAllPages(doc);
    doc.save(`Jadwal_Ujian_Wilayah_${gender}_${jadwalDateFilter || 'Semua'}.pdf`);
    notify('PDF Jadwal Ujian berhasil diunduh.', 'success');
  };

  const openFromHistory = async (item: BeritaAcaraRekapItem) => {
    setTanggal(item.tanggal);
    setJam(item.jam || '07:30 - 09:00');
    setSesi(item.sesi || 'Sesi 1');
    setJenisUjian(item.jenisUjian);
    setRuangan(item.ruang);
    setKelas(item.kelas);
    setCustomMapelMode(false);
    setMapel(item.mapel);
    setPengawas1(item.pengawas);
    setPengawas2(item.pengawas2 === '-' ? '' : item.pengawas2);
    setKondisiUjian(item.kondisiUjian || 'Tertib & Lancar');
    setCatatanKejadian(item.catatanKejadian || 'Ujian berlangsung tertib, aman, dan lancar tanpa kendala.');
    setSavedBaTimestamp(item.timestamp || 'Tersimpan');
    setSubTab('pelaksanaan');
    await fetchRoster({ tgl: item.tanggal, kls: item.kelas, mpl: item.mapel, gdr: gender, rg: item.ruang });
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#dde3ec] dark:border-[#273454] pb-4">
        <div className="grid grid-cols-3 sm:inline-flex gap-1 rounded-xl bg-[#f4f6f9] dark:bg-[#0e1424] p-1 border border-[#dde3ec] dark:border-[#273454] w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setSubTab('pelaksanaan')}
            className={`rounded-lg px-2.5 sm:px-4 py-2 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate ${
              subTab === 'pelaksanaan'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                : 'text-[#556275] dark:text-[#98a6c0] hover:bg-white/80 dark:hover:bg-[#151d33] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
            }`}
          >
            Pelaksanaan Ujian
          </button>
          <button
            type="button"
            onClick={() => setSubTab('jadwal')}
            className={`rounded-lg px-2.5 sm:px-4 py-2 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate ${
              subTab === 'jadwal'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                : 'text-[#556275] dark:text-[#98a6c0] hover:bg-white/80 dark:hover:bg-[#151d33] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
            }`}
          >
            Jadwal Ujian ({wilayahSchedules.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('susulan')}
            className={`rounded-lg px-2.5 sm:px-4 py-2 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate ${
              subTab === 'susulan'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                : 'text-[#556275] dark:text-[#98a6c0] hover:bg-white/80 dark:hover:bg-[#151d33] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
            }`}
          >
            Rekap BA &amp; Susulan ({riwayat.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={syncMasterFromServer}
            disabled={loadingMaster}
            title="Sinkronkan ruangan, nama guru, dan jadwal ujian terbaru dari Admin"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-2.5 py-2 text-xs font-semibold text-[#152033] dark:text-[#ecf1fa] hover:bg-[#f4f6f9] dark:hover:bg-[#1b2540]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingMaster ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Segarkan</span>
          </button>
          <div className="grid grid-cols-2 sm:inline-flex gap-1 rounded-xl bg-[#f4f6f9] dark:bg-[#0e1424] p-1 border border-[#dde3ec] dark:border-[#273454] w-full sm:w-auto">
            {(['Putri', 'Putra'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGender(g)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  gender === g
                    ? 'bg-[#16233f] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                    : 'text-[#556275] dark:text-[#98a6c0] hover:bg-white/80 dark:hover:bg-[#151d33] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
                }`}
              >
                Wilayah {g}
                {countsByGender[g] > 0 ? ` (${countsByGender[g]} BA)` : ''}
              </button>
            ))}
          </div>
        </div>
      </div>

      {subTab === 'pelaksanaan' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left Controls */}
          <div className="lg:col-span-4 xl:col-span-3 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-[#152033] dark:text-[#ecf1fa]">Kontrol Ruang Ujian</h3>
              <span className="font-mono-num text-[11px] font-medium text-[#556275] dark:text-[#98a6c0]">
                {allRuangan.length} ruang · {orderedTeachers.length} guru
              </span>
            </div>

            {/* Quick pick from Admin Exam Schedules */}
            {wilayahSchedules.length > 0 && (
              <div className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f4f6f9] dark:bg-[#0e1424] p-2.5 space-y-1.5">
                <label className="flex items-center gap-1.5 text-[11px] font-bold text-[#152033] dark:text-[#ecf1fa]">
                  <CalendarClock className="h-3.5 w-3.5 text-[#243b73] dark:text-[#9bb4f5]" />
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
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Sesi</label>
                <input
                  type="text"
                  value={sesi}
                  onChange={(e) => setSesi(e.target.value)}
                  placeholder="Sesi 1"
                  className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs font-medium"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Jam Ujian</label>
                <input
                  type="text"
                  list="ujian-jam-presets"
                  value={jam}
                  onChange={(e) => setJam(e.target.value)}
                  placeholder="07:30 - 09:00"
                  className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs font-mono-num"
                />
                <datalist id="ujian-jam-presets">
                  {JAM_UJIAN_PRESETS.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </div>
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

            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33]">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-[#dde3ec] dark:border-[#273454] px-5 py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-sm font-bold text-[#152033] dark:text-[#ecf1fa]">
                      Peserta Ujian {kelas ? `· ${kelas}` : ''}
                    </h3>
                    {savedBaTimestamp && (
                      <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${STATUS_STAMPS.H.stamp}`}>
                        <CheckCircle2 className="h-3 w-3" />
                        BA Tersimpan ({savedBaTimestamp})
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#556275] dark:text-[#98a6c0]">
                    {ruangan || 'Belum pilih ruang'} · {mapel || '-'} · {sesi || 'Sesi 1'} ({jam || '-'}) · Pengawas: {pengawas1 || '-'}
                    {pengawas2 ? ` & ${pengawas2}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {siswaUjian.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSiswaUjian((prev) => prev.map((item) => ({ ...item, status: 'H', keterangan: '' })))
                      }
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${STATUS_STAMPS.H.stamp}`}
                    >
                      Semua hadir
                    </button>
                  )}
                  <span className="font-mono-num text-xs font-semibold text-[#556275] dark:text-[#98a6c0]">{siswaUjian.length} peserta</span>
                </div>
              </div>

              {siswaUjian.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 border-b border-[#e8edf5] dark:border-[#24314f] bg-[#f4f6f9] dark:bg-[#0e1424] px-5 py-3 text-center">
                  <div className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] py-1.5 px-2">
                    <div className="text-[10px] font-semibold uppercase text-[#556275] dark:text-[#98a6c0]">Terdaftar</div>
                    <div className="font-mono-num text-sm font-bold text-[#152033] dark:text-[#ecf1fa]">{baLiveStats.total}</div>
                  </div>
                  <div className={`rounded-lg border py-1.5 px-2 ${STATUS_STAMPS.H.stamp}`}>
                    <div className="text-[10px] font-semibold uppercase">Hadir (H)</div>
                    <div className="font-mono-num text-sm font-bold">{baLiveStats.hadir}</div>
                  </div>
                  <div className={`rounded-lg border py-1.5 px-2 ${STATUS_STAMPS.S.stamp}`}>
                    <div className="text-[10px] font-semibold uppercase">Sakit (S)</div>
                    <div className="font-mono-num text-sm font-bold">{baLiveStats.sakit}</div>
                  </div>
                  <div className={`rounded-lg border py-1.5 px-2 ${STATUS_STAMPS.I.stamp}`}>
                    <div className="text-[10px] font-semibold uppercase">Izin (I)</div>
                    <div className="font-mono-num text-sm font-bold">{baLiveStats.izin}</div>
                  </div>
                  <div className={`rounded-lg border py-1.5 px-2 ${STATUS_STAMPS.A.stamp}`}>
                    <div className="text-[10px] font-semibold uppercase">Alfa (A)</div>
                    <div className="font-mono-num text-sm font-bold">{baLiveStats.alfa}</div>
                  </div>
                  <div className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] py-1.5 px-2">
                    <div className="text-[10px] font-semibold uppercase text-[#556275] dark:text-[#98a6c0]">Kehadiran</div>
                    <div className="font-mono-num text-sm font-bold text-[#243b73] dark:text-[#9bb4f5]">{baLiveStats.persen}%</div>
                  </div>
                </div>
              )}

              <div className="p-5">
                {siswaUjian.length === 0 ? (
                  <div className="py-14 text-center text-xs text-[#556275] dark:text-[#98a6c0]">
                    Pilih salah satu <b>Jadwal Ujian</b> atau lengkapi kontrol ruang ujian di sebelah kiri lalu klik <b>Tarik Daftar Peserta</b>.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {siswaUjian.map((s, idx) => (
                      <div
                        key={s.nama}
                        className={`rounded-lg border p-3.5 transition-colors ${
                          s.status !== 'H'
                            ? 'border-[#b7791f]/40 bg-[#b7791f]/5 dark:border-[#e0ac4c]/35 dark:bg-[#e0ac4c]/5'
                            : 'border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-[#152033] dark:text-[#ecf1fa]">
                              <span className="font-mono-num text-[#556275] dark:text-[#98a6c0] mr-1">{idx + 1}.</span>
                              {s.nama}
                            </div>
                            <div className="text-[11px] text-[#556275] dark:text-[#98a6c0]">
                              {s.kelasAsli}
                              {s.syncedFromAsrama ? ' · Sinkron Asrama' : ''}
                            </div>
                          </div>
                          <div className="inline-flex gap-1">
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
                                className={`min-h-[36px] min-w-[36px] rounded-md border text-xs font-bold transition-colors ${
                                  s.status === code
                                    ? STATUS_STAMPS[code].activeBtn
                                    : STATUS_STAMPS[code].idleBtn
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
                          className="mt-2 h-8 w-full rounded-md border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#0e1424] px-2.5 text-xs text-[#152033] dark:text-[#ecf1fa]"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* FORMULIR BERITA ACARA PELAKSANAAN UJIAN */}
            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e8edf5] dark:border-[#24314f] pb-3">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[#243b73] dark:text-[#9bb4f5]" />
                  <div>
                    <h4 className="font-display text-sm font-bold text-[#152033] dark:text-[#ecf1fa]">
                      Formulir Berita Acara Pelaksanaan Ujian
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Lengkapi kondisi pelaksanaan &amp; catatan kejadian agar otomatis terekap di tab Rekap BA dan tercetak rapi pada PDF Berita Acara Resmi.
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-slate-600">
                  {formatTanggalIndo(tanggal)} · {sesi || 'Sesi 1'} ({jam || '-'})
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
                <div className="md:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kondisi Pelaksanaan Ujian
                  </label>
                  <select
                    value={kondisiUjian}
                    onChange={(e) => setKondisiUjian(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900"
                  >
                    {KONDISI_UJIAN_OPTIONS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-8 space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Catatan Kejadian Selama Ujian
                  </label>
                  <textarea
                    rows={2}
                    value={catatanKejadian}
                    onChange={(e) => setCatatanKejadian(e.target.value)}
                    placeholder="Tuliskan situasi ruang ujian, kelengkapan naskah soal, atau kendala bila ada..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {CATATAN_BA_PRESETS.map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setCatatanKejadian(preset)}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800"
                      >
                        Template {idx + 1}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                disabled={saving || siswaUjian.length === 0}
                onClick={handleSaveUjian}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 py-3 text-xs font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Save className="h-4 w-4 shrink-0" />
                {saving ? 'Menyimpan Berita Acara...' : 'Simpan Berita Acara & Kehadiran'}
              </button>
              <button
                type="button"
                disabled={siswaUjian.length === 0}
                onClick={handlePrintBeritaAcara}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#16233f] dark:bg-[#19233d] dark:border dark:border-[#34456c] px-4 py-3 text-xs font-semibold text-white dark:text-[#e8edf6] hover:bg-[#1f3159] dark:hover:bg-[#223052] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Printer className="h-4 w-4 shrink-0" />
                Cetak Berita Acara Resmi (PDF)
              </button>
            </div>
          </div>
        </div>
      ) : subTab === 'jadwal' ? (
        /* TAB JADWAL UJIAN (DARI ADMIN) */
        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#19233d]/60 px-5 py-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#16233f] dark:text-[#e8edf6]">
                Jadwal Ujian &amp; Pengawas · Wilayah {gender}{' '}
                <span className="font-mono-num text-[#64748b] dark:text-[#98a6c4]">({filteredJadwalTab.length} sesi)</span>
              </h3>
              <p className="text-xs text-[#64748b] dark:text-[#98a6c4] mt-0.5">
                Data ruangan, kelas, mata pelajaran, dan pengawas terhubung dari Menu Admin. Klik <strong className="text-[#16233f] dark:text-[#e8edf6]">Buka Ruang</strong> untuk mengisi absen &amp; Berita Acara.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={jadwalDateFilter}
                onChange={(e) => setJadwalDateFilter(e.target.value)}
                className="h-9 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-2.5 text-xs text-[#16233f] dark:text-[#e8edf6] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              >
                <option value="">Semua Tanggal</option>
                {jadwalTabDates.map((d) => (
                  <option key={d} value={d}>
                    {formatTanggalIndo(d)} ({d})
                  </option>
                ))}
              </select>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b] dark:text-[#98a6c4]" />
                <input
                  type="text"
                  value={jadwalSearch}
                  onChange={(e) => setJadwalSearch(e.target.value)}
                  placeholder="Cari ruang / mapel / guru..."
                  className="h-9 w-48 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] pl-8 pr-2.5 text-xs text-[#16233f] dark:text-[#e8edf6] placeholder:text-[#94a3b8] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleDownloadJadwalPdf}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#16233f] dark:bg-[#19233d] dark:border dark:border-[#34456c] px-3 text-xs font-semibold text-white dark:text-[#e8edf6] hover:bg-[#1f3159] dark:hover:bg-[#223052] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileDown className="h-3.5 w-3.5" />
                Unduh PDF Jadwal
              </button>
            </div>
          </div>

          {filteredJadwalTab.length === 0 ? (
            <div className="p-10 text-center space-y-1">
              <p className="text-sm font-semibold text-[#16233f] dark:text-[#e8edf6]">
                Belum ada jadwal ujian untuk Wilayah {gender}
              </p>
              <p className="text-xs text-[#64748b] dark:text-[#98a6c4]">
                Tambahkan ruangan dan jadwal ujian di <strong className="text-[#16233f] dark:text-[#e8edf6]">Menu Admin → Tab 4. Ruangan &amp; Jadwal Ujian</strong> agar jadwal tampil di sini.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="ledger-table w-full text-left text-xs">
                <thead>
                  <tr>
                    <th className="px-4 py-3">Tanggal &amp; Jam</th>
                    <th className="px-3 py-3">Jenis</th>
                    <th className="px-3 py-3">Ruangan</th>
                    <th className="px-3 py-3">Kelas</th>
                    <th className="px-3 py-3">Mata Pelajaran</th>
                    <th className="px-3 py-3">Pengawas 1 &amp; 2</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] dark:divide-[#1f2c47]">
                  {filteredJadwalTab.map((sc) => (
                    <tr key={sc.id} className="hover:bg-[#f8fafc] dark:hover:bg-[#19233d]/55 transition-colors">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-[#16233f] dark:text-[#e8edf6]">{formatTanggalIndo(sc.tanggal)}</div>
                        <div className="text-[11px] font-mono-num text-[#64748b] dark:text-[#98a6c4]">
                          {sc.sesi ? `${sc.sesi} · ` : ''}{sc.jam}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-[#4a5a75] dark:text-[#c7d3ea] font-medium">{sc.jenisUjian}</td>
                      <td className="px-3 py-3 whitespace-nowrap font-bold text-[#243b73] dark:text-[#9bb4f5]">{sc.ruangan}</td>
                      <td className="px-3 py-3 font-medium text-[#16233f] dark:text-[#e8edf6]">{sc.kelas}</td>
                      <td className="px-3 py-3 font-semibold text-[#16233f] dark:text-[#e8edf6]">
                        {sc.mapel}
                        {sc.catatan && <div className="text-[10px] font-normal text-[#64748b] dark:text-[#98a6c4]">{sc.catatan}</div>}
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-[#16233f] dark:text-[#e8edf6]">{sc.pengawas1}</div>
                        {sc.pengawas2 && <div className="text-[11px] text-[#64748b] dark:text-[#98a6c4]">2. {sc.pengawas2}</div>}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => applyScheduleAndLoad(sc)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 py-1.5 text-[11px] font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] transition-colors cursor-pointer whitespace-nowrap"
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
        /* Rekap Hasil Pengisian Berita Acara & Daftar Susulan */
        <div className="space-y-5">
          {/* KPI Ringkasan Rekap Berita Acara */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b] dark:text-[#98a6c4]">
                Berita Acara Terisi
              </div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-[#16233f] dark:text-[#e8edf6]">
                {rekapKpi.totalRuang}
              </div>
              <div className="mt-0.5 text-[11px] text-[#64748b] dark:text-[#98a6c4]">
                Sesi / ruang terekap ({gender})
              </div>
            </div>
            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b] dark:text-[#98a6c4]">
                Total Peserta Diuji
              </div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-[#16233f] dark:text-[#e8edf6]">
                {rekapKpi.totalSiswa}
              </div>
              <div className="mt-0.5 text-[11px] text-[#64748b] dark:text-[#98a6c4]">
                Akumulasi peserta sesuai filter
              </div>
            </div>
            <div className="rounded-xl border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#176944] dark:text-[#6ee7b7]">
                Peserta Hadir
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono-num text-2xl font-bold text-[#145839] dark:text-[#a7f3d0]">
                  {rekapKpi.totalHadir}
                </span>
                <span className="font-mono-num text-xs font-bold text-[#176944] dark:text-[#6ee7b7]">
                  ({rekapKpi.persenHadir}%)
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-[#176944] dark:text-[#6ee7b7]/90">
                Mengikuti ujian sesuai jadwal
              </div>
            </div>
            <div className="rounded-xl border border-[#f5c2c7] dark:border-[#6e242c] bg-[#fef4f5] dark:bg-[#2b1419] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#b42332] dark:text-[#fda4af]">
                Tidak Hadir / Susulan
              </div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-[#991b29] dark:text-[#fecdd3]">
                {rekapKpi.totalTidakHadir}
              </div>
              <div className="mt-0.5 text-[11px] font-medium font-mono-num text-[#b42332] dark:text-[#fda4af]/90">
                S: {rekapKpi.totalSakit} · I: {rekapKpi.totalIzin} · A: {rekapKpi.totalAlfa}
              </div>
            </div>
          </div>

          {/* Tabel Rekap Hasil Pengisian Berita Acara */}
          <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#19233d]/60 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#16233f] dark:text-[#e8edf6]">
                  Rekap Hasil Pengisian Berita Acara Ujian · Wilayah {gender}{' '}
                  <span className="font-mono-num text-[#64748b] dark:text-[#98a6c4]">({filteredRiwayat.length} BA)</span>
                </h3>
                <p className="text-xs text-[#64748b] dark:text-[#98a6c4] mt-0.5">
                  Seluruh Berita Acara tersimpan terekap otomatis. Klik <strong className="text-[#16233f] dark:text-[#e8edf6]">Edit BA</strong> untuk meninjau atau <strong className="text-[#16233f] dark:text-[#e8edf6]">PDF BA</strong> untuk mencetak dokumen resmi.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={rekapTanggalFilter}
                  onChange={(e) => setRekapTanggalFilter(e.target.value)}
                  className="h-9 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-2.5 text-xs text-[#16233f] dark:text-[#e8edf6] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                >
                  <option value="">Semua Tanggal</option>
                  {availableRekapDates.map((d) => (
                    <option key={d} value={d}>
                      {formatTanggalIndo(d)} ({d})
                    </option>
                  ))}
                </select>
                {rekapJenisOptions.length > 0 && (
                  <select
                    value={rekapJenisFilter}
                    onChange={(e) => setRekapJenisFilter(e.target.value)}
                    className="h-9 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-2.5 text-xs text-[#16233f] dark:text-[#e8edf6] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                  >
                    <option value="">Semua Jenis</option>
                    {rekapJenisOptions.map((j) => (
                      <option key={j} value={j}>
                        {j}
                      </option>
                    ))}
                  </select>
                )}
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b] dark:text-[#98a6c4]" />
                  <input
                    type="text"
                    value={rekapSearch}
                    onChange={(e) => setRekapSearch(e.target.value)}
                    placeholder="Cari ruang / mapel / pengawas..."
                    className="h-9 w-44 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] pl-8 pr-2.5 text-xs text-[#16233f] dark:text-[#e8edf6] placeholder:text-[#94a3b8] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleDownloadRekapUjianPdf}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#16233f] dark:bg-[#19233d] dark:border dark:border-[#34456c] px-3 text-xs font-semibold text-white dark:text-[#e8edf6] hover:bg-[#1f3159] dark:hover:bg-[#223052] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  Rekap PDF
                </button>
                <button
                  type="button"
                  onClick={handleDownloadRekapCsv}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-3 text-xs font-semibold text-[#176944] dark:text-[#6ee7b7] hover:bg-[#e5f6ee] dark:hover:bg-[#143728] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Excel / CSV
                </button>
                <button
                  type="button"
                  onClick={() => loadRiwayatDanSusulan()}
                  title="Segarkan rekap Berita Acara"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] text-[#4a5a75] dark:text-[#c7d3ea] hover:bg-[#f1f4f9] dark:hover:bg-[#19233d] transition-colors cursor-pointer shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingRiwayat ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="ledger-table w-full text-left text-xs">
                <thead>
                  <tr>
                    <th className="px-4 py-3">Tanggal &amp; Jam</th>
                    <th className="px-3 py-3">Ruang &amp; Kelas</th>
                    <th className="px-3 py-3">Mapel &amp; Jenis</th>
                    <th className="px-3 py-3">Pengawas 1 &amp; 2</th>
                    <th className="px-3 py-3">Kehadiran (H/S/I/A)</th>
                    <th className="px-3 py-3">Kondisi &amp; Catatan BA</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] dark:divide-[#1f2c47]">
                  {filteredRiwayat.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-[#64748b] dark:text-[#98a6c4]">
                        Belum ada Berita Acara ujian tersimpan untuk filter &amp; wilayah ini. Silakan isi dan simpan pada tab <strong className="text-[#16233f] dark:text-[#e8edf6]">Pelaksanaan Ujian</strong>.
                      </td>
                    </tr>
                  ) : (
                    filteredRiwayat.map((item) => (
                      <tr key={item.id} className="hover:bg-[#f8fafc] dark:hover:bg-[#19233d]/55 align-top transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-[#16233f] dark:text-[#e8edf6]">{item.tglIndo || formatTanggalIndo(item.tanggal)}</div>
                          <div className="text-[11px] font-mono-num text-[#64748b] dark:text-[#98a6c4]">
                            {item.sesi ? `${item.sesi} · ` : ''}{item.jam || '-'}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-bold text-[#243b73] dark:text-[#9bb4f5] whitespace-nowrap">{item.ruang}</div>
                          <div className="text-[11px] font-medium text-[#4a5a75] dark:text-[#c7d3ea]">{item.kelas}</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-[#16233f] dark:text-[#e8edf6]">{item.mapel}</div>
                          <div className="text-[11px] text-[#64748b] dark:text-[#98a6c4]">{item.jenisUjian}</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-[#16233f] dark:text-[#e8edf6]">{item.pengawas}</div>
                          {item.pengawas2 && item.pengawas2 !== '-' && (
                            <div className="text-[11px] text-[#64748b] dark:text-[#98a6c4]">2. {item.pengawas2}</div>
                          )}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="font-mono-num font-bold text-[#176944] dark:text-[#6ee7b7]">
                            {item.hadir}/{item.totalSiswa} ({item.persenHadir}%)
                          </div>
                          <div className="mt-1 flex items-center gap-1 text-[10px] font-mono-num font-semibold">
                            <span className={`rounded px-1.5 py-0.5 ${STATUS_STAMPS.S.stamp}`}>S:{item.sakit}</span>
                            <span className={`rounded px-1.5 py-0.5 ${STATUS_STAMPS.I.stamp}`}>I:{item.izin}</span>
                            <span className={`rounded px-1.5 py-0.5 ${STATUS_STAMPS.A.stamp}`}>A:{item.alfa}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3 max-w-xs">
                          <div className="font-semibold text-[#16233f] dark:text-[#e8edf6]">{item.kondisiUjian || 'Tertib & Lancar'}</div>
                          {item.catatanKejadian && (
                            <div className="text-[11px] text-[#64748b] dark:text-[#98a6c4] line-clamp-2">{item.catatanKejadian}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openFromHistory(item)}
                              className="rounded-md border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-2.5 py-1 text-[11px] font-semibold text-[#16233f] dark:text-[#e8edf6] hover:bg-[#f1f4f9] dark:hover:bg-[#19233d] transition-colors cursor-pointer"
                            >
                              Edit BA
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrintRekapItemBaPdf(item)}
                              className="inline-flex items-center gap-1 rounded-md bg-[#243b73] dark:bg-[#9bb4f5] px-2.5 py-1 text-[11px] font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] transition-colors cursor-pointer"
                            >
                              <Printer className="h-3 w-3" />
                              PDF BA
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Tabel Daftar Susulan Ujian Otomatis */}
          <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] overflow-hidden">
            <div className="border-b border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#19233d]/60 px-5 py-4">
              <h3 className="text-sm font-semibold text-[#16233f] dark:text-[#e8edf6]">
                Daftar Susulan Ujian Otomatis · Wilayah {gender}{' '}
                <span className="font-mono-num text-[#64748b] dark:text-[#98a6c4]">({filteredSusulan.length} Santri)</span>
              </h3>
              <p className="text-xs text-[#64748b] dark:text-[#98a6c4] mt-0.5">
                Santri dengan status Sakit (S), Izin (I), atau Alfa (A) pada Berita Acara otomatis terekap sebagai peserta ujian susulan.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="ledger-table w-full text-left text-xs">
                <thead>
                  <tr>
                    <th className="px-4 py-3">Tanggal &amp; Jenis</th>
                    <th className="px-3 py-3">Nama Santri</th>
                    <th className="px-3 py-3">Kelas &amp; Ruang</th>
                    <th className="px-3 py-3">Mata Pelajaran</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-4 py-3">Keterangan &amp; Pengawas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] dark:divide-[#1f2c47]">
                  {filteredSusulan.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[#64748b] dark:text-[#98a6c4]">
                        Tidak ada santri susulan yang tercatat pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    filteredSusulan.map((s, i) => (
                      <tr key={i} className="hover:bg-[#f8fafc] dark:hover:bg-[#19233d]/55 transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-mono-num font-medium text-[#16233f] dark:text-[#e8edf6]">{s.tgl}</div>
                          <div className="text-[11px] text-[#64748b] dark:text-[#98a6c4]">{s.jenis}</div>
                        </td>
                        <td className="px-3 py-3 font-semibold text-[#16233f] dark:text-[#e8edf6]">{s.nama}</td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-[#16233f] dark:text-[#e8edf6]">{s.kelas}</div>
                          {s.ruang && <div className="text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5]">{s.ruang}</div>}
                        </td>
                        <td className="px-3 py-3 font-semibold text-[#16233f] dark:text-[#e8edf6]">{s.mapel}</td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex rounded px-2 py-0.5 text-[11px] font-bold ${
                              s.status === 'S'
                                ? STATUS_STAMPS.S.stamp
                                : s.status === 'I'
                                ? STATUS_STAMPS.I.stamp
                                : STATUS_STAMPS.A.stamp
                            }`}
                          >
                            {s.status === 'S' ? 'Sakit (S)' : s.status === 'I' ? 'Izin (I)' : 'Alfa (A)'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-[#b42332] dark:text-[#fda4af] font-medium">{s.keterangan || '-'}</div>
                          {s.pengawas && <div className="text-[11px] text-[#64748b] dark:text-[#98a6c4]">Pengawas: {s.pengawas}</div>}
                        </td>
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
