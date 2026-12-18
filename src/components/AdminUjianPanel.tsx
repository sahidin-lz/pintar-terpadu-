import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ExamScheduleItem, Gender, ReportOptions, TeacherPublic } from '../types';
import {
  auth,
  deleteExamRoomFromFirestore,
  deleteExamScheduleFromFirestore,
  syncExamDataToFirestore,
} from '../firebase';
import { getTodayDateStr } from '../utils/exportHelpers';
import { mergeAllMapelOptions } from '../utils/mapelCatalog';
import {
  drawOfficialKopFooterAllPages,
  drawOfficialKopHeader,
  getKopFooterReservedHeight,
  preloadKopAssets,
} from '../utils/pdfKopHelper';
import {
  emitDataMutated,
  ensureServerHydratedFromMirror,
  getLocalMirrorSnapshot,
} from '../utils/sessionPersistence';

interface AdminUjianPanelProps {
  teachers: TeacherPublic[];
  ruanganUjian: string[];
  kelasList: string[];
  options: ReportOptions | null;
  examSchedules: ExamScheduleItem[];
  onDataUpdated: () => void;
  onOpenUjian?: () => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const JENIS_UJIAN_OPTIONS = [
  'ASTS GANJIL',
  'ASTS GENAP',
  'ASAS GANJIL',
  'ASAS GENAP',
  'TRY OUT',
  'UJIAN SEKOLAH',
  'UJIAN PRAKTEK',
];

const JAM_PRESETS = [
  '07:30 - 09:00',
  '09:30 - 11:00',
  '11:15 - 12:45',
  '13:30 - 15:00',
];

function getTodayIso(): string {
  return getTodayDateStr();
}

function isPureSuperAdminPlaceholder(t: TeacherPublic): boolean {
  const n = (t.nama || '').trim().toUpperCase();
  return t.peran === 'Admin Super' && (n === 'ADMIN SUPER' || n === 'ADMINISTRATOR' || n === 'ADMIN');
}

export const AdminUjianPanel: React.FC<AdminUjianPanelProps> = ({
  teachers,
  ruanganUjian,
  kelasList,
  options,
  examSchedules: examSchedulesProp,
  onDataUpdated,
  onOpenUjian,
  notify,
}) => {
  // Local synced state so Admin immediately sees updates even while bootstrap reloads
  const [localRuangan, setLocalRuangan] = useState<string[]>(ruanganUjian);
  const [localSchedules, setLocalSchedules] = useState<ExamScheduleItem[]>(examSchedulesProp);
  const [liveMapelAll, setLiveMapelAll] = useState<string[]>([]);
  const [liveMapelByWilayah, setLiveMapelByWilayah] = useState<{ Putra: string[]; Putri: string[] }>({
    Putra: [],
    Putri: [],
  });
  const [customMapelMode, setCustomMapelMode] = useState<boolean>(false);
  const [loadingSchedules, setLoadingSchedules] = useState<boolean>(false);

  useEffect(() => {
    setLocalRuangan(ruanganUjian);
  }, [ruanganUjian]);

  useEffect(() => {
    setLocalSchedules(examSchedulesProp);
  }, [examSchedulesProp]);

  const refreshExamData = async () => {
    setLoadingSchedules(true);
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
          const byId = new Map<string, ExamScheduleItem>();
          mirrorSchedules.forEach((sc) => {
            if (sc?.id) byId.set(sc.id, sc);
          });
          serverSchedules.forEach((sc) => {
            if (sc?.id) byId.set(sc.id, sc);
          });
          setLocalSchedules(Array.from(byId.values()));
          void ensureServerHydratedFromMirror(true, 'merge');
        } else if (Array.isArray(data.examSchedules)) {
          setLocalSchedules(serverSchedules);
        }
        if (Array.isArray(data.ruanganUjian)) setLocalRuangan(data.ruanganUjian);
        if (Array.isArray(data.mapelList)) setLiveMapelAll(data.mapelList);
        if (data.mapelByWilayah) {
          setLiveMapelByWilayah({
            Putra: Array.isArray(data.mapelByWilayah.Putra) ? data.mapelByWilayah.Putra : [],
            Putri: Array.isArray(data.mapelByWilayah.Putri) ? data.mapelByWilayah.Putri : [],
          });
        }
      }
    } catch {
      // ignore transient error
    } finally {
      setLoadingSchedules(false);
    }
  };

  useEffect(() => {
    refreshExamData();
  }, []);

  const persistExamToFirebaseNow = async (
    payload: {
      ruanganUjian?: string[];
      examSchedules?: ExamScheduleItem[];
    },
    pruneRemoved = false,
  ) => {
    if (!auth.currentUser) return;
    try {
      await syncExamDataToFirestore(payload, { pruneRemoved });
    } catch {
      // Non-blocking: App.tsx background cloud sync & local mirror still keep data
    }
  };

  // ==========================
  // A. RUANGAN UJIAN STATE
  // ==========================
  const [ruangInput, setRuangInput] = useState<string>('');
  const [ruangTag, setRuangTag] = useState<'NONE' | 'PUTRA' | 'PUTRI'>('NONE');
  const [editingRuangOld, setEditingRuangOld] = useState<string | null>(null);
  const [bulkMode, setBulkMode] = useState<boolean>(false);
  const [bulkText, setBulkText] = useState<string>('');
  const [savingRuang, setSavingRuang] = useState<boolean>(false);

  // ==========================
  // B. JADWAL UJIAN FORM STATE
  // ==========================
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formGender, setFormGender] = useState<Gender>('Putri');
  const [formTanggal, setFormTanggal] = useState<string>(getTodayIso());
  const [formJenis, setFormJenis] = useState<string>('ASTS GANJIL');
  const [formSesi, setFormSesi] = useState<string>('Sesi 1');
  const [formJam, setFormJam] = useState<string>('07:30 - 09:00');
  const [formRuangan, setFormRuangan] = useState<string>('');
  const [formKelas, setFormKelas] = useState<string>('');
  const [formMapel, setFormMapel] = useState<string>('');
  const [formPengawas1, setFormPengawas1] = useState<string>('');
  const [formPengawas2, setFormPengawas2] = useState<string>('');
  const [formCatatan, setFormCatatan] = useState<string>('');
  const [savingSchedule, setSavingSchedule] = useState<boolean>(false);

  // ==========================
  // C. FILTER DAFTAR JADWAL
  // ==========================
  const [filterGender, setFilterGender] = useState<'Semua' | Gender>('Semua');
  const [filterTanggal, setFilterTanggal] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Sorted list of real teacher names
  const availableTeachers = useMemo(() => {
    const nonPlaceholder = teachers.filter((t) => !isPureSuperAdminPlaceholder(t));
    const base = nonPlaceholder.length > 0 ? nonPlaceholder : teachers;
    return [...base].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }, [teachers]);

  // Class options scoped by selected Wilayah (falls back to all kelasList)
  const scopedKelasOptions = useMemo(() => {
    const byWilayah = options?.byWilayah?.[formGender]?.akademik.kelas || [];
    if (byWilayah.length > 0) return byWilayah;
    return kelasList;
  }, [options, formGender, kelasList]);

  // Subject options: always combine complete school subject catalog with live DB + exam schedules
  const scopedMapelOptions = useMemo(() => {
    return mergeAllMapelOptions(
      options?.byWilayah?.[formGender]?.akademik.mapel,
      options?.akademik.mapel,
      liveMapelByWilayah[formGender],
      liveMapelAll,
      localSchedules.map((s) => s.mapel),
      formMapel ? [formMapel] : undefined,
    );
  }, [options, formGender, liveMapelByWilayah, liveMapelAll, localSchedules, formMapel]);

  // Filtered exam schedules
  const filteredSchedules = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    return localSchedules.filter((item) => {
      if (filterGender !== 'Semua' && item.gender !== filterGender) return false;
      if (filterTanggal && item.tanggal !== filterTanggal) return false;
      if (q) {
        const hay = `${item.ruangan} ${item.kelas} ${item.mapel} ${item.pengawas1} ${item.pengawas2 || ''} ${item.jenisUjian} ${item.jam}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [localSchedules, filterGender, filterTanggal, searchQuery]);

  // Unique dates for quick filter pills
  const availableDates = useMemo(() => {
    return Array.from(new Set(localSchedules.map((s) => s.tanggal))).sort();
  }, [localSchedules]);

  // ==========================
  // HANDLERS: RUANGAN UJIAN
  // ==========================
  const handleSaveRuangan = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = ruangInput.trim();
    if (!raw) return;

    const finalName =
      !editingRuangOld && ruangTag !== 'NONE' && !raw.toUpperCase().includes(ruangTag)
        ? `${raw} ${ruangTag}`.toUpperCase()
        : raw.toUpperCase();

    setSavingRuang(true);
    try {
      if (editingRuangOld) {
        const res = await fetch('/api/import/ruangan-ujian', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ oldName: editingRuangOld, newName: finalName }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal memperbarui ruangan.');
        if (Array.isArray(data.ruanganUjian)) setLocalRuangan(data.ruanganUjian);
        const prevRoomName = editingRuangOld;
        setEditingRuangOld(null);
        setRuangInput('');
        emitDataMutated();
        onDataUpdated();
        await deleteExamRoomFromFirestore(prevRoomName);
        await persistExamToFirebaseNow(
          {
            ruanganUjian: Array.isArray(data.ruanganUjian) ? data.ruanganUjian : undefined,
          },
          false,
        );
        await refreshExamData();
        notify(`Ruangan "${prevRoomName}" diubah menjadi "${finalName}".`, 'success');
      } else {
        const res = await fetch('/api/import/ruangan-ujian', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ namaRuang: finalName }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal menambah ruangan.');
        if (Array.isArray(data.ruanganUjian)) setLocalRuangan(data.ruanganUjian);
        setRuangInput('');
        if (!formRuangan) setFormRuangan(finalName);
        emitDataMutated();
        onDataUpdated();
        await persistExamToFirebaseNow({
          ruanganUjian: Array.isArray(data.ruanganUjian) ? data.ruanganUjian : undefined,
        });
        notify(`Ruangan ujian "${finalName}" berhasil ditambahkan & tersimpan.`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan ruangan ujian.', 'error');
    } finally {
      setSavingRuang(false);
    }
  };

  const handleSaveBulkRuangan = async () => {
    const items = bulkText
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) =>
        ruangTag !== 'NONE' && !s.toUpperCase().includes(ruangTag)
          ? `${s} ${ruangTag}`.toUpperCase()
          : s.toUpperCase(),
      );
    if (items.length === 0) {
      notify('Isi minimal satu nama ruangan (pisahkan dengan baris baru atau koma).', 'error');
      return;
    }
    setSavingRuang(true);
    try {
      const res = await fetch('/api/import/ruangan-ujian', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ruanganList: items }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menambah ruangan massal.');
      if (Array.isArray(data.ruanganUjian)) setLocalRuangan(data.ruanganUjian);
      setBulkText('');
      setBulkMode(false);
      emitDataMutated();
      onDataUpdated();
      await persistExamToFirebaseNow({
        ruanganUjian: Array.isArray(data.ruanganUjian) ? data.ruanganUjian : undefined,
      });
      notify(`${items.length} ruangan ujian berhasil ditambahkan & tersimpan.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambah ruangan massal.', 'error');
    } finally {
      setSavingRuang(false);
    }
  };

  const handleDeleteRuangan = async (namaRuang: string) => {
    try {
      const res = await fetch(`/api/import/ruangan-ujian?namaRuang=${encodeURIComponent(namaRuang)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus ruangan.');
      if (Array.isArray(data.ruanganUjian)) setLocalRuangan(data.ruanganUjian);
      if (editingRuangOld === namaRuang) {
        setEditingRuangOld(null);
        setRuangInput('');
      }
      emitDataMutated();
      onDataUpdated();
      await deleteExamRoomFromFirestore(namaRuang);
      notify(`Ruangan ujian "${namaRuang}" dihapus.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus ruangan.', 'error');
    }
  };

  // ==========================
  // HANDLERS: JADWAL UJIAN
  // ==========================
  const resetScheduleForm = () => {
    setEditingId(null);
    setFormKelas('');
    setFormMapel('');
    setCustomMapelMode(false);
    setFormPengawas1('');
    setFormPengawas2('');
    setFormCatatan('');
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTanggal || !formRuangan.trim() || !formKelas.trim() || !formMapel.trim() || !formPengawas1.trim()) {
      notify('Harap lengkapi Tanggal, Ruangan, Kelas Peserta, Mata Pelajaran, dan Pengawas 1.', 'error');
      return;
    }

    setSavingSchedule(true);
    try {
      const url = editingId ? `/api/ujian/jadwal/${encodeURIComponent(editingId)}` : '/api/ujian/jadwal';
      const method = editingId ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tanggal: formTanggal,
          jam: formJam.trim() || '07:30 - 09:00',
          sesi: formSesi.trim() || undefined,
          jenisUjian: formJenis,
          gender: formGender,
          ruangan: formRuangan.trim(),
          kelas: formKelas.trim(),
          mapel: formMapel.trim(),
          pengawas1: formPengawas1.trim(),
          pengawas2: formPengawas2.trim(),
          catatan: formCatatan.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan jadwal ujian.');
      if (Array.isArray(data.examSchedules)) {
        setLocalSchedules((prev) => {
          const byId = new Map<string, ExamScheduleItem>();
          prev.forEach((sc) => {
            if (sc?.id) byId.set(sc.id, sc);
          });
          (data.examSchedules as ExamScheduleItem[]).forEach((sc) => {
            if (sc?.id) byId.set(sc.id, sc);
          });
          return Array.from(byId.values());
        });
      }
      if (Array.isArray(data.ruanganUjian)) setLocalRuangan(data.ruanganUjian);
      emitDataMutated();
      onDataUpdated();
      await persistExamToFirebaseNow({
        ruanganUjian: Array.isArray(data.ruanganUjian) ? data.ruanganUjian : undefined,
        examSchedules: Array.isArray(data.examSchedules) ? data.examSchedules : undefined,
      });
      notify(
        editingId
          ? 'Jadwal ujian berhasil diperbarui & tersimpan.'
          : 'Jadwal ujian berhasil disimpan & tersimpan.',
        'success',
      );
      resetScheduleForm();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan jadwal ujian.', 'error');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleEditSchedule = (item: ExamScheduleItem) => {
    setEditingId(item.id);
    setFormGender(item.gender);
    setFormTanggal(item.tanggal);
    setFormJenis(item.jenisUjian);
    setFormSesi(item.sesi || 'Sesi 1');
    setFormJam(item.jam || '07:30 - 09:00');
    setFormRuangan(item.ruangan);
    setFormKelas(item.kelas);
    setCustomMapelMode(false);
    setFormMapel(item.mapel);
    setFormPengawas1(item.pengawas1);
    setFormPengawas2(item.pengawas2 || '');
    setFormCatatan(item.catatan || '');
  };

  const handleDuplicateSchedule = (item: ExamScheduleItem) => {
    setEditingId(null);
    setFormGender(item.gender);
    setFormTanggal(item.tanggal);
    setFormJenis(item.jenisUjian);
    setFormSesi(item.sesi || 'Sesi 1');
    setFormJam(item.jam || '07:30 - 09:00');
    setFormRuangan(item.ruangan);
    setFormKelas(item.kelas);
    setCustomMapelMode(false);
    setFormMapel(item.mapel);
    setFormPengawas1(item.pengawas1);
    setFormPengawas2(item.pengawas2 || '');
    setFormCatatan(item.catatan || '');
    notify('Data jadwal disalin ke formulir. Silakan ubah ruangan/kelas/jam lalu simpan.', 'info');
  };

  const handleDeleteSchedule = async (item: ExamScheduleItem) => {
    try {
      const res = await fetch(`/api/ujian/jadwal/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus jadwal ujian.');
      setLocalSchedules((prev) => prev.filter((sc) => sc.id !== item.id));
      if (editingId === item.id) resetScheduleForm();
      emitDataMutated();
      onDataUpdated();
      await deleteExamScheduleFromFirestore(item.id);
      notify(`Jadwal ujian ${item.ruangan} (${item.mapel}) dihapus.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus jadwal ujian.', 'error');
    }
  };

  const handleExportPdf = async () => {
    if (filteredSchedules.length === 0) {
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
    doc.text('JADWAL PELAKSANAAN & PENGAWAS UJIAN', 148.5, y, { align: 'center' });
    y += 5;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Wilayah: ${filterGender === 'Semua' ? 'Putra & Putri' : filterGender} | Tanggal: ${filterTanggal || 'Semua Tanggal'} | Total Sesi: ${filteredSchedules.length}`,
      148.5,
      y,
      { align: 'center' },
    );

    autoTable(doc, {
      startY: y + 4,
      margin: { left: 14, right: 14, bottom: footerReserved },
      head: [['No', 'Tanggal', 'Jam / Sesi', 'Wilayah', 'Jenis', 'Ruangan', 'Kelas', 'Mata Pelajaran', 'Pengawas 1', 'Pengawas 2']],
      body: filteredSchedules.map((s, idx) => [
        String(idx + 1),
        s.tanggal,
        s.sesi ? `${s.sesi} (${s.jam})` : s.jam,
        s.gender,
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
    doc.save(`Jadwal_Ujian_${filterGender}_${filterTanggal || 'Semua'}.pdf`);
    notify('PDF Jadwal Ujian berhasil diunduh.', 'success');
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* HEADER BAR & DIRECT LINK TO MENU UJIAN */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#19233d]/70 p-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#eef2fa] dark:bg-[#1d2b4d] text-[#243b73] dark:text-[#9bb4f5] shrink-0">
              <ClipboardCheck className="h-4 w-4" />
            </span>
            <h3 className="text-sm font-bold text-[#16233f] dark:text-[#e8edf6]">
              Manajemen Ruangan &amp; Jadwal Ujian
            </h3>
          </div>
          <p className="text-xs text-[#64748b] dark:text-[#98a6c4] leading-relaxed">
            Seluruh <strong className="text-[#16233f] dark:text-[#e8edf6]">Ruangan Ujian</strong>, daftar <strong className="text-[#16233f] dark:text-[#e8edf6]">Guru Pengawas ({availableTeachers.length} guru)</strong>, dan <strong className="text-[#16233f] dark:text-[#e8edf6]">Jadwal Ujian ({localSchedules.length} sesi)</strong> otomatis terhubung ke Menu Ujian.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-3 text-xs font-semibold text-[#16233f] dark:text-[#e8edf6] hover:bg-[#f1f4f9] dark:hover:bg-[#19233d] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-[#243b73] dark:text-[#9bb4f5]" />
            Unduh PDF Jadwal
          </button>
          {onOpenUjian && (
            <button
              type="button"
              onClick={onOpenUjian}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3.5 text-xs font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] transition-colors cursor-pointer whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Buka Menu Ujian
            </button>
          )}
        </div>
      </div>

      {/* GRID: A. RUANGAN UJIAN (4 COL) + B. FORM JADWAL UJIAN (8 COL) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* BAGIAN A: KELOLA RUANGAN UJIAN */}
        <div className="lg:col-span-4 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0f1629] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#16233f] dark:text-[#e8edf6]">
                1. Daftar Ruangan Ujian <span className="font-mono-num">({localRuangan.length})</span>
              </h4>
              <p className="text-[11px] text-[#64748b] dark:text-[#98a6c4]">
                Otomatis tampil di dropdown Ruangan Menu Ujian.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setBulkMode((v) => !v);
                setEditingRuangOld(null);
              }}
              className="rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#131b2e] px-2.5 py-1 text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-[#eef2fa] dark:hover:bg-[#1d2b4d] transition-colors cursor-pointer whitespace-nowrap"
            >
              {bulkMode ? 'Mode Satuan' : 'Tambah Banyak'}
            </button>
          </div>

          {/* Label wilayah opsional */}
          <div className="flex items-center gap-1.5 text-[11px]">
            <span className="text-[#64748b] dark:text-[#98a6c4] font-medium">Label Wilayah:</span>
            {(['NONE', 'PUTRA', 'PUTRI'] as const).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setRuangTag(tag)}
                className={`rounded-md px-2 py-0.5 font-semibold transition-colors cursor-pointer ${
                  ruangTag === tag
                    ? 'bg-[#243b73] dark:bg-[#9bb4f5] text-white dark:text-[#0d1526]'
                    : 'border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#131b2e] text-[#4a5a75] dark:text-[#c7d3ea] hover:bg-[#f1f4f9] dark:hover:bg-[#19233d]'
                }`}
              >
                {tag === 'NONE' ? 'Bebas' : tag}
              </button>
            ))}
          </div>

          {!bulkMode ? (
            <form onSubmit={handleSaveRuangan} className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={ruangInput}
                  onChange={(e) => setRuangInput(e.target.value)}
                  placeholder="Contoh: RUANG 01 / LAB KOM 1"
                  className="h-9 flex-1 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#131b2e] px-3 text-xs text-[#16233f] dark:text-[#e8edf6] placeholder:text-[#94a3b8] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingRuang || !ruangInput.trim()}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 text-xs font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {editingRuangOld ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                  {editingRuangOld ? 'Simpan' : 'Tambah'}
                </button>
              </div>
              {editingRuangOld && (
                <div className="flex items-center justify-between rounded-lg bg-[#fef9ec] dark:bg-[#2c220f] border border-[#f5dca0] dark:border-[#6e5114] px-2.5 py-1.5 text-[11px] text-[#92600a] dark:text-[#fcd34d]">
                  <span>Mengubah: <strong>{editingRuangOld}</strong></span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRuangOld(null);
                      setRuangInput('');
                    }}
                    className="font-semibold underline cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              )}
            </form>
          ) : (
            <div className="space-y-2">
              <textarea
                rows={4}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'Tulis 1 ruangan per baris atau pisahkan koma:\nRUANG 01\nRUANG 02\nRUANG 03\nRUANG 04'}
                className="w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#131b2e] px-3 py-2 text-xs text-[#16233f] dark:text-[#e8edf6] placeholder:text-[#94a3b8] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveBulkRuangan}
                disabled={savingRuang}
                className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 text-xs font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Simpan Semua Ruangan
              </button>
            </div>
          )}

          {/* List ruangan */}
          {localRuangan.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#131b2e] p-4 text-center text-xs text-[#64748b] dark:text-[#98a6c4]">
              Belum ada ruangan ujian terdaftar. Tambahkan di atas agar muncul di Menu Ujian.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {localRuangan.map((r) => (
                <div
                  key={r}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] px-3 py-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setFormRuangan(r)}
                    title="Klik untuk pilih ke form jadwal"
                    className="font-semibold text-[#16233f] dark:text-[#e8edf6] hover:text-[#243b73] dark:hover:text-[#9bb4f5] text-left truncate cursor-pointer"
                  >
                    {r}
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setBulkMode(false);
                        setEditingRuangOld(r);
                        setRuangInput(r);
                      }}
                      className="rounded p-1 text-[#b45309] dark:text-[#fcd34d] hover:bg-[#fef9ec] dark:hover:bg-[#2c220f] cursor-pointer"
                      title="Edit nama ruangan"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteRuangan(r)}
                      className="rounded p-1 text-[#b42332] dark:text-[#fda4af] hover:bg-[#fef4f5] dark:hover:bg-[#2b1419] cursor-pointer"
                      title="Hapus ruangan"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* BAGIAN B: FORM INPUT / EDIT JADWAL UJIAN */}
        <form
          onSubmit={handleSaveSchedule}
          className="lg:col-span-8 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-4 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#eef2f6] dark:border-[#1f2c47] pb-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-teal-700" />
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                {editingId ? '2. Edit Jadwal Ujian' : '2. Tambah Jadwal & Penugasan Pengawas Ujian'}
              </h4>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={resetScheduleForm}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                <X className="h-3 w-3" />
                Batal Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Wilayah
              </label>
              <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                {(['Putri', 'Putra'] as Gender[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setFormGender(g);
                      setFormKelas('');
                    }}
                    className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                      formGender === g ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Tanggal Ujian
              </label>
              <input
                type="date"
                required
                value={formTanggal}
                onChange={(e) => setFormTanggal(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Jenis Ujian
              </label>
              <select
                value={formJenis}
                onChange={(e) => setFormJenis(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {JENIS_UJIAN_OPTIONS.map((j) => (
                  <option key={j} value={j}>{j}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Sesi
              </label>
              <input
                type="text"
                value={formSesi}
                onChange={(e) => setFormSesi(e.target.value)}
                placeholder="Sesi 1 / Sesi 2"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Jam Pelaksanaan
              </label>
              <div className="flex flex-wrap gap-1.5">
                <input
                  type="text"
                  required
                  value={formJam}
                  onChange={(e) => setFormJam(e.target.value)}
                  placeholder="07:30 - 09:00"
                  className="flex-1 min-w-[130px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
                {JAM_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setFormJam(preset)}
                    className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors ${
                      formJam === preset
                        ? 'border-teal-600 bg-teal-50 text-teal-800'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Ruangan Ujian
              </label>
              <input
                type="text"
                required
                list="admin-ruangan-ujian-list"
                value={formRuangan}
                onChange={(e) => setFormRuangan(e.target.value)}
                placeholder={localRuangan.length > 0 ? 'Pilih atau ketik ruangan...' : 'Ketik nama ruangan...'}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
              <datalist id="admin-ruangan-ujian-list">
                {localRuangan.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Kelas Peserta ({formGender})
              </label>
              <input
                type="text"
                required
                list="admin-kelas-ujian-list"
                value={formKelas}
                onChange={(e) => setFormKelas(e.target.value)}
                placeholder="Pilih / ketik kelas (bisa pisah koma)"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
              <datalist id="admin-kelas-ujian-list">
                {scopedKelasOptions.map((k) => (
                  <option key={k} value={k} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Mata Pelajaran ({scopedMapelOptions.length} mapel)
              </label>
              <select
                required={!customMapelMode}
                value={customMapelMode ? '__CUSTOM__' : formMapel}
                onChange={(e) => {
                  if (e.target.value === '__CUSTOM__') {
                    setCustomMapelMode(true);
                    setFormMapel('');
                  } else {
                    setCustomMapelMode(false);
                    setFormMapel(e.target.value);
                  }
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="">-- Pilih Mata Pelajaran --</option>
                {scopedMapelOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                <option value="__CUSTOM__">+ Ketik Mapel Lainnya...</option>
              </select>
              {customMapelMode && (
                <input
                  type="text"
                  required
                  value={formMapel}
                  onChange={(e) => setFormMapel(e.target.value.toUpperCase())}
                  placeholder="Ketik nama mata pelajaran..."
                  className="mt-1.5 w-full rounded-lg border border-teal-300 bg-teal-50/30 px-3 py-2 text-xs text-slate-900"
                />
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Pengawas 1 (Wajib)
              </label>
              <select
                required
                value={formPengawas1}
                onChange={(e) => setFormPengawas1(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="">-- Pilih Guru Pengawas 1 --</option>
                {availableTeachers.map((t) => (
                  <option key={t.id} value={t.nama}>
                    {t.nama} ({t.genderScope})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Pengawas 2 (Opsional)
              </label>
              <select
                value={formPengawas2}
                onChange={(e) => setFormPengawas2(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="">-- Tanpa Pengawas 2 --</option>
                {availableTeachers.map((t) => (
                  <option key={t.id} value={t.nama}>
                    {t.nama} ({t.genderScope})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Catatan (Opsional)
              </label>
              <input
                type="text"
                value={formCatatan}
                onChange={(e) => setFormCatatan(e.target.value)}
                placeholder="Contoh: Bawa kalkulator / CBT"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Users className="h-3.5 w-3.5 text-teal-600" />
              <span>
                Daftar guru aktif tersedia: <b>{availableTeachers.length}</b> guru | Kelas {formGender}: <b>{scopedKelasOptions.length}</b>
              </span>
            </div>
            <button
              type="submit"
              disabled={savingSchedule}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {savingSchedule ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {editingId ? 'Simpan Perubahan Jadwal' : 'Simpan ke Jadwal Ujian'}
            </button>
          </div>
        </form>
      </div>

      {/* BAGIAN C: TABEL DAFTAR JADWAL UJIAN */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
              3. Daftar Jadwal Ujian Tersimpan ({filteredSchedules.length} dari {localSchedules.length})
            </h4>
            <p className="text-[11px] text-slate-500">
              Pengawas dapat memilih langsung jadwal di bawah ini pada Menu Ujian untuk otomatis mengisi ruang, kelas, mapel, dan daftar peserta.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterGender}
              onChange={(e) => setFilterGender(e.target.value as 'Semua' | Gender)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="Semua">Semua Wilayah</option>
              <option value="Putra">Putra</option>
              <option value="Putri">Putri</option>
            </select>
            <select
              value={filterTanggal}
              onChange={(e) => setFilterTanggal(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="">Semua Tanggal</option>
              {availableDates.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari ruang / mapel / guru..."
                className="w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 py-1.5 text-xs text-slate-800"
              />
            </div>
            <button
              type="button"
              onClick={refreshExamData}
              disabled={loadingSchedules}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSchedules ? 'animate-spin' : ''}`} />
              Muat Ulang
            </button>
          </div>
        </div>

        {filteredSchedules.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Belum ada jadwal ujian sesuai filter. Tambahkan jadwal pada formulir di atas agar langsung keluar di Menu Ujian.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold">Tanggal &amp; Jam</th>
                  <th className="px-3.5 py-2.5 font-semibold">Wilayah &amp; Jenis</th>
                  <th className="px-3.5 py-2.5 font-semibold">Ruangan</th>
                  <th className="px-3.5 py-2.5 font-semibold">Kelas</th>
                  <th className="px-3.5 py-2.5 font-semibold">Mata Pelajaran</th>
                  <th className="px-3.5 py-2.5 font-semibold">Pengawas 1 &amp; 2</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSchedules.map((sc) => (
                  <tr key={sc.id} className="hover:bg-slate-50/70">
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{sc.tanggal}</div>
                      <div className="text-[11px] text-slate-500">
                        {sc.sesi ? `${sc.sesi} • ` : ''}{sc.jam}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-bold ${
                          sc.gender === 'Putra'
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : 'bg-pink-50 text-pink-700 border border-pink-200'
                        }`}
                      >
                        {sc.gender}
                      </span>
                      <div className="mt-0.5 text-[11px] font-medium text-slate-600">{sc.jenisUjian}</div>
                    </td>
                    <td className="px-3.5 py-2.5 font-semibold text-teal-800 whitespace-nowrap">{sc.ruangan}</td>
                    <td className="px-3.5 py-2.5 font-medium text-slate-800">{sc.kelas}</td>
                    <td className="px-3.5 py-2.5 font-semibold text-slate-900">
                      {sc.mapel}
                      {sc.catatan && <div className="text-[10px] font-normal text-slate-500">{sc.catatan}</div>}
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-700">
                      <div className="font-medium text-slate-900">{sc.pengawas1}</div>
                      {sc.pengawas2 && <div className="text-[11px] text-slate-500">2. {sc.pengawas2}</div>}
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleEditSchedule(sc)}
                          className="rounded-md border border-amber-200 bg-amber-50 p-1.5 text-amber-700 hover:bg-amber-100"
                          title="Edit jadwal"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateSchedule(sc)}
                          className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Salin ke formulir"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSchedule(sc)}
                          className="rounded-md border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100"
                          title="Hapus jadwal"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SYNC INDICATOR */}
      <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-800">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
        <span>
          Data ruangan ujian, daftar nama guru pengawas, dan jadwal ujian otomatis tersimpan ke database &amp; langsung terhubung ke Menu Ujian tanpa perlu reload.
        </span>
      </div>
    </div>
  );
};
