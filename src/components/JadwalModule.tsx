import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  BookOpen,
  CalendarPlus,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  Grid3X3,
  Home,
  List,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  Gender,
  RoomMapping,
  ScheduleItem,
  Student,
  TeacherPublic,
  WilayahFilter,
} from '../types';
import {
  downloadComponentExcelTemplate,
  parseDatabaseExcelBuffer,
  triggerExcelDownloadFromSpec,
} from '../utils/excelParser';
import { downloadOnePageMasterTimetablePdf } from '../utils/exportHelpers';
import { ALL_STANDARD_MAPEL } from '../utils/mapelCatalog';
import { emitDataMutated, loadSubTab, saveSubTab } from '../utils/sessionPersistence';

interface JadwalModuleProps {
  currentUser: TeacherPublic | null;
  teachers: TeacherPublic[];
  kelasList: string[];
  kelompokList: string[];
  rooms: RoomMapping[];
  onChanged: () => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const HARI_CONFIG: Array<{ hari: string; maxJp: number }> = [
  { hari: 'SENIN', maxJp: 6 },
  { hari: 'SELASA', maxJp: 9 },
  { hari: 'RABU', maxJp: 9 },
  { hari: 'KAMIS', maxJp: 9 },
  { hari: 'JUMAT', maxJp: 6 },
  { hari: 'SABTU', maxJp: 7 },
];

const HARI_LIST = HARI_CONFIG.map((h) => h.hari);

function getMaxJpForDay(hari: string): number {
  const found = HARI_CONFIG.find((h) => h.hari === hari.toUpperCase());
  return found ? found.maxJp : 6;
}

function parseJamRange(jamStr: string, maxJp: number): number[] {
  const clean = String(jamStr || '').trim();
  if (!clean) return [];
  const parts = clean.split(/[-–,]/).map((p) => Number.parseInt(p.replace(/[^\d]/g, ''), 10));
  if (parts.length === 1 && Number.isFinite(parts[0])) {
    const n = parts[0];
    return n >= 1 && n <= maxJp ? [n] : [];
  }
  if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    const start = Math.max(1, Math.min(parts[0], parts[1]));
    const end = Math.min(maxJp, Math.max(parts[0], parts[1]));
    const out: number[] = [];
    for (let i = start; i <= end; i++) out.push(i);
    return out;
  }
  return [];
}

function inferClassGender(kelasName: string): Gender {
  const up = kelasName.toUpperCase();
  if (
    up.includes('PUTRI') ||
    up.includes('AKHWAT') ||
    up.includes('KHADIJAH') ||
    up.includes('AISYAH') ||
    up.includes('FATIMAH') ||
    up.includes('HAFSHAH') ||
    up.includes('RUQAYYAH')
  ) {
    return 'Putri';
  }
  return 'Putra';
}

const VIBRANT_SUBJECT_PALETTES = [
  { bg: 'bg-emerald-50/90', border: 'border-emerald-300', badge: 'bg-emerald-600 text-white', text: 'text-emerald-950', sub: 'text-emerald-800' },
  { bg: 'bg-sky-50/90', border: 'border-sky-300', badge: 'bg-sky-600 text-white', text: 'text-sky-950', sub: 'text-sky-800' },
  { bg: 'bg-violet-50/90', border: 'border-violet-300', badge: 'bg-violet-600 text-white', text: 'text-violet-950', sub: 'text-violet-800' },
  { bg: 'bg-amber-50/90', border: 'border-amber-300', badge: 'bg-amber-600 text-white', text: 'text-amber-950', sub: 'text-amber-800' },
  { bg: 'bg-rose-50/90', border: 'border-rose-300', badge: 'bg-rose-600 text-white', text: 'text-rose-950', sub: 'text-rose-800' },
  { bg: 'bg-indigo-50/90', border: 'border-indigo-300', badge: 'bg-indigo-600 text-white', text: 'text-indigo-950', sub: 'text-indigo-800' },
  { bg: 'bg-teal-50/90', border: 'border-teal-300', badge: 'bg-teal-600 text-white', text: 'text-teal-950', sub: 'text-teal-800' },
  { bg: 'bg-cyan-50/90', border: 'border-cyan-300', badge: 'bg-cyan-600 text-white', text: 'text-cyan-950', sub: 'text-cyan-800' },
  { bg: 'bg-fuchsia-50/90', border: 'border-fuchsia-300', badge: 'bg-fuchsia-600 text-white', text: 'text-fuchsia-950', sub: 'text-fuchsia-800' },
  { bg: 'bg-orange-50/90', border: 'border-orange-300', badge: 'bg-orange-600 text-white', text: 'text-orange-950', sub: 'text-orange-800' },
];

function getVibrantSubjectTheme(mapel: string) {
  const clean = (mapel || '').trim().toUpperCase();
  if (/QUR|TAHFIDZ|TAHSIN|HALAQAH/.test(clean)) return VIBRANT_SUBJECT_PALETTES[0];
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return VIBRANT_SUBJECT_PALETTES[hash % VIBRANT_SUBJECT_PALETTES.length];
}

const DAY_PILL_THEMES: Record<string, { active: string; inactive: string; badge: string }> = {
  SENIN: {
    active: 'border-emerald-700 bg-emerald-600 text-white shadow-xs',
    inactive: 'border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100',
    badge: 'bg-emerald-600 text-white',
  },
  SELASA: {
    active: 'border-sky-700 bg-sky-600 text-white shadow-xs',
    inactive: 'border-sky-200 bg-sky-50/70 text-sky-900 hover:bg-sky-100',
    badge: 'bg-sky-600 text-white',
  },
  RABU: {
    active: 'border-indigo-700 bg-indigo-600 text-white shadow-xs',
    inactive: 'border-indigo-200 bg-indigo-50/70 text-indigo-900 hover:bg-indigo-100',
    badge: 'bg-indigo-600 text-white',
  },
  KAMIS: {
    active: 'border-violet-700 bg-violet-600 text-white shadow-xs',
    inactive: 'border-violet-200 bg-violet-50/70 text-violet-900 hover:bg-violet-100',
    badge: 'bg-violet-600 text-white',
  },
  JUMAT: {
    active: 'border-teal-700 bg-teal-600 text-white shadow-xs',
    inactive: 'border-teal-200 bg-teal-50/70 text-teal-900 hover:bg-teal-100',
    badge: 'bg-teal-600 text-white',
  },
  SABTU: {
    active: 'border-amber-700 bg-amber-600 text-white shadow-xs',
    inactive: 'border-amber-200 bg-amber-50/70 text-amber-900 hover:bg-amber-100',
    badge: 'bg-amber-600 text-white',
  },
};

