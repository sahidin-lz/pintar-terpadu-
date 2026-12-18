import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CloudUpload,
  Download,
  FileSpreadsheet,
  LogIn,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  auth,
  computeDeterministicSessionId,
  firebaseConfig,
  formatFirebaseAuthError,
  googleProvider,
  importLogSessionsToFirestore,
  onAuthStateChanged,
  pullSnapshotFromFirestore,
  signInWithPopup,
  type LogSessionBatchProgress,
  type LogSessionFailedItem,
  type User as FirebaseUser,
} from '../firebase';
import type {
  AttendanceStatus,
  Gender,
  PresensiSesiDoc,
  PresensiSesiKomponen,
  PresensiSesiRingkasan,
  PresensiSesiSiswaItem,
  Student,
  TeacherPublic,
} from '../types';
import { downloadCsv, downloadExcelSheets } from '../utils/exportHelpers';

interface ImportDataLogModuleProps {
  currentUser: TeacherPublic | null;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type ColumnKey =
  | 'timestamp'
  | 'tanggal'
  | 'petugas'
  | 'mapel'
  | 'kelompok'
  | 'siswa'
  | 'status'
  | 'keterangan';

type ColumnMapping = Record<ColumnKey, number>;

interface ParsedWorkbookData {
  fileName: string;
  sheets: Array<{ name: string; matrix: string[][] }>;
}

interface UnmatchedStudentSummary {
  normalizedName: string;
  rawSamples: string[];
  rowIndices: number[];
  suggestions: Student[];
}

interface AnalyzedRow {
  rowNumber: number; // 1-indexed spreadsheet row
  timestamp: string;
  tanggal: string;
  petugas: string;
  mapel: string;
  kelompokFile: string;
  rawSiswa: string;
  normalizedSiswa: string;
  matchedStudent: Student | null;
  rawStatus: string;
  normalizedStatus: AttendanceStatus | null;
  keterangan: string;
  unitResolved: string;
  genderResolved: Gender;
  blockReason: 'unmatched_student' | 'invalid_status' | 'invalid_date' | 'empty_student' | null;
}

interface ImportFinalReport {
  totalSessionsAttempted: number;
  succeededCount: number;
  failedCount: number;
  skippedRowCount: number;
  totalBatches: number;
  totalStudentsWritten: number;
  succeededIds: string[];
  failedSessions: LogSessionFailedItem[];
  finishedAt: string;
}

const LOG_TYPES: Array<{ id: PresensiSesiKomponen; label: string; hint: string }> = [
  { id: 'Belajar', label: 'Belajar', hint: 'KBM kelas & mata pelajaran' },
  { id: 'Asrama', label: 'Asrama', hint: 'Kamar, ibadah, dan pembinaan' },
  { id: 'Al-Quran', label: 'Al-Quran', hint: 'Halaqah & setoran tahfidz' },
  { id: 'Ujian', label: 'Ujian', hint: 'Ujian & pengawasan ruang' },
];

const COLUMN_DEFS: Array<{ key: ColumnKey; label: string; required?: boolean }> = [
  { key: 'timestamp', label: 'Timestamp' },
  { key: 'tanggal', label: 'Tanggal', required: true },
  { key: 'petugas', label: 'Guru / Musyrif / Pengampu', required: true },
  { key: 'mapel', label: 'Mapel / Keperluan / Kelompok', required: true },
  { key: 'kelompok', label: 'Kelas / Kelompok (Opsional)' },
  { key: 'siswa', label: 'Siswa', required: true },
  { key: 'status', label: 'Status (H/S/I/A/T)', required: true },
  { key: 'keterangan', label: 'Keterangan' },
];

/**
 * Strict student name normalization:
 * TRIM, UPPERCASE, and collapse double/multiple whitespace into a single space.
 */
export function normalizeStudentName(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function normalizeHeaderText(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function detectTextDelimiter(text: string): string {
  const firstLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8);
  const count = (delim: string) => {
    let total = 0;
    for (const line of firstLines) {
      let inQ = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') inQ = !inQ;
        else if (!inQ && ch === delim) total += 1;
      }
    }
    return total;
  };
  const best = [
    { d: ';', n: count(';') },
    { d: ',', n: count(',') },
    { d: '\t', n: count('\t') },
  ].sort((a, b) => b.n - a.n);
  return best[0].n > 0 ? best[0].d : ',';
}

function parseDelimitedTextToMatrix(rawText: string): string[][] {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  const delim = detectTextDelimiter(cleaned);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function detectHeaderRowIndex(matrix: string[][]): number {
  const limit = Math.min(matrix.length, 10);
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < limit; i += 1) {
    const cells = matrix[i].map(normalizeHeaderText);
    let score = 0;
    for (const c of cells) {
      if (!c) continue;
      if (c.includes('siswa') || c.includes('santri') || c === 'nama') score += 3;
      if (c.includes('status') || c.includes('kehadiran')) score += 3;
      if (c.includes('tanggal') || c === 'tgl' || c === 'date') score += 2;
      if (c.includes('guru') || c.includes('musyrif') || c.includes('pengampu') || c.includes('pengawas') || c.includes('petugas')) score += 2;
      if (c.includes('mapel') || c.includes('keperluan') || c.includes('kelompok') || c.includes('aktivitas')) score += 2;
      if (c.includes('timestamp') || c.includes('waktu')) score += 1;
      if (c.includes('keterangan') || c.includes('catatan')) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function autoMapColumns(headers: string[]): ColumnMapping {
  const normHeaders = headers.map(normalizeHeaderText);
  const used = new Set<number>();

  const findMatch = (matchers: Array<(h: string) => boolean>): number => {
    for (const fn of matchers) {
      const idx = normHeaders.findIndex((h, i) => !used.has(i) && h.length > 0 && fn(h));
      if (idx >= 0) {
        used.add(idx);
        return idx;
      }
    }
    return -1;
  };

  const timestamp = findMatch([
    (h) => h.includes('timestamp') || h.includes('time stamp'),
    (h) => h === 'waktu' || h.includes('waktu input'),
  ]);
  const tanggal = findMatch([
    (h) => h === 'tanggal' || h === 'tgl' || h === 'date',
    (h) => h.includes('tanggal') || h.includes('date'),
  ]);
  const petugas = findMatch([
    (h) => h.includes('guru') && (h.includes('musyrif') || h.includes('pengampu')),
    (h) => h.includes('guru') || h.includes('musyrif') || h.includes('pengampu') || h.includes('pengawas') || h.includes('petugas'),
  ]);
  const mapel = findMatch([
    (h) => h.includes('mapel') && (h.includes('keperluan') || h.includes('kelompok')),
    (h) => h.includes('mapel') || h.includes('mata pelajaran') || h.includes('keperluan') || h.includes('aktivitas') || h.includes('kegiatan') || h.includes('materi'),
  ]);
  const kelompok = findMatch([
    (h) => h === 'kelas' || h === 'rombel' || h === 'kamar' || h === 'ruangan' || h === 'unit' || h === 'halaqah',
    (h) => h.includes('kelas') || h.includes('kamar') || h.includes('ruang') || h.includes('kelompok') || h.includes('halaqah'),
  ]);
  const siswa = findMatch([
    (h) => h === 'siswa' || h === 'nama siswa' || h === 'nama santri' || h === 'santri',
    (h) => h.includes('siswa') || h.includes('santri') || h === 'nama',
  ]);
  const status = findMatch([
    (h) => h === 'status' || h.startsWith('status '),
    (h) => h.includes('status') || h.includes('kehadiran') || h.includes('absensi'),
  ]);
  const keterangan = findMatch([
    (h) => h === 'keterangan' || h === 'ket' || h === 'catatan',
    (h) => h.includes('keterangan') || h.includes('catatan') || h.includes('alasan'),
  ]);

  return { timestamp, tanggal, petugas, mapel, kelompok, siswa, status, keterangan };
}

function parseDateValue(rawDate: string, rawTimestamp?: string): string {
  const tryParse = (input: string): string => {
    const s = String(input ?? '').trim();
    if (!s) return '';

    // YYYY-MM-DD or YYYY/MM/DD
    const isoMatch = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
      const [, y, m, d] = isoMatch;
      const mm = Number(m);
      const dd = Number(d);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
    }

    // DD/MM/YYYY or DD-MM-YYYY (or MM/DD/YYYY if second part > 12)
    const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
    if (dmyMatch) {
      let a = Number(dmyMatch[1]);
      let b = Number(dmyMatch[2]);
      let y = Number(dmyMatch[3]);
      if (y < 100) y += 2000;
      if (b > 12 && a <= 12) {
        // US MM/DD/YYYY from Excel text export
        const tmp = a;
        a = b;
        b = tmp;
      }
      if (b >= 1 && b <= 12 && a >= 1 && a <= 31) {
        return `${y}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`;
      }
    }

    // Excel serial number (e.g. 46218)
    if (/^\d{5}(\.\d+)?$/.test(s)) {
      const serial = Number(s);
      if (serial > 30000 && serial < 70000) {
        const utcDays = Math.floor(serial - 25569);
        const dt = new Date(utcDays * 86400 * 1000);
        if (!Number.isNaN(dt.getTime())) {
          return dt.toISOString().slice(0, 10);
        }
      }
    }

    return '';
  };

  return tryParse(rawDate) || (rawTimestamp ? tryParse(rawTimestamp) : '');
}

function normalizeStatusCode(raw: string): AttendanceStatus | null {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (!s) return null;
  if (s === 'H' || s === 'HADIR' || s === 'PRESENT' || s === 'MASUK') return 'H';
  if (s === 'T' || s === 'TERLAMBAT' || s === 'TELAT' || s === 'LATE') return 'T';
  if (s === 'S' || s === 'SAKIT' || s === 'SICK') return 'S';
  if (s === 'I' || s === 'IZIN' || s === 'IJIN' || s === 'PERMIT') return 'I';
  if (s === 'A' || s === 'ALFA' || s === 'ALPA' || s === 'ALPHA' || s === 'ABSEN' || s === 'TANPA KETERANGAN') {
    return 'A';
  }
  return null;
}

function inferGenderFromText(text: string): Gender | null {
  const low = String(text || '').toLowerCase();
  if (low.includes('putri') || low.includes('akhwat') || low.includes('asiah') || low.includes('maryam') || low.includes('khadijah')) {
    return 'Putri';
  }
  if (low.includes('putra') || low.includes('ikhwan') || low.includes('abu bakar') || low.includes('umar') || low.includes('utsman') || low.includes('ali bin')) {
    return 'Putra';
  }
  return null;
}

interface IndexedStudent {
  student: Student;
  normName: string;
  tokens: string[];
  searchHay: string;
}

function computeSuggestions(targetNorm: string, indexedStudents: IndexedStudent[]): Student[] {
  if (!targetNorm || indexedStudents.length === 0) return [];
  const targetTokens = targetNorm.split(' ').filter((t) => t.length >= 2);
  const scored: Array<{ student: Student; score: number }> = [];

  for (const entry of indexedStudents) {
    const { student: st, normName: cand, tokens: candTokens } = entry;
    if (!cand) continue;
    let score = 0;
    if (cand.includes(targetNorm) || targetNorm.includes(cand)) {
      score += 50;
    }
    for (const tk of targetTokens) {
      if (candTokens.includes(tk)) score += 15;
      else if (cand.includes(tk)) score += 7;
    }
    if (cand.slice(0, 4) === targetNorm.slice(0, 4)) score += 8;
    if (score >= 12) {
      scored.push({ student: st, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.student.nama.localeCompare(b.student.nama, 'id'))
    .slice(0, 5)
    .map((x) => x.student);
}

export const ImportDataLogModule: React.FC<ImportDataLogModuleProps> = ({ currentUser, notify }) => {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(auth.currentUser);
  const [students, setStudents] = useState<Student[]>([]);
  const [loadingStudents, setLoadingStudents] = useState<boolean>(true);
  const [studentLoadError, setStudentLoadError] = useState<string | null>(null);

  // Import configuration
  const [logType, setLogType] = useState<PresensiSesiKomponen>('Belajar');
  const [genderOverride, setGenderOverride] = useState<'auto' | Gender>('auto');
  const [fallbackUnitFromStudent, setFallbackUnitFromStudent] = useState<boolean>(true);

  // File & sheet parsing state
  const [workbook, setWorkbook] = useState<ParsedWorkbookData | null>(null);
  const [selectedSheetIdx, setSelectedSheetIdx] = useState<number>(0);
  const [mapping, setMapping] = useState<ColumnMapping>({
    timestamp: -1,
    tanggal: -1,
    petugas: -1,
    mapel: -1,
    kelompok: -1,
    siswa: -1,
    status: -1,
    keterangan: -1,
  });

  // Inline manual corrections for unmatched student names: normalizedName -> canonical Student
  const [manualCorrections, setManualCorrections] = useState<Record<string, Student>>({});
  const [unmatchedSearch, setUnmatchedSearch] = useState<string>('');
  const [previewTab, setPreviewTab] = useState<'rows' | 'sessions'>('rows');

  // Searchable student matcher modal state
  const [matcherTargetName, setMatcherTargetName] = useState<string | null>(null);
  const [matcherQuery, setMatcherQuery] = useState<string>('');
  const [matcherWilayah, setMatcherWilayah] = useState<'Semua' | Gender>('Semua');
  const matcherInputRef = useRef<HTMLInputElement | null>(null);

  // Batch upload progress & result state
  const [importing, setImporting] = useState<boolean>(false);
  const [progress, setProgress] = useState<LogSessionBatchProgress | null>(null);
  const [finalReport, setFinalReport] = useState<ImportFinalReport | null>(null);
  const [dragActive, setDragActive] = useState<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
    });
    return () => unsub();
  }, []);

  const loadMasterStudents = useCallback(async () => {
    setLoadingStudents(true);
    setStudentLoadError(null);
    try {
      const res = await fetch('/api/pembinaan/students');
      let merged: Student[] = [];
      if (res.ok) {
        const json = (await res.json()) as { students?: Student[] };
        if (Array.isArray(json.students)) {
          merged = json.students;
        }
      }

      if (merged.length === 0 && auth.currentUser) {
        try {
          const cloudSnapshot = await pullSnapshotFromFirestore();
          if (cloudSnapshot.students.length > 0) {
            merged = cloudSnapshot.students;
          }
        } catch {
          // Non-fatal fallback to local runtime DB
        }
      }

      merged.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
      setStudents(merged);
    } catch (err) {
      setStudentLoadError(err instanceof Error ? err.message : 'Gagal memuat database santri.');
    } finally {
      setLoadingStudents(false);
    }
  }, []);

  useEffect(() => {
    loadMasterStudents();
  }, [loadMasterStudents, fbUser]);

  // Lookup map using strict TRIM + UPPERCASE + collapse double spaces
  const studentLookupMap = useMemo(() => {
    const map = new Map<string, Student>();
    for (const st of students) {
      const key = normalizeStudentName(st.nama);
      if (key && !map.has(key)) {
        map.set(key, st);
      }
    }
    return map;
  }, [students]);

  const studentByIdMap = useMemo(() => {
    const map = new Map<string, Student>();
    for (const st of students) {
      map.set(st.id, st);
    }
    return map;
  }, [students]);

  const normalizedStudentIndex = useMemo<IndexedStudent[]>(() => {
    return students.map((st) => {
      const normName = normalizeStudentName(st.nama);
      return {
        student: st,
        normName,
        tokens: normName ? normName.split(' ') : [],
        searchHay: `${normName} ${st.nis || ''} ${st.kelas || ''} ${st.kamar || ''} ${st.kelompokQuran || ''} ${st.gender}`.toLowerCase(),
      };
    });
  }, [students]);

  const activeSheet = workbook?.sheets[selectedSheetIdx] ?? null;

  const { headers, headerRowIndex, dataRows } = useMemo(() => {
    if (!activeSheet || activeSheet.matrix.length === 0) {
      return { headers: [] as string[], headerRowIndex: 0, dataRows: [] as string[][] };
    }
    const hIdx = detectHeaderRowIndex(activeSheet.matrix);
    const hdr = activeSheet.matrix[hIdx] || [];
    const rows = activeSheet.matrix.slice(hIdx + 1).filter((r) => r.some((c) => c.trim().length > 0));
    return { headers: hdr, headerRowIndex: hIdx, dataRows: rows };
  }, [activeSheet]);

  const applySheetAutoMapping = useCallback((sheetMatrix: string[][]) => {
    if (sheetMatrix.length === 0) return;
    const hIdx = detectHeaderRowIndex(sheetMatrix);
    const hdr = sheetMatrix[hIdx] || [];
    setMapping(autoMapColumns(hdr));
  }, []);

  const handleFileBuffer = useCallback(
    async (file: File) => {
      try {
        const buffer = await file.arrayBuffer();
        const lower = file.name.toLowerCase();
        const sheets: Array<{ name: string; matrix: string[][] }> = [];

        if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
          const text = new TextDecoder('utf-8').decode(new Uint8Array(buffer));
          const matrix = parseDelimitedTextToMatrix(text);
          if (matrix.length > 0) {
            sheets.push({ name: file.name.replace(/\.(csv|tsv|txt)$/i, '') || 'CSV', matrix });
          }
        } else {
          const wb = XLSX.read(buffer, { type: 'array' });
          for (const sheetName of wb.SheetNames) {
            const ws = wb.Sheets[sheetName];
            if (!ws) continue;
            const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
              header: 1,
              defval: '',
              raw: false,
            });
            const matrix = aoa
              .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
              .filter((r) => r.some((c) => c.length > 0));
            if (matrix.length > 0) {
              sheets.push({ name: sheetName, matrix });
            }
          }
        }

        if (sheets.length === 0) {
          notify('File kosong atau tidak memiliki baris data yang terbaca.', 'error');
          return;
        }

        setWorkbook({ fileName: file.name, sheets });
        setSelectedSheetIdx(0);
        setManualCorrections({});
        setMatcherTargetName(null);
        setFinalReport(null);
        setProgress(null);
        applySheetAutoMapping(sheets[0].matrix);
        notify(`Berhasil membaca "${file.name}" (${sheets.length} sheet).`, 'success');
      } catch (err) {
        notify(
          err instanceof Error ? `Gagal membaca file: ${err.message}` : 'Gagal memproses file CSV/XLSX.',
          'error'
        );
      }
    },
    [applySheetAutoMapping, notify]
  );

  const handleSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFileBuffer(file);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleFileBuffer(file);
    }
  };

  const handleChangeSheet = (idx: number) => {
    setSelectedSheetIdx(idx);
    const sheet = workbook?.sheets[idx];
    if (sheet) {
      applySheetAutoMapping(sheet.matrix);
      setManualCorrections({});
      setMatcherTargetName(null);
      setFinalReport(null);
    }
  };

  const handleClearFile = () => {
    setWorkbook(null);
    setSelectedSheetIdx(0);
    setManualCorrections({});
    setMatcherTargetName(null);
    setProgress(null);
    setFinalReport(null);
  };

  const handleDownloadTemplate = (format: 'xlsx' | 'csv') => {
    const sampleUnit =
      logType === 'Asrama'
        ? '10.1 Putra'
        : logType === 'Al-Quran'
        ? '10-03 Putra'
        : logType === 'Ujian'
        ? 'RUANG 01 PUTRA'
        : '10 ABU BAKAR AS-SHIDDIQ';
    const sampleMapel =
      logType === 'Asrama'
        ? 'SHOLAT SUBUH BERJAMAAH'
        : logType === 'Al-Quran'
        ? 'HALAQAH PAGI'
        : logType === 'Ujian'
        ? 'MATEMATIKA (UTS)'
        : 'FIQIH IBADAH';
    const samplePetugas =
      logType === 'Asrama' ? 'UST. FATIH' : logType === 'Al-Quran' ? 'UST. DAFFA M Z' : 'UST. NUR FAIZIN';
    const today = new Date().toISOString().slice(0, 10);
    const firstStudent = students[0]?.nama || 'ABDUL GHOFAR RAHMAN';
    const secondStudent = students[1]?.nama || 'ACHMAD RASYA FARID';

    const table = [
      [
        'Timestamp',
        'Tanggal',
        'Guru/Musyrif/Pengampu',
        'Mapel/Keperluan/Kelompok',
        'Kelas/Kelompok',
        'Siswa',
        'Status',
        'Keterangan',
      ],
      [`${today} 07:30:00`, today, samplePetugas, sampleMapel, sampleUnit, firstStudent, 'H', ''],
      [`${today} 07:31:00`, today, samplePetugas, sampleMapel, sampleUnit, secondStudent, 'T', 'Terlambat 5 menit'],
    ];

    if (format === 'csv') {
      downloadCsv(`Template_Import_Log_${logType}.csv`, table);
    } else {
      downloadExcelSheets(`Template_Import_Log_${logType}.xlsx`, [
        { name: `Log_${logType.replace(/[^A-Za-z0-9]/g, '_')}`, rows: table },
      ]);
    }
    notify(`Template ${format.toUpperCase()} untuk log ${logType} berhasil diunduh.`, 'info');
  };

  // Precompute fuzzy suggestions ONCE per uploaded file / siswa column mapping & student DB
  // Decoupled from manualCorrections so fixing 1 student never recomputes suggestions for all others.
  const baseSuggestionsByUnmatchedName = useMemo(() => {
    const map = new Map<string, Student[]>();
    if (mapping.siswa < 0 || normalizedStudentIndex.length === 0) return map;
    const seenUnmatched = new Set<string>();
    for (const rawRow of dataRows) {
      const rawSiswa = mapping.siswa < rawRow.length ? String(rawRow[mapping.siswa] ?? '').trim() : '';
      const norm = normalizeStudentName(rawSiswa);
      if (!norm || studentLookupMap.has(norm) || seenUnmatched.has(norm)) continue;
      seenUnmatched.add(norm);
      map.set(norm, computeSuggestions(norm, normalizedStudentIndex));
    }
    return map;
  }, [dataRows, mapping.siswa, normalizedStudentIndex, studentLookupMap]);

  // Analyze every row with strict student name normalization + status check
  const analyzed = useMemo(() => {
    const rows: AnalyzedRow[] = [];
    const unmatchedMap = new Map<string, { rawSet: Set<string>; rowIndices: number[] }>();
    let validCount = 0;
    let unmatchedRowCount = 0;
    let invalidStatusCount = 0;
    let invalidDateCount = 0;

    const getCell = (r: string[], colIdx: number) => (colIdx >= 0 && colIdx < r.length ? String(r[colIdx] ?? '').trim() : '');

    dataRows.forEach((rawRow, idx) => {
      const rowNumber = headerRowIndex + idx + 2;
      const timestamp = getCell(rawRow, mapping.timestamp);
      const rawTanggal = getCell(rawRow, mapping.tanggal);
      const tanggal = parseDateValue(rawTanggal, timestamp);
      const petugas = getCell(rawRow, mapping.petugas).replace(/\s+/g, ' ').trim();
      const mapel = getCell(rawRow, mapping.mapel).replace(/\s+/g, ' ').trim() || logType;
      const kelompokFile = getCell(rawRow, mapping.kelompok).replace(/\s+/g, ' ').trim();
      const rawSiswa = getCell(rawRow, mapping.siswa);
      const normalizedSiswa = normalizeStudentName(rawSiswa);
      const rawStatus = getCell(rawRow, mapping.status);
      const normalizedStatus = normalizeStatusCode(rawStatus);
      const keterangan = getCell(rawRow, mapping.keterangan).replace(/\s+/g, ' ').trim();

      const matchedStudent =
        (normalizedSiswa && (manualCorrections[normalizedSiswa] || studentLookupMap.get(normalizedSiswa))) || null;

      let blockReason: AnalyzedRow['blockReason'] = null;
      if (!normalizedSiswa) {
        blockReason = 'empty_student';
      } else if (!matchedStudent) {
        blockReason = 'unmatched_student';
        unmatchedRowCount += 1;
        let entry = unmatchedMap.get(normalizedSiswa);
        if (!entry) {
          entry = { rawSet: new Set(), rowIndices: [] };
          unmatchedMap.set(normalizedSiswa, entry);
        }
        entry.rawSet.add(rawSiswa);
        entry.rowIndices.push(rowNumber);
      } else if (!normalizedStatus) {
        blockReason = 'invalid_status';
        invalidStatusCount += 1;
      } else if (!tanggal) {
        blockReason = 'invalid_date';
        invalidDateCount += 1;
      } else {
        validCount += 1;
      }

      const studentUnit = matchedStudent
        ? logType === 'Asrama'
          ? matchedStudent.kamar
          : logType === 'Al-Quran'
          ? matchedStudent.kelompokQuran
          : matchedStudent.kelas
        : '';

      const unitResolved = kelompokFile || (fallbackUnitFromStudent ? studentUnit : '') || '';
      const inferredGender =
        genderOverride !== 'auto'
          ? genderOverride
          : matchedStudent?.gender ||
            inferGenderFromText(`${unitResolved} ${mapel} ${workbook?.fileName || ''}`) ||
            'Putra';

      rows.push({
        rowNumber,
        timestamp: timestamp || (tanggal ? `${tanggal} 00:00:00` : ''),
        tanggal,
        petugas,
        mapel,
        kelompokFile,
        rawSiswa,
        normalizedSiswa,
        matchedStudent,
        rawStatus,
        normalizedStatus,
        keterangan,
        unitResolved,
        genderResolved: inferredGender,
        blockReason,
      });
    });

    const unmatchedList: UnmatchedStudentSummary[] = Array.from(unmatchedMap.entries())
      .map(([normalizedName, info]) => ({
        normalizedName,
        rawSamples: Array.from(info.rawSet),
        rowIndices: info.rowIndices,
        suggestions: baseSuggestionsByUnmatchedName.get(normalizedName) || [],
      }))
      .sort((a, b) => b.rowIndices.length - a.rowIndices.length || a.normalizedName.localeCompare(b.normalizedName, 'id'));

    return {
      rows,
      unmatchedList,
      validCount,
      unmatchedRowCount,
      invalidStatusCount,
      invalidDateCount,
      blockedCount: rows.length - validCount,
    };
  }, [
    baseSuggestionsByUnmatchedName,
    dataRows,
    fallbackUnitFromStudent,
    genderOverride,
    headerRowIndex,
    logType,
    manualCorrections,
    mapping,
    studentLookupMap,
    workbook?.fileName,
  ]);

  // Group ONLY valid matched rows into 1 document per session (Tanggal + Guru + Mapel + Kelas/Kelompok)
  const groupedSessions = useMemo<PresensiSesiDoc[]>(() => {
    interface SessionAccumulator {
      tanggal: string;
      komponen: PresensiSesiKomponen;
      gender: Gender;
      unit: string;
      aktivitas_mapel: string;
      petugas: string;
      timestamp_terakhir: string;
      studentMap: Map<string, PresensiSesiSiswaItem>;
    }

    const sessionMap = new Map<string, SessionAccumulator>();
    const normKeyPart = (v: string) => v.trim().toUpperCase().replace(/\s+/g, ' ');

    for (const r of analyzed.rows) {
      if (r.blockReason !== null || !r.matchedStudent || !r.normalizedStatus) continue;

      const sessionKey = [
        normKeyPart(r.tanggal),
        normKeyPart(r.petugas),
        normKeyPart(r.mapel),
        normKeyPart(r.unitResolved),
      ].join('|');

      let acc = sessionMap.get(sessionKey);
      if (!acc) {
        acc = {
          tanggal: r.tanggal,
          komponen: logType,
          gender: r.genderResolved,
          unit: r.unitResolved,
          aktivitas_mapel: r.mapel,
          petugas: r.petugas,
          timestamp_terakhir: r.timestamp,
          studentMap: new Map(),
        };
        sessionMap.set(sessionKey, acc);
      }

      if (r.timestamp && (!acc.timestamp_terakhir || r.timestamp > acc.timestamp_terakhir)) {
        acc.timestamp_terakhir = r.timestamp;
      }

      const canonicalName = normalizeStudentName(r.matchedStudent.nama);
      const item: PresensiSesiSiswaItem = {
        nama: canonicalName,
        status: r.normalizedStatus,
      };
      if (r.keterangan) item.keterangan = r.keterangan.slice(0, 300);

      // Keep latest occurrence if the same student appears multiple times in the same session
      acc.studentMap.set(canonicalName, item);
    }

    const docs: PresensiSesiDoc[] = [];
    for (const acc of sessionMap.values()) {
      const siswa = Array.from(acc.studentMap.values())
        .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
        .slice(0, 500);

      const counts = { H: 0, S: 0, I: 0, A: 0, T: 0 };
      for (const st of siswa) {
        if (st.status === 'H') counts.H += 1;
        else if (st.status === 'S') counts.S += 1;
        else if (st.status === 'I') counts.I += 1;
        else if (st.status === 'A') counts.A += 1;
        else if (st.status === 'T') counts.T += 1;
      }
      const ringkasan: PresensiSesiRingkasan = {
        ...counts,
        total: siswa.length,
      };

      const id = computeDeterministicSessionId({
        tanggal: acc.tanggal,
        komponen: acc.komponen,
        gender: acc.gender,
        petugas: acc.petugas,
        aktivitas_mapel: acc.aktivitas_mapel,
        unit: acc.unit,
      });

      docs.push({
        id,
        tanggal: acc.tanggal,
        komponen: acc.komponen,
        gender: acc.gender,
        unit: acc.unit,
        aktivitas_mapel: acc.aktivitas_mapel,
        petugas: acc.petugas,
        timestamp_terakhir: acc.timestamp_terakhir,
        ringkasan,
        siswa,
      });
    }

    return docs.sort((a, b) => b.tanggal.localeCompare(a.tanggal) || a.unit.localeCompare(b.unit, 'id'));
  }, [analyzed.rows, logType]);

  const filteredUnmatched = useMemo(() => {
    const q = unmatchedSearch.trim().toLowerCase();
    if (!q) return analyzed.unmatchedList;
    return analyzed.unmatchedList.filter(
      (u) =>
        u.normalizedName.toLowerCase().includes(q) ||
        u.rawSamples.some((s) => s.toLowerCase().includes(q))
    );
  }, [analyzed.unmatchedList, unmatchedSearch]);

  const estimatedBatches = Math.max(1, Math.ceil(groupedSessions.length / 500));
  const preview20Rows = useMemo(() => analyzed.rows.slice(0, 20), [analyzed.rows]);
  const mappingReady = mapping.siswa >= 0 && mapping.status >= 0 && (mapping.tanggal >= 0 || mapping.timestamp >= 0);

  const handleApplyCorrection = (unmatchedNorm: string, studentId: string) => {
    const st = studentByIdMap.get(studentId);
    if (!st) {
      notify('Pilih nama santri dari database terlebih dahulu.', 'error');
      return;
    }
    setManualCorrections((prev) => ({
      ...prev,
      [unmatchedNorm]: st,
    }));
    if (matcherTargetName === unmatchedNorm) {
      setMatcherTargetName(null);
      setMatcherQuery('');
    }
    notify(`"${unmatchedNorm}" disamakan ke "${st.nama}" (${st.kelas}). Baris terkait kini valid.`, 'success');
  };

  const handleRemoveCorrection = (unmatchedNorm: string) => {
    setManualCorrections((prev) => {
      const next = { ...prev };
      delete next[unmatchedNorm];
      return next;
    });
  };

  const handleOpenMatcherModal = (unmatchedNorm: string) => {
    setMatcherTargetName(unmatchedNorm);
    setMatcherQuery('');
    setMatcherWilayah(genderOverride !== 'auto' ? genderOverride : 'Semua');
    setTimeout(() => {
      matcherInputRef.current?.focus();
    }, 30);
  };

  useEffect(() => {
    if (!matcherTargetName) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMatcherTargetName(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [matcherTargetName]);

  const activeMatcherTarget = useMemo(() => {
    if (!matcherTargetName) return null;
    const fromUnmatched = analyzed.unmatchedList.find((u) => u.normalizedName === matcherTargetName);
    if (fromUnmatched) return fromUnmatched;
    return {
      normalizedName: matcherTargetName,
      rawSamples: [matcherTargetName],
      rowIndices: [],
      suggestions: baseSuggestionsByUnmatchedName.get(matcherTargetName) || [],
    };
  }, [analyzed.unmatchedList, baseSuggestionsByUnmatchedName, matcherTargetName]);

  const matcherResults = useMemo(() => {
    const tokens = matcherQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const filtered: IndexedStudent[] = [];
    for (const item of normalizedStudentIndex) {
      if (matcherWilayah !== 'Semua' && item.student.gender !== matcherWilayah) continue;
      if (tokens.length > 0 && !tokens.every((tk) => item.searchHay.includes(tk))) continue;
      filtered.push(item);
    }
    return {
      totalMatched: filtered.length,
      items: filtered.slice(0, 60),
    };
  }, [matcherQuery, matcherWilayah, normalizedStudentIndex]);

  const handleDownloadUnmatchedCsv = () => {
    if (analyzed.unmatchedList.length === 0) return;
    const rows = [
      ['No', 'Nama di File (Ternormalisasi)', 'Jumlah Baris', 'Nomor Baris', 'Saran Database'],
      ...analyzed.unmatchedList.map((u, i) => [
        String(i + 1),
        u.normalizedName,
        String(u.rowIndices.length),
        u.rowIndices.slice(0, 15).join('; '),
        u.suggestions.map((s) => `${s.nama} (${s.kelas})`).join(' | '),
      ]),
    ];
    downloadCsv(`nama_tidak_cocok_${logType}.csv`, rows);
    notify('Daftar nama santri yang tidak cocok berhasil diunduh sebagai CSV.', 'info');
  };

  const handleDownloadCleanedExcel = () => {
    const validRows = analyzed.rows.filter((r) => r.blockReason === null && r.matchedStudent);
    if (validRows.length === 0) {
      notify('Belum ada baris valid untuk diekspor.', 'error');
      return;
    }
    const exportRows: string[][] = [
      [
        'Timestamp',
        'Tanggal',
        'Guru/Musyrif/Pengampu',
        'Mapel/Keperluan/Kelompok',
        'Kelas/Kelompok',
        'Wilayah',
        'Siswa',
        'Status',
        'Keterangan',
      ],
      ...validRows.map((r) => [
        r.timestamp,
        r.tanggal,
        r.petugas,
        r.mapel,
        r.unitResolved,
        r.genderResolved,
        r.matchedStudent ? normalizeStudentName(r.matchedStudent.nama) : r.normalizedSiswa,
        r.normalizedStatus || r.rawStatus,
        r.keterangan,
      ]),
    ];
    downloadExcelSheets(`Log_Bersih_${logType}_${new Date().toISOString().slice(0, 10)}.xlsx`, [
      { name: `Log_${logType.replace(/[^A-Za-z0-9]/g, '_')}`, rows: exportRows },
    ]);
    notify(`File Excel bersih (${validRows.length.toLocaleString('id-ID')} baris) berhasil diunduh.`, 'success');
  };

  const handleGoogleLogin = async () => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      setFbUser(res.user);
      notify(`Terhubung ke Firebase sebagai ${res.user.email}.`, 'success');
    } catch (err) {
      notify(formatFirebaseAuthError(err), 'error');
    }
  };

  const runBatchImport = async (sessionsToWrite: PresensiSesiDoc[], skippedRows: number) => {
    if (!fbUser) {
      notify('Silakan login Google (Admin) di Firebase Auth terlebih dahulu sebelum mengimpor.', 'error');
      return;
    }
    if (sessionsToWrite.length === 0) {
      notify('Tidak ada sesi valid yang dapat diimpor.', 'error');
      return;
    }

    setImporting(true);
    setProgress({
      processed: 0,
      total: sessionsToWrite.length,
      succeeded: 0,
      failed: 0,
      batchIndex: 0,
      totalBatches: Math.max(1, Math.ceil(sessionsToWrite.length / 500)),
    });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await importLogSessionsToFirestore(sessionsToWrite, {
        batchSize: 500,
        onProgress: (p) => setProgress(p),
        signal: controller.signal,
      });

      const totalStudentsWritten = sessionsToWrite
        .filter((s) => res.succeededIds.includes(s.id))
        .reduce((sum, s) => sum + s.siswa.length, 0);

      setFinalReport({
        totalSessionsAttempted: sessionsToWrite.length,
        succeededCount: res.succeededCount,
        failedCount: res.failedCount,
        skippedRowCount: skippedRows,
        totalBatches: res.totalBatches,
        totalStudentsWritten,
        succeededIds: res.succeededIds,
        failedSessions: res.failedSessions,
        finishedAt: new Date().toLocaleTimeString('id-ID'),
      });

      if (res.failedCount === 0) {
        notify(
          `Import selesai! ${res.succeededCount} dokumen sesi (${totalStudentsWritten.toLocaleString('id-ID')} entri santri) berhasil disimpan ke presensi_sesi.`,
          'success'
        );
      } else {
        notify(
          `Import selesai sebagian: ${res.succeededCount} sesi berhasil, ${res.failedCount} sesi gagal. Gunakan tombol "Ulangi yang Gagal".`,
          'error'
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan import batch ke Firestore.', 'error');
    } finally {
      setImporting(false);
      abortRef.current = null;
    }
  };

  const handleStartImport = () => {
    runBatchImport(groupedSessions, analyzed.blockedCount);
  };

  const handleRetryFailed = () => {
    if (!finalReport || finalReport.failedSessions.length === 0) return;
    const retryDocs = finalReport.failedSessions.map((f) => f.session);
    runBatchImport(retryDocs, analyzed.blockedCount);
  };

  const handleCancelImport = () => {
    abortRef.current?.abort();
  };

  const isAdminUser = currentUser?.peran === 'Admin Super' || currentUser?.peran === 'Admin SIM';

  if (!isAdminUser) {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-6 sm:p-8 text-center space-y-3">
        <h2 className="font-display text-base font-bold text-[#16233f] dark:text-white">
          Akses Khusus Admin SIM PINTAR
        </h2>
        <p className="text-xs text-[#556275] dark:text-[#98a6c0] leading-relaxed">
          Halaman Import Data Log ke koleksi Firestore <span className="font-mono-num font-semibold">presensi_sesi</span> hanya
          tersedia untuk akun Admin SIM atau Admin Super.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 min-w-0">
      {/* Section 0: Header & Firebase Auth Connection */}
      <section className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#556275] dark:text-[#98a6c0]">
              <span>Koleksi Target: <strong className="font-mono-num text-[#16233f] dark:text-white">presensi_sesi</strong></span>
              <span aria-hidden="true">·</span>
              <span>Proyek: <strong className="font-mono-num text-[#16233f] dark:text-white">{firebaseConfig.projectId}</strong></span>
              <span aria-hidden="true">·</span>
              <span>
                Master Santri:{' '}
                <strong className="font-mono-num text-[#16233f] dark:text-white">
                  {loadingStudents ? 'Memuat...' : `${students.length.toLocaleString('id-ID')} santri`}
                </strong>
              </span>
            </div>
            <h2 className="font-display text-base sm:text-lg font-bold text-[#16233f] dark:text-white">
              Import Data Log Presensi &amp; Ujian (CSV / XLSX per Sesi)
            </h2>
            <p className="text-xs text-[#556275] dark:text-[#98a6c0] max-w-3xl leading-relaxed">
              Baris log dicocokkan dengan master santri (TRIM, UPPERCASE, hapus spasi ganda), dikelompokkan menjadi satu dokumen
              per sesi (Tanggal + Guru + Mapel + Kelas/Kelompok), lalu ditulis melalui <span className="font-mono-num">writeBatch</span>{' '}
              maksimal 500 operasi dengan ID deterministik agar impor ulang tidak menggandakan data.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadMasterStudents}
              disabled={loadingStudents}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-semibold text-[#16233f] dark:text-[#e6ecf7] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingStudents ? 'animate-spin' : ''}`} />
              Segarkan Santri
            </button>

            {fbUser ? (
              <div className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-3 text-xs font-semibold text-[#176944] dark:text-[#6ee7b7] whitespace-nowrap">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[190px] truncate">{fbUser.email || 'Admin Firebase'}</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleLogin}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogIn className="h-3.5 w-3.5" />
                Login Google (Admin)
              </button>
            )}
          </div>
        </div>

        {studentLoadError && (
          <div className="rounded-lg border border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] px-3.5 py-2.5 text-xs text-[#a72424] dark:text-[#f59090]">
            Gagal memuat database santri: {studentLoadError}
          </div>
        )}
      </section>

      {/* Section 1: Jenis Log & File Upload */}
      <section className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-4 sm:p-5 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-sm sm:text-base font-bold text-[#16233f] dark:text-white">
              01. Pilih Jenis Log &amp; Unggah File CSV / XLSX
            </h3>
            <p className="text-xs text-[#556275] dark:text-[#98a6c0] mt-0.5">
              Kolom standar: Timestamp, Tanggal, Guru/Musyrif/Pengampu, Mapel/Keperluan/Kelompok, Siswa, Status (H/S/I/A/T), Keterangan.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleDownloadTemplate('xlsx')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-semibold text-[#16233f] dark:text-[#e6ecf7] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Template XLSX
            </button>
            <button
              type="button"
              onClick={() => handleDownloadTemplate('csv')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-semibold text-[#16233f] dark:text-[#e6ecf7] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Template CSV
            </button>
          </div>
        </div>

        {/* Log Type Segmented Selector */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-7 space-y-1.5">
            <label className="block text-xs font-semibold text-[#16233f] dark:text-[#e6ecf7]">
              Jenis Log Presensi
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-1">
              {LOG_TYPES.map((lt) => {
                const active = logType === lt.id;
                return (
                  <button
                    key={lt.id}
                    type="button"
                    onClick={() => {
                      setLogType(lt.id);
                      setFinalReport(null);
                    }}
                    className={`rounded-md px-2.5 py-2 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                        : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-bold whitespace-nowrap">{lt.label}</div>
                    <div
                      className={`text-[10px] truncate ${
                        active ? 'text-white/80 dark:text-[#0a0f1d]/75' : 'text-[#64748b] dark:text-[#8ea0c2]'
                      }`}
                    >
                      {lt.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="import-log-gender"
                className="block text-xs font-semibold text-[#16233f] dark:text-[#e6ecf7]"
              >
                Wilayah Sesi
              </label>
              <select
                id="import-log-gender"
                value={genderOverride}
                onChange={(e) => setGenderOverride(e.target.value as 'auto' | Gender)}
                className="h-10 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-medium text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              >
                <option value="auto">Otomatis (dari Data Santri)</option>
                <option value="Putra">Paksa Wilayah Putra</option>
                <option value="Putri">Paksa Wilayah Putri</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="import-log-unit-mode"
                className="block text-xs font-semibold text-[#16233f] dark:text-[#e6ecf7]"
              >
                Unit / Kelas Pengelompokan
              </label>
              <select
                id="import-log-unit-mode"
                value={fallbackUnitFromStudent ? 'db_fallback' : 'file_only'}
                onChange={(e) => setFallbackUnitFromStudent(e.target.value === 'db_fallback')}
                className="h-10 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-medium text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              >
                <option value="db_fallback">Kolom Kelas File → Fallback DB Santri</option>
                <option value="file_only">Hanya dari Kolom Kelas/Kelompok File</option>
              </select>
            </div>
          </div>
        </div>

        {/* File Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDropFile}
          className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
            dragActive
              ? 'border-[#243b73] bg-[#eef2fa] dark:border-[#9bb4f5] dark:bg-[#192647]'
              : 'border-[#cfd8e6] dark:border-[#2d3b5c] bg-[#f8fafc] dark:bg-[#0e1424]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls,.tsv"
            onChange={handleSelectFile}
            className="hidden"
          />

          {!workbook ? (
            <div className="space-y-3 py-2">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#eef2fa] dark:bg-[#1c2742] text-[#243b73] dark:text-[#9bb4f5]">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-[#16233f] dark:text-white">
                  Tarik &amp; letakkan file CSV atau Excel (.xlsx / .xls) di sini
                </div>
                <p className="text-xs text-[#556275] dark:text-[#98a6c0]">
                  Dibaca langsung di browser menggunakan SheetJS tanpa membebani server atau kuota Firestore sebelum Anda konfirmasi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-5 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] transition-colors cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                Pilih File CSV / XLSX
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between text-left">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#eef2fa] dark:bg-[#192647] text-[#243b73] dark:text-[#9bb4f5]">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#16233f] dark:text-white truncate">
                    {workbook.fileName}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num text-[#556275] dark:text-[#98a6c0]">
                    <span>{dataRows.length.toLocaleString('id-ID')} baris data</span>
                    <span aria-hidden="true">·</span>
                    <span>{headers.length} kolom</span>
                    <span aria-hidden="true">·</span>
                    <span>Log: {logType}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {workbook.sheets.length > 1 && (
                  <select
                    aria-label="Pilih sheet workbook"
                    value={selectedSheetIdx}
                    onChange={(e) => handleChangeSheet(Number(e.target.value))}
                    className="h-9 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#151d33] px-2.5 text-xs font-medium text-[#16233f] dark:text-[#e6ecf7]"
                  >
                    {workbook.sheets.map((s, idx) => (
                      <option key={s.name} value={idx}>
                        Sheet: {s.name} ({Math.max(0, s.matrix.length - 1)} baris)
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  disabled={importing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#151d33] px-3 text-xs font-semibold text-[#16233f] dark:text-white hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Ganti File
                </button>

                <button
                  type="button"
                  disabled={importing}
                  onClick={handleClearFile}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] px-3 text-xs font-semibold text-[#a72424] dark:text-[#f59090] hover:bg-[#fbe2e2] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Column Mapping Strip (only when file loaded) */}
        {workbook && headers.length > 0 && (
          <div className="pt-2 border-t border-[#e8edf5] dark:border-[#24314f] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-[#16233f] dark:text-white">
                Pemetaan Kolom File
              </div>
              <span className="text-[11px] text-[#556275] dark:text-[#98a6c0]">
                Otomatis terdeteksi dari baris header #{headerRowIndex + 1}. Sesuaikan bila urutan kolom berbeda.
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {COLUMN_DEFS.map((col) => (
                <div key={col.key} className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#4a5a75] dark:text-[#98a6c0]">
                    {col.label}
                    {col.required && <span className="text-[#c53030] dark:text-[#f27a7a]"> *</span>}
                  </label>
                  <select
                    value={mapping[col.key]}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setMapping((prev) => ({ ...prev, [col.key]: val }));
                    }}
                    className={`h-9 w-full rounded-lg border px-2.5 text-xs focus:outline-none ${
                      col.required && mapping[col.key] < 0
                        ? 'border-[#f3bcbc] bg-[#fdf1f1] text-[#a72424] dark:border-[#6e2424] dark:bg-[#2c1212] dark:text-[#f59090]'
                        : 'border-[#cfd8e6] bg-white text-[#16233f] dark:border-[#2d3b5c] dark:bg-[#0e1424] dark:text-[#e6ecf7]'
                    }`}
                  >
                    <option value={-1}>— Tidak Dipetakan —</option>
                    {headers.map((h, idx) => (
                      <option key={`${col.key}-${idx}`} value={idx}>
                        Kolom {idx + 1}: {h || `(Tanpa Header #${idx + 1})`}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Matching Metrics, Unmatched Students Blocker & Inline Fix */}
      {workbook && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
              <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Total Baris Log</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-[#16233f] dark:text-white">
                {analyzed.rows.length.toLocaleString('id-ID')}
              </div>
              <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">Dari file unggahan</div>
            </div>

            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
              <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Baris Valid &amp; Cocok</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-[#1f8a5b] dark:text-[#4cc38a]">
                {analyzed.validCount.toLocaleString('id-ID')}
              </div>
              <div className="text-[10px] text-[#176944] dark:text-[#6ee7b7]">Siap dikelompokkan</div>
            </div>

            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
              <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Nama Tidak Cocok</div>
              <div
                className={`mt-1 font-mono-num text-xl font-bold ${
                  analyzed.unmatchedRowCount > 0
                    ? 'text-[#c53030] dark:text-[#f27a7a]'
                    : 'text-[#16233f] dark:text-white'
                }`}
              >
                {analyzed.unmatchedList.length.toLocaleString('id-ID')} nama
              </div>
              <div className="text-[10px] font-mono-num text-[#64748b] dark:text-[#98a6c0]">
                {analyzed.unmatchedRowCount.toLocaleString('id-ID')} baris diblokir
              </div>
            </div>

            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5">
              <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Sesi Firestore</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-[#243b73] dark:text-[#9bb4f5]">
                {groupedSessions.length.toLocaleString('id-ID')}
              </div>
              <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">1 dokumen per sesi</div>
            </div>

            <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-3.5 col-span-2 sm:col-span-1">
              <div className="text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0]">Batch Write (≤500)</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-[#16233f] dark:text-white">
                {groupedSessions.length > 0 ? estimatedBatches : 0}
              </div>
              <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">
                Hemat {Math.max(0, analyzed.validCount - groupedSessions.length).toLocaleString('id-ID')} write
              </div>
            </div>
          </div>

          {/* Unmatched Student Names Panel (STRICTLY BLOCKED UNTIL FIXED) */}
          {analyzed.unmatchedList.length > 0 && (
            <section className="rounded-xl border border-[#f3bcbc] dark:border-[#6e2424] bg-white dark:bg-[#151d33] overflow-hidden min-w-0">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] px-4 py-3.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="h-5 w-5 text-[#c53030] dark:text-[#f27a7a] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-bold text-[#a72424] dark:text-[#f59090]">
                      02. Daftar Nama Siswa Tidak Cocok ({analyzed.unmatchedList.length} nama · {analyzed.unmatchedRowCount} baris diblokir)
                    </h3>
                    <p className="text-xs text-[#8b2121] dark:text-[#f3b3b3] mt-0.5 leading-relaxed">
                      Baris dengan nama di bawah ini <strong>tidak akan diimpor</strong> sampai diperbaiki. Klik saran atau tekan{' '}
                      <strong>Cari &amp; Samakan</strong> untuk mencari santri di database berdasarkan nama, kelas, kamar, atau NIS.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadUnmatchedCsv}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#e7aaaa] dark:border-[#7c2e2e] bg-white dark:bg-[#1c1010] px-3 text-xs font-semibold text-[#a72424] dark:text-[#f59090] hover:bg-[#fbe2e2] cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Unduh Daftar CSV
                </button>
              </div>

              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[220px] max-w-md">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
                    <input
                      type="text"
                      value={unmatchedSearch}
                      onChange={(e) => setUnmatchedSearch(e.target.value)}
                      placeholder="Filter nama di file yang tidak cocok..."
                      className="h-9 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] pl-9 pr-3 text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] focus:outline-none"
                    />
                  </div>
                  {Object.keys(manualCorrections).length > 0 && (
                    <button
                      type="button"
                      onClick={() => setManualCorrections({})}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] px-2.5 text-xs font-semibold text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset Pemetaan Manual ({Object.keys(manualCorrections).length})
                    </button>
                  )}
                </div>

                <div className="w-full overflow-x-auto max-h-[420px] rounded-lg border border-[#dde3ec] dark:border-[#273454]">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold w-10">No</th>
                        <th className="px-3 py-2.5 font-semibold">Nama di File (TRIM + UPPERCASE)</th>
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Baris File</th>
                        <th className="px-3 py-2.5 font-semibold">Cari &amp; Samakan dengan Database</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                      {filteredUnmatched.map((item, idx) => (
                        <tr key={item.normalizedName} className="hover:bg-[#f8fafc] dark:hover:bg-[#1a243f]">
                          <td className="px-3 py-2.5 font-mono-num text-[#64748b] dark:text-[#98a6c0] align-top">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <div className="font-mono-num font-bold text-[#a72424] dark:text-[#f59090]">
                              {item.normalizedName}
                            </div>
                            {item.rawSamples[0] && item.rawSamples[0] !== item.normalizedName && (
                              <div className="mt-0.5 text-[10px] text-[#64748b] dark:text-[#98a6c0]">
                                Asli file: {item.rawSamples[0]}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono-num whitespace-nowrap align-top text-[#556275] dark:text-[#98a6c0]">
                            <div>{item.rowIndices.length} baris</div>
                            <div className="text-[10px]">
                              #{item.rowIndices.slice(0, 4).join(', #')}
                              {item.rowIndices.length > 4 ? '...' : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-[240px]">
                              {item.suggestions.slice(0, 2).map((sug) => (
                                <button
                                  key={sug.id}
                                  type="button"
                                  onClick={() => handleApplyCorrection(item.normalizedName, sug.id)}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#c7d6f2] dark:border-[#2d406d] bg-[#eef2fa] dark:bg-[#192647] px-2.5 text-[11px] font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-[#dfe7f7] dark:hover:bg-[#22335e] cursor-pointer"
                                  title={`Samakan ${item.normalizedName} dengan ${sug.nama}`}
                                >
                                  <span>Samakan → {sug.nama}</span>
                                  <span className="text-[10px] font-normal opacity-80">({sug.kelas})</span>
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => handleOpenMatcherModal(item.normalizedName)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] cursor-pointer whitespace-nowrap"
                              >
                                <Search className="h-3.5 w-3.5" />
                                Cari Santri DB...
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* Active Manual Mappings Review Strip */}
          {Object.keys(manualCorrections).length > 0 && (
            <section className="rounded-xl border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#176944] dark:text-[#6ee7b7]">
                  Nama Sudah Disamakan dengan Database ({Object.keys(manualCorrections).length} nama)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadCleanedExcel}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#96d5ba] dark:border-[#2b6b4e] bg-white dark:bg-[#153526] px-2.5 text-[11px] font-semibold text-[#176944] dark:text-[#6ee7b7] hover:bg-[#e3f7ee] cursor-pointer"
                  >
                    <Download className="h-3 w-3" />
                    Unduh Log Bersih (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualCorrections({})}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-[#bde5d3] dark:border-[#215940] bg-white/80 dark:bg-[#0e1424] px-2.5 text-[11px] font-semibold text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Semua
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(manualCorrections).map(([rawNorm, targetStudent]) => (
                  <div
                    key={rawNorm}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-white dark:bg-[#151d33] px-2.5 py-1 text-[11px]"
                  >
                    <span className="font-mono-num text-[#64748b] dark:text-[#98a6c0]">{rawNorm}</span>
                    <ArrowRight className="h-3 w-3 text-[#176944] dark:text-[#6ee7b7]" />
                    <span className="font-semibold text-[#16233f] dark:text-white">
                      {targetStudent.nama} ({targetStudent.kelas})
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCorrection(rawNorm)}
                      aria-label={`Batalkan pemetaan ${rawNorm}`}
                      className="ml-0.5 rounded p-0.5 text-[#64748b] hover:bg-[#fdf1f1] hover:text-[#c53030] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Extra row warning if status/date invalid */}
          {(analyzed.invalidStatusCount > 0 || analyzed.invalidDateCount > 0) && (
            <div className="rounded-xl border border-[#f3d9a4] dark:border-[#684a16] bg-[#fdf8ec] dark:bg-[#2a1f0c] px-4 py-3 text-xs text-[#8f5c12] dark:text-[#f6c969]">
              Catatan validasi baris: {analyzed.invalidStatusCount} baris memiliki status di luar <span className="font-mono-num">H/S/I/A/T</span> dan{' '}
              {analyzed.invalidDateCount} baris tidak memiliki tanggal valid. Baris tersebut otomatis dilewati saat penyimpanan.
            </div>
          )}

          {/* Section 3: Preview 20 Rows & Session Grouping Summary */}
          <section className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden min-w-0">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192d] px-4 py-3">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16233f] dark:text-white">
                  03. Pratinjau 20 Baris &amp; Pengelompokan Sesi ({groupedSessions.length.toLocaleString('id-ID')} Sesi)
                </h3>
                <p className="text-[11px] text-[#556275] dark:text-[#98a6c0]">
                  Periksa 20 baris pertama dan pastikan pengelompokan dokumen per sesi (Tanggal + Guru + Mapel + Kelas/Kelompok) sudah sesuai.
                </p>
              </div>

              <div className="inline-flex rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewTab('rows')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    previewTab === 'rows'
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                      : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                  }`}
                >
                  Pratinjau 20 Baris
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('sessions')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    previewTab === 'sessions'
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                      : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                  }`}
                >
                  Daftar Sesi ({groupedSessions.length.toLocaleString('id-ID')})
                </button>
              </div>
            </div>

            {previewTab === 'rows' ? (
              <div className="w-full overflow-x-auto max-h-[460px]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-10 border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Baris</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Tanggal</th>
                      <th className="px-3 py-2.5 font-semibold">Guru / Pengampu</th>
                      <th className="px-3 py-2.5 font-semibold">Mapel / Keperluan</th>
                      <th className="px-3 py-2.5 font-semibold">Kelas / Unit</th>
                      <th className="px-3 py-2.5 font-semibold">Siswa (Database)</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Status</th>
                      <th className="px-3 py-2.5 font-semibold">Keterangan</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Validasi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                    {preview20Rows.map((row) => (
                      <tr
                        key={row.rowNumber}
                        className={
                          row.blockReason
                            ? 'bg-[#fdf1f1]/60 dark:bg-[#2c1212]/40'
                            : 'hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]'
                        }
                      >
                        <td className="px-3 py-2 font-mono-num text-[#64748b] dark:text-[#98a6c0]">
                          #{row.rowNumber}
                        </td>
                        <td className="px-3 py-2 font-mono-num whitespace-nowrap text-[#16233f] dark:text-white">
                          {row.tanggal || <span className="text-[#c53030]">Kosong</span>}
                        </td>
                        <td className="px-3 py-2 text-[#16233f] dark:text-[#e6ecf7] max-w-[160px] truncate">
                          {row.petugas || '-'}
                        </td>
                        <td className="px-3 py-2 text-[#16233f] dark:text-[#e6ecf7] max-w-[170px] truncate">
                          {row.mapel || '-'}
                        </td>
                        <td className="px-3 py-2 text-[#556275] dark:text-[#98a6c0] whitespace-nowrap">
                          {row.unitResolved || 'Umum'}
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-[#16233f] dark:text-white">
                            {row.matchedStudent ? row.matchedStudent.nama : row.normalizedSiswa || '-'}
                          </div>
                          {row.matchedStudent && row.rawSiswa !== row.matchedStudent.nama && (
                            <div className="text-[10px] text-[#64748b] dark:text-[#98a6c0]">
                              File: {row.rawSiswa}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono-num font-bold whitespace-nowrap">
                          {row.normalizedStatus ? (
                            <span className="text-[#16233f] dark:text-white">{row.normalizedStatus}</span>
                          ) : (
                            <span className="text-[#c53030] dark:text-[#f27a7a]">{row.rawStatus || '-'}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[#556275] dark:text-[#98a6c0] max-w-[160px] truncate">
                          {row.keterangan || '-'}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-semibold">
                          {row.blockReason === null ? (
                            <span className="text-[#176944] dark:text-[#6ee7b7]">Cocok</span>
                          ) : row.blockReason === 'unmatched_student' ? (
                            <span className="text-[#c53030] dark:text-[#f27a7a]">Tidak Cocok (Diblokir)</span>
                          ) : row.blockReason === 'invalid_status' ? (
                            <span className="text-[#b7791f] dark:text-[#e0ac4c]">Status Invalid</span>
                          ) : (
                            <span className="text-[#c53030] dark:text-[#f27a7a]">Tanggal/Nama Kosong</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="w-full overflow-x-auto max-h-[460px]">
                {groupedSessions.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#556275] dark:text-[#98a6c0]">
                    Belum ada sesi valid yang terbentuk. Pastikan pemetaan kolom dan pencocokan nama siswa sudah sesuai.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 border-b border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#11192d] text-[#4a5a75] dark:text-[#98a6c0]">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold w-10">No</th>
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Tanggal</th>
                        <th className="px-3 py-2.5 font-semibold">Guru / Pengampu</th>
                        <th className="px-3 py-2.5 font-semibold">Mapel / Keperluan</th>
                        <th className="px-3 py-2.5 font-semibold">Kelas / Unit</th>
                        <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">Santri</th>
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">H · T · S · I · A</th>
                        <th className="px-3 py-2.5 font-semibold">ID Dokumen Deterministik</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
                      {groupedSessions.slice(0, 100).map((sesi, idx) => (
                        <tr key={sesi.id} className="hover:bg-[#f6f8fc] dark:hover:bg-[#1a243f]">
                          <td className="px-3 py-2 font-mono-num text-[#64748b] dark:text-[#98a6c0]">{idx + 1}</td>
                          <td className="px-3 py-2 font-mono-num whitespace-nowrap text-[#16233f] dark:text-white">
                            {sesi.tanggal}
                          </td>
                          <td className="px-3 py-2 text-[#16233f] dark:text-[#e6ecf7] max-w-[160px] truncate">
                            {sesi.petugas || '-'}
                          </td>
                          <td className="px-3 py-2 font-semibold text-[#16233f] dark:text-white max-w-[180px] truncate">
                            {sesi.aktivitas_mapel}
                          </td>
                          <td className="px-3 py-2 text-[#556275] dark:text-[#98a6c0] whitespace-nowrap">
                            {sesi.unit || 'Umum'} · {sesi.gender}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-num font-bold text-[#16233f] dark:text-white">
                            {sesi.siswa.length}
                          </td>
                          <td className="px-3 py-2 font-mono-num whitespace-nowrap text-[11px] text-[#4a5a75] dark:text-[#c7d3ea]">
                            H:{sesi.ringkasan.H} · T:{sesi.ringkasan.T} · S:{sesi.ringkasan.S} · I:{sesi.ringkasan.I} · A:{sesi.ringkasan.A}
                          </td>
                          <td className="px-3 py-2 font-mono-num text-[11px] text-[#64748b] dark:text-[#98a6c0] whitespace-nowrap">
                            {sesi.id}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {groupedSessions.length > 100 && (
                  <div className="border-t border-[#e8edf5] dark:border-[#24314f] bg-[#f8fafc] dark:bg-[#11192d] px-4 py-2 text-[11px] text-[#556275] dark:text-[#98a6c0]">
                    Menampilkan 100 sesi pertama dari total {groupedSessions.length.toLocaleString('id-ID')} sesi yang akan disimpan.
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Section 4: Execute WriteBatch, Progress Bar, Final Report & Retry Failed */}
          <section className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <h3 className="font-display text-sm sm:text-base font-bold text-[#16233f] dark:text-white">
                  04. Simpan ke Firestore (<span className="font-mono-num">writeBatch</span> maks 500/batch)
                </h3>
                <p className="text-xs text-[#556275] dark:text-[#98a6c0]">
                  {analyzed.blockedCount > 0
                    ? `${groupedSessions.length.toLocaleString('id-ID')} sesi valid (${analyzed.validCount.toLocaleString('id-ID')} baris) siap dikirim; ${analyzed.blockedCount.toLocaleString('id-ID')} baris tidak cocok/invalid tetap dilewati hingga diperbaiki.`
                    : `Seluruh ${groupedSessions.length.toLocaleString('id-ID')} sesi (${analyzed.validCount.toLocaleString('id-ID')} baris santri) valid dan siap disimpan ke koleksi presensi_sesi.`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!fbUser && (
                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#243b73] dark:border-[#9bb4f5] px-4 text-xs font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-[#eef2fa] dark:hover:bg-[#192647] cursor-pointer whitespace-nowrap"
                  >
                    <LogIn className="h-4 w-4" />
                    Login Google Dulu
                  </button>
                )}

                {importing ? (
                  <button
                    type="button"
                    onClick={handleCancelImport}
                    className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#f3bcbc] bg-[#fdf1f1] px-4 text-xs font-semibold text-[#a72424] hover:bg-[#fbe2e2] cursor-pointer whitespace-nowrap"
                  >
                    Batalkan Proses
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!fbUser || !mappingReady || groupedSessions.length === 0}
                    onClick={handleStartImport}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-5 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] dark:hover:bg-[#b6c8fa] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <CloudUpload className="h-4 w-4" />
                    Impor {groupedSessions.length.toLocaleString('id-ID')} Sesi ke Firestore
                  </button>
                )}
              </div>
            </div>

            {/* Real-time Progress Bar */}
            {progress && (
              <div className="space-y-2 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num text-[#16233f] dark:text-[#e6ecf7]">
                  <span>
                    Batch {progress.batchIndex} / {progress.totalBatches} · Berhasil:{' '}
                    <strong className="text-[#1f8a5b] dark:text-[#4cc38a]">{progress.succeeded}</strong> · Gagal:{' '}
                    <strong className={progress.failed > 0 ? 'text-[#c53030] dark:text-[#f27a7a]' : ''}>
                      {progress.failed}
                    </strong>
                  </span>
                  <span className="font-bold">
                    {Math.min(100, Math.round((progress.processed / Math.max(1, progress.total)) * 100))}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#dde3ec] dark:bg-[#273454]">
                  <div
                    className={`h-full transition-all duration-200 ${
                      progress.failed > 0
                        ? 'bg-[#b7791f] dark:bg-[#e0ac4c]'
                        : 'bg-[#243b73] dark:bg-[#9bb4f5]'
                    }`}
                    style={{
                      width: `${Math.min(100, Math.round((progress.processed / Math.max(1, progress.total)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Final Import Report + Retry Failed Button */}
            {finalReport && (
              <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] p-4 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-sm font-bold text-[#16233f] dark:text-white">
                      Laporan Akhir Import ({finalReport.finishedAt})
                    </div>
                    <div className="text-xs text-[#556275] dark:text-[#98a6c0]">
                      Dieksekusi dalam {finalReport.totalBatches} writeBatch ke koleksi <span className="font-mono-num">presensi_sesi</span>.
                    </div>
                  </div>

                  {finalReport.failedCount > 0 && (
                    <button
                      type="button"
                      disabled={importing || !fbUser}
                      onClick={handleRetryFailed}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#c53030] px-4 text-xs font-semibold text-white hover:bg-[#a72424] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Ulangi yang Gagal ({finalReport.failedCount} Sesi)
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] p-3">
                    <div className="text-[11px] font-semibold text-[#176944] dark:text-[#6ee7b7]">Berhasil</div>
                    <div className="mt-1 font-mono-num text-lg font-bold text-[#176944] dark:text-[#6ee7b7]">
                      {finalReport.succeededCount.toLocaleString('id-ID')} sesi
                    </div>
                    <div className="text-[11px] font-mono-num text-[#176944]/85 dark:text-[#6ee7b7]/85">
                      {finalReport.totalStudentsWritten.toLocaleString('id-ID')} entri santri tersimpan
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] p-3">
                    <div className="text-[11px] font-semibold text-[#a72424] dark:text-[#f59090]">Gagal</div>
                    <div className="mt-1 font-mono-num text-lg font-bold text-[#a72424] dark:text-[#f59090]">
                      {finalReport.failedCount.toLocaleString('id-ID')} sesi
                    </div>
                    <div className="text-[11px] text-[#a72424]/85 dark:text-[#f59090]/85">
                      {finalReport.failedCount > 0 ? 'Klik "Ulangi yang Gagal" untuk coba lagi' : 'Semua batch berhasil'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#f3d9a4] dark:border-[#684a16] bg-[#fdf8ec] dark:bg-[#2a1f0c] p-3">
                    <div className="text-[11px] font-semibold text-[#9c6515] dark:text-[#f6c969]">Dilewati (Diblokir)</div>
                    <div className="mt-1 font-mono-num text-lg font-bold text-[#9c6515] dark:text-[#f6c969]">
                      {finalReport.skippedRowCount.toLocaleString('id-ID')} baris
                    </div>
                    <div className="text-[11px] text-[#9c6515]/85 dark:text-[#f6c969]/85">
                      Nama tidak cocok / status atau tanggal invalid
                    </div>
                  </div>
                </div>

                {finalReport.failedSessions.length > 0 && (
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-[#f3bcbc] dark:border-[#6e2424] bg-white dark:bg-[#151d33] divide-y divide-[#f3e3e3] dark:divide-[#3a1f1f]">
                    {finalReport.failedSessions.slice(0, 30).map((item) => (
                      <div key={item.session.id} className="flex items-start gap-2 px-3 py-2 text-xs">
                        <XCircle className="h-4 w-4 text-[#c53030] dark:text-[#f27a7a] shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="font-mono-num font-semibold text-[#16233f] dark:text-white truncate">
                            {item.session.id} ({item.session.aktivitas_mapel} · {item.session.unit || 'Umum'})
                          </div>
                          <div className="text-[11px] text-[#a72424] dark:text-[#f59090] break-words">
                            {item.error}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}

      {/* Searchable Student Matcher Modal */}
      {activeMatcherTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-5"
          onClick={() => setMatcherTargetName(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="matcher-modal-title"
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#11192d] px-4 py-3.5">
              <div className="min-w-0">
                <h3
                  id="matcher-modal-title"
                  className="font-display text-sm sm:text-base font-bold text-[#16233f] dark:text-white"
                >
                  Cari &amp; Samakan Santri dengan Database
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-[#556275] dark:text-[#98a6c0]">Nama di file:</span>
                  <span className="rounded border border-[#f3bcbc] dark:border-[#6e2424] bg-[#fdf1f1] dark:bg-[#2c1212] px-2 py-0.5 font-mono-num font-bold text-[#a72424] dark:text-[#f59090]">
                    {activeMatcherTarget.normalizedName}
                  </span>
                  {activeMatcherTarget.rowIndices.length > 0 && (
                    <span className="font-mono-num text-[11px] text-[#64748b] dark:text-[#98a6c0]">
                      ({activeMatcherTarget.rowIndices.length} baris)
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMatcherTargetName(null)}
                aria-label="Tutup pencarian santri"
                className="rounded-lg p-1.5 text-[#556275] hover:bg-[#eef1f6] hover:text-[#16233f] dark:text-[#98a6c0] dark:hover:bg-[#1c2742] dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Search Controls & Token Chips */}
            <div className="space-y-2.5 border-b border-[#dde3ec] dark:border-[#273454] p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748b]" />
                  <input
                    ref={matcherInputRef}
                    type="text"
                    value={matcherQuery}
                    onChange={(e) => setMatcherQuery(e.target.value)}
                    placeholder="Ketik sebagian nama, kelas, kamar, halaqah, atau NIS..."
                    className="h-10 w-full rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] pl-9 pr-8 text-xs text-[#16233f] dark:text-[#e6ecf7] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                  />
                  {matcherQuery && (
                    <button
                      type="button"
                      onClick={() => setMatcherQuery('')}
                      aria-label="Bersihkan kata kunci"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#64748b] hover:text-[#16233f] dark:hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="inline-flex rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#eef1f6] dark:bg-[#0e1424] p-0.5 shrink-0">
                  {(['Semua', 'Putra', 'Putri'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setMatcherWilayah(w)}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        matcherWilayah === w
                          ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                          : 'text-[#556275] dark:text-[#98a6c0] hover:text-[#16233f] dark:hover:text-white'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quick single-word filter chips derived from the unmatched file name */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[#556275] dark:text-[#98a6c0]">Cari cepat kata:</span>
                {activeMatcherTarget.normalizedName
                  .split(' ')
                  .filter((w) => w.length >= 2)
                  .slice(0, 6)
                  .map((word, idx) => (
                    <button
                      key={`${word}-${idx}`}
                      type="button"
                      onClick={() => setMatcherQuery(word.toLowerCase())}
                      className="rounded-md border border-[#cfd8e6] dark:border-[#2d3b5c] bg-[#f8fafc] dark:bg-[#0e1424] px-2 py-0.5 font-mono-num font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-[#eef2fa] dark:hover:bg-[#192647] cursor-pointer"
                    >
                      {word}
                    </button>
                  ))}
              </div>
            </div>

            {/* Suggestions + Search Results */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#e8edf5] dark:divide-[#222e4a]">
              {matcherQuery.trim() === '' && activeMatcherTarget.suggestions.length > 0 && (
                <div className="bg-[#f6f8fc] dark:bg-[#11192d] px-4 py-2.5 space-y-1.5">
                  <div className="text-[11px] font-bold text-[#243b73] dark:text-[#9bb4f5]">
                    Saran Kemiripan Terdekat
                  </div>
                  <div className="space-y-1.5">
                    {activeMatcherTarget.suggestions.map((sug) => (
                      <div
                        key={`modal-sug-${sug.id}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#c7d6f2] dark:border-[#2d406d] bg-white dark:bg-[#151d33] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-[#16233f] dark:text-white truncate">{sug.nama}</div>
                          <div className="text-[11px] text-[#556275] dark:text-[#98a6c0] truncate">
                            {sug.kelas || '-'} · Kamar {sug.kamar || '-'} · {sug.gender}
                            {sug.nis ? ` · NIS ${sug.nis}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleApplyCorrection(activeMatcherTarget.normalizedName, sug.id)}
                          className="inline-flex h-8 shrink-0 items-center rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2d59] cursor-pointer"
                        >
                          Samakan
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="px-4 py-2 bg-white dark:bg-[#151d33] text-[11px] font-mono-num text-[#556275] dark:text-[#98a6c0]">
                Menampilkan {matcherResults.items.length} dari {matcherResults.totalMatched.toLocaleString('id-ID')} santri di database
              </div>

              {matcherResults.items.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#556275] dark:text-[#98a6c0]">
                  Tidak ada santri yang cocok dengan kata kunci &quot;{matcherQuery}&quot;. Coba ketik satu kata nama atau ubah filter wilayah.
                </div>
              ) : (
                matcherResults.items.map(({ student }) => (
                  <div
                    key={student.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[#f8fafc] dark:hover:bg-[#1a243f]"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#16233f] dark:text-white truncate">{student.nama}</div>
                      <div className="text-[11px] text-[#556275] dark:text-[#98a6c0] truncate">
                        Kelas {student.kelas || '-'} · Kamar {student.kamar || '-'} · Halaqah {student.kelompokQuran || '-'} ·{' '}
                        {student.gender}
                        {student.nis ? ` · NIS ${student.nis}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleApplyCorrection(activeMatcherTarget.normalizedName, student.id)}
                      className="inline-flex h-8 shrink-0 items-center rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0e1424] px-3 text-xs font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-[#243b73] hover:text-white dark:hover:bg-[#9bb4f5] dark:hover:text-[#0a0f1d] transition-colors cursor-pointer"
                    >
                      Samakan
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