export const JadwalModule: React.FC<JadwalModuleProps> = ({
  currentUser,
  teachers,
  kelasList,
  kelompokList,
  rooms,
  onChanged,
  notify,
}) => {
  const [subTab, setSubTab] = useState<'mengajar' | 'master' | 'pindah' | 'asrama'>(() =>
    loadSubTab('pintar_jadwal_subtab_v1', ['mengajar', 'master', 'pindah', 'asrama'] as const, 'mengajar'),
  );
  const [viewMode, setViewMode] = useState<'matriks' | 'tabel'>(() =>
    loadSubTab('pintar_jadwal_view_v1', ['matriks', 'tabel'] as const, 'matriks'),
  );
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [formMinimized, setFormMinimized] = useState<boolean>(false);

  // Master Guru & Kelas CRUD State
  const [masterSearchGuru, setMasterSearchGuru] = useState('');
  const [masterGuruNama, setMasterGuruNama] = useState('');
  const [masterGuruGender, setMasterGuruGender] = useState<Gender | 'Semua'>('Putra');
  const [masterGuruPeran, setMasterGuruPeran] = useState<'Guru' | 'Pengampu Al-Quran' | 'Wali Kelas' | 'Musyrif'>('Guru');
  const [masterGuruWaliKelas, setMasterGuruWaliKelas] = useState('');
  const [editingMasterGuruId, setEditingMasterGuruId] = useState<string | null>(null);
  const [savingMasterGuru, setSavingMasterGuru] = useState(false);

  const [masterSearchKelas, setMasterSearchKelas] = useState('');
  const [masterKelasNama, setMasterKelasNama] = useState('');
  const [masterKelasGender, setMasterKelasGender] = useState<Gender>('Putra');
  const [masterKelasKategori, setMasterKelasKategori] = useState<'Akademik' | 'Al-Quran'>('Akademik');
  const [editingMasterKelasOldName, setEditingMasterKelasOldName] = useState<string | null>(null);
  const [savingMasterKelas, setSavingMasterKelas] = useState(false);

  const [scopeFilter, setScopeFilter] = useState<'mine' | 'all'>('all');
  const [selectedDayMatrix, setSelectedDayMatrix] = useState<string>(() =>
    loadSubTab('pintar_jadwal_day_v1', ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU'] as const, 'SENIN'),
  );
  const [filterHari, setFilterHari] = useState<string>('SEMUA');
  const [filterWilayah, setFilterWilayah] = useState<WilayahFilter>('Semua');

  useEffect(() => {
    saveSubTab('pintar_jadwal_subtab_v1', subTab);
  }, [subTab]);

  useEffect(() => {
    saveSubTab('pintar_jadwal_view_v1', viewMode);
  }, [viewMode]);

  useEffect(() => {
    saveSubTab('pintar_jadwal_day_v1', selectedDayMatrix);
  }, [selectedDayMatrix]);

  // Form state (create or edit schedule)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formGuru, setFormGuru] = useState<string>(currentUser?.nama || '');
  const [formKategori, setFormKategori] = useState<'Akademik' | 'Al-Quran'>('Akademik');
  const [formHari, setFormHari] = useState<string>('SENIN');
  const [formJamKe, setFormJamKe] = useState<string>('1-2');
  const [formGender, setFormGender] = useState<Gender>(
    currentUser?.genderScope === 'Putri' ? 'Putri' : 'Putra',
  );
  const [formKelas, setFormKelas] = useState<string>('');
  const [formMapel, setFormMapel] = useState<string>('');
  const [formIsPerubahan, setFormIsPerubahan] = useState<boolean>(false);
  const [formCatatan, setFormCatatan] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  // Move Class / Student Transfer state
  const [students, setStudents] = useState<Student[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [studentWilayahFilter, setStudentWilayahFilter] = useState<WilayahFilter>('Semua');
  const [studentKelasFilter, setStudentKelasFilter] = useState<string>('SEMUA');
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [targetKelas, setTargetKelas] = useState<string>('');
  const [targetKamar, setTargetKamar] = useState<string>('');
  const [targetKelompok, setTargetKelompok] = useState<string>('');
  const [targetGender, setTargetGender] = useState<'' | Gender>('');
  const [movingStudents, setMovingStudents] = useState(false);

  // Musyrif Room Assignment state
  const [roomName, setRoomName] = useState<string>('');
  const [roomMusyrif, setRoomMusyrif] = useState<string>(currentUser?.nama || '');
  const [roomGender, setRoomGender] = useState<Gender>(
    currentUser?.genderScope === 'Putri' ? 'Putri' : 'Putra',
  );

  useEffect(() => {
    if (currentUser?.nama) {
      if (!formGuru) setFormGuru(currentUser.nama);
      if (!roomMusyrif) setRoomMusyrif(currentUser.nama);
    }
  }, [currentUser, formGuru, roomMusyrif]);

  const loadSchedules = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (scopeFilter === 'mine' && currentUser?.nama) {
      params.set('guru', currentUser.nama);
    }
    if (viewMode === 'tabel' && filterHari !== 'SEMUA') {
      params.set('hari', filterHari);
    }
    fetch(`/api/jadwal?${params.toString()}`)
      .then((r) => r.json())
      .then((data: ScheduleItem[]) => setSchedules(data))
      .finally(() => setLoading(false));
  }, [scopeFilter, filterHari, viewMode, currentUser]);

  const loadStudents = useCallback(() => {
    setLoadingStudents(true);
    fetch('/api/students')
      .then((r) => r.json())
      .then((data: Student[]) => setStudents(data))
      .finally(() => setLoadingStudents(false));
  }, []);

  useEffect(() => {
    loadSchedules();
  }, [loadSchedules]);

  useEffect(() => {
    if (subTab === 'pindah') {
      loadStudents();
    }
  }, [subTab, loadStudents]);

  const resetForm = () => {
    setEditingId(null);
    setFormGuru(currentUser?.nama || teachers[0]?.nama || '');
    setFormKategori('Akademik');
    setFormHari(selectedDayMatrix);
    setFormJamKe('1-2');
    setFormGender(currentUser?.genderScope === 'Putri' ? 'Putri' : 'Putra');
    setFormKelas('');
    setFormMapel('');
    setFormIsPerubahan(false);
    setFormCatatan('');
  };

  const handleStartEdit = (item: ScheduleItem) => {
    setFormMinimized(false);
    setEditingId(item.id);
    setFormGuru(item.guru);
    setFormKategori(item.kategori || (item.mapel.includes('QUR') ? 'Al-Quran' : 'Akademik'));
    setFormHari(item.hari);
    setFormJamKe(item.jamKe);
    setFormGender(item.gender);
    setFormKelas(item.kelas);
    setFormMapel(item.mapel);
    setFormIsPerubahan(true);
    setFormCatatan(item.catatanPerubahan || 'Perubahan jadwal / tukar kelas & JP');
  };

  const handleQuickFillSlot = (hari: string, jp: number, kelasName?: string, g?: Gender) => {
    setFormMinimized(false);
    setEditingId(null);
    setFormHari(hari);
    setFormJamKe(String(jp));
    if (kelasName) setFormKelas(kelasName);
    if (g) setFormGender(g);
    setFormIsPerubahan(false);
    setFormCatatan('');
  };

  const toggleFormJp = (jp: number) => {
    const maxJp = getMaxJpForDay(formHari);
    const currentSet = new Set(parseJamRange(formJamKe, maxJp));
    if (currentSet.has(jp)) currentSet.delete(jp);
    else currentSet.add(jp);
    const sorted = Array.from(currentSet).sort((a, b) => a - b);
    if (sorted.length === 0) {
      setFormJamKe('');
      return;
    }
    if (sorted.length === 1) {
      setFormJamKe(String(sorted[0]));
      return;
    }
    const isContiguous = sorted[sorted.length - 1] - sorted[0] === sorted.length - 1;
    setFormJamKe(isContiguous ? `${sorted[0]}-${sorted[sorted.length - 1]}` : sorted.join(','));
  };

  const [allowClashOverride, setAllowClashOverride] = useState<boolean>(false);

  const liveClashConflicts = useMemo(() => {
    const g = formGuru.trim().toUpperCase();
    const h = formHari.trim().toUpperCase();
    const k = formKelas.trim().toUpperCase();
    const maxJp = getMaxJpForDay(formHari);
    const targetSlots = parseJamRange(formJamKe, maxJp);
    if (!h || targetSlots.length === 0 || (!g && !k)) return [];

    const conflicts: Array<{
      type: 'GURU' | 'KELAS';
      overlappingJps: number[];
      item: ScheduleItem;
    }> = [];

    for (const s of schedules) {
      if (editingId && s.id === editingId) continue;
      if (s.hari.trim().toUpperCase() !== h) continue;
      const existingSlots = parseJamRange(s.jamKe, maxJp);
      const overlap = targetSlots.filter((jp) => existingSlots.includes(jp));
      if (overlap.length === 0) continue;

      if (g && s.guru.trim().toUpperCase() === g && (!k || s.kelas.trim().toUpperCase() !== k)) {
        conflicts.push({ type: 'GURU', overlappingJps: overlap, item: s });
      } else if (k && s.kelas.trim().toUpperCase() === k && (!g || s.guru.trim().toUpperCase() !== g)) {
        conflicts.push({ type: 'KELAS', overlappingJps: overlap, item: s });
      } else if (g && k && s.guru.trim().toUpperCase() === g && s.kelas.trim().toUpperCase() === k) {
        conflicts.push({ type: 'GURU', overlappingJps: overlap, item: s });
      }
    }
    return conflicts;
  }, [schedules, editingId, formGuru, formHari, formKelas, formJamKe]);

  const handleSubmitSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formGuru.trim() || !formKelas.trim() || !formMapel.trim() || !formJamKe.trim()) {
      notify('Lengkapi Guru, Kelas/Kelompok, Mata Pelajaran, dan Jam Ke.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        guru: formGuru,
        hari: formHari,
        kelas: formKelas,
        mapel: formMapel,
        jamKe: formJamKe,
        gender: formGender,
        kategori: formKategori,
        isPerubahan: formIsPerubahan,
        catatanPerubahan: formCatatan,
        allowOverride: allowClashOverride,
      };
      const res = await fetch(editingId ? `/api/jadwal/${editingId}` : '/api/jadwal', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error);
      }
      notify(
        editingId
          ? 'Perubahan jadwal berhasil disimpan & langsung aktif di Presensi.'
          : 'Jadwal pembelajaran baru berhasil ditambahkan (Validasi Anti-Bentrok Lolos).',
        'success',
      );
      setSelectedDayMatrix(formHari);
      setAllowClashOverride(false);
      resetForm();
      loadSchedules();
      onChanged();
    } catch (err) {
      notify((err as Error).message || 'Gagal menyimpan jadwal.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const [uploadingExcelJadwal, setUploadingExcelJadwal] = useState(false);

  const handleDownloadBlankJadwalExcel = () => {
    try {
      const fname = downloadComponentExcelTemplate('jadwal', 'blank');
      notify(`Mengunduh ${fname} (Template Kosong Jadwal Akademik & Al-Qur'an).`, 'success');
    } catch {
      notify('Gagal mengunduh template kosong jadwal.', 'error');
    }
  };

  const handleDownloadExistingJadwalExcel = () => {
    try {
      const targetList = visibleSchedules.length > 0 ? visibleSchedules : schedules;
      const rows: string[][] = [
        ['Guru', 'Hari', 'Kelas / Halaqah', 'Mata Pelajaran', 'Jam Ke', 'Wilayah (Putra/Putri)'],
        ...(targetList.length > 0
          ? targetList.map((s) => [s.guru, s.hari, s.kelas, s.mapel, s.jamKe, s.gender])
          : [
              [
                currentUser?.nama || 'UST. NUR FAIZIN',
                'SENIN',
                '10 ABU BAKAR AS-SHIDDIQ',
                'FIQIH IBADAH',
                '1-2',
                'Putra',
              ],
              [
                currentUser?.nama || 'UST. DAFFA M Z',
                'SELASA',
                '10-08 Putra',
                "HALAQAH AL-QUR'AN",
                '3-4',
                'Putra',
              ],
            ]),
      ];
      triggerExcelDownloadFromSpec({
        filename: 'Template_Jadwal_Mengajar_Saat_Ini.xlsx',
        sourceLabel: 'Jadwal Mengajar Akademik & Al-Quran',
        sheets: [
          {
            name: '4_Jadwal_Mengajar',
            label: 'Jadwal Putra & Putri',
            rows,
          },
        ],
      });
      notify(
        `Berhasil mengunduh ${targetList.length} jadwal yang sudah ada ke Excel (.xlsx). Silakan edit lalu upload kembali.`,
        'success'
      );
    } catch {
      notify('Gagal mengekspor jadwal ke Excel.', 'error');
    }
  };

  const handleUploadJadwalExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingExcelJadwal(true);
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const buf = ev.target?.result as ArrayBuffer;
      if (!buf) {
        setUploadingExcelJadwal(false);
        return;
      }
      try {
        const parsed = parseDatabaseExcelBuffer(buf, file.name);
        if (parsed.scheduleRows.length === 0) {
          throw new Error(
            'Tidak ada baris jadwal yang ditemukan di file Excel. Pastikan kolom: Guru | Hari | Kelas / Halaqah | Mata Pelajaran | Jam Ke | Wilayah.'
          );
        }
        const res = await fetch('/api/import/jadwal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rows: parsed.scheduleRows,
            replaceExisting: false,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal mengimpor jadwal dari Excel.');
        loadSchedules();
        onChanged();
        notify(
          `Berhasil memproses ${parsed.scheduleRows.length} baris jadwal dari Excel (${data.added || 0} baru ditambahkan, ${data.updated || 0} jadwal lama diperbarui).`,
          'success'
        );
      } catch (err) {
        notify((err as Error).message, 'error');
      } finally {
        setUploadingExcelJadwal(false);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleDeleteSchedule = async (id: string) => {
    const res = await fetch(`/api/jadwal/${id}`, { method: 'DELETE' });
    if (res.ok) {
      notify('Jadwal dihapus.', 'info');
      if (editingId === id) resetForm();
      loadSchedules();
      onChanged();
    }
  };

  const handleMoveStudents = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedStudentIds.length === 0) {
      notify('Pilih minimal 1 siswa yang ingin dipindahkan kelasnya.', 'error');
      return;
    }
    if (!targetKelas.trim() && !targetKamar.trim() && !targetKelompok.trim() && !targetGender) {
      notify('Isi Kelas tujuan, Kamar tujuan, Kelompok Qur’an, atau Wilayah baru.', 'error');
      return;
    }
    setMovingStudents(true);
    try {
      const res = await fetch('/api/students/move-class', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentIds: selectedStudentIds,
          targetKelas: targetKelas.trim() || undefined,
          targetKamar: targetKamar.trim() || undefined,
          targetKelompok: targetKelompok.trim() || undefined,
          targetGender: targetGender || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memindahkan siswa.');
      notify(`${data.moved} siswa berhasil dipindahkan / diperbarui.`, 'success');
      setSelectedStudentIds([]);
      setTargetKelas('');
      setTargetKamar('');
      setTargetKelompok('');
      setTargetGender('');
      loadStudents();
      onChanged();
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setMovingStudents(false);
    }
  };

  const handleAssignRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomName.trim() || !roomMusyrif.trim()) {
      notify('Isi nama kamar dan nama Musyrif/Musyrifah.', 'error');
      return;
    }
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kamar: roomName, musyrif: roomMusyrif, gender: roomGender }),
    });
    if (res.ok) {
      notify(`Kamar ${roomName} berhasil ditetapkan ke ${roomMusyrif}.`, 'success');
      setRoomName('');
      onChanged();
    }
  };

  const handleDeleteRoom = async (kamar: string) => {
    const res = await fetch(`/api/rooms?kamar=${encodeURIComponent(kamar)}`, { method: 'DELETE' });
    if (res.ok) {
      notify(`Pemetaan kamar ${kamar} dihapus.`, 'info');
      onChanged();
    }
  };

  const [filterKategoriJadwal, setFilterKategoriJadwal] = useState<'Akademik' | 'Al-Quran'>('Akademik');

  const classSuggestions = formKategori === 'Al-Quran' ? kelompokList : kelasList;

  const teacherSuggestions = useMemo(() => {
    return teachers.filter((t) => {
      if (/^TIM\s+(AL[-\s]?QUR|QUR)/i.test(t.nama)) return false;
      const roles = new Set([t.peran, ...(t.peranTambahan || [])]);
      const hasQuranGroups = (t.kelompokQuranBinaan || []).length > 0;
      const isQ = roles.has('Pengampu Al-Quran') || hasQuranGroups;
      const isA = roles.has('Guru') || roles.has('Wali Kelas') || (!isQ && t.peran !== 'Musyrif');
      return formKategori === 'Al-Quran' ? isQ : isA;
    });
  }, [teachers, formKategori]);

  const visibleSchedules = useMemo(
    () =>
      schedules.filter((s) => {
        if (/^TIM\s+(AL[-\s]?QUR|QUR)/i.test(s.guru)) return false;
        if (filterWilayah !== 'Semua' && s.gender !== filterWilayah) return false;
        const itemKat =
          s.kategori || (/QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(s.mapel) ? 'Al-Quran' : 'Akademik');
        return itemKat === filterKategoriJadwal;
      }),
    [schedules, filterWilayah, filterKategoriJadwal],
  );

  // Matrix columns & slots for selectedDayMatrix (strictly separated by Akademik vs Al-Qur'an)
  const dayMaxJp = getMaxJpForDay(selectedDayMatrix);
  const daySchedules = useMemo(
    () => visibleSchedules.filter((s) => s.hari.toUpperCase() === selectedDayMatrix),
    [visibleSchedules, selectedDayMatrix],
  );

  const matrixClasses = useMemo(() => {
    const map = new Map<string, Gender>();
    const baseClassPool = filterKategoriJadwal === 'Al-Quran' ? kelompokList : kelasList;
    for (const s of daySchedules) {
      map.set(s.kelas, s.gender);
    }
    for (const k of baseClassPool) {
      const g = inferClassGender(k);
      if (filterWilayah === 'Semua' || g === filterWilayah) {
        if (!map.has(k)) map.set(k, g);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0], 'id', { numeric: true }))
      .map(([kelas, gender]) => ({ kelas, gender }));
  }, [daySchedules, kelasList, kelompokList, filterWilayah, filterKategoriJadwal]);

  const visibleRooms =
    filterWilayah === 'Semua' ? rooms : rooms.filter((r) => r.gender === filterWilayah);

  // Student directory filtered for Move Class tab
  const availableStudentClasses = useMemo(
    () =>
      Array.from(
        new Set(
          students
            .filter((s) => studentWilayahFilter === 'Semua' || s.gender === studentWilayahFilter)
            .map((s) => s.kelas),
        ),
      ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true })),
    [students, studentWilayahFilter],
  );

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return students.filter((s) => {
      if (studentWilayahFilter !== 'Semua' && s.gender !== studentWilayahFilter) return false;
      if (studentKelasFilter !== 'SEMUA' && s.kelas !== studentKelasFilter) return false;
      if (
        q &&
        !s.nama.toLowerCase().includes(q) &&
        !s.kelas.toLowerCase().includes(q) &&
        !s.kamar.toLowerCase().includes(q) &&
        !(s.nis || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [students, studentWilayahFilter, studentKelasFilter, studentSearch]);

  const toggleStudentSelection = (id: string) => {
    setSelectedStudentIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleSelectAllFiltered = () => {
    const visibleIds = filteredStudents.map((s) => s.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedStudentIds.includes(id));
    if (allSelected) {
      setSelectedStudentIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedStudentIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const formDayMaxJp = getMaxJpForDay(formHari);
  const selectedFormJps = parseJamRange(formJamKe, formDayMaxJp);

  // Handlers for Daftar Guru & Daftar Kelas CRUD
  const handleSaveMasterGuru = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNama = masterGuruNama.trim().toUpperCase();
    if (!cleanNama) {
      notify('Nama guru wajib diisi.', 'error');
      return;
    }
    setSavingMasterGuru(true);
    try {
      if (editingMasterGuruId) {
        const res = await fetch(`/api/guru/${encodeURIComponent(editingMasterGuruId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nama: cleanNama,
            peran: masterGuruPeran,
            genderScope: masterGuruGender,
            waliKelasOf: masterGuruWaliKelas.trim(),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error || 'Gagal memperbarui data guru.', 'error');
          return;
        }
        notify(`Data guru ${cleanNama} berhasil diperbarui.`, 'success');
      } else {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nama: cleanNama,
            peran: masterGuruPeran,
            genderScope: masterGuruGender,
            waliKelasOf: masterGuruWaliKelas.trim(),
            pin: '1234',
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error || 'Gagal menambahkan guru baru.', 'error');
          return;
        }
        notify(`Guru ${cleanNama} berhasil ditambahkan.`, 'success');
      }
      setEditingMasterGuruId(null);
      setMasterGuruNama('');
      setMasterGuruWaliKelas('');
      emitDataMutated();
      onChanged();
      loadSchedules();
    } catch {
      notify('Gagal menyimpan data guru ke server.', 'error');
    } finally {
      setSavingMasterGuru(false);
    }
  };

  const handleEditMasterGuru = (t: TeacherPublic) => {
    setEditingMasterGuruId(t.id);
    setMasterGuruNama(t.nama);
    setMasterGuruGender(t.genderScope);
    setMasterGuruPeran(
      t.peran === 'Pengampu Al-Quran' || t.peran === 'Wali Kelas' || t.peran === 'Musyrif' ? t.peran : 'Guru',
    );
    setMasterGuruWaliKelas(t.waliKelasOf || '');
  };

  const handleDeleteMasterGuru = async (t: TeacherPublic) => {
    try {
      const res = await fetch(`/api/guru/${encodeURIComponent(t.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify(data.error || 'Gagal menghapus guru.', 'error');
        return;
      }
      if (editingMasterGuruId === t.id) {
        setEditingMasterGuruId(null);
        setMasterGuruNama('');
        setMasterGuruWaliKelas('');
      }
      notify(`Guru ${t.nama} berhasil dihapus.`, 'info');
      emitDataMutated();
      onChanged();
      loadSchedules();
    } catch {
      notify('Gagal menghapus guru dari server.', 'error');
    }
  };

  const allMasterClasses = useMemo(() => {
    const map = new Map<
      string,
      { nama: string; gender: Gender; kategori: 'Akademik' | 'Al-Quran'; jpCount: number; wali: string }
    >();
    const addEntry = (namaRaw: string, kat: 'Akademik' | 'Al-Quran', explicitGender?: Gender) => {
      const clean = (namaRaw || '').trim().toUpperCase();
      if (!clean || clean === '-') return;
      const g = explicitGender || inferClassGender(clean);
      if (!map.has(clean)) {
        const waliTeacher = teachers.find(
          (t) =>
            (t.waliKelasOf || '')
              .split(/[;,]/)
              .map((x) => x.trim().toUpperCase())
              .includes(clean),
        );
        const jpCount = schedules.filter((s) => s.kelas.trim().toUpperCase() === clean).length;
        map.set(clean, {
          nama: clean,
          gender: g,
          kategori: kat,
          jpCount,
          wali: waliTeacher?.nama || '',
        });
      }
    };
    kelasList.forEach((k) => addEntry(k, 'Akademik'));
    kelompokList.forEach((k) => addEntry(k, 'Al-Quran'));
    schedules.forEach((s) => addEntry(s.kelas, s.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik', s.gender));
    return Array.from(map.values()).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }, [kelasList, kelompokList, schedules, teachers]);

  const handleSaveMasterKelas = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNama = masterKelasNama.trim().toUpperCase();
    if (!cleanNama) {
      notify('Nama kelas wajib diisi.', 'error');
      return;
    }
    setSavingMasterKelas(true);
    try {
      if (editingMasterKelasOldName) {
        const res = await fetch('/api/classes', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            oldNama: editingMasterKelasOldName,
            newNama: cleanNama,
            gender: masterKelasGender,
            kategori: masterKelasKategori,
          }),
        });
        if (!res.ok) {
          notify('Gagal memperbarui nama kelas.', 'error');
          return;
        }
        notify(`Kelas ${editingMasterKelasOldName} berhasil diubah menjadi ${cleanNama}.`, 'success');
      } else {
        const res = await fetch('/api/classes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nama: cleanNama,
            gender: masterKelasGender,
            kategori: masterKelasKategori,
          }),
        });
        if (!res.ok) {
          notify('Gagal menambahkan kelas baru.', 'error');
          return;
        }
        notify(`Kelas ${cleanNama} berhasil ditambahkan.`, 'success');
      }
      setEditingMasterKelasOldName(null);
      setMasterKelasNama('');
      emitDataMutated();
      onChanged();
      loadSchedules();
    } catch {
      notify('Gagal menyimpan data kelas.', 'error');
    } finally {
      setSavingMasterKelas(false);
    }
  };

  const handleDeleteMasterKelas = async (namaKelas: string) => {
    try {
      const res = await fetch('/api/classes', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama: namaKelas }),
      });
      if (!res.ok) {
        notify('Gagal menghapus kelas.', 'error');
        return;
      }
      if (editingMasterKelasOldName === namaKelas) {
        setEditingMasterKelasOldName(null);
        setMasterKelasNama('');
      }
      notify(`Kelas ${namaKelas} berhasil dihapus.`, 'info');
      emitDataMutated();
      onChanged();
      loadSchedules();
    } catch {
      notify('Gagal menghapus kelas dari server.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation (Area Terproteksi Guru & Admin) */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-[#dde3ec] dark:border-[#273454] pb-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:inline-flex items-center gap-1 rounded-xl bg-[#f4f6f9] dark:bg-[#0e1424] p-1 border border-[#dde3ec] dark:border-[#273454] w-full lg:w-auto">
          <button
            type="button"
            onClick={() => setSubTab('mengajar')}
            className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
              subTab === 'mengajar'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                : 'text-[#556275] dark:text-[#98a6c0] hover:bg-white/80 dark:hover:bg-[#151d33] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
            }`}
          >
            <CalendarPlus className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Peta Jadwal &amp; Perubahan JP</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('master')}
            className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
              subTab === 'master'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                : 'text-[#556275] dark:text-[#98a6c0] hover:bg-white/80 dark:hover:bg-[#151d33] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
            }`}
          >
            <Users className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Daftar Guru &amp; Daftar Kelas</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('pindah')}
            className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
              subTab === 'pindah'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                : 'text-[#556275] dark:text-[#98a6c0] hover:bg-white/80 dark:hover:bg-[#151d33] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
            }`}
          >
            <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Pindah Kelas Siswa</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('asrama')}
            className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
              subTab === 'asrama'
                ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                : 'text-[#556275] dark:text-[#98a6c0] hover:bg-white/80 dark:hover:bg-[#151d33] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
            }`}
          >
            <Home className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Kamar Musyrif/ah</span>
          </button>
        </div>

        <p className="text-xs text-[#556275] dark:text-[#98a6c0]">
          Senin &amp; Jumat 6 JP · Selasa–Kamis 9 JP · Sabtu 7 JP.
        </p>
      </div>

      {subTab === 'mengajar' ? (
        <div className="space-y-5">
          {/* Hybrid Schedule Toolbar: Template Excel vs Sistem (Guru Akademik & Al-Qur'an) */}
          <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#16233f] dark:bg-[#0a0f1d] text-[#f0c24b] shrink-0">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-sm font-bold text-[#152033] dark:text-[#ecf1fa]">
                    Kelola Jadwal Guru Akademik &amp; Al-Qur&apos;an
                  </h3>
                </div>
                <p className="text-xs text-[#556275] dark:text-[#98a6c0] mt-0.5 leading-relaxed">
                  Tambah atau ubah jadwal langsung lewat form, klik tombol edit pada slot jadwal, atau unduh &amp; unggah file Excel (.xlsx).
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const targetClasses =
                    matrixClasses.length > 0
                      ? matrixClasses.map((c) => ({ kelas: c.kelas, gender: c.gender }))
                      : allMasterClasses.map((c) => ({ kelas: c.nama, gender: c.gender, waliKelas: c.wali }));
                  downloadOnePageMasterTimetablePdf({
                    schedules: visibleSchedules.length > 0 ? visibleSchedules : schedules,
                    classes: targetClasses,
                    wilayahLabel: `Wilayah ${filterWilayah}`,
                    kategoriLabel: filterKategoriJadwal === 'Al-Quran' ? "KBM Al-Qur'an" : 'KBM Akademik',
                  });
                  notify(
                    'Poster Time Table Semua Kelas (1 Halaman Penuh — Siap Tempel) berhasil dibuat!',
                    'success',
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#16233f] dark:bg-[#9bb4f5] px-3.5 py-2 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1d2e54] dark:hover:bg-[#b2c6f8] whitespace-nowrap shrink-0"
                title="Download seluruh kelas dalam 1 halaman penuh untuk ditempel di papan Time Table"
              >
                <Printer className="h-3.5 w-3.5" />
                Cetak Semua Kelas 1 Halaman
              </button>
              <button
                type="button"
                onClick={() => setSubTab('master')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1b2540] px-3 py-2 text-xs font-semibold text-[#152033] dark:text-[#ecf1fa] hover:bg-[#f4f6f9] dark:hover:bg-[#243154] whitespace-nowrap shrink-0"
              >
                <Users className="h-3.5 w-3.5" />
                Daftar Guru &amp; Kelas
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormMinimized(false);
                  setEditingId(null);
                  setFormKategori('Akademik');
                  setFilterKategoriJadwal('Akademik');
                  if (currentUser?.nama) setFormGuru(currentUser.nama);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#243b73] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1c2f5c] whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Jadwal Akademik
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormMinimized(false);
                  setEditingId(null);
                  setFormKategori('Al-Quran');
                  setFilterKategoriJadwal('Al-Quran');
                  setFormMapel("HALAQAH AL-QUR'AN");
                  if (currentUser?.nama) setFormGuru(currentUser.nama);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#b7791f]/40 bg-[#b7791f]/10 dark:bg-[#e0ac4c]/15 px-3 py-2 text-xs font-semibold text-[#9a6518] dark:text-[#e0ac4c] hover:bg-[#b7791f]/15 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Jadwal Al-Qur&apos;an
              </button>
              <button
                type="button"
                onClick={handleDownloadBlankJadwalExcel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1b2540] px-3 py-2 text-xs font-semibold text-[#152033] dark:text-[#ecf1fa] hover:bg-[#f4f6f9] dark:hover:bg-[#243154] whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 text-[#243b73] dark:text-[#9bb4f5]" />
                Template (.xlsx)
              </button>
              <button
                type="button"
                onClick={handleDownloadExistingJadwalExcel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1b2540] px-3 py-2 text-xs font-semibold text-[#152033] dark:text-[#ecf1fa] hover:bg-[#f4f6f9] dark:hover:bg-[#243154] whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 text-[#1f8a5b] dark:text-[#4cc38a]" />
                Unduh Jadwal (.xlsx)
              </button>
              <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#16233f] dark:bg-[#0a0f1d] border border-[#273454] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1f3159] cursor-pointer whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5 text-[#f0c24b]" />
                <span>{uploadingExcelJadwal ? 'Mengunggah...' : 'Unggah Excel (.xlsx)'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  disabled={uploadingExcelJadwal}
                  onChange={handleUploadJadwalExcel}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Create / Edit Form (Collapsible) */}
          {formMinimized ? (
            <div className="lg:col-span-12 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#556275] dark:text-[#98a6c0]">
                <span className="font-semibold text-[#152033] dark:text-[#ecf1fa]">
                  {editingId ? 'Ubah / Revisi Jadwal' : 'Buat / Ubah Jadwal Pembelajaran'}
                </span>
                <span className="opacity-40">·</span>
                <span>{formGuru || 'Guru belum dipilih'}</span>
                <span className="opacity-40">·</span>
                <span className="font-mono-num">{formHari} (JP {formJamKe || '-'})</span>
                <span className="opacity-40">·</span>
                <span>{formKelas || 'Pilih kelas'}</span>
              </div>
              <button
                type="button"
                onClick={() => setFormMinimized(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1c2f5c] whitespace-nowrap"
              >
                <ChevronDown className="h-3.5 w-3.5" />
                Buka Form Jadwal
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSubmitSchedule}
              className="lg:col-span-4 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#e8edf5] dark:border-[#24314f] pb-3">
                <h2 className="font-display text-sm font-bold text-[#152033] dark:text-[#ecf1fa]">
                  {editingId ? 'Ubah Kelas / Mapel / Jam Ke' : 'Tambah / Atur Jadwal JP'}
                </h2>
                <div className="flex items-center gap-1.5">
                  {editingId && (
                    <button
                      type="button"
                      onClick={resetForm}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#556275] dark:text-[#98a6c0] hover:text-[#152033] dark:hover:text-[#ecf1fa]"
                    >
                      <X className="h-3.5 w-3.5" />
                      Batal
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFormMinimized(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f4f6f9] dark:bg-[#0e1424] px-2 py-1 text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0] hover:text-[#152033] dark:hover:text-[#ecf1fa]"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                    Tutup
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#152033] dark:text-[#ecf1fa] mb-1">
                  {formKategori === 'Al-Quran' ? "Nama Guru Al-Qur'an *" : 'Nama Guru Akademik *'}
                </label>
                <input
                  type="text"
                  list="guru-datalist"
                  value={formGuru}
                  onChange={(e) => setFormGuru(e.target.value)}
                  placeholder="Ketik atau pilih nama guru..."
                  className="h-9 w-full rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#0e1424] px-3 text-xs font-medium text-[#152033] dark:text-[#ecf1fa] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
                <datalist id="guru-datalist">
                  {teacherSuggestions.map((t) => (
                    <option key={t.id} value={t.nama} />
                  ))}
                </datalist>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori</label>
                  <select
                    value={formKategori}
                    onChange={(e) => {
                      const nextKat = e.target.value as 'Akademik' | 'Al-Quran';
                      setFormKategori(nextKat);
                      setFilterKategoriJadwal(nextKat);
                      setFormKelas('');
                    }}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="Akademik">Akademik (Kelas Rombel)</option>
                    <option value="Al-Quran">Al-Qur&apos;an (Kelompok)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Wilayah</label>
                  <select
                    value={formGender}
                    onChange={(e) => setFormGender(e.target.value as Gender)}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="Putra">Wilayah Putra</option>
                    <option value="Putri">Wilayah Putri</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Hari &amp; Kapasitas Jam Pelajaran *
                </label>
                <select
                  value={formHari}
                  onChange={(e) => {
                    setFormHari(e.target.value);
                    setSelectedDayMatrix(e.target.value);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                >
                  {HARI_CONFIG.map((h) => (
                    <option key={h.hari} value={h.hari}>
                      {h.hari} (Maks {h.maxJp} JP)
                    </option>
                  ))}
                </select>
              </div>

              {/* Interactive JP Slot Picker */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">
                    Pilih Jam Ke- ({formHari}: 1–{formDayMaxJp} JP)
                  </span>
                  <span className="font-mono-num text-[11px] font-bold text-teal-700">
                    JP {formJamKe || '-'}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {Array.from({ length: formDayMaxJp }, (_, idx) => idx + 1).map((jp) => {
                    const active = selectedFormJps.includes(jp);
                    return (
                      <button
                        key={jp}
                        type="button"
                        onClick={() => toggleFormJp(jp)}
                        className={`h-8 rounded-md font-mono-num text-xs font-semibold border transition-colors ${
                          active
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-teal-400'
                        }`}
                      >
                        JP {jp}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={formJamKe}
                  onChange={(e) => setFormJamKe(e.target.value)}
                  placeholder="Atau ketik manual misal: 1-2 atau 4"
                  className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs font-mono-num"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {formKategori === 'Al-Quran'
                    ? "Kelas / Kelompok Al-Qur'an *"
                    : 'Nama Kelas Akademik (Rombel) *'}
                </label>
                <input
                  type="text"
                  list="kelas-datalist"
                  value={formKelas}
                  onChange={(e) => setFormKelas(e.target.value)}
                  placeholder={formKategori === 'Al-Quran' ? 'Contoh: 10-08 Putra' : 'Contoh: 10 ABU BAKAR AS-SHIDDIQ'}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-medium focus:border-teal-600 focus:outline-none"
                />
                <datalist id="kelas-datalist">
                  {classSuggestions.map((k) => (
                    <option key={k} value={k} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mata Pelajaran / Agenda *</label>
                <input
                  type="text"
                  list="jadwal-mapel-datalist"
                  value={formMapel}
                  onChange={(e) => setFormMapel(e.target.value)}
                  placeholder={formKategori === 'Al-Quran' ? "Contoh: TAHFIDZ AL-QUR'AN" : 'Contoh: MATEMATIKA'}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-medium focus:border-teal-600 focus:outline-none"
                />
                <datalist id="jadwal-mapel-datalist">
                  {ALL_STANDARD_MAPEL.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formIsPerubahan}
                    onChange={(e) => setFormIsPerubahan(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-amber-600"
                  />
                  Tandai sebagai Perubahan / Pergantian JP &amp; Kelas
                </label>
                {formIsPerubahan && (
                  <input
                    type="text"
                    value={formCatatan}
                    onChange={(e) => setFormCatatan(e.target.value)}
                    placeholder="Contoh: Pindah ruang kelas / tukar JP pertengahan semester"
                    className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs"
                  />
                )}
              </div>

              {liveClashConflicts.length > 0 && (
                <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 space-y-2">
                  <div className="text-xs font-bold text-rose-900">
                    Peringatan Bentrok Jadwal Terdeteksi ({liveClashConflicts.length} Konflik):
                  </div>
                  <div className="space-y-1 text-[11px] text-rose-800">
                    {liveClashConflicts.map((c, idx) => (
                      <div key={idx} className="leading-snug">
                        •{' '}
                        {c.type === 'GURU' ? (
                          <span>
                            <strong>Bentrok Guru:</strong> {c.item.guru} sudah mengajar{' '}
                            <strong>{c.item.mapel}</strong> di kelas <strong>{c.item.kelas}</strong> pada{' '}
                            {c.item.hari} JP {c.overlappingJps.join(', ')}.
                          </span>
                        ) : (
                          <span>
                            <strong>Bentrok Kelas:</strong> Kelas <strong>{c.item.kelas}</strong> sudah diisi{' '}
                            <strong>{c.item.guru}</strong> ({c.item.mapel}) pada {c.item.hari} JP{' '}
                            {c.overlappingJps.join(', ')}.
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 pt-1 border-t border-rose-200 text-[11px] font-semibold text-rose-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowClashOverride}
                      onChange={(e) => setAllowClashOverride(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-rose-400 text-rose-700"
                    />
                    Izinkan Override (Khusus Team Teaching / Kelas Gabungan)
                  </label>
                </div>
              )}

              <button
                type="submit"
                disabled={saving || (liveClashConflicts.length > 0 && !allowClashOverride)}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:bg-slate-300 whitespace-nowrap shrink-0"
              >
                {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {saving
                  ? 'Menyimpan...'
                  : liveClashConflicts.length > 0 && !allowClashOverride
                  ? 'Jadwal Bentrok (Ubah JP atau Centang Override)'
                  : editingId
                  ? 'Simpan Perubahan Jadwal'
                  : 'Tambahkan ke Jadwal'}
              </button>
            </form>
          )}

          {/* Visual Timetable Matrix & Table View */}
          <div
            className={`${
              formMinimized ? 'lg:col-span-12' : 'lg:col-span-8'
            } space-y-4`}
          >
            {/* Controls Header Card */}
            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-4 space-y-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#152033] dark:text-[#ecf1fa]">
                    Peta Jadwal {filterKategoriJadwal === 'Al-Quran' ? "Guru & Kelas Al-Qur'an" : 'Guru & Kelas Akademik'} ({visibleSchedules.length} slot aktif)
                  </h3>
                  <p className="text-xs text-[#556275] dark:text-[#98a6c0]">
                    {filterKategoriJadwal === 'Al-Quran'
                      ? "Menampilkan khusus Guru Al-Qur'an dan Kelompok Al-Qur'an."
                      : 'Menampilkan khusus Guru Akademik dan Kelas Rombel.'}
                  </p>
                </div>

                <div className="inline-flex items-center gap-1 rounded-lg bg-[#f4f6f9] dark:bg-[#0e1424] border border-[#dde3ec] dark:border-[#273454] p-1 text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewMode('matriks')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-colors ${
                      viewMode === 'matriks'
                        ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                        : 'text-[#556275] dark:text-[#98a6c0]'
                    }`}
                  >
                    <Grid3X3 className="h-3.5 w-3.5" />
                    Matriks JP
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('tabel')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-colors ${
                      viewMode === 'tabel'
                        ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d] shadow-xs'
                        : 'text-[#556275] dark:text-[#98a6c0]'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                    Daftar Tabel
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e8edf5] dark:border-[#24314f] pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Category Switcher: Guru & Kelas Akademik vs Guru & Kelas Al-Qur'an */}
                  <div className="inline-flex rounded-lg bg-[#f4f6f9] dark:bg-[#0e1424] border border-[#dde3ec] dark:border-[#273454] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterKategoriJadwal('Akademik');
                        setFormKategori('Akademik');
                      }}
                      className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                        filterKategoriJadwal === 'Akademik'
                          ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                          : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
                      }`}
                    >
                      Akademik
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFilterKategoriJadwal('Al-Quran');
                        setFormKategori('Al-Quran');
                      }}
                      className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                        filterKategoriJadwal === 'Al-Quran'
                          ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                          : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#152033] dark:hover:text-[#ecf1fa]'
                      }`}
                    >
                      Al-Qur&apos;an
                    </button>
                  </div>

                  <div className="inline-flex flex-wrap rounded-lg bg-[#f4f6f9] dark:bg-[#0e1424] border border-[#dde3ec] dark:border-[#273454] p-0.5 text-xs">
                    {(['Semua', 'Putra', 'Putri'] as const).map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setFilterWilayah(w)}
                        className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                          filterWilayah === w
                            ? 'bg-white dark:bg-[#151d33] text-[#152033] dark:text-[#ecf1fa] shadow-xs'
                            : 'text-[#556275] dark:text-[#98a6c0]'
                        }`}
                      >
                        {w === 'Semua' ? 'Semua Wilayah' : `Wilayah ${w}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {currentUser && (
                    <div className="inline-flex rounded-lg bg-[#f4f6f9] dark:bg-[#0e1424] border border-[#dde3ec] dark:border-[#273454] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setScopeFilter('mine')}
                        className={`rounded-md px-2.5 py-1 font-semibold ${
                          scopeFilter === 'mine'
                            ? 'bg-white dark:bg-[#151d33] text-[#152033] dark:text-[#ecf1fa] shadow-xs'
                            : 'text-[#556275] dark:text-[#98a6c0]'
                        }`}
                      >
                        Jadwal Saya
                      </button>
                      <button
                        type="button"
                        onClick={() => setScopeFilter('all')}
                        className={`rounded-md px-2.5 py-1 font-semibold ${
                          scopeFilter === 'all'
                            ? 'bg-white dark:bg-[#151d33] text-[#152033] dark:text-[#ecf1fa] shadow-xs'
                            : 'text-[#556275] dark:text-[#98a6c0]'
                        }`}
                      >
                        Semua Guru
                      </button>
                    </div>
                  )}

                  {viewMode === 'tabel' && (
                    <select
                      value={filterHari}
                      onChange={(e) => setFilterHari(e.target.value)}
                      className="h-8 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-medium text-[#152033] dark:text-[#ecf1fa]"
                    >
                      <option value="SEMUA">Semua Hari</option>
                      {HARI_LIST.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            </div>

            {viewMode === 'matriks' ? (
              <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden">
                {/* Day Selector Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dde3ec] dark:border-[#273454] bg-[#f4f6f9] dark:bg-[#0e1424] px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    {HARI_CONFIG.map((cfg) => {
                      const active = selectedDayMatrix === cfg.hari;
                      const countForDay = visibleSchedules.filter(
                        (s) => String(s.hari || '').trim().toUpperCase() === cfg.hari,
                      ).length;
                      return (
                        <button
                          key={cfg.hari}
                          type="button"
                          onClick={() => setSelectedDayMatrix(cfg.hari)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                            active
                              ? 'border-[#243b73] bg-[#243b73] text-white dark:border-[#9bb4f5] dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                              : 'border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] text-[#152033] dark:text-[#ecf1fa] hover:border-[#243b73]/50'
                          }`}
                        >
                          <span>{cfg.hari}</span>
                          <span
                            className={`font-mono-num text-[11px] ${
                              active ? 'opacity-90' : 'text-[#556275] dark:text-[#98a6c0]'
                            }`}
                          >
                            ({cfg.maxJp} JP{countForDay > 0 ? ` · ${countForDay}` : ''})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Visual JP Matrix Table */}
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#273454] bg-[#16233f] dark:bg-[#0a0f1d] text-white">
                        <th className="sticky left-0 z-10 w-24 border-r border-[#273454] bg-[#16233f] dark:bg-[#0a0f1d] px-3 py-3 font-bold uppercase tracking-wider text-[#f0c24b]">
                          Jam Ke-
                        </th>
                        {matrixClasses.length === 0 ? (
                          <th className="px-4 py-3 font-semibold text-white/80">
                            Slot Jadwal Hari {selectedDayMatrix} (Belum Ada Kelas Terdaftar — Klik + Isi JP untuk Membuat)
                          </th>
                        ) : (
                          matrixClasses.map((col) => (
                            <th
                              key={col.kelas}
                              className="min-w-[200px] border-r border-[#273454] px-3 py-3 font-bold bg-[#16233f] dark:bg-[#0a0f1d]"
                            >
                              <div className="text-white tracking-wide">{col.kelas}</div>
                              <div className="text-[10px] font-semibold mt-0.5 text-white/70">
                                Wilayah {col.gender}
                              </div>
                            </th>
                          ))
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e8edf5] dark:divide-[#24314f]">
                      {Array.from({ length: dayMaxJp }, (_, idx) => idx + 1).map((jp) => (
                        <tr key={jp} className="align-top hover:bg-[#f4f6f9]/60 dark:hover:bg-[#1b2540]/60">
                          <td className="sticky left-0 z-10 border-r border-[#dde3ec] dark:border-[#273454] bg-[#f4f6f9] dark:bg-[#0e1424] px-3 py-3 font-mono-num font-bold text-[#152033] dark:text-[#ecf1fa] whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-white dark:bg-[#151d33] text-[#152033] dark:text-[#ecf1fa] border border-[#dde3ec] dark:border-[#273454]">
                              <Clock className="h-3.5 w-3.5 text-[#243b73] dark:text-[#9bb4f5]" />
                              JP {jp}
                            </div>
                          </td>

                          {matrixClasses.length === 0 ? (
                            <td className="px-4 py-2.5">
                              <button
                                type="button"
                                onClick={() => handleQuickFillSlot(selectedDayMatrix, jp)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-3 py-2 text-xs font-semibold text-slate-600 hover:border-teal-600 hover:bg-teal-50/40 hover:text-teal-800"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Isi Jadwal {selectedDayMatrix} JP {jp}
                              </button>
                            </td>
                          ) : (
                            matrixClasses.map((col) => {
                              const matched = daySchedules.filter(
                                (s) =>
                                  s.kelas.toUpperCase() === col.kelas.toUpperCase() &&
                                  parseJamRange(s.jamKe, dayMaxJp).includes(jp),
                              );

                              if (matched.length === 0) {
                                return (
                                  <td
                                    key={col.kelas}
                                    className="border-r border-slate-200 p-2 align-middle"
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleQuickFillSlot(selectedDayMatrix, jp, col.kelas, col.gender)
                                      }
                                      className="flex w-full items-center justify-center gap-1 rounded-xl border border-dashed border-slate-200 px-2 py-2.5 text-[11px] font-medium text-slate-400 hover:border-teal-500 hover:bg-teal-50/50 hover:text-teal-700 transition-colors"
                                    >
                                      <Plus className="h-3 w-3" />
                                      Isi JP {jp}
                                    </button>
                                  </td>
                                );
                              }

                              return (
                                <td key={col.kelas} className="border-r border-slate-200 p-2 space-y-1.5">
                                  {matched.map((item) => {
                                    const sTheme = getVibrantSubjectTheme(item.mapel);
                                    return (
                                      <div
                                        key={item.id}
                                        className={`rounded-xl border-2 p-2.5 space-y-1.5 shadow-2xs transition ${
                                          item.isPerubahan
                                            ? 'border-amber-400 bg-amber-50/90'
                                            : `${sTheme.border} ${sTheme.bg}`
                                        }`}
                                      >
                                        <div className="flex items-start justify-between gap-1.5">
                                          <span className={`font-extrabold ${sTheme.text} leading-tight`}>
                                            {item.mapel}
                                          </span>
                                          <span className={`font-mono-num text-[10px] font-extrabold px-1.5 py-0.5 rounded-md shrink-0 ${sTheme.badge}`}>
                                            JP {item.jamKe}
                                          </span>
                                        </div>
                                        <div className="text-[11px] text-slate-800 font-bold truncate bg-white/75 px-2 py-0.5 rounded-md border border-black/5">
                                          {item.guru}
                                        </div>
                                        <div className={`text-[10px] font-semibold ${sTheme.sub}`}>
                                          {item.kelas} · Wilayah {item.gender}
                                        </div>
                                        {item.isPerubahan && (
                                          <div className="text-[10px] font-bold text-amber-800">
                                            Perubahan{item.catatanPerubahan ? `: ${item.catatanPerubahan}` : ''}
                                          </div>
                                        )}
                                        <div className="flex items-center justify-end gap-1 pt-1 border-t border-black/5">
                                          <button
                                            type="button"
                                            onClick={() => handleStartEdit(item)}
                                            className="inline-flex items-center gap-1 rounded-md bg-white/80 px-2 py-0.5 text-[10px] font-bold text-teal-800 hover:bg-white shadow-2xs"
                                          >
                                            <Edit3 className="h-3 w-3" />
                                            Ubah / Tukar
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteSchedule(item.id)}
                                            className="rounded-md bg-white/80 p-1 text-slate-500 hover:bg-white hover:text-rose-700 shadow-2xs"
                                            title="Hapus slot"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </td>
                              );
                            })
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              /* Table View */
              <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="ledger-table w-full text-left text-xs">
                    <thead>
                      <tr>
                        <th className="px-4 py-3">Hari &amp; Jam</th>
                        <th className="px-3 py-3">Guru / Pengampu</th>
                        <th className="px-3 py-3">Kelas / Halaqah</th>
                        <th className="px-3 py-3">Mapel</th>
                        <th className="px-3 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef2f6] dark:divide-[#1f2c47]">
                      {loading ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-[#64748b] dark:text-[#98a6c4]">
                            Memuat jadwal...
                          </td>
                        </tr>
                      ) : visibleSchedules.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-12 text-center text-[#64748b] dark:text-[#98a6c4]">
                            Belum ada jadwal pembelajaran untuk filter wilayah ini.
                          </td>
                        </tr>
                      ) : (
                        visibleSchedules.map((item) => {
                          const sTheme = getVibrantSubjectTheme(item.mapel);
                          const dTheme = DAY_PILL_THEMES[item.hari.toUpperCase()] || DAY_PILL_THEMES.SENIN;
                          return (
                            <tr key={item.id} className="hover:bg-[#f8fafc] dark:hover:bg-[#19233d]/55 transition-colors">
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${dTheme.badge}`}>
                                  {item.hari}
                                </span>
                                <div className="font-mono-num text-[11px] font-semibold text-[#4a5a75] dark:text-[#c7d3ea] mt-1">
                                  JP {item.jamKe}
                                </div>
                              </td>
                              <td className="px-3 py-3 font-semibold text-[#16233f] dark:text-[#e8edf6]">{item.guru}</td>
                              <td className="px-3 py-3">
                                <div className="font-semibold text-[#16233f] dark:text-[#e8edf6]">{item.kelas}</div>
                                <div className="text-[11px] text-[#64748b] dark:text-[#98a6c4]">
                                  Wilayah {item.gender} · {item.kategori || 'Akademik'}
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                <span className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-xs font-semibold ${sTheme.bg} ${sTheme.border} ${sTheme.text}`}>
                                  {item.mapel}
                                </span>
                              </td>
                              <td className="px-3 py-3">
                                {item.isPerubahan ? (
                                  <div className="text-[#b45309] dark:text-[#fcd34d] font-semibold">
                                    Perubahan
                                    {item.catatanPerubahan && (
                                      <div className="text-[11px] font-normal text-[#64748b] dark:text-[#98a6c4]">{item.catatanPerubahan}</div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="inline-flex items-center rounded-md bg-[#f2fbf7] dark:bg-[#10291e] px-2 py-0.5 text-[11px] font-semibold text-[#176944] dark:text-[#6ee7b7] border border-[#bde5d3] dark:border-[#215940]">
                                    Jadwal Aktif
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(item)}
                                  title="Ubah jadwal"
                                  className="mr-1 rounded-md p-1.5 text-[#64748b] dark:text-[#98a6c4] hover:bg-[#eef2fa] dark:hover:bg-[#1d2b4d] hover:text-[#243b73] dark:hover:text-[#9bb4f5] transition-colors cursor-pointer"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSchedule(item.id)}
                                  title="Hapus jadwal"
                                  className="rounded-md p-1.5 text-[#64748b] dark:text-[#98a6c4] hover:bg-[#fef4f5] dark:hover:bg-[#2b1419] hover:text-[#b42332] dark:hover:text-[#fda4af] transition-colors cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
          </div>
        </div>
      ) : subTab === 'master' ? (
        /* TAB BARU: DAFTAR GURU & DAFTAR KELAS (LIHAT, TAMBAH, EDIT, HAPUS) */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* PANEL 1: DAFTAR GURU */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
                  <UserPlus className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Daftar Guru ({teachers.filter((t) => t.peran !== 'Admin Super').length} Guru)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Lihat, tambah guru baru, edit nama/wilayah/peran, atau hapus guru dari sistem.
                  </p>
                </div>
              </div>
              {editingMasterGuruId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMasterGuruId(null);
                    setMasterGuruNama('');
                    setMasterGuruWaliKelas('');
                  }}
                  className="text-xs font-bold text-rose-600 hover:underline"
                >
                  Batal Edit Guru
                </button>
              )}
            </div>

            {/* Form Tambah / Edit Guru */}
            <form onSubmit={handleSaveMasterGuru} className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3.5 space-y-3">
              <div className="text-xs font-bold text-indigo-950">
                {editingMasterGuruId ? 'Edit Data Guru Terpilih' : '+ Tambah Guru Baru'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nama Lengkap Guru &amp; Gelar *
                  </label>
                  <input
                    type="text"
                    required
                    value={masterGuruNama}
                    onChange={(e) => setMasterGuruNama(e.target.value)}
                    placeholder="Contoh: UST. AHMAD FAUZI, S.PD."
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Peran Utama</label>
                  <select
                    value={masterGuruPeran}
                    onChange={(e) =>
                      setMasterGuruPeran(
                        e.target.value as 'Guru' | 'Pengampu Al-Quran' | 'Wali Kelas' | 'Musyrif',
                      )
                    }
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="Guru">Guru Akademik</option>
                    <option value="Pengampu Al-Quran">Guru Al-Qur&apos;an</option>
                    <option value="Wali Kelas">Wali Kelas</option>
                    <option value="Musyrif">Wali Asrama (Musyrif)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Wilayah</label>
                  <select
                    value={masterGuruGender}
                    onChange={(e) => setMasterGuruGender(e.target.value as Gender | 'Semua')}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="Putra">Putra</option>
                    <option value="Putri">Putri</option>
                    <option value="Semua">Semua Wilayah</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Kelas Wali (Opsional, pisahkan koma jika lebih dari 1)
                  </label>
                  <input
                    type="text"
                    value={masterGuruWaliKelas}
                    onChange={(e) => setMasterGuruWaliKelas(e.target.value)}
                    placeholder="Contoh: 10 ABU BAKAR AS-SHIDDIQ"
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingMasterGuru}
                className={`w-full rounded-lg py-2 text-xs font-bold text-white transition ${
                  editingMasterGuruId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {savingMasterGuru
                  ? 'Menyimpan...'
                  : editingMasterGuruId
                  ? 'Simpan Perubahan Data Guru'
                  : 'Tambahkan ke Daftar Guru'}
              </button>
            </form>

            {/* Search & Tabel Daftar Guru */}
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={masterSearchGuru}
                onChange={(e) => setMasterSearchGuru(e.target.value)}
                placeholder="Cari nama guru, peran, atau wilayah..."
                className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-xs focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div className="max-h-[460px] overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-900 text-white">
                  <tr>
                    <th className="px-3 py-2.5 font-bold">Nama Guru</th>
                    <th className="px-3 py-2.5 font-bold">Peran &amp; Wilayah</th>
                    <th className="px-3 py-2.5 font-bold text-center">Jadwal</th>
                    <th className="px-3 py-2.5 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teachers
                    .filter((t) => t.peran !== 'Admin Super')
                    .filter((t) => {
                      const q = masterSearchGuru.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        t.nama.toLowerCase().includes(q) ||
                        t.peran.toLowerCase().includes(q) ||
                        t.genderScope.toLowerCase().includes(q) ||
                        (t.waliKelasOf || '').toLowerCase().includes(q)
                      );
                    })
                    .map((t) => {
                      const slotCount = schedules.filter(
                        (s) => s.guru.trim().toUpperCase() === t.nama.trim().toUpperCase(),
                      ).length;
                      return (
                        <tr
                          key={t.id}
                          className={`hover:bg-slate-50 ${
                            editingMasterGuruId === t.id ? 'bg-amber-50/70' : ''
                          }`}
                        >
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-slate-900">{t.nama}</div>
                            {t.waliKelasOf && (
                              <div className="text-[10px] font-semibold text-teal-700">
                                Wali Kelas: {t.waliKelasOf}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="inline-block rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 border border-indigo-200">
                              {t.peran}
                            </span>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              Wilayah {t.genderScope}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono-num text-[11px] font-bold text-slate-700">
                              {slotCount} Slot
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleEditMasterGuru(t)}
                              className="mr-1 rounded p-1.5 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                              title="Edit guru"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteMasterGuru(t)}
                              className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                              title="Hapus guru"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>

          {/* PANEL 2: DAFTAR KELAS */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white">
                  <BookOpen className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Daftar Kelas &amp; Kelompok ({allMasterClasses.length} Kelas)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Lihat, tambah kelas baru, ganti nama kelas, atau hapus kelas dari sistem.
                  </p>
                </div>
              </div>
              {editingMasterKelasOldName && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMasterKelasOldName(null);
                    setMasterKelasNama('');
                  }}
                  className="text-xs font-bold text-rose-600 hover:underline"
                >
                  Batal Edit Kelas
                </button>
              )}
            </div>

            {/* Form Tambah / Edit Kelas */}
            <form onSubmit={handleSaveMasterKelas} className="rounded-xl border border-teal-100 bg-teal-50/40 p-3.5 space-y-3">
              <div className="text-xs font-bold text-teal-950">
                {editingMasterKelasOldName
                  ? `Edit / Ganti Nama Kelas: ${editingMasterKelasOldName}`
                  : '+ Tambah Kelas / Kelompok Baru'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nama Kelas Akademik / Kelompok Al-Qur&apos;an *
                  </label>
                  <input
                    type="text"
                    required
                    value={masterKelasNama}
                    onChange={(e) => setMasterKelasNama(e.target.value)}
                    placeholder="Contoh: 10 ABU BAKAR AS-SHIDDIQ"
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Kategori Kelas</label>
                  <select
                    value={masterKelasKategori}
                    onChange={(e) => setMasterKelasKategori(e.target.value as 'Akademik' | 'Al-Quran')}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="Akademik">Kelas Akademik (Rombel)</option>
                    <option value="Al-Quran">Kelompok Al-Qur&apos;an (Halaqah)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Wilayah</label>
                  <select
                    value={masterKelasGender}
                    onChange={(e) => setMasterKelasGender(e.target.value as Gender)}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="Putra">Wilayah Putra</option>
                    <option value="Putri">Wilayah Putri</option>
                  </select>
                </div>
              </div>
              <button
                type="submit"
                disabled={savingMasterKelas}
                className={`w-full rounded-lg py-2 text-xs font-bold text-white transition ${
                  editingMasterKelasOldName ? 'bg-amber-600 hover:bg-amber-700' : 'bg-teal-600 hover:bg-teal-700'
                }`}
              >
                {savingMasterKelas
                  ? 'Menyimpan...'
                  : editingMasterKelasOldName
                  ? 'Simpan Perubahan Nama Kelas'
                  : 'Tambahkan ke Daftar Kelas'}
              </button>
            </form>

            {/* Search & Tabel Daftar Kelas */}
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={masterSearchKelas}
                onChange={(e) => setMasterSearchKelas(e.target.value)}
                placeholder="Cari nama kelas, kategori, atau wali kelas..."
                className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-xs focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div className="max-h-[460px] overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-900 text-white">
                  <tr>
                    <th className="px-3 py-2.5 font-bold">Nama Kelas</th>
                    <th className="px-3 py-2.5 font-bold">Kategori &amp; Wilayah</th>
                    <th className="px-3 py-2.5 font-bold text-center">Jadwal</th>
                    <th className="px-3 py-2.5 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allMasterClasses
                    .filter((c) => {
                      const q = masterSearchKelas.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        c.nama.toLowerCase().includes(q) ||
                        c.kategori.toLowerCase().includes(q) ||
                        c.gender.toLowerCase().includes(q) ||
                        c.wali.toLowerCase().includes(q)
                      );
                    })
                    .map((c) => (
                      <tr
                        key={c.nama}
                        className={`hover:bg-slate-50 ${
                          editingMasterKelasOldName === c.nama ? 'bg-amber-50/70' : ''
                        }`}
                      >
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-slate-900">{c.nama}</div>
                          {c.wali && (
                            <div className="text-[10px] font-semibold text-indigo-700">
                              Wali: {c.wali}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold border ${
                              c.kategori === 'Al-Quran'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-sky-50 text-sky-700 border-sky-200'
                            }`}
                          >
                            {c.kategori === 'Al-Quran' ? "Kelompok Al-Qur'an" : 'Kelas Akademik'}
                          </span>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            Wilayah {c.gender}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono-num text-[11px] font-bold text-slate-700">
                            {c.jpCount} Slot
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMasterKelasOldName(c.nama);
                              setMasterKelasNama(c.nama);
                              setMasterKelasGender(c.gender);
                              setMasterKelasKategori(c.kategori);
                            }}
                            className="mr-1 rounded p-1.5 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                            title="Edit nama kelas"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMasterKelas(c.nama)}
                            className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                            title="Hapus kelas"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : subTab === 'pindah' ? (
        /* TAB 2: PINDAH KELAS / KOREKSI DATA SISWA */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <form
            onSubmit={handleMoveStudents}
            className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                <ArrowRightLeft className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Pindahkan Siswa ke Kelas Baru</h2>
                <p className="text-[11px] text-slate-500">
                  Koreksi siswa jika salah input kelas, kamar, atau wilayah.
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
              <span className="text-slate-600">Siswa dipilih: </span>
              <span className="font-mono-num font-bold text-violet-800">{selectedStudentIds.length} santri</span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kelas Tujuan Baru
              </label>
              <input
                type="text"
                list="target-kelas-list"
                value={targetKelas}
                onChange={(e) => setTargetKelas(e.target.value)}
                placeholder="Pilih atau ketik nama kelas baru..."
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-medium focus:border-violet-600 focus:outline-none"
              />
              <datalist id="target-kelas-list">
                {kelasList.map((k) => (
                  <option key={k} value={k} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kamar Baru (Opsional)
              </label>
              <input
                type="text"
                list="target-kamar-list"
                value={targetKamar}
                onChange={(e) => setTargetKamar(e.target.value)}
                placeholder="Kosongkan jika kamar tetap"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs focus:border-violet-600 focus:outline-none"
              />
              <datalist id="target-kamar-list">
                {rooms.map((r) => (
                  <option key={r.kamar} value={r.kamar} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kelompok Al-Qur&apos;an Baru (Opsional)
              </label>
              <input
                type="text"
                list="target-kelompok-list"
                value={targetKelompok}
                onChange={(e) => setTargetKelompok(e.target.value)}
                placeholder="Kosongkan jika kelompok tetap"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs focus:border-violet-600 focus:outline-none"
              />
              <datalist id="target-kelompok-list">
                {kelompokList.map((k) => (
                  <option key={k} value={k} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Koreksi Wilayah Putra / Putri (Opsional)
              </label>
              <select
                value={targetGender}
                onChange={(e) => setTargetGender(e.target.value as '' | Gender)}
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
              >
                <option value="">-- Tetap Sesuai Data Lama --</option>
                <option value="Putra">Ubah ke Wilayah Putra</option>
                <option value="Putri">Ubah ke Wilayah Putri</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={movingStudents || selectedStudentIds.length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-800 disabled:bg-slate-300"
            >
              <ArrowRightLeft className="h-4 w-4" />
              {movingStudents ? 'Memindahkan...' : `Pindahkan ${selectedStudentIds.length} Siswa`}
            </button>
          </form>

          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-slate-600" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Daftar Siswa Terdaftar ({filteredStudents.length})
                  </h3>
                </div>
                <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-xs">
                  {(['Semua', 'Putra', 'Putri'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => {
                        setStudentWilayahFilter(w);
                        setStudentKelasFilter('SEMUA');
                      }}
                      className={`rounded px-2.5 py-1 font-semibold ${
                        studentWilayahFilter === w ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      {w === 'Semua' ? 'Semua Wilayah' : `Wilayah ${w}`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Cari nama siswa, kelas, kamar, atau NIS..."
                    className="h-9 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-xs focus:border-violet-600 focus:outline-none"
                  />
                </div>
                <select
                  value={studentKelasFilter}
                  onChange={(e) => setStudentKelasFilter(e.target.value)}
                  className="h-9 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-semibold"
                >
                  <option value="SEMUA">Semua Kelas</option>
                  {availableStudentClasses.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={toggleSelectAllFiltered}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <CheckSquare className="h-3.5 w-3.5 text-violet-700" />
                  Pilih Semua ({filteredStudents.length})
                </button>
              </div>
            </div>

            <div className="max-h-[440px] overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="w-10 px-4 py-3">
                      <span className="sr-only">Pilih</span>
                    </th>
                    <th className="px-3 py-3 font-semibold">Nama Siswa</th>
                    <th className="px-3 py-3 font-semibold">Wilayah</th>
                    <th className="px-3 py-3 font-semibold">Kelas Saat Ini</th>
                    <th className="px-3 py-3 font-semibold">Kamar</th>
                    <th className="px-4 py-3 font-semibold">Kelp. Qur&apos;an</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingStudents ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        Memuat daftar siswa...
                      </td>
                    </tr>
                  ) : filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                        Tidak ada siswa sesuai filter. Tambahkan data siswa melalui Template Excel atau Input Langsung.
                      </td>
                    </tr>
                  ) : (
                    filteredStudents.map((st) => {
                      const checked = selectedStudentIds.includes(st.id);
                      return (
                        <tr
                          key={st.id}
                          onClick={() => toggleStudentSelection(st.id)}
                          className={`cursor-pointer transition-colors ${
                            checked ? 'bg-violet-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="px-4 py-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleStudentSelection(st.id)}
                              onClick={(e) => e.stopPropagation()}
                              className="h-4 w-4 rounded border-slate-300 text-violet-700"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-slate-900">{st.nama}</div>
                            {st.nis && <div className="font-mono-num text-[11px] text-slate-500">NIS: {st.nis}</div>}
                          </td>
                          <td
                            className={`px-3 py-2.5 font-semibold ${
                              st.gender === 'Putri' ? 'text-rose-700' : 'text-sky-700'
                            }`}
                          >
                            {st.gender}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-800">{st.kelas}</td>
                          <td className="px-3 py-2.5 text-slate-600">{st.kamar}</td>
                          <td className="px-4 py-2.5 text-slate-600">{st.kelompokQuran}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* TAB 3: MUSYRIF / MUSYRIFAH ROOM ASSIGNMENT */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <form
            onSubmit={handleAssignRoom}
            className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">
              Atur Kamar Binaan Musyrif / Musyrifah
            </h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kamar *</label>
              <input
                type="text"
                list="rooms-datalist"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Contoh: 10.4 Putra"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-medium"
              />
              <datalist id="rooms-datalist">
                {rooms.map((r) => (
                  <option key={r.kamar} value={r.kamar} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Musyrif / Musyrifah *</label>
              <input
                type="text"
                list="guru-datalist-room"
                value={roomMusyrif}
                onChange={(e) => setRoomMusyrif(e.target.value)}
                placeholder="Nama Musyrif/ah"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-medium"
              />
              <datalist id="guru-datalist-room">
                {teachers.map((t) => (
                  <option key={t.id} value={t.nama} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Wilayah Asrama</label>
              <select
                value={roomGender}
                onChange={(e) => setRoomGender(e.target.value as Gender)}
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
              >
                <option value="Putra">Wilayah Putra</option>
                <option value="Putri">Wilayah Putri</option>
              </select>
            </div>
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Save className="h-4 w-4" />
              Simpan Pemetaan Kamar
            </button>
          </form>

          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Daftar Kamar Asrama &amp; Pembina ({visibleRooms.length})
              </h3>
              <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-xs">
                {(['Semua', 'Putra', 'Putri'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setFilterWilayah(w)}
                    className={`rounded px-2.5 py-1 font-semibold ${
                      filterWilayah === w ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {w === 'Semua' ? 'Semua Wilayah' : `Wilayah ${w}`}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Nama Kamar</th>
                    <th className="px-3 py-3 font-semibold">Wilayah</th>
                    <th className="px-3 py-3 font-semibold">Musyrif / Musyrifah</th>
                    <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleRooms.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                        Belum ada daftar kamar untuk wilayah ini. Upload template Excel atau tambah manual di sebelah kiri.
                      </td>
                    </tr>
                  ) : (
                    visibleRooms.map((rm) => (
                      <tr key={rm.kamar} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold text-slate-900">{rm.kamar}</td>
                        <td
                          className={`px-3 py-3 font-semibold ${
                            rm.gender === 'Putri' ? 'text-rose-700' : 'text-sky-700'
                          }`}
                        >
                          Wilayah {rm.gender}
                        </td>
                        <td className="px-3 py-3 text-slate-700">
                          {rm.musyrif || <span className="text-amber-700">Belum ditetapkan</span>}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteRoom(rm.kamar)}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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
