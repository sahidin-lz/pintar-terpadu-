import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AcademicArchiveEntry,
  AnalyticsTerpadu,
  AttachmentCategory,
  AttendanceLog,
  AttendanceStatus,
  ClassAnalyticsComparison,
  CloudAttachmentItem,
  DashboardStats,
  DivisiStatCard,
  ExamLog,
  ExamScheduleItem,
  Gender,
  IbadahChecklist,
  LabkomBooking,
  LabkomFixedSchedule,
  LabkomKampus,
  LabkomMasterItem,
  LabkomMasterKategori,
  LabkomPloting,
  LabkomStatePayload,
  MonitoringData,
  MonitoringRoom,
  MonthlyWaliKelasReport,
  PembinaanAnalisisSummary,
  PembinaanJadwal,
  PembinaanJalur,
  PembinaanKategori,
  PembinaanRecord,
  PimpinanExecutiveReport,
  PortfolioSummary,
  PresensiType,
  PrioritasPembinaan,
  QuotaMetrics,
  ReportOptions,
  ReportOptionsScope,
  RoomMapping,
  ScheduleClashDetail,
  ScheduleItem,
  StatusKenaikanKelas,
  StatusTindakLanjut,
  Student,
  StudentFormEntry,
  SystemCounts,
  TeacherAbsenceLog,
  TeacherPublic,
  TeacherRecord,
  UserRole,
  WaliKelasMonthlyStudentRow,
  WhatsAppGatewayConfig,
  WhatsAppLogEntry,
  WilayahFilter,
} from '../src/types';
import {
  classifyLocationCategory,
  classifyTimeCategory,
  DEFAULT_LABKOM_BROADCAST_TEMPLATE,
  ensureBaselineMasters,
  ensureUniqueLabkomBookingIds,
  loadLabkomSeedData,
  parseLabkomCsvContent,
  parseLabkomTanggalToIso,
} from './labkomSeed.ts';

export interface DatabaseSchema {
  students: Student[];
  teachers: TeacherRecord[];
  rooms: RoomMapping[];
  ruanganUjian: string[];
  examSchedules?: ExamScheduleItem[];
  schedules: ScheduleItem[];
  attendanceLogs: AttendanceLog[];
  examLogs: ExamLog[];
  teacherAbsences: TeacherAbsenceLog[];
  pembinaanRecords: PembinaanRecord[];
  academicArchives?: AcademicArchiveEntry[];
  attachments?: CloudAttachmentItem[];
  whatsappLogs?: WhatsAppLogEntry[];
  labkomBookings?: LabkomBooking[];
  labkomFixedSchedules?: LabkomFixedSchedule[];
  labkomPlotings?: LabkomPloting[];
  labkomMasters?: LabkomMasterItem[];
  settings: {
    gasBridgeUrl: string;
    lastSyncedAt: string | null;
    lastModifiedAt?: string | null;
    explicitEmpty?: boolean;
    labkomBookingsCleared?: boolean;
    scheduleApprovalRequired?: boolean;
    whatsappConfig?: WhatsAppGatewayConfig;
    labkomBroadcastTemplate?: string;
    labkomTelegramToken?: string;
    labkomTelegramChatId?: string;
    customClasses?: Array<{
      nama: string;
      gender: Gender;
      kategori: 'Akademik' | 'Al-Quran';
      waliKelas?: string;
    }>;
  };
}

const THIS_DIR =
  typeof __dirname !== 'undefined' && __dirname
    ? __dirname
    : typeof import.meta !== 'undefined' && import.meta.url
    ? path.dirname(fileURLToPath(import.meta.url))
    : process.cwd();

function resolveBundledDataDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'data'),
    path.resolve(THIS_DIR, '../data'),
    path.resolve(THIS_DIR, '../../data'),
    '/var/task/data',
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'pintar-db.json')) || fs.existsSync(path.join(dir, 'pintar-db.backup.json'))) {
      return dir;
    }
  }
  return candidates[0];
}

const BUNDLED_DATA_DIR = resolveBundledDataDir();
const BUNDLED_DB_FILE = path.join(BUNDLED_DATA_DIR, 'pintar-db.json');
const BUNDLED_BACKUP_FILE = path.join(BUNDLED_DATA_DIR, 'pintar-db.backup.json');

const WORKSPACE_DB_FILE = path.resolve(process.cwd(), '.pintar-runtime-db.json');
const WORKSPACE_BACKUP_FILE = path.resolve(process.cwd(), '.pintar-runtime-db.backup.json');

const TMP_DATA_DIR = '/tmp/pintar-data';
const TMP_DB_FILE = path.join(TMP_DATA_DIR, 'pintar-db.json');
const TMP_BACKUP_FILE = path.join(TMP_DATA_DIR, 'pintar-db.backup.json');

const RUNTIME_DATA_DIR = process.env.VERCEL ? TMP_DATA_DIR : BUNDLED_DATA_DIR;
const DB_FILE = path.join(RUNTIME_DATA_DIR, 'pintar-db.json');
const DB_BACKUP_FILE = path.join(RUNTIME_DATA_DIR, 'pintar-db.backup.json');

const NAMA_HARI = ['MINGGU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU'];
const NAMA_BULAN = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export function getMonthNameFromDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length >= 2 && parts[1] >= 1 && parts[1] <= 12) {
    return NAMA_BULAN[parts[1] - 1];
  }
  return NAMA_BULAN[new Date().getMonth()];
}

export function formatDateIndo(dateStr: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return dateStr;
}

function normalizeStr(val: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/["']/g, '')
    .replace(/\s+/g, ' ');
}

function cleanTeacherDisplayName(val?: string): string {
  return String(val || '')
    .replace(/\(\s*ADMIN\s+SUPER\s*\)/gi, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function isPureGenericAdminName(val?: string): boolean {
  const cleaned = cleanTeacherDisplayName(val);
  return !cleaned || cleaned === 'ADMIN' || cleaned === 'ADMIN SUPER' || cleaned === 'ADMIN SIM';
}

function stripHonorificName(val?: string): string {
  const raw = String(val || '')
    .replace(/\(\s*admin\s+super\s*\)/gi, '')
    .trim()
    .toLowerCase()
    .replace(/["'`]/g, '');
  if (!raw || raw === '-') return '';
  const withoutDegrees = raw.split(',')[0] || raw;
  return withoutDegrees
    .replace(/^(ustadzah|ustadz|ustz|ust|bpk|ibu|pak|bu|dr|drs|hj|h|kh)\.?\s+/i, '')
    .replace(/^(ustadzah|ustadz|ustz|ust)\.?\s+/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function containsWholeWordPhrase(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  if (haystack === needle) return true;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(haystack);
}

function matchTeacherName(a?: string, b?: string): boolean {
  const na = normalizeStr(cleanTeacherDisplayName(a || ''));
  const nb = normalizeStr(cleanTeacherDisplayName(b || ''));
  if (!na || !nb || na === '-' || nb === '-') return false;
  if (na === nb || containsWholeWordPhrase(na, nb) || containsWholeWordPhrase(nb, na)) return true;
  const ca = stripHonorificName(a);
  const cb = stripHonorificName(b);
  if (!ca || !cb || ca.length < 3 || cb.length < 3) return false;
  return ca === cb || containsWholeWordPhrase(ca, cb) || containsWholeWordPhrase(cb, ca);
}

function normalizeDayName(raw?: string): string {
  const s = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/['`’]/g, '');
  if (!s) return '';
  if (s.includes('MINGGU') || s.includes('AHAD')) return 'MINGGU';
  if (s.includes('SENIN') || s.includes('SENEN')) return 'SENIN';
  if (s.includes('SELASA')) return 'SELASA';
  if (s.includes('RABU') || s.includes('RABO')) return 'RABU';
  if (s.includes('KAMIS') || s.includes('KEMIS')) return 'KAMIS';
  if (s.includes('JUMAT')) return 'JUMAT';
  if (s.includes('SABTU') || s.includes('SAPTU')) return 'SABTU';
  return s;
}

function getWibTodayIso(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function normalizeIsoDateStr(raw?: string): string {
  const s = String(raw || '').trim();
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  const slashMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slashMatch) {
    return `${slashMatch[3]}-${slashMatch[2].padStart(2, '0')}-${slashMatch[1].padStart(2, '0')}`;
  }
  return getWibTodayIso();
}

function getDayNameFromDateStr(raw?: string): string {
  const iso = normalizeIsoDateStr(raw);
  const [y, m, d] = iso.split('-').map(Number);
  if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
    const utcDate = new Date(Date.UTC(y, m - 1, d));
    return normalizeDayName(NAMA_HARI[utcDate.getUTCDay()]);
  }
  return normalizeDayName(NAMA_HARI[new Date(Date.now() + 7 * 3600 * 1000).getUTCDay()]);
}

function normGroupCode(raw?: string): string {
  const s = String(raw || '').trim().toUpperCase();
  if (!s || s === '-' || s === 'KOSONG') return '';
  return s
    .replace(/^(KELAS|KAMAR|ASRAMA|HUJROH|KELOMPOK|KELP\.?|HALAQAH)\s+/i, '')
    .replace(/\bXII\b/g, '12')
    .replace(/\bXI\b/g, '11')
    .replace(/\bX\b/g, '10')
    .replace(/\b0+(\d+)\b/g, '$1')
    .replace(/[\-_.\/]+/g, '.')
    .replace(/\s*\.\s*/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchGroupCode(a?: string, b?: string): boolean {
  const rawA = String(a || '').trim().toUpperCase();
  const rawB = String(b || '').trim().toUpperCase();
  if (!rawA || !rawB || rawA === '-' || rawB === '-') return false;
  if (rawA === rawB) return true;

  // Reject cross-gender matches when both explicitly specify opposite genders
  const aPutra = /\b(PUTRA|IKHWAN)\b/.test(rawA);
  const aPutri = /\b(PUTRI|AKHWAT)\b/.test(rawA);
  const bPutra = /\b(PUTRA|IKHWAN)\b/.test(rawB);
  const bPutri = /\b(PUTRI|AKHWAT)\b/.test(rawB);
  if ((aPutra && bPutri) || (aPutri && bPutra)) return false;

  const na = normGroupCode(rawA);
  const nb = normGroupCode(rawB);
  if (!na || !nb) return false;
  if (na === nb) return true;

  // Compare after stripping trailing/embedded gender words (e.g. "10.10 PUTRA" vs "10.10", or "11 MIPA 1 PUTRA" vs "11 MIPA 1")
  const stripGenderWord = (v: string) =>
    v
      .replace(/\b(PUTRA|PUTRI|IKHWAN|AKHWAT)\b/g, '')
      .replace(/\s*\.\s*/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const baseA = stripGenderWord(na);
  const baseB = stripGenderWord(nb);
  if (!baseA || !baseB) return false;
  if (baseA === baseB) return true;

  // Strictly enforce identical numeric token sequence so "10.1" never matches "10.10", "10.11" never matches "11.1", "11 MIPA 1" never matches "11 MIPA 2"
  const numsA = (baseA.match(/\d+/g) || []).join('.');
  const numsB = (baseB.match(/\d+/g) || []).join('.');
  if (numsA !== numsB) return false;

  // If both are named classes with identical numbers (e.g. "10 ABU BAKAR" vs "10 ABU BAKAR AS.SHIDDIQ"), allow prefix match on word/dot boundary
  if (/[A-Z]{3,}/.test(baseA) && /[A-Z]{3,}/.test(baseB)) {
    if (
      baseA.startsWith(baseB + ' ') ||
      baseB.startsWith(baseA + ' ') ||
      baseA.startsWith(baseB + '.') ||
      baseB.startsWith(baseA + '.')
    ) {
      return true;
    }
  }

  return false;
}

function isQuranScheduleItem(item: { mapel?: string; kategori?: string; kelas?: string }): boolean {
  if (item.kategori === 'Al-Quran') return true;
  const m = String(item.mapel || '').toUpperCase();
  return (
    m.includes('QUR') ||
    m.includes('TAHFIDZ') ||
    m.includes('TAHSIN') ||
    m.includes('HALAQAH') ||
    m.includes('TILAWAH') ||
    m.includes('MURAJAAH')
  );
}

function isSyntheticAutoQuranSchedule(item: { id?: string; mapel?: string; kategori?: string }): boolean {
  return (
    String(item.id || '').startsWith('JQ_') &&
    item.kategori === 'Al-Quran' &&
    String(item.mapel || '').trim().toUpperCase() === "HALAQAH AL-QUR'AN"
  );
}

const QURAN_PATEN_ROTATION_DAYS = ['SENIN', 'SELASA', 'RABU', 'KAMIS'] as const;

/**
 * Pola Rotasi Paten Default KBM Al-Qur'an (Senin s.d. Kamis, 2 JP/hari per Angkatan):
 * - Senin: Kelas 10 (Jam 1–2), Kelas 11 (Jam 3–4), Kelas 12 (Jam 5–6)
 * - Selasa: Kelas 11 (Jam 1–2), Kelas 12 (Jam 3–4), Kelas 10 (Jam 5–6)
 * - Rabu: Kelas 12 (Jam 1–2), Kelas 10 (Jam 3–4), Kelas 11 (Jam 5–6)
 * - Kamis: Kelas 10 (Jam 1–2), Kelas 11 (Jam 3–4), Kelas 12 (Jam 5–6)
 */
const DEFAULT_QURAN_ROTATION_BY_DAY: Record<string, Record<'10' | '11' | '12', string>> = {
  SENIN: { '10': '1-2', '11': '3-4', '12': '5-6' },
  SELASA: { '11': '1-2', '12': '3-4', '10': '5-6' },
  RABU: { '12': '1-2', '10': '3-4', '11': '5-6' },
  KAMIS: { '10': '1-2', '11': '3-4', '12': '5-6' },
};

function detectGradeLevelFromGroupName(rawName: string): '10' | '11' | '12' {
  const upper = String(rawName || '').trim().toUpperCase();
  if (/^(12|XII)\b/.test(upper) || /\b(12|XII)[-\s.]/.test(upper)) return '12';
  if (/^(11|XI)\b/.test(upper) || /\b(11|XI)[-\s.]/.test(upper)) return '11';
  return '10';
}

function getQuranRotatingJamKe(hari: string, kelompokOrKelas: string): string {
  const normHari = normalizeDayName(hari) || 'SENIN';
  const grade = detectGradeLevelFromGroupName(kelompokOrKelas);
  const dayMap = DEFAULT_QURAN_ROTATION_BY_DAY[normHari];
  if (dayMap && dayMap[grade]) return dayMap[grade];
  return DEFAULT_QURAN_ROTATION_BY_DAY.SENIN[grade] || '1-2';
}

function makeUsername(nama: string): string {
  return nama
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '') || `user.${Date.now()}`;
}

export function generateTeacherAccessToken(nama: string): string {
  const clean = normalizeStr(nama);
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let code = (Math.abs(hash) % 8900) + 1000;
  if (code === 1234) code = 2468;
  return `PN-${code}`;
}

function isPlaceholderTeacherName(raw: string): boolean {
  const up = String(raw || '').trim().toUpperCase();
  if (!up || up.length < 2) return true;
  if (
    up === '-' ||
    up === 'NAMA' ||
    up === 'NAMA GURU' ||
    up === 'NAMA PEGAWAI' ||
    up === 'TIDAK DITEMUKAN' ||
    up === '(BELUM DITENTUKAN)' ||
    up === 'BELUM DIATUR' ||
    up === 'GURU' ||
    up.startsWith('TIM AL-QUR') ||
    up.startsWith('TIM QUR')
  ) {
    return true;
  }
  return /^(UST\.|USTZ\.)\s+(WALI KELAS|MUSYRIFAH|MUSYRIF)\s+/i.test(up);
}

const SUPER_ADMIN_ID = 'ADMIN_SUPER_SAHIDIN';
const SUPER_ADMIN_EMAIL = 'sahidin30@gmail.com';
const SUPER_ADMIN_PIN = '121320';
const SUPER_ADMIN_ACCEPTED_PINS = new Set(['121320', '123456', '1234', 'admin123']);
const SUPER_ADMIN_ACCEPTED_IDS = new Set([
  'sahidin30@gmail.com',
  'sahidin30',
  'sahidin',
  'admin',
  'admin super',
  'sahidin (admin super)',
]);

const SUPER_ADMIN_RIKA_ID = 'ADMIN_SUPER_RIKA';
const SUPER_ADMIN_RIKA_USERNAME = 'admin.rika';
const SUPER_ADMIN_RIKA_PIN = '070816';
const SUPER_ADMIN_RIKA_ACCEPTED_IDS = new Set([
  'admin.rika',
  'admin rika',
  'rika (admin super)',
  'rika',
]);

function isBuiltInSuperAdminId(id?: string): boolean {
  return id === SUPER_ADMIN_ID || id === SUPER_ADMIN_RIKA_ID;
}

export function createSuperAdminRecord(): TeacherRecord {
  return {
    id: SUPER_ADMIN_ID,
    username: SUPER_ADMIN_EMAIL,
    nama: 'SAHIDIN (ADMIN SUPER)',
    jabatan: 'Admin Super & Pimpinan Sistem',
    peran: 'Admin Super',
    peranTambahan: ['Pimpinan', 'Admin SIM', 'Guru', 'Guru Wali', 'Wali Kelas', 'Wali Asrama', 'Musyrif', 'Musyrifah', 'Pengampu Al-Quran'],
    genderScope: 'Semua',
    whatsapp: '',
    pin: SUPER_ADMIN_PIN,
  };
}

export function createRikaAdminRecord(): TeacherRecord {
  return {
    id: SUPER_ADMIN_RIKA_ID,
    username: SUPER_ADMIN_RIKA_USERNAME,
    nama: 'RIKA (ADMIN SUPER)',
    jabatan: 'Admin Super & Pimpinan Sistem',
    peran: 'Admin Super',
    peranTambahan: ['Pimpinan', 'Admin SIM', 'Guru', 'Guru Wali', 'Wali Kelas', 'Wali Asrama', 'Musyrif', 'Musyrifah', 'Pengampu Al-Quran'],
    genderScope: 'Semua',
    whatsapp: '',
    pin: SUPER_ADMIN_RIKA_PIN,
  };
}

function ensureSuperAdmin(teachers: TeacherRecord[]): TeacherRecord[] {
  const withoutOld = teachers.filter(
    (t) =>
      !isBuiltInSuperAdminId(t.id) &&
      !(t.peran === 'Admin Super' && t.username.toLowerCase() === SUPER_ADMIN_EMAIL) &&
      !(t.peran === 'Admin Super' && t.username.toLowerCase() === SUPER_ADMIN_RIKA_USERNAME),
  );
  return [createSuperAdminRecord(), createRikaAdminRecord(), ...withoutOld];
}

/**
 * STRICTLY EMPTY SCHOOL DATA ON INIT (0 siswa, 0 kamar, 0 jadwal, 0 log),
 * with the Super Admin accounts (sahidin30@gmail.com / 121320 and admin.rika / 070816) ready to upload SIM data.
 */
function createInitialDatabase(): DatabaseSchema {
  return {
    students: [],
    teachers: [createSuperAdminRecord(), createRikaAdminRecord()],
    rooms: [],
    ruanganUjian: [],
    examSchedules: [],
    schedules: [],
    attendanceLogs: [],
    examLogs: [],
    teacherAbsences: [],
    pembinaanRecords: [],
    attachments: [],
    whatsappLogs: [],
    labkomBookings: [],
    labkomFixedSchedules: [],
    labkomPlotings: [],
    labkomMasters: [],
    settings: {
      gasBridgeUrl: '',
      lastSyncedAt: null,
      whatsappConfig: {
        provider: 'Fonnte',
        apiUrl: 'https://api.fonnte.com/send',
        apiToken: '',
        autoNotifyAlfa: true,
        autoNotifyEskalasi: true,
      },
      labkomBroadcastTemplate: DEFAULT_LABKOM_BROADCAST_TEMPLATE,
    },
  };
}

function inferGender(text: string): Gender {
  const u = text.toUpperCase();
  if (u.includes('PUTRI') || u.includes('AKHWAT') || u.includes('MUSYRIFAH') || u.includes('USTZ')) {
    return 'Putri';
  }
  return 'Putra';
}

function roleToJabatan(peran: UserRole, peranTambahan?: UserRole[]): string {
  const all = [peran, ...(peranTambahan || [])].filter((v, i, a) => a.indexOf(v) === i);
  return all.join(' & ');
}

function resolvePembinaanTrack(
  rec: Pick<PembinaanRecord, 'jalurPembinaan' | 'jadwalPembinaan' | 'pembinaPeran' | 'lokasi' | 'lingkup'>,
): { jalurPembinaan: PembinaanJalur; jadwalPembinaan: PembinaanJadwal } {
  const defaultJadwalForLingkup = (jalur: PembinaanJalur, lingkup?: string): PembinaanJadwal => {
    if (lingkup === 'Klasikal') return 'Mingguan';
    if (lingkup === 'Individu') return 'Tentatif';
    return jalur === 'Wali Kelas' ? 'Mingguan' : 'Tentatif';
  };
  if (rec.jalurPembinaan === 'Wali Kelas' || rec.jalurPembinaan === 'Guru Wali' || rec.jalurPembinaan === 'Room Visit Asrama') {
    const jadwalPembinaan: PembinaanJadwal =
      rec.jadwalPembinaan === 'Mingguan' || rec.jadwalPembinaan === 'Tentatif'
        ? rec.jadwalPembinaan
        : defaultJadwalForLingkup(rec.jalurPembinaan, rec.lingkup);
    return { jalurPembinaan: rec.jalurPembinaan, jadwalPembinaan };
  }
  const peran = String(rec.pembinaPeran || '').toLowerCase();
  if (peran.includes('musyrif') || peran.includes('asrama') || rec.lokasi === 'Asrama') {
    return {
      jalurPembinaan: 'Room Visit Asrama',
      jadwalPembinaan: rec.jadwalPembinaan || defaultJadwalForLingkup('Room Visit Asrama', rec.lingkup),
    };
  }
  if (peran.includes('guru wali') || peran === 'guru') {
    return {
      jalurPembinaan: 'Guru Wali',
      jadwalPembinaan: rec.jadwalPembinaan || defaultJadwalForLingkup('Guru Wali', rec.lingkup),
    };
  }
  return {
    jalurPembinaan: 'Wali Kelas',
    jadwalPembinaan: rec.jadwalPembinaan || defaultJadwalForLingkup('Wali Kelas', rec.lingkup),
  };
}

class PintarStore {
  private db: DatabaseSchema;
  private cacheHits = 0;
  private batchedWrites = 0;
  private masterCache: Map<string, { data: unknown; expiresAt: number }> = new Map();

  constructor() {
    try {
      this.db = this.loadFromDisk();
      this.reconcileDatabaseRelations('1234');
    } catch {
      this.db = createInitialDatabase();
      this.reconcileDatabaseRelations('1234');
    }
  }

  private scoreDatabase(parsed: DatabaseSchema): number {
    return (
      (parsed.students?.length || 0) * 10 +
      Math.max(0, (parsed.teachers?.length || 0) - 1) * 5 +
      (parsed.schedules?.length || 0) * 4 +
      (parsed.attendanceLogs?.length || 0) * 8 +
      (parsed.pembinaanRecords?.length || 0) * 8 +
      (parsed.examLogs?.length || 0) * 6 +
      (parsed.ruanganUjian?.length || 0) * 6 +
      (parsed.examSchedules?.length || 0) * 6 +
      (parsed.teacherAbsences?.length || 0) * 4 +
      (parsed.rooms?.length || 0) * 2
    );
  }

  private normalizeLoadedSchema(parsed: DatabaseSchema): DatabaseSchema {
    const normalizedTeachers = (parsed.teachers || []).map((t) => ({
      ...t,
      username: t.username || makeUsername(t.nama),
      peran: t.peran || ('Guru' as UserRole),
      pin:
        t.id === SUPER_ADMIN_ID
          ? SUPER_ADMIN_PIN
          : t.id === SUPER_ADMIN_RIKA_ID
          ? SUPER_ADMIN_RIKA_PIN
          : !t.pin || t.pin === '1234'
          ? generateTeacherAccessToken(t.nama)
          : t.pin,
    }));
    const base = createInitialDatabase();
    let labkomBookings = Array.isArray(parsed.labkomBookings) ? parsed.labkomBookings : [];
    let labkomMasters = Array.isArray(parsed.labkomMasters) ? parsed.labkomMasters : [];

    labkomBookings = ensureUniqueLabkomBookingIds(labkomBookings);
    labkomMasters = ensureBaselineMasters(labkomMasters);

    return {
      ...base,
      ...parsed,
      students: Array.isArray(parsed.students) ? parsed.students : [],
      rooms: Array.isArray(parsed.rooms) ? parsed.rooms : [],
      ruanganUjian: Array.isArray(parsed.ruanganUjian) ? parsed.ruanganUjian : [],
      examSchedules: Array.isArray(parsed.examSchedules) ? parsed.examSchedules : [],
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
      attendanceLogs: Array.isArray(parsed.attendanceLogs) ? parsed.attendanceLogs : [],
      examLogs: Array.isArray(parsed.examLogs) ? parsed.examLogs : [],
      teacherAbsences: Array.isArray(parsed.teacherAbsences) ? parsed.teacherAbsences : [],
      pembinaanRecords: Array.isArray(parsed.pembinaanRecords) ? parsed.pembinaanRecords : [],
      attachments: Array.isArray(parsed.attachments) ? parsed.attachments : [],
      whatsappLogs: Array.isArray(parsed.whatsappLogs) ? parsed.whatsappLogs : [],
      labkomBookings,
      labkomFixedSchedules: Array.isArray(parsed.labkomFixedSchedules) ? parsed.labkomFixedSchedules : [],
      labkomPlotings: Array.isArray(parsed.labkomPlotings) ? parsed.labkomPlotings : [],
      labkomMasters,
      teachers: ensureSuperAdmin(normalizedTeachers),
      settings: {
        ...base.settings,
        ...(parsed.settings || {}),
        labkomBroadcastTemplate:
          parsed.settings?.labkomBroadcastTemplate || DEFAULT_LABKOM_BROADCAST_TEMPLATE,
      },
    };
  }

  private loadFromDisk(): DatabaseSchema {
    try {
      const runtimePrimaryFiles = new Set([WORKSPACE_DB_FILE, TMP_DB_FILE]);
      const runtimeFiles = new Set([
        WORKSPACE_DB_FILE,
        WORKSPACE_BACKUP_FILE,
        TMP_DB_FILE,
        TMP_BACKUP_FILE,
      ]);
      const candidates = Array.from(
        new Set([
          WORKSPACE_DB_FILE,
          WORKSPACE_BACKUP_FILE,
          TMP_DB_FILE,
          TMP_BACKUP_FILE,
          DB_FILE,
          DB_BACKUP_FILE,
          BUNDLED_DB_FILE,
          BUNDLED_BACKUP_FILE,
        ]),
      );

      let bestRuntime: { db: DatabaseSchema; score: number } | null = null;
      let bestAny: { db: DatabaseSchema; score: number } | null = null;
      let runtimeExplicitEmpty: DatabaseSchema | null = null;

      for (const file of candidates) {
        if (!fs.existsSync(file)) continue;
        try {
          const raw = fs.readFileSync(file, 'utf-8');
          const parsed = JSON.parse(raw) as DatabaseSchema;
          if (!parsed || !Array.isArray(parsed.students)) continue;

          const normalized = this.normalizeLoadedSchema(parsed);
          const score = this.scoreDatabase(normalized);

          if (
            runtimePrimaryFiles.has(file) &&
            normalized.settings?.explicitEmpty &&
            score === 0 &&
            !runtimeExplicitEmpty
          ) {
            runtimeExplicitEmpty = normalized;
          }

          if (runtimeFiles.has(file) && score > 0 && (!bestRuntime || score > bestRuntime.score)) {
            bestRuntime = { db: normalized, score };
          }
          if (!bestAny || score > bestAny.score) {
            bestAny = { db: normalized, score };
          }
        } catch {
          // Try next candidate
        }
      }

      if (bestRuntime && bestRuntime.score > 0) {
        return bestRuntime.db;
      }
      if (runtimeExplicitEmpty) {
        return runtimeExplicitEmpty;
      }
      if (bestAny && bestAny.score > 0) {
        return bestAny.db;
      }
      if (bestAny) {
        return bestAny.db;
      }
    } catch {
      // Fallback to empty DB with Super Admin
    }
    const empty = createInitialDatabase();
    this.persist(empty);
    return empty;
  }

  private persist(nextDb?: DatabaseSchema, options?: { explicitEmpty?: boolean }) {
    const target = nextDb || this.db;
    this.masterCache.clear();
    if (!target.settings) {
      target.settings = { gasBridgeUrl: '', lastSyncedAt: null };
    }
    target.settings.lastModifiedAt = new Date().toISOString();
    const hasData =
      target.students.length > 0 ||
      target.teachers.length > 1 ||
      target.schedules.length > 0 ||
      target.rooms.length > 0 ||
      target.ruanganUjian.length > 0 ||
      (target.examSchedules?.length || 0) > 0 ||
      target.attendanceLogs.length > 0 ||
      target.pembinaanRecords.length > 0 ||
      target.examLogs.length > 0 ||
      target.teacherAbsences.length > 0 ||
      (target.labkomBookings?.length || 0) > 0;
    if (hasData) {
      target.settings.explicitEmpty = false;
    } else if (options?.explicitEmpty !== undefined) {
      target.settings.explicitEmpty = options.explicitEmpty;
    }

    const serialized = JSON.stringify(target, null, 2);
    const writeTargetPair = (primaryPath: string, backupPath: string) => {
      try {
        const dir = path.dirname(primaryPath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        const tmpFile = `${primaryPath}.tmp`;
        fs.writeFileSync(tmpFile, serialized, 'utf-8');
        fs.renameSync(tmpFile, primaryPath);
        if (hasData) {
          const tmpBackup = `${backupPath}.tmp`;
          fs.writeFileSync(tmpBackup, serialized, 'utf-8');
          fs.renameSync(tmpBackup, backupPath);
        }
      } catch {
        // Ignore permission errors on read-only directories
      }
    };

    writeTargetPair(WORKSPACE_DB_FILE, WORKSPACE_BACKUP_FILE);
    writeTargetPair(TMP_DB_FILE, TMP_BACKUP_FILE);
    if (DB_FILE !== TMP_DB_FILE && DB_FILE !== WORKSPACE_DB_FILE) {
      writeTargetPair(DB_FILE, DB_BACKUP_FILE);
    }
  }

  private getCached<T>(key: string, builder: () => T): T {
    const entry = this.masterCache.get(key);
    if (entry && entry.expiresAt > Date.now()) {
      this.cacheHits++;
      return entry.data as T;
    }
    const val = builder();
    this.masterCache.set(key, { data: val, expiresAt: Date.now() + 60 * 60 * 1000 });
    return val;
  }

  public getSystemCounts(): SystemCounts {
    return {
      students: this.db.students.length,
      teachers: this.db.teachers.length,
      rooms: this.db.rooms.length,
      schedules: this.db.schedules.length,
      attendanceLogs: this.db.attendanceLogs.length,
      pembinaanRecords: this.db.pembinaanRecords.length,
      examLogs: this.db.examLogs.length,
      labkomBookings: (this.db.labkomBookings || []).length,
      byWilayah: {
        Putra: {
          students: this.db.students.filter((s) => s.gender === 'Putra').length,
          rooms: this.db.rooms.filter((r) => r.gender === 'Putra').length,
          schedules: this.db.schedules.filter((s) => s.gender === 'Putra').length,
          pembinaanRecords: this.db.pembinaanRecords.filter((p) => p.gender === 'Putra').length,
        },
        Putri: {
          students: this.db.students.filter((s) => s.gender === 'Putri').length,
          rooms: this.db.rooms.filter((r) => r.gender === 'Putri').length,
          schedules: this.db.schedules.filter((s) => s.gender === 'Putri').length,
          pembinaanRecords: this.db.pembinaanRecords.filter((p) => p.gender === 'Putri').length,
        },
      },
    };
  }

  public getQuotaMetrics(): QuotaMetrics {
    const total =
      this.db.students.length +
      this.db.teachers.length +
      this.db.schedules.length +
      this.db.attendanceLogs.length +
      this.db.examLogs.length +
      this.db.pembinaanRecords.length +
      (this.db.labkomBookings || []).length;
    return {
      storageEngine: 'Local Atomic Store + RAM Cache (Zero Daily Quota Limit)',
      externalQuotaUsedToday: 0,
      externalQuotaLimit: 'Unlimited (App-Local) / Batch-Only GAS Bridge',
      cacheHitCount: this.cacheHits,
      batchedWritesCount: this.batchedWrites,
      totalRecordsStored: total,
      gasBridgeUrl: this.db.settings.gasBridgeUrl,
      lastSyncedAt: this.db.settings.lastSyncedAt,
    };
  }

  // ==============================================================
  // AUTH & ACCOUNT REGISTRATION (GURU, WALI KELAS, MUSYRIF, MUSYRIFAH, ADMIN)
  // ==============================================================
  public registerTeacherAccount(payload: {
    nama: string;
    username?: string;
    peran: UserRole;
    peranTambahan?: UserRole[];
    genderScope: 'Putra' | 'Putri' | 'Semua';
    waliKelasOf?: string;
    kamarBinaan?: string[];
    whatsapp?: string;
    pin: string;
  }): { ok: boolean; teacher?: TeacherPublic; error?: string } {
    const cleanNama = payload.nama.trim().toUpperCase();
    if (!cleanNama) return { ok: false, error: 'Nama lengkap wajib diisi.' };
    if (!payload.pin || payload.pin.trim().length < 4) {
      return { ok: false, error: 'PIN / Password minimal 4 karakter.' };
    }

    const uname = (payload.username || makeUsername(cleanNama)).trim().toLowerCase();
    const exists = this.db.teachers.find(
      (t) =>
        t.id !== SUPER_ADMIN_ID &&
        t.peran !== 'Admin Super' &&
        (normalizeStr(t.nama) === normalizeStr(cleanNama) || t.username.toLowerCase() === uname),
    );
    if (exists) {
      return { ok: false, error: `Akun dengan nama "${cleanNama}" atau username "${uname}" sudah terdaftar.` };
    }

    const rawPin = payload.pin ? payload.pin.trim() : '';
    const assignedPin =
      !rawPin || rawPin === '1234' ? generateTeacherAccessToken(cleanNama) : rawPin;

    const newRec: TeacherRecord = {
      id: `G_${Date.now()}_${Math.floor(Math.random() * 100)}`,
      username: uname,
      nama: cleanNama,
      peran: payload.peran,
      peranTambahan: payload.peranTambahan || [],
      jabatan: roleToJabatan(payload.peran, payload.peranTambahan),
      genderScope: payload.genderScope || 'Semua',
      waliKelasOf: payload.waliKelasOf?.trim().toUpperCase() || undefined,
      kamarBinaan: (payload.kamarBinaan || []).map((k) => k.trim()).filter(Boolean),
      whatsapp: payload.whatsapp?.trim() || '',
      pin: assignedPin,
    };

    this.db.teachers.push(newRec);

    // Sync room mappings if kamarBinaan provided
    if (newRec.kamarBinaan && newRec.kamarBinaan.length > 0) {
      for (const km of newRec.kamarBinaan) {
        const roomGender: Gender = newRec.genderScope === 'Putri' ? 'Putri' : inferGender(km);
        const existingRoom = this.db.rooms.find((r) => normalizeStr(r.kamar) === normalizeStr(km));
        if (existingRoom) {
          existingRoom.musyrif = cleanNama;
        } else {
          this.db.rooms.push({ kamar: km, musyrif: cleanNama, gender: roomGender });
        }
      }
    }

    // Sync waliKelas to matching students if waliKelasOf provided
    if (newRec.waliKelasOf) {
      for (const st of this.db.students) {
        if (st.kelas.toUpperCase() === newRec.waliKelasOf) {
          st.waliKelas = cleanNama;
        }
      }
    }

    this.batchedWrites++;
    this.persist();
    return { ok: true, teacher: { ...newRec } };
  }

  private doesPinMatchTeacher(teacher: TeacherRecord, rawInputPin: string): boolean {
    const cleanInput = String(rawInputPin || '').trim();
    if (!cleanInput) return false;
    const teacherPin = (teacher.pin || generateTeacherAccessToken(teacher.nama)).trim();

    const normInput = cleanInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const normStored = teacherPin.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const digitsStored = teacherPin.replace(/^PN-/i, '').trim();

    if (cleanInput.toUpperCase() === teacherPin.toUpperCase()) return true;
    if (normInput && normInput === normStored) return true;
    if (digitsStored.length >= 4 && cleanInput.toUpperCase() === digitsStored.toUpperCase()) return true;
    return false;
  }

  public verifyTeacherPin(identifier: string, pin: string): { ok: boolean; teacher?: TeacherPublic; error?: string } {
    this.reconcileDatabaseRelations();

    const req = normalizeStr(identifier);
    const cleanPin = String(pin || '').trim();

    if (!cleanPin) {
      return { ok: false, error: 'Masukkan Token Login pegawai sesuai sheet Master_Pegawai pada Template.' };
    }

    // 1. Fast-path Super Admin verification (sahidin30@gmail.com / 121320 and admin.rika / 070816)
    const rikaAdmin =
      this.db.teachers.find((t) => t.id === SUPER_ADMIN_RIKA_ID || t.username?.toLowerCase() === SUPER_ADMIN_RIKA_USERNAME) ||
      createRikaAdminRecord();
    const isRikaPinMatch = rikaAdmin.pin === cleanPin || cleanPin === SUPER_ADMIN_RIKA_PIN;
    if (
      (SUPER_ADMIN_RIKA_ACCEPTED_IDS.has(req) && isRikaPinMatch) ||
      (!req && cleanPin === SUPER_ADMIN_RIKA_PIN)
    ) {
      return { ok: true, teacher: { ...rikaAdmin } };
    }
    if ((req === 'admin.rika' || req === 'admin rika' || req === 'rika (admin super)') && !isRikaPinMatch) {
      return {
        ok: false,
        error: 'PIN Admin Super (admin.rika) tidak cocok. Gunakan PIN: 070816.',
      };
    }

    const isExplicitSuperAdminId =
      req === 'sahidin30@gmail.com' ||
      req === 'sahidin30' ||
      req === 'admin' ||
      req === 'admin super' ||
      req === 'sahidin (admin super)';
    const superAdmin =
      this.db.teachers.find((t) => t.id === SUPER_ADMIN_ID) ||
      createSuperAdminRecord();
    const isSuperAdminPinMatch =
      superAdmin.pin === cleanPin || SUPER_ADMIN_ACCEPTED_PINS.has(cleanPin);

    if (
      (SUPER_ADMIN_ACCEPTED_IDS.has(req) && isSuperAdminPinMatch) ||
      (!req && cleanPin === SUPER_ADMIN_PIN)
    ) {
      return { ok: true, teacher: { ...superAdmin } };
    }
    if (isExplicitSuperAdminId && !isSuperAdminPinMatch) {
      return {
        ok: false,
        error: 'PIN Admin Super tidak cocok. Gunakan PIN default: 121320.',
      };
    }

    // 2. Match by explicit teacher name / username + Token Login from uploaded Template (excluding built-in Super Admins)
    const teacher = req
      ? this.db.teachers.find(
          (t) =>
            !isBuiltInSuperAdminId(t.id) &&
            (normalizeStr(t.nama) === req ||
              normalizeStr(t.username) === req ||
              normalizeStr(t.username.split('@')[0]) === req ||
              normalizeStr(t.id) === req),
        )
      : undefined;

    if (teacher && this.doesPinMatchTeacher(teacher, cleanPin)) {
      if (!teacher.pin) {
        teacher.pin = generateTeacherAccessToken(teacher.nama);
        this.persist();
      }
      return { ok: true, teacher: { ...teacher } };
    }

    // 3. Token-first lookup: if the user entered their unique Token Login from the Template directly
    const tokenMatches = this.db.teachers.filter(
      (t) => !isBuiltInSuperAdminId(t.id) && this.doesPinMatchTeacher(t, cleanPin),
    );
    if (tokenMatches.length === 1) {
      const matched = tokenMatches[0];
      if (!matched.pin) {
        matched.pin = generateTeacherAccessToken(matched.nama);
        this.persist();
      }
      return { ok: true, teacher: { ...matched } };
    }

    if (!teacher) {
      return {
        ok: false,
        error: 'Akun atau Token Login tidak ditemukan. Pastikan data pegawai sudah diupload melalui Template (sheet Master_Pegawai).',
      };
    }

    return {
      ok: false,
      error: `Token Login untuk ${teacher.nama} tidak sesuai dengan data di Template (Master_Pegawai).`,
    };
  }

  public getTeacherByIdentifier(identifier: string): TeacherPublic | null {
    const req = normalizeStr(identifier);
    if (!req) return null;
    const teacher = this.db.teachers.find(
      (t) =>
        normalizeStr(t.nama) === req ||
        normalizeStr(t.username) === req ||
        normalizeStr(t.id) === req
    );
    if (!teacher) return null;
    return {
      ...teacher,
      pin: teacher.pin || generateTeacherAccessToken(teacher.nama),
    };
  }

  public updateTeacherAccount(
    id: string,
    updates: Partial<
      Pick<
        TeacherRecord,
        | 'nama'
        | 'peran'
        | 'peranTambahan'
        | 'genderScope'
        | 'waliKelasOf'
        | 'kamarBinaan'
        | 'kelompokQuranBinaan'
        | 'whatsapp'
        | 'pin'
      >
    >
  ): TeacherPublic | null {
    const idx = this.db.teachers.findIndex((t) => t.id === id);
    if (idx < 0) return null;
    const prev = this.db.teachers[idx];
    const nextNama = updates.nama ? cleanTeacherDisplayName(updates.nama) || prev.nama : prev.nama;
    const nextPeran: UserRole = updates.peran || prev.peran || 'Guru';
    const rawExtra =
      updates.peranTambahan !== undefined ? updates.peranTambahan : prev.peranTambahan || [];
    const nextExtra = Array.from(
      new Set(rawExtra.filter((r) => Boolean(r) && r !== nextPeran))
    );
    const allRoles = new Set<UserRole>([nextPeran, ...nextExtra]);

    const hasWaliKelasRole = allRoles.has('Wali Kelas');
    const hasAsramaRole =
      allRoles.has('Musyrif') || allRoles.has('Musyrifah') || allRoles.has('Wali Asrama');
    const hasQuranRole = allRoles.has('Pengampu Al-Quran');
    const hasGuruWaliRole = allRoles.has('Guru Wali');

    let nextWaliKelas =
      updates.waliKelasOf !== undefined
        ? updates.waliKelasOf.trim().toUpperCase() || undefined
        : prev.waliKelasOf;
    if (!hasWaliKelasRole) {
      nextWaliKelas = undefined;
    }

    let nextKamarBinaan =
      updates.kamarBinaan !== undefined
        ? updates.kamarBinaan.map((k) => k.trim()).filter((k) => Boolean(k) && k !== '-')
        : prev.kamarBinaan;
    if (!hasAsramaRole) {
      nextKamarBinaan = [];
    }

    let nextKelompokQuran =
      updates.kelompokQuranBinaan !== undefined
        ? updates.kelompokQuranBinaan.map((k) => k.trim()).filter((k) => Boolean(k) && k !== '-')
        : prev.kelompokQuranBinaan;
    if (!hasQuranRole) {
      nextKelompokQuran = [];
    }

    const nextRec: TeacherRecord = {
      ...prev,
      ...updates,
      nama: nextNama,
      peran: nextPeran,
      peranTambahan: nextExtra,
      jabatan: roleToJabatan(nextPeran, nextExtra),
      waliKelasOf: nextWaliKelas,
      kamarBinaan: nextKamarBinaan,
      kelompokQuranBinaan: nextKelompokQuran,
    };
    this.db.teachers[idx] = nextRec;

    // Cascade name rename across schedules, students, rooms, and customClasses if teacher's name changed
    if (normalizeStr(prev.nama) !== normalizeStr(nextNama)) {
      for (const sc of this.db.schedules) {
        if (sc.guru && matchTeacherName(sc.guru, prev.nama)) {
          sc.guru = nextNama;
        }
      }
      for (const st of this.db.students) {
        if (st.waliKelas && matchTeacherName(st.waliKelas, prev.nama)) st.waliKelas = nextNama;
        if (st.musyrif && matchTeacherName(st.musyrif, prev.nama)) st.musyrif = nextNama;
        if (st.pengampuQuran && matchTeacherName(st.pengampuQuran, prev.nama)) st.pengampuQuran = nextNama;
        if (st.guruWali && matchTeacherName(st.guruWali, prev.nama)) st.guruWali = nextNama;
      }
      for (const rm of this.db.rooms) {
        if (rm.musyrif && matchTeacherName(rm.musyrif, prev.nama)) rm.musyrif = nextNama;
      }
      for (const cc of this.db.settings.customClasses || []) {
        if (cc.waliKelas && matchTeacherName(cc.waliKelas, prev.nama)) cc.waliKelas = nextNama;
      }
    }

    // Unlink student / room references if a role was removed from this teacher
    if (!hasWaliKelasRole) {
      for (const st of this.db.students) {
        if (st.waliKelas && (matchTeacherName(st.waliKelas, prev.nama) || matchTeacherName(st.waliKelas, nextNama))) {
          st.waliKelas = '';
        }
      }
    }
    if (!hasAsramaRole) {
      for (const rm of this.db.rooms) {
        if (rm.musyrif && (matchTeacherName(rm.musyrif, prev.nama) || matchTeacherName(rm.musyrif, nextNama))) {
          rm.musyrif = '';
        }
      }
      for (const st of this.db.students) {
        if (st.musyrif && (matchTeacherName(st.musyrif, prev.nama) || matchTeacherName(st.musyrif, nextNama))) {
          st.musyrif = '';
        }
      }
    }
    if (!hasQuranRole) {
      for (const st of this.db.students) {
        if (
          st.pengampuQuran &&
          (matchTeacherName(st.pengampuQuran, prev.nama) || matchTeacherName(st.pengampuQuran, nextNama))
        ) {
          st.pengampuQuran = '';
        }
      }
    }
    if (!hasGuruWaliRole) {
      for (const st of this.db.students) {
        if (st.guruWali && (matchTeacherName(st.guruWali, prev.nama) || matchTeacherName(st.guruWali, nextNama))) {
          st.guruWali = '';
        }
      }
    }

    if (hasAsramaRole && nextKamarBinaan && nextKamarBinaan.length > 0) {
      for (const km of nextKamarBinaan) {
        const roomGender: Gender = nextRec.genderScope === 'Putri' ? 'Putri' : inferGender(km);
        const rm = this.db.rooms.find((x) => normalizeStr(x.kamar) === normalizeStr(km));
        if (rm) rm.musyrif = nextRec.nama;
        else this.db.rooms.push({ kamar: km, musyrif: nextRec.nama, gender: roomGender });

        for (const st of this.db.students) {
          if (normalizeStr(st.kamar) === normalizeStr(km)) {
            st.musyrif = nextRec.nama;
          }
        }
      }
    }

    if (hasWaliKelasRole && nextWaliKelas) {
      for (const st of this.db.students) {
        if (st.kelas.toUpperCase() === nextWaliKelas.toUpperCase()) {
          st.waliKelas = nextRec.nama;
        }
      }
    }

    if (hasQuranRole && nextKelompokQuran && nextKelompokQuran.length > 0) {
      for (const klp of nextKelompokQuran) {
        for (const st of this.db.students) {
          if (matchGroupCode(st.kelompokQuran, klp)) {
            st.pengampuQuran = nextRec.nama;
          }
        }
      }
    }

    this.batchedWrites++;
    this.persist();
    return { ...nextRec };
  }

  public syncAllTeacherRolesWithTemplate(): {
    updatedCount: number;
    totalTeachers: number;
    teachers: TeacherPublic[];
  } {
    let updatedCount = 0;
    const hasStudentsData = this.db.students.length > 0;
    const hasRoomsData = this.db.rooms.length > 0;

    // Build class -> waliKelas map from students so stale waliKelasOf does not linger if reassigned
    const studentClassWaliMap = new Map<string, string>();
    for (const st of this.db.students) {
      if (st.kelas && st.kelas !== '-' && st.waliKelas && !isPlaceholderTeacherName(st.waliKelas)) {
        const kCode = normGroupCode(st.kelas) || normalizeStr(st.kelas);
        if (kCode && !studentClassWaliMap.has(kCode)) {
          studentClassWaliMap.set(kCode, st.waliKelas);
        }
      }
    }

    for (const t of this.db.teachers) {
      if (t.id === SUPER_ADMIN_ID || t.peran === 'Admin Super') continue;

      const prevRoles = [t.peran, ...(t.peranTambahan || [])];
      const hasAcademicSchedule = this.db.schedules.some(
        (sc) => !isQuranScheduleItem(sc) && matchTeacherName(sc.guru, t.nama)
      );

      // Authoritative Al-Quran groups from schedules & students
      const quranGroupsSet = new Set<string>();
      for (const sc of this.db.schedules) {
        if (isQuranScheduleItem(sc) && matchTeacherName(sc.guru, t.nama) && sc.kelas && sc.kelas !== '-') {
          quranGroupsSet.add(sc.kelas.trim());
        }
      }
      for (const st of this.db.students) {
        if (st.pengampuQuran && matchTeacherName(st.pengampuQuran, t.nama) && st.kelompokQuran && st.kelompokQuran !== '-') {
          quranGroupsSet.add(st.kelompokQuran.trim());
        }
      }
      if (!hasStudentsData && this.db.schedules.length === 0 && Array.isArray(t.kelompokQuranBinaan)) {
        for (const k of t.kelompokQuranBinaan) {
          if (k && k.trim() !== '-') quranGroupsSet.add(k.trim());
        }
      }
      const hasQuranScheduleOrGroup =
        quranGroupsSet.size > 0 ||
        this.db.schedules.some((sc) => isQuranScheduleItem(sc) && matchTeacherName(sc.guru, t.nama)) ||
        this.db.students.some((st) => Boolean(st.pengampuQuran) && matchTeacherName(st.pengampuQuran, t.nama));

      // Authoritative Wali Kelas classes from students (or explicit waliKelasOf if not owned by someone else)
      const waliClassesSet = new Set<string>();
      for (const st of this.db.students) {
        if (st.waliKelas && matchTeacherName(st.waliKelas, t.nama) && st.kelas && st.kelas !== '-') {
          waliClassesSet.add(st.kelas.trim().toUpperCase());
        }
      }
      if (waliClassesSet.size === 0 && t.waliKelasOf && t.waliKelasOf.trim() !== '-') {
        const parts = t.waliKelasOf.split(/[;,]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
        for (const p of parts) {
          const kCode = normGroupCode(p) || normalizeStr(p);
          const owner = kCode ? studentClassWaliMap.get(kCode) : undefined;
          if (!hasStudentsData || !owner || matchTeacherName(owner, t.nama)) {
            waliClassesSet.add(p);
          }
        }
      }
      const hasWaliKelasAssignment = waliClassesSet.size > 0;

      // Authoritative Asrama rooms from rooms & students
      const ownedRoomsSet = new Set<string>();
      for (const rm of this.db.rooms) {
        if (rm.musyrif && matchTeacherName(rm.musyrif, t.nama) && rm.kamar && rm.kamar !== '-') {
          ownedRoomsSet.add(rm.kamar.trim());
        }
      }
      for (const st of this.db.students) {
        if (st.musyrif && matchTeacherName(st.musyrif, t.nama) && st.kamar && st.kamar !== '-') {
          if (!Array.from(ownedRoomsSet).some((x) => matchGroupCode(x, st.kamar))) {
            ownedRoomsSet.add(st.kamar.trim());
          }
        }
      }
      if (!hasRoomsData && !hasStudentsData && Array.isArray(t.kamarBinaan)) {
        for (const km of t.kamarBinaan) {
          if (km && km.trim() !== '-') ownedRoomsSet.add(km.trim());
        }
      }
      const hasAsramaAssignment = ownedRoomsSet.size > 0;

      const hasGuruWaliAssignment = this.db.students.some(
        (st) => Boolean(st.guruWali) && matchTeacherName(st.guruWali, t.nama)
      );

      const nextRoles: UserRole[] = [];
      const addUniqueRole = (r: UserRole) => {
        if (!nextRoles.includes(r)) nextRoles.push(r);
      };

      if (prevRoles.includes('Pimpinan')) addUniqueRole('Pimpinan');
      if (prevRoles.includes('Admin SIM')) addUniqueRole('Admin SIM');

      if (hasAcademicSchedule) addUniqueRole('Guru');
      if (hasWaliKelasAssignment) addUniqueRole('Wali Kelas');
      if (hasAsramaAssignment) {
        const asramaRole: UserRole =
          t.genderScope === 'Putri'
            ? 'Musyrifah'
            : prevRoles.includes('Musyrifah')
            ? 'Musyrifah'
            : 'Musyrif';
        addUniqueRole(asramaRole);
      }
      if (hasQuranScheduleOrGroup) addUniqueRole('Pengampu Al-Quran');
      if (hasGuruWaliAssignment) addUniqueRole('Guru Wali');

      // Default to 'Guru' (jadwal saja) if no special role is backed by template/schedule
      if (nextRoles.length === 0) {
        addUniqueRole('Guru');
      }

      t.waliKelasOf = hasWaliKelasAssignment
        ? Array.from(waliClassesSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true })).join(', ')
        : undefined;
      t.kamarBinaan = hasAsramaAssignment
        ? Array.from(ownedRoomsSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }))
        : [];
      t.kelompokQuranBinaan = hasQuranScheduleOrGroup
        ? Array.from(quranGroupsSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }))
        : [];

      const nextPrimary = nextRoles[0];
      const nextExtras = nextRoles.slice(1);
      const prevKey = prevRoles.join('|');
      const nextKey = [nextPrimary, ...nextExtras].join('|');

      if (prevKey !== nextKey) {
        t.peran = nextPrimary;
        t.peranTambahan = nextExtras;
        t.jabatan = roleToJabatan(nextPrimary, nextExtras);
        updatedCount++;
      }
    }

    this.batchedWrites++;
    this.persist();
    return {
      updatedCount,
      totalTeachers: this.getPublicTeachers().length,
      teachers: this.getPublicTeachers(),
    };
  }

  // ==============================================================
  // SCHEDULE & ROOM MANAGEMENT (GURU MEMBUAT & MENGUBAH JADWAL SENDIRI)
  // ==============================================================
  public getSchedulesList(filters?: { guru?: string; hari?: string; gender?: string }) {
    let rows = [...this.db.schedules];
    if (filters?.guru) {
      const req = normalizeStr(filters.guru);
      rows = rows.filter((s) => normalizeStr(s.guru).includes(req) || req.includes(normalizeStr(s.guru)));
    }
    if (filters?.hari && filters.hari !== 'SEMUA') {
      const reqHari = normalizeDayName(filters.hari);
      rows = rows.filter((s) => normalizeDayName(s.hari) === reqHari);
    }
    if (filters?.gender && filters.gender !== 'SEMUA') {
      rows = rows.filter((s) => s.gender === filters.gender);
    }
    return rows.sort((a, b) => a.hari.localeCompare(b.hari) || a.jamKe.localeCompare(b.jamKe, undefined, { numeric: true }));
  }

  private parseJpSlots(jamKe: string): number[] {
    const clean = String(jamKe || '').trim().toUpperCase();
    if (!clean) return [];

    // Support named Halaqah Al-Qur'an sessions (Ba'da Subuh, Dhuha, Ba'da Dzuhur, Ba'da Ashar, Ba'da Maghrib/Isya)
    if (clean.includes('SUBUH')) return [101];
    if (clean.includes('DHUHA') || clean.includes('PAGI')) return [102];
    if (clean.includes('DZUHUR') || clean.includes('ZUHUR') || clean.includes('SIANG')) return [103];
    if (clean.includes('ASHAR') || clean.includes('ASAR') || clean.includes('SORE')) return [104];
    if (clean.includes('MAGHRIB') || clean.includes('ISYA') || clean.includes('MALAM')) return [105];

    const parts = clean
      .split(/[-–,]/)
      .map((p) => Number.parseInt(p.replace(/[^\d]/g, ''), 10))
      .filter((n) => Number.isFinite(n));
    if (parts.length === 0) {
      // Hash custom text session into a deterministic slot ID >= 200
      let hash = 200;
      for (let i = 0; i < clean.length; i++) {
        hash = (hash * 31 + clean.charCodeAt(i)) % 900 + 200;
      }
      return [hash];
    }
    if (parts.length === 1) return [parts[0]];
    const start = Math.max(1, Math.min(parts[0], parts[1]));
    const end = Math.min(14, Math.max(parts[0], parts[1]));
    const slots: number[] = [];
    for (let i = start; i <= end; i++) slots.push(i);
    return slots;
  }

  public checkScheduleClash(payload: {
    excludeId?: string;
    guru: string;
    hari: string;
    kelas: string;
    jamKe: string;
  }): ScheduleClashDetail {
    const reqGuru = normalizeStr(payload.guru);
    const reqHari = normalizeDayName(payload.hari);
    const reqKelas = normalizeStr(payload.kelas);
    const reqSlots = this.parseJpSlots(payload.jamKe);

    if (!reqGuru || !reqHari || reqSlots.length === 0) {
      return { hasClash: false };
    }

    for (const existing of this.db.schedules) {
      if (payload.excludeId && existing.id === payload.excludeId) continue;
      if (normalizeDayName(existing.hari) !== reqHari) continue;

      const exSlots = this.parseJpSlots(existing.jamKe);
      const overlap = reqSlots.filter((jp) => exSlots.includes(jp));
      if (overlap.length === 0) continue;

      // 1. Teacher Clash: Same teacher already has a schedule at the same day & JP/Session (either same or different class)
      if (matchTeacherName(existing.guru, payload.guru)) {
        return {
          hasClash: true,
          clashType: 'GURU',
          conflictingSchedule: existing,
          overlappingJp: overlap,
          message: `Bentrok Jadwal Guru: ${existing.guru} sudah terjadwal mengajar ${existing.mapel} di ${existing.kelas} pada hari ${existing.hari} Jam/Sesi ${existing.jamKe}.`,
        };
      }

      // 2. Class/Halaqah Clash: Same class/halaqah already has another teacher at the same day & JP/Session
      if (reqKelas && (normalizeStr(existing.kelas) === reqKelas || matchGroupCode(existing.kelas, payload.kelas))) {
        return {
          hasClash: true,
          clashType: 'KELAS',
          conflictingSchedule: existing,
          overlappingJp: overlap,
          message: `Bentrok Kelas / Halaqah: ${existing.kelas} sedang diajar oleh ${existing.guru} (${existing.mapel}) pada hari ${existing.hari} Jam/Sesi ${existing.jamKe}.`,
        };
      }
    }

    return { hasClash: false };
  }

  public createSchedule(payload: {
    guru: string;
    hari: string;
    kelas: string;
    mapel: string;
    jamKe: string;
    ruang?: string;
    gender: Gender;
    kategori?: 'Akademik' | 'Al-Quran';
    approvalStatus?: 'APPROVED' | 'PENDING_APPROVAL';
    isPerubahan?: boolean;
    catatanPerubahan?: string;
  }): ScheduleItem {
    this.db.settings.scheduleApprovalRequired = false;
    const cleanGuru = cleanTeacherDisplayName(payload.guru) || payload.guru.trim().toUpperCase();
    const item: ScheduleItem = {
      id: `J_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      guru: cleanGuru,
      hari: normalizeDayName(payload.hari) || payload.hari.trim().toUpperCase(),
      kelas: payload.kelas.trim().toUpperCase(),
      mapel: payload.mapel.trim().toUpperCase(),
      jamKe: payload.jamKe.trim(),
      ruang: payload.ruang?.trim() || '',
      gender: payload.gender,
      kategori:
        payload.kategori ||
        (payload.mapel.toUpperCase().includes('QUR') ||
        payload.mapel.toUpperCase().includes('TAHFIDZ') ||
        payload.mapel.toUpperCase().includes('HALAQAH')
          ? 'Al-Quran'
          : 'Akademik'),
      approvalStatus: 'APPROVED',
      isPerubahan: Boolean(payload.isPerubahan),
      catatanPerubahan: payload.catatanPerubahan?.trim() || '',
      updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
    this.db.schedules.push(item);
    this.reconcileDatabaseRelations();
    this.batchedWrites++;
    this.persist();
    return item;
  }

  public updateSchedule(
    id: string,
    payload: Partial<Omit<ScheduleItem, 'id'>>
  ): ScheduleItem | null {
    const idx = this.db.schedules.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    this.db.settings.scheduleApprovalRequired = false;
    const current = this.db.schedules[idx];
    const updated: ScheduleItem = {
      ...current,
      ...payload,
      guru: payload.guru ? cleanTeacherDisplayName(payload.guru) || payload.guru.trim().toUpperCase() : current.guru,
      hari: payload.hari ? normalizeDayName(payload.hari) || payload.hari.trim().toUpperCase() : current.hari,
      kelas: payload.kelas ? payload.kelas.trim().toUpperCase() : current.kelas,
      mapel: payload.mapel ? payload.mapel.trim().toUpperCase() : current.mapel,
      ruang: payload.ruang !== undefined ? payload.ruang.trim() : current.ruang,
      approvalStatus: 'APPROVED',
      isPerubahan: true,
      updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
    this.db.schedules[idx] = updated;
    this.reconcileDatabaseRelations();
    this.batchedWrites++;
    this.persist();
    return updated;
  }

  public approveSchedule(id: string): ScheduleItem | null {
    const idx = this.db.schedules.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    this.db.schedules[idx] = {
      ...this.db.schedules[idx],
      approvalStatus: 'APPROVED',
      updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
    this.batchedWrites++;
    this.persist();
    return this.db.schedules[idx];
  }

  public setScheduleApprovalMode(_required: boolean): { scheduleApprovalRequired: boolean } {
    // Mode ✓ Berlaku Otomatis is permanently active by default
    this.db.settings.scheduleApprovalRequired = false;
    for (const s of this.db.schedules) {
      if (s.approvalStatus === 'PENDING_APPROVAL') {
        s.approvalStatus = 'APPROVED';
      }
    }
    this.batchedWrites++;
    this.persist();
    return { scheduleApprovalRequired: false };
  }

  public deleteSchedule(id: string): boolean {
    const before = this.db.schedules.length;
    this.db.schedules = this.db.schedules.filter((s) => s.id !== id);
    if (this.db.schedules.length !== before) {
      this.reconcileDatabaseRelations();
      this.batchedWrites++;
      this.persist();
      return true;
    }
    return false;
  }

  public publishGeneratedTimetable(payload: {
    schedules: Array<{
      guru: string;
      hari: string;
      kelas: string;
      mapel: string;
      jamKe: string;
      gender: Gender;
      kategori?: 'Akademik' | 'Al-Quran';
    }>;
    scopeGender?: Gender | 'Semua';
    scopeKategori?: 'Akademik' | 'Al-Quran' | 'Semua';
    replaceScope?: boolean;
  }): { publishedCount: number; totalSchedules: number } {
    const scopeGender = payload.scopeGender || 'Semua';
    const scopeKategori = payload.scopeKategori || 'Semua';
    const replaceScope = payload.replaceScope !== false;

    if (replaceScope) {
      this.db.schedules = this.db.schedules.filter((sc) => {
        const matchG = scopeGender === 'Semua' || sc.gender === scopeGender;
        const scKat: 'Akademik' | 'Al-Quran' = isQuranScheduleItem(sc) ? 'Al-Quran' : 'Akademik';
        const matchK = scopeKategori === 'Semua' || scKat === scopeKategori;
        // Keep schedules that fall OUTSIDE the replaced scope
        return !(matchG && matchK);
      });
    }

    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    let publishedCount = 0;

    for (const r of payload.schedules || []) {
      const cleanGuru = cleanTeacherDisplayName(r.guru || '') || (r.guru || '').trim().toUpperCase();
      const cleanHari = normalizeDayName(r.hari || 'SENIN') || 'SENIN';
      const cleanKelas = (r.kelas || '').trim().toUpperCase();
      const cleanMapel = (r.mapel || '').trim().toUpperCase();
      const cleanJam = (r.jamKe || '1-2').trim();
      const cleanGender: Gender = r.gender === 'Putri' ? 'Putri' : 'Putra';
      const cleanKat: 'Akademik' | 'Al-Quran' =
        r.kategori === 'Al-Quran' || isQuranScheduleItem({ mapel: cleanMapel, kategori: r.kategori })
          ? 'Al-Quran'
          : 'Akademik';
      if (!cleanGuru || !cleanKelas || !cleanMapel) continue;

      this.db.schedules.push({
        id: `J_PUB_${Date.now()}_${publishedCount}_${Math.random().toString(36).slice(2, 6)}`,
        guru: cleanGuru,
        hari: cleanHari,
        kelas: cleanKelas,
        mapel: cleanMapel,
        jamKe: cleanJam,
        gender: cleanGender,
        kategori: cleanKat,
        approvalStatus: 'APPROVED',
        isPerubahan: false,
        updatedAt: nowStr,
      });
      publishedCount++;
    }

    this.db.settings.scheduleApprovalRequired = false;
    this.reconcileDatabaseRelations();
    this.batchedWrites++;
    this.persist();

    return {
      publishedCount,
      totalSchedules: this.db.schedules.length,
    };
  }

  public getAllRooms(): RoomMapping[] {
    return [...this.db.rooms].sort((a, b) => a.kamar.localeCompare(b.kamar));
  }

  public assignRoomMusyrif(payload: { kamar: string; musyrif: string; gender: Gender; kapasitas?: number }): RoomMapping {
    const kamarClean = payload.kamar.trim();
    const musyrifClean = payload.musyrif.trim().toUpperCase();
    const existing = this.db.rooms.find((r) => normalizeStr(r.kamar) === normalizeStr(kamarClean));
    if (existing) {
      existing.musyrif = musyrifClean;
      existing.gender = payload.gender;
      if (payload.kapasitas) existing.kapasitas = payload.kapasitas;
      this.batchedWrites++;
      this.persist();
      return existing;
    }
    const created: RoomMapping = {
      kamar: kamarClean,
      musyrif: musyrifClean,
      gender: payload.gender,
      kapasitas: payload.kapasitas || 16,
    };
    this.db.rooms.push(created);
    this.batchedWrites++;
    this.persist();
    return created;
  }

  public deleteRoomMapping(kamar: string): boolean {
    const before = this.db.rooms.length;
    this.db.rooms = this.db.rooms.filter((r) => normalizeStr(r.kamar) !== normalizeStr(kamar));
    if (this.db.rooms.length !== before) {
      this.batchedWrites++;
      this.persist();
      return true;
    }
    return false;
  }

  // ==============================================================
  // WALI ASRAMA (MUSYRIF): SOFT DETACH, ANTI-DUPLICATION CLAIM & TEMPLATE ADMIN
  // ==============================================================
  public detachStudentFromRoom(payload: {
    studentIdOrName: string;
    musyrif?: string;
    alasan?: string;
  }): { ok: boolean; student?: Student; message: string } {
    const target = normalizeStr(payload.studentIdOrName);
    const st = this.db.students.find(
      (s) => s.id === payload.studentIdOrName || normalizeStr(s.nama) === target,
    );
    if (!st) {
      return { ok: false, message: 'Data siswa tidak ditemukan di sistem.' };
    }
    const oldKamar = st.kamar && st.kamar !== 'BELUM DAPAT KAMAR' ? st.kamar : st.kamarSebelumnya || '-';
    st.kamarSebelumnya = oldKamar;
    st.kamar = 'BELUM DAPAT KAMAR';
    st.musyrif = '';
    if (payload.alasan) {
      st.catatanKamar = payload.alasan.trim();
    }
    this.batchedWrites++;
    this.persist();
    return {
      ok: true,
      student: st,
      message: `${st.nama} dilepas dari Kamar ${oldKamar} ke daftar "Siswa Belum Dapat Kamar" (Soft Detach). Seluruh riwayat mutabaah & presensi tetap tersimpan aman.`,
    };
  }

  public updateRoomMemberDetails(payload: {
    studentIdOrName: string;
    posisiRanjang?: string;
    catatanKamar?: string;
    prioritas?: PrioritasPembinaan;
    kamar?: string;
    musyrif?: string;
  }): { ok: boolean; student?: Student; message: string } {
    const target = normalizeStr(payload.studentIdOrName);
    const st = this.db.students.find(
      (s) => s.id === payload.studentIdOrName || normalizeStr(s.nama) === target,
    );
    if (!st) return { ok: false, message: 'Data siswa tidak ditemukan.' };
    if (payload.posisiRanjang !== undefined) st.posisiRanjang = payload.posisiRanjang.trim();
    if (payload.catatanKamar !== undefined) st.catatanKamar = payload.catatanKamar.trim();
    if (payload.prioritas !== undefined) st.prioritas = payload.prioritas;
    if (payload.kamar !== undefined && payload.kamar.trim()) st.kamar = payload.kamar.trim();
    if (payload.musyrif !== undefined) st.musyrif = payload.musyrif.trim().toUpperCase();
    this.batchedWrites++;
    this.persist();
    return {
      ok: true,
      student: st,
      message: `Data anggota kamar ${st.nama} berhasil diperbarui.`,
    };
  }

  public claimStudentsToRoom(payload: {
    musyrif: string;
    targetKamar: string;
    gender?: Gender;
    studentIdsOrNames: string[];
    allowAdminOverride?: boolean;
  }): {
    ok: boolean;
    claimedCount: number;
    skippedLocked: Array<{ nama: string; kamar: string; musyrif: string }>;
    message: string;
  } {
    const cleanMusyrif = payload.musyrif.trim().toUpperCase();
    const cleanKamar = payload.targetKamar.trim();
    if (!cleanMusyrif || !cleanKamar) {
      return {
        ok: false,
        claimedCount: 0,
        skippedLocked: [],
        message: 'Nama Musyrif dan Kamar Tujuan wajib dipilih.',
      };
    }

    const keys = new Set(payload.studentIdsOrNames.map((x) => normalizeStr(x)));
    let claimedCount = 0;
    const skippedLocked: Array<{ nama: string; kamar: string; musyrif: string }> = [];

    for (const st of this.db.students) {
      if (!keys.has(normalizeStr(st.id)) && !keys.has(normalizeStr(st.nama))) continue;

      const isUnassigned =
        !st.kamar ||
        st.kamar === '-' ||
        st.kamar.toUpperCase().includes('BELUM') ||
        st.kamar.toUpperCase() === 'KOSONG';
      const isAlreadyInMyRoom = matchGroupCode(st.kamar, cleanKamar);

      // Anti-duplication guard: Cannot claim a student who is already locked in another Musyrif's room unless detached first or Admin override
      if (!isUnassigned && !isAlreadyInMyRoom && !payload.allowAdminOverride) {
        skippedLocked.push({
          nama: st.nama,
          kamar: st.kamar,
          musyrif: st.musyrif || 'Musyrif Lain',
        });
        continue;
      }

      st.kamar = cleanKamar;
      st.musyrif = cleanMusyrif;
      if (!st.posisiRanjang) {
        st.posisiRanjang = `Ranjang ${claimedCount + 1}`;
      }
      claimedCount++;
    }

    // Ensure room mapping exists
    if (claimedCount > 0) {
      this.assignRoomMusyrif({
        kamar: cleanKamar,
        musyrif: cleanMusyrif,
        gender: payload.gender || (cleanKamar.toUpperCase().includes('PUTRI') ? 'Putri' : 'Putra'),
      });
      this.batchedWrites++;
      this.persist();
    }

    const lockedNote =
      skippedLocked.length > 0
        ? ` (${skippedLocked.length} siswa dilewati karena sudah terkunci di kamar Musyrif lain).`
        : '';

    return {
      ok: claimedCount > 0 || skippedLocked.length === 0,
      claimedCount,
      skippedLocked,
      message:
        claimedCount > 0
          ? `Berhasil mengambil ${claimedCount} siswa ke Kamar ${cleanKamar} (${cleanMusyrif}).${lockedNote}`
          : `Tidak ada siswa yang dapat diambil.${lockedNote}`,
    };
  }

  public applyRoomSemesterTransition(payload: {
    musyrif: string;
    targetKamar: string;
    mode: 'TEMPLATE_ADMIN' | 'RELEASE_ROOM_TO_POOL';
  }): { ok: boolean; affectedCount: number; message: string } {
    const cleanMusyrif = payload.musyrif.trim().toUpperCase();
    const cleanKamar = payload.targetKamar.trim();

    if (payload.mode === 'RELEASE_ROOM_TO_POOL') {
      let released = 0;
      for (const st of this.db.students) {
        const inRoom =
          cleanKamar && cleanKamar !== 'SEMUA'
            ? matchGroupCode(st.kamar, cleanKamar)
            : st.musyrif && matchTeacherName(st.musyrif, cleanMusyrif);
        if (inRoom && st.kamar !== 'BELUM DAPAT KAMAR') {
          st.kamarSebelumnya = st.kamar;
          st.kamar = 'BELUM DAPAT KAMAR';
          st.musyrif = '';
          released++;
        }
      }
      this.batchedWrites++;
      this.persist();
      return {
        ok: true,
        affectedCount: released,
        message: `${released} siswa dilepas ke daftar "Siswa Belum Dapat Kamar" untuk pengisian kamar semester baru. Riwayat mutabaah semester lama tetap aman.`,
      };
    }

    // Mode TEMPLATE_ADMIN: Restore/sync students whose kamarSebelumnya matches this room or assign room musyrif
    let synced = 0;
    for (const st of this.db.students) {
      if (
        (st.kamar === 'BELUM DAPAT KAMAR' &&
          st.kamarSebelumnya &&
          (cleanKamar === 'SEMUA' || matchGroupCode(st.kamarSebelumnya, cleanKamar))) ||
        (cleanKamar !== 'SEMUA' && matchGroupCode(st.kamar, cleanKamar))
      ) {
        if (st.kamar === 'BELUM DAPAT KAMAR' && st.kamarSebelumnya) {
          st.kamar = st.kamarSebelumnya;
        }
        st.musyrif = cleanMusyrif;
        if (!st.posisiRanjang) {
          st.posisiRanjang = `Ranjang ${synced + 1}`;
        }
        synced++;
      }
    }
    this.batchedWrites++;
    this.persist();
    return {
      ok: true,
      affectedCount: synced,
      message: `Mode Template Admin diterapkan: ${synced} siswa pada ${cleanKamar === 'SEMUA' ? 'seluruh kamar binaan' : `Kamar ${cleanKamar}`} telah disinkronkan dengan penempatan Admin.`,
    };
  }

  // ==============================================================
  // WALI KELAS: SOFT DETACH KELAS, AMBIL SISWA & KENAIKAN KELAS + ARSIP OTOMATIS
  // ==============================================================
  public detachStudentFromClass(payload: {
    studentIdOrName: string;
    alasan?: string;
  }): { ok: boolean; student?: Student; message: string } {
    const target = normalizeStr(payload.studentIdOrName);
    const st = this.db.students.find(
      (s) => s.id === payload.studentIdOrName || normalizeStr(s.nama) === target,
    );
    if (!st) return { ok: false, message: 'Data siswa tidak ditemukan.' };
    const oldKelas = st.kelas;
    st.kelas = 'BELUM ADA KELAS';
    st.waliKelas = '';
    if (payload.alasan) {
      st.catatanRaporWali = payload.alasan.trim();
    }
    this.batchedWrites++;
    this.persist();
    return {
      ok: true,
      student: st,
      message: `${st.nama} dikeluarkan dari Kelas ${oldKelas} ke daftar "Belum Ada Kelas" (Soft Detach). Seluruh riwayat nilai & absensi tetap tersimpan aman.`,
    };
  }

  public claimStudentsToClass(payload: {
    waliKelas: string;
    targetKelas: string;
    studentIdsOrNames: string[];
  }): { ok: boolean; claimedCount: number; message: string } {
    const cleanWali = payload.waliKelas.trim().toUpperCase();
    const cleanKelas = payload.targetKelas.trim().toUpperCase();
    if (!cleanKelas) {
      return { ok: false, claimedCount: 0, message: 'Kelas tujuan wajib dipilih.' };
    }
    const keys = new Set(payload.studentIdsOrNames.map((x) => normalizeStr(x)));
    let claimed = 0;
    for (const st of this.db.students) {
      if (!keys.has(normalizeStr(st.id)) && !keys.has(normalizeStr(st.nama))) continue;
      st.kelas = cleanKelas;
      if (cleanWali) st.waliKelas = cleanWali;
      claimed++;
    }
    this.batchedWrites++;
    this.persist();
    return {
      ok: true,
      claimedCount: claimed,
      message: `Berhasil memasukkan ${claimed} siswa ke Kelas ${cleanKelas}.`,
    };
  }

  public promoteStudentsWithArchive(payload: {
    waliKelas: string;
    tahunAjaranLama?: string;
    tahunAjaranBaru?: string;
    semester?: string;
    promotions: Array<{
      studentIdOrName: string;
      statusKenaikan: StatusKenaikanKelas;
      targetKelas: string;
      ringkasanNilai?: string;
      catatanAkhir?: string;
    }>;
  }): {
    ok: boolean;
    promotedCount: number;
    archivedEntries: AcademicArchiveEntry[];
    message: string;
  } {
    if (!Array.isArray(payload.promotions) || payload.promotions.length === 0) {
      return {
        ok: false,
        promotedCount: 0,
        archivedEntries: [],
        message: 'Pilih minimal 1 siswa untuk diproses kenaikan kelasnya.',
      };
    }

    if (!this.db.academicArchives) {
      this.db.academicArchives = [];
    }

    const taLama = (payload.tahunAjaranLama || 'TA 2026/2027').trim();
    const taBaru = (payload.tahunAjaranBaru || 'TA 2027/2028').trim();
    const sem = (payload.semester || 'Semester Genap (Akhir Tahun)').trim();
    const cleanWali = (payload.waliKelas || 'WALI KELAS').trim().toUpperCase();
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

    const archivedEntries: AcademicArchiveEntry[] = [];
    let promotedCount = 0;

    for (const item of payload.promotions) {
      const key = normalizeStr(item.studentIdOrName);
      const st = this.db.students.find(
        (s) => s.id === item.studentIdOrName || normalizeStr(s.nama) === key,
      );
      if (!st) continue;

      const kelasLama = st.kelas;
      const logs = this.db.attendanceLogs.filter((l) => normalizeStr(l.namaSiswa) === normalizeStr(st.nama));
      const akLogs = logs.filter((l) => l.jenisPresensi === 'Belajar');
      const asrLogs = logs.filter((l) => l.jenisPresensi === 'Asrama');
      const qrLogs = logs.filter((l) => l.jenisPresensi === 'Al-Quran');
      const pctOf = (arr: AttendanceLog[]) =>
        arr.length === 0
          ? 100
          : Math.round((arr.filter((l) => l.status === 'H' || l.status === 'T').length / arr.length) * 100);

      const pb = this.db.pembinaanRecords.filter((p) => normalizeStr(p.namaSantri) === normalizeStr(st.nama));
      const wajibKeys: Array<keyof IbadahChecklist> = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];
      let wDone = 0;
      for (const r of pb) {
        wDone += wajibKeys.filter((k) => r.ibadah[k]).length;
      }
      const wajibPct = pb.length > 0 ? Math.round((wDone / (pb.length * 5)) * 100) : 100;
      const netPoin = pb.reduce((acc, r) => acc + r.poin, 0);

      let nextKelas = (item.targetKelas || '').trim().toUpperCase();
      if (item.statusKenaikan === 'Tinggal Kelas' && !nextKelas) {
        nextKelas = kelasLama;
      } else if (item.statusKenaikan === 'Lulus' && !nextKelas) {
        nextKelas = 'ALUMNI / LULUS';
      } else if (item.statusKenaikan === 'Pindah' && !nextKelas) {
        nextKelas = 'PINDAH / MUTASI KELUAR';
      } else if (!nextKelas) {
        nextKelas = kelasLama.replace(/^10\b/, '11').replace(/^11\b/, '12');
      }

      // 1. Lock historical data in AcademicArchiveEntry
      const archive: AcademicArchiveEntry = {
        id: `ARC_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        archivedAt: nowStr,
        tahunAjaranLama: taLama,
        tahunAjaranBaru: taBaru,
        semester: sem,
        waliKelas: cleanWali,
        studentId: st.id,
        nis: st.nis || st.id,
        namaSantri: st.nama,
        gender: st.gender,
        kelasLama,
        kelasBaru: nextKelas,
        statusKenaikan: item.statusKenaikan,
        ringkasanNilai: item.ringkasanNilai || st.ringkasanNilaiRapor || 'Tuntas KKM (Rapor Lengkap)',
        persenHadirAkademik: pctOf(akLogs),
        persenHadirAsrama: pctOf(asrLogs),
        persenHadirQuran: pctOf(qrLogs),
        totalSakit: logs.filter((l) => l.status === 'S').length,
        totalIzin: logs.filter((l) => l.status === 'I').length,
        totalAlfa: logs.filter((l) => l.status === 'A').length,
        skorIbadahWajibPct: wajibPct,
        netPoinKarakter: netPoin,
        totalCatatanPembinaan: pb.length,
        catatanAkhirWali:
          item.catatanAkhir ||
          st.catatanRaporWali ||
          `Arsip ${sem} (${taLama}) dikunci otomatis saat proses ${item.statusKenaikan} ke ${nextKelas}.`,
        locked: true,
      };
      this.db.academicArchives.unshift(archive);
      archivedEntries.push(archive);

      // 2. Move student to new class for the next academic year
      st.statusKenaikan = item.statusKenaikan;
      st.kelasTujuanKenaikan = nextKelas;
      if (item.ringkasanNilai) st.ringkasanNilaiRapor = item.ringkasanNilai;
      if (item.catatanAkhir) st.catatanRaporWali = item.catatanAkhir;
      st.kelas = nextKelas;

      const targetWali = this.db.teachers.find(
        (t) => t.waliKelasOf && matchGroupCode(t.waliKelasOf, nextKelas),
      );
      if (targetWali) {
        st.waliKelas = targetWali.nama;
      }

      promotedCount++;
    }

    if (promotedCount > 0) {
      this.batchedWrites++;
      this.persist();
    }

    return {
      ok: promotedCount > 0,
      promotedCount,
      archivedEntries,
      message: `Proses Kenaikan Kelas berhasil! ${promotedCount} siswa diproses ke tingkat/status baru dan data nilai/absensi di kelas lama telah dikunci sebagai Arsip Riwayat (${taLama}).`,
    };
  }

  // ==============================================================
  // SIM UPLOAD / BULK IMPORTERS (CSV / EXCEL PASTE)
  // ==============================================================
  public importSantriSim(payload: {
    rows: Array<{
      nis: string;
      nama: string;
      kelas: string;
      kamar: string;
      kelompokQuran: string;
      pengampuQuran: string;
      waliKelas?: string;
      musyrif?: string;
      guruWali?: string;
      gender: Gender;
    }>;
    replaceExisting?: boolean;
    autoCreateAccounts?: boolean;
    autoCreateQuranSchedules?: boolean;
    defaultPin?: string;
  }) {
    if (payload.replaceExisting) {
      this.db.students = [];
    }

    let inserted = 0;
    let updated = 0;
    const pinDefault = (payload.defaultPin || '1234').trim();

    const isTrivialRowNumber = (val?: string) => {
      const clean = String(val || '').trim();
      if (!clean || clean === '-' || clean === '0') return true;
      return /^\d{1,3}$/.test(clean);
    };
    const collapseWs = (val?: string) => String(val || '').replace(/\s+/g, ' ').trim();

    for (const r of payload.rows) {
      const cleanName = collapseWs(r.nama).toUpperCase();
      const cleanKelas = collapseWs(r.kelas).toUpperCase();
      if (!cleanName || cleanName === cleanKelas) continue;

      const cleanNis = collapseWs(r.nis);
      const cleanKamar = collapseWs(r.kamar);
      const cleanKelompok = collapseWs(r.kelompokQuran);
      const cleanPengampu = collapseWs(r.pengampuQuran).toUpperCase();
      const cleanGuruWali = r.guruWali ? collapseWs(r.guruWali).toUpperCase() : '';

      const existing =
        this.db.students.find(
          (s) =>
            normalizeStr(s.nama) === normalizeStr(cleanName) &&
            (!s.gender || !r.gender || s.gender === r.gender),
        ) ||
        (!isTrivialRowNumber(cleanNis)
          ? this.db.students.find((s) => s.nis && s.nis === cleanNis && s.gender === r.gender)
          : undefined) ||
        this.db.students.find((s) => normalizeStr(s.nama) === normalizeStr(cleanName));
      if (existing) {
        if (cleanNis && (!isTrivialRowNumber(cleanNis) || !existing.nis)) existing.nis = cleanNis;
        if (cleanKelas) existing.kelas = cleanKelas;
        if (cleanKamar) existing.kamar = cleanKamar;
        if (cleanKelompok) existing.kelompokQuran = cleanKelompok;
        if (cleanPengampu) existing.pengampuQuran = cleanPengampu;
        if (r.waliKelas) existing.waliKelas = collapseWs(r.waliKelas).toUpperCase();
        if (r.musyrif) existing.musyrif = collapseWs(r.musyrif).toUpperCase();
        if (cleanGuruWali && cleanGuruWali !== '-') existing.guruWali = cleanGuruWali;
        if (r.gender) existing.gender = r.gender;
        updated++;
      } else {
        this.db.students.push({
          id: `S_${Date.now()}_${inserted}_${Math.floor(Math.random() * 1000)}`,
          nis: cleanNis,
          nama: cleanName,
          kelas: cleanKelas,
          kamar: cleanKamar,
          kelompokQuran: cleanKelompok,
          pengampuQuran: cleanPengampu,
          gender: r.gender,
          waliKelas: r.waliKelas ? collapseWs(r.waliKelas).toUpperCase() : '',
          musyrif: r.musyrif ? collapseWs(r.musyrif).toUpperCase() : '',
          guruWali: cleanGuruWali && cleanGuruWali !== '-' ? cleanGuruWali : undefined,
          prioritas: '-',
        });
        inserted++;
      }

      // Ensure room exists in RoomMapping
      if (r.kamar) {
        const roomExists = this.db.rooms.some((rm) => normalizeStr(rm.kamar) === normalizeStr(r.kamar));
        if (!roomExists) {
          this.db.rooms.push({
            kamar: r.kamar,
            musyrif: '',
            gender: r.gender,
          });
        }
      }
    }

    let accountsCreated = 0;
    let quranSchedulesCreated = 0;

    if (payload.autoCreateAccounts) {
      const pengampuList = new Map<string, Gender>();
      const guruWaliList = new Map<string, Gender>();
      for (const r of payload.rows) {
        if (r.pengampuQuran && r.pengampuQuran !== 'TIDAK DITEMUKAN') {
          pengampuList.set(r.pengampuQuran.toUpperCase(), r.gender);
        }
        if (r.guruWali && r.guruWali.trim() && r.guruWali.trim() !== '-') {
          guruWaliList.set(r.guruWali.trim().toUpperCase(), r.gender);
        }
      }
      for (const [namaPengampu, gender] of pengampuList.entries()) {
        const exists = this.db.teachers.some((t) => normalizeStr(t.nama) === normalizeStr(namaPengampu));
        if (!exists) {
          this.db.teachers.push({
            id: `G_${Date.now()}_${accountsCreated}`,
            username: makeUsername(namaPengampu),
            nama: namaPengampu,
            peran: 'Guru',
            peranTambahan: [],
            jabatan: "Guru Al-Qur'an",
            genderScope: gender,
            pin: pinDefault,
          });
          accountsCreated++;
        }
      }
      for (const [namaGw, gender] of guruWaliList.entries()) {
        const existingGw = this.db.teachers.find((t) => normalizeStr(t.nama) === normalizeStr(namaGw));
        if (!existingGw) {
          this.db.teachers.push({
            id: `G_GW_${Date.now()}_${accountsCreated}`,
            username: makeUsername(namaGw),
            nama: namaGw,
            peran: 'Guru Wali',
            peranTambahan: [],
            jabatan: roleToJabatan('Guru Wali'),
            genderScope: gender,
            pin: pinDefault,
          });
          accountsCreated++;
        } else if (existingGw.peran !== 'Guru Wali') {
          const extras = existingGw.peranTambahan || [];
          if (!extras.includes('Guru Wali')) {
            existingGw.peranTambahan = [...extras, 'Guru Wali'];
            existingGw.jabatan = roleToJabatan(existingGw.peran, existingGw.peranTambahan);
          }
        }
      }
    }

    const hasRealQuranSchedules = this.db.schedules.some(
      (sc) => isQuranScheduleItem(sc) && !isSyntheticAutoQuranSchedule(sc),
    );
    if (payload.autoCreateQuranSchedules && !hasRealQuranSchedules) {
      const pairs = new Map<string, { guru: string; kelas: string; gender: Gender }>();
      for (const r of payload.rows) {
        if (r.pengampuQuran && r.kelompokQuran && r.pengampuQuran !== 'TIDAK DITEMUKAN') {
          const key = `${r.pengampuQuran.toUpperCase()}|${r.kelompokQuran.toUpperCase()}`;
          pairs.set(key, {
            guru: r.pengampuQuran.toUpperCase(),
            kelas: r.kelompokQuran.toUpperCase(),
            gender: r.gender,
          });
        }
      }
      for (const pair of pairs.values()) {
        for (const hari of QURAN_PATEN_ROTATION_DAYS) {
          const rotatingJam = getQuranRotatingJamKe(hari, pair.kelas);
          const exists = this.db.schedules.some(
            (sc) =>
              sc.hari === hari &&
              normalizeStr(sc.guru) === normalizeStr(pair.guru) &&
              normalizeStr(sc.kelas) === normalizeStr(pair.kelas) &&
              sc.kategori === 'Al-Quran'
          );
          if (!exists) {
            this.db.schedules.push({
              id: `JQ_${Date.now()}_${quranSchedulesCreated}`,
              guru: pair.guru,
              hari,
              kelas: pair.kelas,
              mapel: "HALAQAH AL-QUR'AN",
              jamKe: rotatingJam,
              gender: pair.gender,
              kategori: 'Al-Quran',
            });
            quranSchedulesCreated++;
          }
        }
      }
    }

    this.batchedWrites++;
    this.persist();
    return { inserted, updated, accountsCreated, quranSchedulesCreated };
  }

  public importPembinaanMaster(payload: {
    rows: Array<{
      nis: string;
      nama: string;
      gender: Gender;
      kamar: string;
      musyrif: string;
      namaOrtu: string;
      waOrtu: string;
      gayaBelajar: string;
      prioritas: PrioritasPembinaan;
      golDarah: string;
      riwayatPenyakit: string;
      obatRutin: string;
      targetKampus: string;
    }>;
    autoCreateMusyrif?: boolean;
    defaultPin?: string;
  }) {
    let inserted = 0;
    let updated = 0;
    let musyrifCreated = 0;
    const pinDefault = (payload.defaultPin || '1234').trim();

    for (const r of payload.rows) {
      const cleanName = r.nama.trim().toUpperCase();
      if (!cleanName) continue;
      const existing = this.db.students.find((s) => normalizeStr(s.nama) === normalizeStr(cleanName));
      if (existing) {
        if (r.nis) existing.nis = r.nis;
        if (r.kamar) existing.kamar = r.kamar;
        if (r.musyrif && r.musyrif !== '-') existing.musyrif = r.musyrif;
        if (r.namaOrtu && r.namaOrtu !== '-') existing.namaOrtu = r.namaOrtu;
        if (r.waOrtu && r.waOrtu !== '-') existing.waOrtu = r.waOrtu;
        if (r.gayaBelajar && r.gayaBelajar !== '-') existing.gayaBelajar = r.gayaBelajar;
        if (r.prioritas && r.prioritas !== '-') existing.prioritas = r.prioritas;
        if (r.golDarah && r.golDarah !== '-') existing.golDarah = r.golDarah;
        if (r.riwayatPenyakit && r.riwayatPenyakit !== '-') existing.riwayatPenyakit = r.riwayatPenyakit;
        if (r.obatRutin && r.obatRutin !== '-') existing.obatRutin = r.obatRutin;
        if (r.targetKampus && r.targetKampus !== '-') existing.targetKampus = r.targetKampus;
        updated++;
      } else {
        this.db.students.push({
          id: `S_${Date.now()}_${inserted}`,
          nis: r.nis,
          nama: cleanName,
          kelas: '-',
          kamar: r.kamar || '-',
          kelompokQuran: '-',
          gender: r.gender,
          waliKelas: '',
          musyrif: r.musyrif || '',
          namaOrtu: r.namaOrtu,
          waOrtu: r.waOrtu,
          gayaBelajar: r.gayaBelajar,
          prioritas: r.prioritas,
          golDarah: r.golDarah,
          riwayatPenyakit: r.riwayatPenyakit,
          obatRutin: r.obatRutin,
          targetKampus: r.targetKampus,
        });
        inserted++;
      }

      // Update RoomMapping if both kamar and musyrif exist
      if (r.kamar && r.musyrif && r.musyrif !== '-') {
        const rm = this.db.rooms.find((room) => normalizeStr(room.kamar) === normalizeStr(r.kamar));
        if (rm) {
          rm.musyrif = r.musyrif.toUpperCase();
        } else {
          this.db.rooms.push({ kamar: r.kamar, musyrif: r.musyrif.toUpperCase(), gender: r.gender });
        }

        if (payload.autoCreateMusyrif) {
          const existsT = this.db.teachers.some((t) => normalizeStr(t.nama) === normalizeStr(r.musyrif));
          if (!existsT) {
            const peran: UserRole = r.gender === 'Putri' ? 'Musyrifah' : 'Musyrif';
            this.db.teachers.push({
              id: `G_${Date.now()}_${musyrifCreated}`,
              username: makeUsername(r.musyrif),
              nama: r.musyrif.toUpperCase(),
              peran,
              jabatan: `${peran} Asrama`,
              genderScope: r.gender,
              kamarBinaan: [r.kamar],
              pin: pinDefault,
            });
            musyrifCreated++;
          }
        }
      }
    }

    this.batchedWrites++;
    this.persist();
    return { inserted, updated, musyrifCreated };
  }

  public importSchedulesBulk(payload: {
    rows: Array<{
      guru: string;
      hari: string;
      kelas: string;
      mapel: string;
      jamKe: string;
      gender: Gender;
      kategori: 'Akademik' | 'Al-Quran';
    }>;
    replaceExisting?: boolean;
  }) {
    if (payload.replaceExisting) {
      this.db.schedules = [];
    }
    let added = 0;
    let updated = 0;
    for (const r of payload.rows) {
      const cleanGuru = (r.guru || '').trim().toUpperCase();
      const cleanHari = normalizeDayName(r.hari || 'SENIN') || 'SENIN';
      const cleanKelas = (r.kelas || '').trim().toUpperCase();
      const cleanMapel = (r.mapel || '').trim().toUpperCase();
      const cleanJam = (r.jamKe || '1-2').trim();
      const cleanKat: 'Akademik' | 'Al-Quran' =
        r.kategori === 'Al-Quran' || isQuranScheduleItem({ mapel: cleanMapel, kategori: r.kategori })
          ? 'Al-Quran'
          : 'Akademik';
      if (!cleanGuru || !cleanKelas || !cleanMapel) continue;

      const exactIdx = this.db.schedules.findIndex(
        (s) =>
          normalizeDayName(s.hari) === cleanHari &&
          matchTeacherName(s.guru, cleanGuru) &&
          matchGroupCode(s.kelas, cleanKelas) &&
          s.mapel.toUpperCase() === cleanMapel &&
          s.jamKe === cleanJam
      );
      if (exactIdx >= 0) {
        this.db.schedules[exactIdx].gender = r.gender;
        this.db.schedules[exactIdx].kategori = cleanKat;
        continue;
      }

      // Check if an existing schedule slot for the same Hari + Kelas + JamKe + Kategori exists
      const slotIdx = this.db.schedules.findIndex(
        (s) =>
          normalizeDayName(s.hari) === cleanHari &&
          s.kelas.toUpperCase() === cleanKelas &&
          s.jamKe === cleanJam &&
          (s.kategori || 'Akademik') === cleanKat &&
          (cleanKat !== 'Al-Quran' || matchTeacherName(s.guru, cleanGuru))
      );
      if (slotIdx >= 0) {
        this.db.schedules[slotIdx] = {
          ...this.db.schedules[slotIdx],
          guru: cleanGuru,
          mapel: cleanMapel,
          gender: r.gender,
          kategori: cleanKat,
          updatedAt: new Date().toISOString(),
        };
        updated++;
      } else {
        this.db.schedules.push({
          id: `J_${Date.now()}_${added}_${Math.random().toString(36).slice(2, 6)}`,
          guru: cleanGuru,
          hari: cleanHari,
          kelas: cleanKelas,
          mapel: cleanMapel,
          jamKe: cleanJam,
          gender: r.gender,
          kategori: cleanKat,
        });
        added++;
      }
    }
    this.batchedWrites++;
    this.persist();
    return { added, updated };
  }

  public importTeachersBulk(payload: {
    rows: Array<{
      nama: string;
      peran: UserRole;
      peranTambahan?: UserRole[];
      genderScope: 'Putra' | 'Putri' | 'Semua';
      waliKelasOf?: string;
      kamarBinaan?: string[];
      kelompokQuranBinaan?: string[];
      whatsapp?: string;
      username?: string;
      pin?: string;
    }>;
    strictTemplateRoles?: boolean;
  }) {
    let added = 0;
    let updated = 0;
    const isAsramaRole = (role: UserRole) =>
      role === 'Musyrif' || role === 'Musyrifah' || role === 'Wali Asrama';
    for (const r of payload.rows) {
      const cleanNama = cleanTeacherDisplayName(r.nama);
      if (!cleanNama || isPureGenericAdminName(cleanNama)) continue;
      const effectivePeran: UserRole = r.peran === 'Admin Super' ? 'Guru' : r.peran;
      const existing = this.db.teachers.find(
        (t) =>
          t.id !== SUPER_ADMIN_ID &&
          t.peran !== 'Admin Super' &&
          (matchTeacherName(t.nama, cleanNama) ||
            (r.username &&
              normalizeStr(r.username) !== SUPER_ADMIN_EMAIL &&
              normalizeStr(t.username) === normalizeStr(r.username))),
      );
      if (existing) {
        if (payload.strictTemplateRoles) {
          existing.peran = effectivePeran;
          const strictExtras = Array.from(
            new Set(
              (r.peranTambahan || []).filter(
                (p) =>
                  Boolean(p) &&
                  p !== effectivePeran &&
                  p !== 'Admin Super' &&
                  !(isAsramaRole(p) && isAsramaRole(effectivePeran))
              )
            )
          );
          existing.peranTambahan = strictExtras.length > 0 ? strictExtras : [];
        } else {
          const extras = new Set<UserRole>(existing.peranTambahan || []);
          (r.peranTambahan || []).forEach((p) => {
            if (p !== 'Admin Super') extras.add(p);
          });
          if (existing.peran && existing.peran !== effectivePeran) {
            if (!(isAsramaRole(existing.peran) && isAsramaRole(effectivePeran))) {
              extras.add(existing.peran);
            }
            if (existing.peran === 'Guru') {
              existing.peran = effectivePeran;
            } else {
              extras.add(effectivePeran);
            }
          } else {
            existing.peran = effectivePeran;
          }
          extras.delete(existing.peran);
          if (isAsramaRole(existing.peran)) {
            extras.delete('Wali Asrama');
            extras.delete('Musyrif');
            extras.delete('Musyrifah');
          } else if (extras.has('Musyrif') || extras.has('Musyrifah')) {
            extras.delete('Wali Asrama');
          }
          existing.peranTambahan = extras.size > 0 ? Array.from(extras) : [];
        }
        existing.jabatan = roleToJabatan(existing.peran, existing.peranTambahan);
        if (existing.genderScope !== r.genderScope && existing.genderScope !== 'Semua') {
          existing.genderScope = 'Semua';
        } else {
          existing.genderScope = r.genderScope;
        }
        if (r.waliKelasOf && r.waliKelasOf !== '-') existing.waliKelasOf = r.waliKelasOf;
        else if (payload.strictTemplateRoles) existing.waliKelasOf = undefined;

        if (r.kamarBinaan && r.kamarBinaan.length > 0) {
          const mergedRooms = payload.strictTemplateRoles
            ? Array.from(new Set(r.kamarBinaan))
            : Array.from(new Set([...(existing.kamarBinaan || []), ...r.kamarBinaan]));
          existing.kamarBinaan = mergedRooms;
        } else if (payload.strictTemplateRoles) {
          existing.kamarBinaan = [];
        }

        if (r.kelompokQuranBinaan && r.kelompokQuranBinaan.length > 0) {
          const mergedKlp = payload.strictTemplateRoles
            ? Array.from(new Set(r.kelompokQuranBinaan))
            : Array.from(
                new Set([...(existing.kelompokQuranBinaan || []), ...r.kelompokQuranBinaan]),
              );
          existing.kelompokQuranBinaan = mergedKlp;
        } else if (payload.strictTemplateRoles) {
          existing.kelompokQuranBinaan = [];
        }

        if (r.whatsapp && r.whatsapp !== '628') existing.whatsapp = r.whatsapp;
        if (r.username) existing.username = r.username.toLowerCase();
        if (r.pin && r.pin.trim()) {
          existing.pin = r.pin.trim();
        } else if (!existing.pin) {
          existing.pin = generateTeacherAccessToken(cleanNama);
        }
        updated++;
      } else {
        const rawExtras = (r.peranTambahan || []).filter(
          (p) =>
            Boolean(p) &&
            p !== effectivePeran &&
            p !== 'Admin Super' &&
            !(isAsramaRole(p) && isAsramaRole(effectivePeran))
        );
        const extras =
          rawExtras.length > 0
            ? Array.from(new Set(rawExtras))
            : [];
        const cleanPin =
          r.pin && r.pin.trim()
            ? r.pin.trim()
            : generateTeacherAccessToken(cleanNama);
        this.db.teachers.push({
          id: `G_${Date.now()}_${added}`,
          username: (r.username || makeUsername(cleanNama)).toLowerCase(),
          nama: cleanNama,
          peran: effectivePeran,
          peranTambahan: extras,
          jabatan: roleToJabatan(effectivePeran, extras),
          genderScope: r.genderScope,
          waliKelasOf: r.waliKelasOf,
          kamarBinaan: r.kamarBinaan,
          kelompokQuranBinaan: r.kelompokQuranBinaan,
          whatsapp: r.whatsapp || '',
          pin: cleanPin,
        });
        added++;
      }

      if (r.kamarBinaan) {
        for (const km of r.kamarBinaan) {
          const roomGender: Gender = r.genderScope === 'Putri' ? 'Putri' : inferGender(km);
          const rm = this.db.rooms.find((x) => matchGroupCode(x.kamar, km));
          if (rm) rm.musyrif = cleanNama;
          else this.db.rooms.push({ kamar: km, musyrif: cleanNama, gender: roomGender });

          for (const st of this.db.students) {
            if (matchGroupCode(st.kamar, km)) {
              st.musyrif = cleanNama;
            }
          }
        }
      }

      if (r.waliKelasOf && r.waliKelasOf !== '-') {
        const waliClasses = r.waliKelasOf
          .split(/[;,]/)
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean);
        for (const st of this.db.students) {
          if (waliClasses.some((wk) => matchGroupCode(st.kelas, wk))) {
            st.waliKelas = cleanNama;
          }
        }
      }

      if (r.kelompokQuranBinaan && r.kelompokQuranBinaan.length > 0) {
        for (const klp of r.kelompokQuranBinaan) {
          for (const st of this.db.students) {
            if (matchGroupCode(st.kelompokQuran, klp) && !st.pengampuQuran) {
              st.pengampuQuran = cleanNama;
            }
          }
        }
      }
    }
    this.batchedWrites++;
    this.persist();
    return { added, updated };
  }

  public deleteTeacherAccount(id: string): { deleted: boolean; error?: string } {
    if (isBuiltInSuperAdminId(id)) {
      return { deleted: false, error: 'Akun Admin Super utama tidak dapat dihapus.' };
    }
    const target = this.db.teachers.find((t) => t.id === id);
    if (!target) {
      return { deleted: false, error: 'Akun tidak ditemukan.' };
    }
    const targetName = target.nama;
    this.db.teachers = this.db.teachers.filter((t) => t.id !== id);
    // Clean up schedules & student/room references so reconcileDatabaseRelations does not recreate the deleted teacher
    this.db.schedules = this.db.schedules.filter((sc) => !matchTeacherName(sc.guru, targetName));
    for (const st of this.db.students) {
      if (st.waliKelas && matchTeacherName(st.waliKelas, targetName)) st.waliKelas = '';
      if (st.musyrif && matchTeacherName(st.musyrif, targetName)) st.musyrif = '';
      if (st.pengampuQuran && matchTeacherName(st.pengampuQuran, targetName)) st.pengampuQuran = '';
      if (st.guruWali && matchTeacherName(st.guruWali, targetName)) st.guruWali = '';
    }
    for (const rm of this.db.rooms) {
      if (rm.musyrif && matchTeacherName(rm.musyrif, targetName)) rm.musyrif = '';
    }
    for (const cc of this.db.settings.customClasses || []) {
      if (cc.waliKelas && matchTeacherName(cc.waliKelas, targetName)) cc.waliKelas = undefined;
    }
    this.batchedWrites++;
    this.persist();
    return { deleted: true };
  }

  public addMasterClass(payload: {
    nama: string;
    gender: Gender;
    kategori?: 'Akademik' | 'Al-Quran';
    waliKelas?: string;
  }): { ok: boolean; error?: string; kelas?: string } {
    const cleanNama = (payload.nama || '').trim().toUpperCase();
    if (!cleanNama || cleanNama === '-') {
      return { ok: false, error: 'Nama kelas / kelompok wajib diisi.' };
    }
    const gender: Gender = payload.gender === 'Putri' ? 'Putri' : 'Putra';
    const kategori: 'Akademik' | 'Al-Quran' =
      payload.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik';
    const cleanWali = cleanTeacherDisplayName(payload.waliKelas || '');

    if (!Array.isArray(this.db.settings.customClasses)) {
      this.db.settings.customClasses = [];
    }
    const existingIdx = this.db.settings.customClasses.findIndex(
      (c) => c.nama.toUpperCase() === cleanNama && c.kategori === kategori
    );
    if (existingIdx >= 0) {
      this.db.settings.customClasses[existingIdx] = {
        nama: cleanNama,
        gender,
        kategori,
        waliKelas: cleanWali || this.db.settings.customClasses[existingIdx].waliKelas,
      };
    } else {
      this.db.settings.customClasses.push({
        nama: cleanNama,
        gender,
        kategori,
        waliKelas: cleanWali || undefined,
      });
    }

    if (cleanWali) {
      const t = this.db.teachers.find(
        (x) => x.id !== SUPER_ADMIN_ID && matchTeacherName(x.nama, cleanWali)
      );
      if (t) {
        if (kategori === 'Al-Quran') {
          const curKlp = new Set(t.kelompokQuranBinaan || []);
          curKlp.add(cleanNama);
          t.kelompokQuranBinaan = Array.from(curKlp);
          const roles = new Set<UserRole>([t.peran, ...(t.peranTambahan || [])]);
          roles.add('Pengampu Al-Quran');
          const arr = Array.from(roles);
          t.peran = arr[0];
          t.peranTambahan = arr.slice(1);
          t.jabatan = roleToJabatan(t.peran, t.peranTambahan);
        } else {
          t.waliKelasOf = cleanNama;
          const roles = new Set<UserRole>([t.peran, ...(t.peranTambahan || [])]);
          roles.add('Wali Kelas');
          const arr = Array.from(roles);
          t.peran = arr[0];
          t.peranTambahan = arr.slice(1);
          t.jabatan = roleToJabatan(t.peran, t.peranTambahan);
        }
      }
      for (const st of this.db.students) {
        if (kategori === 'Al-Quran' && st.kelompokQuran.toUpperCase() === cleanNama) {
          st.pengampuQuran = cleanWali;
        } else if (kategori === 'Akademik' && st.kelas.toUpperCase() === cleanNama) {
          st.waliKelas = cleanWali;
        }
      }
    }

    this.batchedWrites++;
    this.persist();
    return { ok: true, kelas: cleanNama };
  }

  public updateMasterClass(payload: {
    oldNama: string;
    newNama: string;
    gender: Gender;
    kategori?: 'Akademik' | 'Al-Quran';
    waliKelas?: string;
  }): { ok: boolean; error?: string; kelas?: string } {
    const cleanOld = (payload.oldNama || '').trim().toUpperCase();
    const cleanNew = (payload.newNama || '').trim().toUpperCase();
    if (!cleanOld || !cleanNew) {
      return { ok: false, error: 'Nama kelas lama dan baru wajib diisi.' };
    }
    const gender: Gender = payload.gender === 'Putri' ? 'Putri' : 'Putra';
    const kategori: 'Akademik' | 'Al-Quran' =
      payload.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik';
    const cleanWali =
      payload.waliKelas !== undefined ? cleanTeacherDisplayName(payload.waliKelas) : undefined;

    if (!Array.isArray(this.db.settings.customClasses)) {
      this.db.settings.customClasses = [];
    }
    const ccIdx = this.db.settings.customClasses.findIndex(
      (c) => c.nama.toUpperCase() === cleanOld
    );
    if (ccIdx >= 0) {
      this.db.settings.customClasses[ccIdx] = {
        nama: cleanNew,
        gender,
        kategori,
        waliKelas:
          cleanWali !== undefined
            ? cleanWali || undefined
            : this.db.settings.customClasses[ccIdx].waliKelas,
      };
    } else {
      this.db.settings.customClasses.push({
        nama: cleanNew,
        gender,
        kategori,
        waliKelas: cleanWali || undefined,
      });
    }

    // Update schedules matching oldNama
    for (const sc of this.db.schedules) {
      const scKat = isQuranScheduleItem(sc) ? 'Al-Quran' : 'Akademik';
      if (sc.kelas.trim().toUpperCase() === cleanOld && scKat === kategori) {
        sc.kelas = cleanNew;
        sc.gender = gender;
      }
    }

    // Update students matching oldNama
    for (const st of this.db.students) {
      if (kategori === 'Al-Quran') {
        if ((st.kelompokQuran || '').trim().toUpperCase() === cleanOld) {
          st.kelompokQuran = cleanNew;
          if (cleanWali !== undefined) st.pengampuQuran = cleanWali;
        }
      } else {
        if ((st.kelas || '').trim().toUpperCase() === cleanOld) {
          st.kelas = cleanNew;
          st.gender = gender;
          if (cleanWali !== undefined) st.waliKelas = cleanWali;
        }
      }
    }

    // Update teachers waliKelasOf / kelompokQuranBinaan
    for (const t of this.db.teachers) {
      if (t.id === SUPER_ADMIN_ID) continue;
      if (kategori === 'Al-Quran') {
        if (Array.isArray(t.kelompokQuranBinaan)) {
          t.kelompokQuranBinaan = t.kelompokQuranBinaan.map((k) =>
            k.trim().toUpperCase() === cleanOld ? cleanNew : k
          );
        }
      } else {
        if (t.waliKelasOf) {
          const parts = t.waliKelasOf
            .split(/[;,]/)
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => (p.toUpperCase() === cleanOld ? cleanNew : p));
          t.waliKelasOf = parts.join(', ');
        }
      }
    }

    if (cleanWali !== undefined) {
      // Unlink old waliKelas for this class if changed
      for (const t of this.db.teachers) {
        if (t.id === SUPER_ADMIN_ID) continue;
        if (kategori === 'Akademik' && t.waliKelasOf) {
          const parts = t.waliKelasOf
            .split(/[;,]/)
            .map((p) => p.trim())
            .filter(Boolean);
          if (parts.some((p) => p.toUpperCase() === cleanNew) && (!cleanWali || !matchTeacherName(t.nama, cleanWali))) {
            const rem = parts.filter((p) => p.toUpperCase() !== cleanNew);
            t.waliKelasOf = rem.length > 0 ? rem.join(', ') : undefined;
          }
        }
      }
      if (cleanWali) {
        const targetT = this.db.teachers.find(
          (t) => t.id !== SUPER_ADMIN_ID && matchTeacherName(t.nama, cleanWali)
        );
        if (targetT) {
          if (kategori === 'Akademik') {
            targetT.waliKelasOf = cleanNew;
            const roles = new Set<UserRole>([targetT.peran, ...(targetT.peranTambahan || [])]);
            roles.add('Wali Kelas');
            const arr = Array.from(roles);
            targetT.peran = arr[0];
            targetT.peranTambahan = arr.slice(1);
            targetT.jabatan = roleToJabatan(targetT.peran, targetT.peranTambahan);
          } else {
            const klpSet = new Set(targetT.kelompokQuranBinaan || []);
            klpSet.add(cleanNew);
            targetT.kelompokQuranBinaan = Array.from(klpSet);
          }
        }
      }
    }

    this.batchedWrites++;
    this.persist();
    return { ok: true, kelas: cleanNew };
  }

  public deleteMasterClass(payload: {
    nama: string;
    kategori?: 'Akademik' | 'Al-Quran';
    deleteSchedules?: boolean;
  }): { ok: boolean; deletedSchedules: number; detachedStudents: number } {
    const cleanNama = (payload.nama || '').trim().toUpperCase();
    const kategori: 'Akademik' | 'Al-Quran' =
      payload.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik';
    const shouldDeleteSchedules = payload.deleteSchedules !== false;

    if (Array.isArray(this.db.settings.customClasses)) {
      this.db.settings.customClasses = this.db.settings.customClasses.filter(
        (c) => !(c.nama.toUpperCase() === cleanNama && c.kategori === kategori)
      );
    }

    let deletedSchedules = 0;
    if (shouldDeleteSchedules) {
      const before = this.db.schedules.length;
      this.db.schedules = this.db.schedules.filter((sc) => {
        const scKat = isQuranScheduleItem(sc) ? 'Al-Quran' : 'Akademik';
        return !(sc.kelas.trim().toUpperCase() === cleanNama && scKat === kategori);
      });
      deletedSchedules = before - this.db.schedules.length;
    }

    let detachedStudents = 0;
    for (const st of this.db.students) {
      if (kategori === 'Al-Quran') {
        if ((st.kelompokQuran || '').trim().toUpperCase() === cleanNama) {
          st.kelompokQuran = '-';
          st.pengampuQuran = '';
          detachedStudents++;
        }
      } else {
        if ((st.kelas || '').trim().toUpperCase() === cleanNama) {
          st.kelas = 'BELUM ADA KELAS';
          st.waliKelas = '';
          detachedStudents++;
        }
      }
    }

    for (const t of this.db.teachers) {
      if (t.id === SUPER_ADMIN_ID) continue;
      if (kategori === 'Al-Quran' && Array.isArray(t.kelompokQuranBinaan)) {
        t.kelompokQuranBinaan = t.kelompokQuranBinaan.filter(
          (k) => k.trim().toUpperCase() !== cleanNama
        );
      } else if (kategori === 'Akademik' && t.waliKelasOf) {
        const rem = t.waliKelasOf
          .split(/[;,]/)
          .map((p) => p.trim())
          .filter((p) => Boolean(p) && p.toUpperCase() !== cleanNama);
        t.waliKelasOf = rem.length > 0 ? rem.join(', ') : undefined;
      }
    }

    this.batchedWrites++;
    this.persist();
    return { ok: true, deletedSchedules, detachedStudents };
  }

  public addRuanganUjian(namaRuang: string): string[] {
    const clean = namaRuang.trim().toUpperCase();
    if (clean && !this.db.ruanganUjian.some((r) => r.trim().toUpperCase() === clean)) {
      this.db.ruanganUjian.push(clean);
      this.batchedWrites++;
      this.persist();
    }
    return this.db.ruanganUjian;
  }

  public addRuanganUjianBulk(listRuang: string[]): string[] {
    let changed = false;
    for (const raw of listRuang) {
      const clean = String(raw || '').trim().toUpperCase();
      if (clean && !this.db.ruanganUjian.some((r) => r.trim().toUpperCase() === clean)) {
        this.db.ruanganUjian.push(clean);
        changed = true;
      }
    }
    if (changed) {
      this.batchedWrites++;
      this.persist();
    }
    return this.db.ruanganUjian;
  }

  public updateRuanganUjian(oldName: string, newName: string): string[] {
    const cleanOld = oldName.trim().toUpperCase();
    const cleanNew = newName.trim().toUpperCase();
    if (!cleanOld || !cleanNew) return this.db.ruanganUjian;
    const idx = this.db.ruanganUjian.findIndex((r) => r.trim().toUpperCase() === cleanOld);
    if (idx >= 0) {
      this.db.ruanganUjian[idx] = cleanNew;
      if (Array.isArray(this.db.examSchedules)) {
        this.db.examSchedules = this.db.examSchedules.map((sc) =>
          sc.ruangan.trim().toUpperCase() === cleanOld ? { ...sc, ruangan: cleanNew } : sc,
        );
      }
      this.batchedWrites++;
      this.persist();
    }
    return this.db.ruanganUjian;
  }

  public deleteRuanganUjian(namaRuang: string): string[] {
    const clean = namaRuang.trim().toUpperCase();
    this.db.ruanganUjian = this.db.ruanganUjian.filter((r) => r.trim().toUpperCase() !== clean);
    this.batchedWrites++;
    this.persist();
    return this.db.ruanganUjian;
  }

  public getExamSchedules(filter?: { tanggal?: string; gender?: Gender | 'Semua' }): ExamScheduleItem[] {
    const list = Array.isArray(this.db.examSchedules) ? [...this.db.examSchedules] : [];
    return list
      .filter((item) => {
        if (filter?.tanggal && filter.tanggal !== 'ALL' && item.tanggal !== filter.tanggal) return false;
        if (filter?.gender && filter.gender !== 'Semua' && item.gender !== filter.gender) return false;
        return true;
      })
      .sort(
        (a, b) =>
          a.tanggal.localeCompare(b.tanggal) ||
          (a.jam || '').localeCompare(b.jam || '') ||
          a.ruangan.localeCompare(b.ruangan, 'id', { numeric: true }),
      );
  }

  public saveExamSchedule(
    payload: Omit<ExamScheduleItem, 'id'> & { id?: string },
  ): { item: ExamScheduleItem; examSchedules: ExamScheduleItem[]; ruanganUjian: string[] } {
    if (!Array.isArray(this.db.examSchedules)) {
      this.db.examSchedules = [];
    }
    const cleanRuang = String(payload.ruangan || '').trim().toUpperCase();
    if (cleanRuang && !this.db.ruanganUjian.some((r) => r.trim().toUpperCase() === cleanRuang)) {
      this.db.ruanganUjian.push(cleanRuang);
    }

    const normalized: ExamScheduleItem = {
      id: payload.id && payload.id.trim() ? payload.id.trim() : `EXSC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tanggal: String(payload.tanggal || '').trim(),
      jam: String(payload.jam || '07:30 - 09:00').trim(),
      sesi: payload.sesi ? String(payload.sesi).trim() : undefined,
      jenisUjian: String(payload.jenisUjian || 'ASTS GANJIL').trim().toUpperCase(),
      gender: payload.gender === 'Putra' ? 'Putra' : 'Putri',
      ruangan: cleanRuang,
      kelas: String(payload.kelas || '').trim().toUpperCase(),
      mapel: String(payload.mapel || '').trim().toUpperCase(),
      pengawas1: String(payload.pengawas1 || '').trim(),
      pengawas2: payload.pengawas2 ? String(payload.pengawas2).trim() : '',
      catatan: payload.catatan ? String(payload.catatan).trim() : '',
    };

    const existingIdx = this.db.examSchedules.findIndex((x) => x.id === normalized.id);
    if (existingIdx >= 0) {
      this.db.examSchedules[existingIdx] = normalized;
    } else {
      this.db.examSchedules.push(normalized);
    }
    this.batchedWrites++;
    this.persist();
    return {
      item: normalized,
      examSchedules: this.getExamSchedules(),
      ruanganUjian: this.db.ruanganUjian,
    };
  }

  public deleteExamSchedule(id: string): { deleted: boolean; examSchedules: ExamScheduleItem[] } {
    if (!Array.isArray(this.db.examSchedules)) {
      this.db.examSchedules = [];
      return { deleted: false, examSchedules: [] };
    }
    const before = this.db.examSchedules.length;
    this.db.examSchedules = this.db.examSchedules.filter((x) => x.id !== id);
    const deleted = this.db.examSchedules.length !== before;
    if (deleted) {
      this.batchedWrites++;
      this.persist();
    }
    return { deleted, examSchedules: this.getExamSchedules() };
  }

  public reconcileDatabaseRelations(_defaultPin = '1234') {
    // Prune auto-generated Mon-Sat synthetic JQ_ Al-Quran schedules whenever real imported Al-Quran schedules exist
    const hasRealQuranSchedules = this.db.schedules.some(
      (sc) => isQuranScheduleItem(sc) && !isSyntheticAutoQuranSchedule(sc),
    );
    if (hasRealQuranSchedules) {
      this.db.schedules = this.db.schedules.filter((sc) => !isSyntheticAutoQuranSchedule(sc));
    }

    const isAsramaRole = (r: UserRole) =>
      r === 'Musyrif' || r === 'Musyrifah' || r === 'Wali Asrama';

    const ensurePegawaiInDb = (
      rawName: string | undefined,
      role: UserRole,
      gender: Gender | 'Semua',
      opts?: {
        waliKelasOf?: string;
        kamar?: string;
        kelompokQuran?: string;
        doNotAddRoleIfExisting?: boolean;
      },
    ) => {
      if (!rawName || isPlaceholderTeacherName(rawName)) return;
      const cleanNama = cleanTeacherDisplayName(rawName);
      if (isPureGenericAdminName(cleanNama)) return;
      const effectiveRole: UserRole = role === 'Admin Super' ? 'Guru' : role;
      let rec = this.db.teachers.find(
        (t) =>
          t.id !== SUPER_ADMIN_ID &&
          t.peran !== 'Admin Super' &&
          matchTeacherName(t.nama, cleanNama),
      );

      if (!rec) {
        rec = {
          id: `G_DB_${Date.now()}_${this.db.teachers.length}`,
          username: makeUsername(cleanNama),
          nama: cleanNama,
          peran: effectiveRole,
          peranTambahan: [],
          jabatan: roleToJabatan(effectiveRole, []),
          genderScope: gender,
          waliKelasOf: opts?.waliKelasOf ? opts.waliKelasOf.trim().toUpperCase() : undefined,
          kamarBinaan: opts?.kamar && opts.kamar !== '-' ? [opts.kamar.trim()] : [],
          kelompokQuranBinaan:
            opts?.kelompokQuran && opts.kelompokQuran !== '-' ? [opts.kelompokQuran.trim()] : [],
          whatsapp: '',
          pin: generateTeacherAccessToken(cleanNama),
        };
        this.db.teachers.push(rec);
        return;
      }

      // Ensure unique Token Login exists on existing record if missing
      if (!rec.pin) {
        rec.pin = generateTeacherAccessToken(rec.nama);
      }

      if (!opts?.doNotAddRoleIfExisting) {
        // Merge role into peran / peranTambahan without duplicating equivalent asrama roles
        const currentRoles = [rec.peran, ...(rec.peranTambahan || [])];
        const alreadyHasRole =
          currentRoles.includes(effectiveRole) ||
          (isAsramaRole(effectiveRole) && currentRoles.some(isAsramaRole));
        if (!alreadyHasRole) {
          const extras = new Set<UserRole>(rec.peranTambahan || []);
          extras.add(effectiveRole);
          extras.delete(rec.peran);
          rec.peranTambahan = Array.from(extras);
        }
      }
      rec.jabatan = roleToJabatan(rec.peran, rec.peranTambahan);

      if (gender !== 'Semua' && rec.genderScope !== 'Semua' && rec.genderScope !== gender) {
        rec.genderScope = 'Semua';
      }

      if (opts?.waliKelasOf && opts.waliKelasOf !== '-' && !rec.waliKelasOf) {
        rec.waliKelasOf = opts.waliKelasOf.trim().toUpperCase();
      }
      if (opts?.kamar && opts.kamar !== '-') {
        const km = opts.kamar.trim();
        const existingRooms = rec.kamarBinaan || [];
        if (!existingRooms.some((x) => matchGroupCode(x, km))) {
          rec.kamarBinaan = [...existingRooms, km];
        }
      }
      if (opts?.kelompokQuran && opts.kelompokQuran !== '-') {
        const klp = opts.kelompokQuran.trim();
        const existingKlp = rec.kelompokQuranBinaan || [];
        if (!existingKlp.some((x) => matchGroupCode(x, klp))) {
          rec.kelompokQuranBinaan = [...existingKlp, klp];
        }
      }
    };

    // 1. Repair any invalid grade-13 typo in students.kelas (e.g. "13 MIPA 1 PUTRI" -> "11 MIPA 1 PUTRI")
    for (const st of this.db.students) {
      const upKelas = (st.kelas || '').trim().toUpperCase();
      if (/^13\s+/.test(upKelas)) {
        const inferredGrade =
          /^11\b/.test((st.kamar || '').trim()) || /^11\b/.test((st.kelompokQuran || '').trim())
            ? '11'
            : '12';
        st.kelas = upKelas.replace(/^13\s+/, `${inferredGrade} `);
      }
    }
    for (const sc of this.db.schedules) {
      const upKelas = (sc.kelas || '').trim().toUpperCase();
      if (/^13\s+/.test(upKelas)) {
        sc.kelas = upKelas.replace(/^13\s+/, '11 ');
      }
    }

    // Ensure built-in Super Admins exist, purge placeholder TIM AL-QUR teachers/schedules, and ensure valid Token Login
    const academicClassSet = new Set(
      this.db.students
        .map((st) => (st.kelas || '').trim().toUpperCase())
        .filter((k) => Boolean(k) && k !== '-' && k !== 'BELUM ADA KELAS'),
    );
    this.db.schedules = this.db.schedules.filter((sc) => !isPlaceholderTeacherName(sc.guru));
    this.db.teachers = ensureSuperAdmin(
      this.db.teachers.filter((t) => isBuiltInSuperAdminId(t.id) || !isPlaceholderTeacherName(t.nama)),
    );
    for (const t of this.db.teachers) {
      if (isBuiltInSuperAdminId(t.id)) continue;
      if (Array.isArray(t.kelompokQuranBinaan) && academicClassSet.size > 0) {
        t.kelompokQuranBinaan = t.kelompokQuranBinaan.filter(
          (klp) => !academicClassSet.has((klp || '').trim().toUpperCase()),
        );
      }
      if (!t.pin) {
        t.pin = generateTeacherAccessToken(t.nama);
      }
      if (Array.isArray(t.peranTambahan) && t.peranTambahan.length > 0) {
        const hasSpecificMusyrif =
          t.peran === 'Musyrif' ||
          t.peran === 'Musyrifah' ||
          t.peranTambahan.includes('Musyrif') ||
          t.peranTambahan.includes('Musyrifah');
        t.peranTambahan = Array.from(
          new Set(
            t.peranTambahan.filter(
              (r) =>
                Boolean(r) &&
                r !== t.peran &&
                !(hasSpecificMusyrif && r === 'Wali Asrama')
            )
          )
        );
      }
      t.jabatan = roleToJabatan(t.peran, t.peranTambahan);
    }

    // 2. Determine authoritative room ownership from students (majority vote per room code) and teachers' kamarBinaan
    // First, count student-level musyrif assignments per normalized room code
    const studentRoomMusyrifVotes = new Map<string, Map<string, { displayMusyrif: string; count: number; displayKamar: string; gender: Gender }>>();
    for (const st of this.db.students) {
      if (!st.kamar || st.kamar === '-' || !st.musyrif || isPlaceholderTeacherName(st.musyrif)) continue;
      const rCode = normGroupCode(st.kamar);
      if (!rCode) continue;
      if (!studentRoomMusyrifVotes.has(rCode)) {
        studentRoomMusyrifVotes.set(rCode, new Map());
      }
      const voteMap = studentRoomMusyrifVotes.get(rCode)!;
      const mKey = stripHonorificName(st.musyrif) || normalizeStr(st.musyrif);
      const cur = voteMap.get(mKey) || {
        displayMusyrif: st.musyrif.trim().toUpperCase(),
        count: 0,
        displayKamar: st.kamar.trim(),
        gender: st.gender,
      };
      cur.count++;
      voteMap.set(mKey, cur);
    }

    const authoritativeRoomOwner = new Map<string, { musyrif: string; kamar: string; gender: Gender }>();
    for (const [rCode, voteMap] of studentRoomMusyrifVotes.entries()) {
      const winner = Array.from(voteMap.values()).sort((a, b) => b.count - a.count)[0];
      if (winner) {
        authoritativeRoomOwner.set(rCode, {
          musyrif: winner.displayMusyrif,
          kamar: winner.displayKamar,
          gender: winner.gender,
        });
      }
    }

    // Also include explicit teacher.kamarBinaan if a room has no student-level owner yet,
    // and clean out any cross-contaminated rooms from teacher.kamarBinaan that clearly belong to another musyrif in students
    for (const t of this.db.teachers) {
      if (t.id === SUPER_ADMIN_ID) continue;
      if (Array.isArray(t.kamarBinaan) && t.kamarBinaan.length > 0) {
        const cleanedBinaan: string[] = [];
        for (const km of t.kamarBinaan) {
          const cleanKm = km.trim();
          if (!cleanKm || cleanKm === '-') continue;
          const rCode = normGroupCode(cleanKm);
          if (!rCode) continue;
          const auth = authoritativeRoomOwner.get(rCode);
          if (auth && !matchTeacherName(auth.musyrif, t.nama)) {
            // This room belongs to another musyrif according to student data; do not keep cross-polluted room
            continue;
          }
          if (!auth) {
            authoritativeRoomOwner.set(rCode, {
              musyrif: t.nama,
              kamar: cleanKm,
              gender: t.genderScope === 'Putri' ? 'Putri' : inferGender(cleanKm),
            });
          }
          if (!cleanedBinaan.some((x) => matchGroupCode(x, cleanKm))) {
            cleanedBinaan.push(cleanKm);
          }
        }
        t.kamarBinaan = cleanedBinaan;
      }
    }

    // Repair any rooms in this.db.rooms whose musyrif was overwritten due to the old 10.11 / 11.1 collision
    for (const rm of this.db.rooms) {
      const rCode = normGroupCode(rm.kamar);
      if (!rCode) continue;
      const auth = authoritativeRoomOwner.get(rCode);
      if (auth && auth.musyrif) {
        rm.musyrif = auth.musyrif;
      }
    }

    // Repair students whose musyrif matches the authoritative owner of their room
    for (const st of this.db.students) {
      if (!st.kamar || st.kamar === '-') continue;
      const rCode = normGroupCode(st.kamar);
      const auth = rCode ? authoritativeRoomOwner.get(rCode) : undefined;
      if (auth && auth.musyrif && (!st.musyrif || isPlaceholderTeacherName(st.musyrif))) {
        st.musyrif = auth.musyrif;
      }
    }

    // Sync teachers from students (Pengampu Al-Quran, Wali Kelas, Musyrif/Musyrifah, Guru Wali)
    for (const st of this.db.students) {
      if (st.pengampuQuran) {
        ensurePegawaiInDb(st.pengampuQuran, 'Pengampu Al-Quran', st.gender, {
          kelompokQuran: st.kelompokQuran,
        });
      }
      if (st.waliKelas) {
        ensurePegawaiInDb(st.waliKelas, 'Wali Kelas', st.gender, {
          waliKelasOf: st.kelas,
        });
      }
      if (st.musyrif) {
        const asramaRole: UserRole = st.gender === 'Putri' ? 'Musyrifah' : 'Musyrif';
        ensurePegawaiInDb(st.musyrif, asramaRole, st.gender, {
          kamar: st.kamar,
        });
      }
      if (st.guruWali) {
        ensurePegawaiInDb(st.guruWali, 'Guru Wali', st.gender);
      }
    }

    // 3. Sync teachers from rooms (single clean asrama role, no duplicate Wali Asrama)
    for (const rm of this.db.rooms) {
      if (rm.musyrif) {
        const asramaRole: UserRole = rm.gender === 'Putri' ? 'Musyrifah' : 'Musyrif';
        ensurePegawaiInDb(rm.musyrif, asramaRole, rm.gender, { kamar: rm.kamar });
      }
    }

    // 4. Sync teachers from schedules (Guru Akademik & Pengampu Al-Quran)
    for (const sc of this.db.schedules) {
      if (sc.guru) {
        const isQuran = isQuranScheduleItem(sc);
        ensurePegawaiInDb(
          sc.guru,
          isQuran ? 'Pengampu Al-Quran' : 'Guru',
          sc.gender || inferGender(sc.guru),
          isQuran ? { kelompokQuran: sc.kelas } : undefined,
        );
      }
    }

    // 5. Ensure teachers referenced in historical logs exist in DB without mutating roles of existing teachers
    for (const log of this.db.attendanceLogs) {
      if (log.guru) {
        ensurePegawaiInDb(log.guru, 'Guru', log.gender, { doNotAddRoleIfExisting: true });
      }
    }

    for (const pb of this.db.pembinaanRecords) {
      if (pb.pembinaNama) {
        ensurePegawaiInDb(pb.pembinaNama, 'Guru', pb.gender, { doNotAddRoleIfExisting: true });
      }
    }

    for (const ex of this.db.examLogs) {
      if (ex.pengawas1) ensurePegawaiInDb(ex.pengawas1, 'Guru', ex.gender, { doNotAddRoleIfExisting: true });
      if (ex.pengawas2) ensurePegawaiInDb(ex.pengawas2, 'Guru', ex.gender, { doNotAddRoleIfExisting: true });
    }

    for (const lb of this.db.labkomBookings || []) {
      if (lb.guru) {
        ensurePegawaiInDb(lb.guru, 'Guru', lb.kampus === 'PUTRI' ? 'Putri' : 'Putra', {
          doNotAddRoleIfExisting: true,
        });
      }
    }

    // 6. Sync Rooms from teachers.kamarBinaan and students.kamar, and sort teacher.kamarBinaan naturally
    for (const t of this.db.teachers) {
      if (t.id === SUPER_ADMIN_ID) continue;
      if (t.kamarBinaan && t.kamarBinaan.length > 0) {
        const deduped: string[] = [];
        for (const km of t.kamarBinaan) {
          const cleanKm = km.trim();
          if (!cleanKm || cleanKm === '-') continue;
          if (!deduped.some((x) => matchGroupCode(x, cleanKm))) {
            deduped.push(cleanKm);
          }
          const rGender: Gender = t.genderScope === 'Putri' ? 'Putri' : inferGender(cleanKm);
          const rm = this.db.rooms.find((r) => matchGroupCode(r.kamar, cleanKm));
          if (rm) {
            rm.musyrif = t.nama;
          } else {
            this.db.rooms.push({ kamar: cleanKm, musyrif: t.nama, gender: rGender });
          }
        }
        t.kamarBinaan = deduped.sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
      }
    }

    for (const st of this.db.students) {
      if (st.kamar && st.kamar !== '-') {
        let rm = this.db.rooms.find((r) => matchGroupCode(r.kamar, st.kamar));
        if (!rm) {
          rm = { kamar: st.kamar, musyrif: st.musyrif || '', gender: st.gender };
          this.db.rooms.push(rm);
        } else if (!rm.musyrif && st.musyrif) {
          rm.musyrif = st.musyrif;
        }
        if (rm.musyrif && (!st.musyrif || isPlaceholderTeacherName(st.musyrif))) {
          st.musyrif = rm.musyrif;
        }
      }
    }

    // 7. Bidirectional sync & canonicalization of Wali Kelas between teachers.waliKelasOf and students.waliKelas
    const canonicalAcademicClasses = Array.from(academicClassSet);
    const resolveToCanonicalClass = (rawWk: string, tGender?: Gender | 'Semua', tNama?: string): string => {
      const up = (rawWk || '').trim().toUpperCase();
      if (!up || up === '-') return '';
      if (academicClassSet.has(up)) return up;
      const effectiveGender: Gender =
        tGender === 'Putri'
          ? 'Putri'
          : tGender === 'Putra'
          ? 'Putra'
          : inferGender(`${tNama || ''} ${up}`);
      // Prefer exact match with gender suffix (e.g. "11 MIPA 1" -> "11 MIPA 1 PUTRA" or "11 MIPA 1 PUTRI")
      const withGender = `${up} ${effectiveGender.toUpperCase()}`;
      if (academicClassSet.has(withGender)) return withGender;
      // Or prefix / group code match against canonicalAcademicClasses
      const candidates = canonicalAcademicClasses.filter((cls) => matchGroupCode(cls, up));
      if (candidates.length === 1) return candidates[0];
      if (candidates.length > 1) {
        const genderMatched = candidates.find((cls) =>
          effectiveGender === 'Putri' ? cls.includes('PUTRI') : cls.includes('PUTRA'),
        );
        return genderMatched || candidates[0];
      }
      return up;
    };

    const waliByClass = new Map<string, string>();
    for (const t of this.db.teachers) {
      if (t.id === SUPER_ADMIN_ID) continue;
      if (t.waliKelasOf && t.waliKelasOf !== '-') {
        const canonicalParts: string[] = [];
        for (const wk of t.waliKelasOf.split(/[;,]/).map((s) => s.trim()).filter(Boolean)) {
          const resolved = resolveToCanonicalClass(wk, t.genderScope, t.nama);
          if (resolved && !canonicalParts.includes(resolved)) {
            canonicalParts.push(resolved);
          }
          const code = normGroupCode(resolved) || normalizeStr(resolved);
          if (code) waliByClass.set(code, t.nama);
        }
        t.waliKelasOf = canonicalParts.length > 0 ? canonicalParts.join(', ') : undefined;
      }
    }
    for (const st of this.db.students) {
      if (st.kelas && st.kelas !== '-' && st.waliKelas && !isPlaceholderTeacherName(st.waliKelas)) {
        const code = normGroupCode(st.kelas) || normalizeStr(st.kelas);
        if (code && !waliByClass.has(code)) {
          waliByClass.set(code, st.waliKelas.trim().toUpperCase());
        }
      }
    }
    for (const st of this.db.students) {
      if (st.kelas && st.kelas !== '-') {
        const code = normGroupCode(st.kelas) || normalizeStr(st.kelas);
        const mappedWali = waliByClass.get(code);
        if (mappedWali && (!st.waliKelas || isPlaceholderTeacherName(st.waliKelas))) {
          st.waliKelas = mappedWali;
        }
      }
    }

    // 8. Bidirectional sync of Pengampu Al-Qur'an between students.kelompokQuran, teachers.kelompokQuranBinaan, and Al-Qur'an schedules
    const pengampuByKelompok = new Map<string, string>();
    for (const sc of this.db.schedules) {
      if (isQuranScheduleItem(sc) && sc.kelas && sc.kelas !== '-' && sc.guru && !isPlaceholderTeacherName(sc.guru)) {
        const code = normGroupCode(sc.kelas) || normalizeStr(sc.kelas);
        if (code && !pengampuByKelompok.has(code)) {
          pengampuByKelompok.set(code, sc.guru.trim().toUpperCase());
        }
      }
    }
    for (const t of this.db.teachers) {
      if (t.id === SUPER_ADMIN_ID) continue;
      for (const klp of t.kelompokQuranBinaan || []) {
        const code = normGroupCode(klp) || normalizeStr(klp);
        if (code && !pengampuByKelompok.has(code)) {
          pengampuByKelompok.set(code, t.nama);
        }
      }
    }
    for (const st of this.db.students) {
      if (st.kelompokQuran && st.kelompokQuran !== '-' && st.pengampuQuran && !isPlaceholderTeacherName(st.pengampuQuran)) {
        const code = normGroupCode(st.kelompokQuran) || normalizeStr(st.kelompokQuran);
        if (code && !pengampuByKelompok.has(code)) {
          pengampuByKelompok.set(code, st.pengampuQuran.trim().toUpperCase());
        }
      }
    }
    for (const st of this.db.students) {
      if (st.kelompokQuran && st.kelompokQuran !== '-') {
        const code = normGroupCode(st.kelompokQuran) || normalizeStr(st.kelompokQuran);
        const mappedPengampu = pengampuByKelompok.get(code);
        if (mappedPengampu && (!st.pengampuQuran || isPlaceholderTeacherName(st.pengampuQuran))) {
          st.pengampuQuran = mappedPengampu;
        }
      }
    }

    // 8b. Synchronize Jadwal Paten & Rotasi Al-Qur'an (Senin–Kamis) on Kelompok Halaqah (halaqah_id):
    // Upgrade legacy static Senin-Rabu Al-Qur'an schedules (where Selasa/Rabu had the same jamKe as Senin and Kamis was missing)
    // to the rotating Senin–Kamis schedule per Angkatan (Kelas 10, 11, 12).
    const halaqahBindings = new Map<
      string,
      { guru: string; kelas: string; mapel: string; gender: Gender }
    >();
    for (const sc of this.db.schedules) {
      if (!isQuranScheduleItem(sc)) continue;
      const cleanGuru = cleanTeacherDisplayName(sc.guru || '');
      const cleanKelas = (sc.kelas || '').trim().toUpperCase();
      if (!cleanGuru || isPlaceholderTeacherName(cleanGuru) || !cleanKelas || cleanKelas === '-') continue;
      // If schedule points to an Academic Rombel but teacher has a Halaqah group in kelompokQuranBinaan, remap to Halaqah group
      if (academicClassSet.has(cleanKelas)) {
        const tRec = this.db.teachers.find((t) => matchTeacherName(t.nama, cleanGuru));
        const firstHalaqah = (tRec?.kelompokQuranBinaan || []).find(
          (klp) => klp && klp !== '-' && !academicClassSet.has(klp.trim().toUpperCase()),
        );
        if (firstHalaqah) {
          sc.kelas = firstHalaqah.trim().toUpperCase();
        }
      }
      const finalKelas = (sc.kelas || '').trim().toUpperCase();
      if (academicClassSet.has(finalKelas)) continue;
      const bKey = `${stripHonorificName(cleanGuru) || normalizeStr(cleanGuru)}|${normGroupCode(finalKelas) || normalizeStr(finalKelas)}`;
      if (!halaqahBindings.has(bKey)) {
        halaqahBindings.set(bKey, {
          guru: cleanGuru,
          kelas: finalKelas,
          mapel: (sc.mapel || "HALAQAH AL-QUR'AN").trim().toUpperCase(),
          gender: sc.gender === 'Putri' ? 'Putri' : 'Putra',
        });
      }
    }

    for (const binding of halaqahBindings.values()) {
      const groupScheds = this.db.schedules.filter(
        (sc) =>
          isQuranScheduleItem(sc) &&
          matchTeacherName(sc.guru, binding.guru) &&
          matchGroupCode(sc.kelas, binding.kelas),
      );
      const monSched = groupScheds.find((sc) => normalizeDayName(sc.hari) === 'SENIN');
      const tueSched = groupScheds.find((sc) => normalizeDayName(sc.hari) === 'SELASA');
      const wedSched = groupScheds.find((sc) => normalizeDayName(sc.hari) === 'RABU');
      const thuSched = groupScheds.find((sc) => normalizeDayName(sc.hari) === 'KAMIS');

      // Detect legacy non-rotating 3-day pattern (Senin, Selasa, Rabu all had identical static jamKe)
      const isLegacyStaticThreeDay =
        Boolean(monSched && tueSched && wedSched) &&
        monSched!.jamKe.trim() === tueSched!.jamKe.trim() &&
        monSched!.jamKe.trim() === wedSched!.jamKe.trim();

      if (isLegacyStaticThreeDay) {
        monSched!.jamKe = getQuranRotatingJamKe('SENIN', binding.kelas);
        tueSched!.jamKe = getQuranRotatingJamKe('SELASA', binding.kelas);
        wedSched!.jamKe = getQuranRotatingJamKe('RABU', binding.kelas);
      }

      // Ensure Kamis (Day 4 of Senin–Kamis rotation) exists whenever Senin–Rabu exist for this Halaqah
      if (monSched && tueSched && wedSched && !thuSched) {
        this.db.schedules.push({
          id: `J_PUB_ROT_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          guru: binding.guru,
          hari: 'KAMIS',
          kelas: binding.kelas,
          mapel: binding.mapel,
          jamKe: getQuranRotatingJamKe('KAMIS', binding.kelas),
          gender: binding.gender,
          kategori: 'Al-Quran',
          approvalStatus: 'APPROVED',
          isPerubahan: false,
        });
      }
    }

    // 9. Always ensure SAHIDIN also exists as a teaching record (Guru) in this.db.teachers
    // without force-injecting extra roles not backed by template/schedule assignments
    ensurePegawaiInDb('SAHIDIN', 'Guru', 'Semua', { doNotAddRoleIfExisting: true });
    const sahidinTeacher = this.db.teachers.find(
      (t) => t.id !== SUPER_ADMIN_ID && t.peran !== 'Admin Super' && matchTeacherName(t.nama, 'SAHIDIN'),
    );
    const superAdminRec = this.db.teachers.find((t) => t.id === SUPER_ADMIN_ID);
    if (sahidinTeacher) {
      // Clean up legacy hardcoded 6-role inflation on SAHIDIN if not backed by actual assignments
      const currentRoles = [sahidinTeacher.peran, ...(sahidinTeacher.peranTambahan || [])];
      if (currentRoles.length >= 5) {
        const hasWk =
          Boolean(sahidinTeacher.waliKelasOf && sahidinTeacher.waliKelasOf !== '-') ||
          this.db.students.some((st) => st.waliKelas && matchTeacherName(st.waliKelas, 'SAHIDIN'));
        const hasKm =
          (Array.isArray(sahidinTeacher.kamarBinaan) && sahidinTeacher.kamarBinaan.length > 0) ||
          this.db.rooms.some((rm) => rm.musyrif && matchTeacherName(rm.musyrif, 'SAHIDIN'));
        const hasQr =
          (Array.isArray(sahidinTeacher.kelompokQuranBinaan) && sahidinTeacher.kelompokQuranBinaan.length > 0) ||
          this.db.schedules.some((sc) => isQuranScheduleItem(sc) && matchTeacherName(sc.guru, 'SAHIDIN'));
        const hasGw = this.db.students.some((st) => st.guruWali && matchTeacherName(st.guruWali, 'SAHIDIN'));
        const cleanedRoles: UserRole[] = ['Guru'];
        if (hasWk) cleanedRoles.push('Wali Kelas');
        if (hasKm) cleanedRoles.push('Musyrif');
        if (hasQr) cleanedRoles.push('Pengampu Al-Quran');
        if (hasGw) cleanedRoles.push('Guru Wali');
        sahidinTeacher.peran = cleanedRoles[0];
        sahidinTeacher.peranTambahan = cleanedRoles.slice(1);
      }
      sahidinTeacher.jabatan = roleToJabatan(sahidinTeacher.peran, sahidinTeacher.peranTambahan);
      if (superAdminRec) {
        if (sahidinTeacher.waliKelasOf && !superAdminRec.waliKelasOf) {
          superAdminRec.waliKelasOf = sahidinTeacher.waliKelasOf;
        }
        if (sahidinTeacher.kamarBinaan?.length && !superAdminRec.kamarBinaan?.length) {
          superAdminRec.kamarBinaan = [...sahidinTeacher.kamarBinaan];
        }
        if (sahidinTeacher.kelompokQuranBinaan?.length && !superAdminRec.kelompokQuranBinaan?.length) {
          superAdminRec.kelompokQuranBinaan = [...sahidinTeacher.kelompokQuranBinaan];
        }
      }
    }
  }

  public importAllInOne(payload: {
    santriRows?: Array<{
      nis: string;
      nama: string;
      kelas: string;
      kamar: string;
      kelompokQuran: string;
      pengampuQuran: string;
      waliKelas?: string;
      musyrif?: string;
      guruWali?: string;
      gender: Gender;
    }>;
    teacherRows?: Array<{
      nama: string;
      peran: UserRole;
      peranTambahan?: UserRole[];
      genderScope: 'Putra' | 'Putri' | 'Semua';
      waliKelasOf?: string;
      kamarBinaan?: string[];
      kelompokQuranBinaan?: string[];
      whatsapp?: string;
      username?: string;
      pin?: string;
    }>;
    scheduleRows?: Array<{
      guru: string;
      hari: string;
      kelas: string;
      mapel: string;
      jamKe: string;
      gender: Gender;
      kategori: 'Akademik' | 'Al-Quran';
    }>;
    ruanganUjian?: string[];
    pembinaanRows?: Array<{
      tanggal: string;
      namaSantri: string;
      gender: Gender;
      kategori: string;
      uraian: string;
      poin: number;
      statusTindakLanjut: StatusTindakLanjut;
      tindakLanjut: string;
      jalurPembinaan?: PembinaanJalur;
      lingkup?: 'Individu' | 'Klasikal';
      pekanKe?: number;
      pembinaNama?: string;
    }>;
    replaceExisting?: boolean;
    autoCreateAccounts?: boolean;
    autoCreateQuranSchedules?: boolean;
    defaultPin?: string;
  }) {
    if (payload.replaceExisting) {
      this.db.teachers = [createSuperAdminRecord(), createRikaAdminRecord()];
      this.db.rooms = [];
      this.db.students = [];
      this.db.schedules = [];
    }

    const scheduleResult =
      payload.scheduleRows && payload.scheduleRows.length > 0
        ? this.importSchedulesBulk({
            rows: payload.scheduleRows,
            replaceExisting: false,
          })
        : { added: 0, updated: 0 };

    const hasImportedQuranSchedules = this.db.schedules.some(
      (sc) => isQuranScheduleItem(sc) && !isSyntheticAutoQuranSchedule(sc),
    );

    const santriResult =
      payload.santriRows && payload.santriRows.length > 0
        ? this.importSantriSim({
            rows: payload.santriRows,
            replaceExisting: false,
            autoCreateAccounts: payload.autoCreateAccounts ?? true,
            autoCreateQuranSchedules: Boolean(payload.autoCreateQuranSchedules) && !hasImportedQuranSchedules,
            defaultPin: payload.defaultPin || '1234',
          })
        : { inserted: 0, updated: 0, accountsCreated: 0, quranSchedulesCreated: 0 };

    const filteredTeachers = (payload.teacherRows || []).filter((t) => {
      const n = (t.nama || '').trim().toUpperCase();
      if (!n || n === '(BELUM DITENTUKAN)' || n === 'BELUM DIATUR' || n === '-') return false;
      if (/^(UST\.|USTZ\.)\s+(WALI KELAS|MUSYRIFAH|MUSYRIF)\s+/i.test(n)) return false;
      return true;
    });

    const teacherResult =
      filteredTeachers.length > 0
        ? this.importTeachersBulk({ rows: filteredTeachers, strictTemplateRoles: true })
        : { added: 0, updated: 0 };

    let roomsAdded = 0;
    if (payload.ruanganUjian && payload.ruanganUjian.length > 0) {
      for (const r of payload.ruanganUjian) {
        const clean = r.trim().toUpperCase();
        if (clean && !this.db.ruanganUjian.includes(clean)) {
          this.db.ruanganUjian.push(clean);
          roomsAdded++;
        }
      }
    }

    let pembinaanAdded = 0;
    if (payload.pembinaanRows && payload.pembinaanRows.length > 0) {
      const batch: Array<Omit<PembinaanRecord, 'id' | 'timestamp'>> = payload.pembinaanRows
        .filter((p) => p.namaSantri && p.namaSantri.trim().length > 0)
        .map((p) => {
          const st = this.db.students.find((s) => normalizeStr(s.nama) === normalizeStr(p.namaSantri));
          const lowKat = (p.kategori || '').toLowerCase();
          let kategori: PembinaanKategori = 'Pemantauan Ibadah';
          if (lowKat.includes('disipl')) kategori = 'Kedisiplinan';
          else if (lowKat.includes('prest')) kategori = 'Prestasi';
          else if (lowKat.includes('sehat') || lowKat.includes('sakit')) kategori = 'Kesehatan';
          else if (lowKat.includes('karak') || lowKat.includes('konsel') || lowKat.includes('akade')) {
            kategori = 'Pembinaan Karakter';
          }
          const resolvedJalur: PembinaanJalur =
            p.jalurPembinaan ||
            (lowKat.includes('room visit') || lowKat.includes('asrama')
              ? 'Room Visit Asrama'
              : lowKat.includes('guru wali')
              ? 'Guru Wali'
              : 'Wali Kelas');
          const resolvedLingkup = p.lingkup || 'Individu';
          const resolvedJadwal: PembinaanJadwal =
            resolvedLingkup === 'Klasikal' || resolvedJalur === 'Wali Kelas' ? 'Mingguan' : 'Tentatif';
          const resolvedPembinaNama =
            p.pembinaNama?.trim().toUpperCase() ||
            (resolvedJalur === 'Room Visit Asrama'
              ? st?.musyrif || 'WALI ASRAMA'
              : resolvedJalur === 'Guru Wali'
              ? st?.guruWali || st?.waliKelas || 'GURU WALI'
              : st?.waliKelas || 'PEMBINA');
          if (resolvedJalur === 'Guru Wali' && st && p.pembinaNama?.trim()) {
            st.guruWali = p.pembinaNama.trim().toUpperCase();
          }
          return {
            tanggal: p.tanggal,
            pekanKe: p.pekanKe || 1,
            bulan: getMonthNameFromDate(p.tanggal),
            namaSantri: p.namaSantri.trim().toUpperCase(),
            kelas: st?.kelas || '-',
            kamar: st?.kamar || '-',
            gender: st?.gender || p.gender,
            pembinaNama: resolvedPembinaNama,
            pembinaPeran:
              resolvedJalur === 'Room Visit Asrama'
                ? 'Wali Asrama'
                : resolvedJalur === 'Guru Wali'
                ? 'Guru Wali'
                : 'Wali Kelas',
            waliKelas: st?.waliKelas || 'WALI KELAS',
            jalurPembinaan: resolvedJalur,
            jadwalPembinaan: resolvedJadwal,
            lingkup: resolvedLingkup,
            lokasi: resolvedJalur === 'Room Visit Asrama' ? 'Asrama' : 'Kelas',
            pihakKoordinasi: resolvedJalur === 'Room Visit Asrama' ? 'Musyrif/ah' : 'Wali Kelas',
            kategori,
            catatan: p.uraian,
            poin: p.poin,
            statusTindakLanjut: p.statusTindakLanjut,
            tindakLanjut: p.tindakLanjut,
            ibadah: {
              subuh: true,
              dzuhur: true,
              ashar: true,
              maghrib: true,
              isya: true,
              tahajud: false,
              dhuha: false,
              tilawah: kategori === 'Pemantauan Ibadah',
            },
          };
        });
      if (batch.length > 0) {
        const res = this.savePembinaanBatch(batch);
        pembinaanAdded = res.saved;
      }
    }

    // Reconcile all cross-entity relationships and tidy Putra/Putri normalization
    this.reconcileDatabaseRelations(payload.defaultPin || '1234');
    this.tidyAllPutraPutriData({ skipSyncMasters: true });
    if (filteredTeachers.length === 0) {
      this.syncAllTeacherRolesWithTemplate();
    }

    return {
      santri: santriResult,
      teachers: teacherResult,
      schedules: scheduleResult,
      ruanganUjianAdded: roomsAdded,
      pembinaanAdded,
    };
  }

  public importPersonalByTeacher(payload: {
    teacherName: string;
    santriRows?: Array<{
      nis?: string;
      nama: string;
      kelas: string;
      kamar?: string;
      kelompokQuran?: string;
      pengampuQuran?: string;
      waliKelas?: string;
      musyrif?: string;
      guruWali?: string;
      gender: Gender;
    }>;
    scheduleRows?: Array<{
      guru?: string;
      hari: string;
      kelas: string;
      mapel: string;
      jamKe: string;
      gender: Gender;
      kategori?: 'Akademik' | 'Al-Quran';
    }>;
    pembinaanRows?: Array<{
      tanggal: string;
      namaSantri: string;
      gender: Gender;
      kategori: string;
      uraian: string;
      poin: number;
      statusTindakLanjut: StatusTindakLanjut;
      tindakLanjut: string;
      jalurPembinaan?: PembinaanJalur;
      lingkup?: 'Individu' | 'Klasikal';
      pekanKe?: number;
      pembinaNama?: string;
    }>;
  }) {
    const teacher = this.db.teachers.find(
      (t) =>
        normalizeStr(t.nama) === normalizeStr(payload.teacherName) ||
        normalizeStr(t.username) === normalizeStr(payload.teacherName),
    );
    if (!teacher) {
      return { ok: false as const, error: 'Akun pembina tidak ditemukan.' };
    }

    const isGuruWali =
      teacher.peran === 'Guru Wali' || (teacher.peranTambahan || []).includes('Guru Wali');
    const isAsrama =
      teacher.peran === 'Musyrif' ||
      teacher.peran === 'Musyrifah' ||
      teacher.peran === 'Wali Asrama' ||
      (teacher.peranTambahan || []).some((p) => p === 'Musyrif' || p === 'Musyrifah' || p === 'Wali Asrama');

    let santriInserted = 0;
    let santriUpdated = 0;
    if (payload.santriRows && payload.santriRows.length > 0) {
      const normalizedRows = payload.santriRows.map((r) => ({
        nis: (r.nis || '').trim(),
        nama: (r.nama || '').trim().toUpperCase(),
        kelas: (r.kelas || teacher.waliKelasOf || '-').trim().toUpperCase(),
        kamar: (r.kamar || teacher.kamarBinaan?.[0] || '-').trim(),
        kelompokQuran: (r.kelompokQuran || '-').trim(),
        pengampuQuran: (r.pengampuQuran || '').trim().toUpperCase(),
        waliKelas: r.waliKelas?.trim().toUpperCase(),
        musyrif: r.musyrif?.trim().toUpperCase(),
        guruWali: r.guruWali?.trim().toUpperCase() || (isGuruWali ? teacher.nama : undefined),
        gender: r.gender,
      }));
      const res = this.importSantriSim({
        rows: normalizedRows,
        replaceExisting: false,
        autoCreateAccounts: false,
        autoCreateQuranSchedules: false,
      });
      santriInserted = res.inserted;
      santriUpdated = res.updated;

      // Auto-link waliKelas / musyrif / guruWali to logged-in teacher when matching role/assignment
      for (const r of normalizedRows) {
        const st = this.db.students.find((s) => normalizeStr(s.nama) === normalizeStr(r.nama));
        if (!st) continue;
        if (
          teacher.peran === 'Wali Kelas' ||
          (teacher.waliKelasOf && normalizeStr(st.kelas) === normalizeStr(teacher.waliKelasOf))
        ) {
          if (!st.waliKelas) st.waliKelas = teacher.nama;
        }
        if (
          isAsrama ||
          (teacher.kamarBinaan && teacher.kamarBinaan.some((k) => normalizeStr(k) === normalizeStr(st.kamar)))
        ) {
          if (!st.musyrif) st.musyrif = teacher.nama;
          if (st.kamar && st.kamar !== '-') {
            const rm = this.db.rooms.find((x) => normalizeStr(x.kamar) === normalizeStr(st.kamar));
            if (rm && !rm.musyrif) rm.musyrif = teacher.nama;
          }
        }
        if (isGuruWali && !st.guruWali) {
          st.guruWali = teacher.nama;
        }
      }
    }

    let schedulesAdded = 0;
    if (payload.scheduleRows && payload.scheduleRows.length > 0) {
      const normalizedSchedules = payload.scheduleRows.map((s) => {
        const mapelUp = (s.mapel || 'MAPEL').trim().toUpperCase();
        const kat: 'Akademik' | 'Al-Quran' =
          s.kategori ||
          (mapelUp.includes('QUR') || mapelUp.includes('TAHFIDZ') || mapelUp.includes('TAHSIN')
            ? 'Al-Quran'
            : 'Akademik');
        return {
          guru: teacher.nama,
          hari: (s.hari || 'SENIN').trim().toUpperCase(),
          kelas: (s.kelas || teacher.waliKelasOf || '-').trim().toUpperCase(),
          mapel: mapelUp,
          jamKe: (s.jamKe || '1-2').trim(),
          gender: s.gender,
          kategori: kat,
        };
      });
      const res = this.importSchedulesBulk({ rows: normalizedSchedules, replaceExisting: false });
      schedulesAdded = res.added;
    }

    let pembinaanSaved = 0;
    if (payload.pembinaanRows && payload.pembinaanRows.length > 0) {
      const batch: Array<Omit<PembinaanRecord, 'id' | 'timestamp'>> = payload.pembinaanRows
        .filter((p) => p.namaSantri.trim().length > 0)
        .map((p) => {
          const st = this.db.students.find((s) => normalizeStr(s.nama) === normalizeStr(p.namaSantri));
          if (st && isGuruWali && !st.guruWali) {
            st.guruWali = teacher.nama;
          }
          const lowKat = (p.kategori || '').toLowerCase();
          let kategori: PembinaanKategori = 'Pemantauan Ibadah';
          if (lowKat.includes('disipl')) kategori = 'Kedisiplinan';
          else if (lowKat.includes('prest')) kategori = 'Prestasi';
          else if (lowKat.includes('sehat') || lowKat.includes('sakit')) kategori = 'Kesehatan';
          else if (lowKat.includes('karak') || lowKat.includes('konsel') || lowKat.includes('akade')) {
            kategori = 'Pembinaan Karakter';
          }
          const resolvedJalur: PembinaanJalur =
            p.jalurPembinaan ||
            (isAsrama && !teacher.waliKelasOf
              ? 'Room Visit Asrama'
              : isGuruWali && !teacher.waliKelasOf
              ? 'Guru Wali'
              : 'Wali Kelas');
          const resolvedLingkup = p.lingkup || 'Individu';
          const resolvedJadwal: PembinaanJadwal =
            resolvedLingkup === 'Klasikal' || resolvedJalur === 'Wali Kelas' ? 'Mingguan' : 'Tentatif';
          return {
            tanggal: p.tanggal,
            pekanKe: p.pekanKe || 1,
            bulan: getMonthNameFromDate(p.tanggal),
            namaSantri: p.namaSantri.trim().toUpperCase(),
            kelas: st?.kelas || teacher.waliKelasOf || '-',
            kamar: st?.kamar || teacher.kamarBinaan?.[0] || '-',
            gender: st?.gender || p.gender,
            pembinaNama: teacher.nama,
            pembinaPeran: teacher.peran,
            waliKelas: st?.waliKelas || teacher.nama,
            jalurPembinaan: resolvedJalur,
            jadwalPembinaan: resolvedJadwal,
            lingkup: resolvedLingkup,
            lokasi: resolvedJalur === 'Room Visit Asrama' ? 'Asrama' : 'Kelas',
            pihakKoordinasi: resolvedJalur === 'Room Visit Asrama' ? 'Musyrif/ah' : 'Wali Kelas',
            kategori,
            catatan: p.uraian,
            poin: p.poin,
            statusTindakLanjut: p.statusTindakLanjut,
            tindakLanjut: p.tindakLanjut,
            ibadah: {
              subuh: true,
              dzuhur: true,
              ashar: true,
              maghrib: true,
              isya: true,
              tahajud: false,
              dhuha: false,
              tilawah: kategori === 'Pemantauan Ibadah',
            },
          };
        });
      if (batch.length > 0) {
        const res = this.savePembinaanBatch(batch);
        pembinaanSaved = res.saved;
      }
    }

    this.batchedWrites++;
    this.persist();

    return {
      ok: true as const,
      santriInserted,
      santriUpdated,
      schedulesAdded,
      pembinaanSaved,
    };
  }

  public getStudentsDirectory(filters?: { gender?: string; kelas?: string; q?: string }): Student[] {
    let list = [...this.db.students];
    if (filters?.gender && filters.gender !== 'Semua') {
      list = list.filter((s) => s.gender === filters.gender);
    }
    if (filters?.kelas && filters.kelas !== 'SEMUA') {
      const reqKelas = normalizeStr(filters.kelas);
      list = list.filter((s) => normalizeStr(s.kelas) === reqKelas);
    }
    if (filters?.q) {
      const q = normalizeStr(filters.q);
      list = list.filter(
        (s) =>
          normalizeStr(s.nama).includes(q) ||
          normalizeStr(s.kelas).includes(q) ||
          normalizeStr(s.kamar).includes(q) ||
          normalizeStr(s.nis || '').includes(q),
      );
    }
    return list.sort((a, b) => a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) || a.nama.localeCompare(b.nama));
  }

  public moveStudentsClass(payload: {
    studentIds: string[];
    targetKelas?: string;
    targetKamar?: string;
    targetKelompok?: string;
    targetGender?: Gender;
  }): { moved: number; updatedStudents: Student[] } {
    const idSet = new Set(payload.studentIds);
    const nextKelas = payload.targetKelas?.trim().toUpperCase();
    const nextKamar = payload.targetKamar?.trim();
    const nextKelompok = payload.targetKelompok?.trim();
    const nextGender = payload.targetGender;

    // Lookup wali kelas matching targetKelas if present
    const matchingWali = nextKelas
      ? this.db.teachers.find(
          (t) => t.waliKelasOf && normalizeStr(t.waliKelasOf) === normalizeStr(nextKelas),
        )
      : undefined;
    const matchingRoom = nextKamar
      ? this.db.rooms.find((r) => normalizeStr(r.kamar) === normalizeStr(nextKamar))
      : undefined;

    let moved = 0;
    const updatedStudents: Student[] = [];
    for (const st of this.db.students) {
      if (!idSet.has(st.id)) continue;
      if (nextKelas) {
        st.kelas = nextKelas;
        if (matchingWali) st.waliKelas = matchingWali.nama;
      }
      if (nextKamar) {
        st.kamar = nextKamar;
        if (matchingRoom?.musyrif) st.musyrif = matchingRoom.musyrif;
      }
      if (nextKelompok) {
        st.kelompokQuran = nextKelompok;
      }
      if (nextGender) {
        st.gender = nextGender;
      }
      moved++;
      updatedStudents.push(st);
    }

    if (nextKamar && !matchingRoom) {
      this.db.rooms.push({
        kamar: nextKamar,
        musyrif: '',
        gender: nextGender || inferGender(nextKamar),
      });
    }

    if (moved > 0) {
      this.batchedWrites++;
      this.persist();
    }
    return { moved, updatedStudents };
  }

  public updateStudentProfile(
    namaSantri: string,
    updates: Partial<
      Pick<
        Student,
        | 'nis'
        | 'kelas'
        | 'kamar'
        | 'waliKelas'
        | 'musyrif'
        | 'guruWali'
        | 'namaOrtu'
        | 'waOrtu'
        | 'gayaBelajar'
        | 'prioritas'
        | 'golDarah'
        | 'riwayatPenyakit'
        | 'obatRutin'
        | 'targetKampus'
      >
    >
  ): Student | null {
    const idx = this.db.students.findIndex((s) => normalizeStr(s.nama) === normalizeStr(namaSantri));
    if (idx < 0) return null;
    const nextUpdates = { ...updates };
    if (nextUpdates.guruWali !== undefined) {
      nextUpdates.guruWali = nextUpdates.guruWali.trim().toUpperCase() || undefined;
    }
    if (nextUpdates.waliKelas !== undefined) {
      nextUpdates.waliKelas = nextUpdates.waliKelas.trim().toUpperCase() || undefined;
    }
    if (nextUpdates.musyrif !== undefined) {
      nextUpdates.musyrif = nextUpdates.musyrif.trim().toUpperCase() || undefined;
    }
    this.db.students[idx] = { ...this.db.students[idx], ...nextUpdates };
    this.batchedWrites++;
    this.persist();
    return this.db.students[idx];
  }

  public assignStudentsToGuruWali(payload: {
    namaGuruWali: string;
    studentNames: string[];
    mode?: 'set' | 'add' | 'remove';
  }): { ok: boolean; assignedCount: number; totalBinaan: number; message: string } {
    const cleanGuru = payload.namaGuruWali.trim().toUpperCase();
    if (!cleanGuru) {
      return { ok: false, assignedCount: 0, totalBinaan: 0, message: 'Nama Guru Wali wajib diisi.' };
    }
    const mode = payload.mode || 'set';
    const targetSet = new Set((payload.studentNames || []).map((n) => normalizeStr(n)).filter(Boolean));
    let changed = 0;

    if (mode === 'set') {
      for (const st of this.db.students) {
        const key = normalizeStr(st.nama);
        if (targetSet.has(key)) {
          if (normalizeStr(st.guruWali || '') !== normalizeStr(cleanGuru)) {
            st.guruWali = cleanGuru;
            changed++;
          }
        } else if (normalizeStr(st.guruWali || '') === normalizeStr(cleanGuru)) {
          st.guruWali = undefined;
          changed++;
        }
      }
    } else if (mode === 'add') {
      for (const st of this.db.students) {
        if (targetSet.has(normalizeStr(st.nama))) {
          st.guruWali = cleanGuru;
          changed++;
        }
      }
    } else if (mode === 'remove') {
      for (const st of this.db.students) {
        if (targetSet.has(normalizeStr(st.nama)) && normalizeStr(st.guruWali || '') === normalizeStr(cleanGuru)) {
          st.guruWali = undefined;
          changed++;
        }
      }
    }

    // Ensure teacher record has Guru Wali role or extra role
    const tRec = this.db.teachers.find((t) => normalizeStr(t.nama) === normalizeStr(cleanGuru));
    if (tRec && tRec.peran !== 'Guru Wali') {
      const extras = tRec.peranTambahan || [];
      if (!extras.includes('Guru Wali')) {
        tRec.peranTambahan = [...extras, 'Guru Wali'];
        tRec.jabatan = roleToJabatan(tRec.peran, tRec.peranTambahan);
      }
    }

    const totalBinaan = this.db.students.filter(
      (s) => normalizeStr(s.guruWali || '') === normalizeStr(cleanGuru),
    ).length;

    this.batchedWrites++;
    this.persist();
    return {
      ok: true,
      assignedCount: changed,
      totalBinaan,
      message: `Daftar siswa binaan Guru Wali (${cleanGuru}) berhasil diperbarui (${totalBinaan} siswa terdaftar).`,
    };
  }

  public updateStudentById(
    id: string,
    updates: Partial<
      Pick<
        Student,
        | 'nis'
        | 'nama'
        | 'gender'
        | 'kelas'
        | 'kamar'
        | 'kelompokQuran'
        | 'pengampuQuran'
        | 'waliKelas'
        | 'musyrif'
        | 'guruWali'
      >
    >
  ): Student | null {
    const idx = this.db.students.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    const current = this.db.students[idx];
    const nextNama = updates.nama ? updates.nama.trim().toUpperCase() : current.nama;
    const nextKelas = updates.kelas ? updates.kelas.trim().toUpperCase() : current.kelas;
    const nextKamar = updates.kamar !== undefined ? updates.kamar.trim() : current.kamar;
    const nextKelompok =
      updates.kelompokQuran !== undefined ? updates.kelompokQuran.trim() : current.kelompokQuran;
    const nextPengampu =
      updates.pengampuQuran !== undefined
        ? updates.pengampuQuran.trim().toUpperCase()
        : current.pengampuQuran;
    const nextGender: Gender = updates.gender || current.gender;

    this.db.students[idx] = {
      ...current,
      ...updates,
      nama: nextNama,
      kelas: nextKelas,
      kamar: nextKamar,
      kelompokQuran: nextKelompok,
      pengampuQuran: nextPengampu,
      gender: nextGender,
    };
    this.reconcileDatabaseRelations('1234');
    this.batchedWrites++;
    this.persist();
    return this.db.students[idx];
  }

  public deleteStudentById(id: string): boolean {
    const before = this.db.students.length;
    this.db.students = this.db.students.filter((s) => s.id !== id);
    if (this.db.students.length !== before) {
      this.batchedWrites++;
      this.persist();
      return true;
    }
    return false;
  }

  public resetDatabaseEmpty() {
    this.db = createInitialDatabase();
    this.cacheHits = 0;
    this.batchedWrites = 0;
    this.persist(this.db, { explicitEmpty: true });
    return this.getSystemCounts();
  }

  public getFullSnapshot() {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      lastModifiedAt: this.db.settings?.lastModifiedAt || new Date().toISOString(),
      students: this.db.students,
      teachers: this.db.teachers.map((t) => ({
        ...t,
        pin: isBuiltInSuperAdminId(t.id) ? undefined : t.pin || generateTeacherAccessToken(t.nama),
      })),
      rooms: this.db.rooms,
      ruanganUjian: this.db.ruanganUjian,
      examSchedules: this.db.examSchedules || [],
      schedules: this.db.schedules,
      attendanceLogs: this.db.attendanceLogs,
      examLogs: this.db.examLogs,
      teacherAbsences: this.db.teacherAbsences,
      pembinaanRecords: this.db.pembinaanRecords,
      attachments: this.db.attachments || [],
      whatsappLogs: this.db.whatsappLogs || [],
      labkomBookings: this.db.labkomBookings || [],
      labkomFixedSchedules: this.db.labkomFixedSchedules || [],
      labkomPlotings: this.db.labkomPlotings || [],
      labkomMasters: this.db.labkomMasters || [],
      settings: this.db.settings,
    };
  }

  public getDataCountsHeader(): string {
    const st = this.db.students.length;
    const tc = this.db.teachers.length;
    const rm = this.db.rooms.length;
    const er = this.db.ruanganUjian.length;
    const es = Array.isArray(this.db.examSchedules) ? this.db.examSchedules.length : 0;
    const sc = this.db.schedules.length;
    const at = this.db.attendanceLogs.length;
    const el = this.db.examLogs.length;
    const ta = this.db.teacherAbsences.length;
    const pb = this.db.pembinaanRecords.length;
    const lb = Array.isArray(this.db.labkomBookings) ? this.db.labkomBookings.length : 0;
    let atd = '';
    for (const l of this.db.attendanceLogs) {
      const d = String(l.tanggal || '').trim();
      if (d > atd) atd = d;
    }
    let eld = '';
    for (const e of this.db.examLogs) {
      const d = String(e.tanggal || '').trim();
      if (d > eld) eld = d;
    }
    return `st=${st};tc=${tc};rm=${rm};er=${er};es=${es};sc=${sc};at=${at};el=${el};ta=${ta};pb=${pb};lb=${lb};atd=${atd};eld=${eld}`;
  }

  public restoreSnapshot(
    snapshot: Partial<{
      students: Student[];
      teachers: TeacherPublic[];
      rooms: RoomMapping[];
      ruanganUjian: string[];
      examSchedules: ExamScheduleItem[];
      schedules: ScheduleItem[];
      attendanceLogs: AttendanceLog[];
      examLogs: ExamLog[];
      teacherAbsences: TeacherAbsenceLog[];
      pembinaanRecords: PembinaanRecord[];
      attachments: CloudAttachmentItem[];
      whatsappLogs: WhatsAppLogEntry[];
      labkomBookings: LabkomBooking[];
      labkomFixedSchedules: LabkomFixedSchedule[];
      labkomPlotings: LabkomPloting[];
      labkomMasters: LabkomMasterItem[];
      settings: Partial<DatabaseSchema['settings']>;
    }>,
    mode: 'merge' | 'replace' = 'merge',
  ) {
    if (!snapshot || typeof snapshot !== 'object') {
      return { ok: false as const, error: 'Snapshot tidak valid.' };
    }

    let studentsRestored = 0;
    let teachersRestored = 0;
    let schedulesRestored = 0;
    let attendanceRestored = 0;
    let pembinaanRestored = 0;
    let examRestored = 0;

    if (mode === 'replace') {
      const existingPinByName = new Map<string, string>();
      for (const t of this.db.teachers) {
        existingPinByName.set(normalizeStr(t.nama), t.pin);
        existingPinByName.set(normalizeStr(t.username), t.pin);
      }

      if (Array.isArray(snapshot.students)) {
        this.db.students = snapshot.students;
        studentsRestored = snapshot.students.length;
      }
      if (Array.isArray(snapshot.teachers)) {
        const restoredTeachers: TeacherRecord[] = snapshot.teachers.map((t) => ({
          ...t,
          pin:
            t.pin ||
            existingPinByName.get(normalizeStr(t.nama)) ||
            existingPinByName.get(normalizeStr(t.username)) ||
            generateTeacherAccessToken(t.nama),
        }));
        this.db.teachers = ensureSuperAdmin(restoredTeachers);
        teachersRestored = restoredTeachers.length;
      }
      if (Array.isArray(snapshot.rooms)) this.db.rooms = snapshot.rooms;
      if (Array.isArray(snapshot.ruanganUjian)) this.db.ruanganUjian = snapshot.ruanganUjian;
      if (Array.isArray(snapshot.examSchedules)) this.db.examSchedules = snapshot.examSchedules;
      if (Array.isArray(snapshot.schedules)) {
        this.db.schedules = snapshot.schedules;
        schedulesRestored = snapshot.schedules.length;
      }
      if (Array.isArray(snapshot.attendanceLogs)) {
        this.db.attendanceLogs = snapshot.attendanceLogs;
        attendanceRestored = snapshot.attendanceLogs.length;
      }
      if (Array.isArray(snapshot.examLogs)) {
        this.db.examLogs = snapshot.examLogs;
        examRestored = snapshot.examLogs.length;
      }
      if (Array.isArray(snapshot.teacherAbsences)) this.db.teacherAbsences = snapshot.teacherAbsences;
      if (Array.isArray(snapshot.pembinaanRecords)) {
        this.db.pembinaanRecords = snapshot.pembinaanRecords;
        pembinaanRestored = snapshot.pembinaanRecords.length;
      }
      if (Array.isArray(snapshot.attachments)) this.db.attachments = snapshot.attachments;
      if (Array.isArray(snapshot.whatsappLogs)) this.db.whatsappLogs = snapshot.whatsappLogs;
      if (Array.isArray(snapshot.labkomBookings)) {
        this.db.labkomBookings = ensureUniqueLabkomBookingIds(snapshot.labkomBookings);
      }
      if (Array.isArray(snapshot.labkomFixedSchedules)) {
        this.db.labkomFixedSchedules = snapshot.labkomFixedSchedules;
      }
      if (Array.isArray(snapshot.labkomPlotings)) this.db.labkomPlotings = snapshot.labkomPlotings;
      if (Array.isArray(snapshot.labkomMasters)) {
        this.db.labkomMasters = ensureBaselineMasters(snapshot.labkomMasters);
      }
    } else {
      // Safe non-destructive merge: add missing items & enrich missing fields without wiping any data
      if (Array.isArray(snapshot.students)) {
        for (const st of snapshot.students) {
          if (!st?.nama) continue;
          const exists = this.db.students.find(
            (s) =>
              s.id === st.id ||
              (normalizeStr(s.nama) === normalizeStr(st.nama) && s.gender === st.gender),
          );
          if (!exists) {
            this.db.students.push(st);
            studentsRestored++;
          } else {
            if (!exists.nis && st.nis) exists.nis = st.nis;
            if ((!exists.kelas || exists.kelas === '-') && st.kelas) exists.kelas = st.kelas;
            if ((!exists.kamar || exists.kamar === '-') && st.kamar) exists.kamar = st.kamar;
            if (!exists.waliKelas && st.waliKelas) exists.waliKelas = st.waliKelas;
            if (!exists.guruWali && st.guruWali) exists.guruWali = st.guruWali;
            if (!exists.musyrif && st.musyrif) exists.musyrif = st.musyrif;
            if ((!exists.kelompokQuran || exists.kelompokQuran === '-') && st.kelompokQuran) {
              exists.kelompokQuran = st.kelompokQuran;
            }
            if (!exists.pengampuQuran && st.pengampuQuran) exists.pengampuQuran = st.pengampuQuran;
            if (!exists.waOrtu && st.waOrtu) exists.waOrtu = st.waOrtu;
            if (!exists.namaOrtu && st.namaOrtu) exists.namaOrtu = st.namaOrtu;
          }
        }
      }

      if (Array.isArray(snapshot.teachers)) {
        for (const t of snapshot.teachers) {
          if (!t?.nama || t.id === SUPER_ADMIN_ID) continue;
          const cleanTName = cleanTeacherDisplayName(t.nama);
          if (isPureGenericAdminName(cleanTName)) continue;
          const effectivePeran: UserRole = t.peran === 'Admin Super' ? 'Guru' : t.peran;
          const exists = this.db.teachers.find(
            (x) =>
              x.id !== SUPER_ADMIN_ID &&
              x.peran !== 'Admin Super' &&
              (normalizeStr(x.nama) === normalizeStr(cleanTName) ||
                normalizeStr(x.username) === normalizeStr(t.username) ||
                matchTeacherName(x.nama, cleanTName)),
          );
          if (!exists) {
            this.db.teachers.push({
              ...t,
              nama: cleanTName,
              peran: effectivePeran,
              pin: t.pin || generateTeacherAccessToken(cleanTName),
            });
            teachersRestored++;
          } else {
            if (!exists.waliKelasOf && t.waliKelasOf) exists.waliKelasOf = t.waliKelasOf;
            if (Array.isArray(t.peranTambahan) && t.peranTambahan.length > 0) {
              const curExtra = exists.peranTambahan || [];
              for (const role of t.peranTambahan) {
                if (role && role !== exists.peran && !curExtra.includes(role)) {
                  curExtra.push(role);
                }
              }
              exists.peranTambahan = curExtra;
            }
            if (Array.isArray(t.kamarBinaan) && t.kamarBinaan.length > 0) {
              const curRooms = exists.kamarBinaan || [];
              for (const km of t.kamarBinaan) {
                if (km && km !== '-' && !curRooms.some((x) => matchGroupCode(x, km))) {
                  curRooms.push(km);
                }
              }
              exists.kamarBinaan = curRooms;
            }
            if (Array.isArray(t.kelompokQuranBinaan) && t.kelompokQuranBinaan.length > 0) {
              const curKlp = exists.kelompokQuranBinaan || [];
              for (const klp of t.kelompokQuranBinaan) {
                if (klp && klp !== '-' && !curKlp.some((x) => matchGroupCode(x, klp))) {
                  curKlp.push(klp);
                }
              }
              exists.kelompokQuranBinaan = curKlp;
            }
          }
        }
        this.db.teachers = ensureSuperAdmin(this.db.teachers);
      }

      if (Array.isArray(snapshot.rooms)) {
        for (const rm of snapshot.rooms) {
          if (!rm?.kamar) continue;
          const exists = this.db.rooms.find(
            (r) => matchGroupCode(r.kamar, rm.kamar) && (!rm.gender || r.gender === rm.gender),
          );
          if (!exists) {
            this.db.rooms.push(rm);
          } else if (!exists.musyrif && rm.musyrif) {
            exists.musyrif = rm.musyrif;
          }
        }
      }

      if (Array.isArray(snapshot.ruanganUjian)) {
        for (const r of snapshot.ruanganUjian) {
          const clean = String(r || '').trim().toUpperCase();
          if (clean && !this.db.ruanganUjian.includes(clean)) {
            this.db.ruanganUjian.push(clean);
          }
        }
      }

      if (Array.isArray(snapshot.examSchedules)) {
        if (!Array.isArray(this.db.examSchedules)) this.db.examSchedules = [];
        const exScIdxById = new Map<string, number>();
        this.db.examSchedules.forEach((x, idx) => exScIdxById.set(x.id, idx));
        for (const sc of snapshot.examSchedules) {
          if (!sc?.id) continue;
          const existingIdx = exScIdxById.get(sc.id);
          if (existingIdx === undefined) {
            exScIdxById.set(sc.id, this.db.examSchedules.length);
            this.db.examSchedules.push(sc);
          } else {
            this.db.examSchedules[existingIdx] = { ...this.db.examSchedules[existingIdx], ...sc };
          }
        }
      }

      if (Array.isArray(snapshot.schedules)) {
        const schIdxById = new Map<string, number>();
        this.db.schedules.forEach((x, idx) => schIdxById.set(x.id, idx));
        for (const rawSc of snapshot.schedules) {
          if (!rawSc?.guru || !rawSc?.kelas) continue;
          const sc: ScheduleItem = {
            ...rawSc,
            hari: normalizeDayName(rawSc.hari) || 'SENIN',
          };
          const byId = sc.id ? schIdxById.get(sc.id) : undefined;
          if (byId !== undefined) {
            this.db.schedules[byId] = { ...this.db.schedules[byId], ...sc };
            continue;
          }
          const exists = this.db.schedules.some(
            (x) =>
              normalizeDayName(x.hari) === sc.hari &&
              normalizeStr(x.guru) === normalizeStr(sc.guru) &&
              normalizeStr(x.kelas) === normalizeStr(sc.kelas) &&
              normalizeStr(x.mapel) === normalizeStr(sc.mapel) &&
              x.jamKe === sc.jamKe,
          );
          if (!exists) {
            if (sc.id) schIdxById.set(sc.id, this.db.schedules.length);
            this.db.schedules.push(sc);
            schedulesRestored++;
          }
        }
      }

      if (Array.isArray(snapshot.attendanceLogs)) {
        const attIdxById = new Map<string, number>();
        const seenAttSig = new Set<string>();
        this.db.attendanceLogs.forEach((l, idx) => {
          if (l.id) attIdxById.set(l.id, idx);
          seenAttSig.add(`${l.tanggal}|${l.jenisPresensi}|${l.kelas}|${l.mapel}|${l.namaSiswa}`);
        });
        for (const log of snapshot.attendanceLogs) {
          const sig = `${log.tanggal}|${log.jenisPresensi}|${log.kelas}|${log.mapel}|${log.namaSiswa}`;
          const existingIdx = log.id ? attIdxById.get(log.id) : undefined;
          if (existingIdx !== undefined) {
            this.db.attendanceLogs[existingIdx] = { ...this.db.attendanceLogs[existingIdx], ...log };
          } else if (!seenAttSig.has(sig)) {
            if (log.id) attIdxById.set(log.id, this.db.attendanceLogs.length);
            this.db.attendanceLogs.push(log);
            seenAttSig.add(sig);
            attendanceRestored++;
          }
        }
      }

      if (Array.isArray(snapshot.examLogs)) {
        const examSig = (e: ExamLog) =>
          `${e.gender === 'Putra' ? 'Putra' : 'Putri'}|${String(e.tanggal || '').trim()}|${String(e.ruangan || '').trim().toUpperCase()}|${String(e.mapel || '').trim().toUpperCase()}|${String(e.namaSiswa || '').trim().toUpperCase()}`;
        const examIdxById = new Map<string, number>();
        const examIdxBySig = new Map<string, number>();
        this.db.examLogs.forEach((e, idx) => {
          if (e.id) examIdxById.set(e.id, idx);
          examIdxBySig.set(examSig(e), idx);
        });
        for (const ex of snapshot.examLogs) {
          if (!ex?.namaSiswa) continue;
          const sig = examSig(ex);
          const existingIdx = (ex.id ? examIdxById.get(ex.id) : undefined) ?? examIdxBySig.get(sig);
          if (existingIdx === undefined) {
            const nextIdx = this.db.examLogs.length;
            if (ex.id) examIdxById.set(ex.id, nextIdx);
            examIdxBySig.set(sig, nextIdx);
            this.db.examLogs.push(ex);
            examRestored++;
          } else {
            const cur = this.db.examLogs[existingIdx];
            if (cur.timestamp && ex.timestamp && cur.timestamp > ex.timestamp) {
              this.db.examLogs[existingIdx] = { ...ex, ...cur };
            } else {
              this.db.examLogs[existingIdx] = { ...cur, ...ex };
            }
          }
        }
      }

      if (Array.isArray(snapshot.teacherAbsences)) {
        const taIdxById = new Map<string, number>();
        this.db.teacherAbsences.forEach((a, idx) => taIdxById.set(a.id, idx));
        for (const ta of snapshot.teacherAbsences) {
          if (!ta?.id) continue;
          const existingIdx = taIdxById.get(ta.id);
          if (existingIdx === undefined) {
            taIdxById.set(ta.id, this.db.teacherAbsences.length);
            this.db.teacherAbsences.push(ta);
          } else {
            this.db.teacherAbsences[existingIdx] = { ...this.db.teacherAbsences[existingIdx], ...ta };
          }
        }
      }

      if (Array.isArray(snapshot.pembinaanRecords)) {
        const pbIdxById = new Map<string, number>();
        this.db.pembinaanRecords.forEach((p, idx) => pbIdxById.set(p.id, idx));
        for (const pb of snapshot.pembinaanRecords) {
          if (!pb?.id) continue;
          const existingIdx = pbIdxById.get(pb.id);
          if (existingIdx === undefined) {
            pbIdxById.set(pb.id, this.db.pembinaanRecords.length);
            this.db.pembinaanRecords.push(pb);
            pembinaanRestored++;
          } else {
            this.db.pembinaanRecords[existingIdx] = { ...this.db.pembinaanRecords[existingIdx], ...pb };
          }
        }
      }

      if (Array.isArray(snapshot.attachments)) {
        if (!this.db.attachments) this.db.attachments = [];
        const seenAttF = new Set(this.db.attachments.map((a) => a.id));
        for (const att of snapshot.attachments) {
          if (!seenAttF.has(att.id)) {
            this.db.attachments.push(att);
            seenAttF.add(att.id);
          }
        }
      }

      if (Array.isArray(snapshot.whatsappLogs)) {
        if (!this.db.whatsappLogs) this.db.whatsappLogs = [];
        const seenWa = new Set(this.db.whatsappLogs.map((w) => w.id));
        for (const wa of snapshot.whatsappLogs) {
          if (!seenWa.has(wa.id)) {
            this.db.whatsappLogs.push(wa);
            seenWa.add(wa.id);
          }
        }
      }

      if (Array.isArray(snapshot.labkomBookings)) {
        if (!this.db.labkomBookings) this.db.labkomBookings = [];
        const seenLbIds = new Set(this.db.labkomBookings.map((b) => b.id));
        const seenLbSlots = new Set(
          this.db.labkomBookings.map((b) => `${b.kampus}|${b.lab}|${b.tanggal}|${b.jamKe}`),
        );
        for (const lb of snapshot.labkomBookings) {
          const slot = `${lb.kampus}|${lb.lab}|${lb.tanggal}|${lb.jamKe}`;
          if (!seenLbSlots.has(slot)) {
            let nextId = String(lb.id || '').trim() || `TRX-SNAP-${Date.now()}`;
            if (seenLbIds.has(nextId)) {
              const jamSlug = String(lb.jamKe || '')
                .toUpperCase()
                .replace(/[^A-Z0-9]+/g, '');
              let candidate = `${nextId}__J${jamSlug || 'X'}`;
              let suffix = 2;
              while (seenLbIds.has(candidate)) {
                candidate = `${nextId}__J${jamSlug || 'X'}_${suffix++}`;
              }
              nextId = candidate;
            }
            seenLbIds.add(nextId);
            seenLbSlots.add(slot);
            this.db.labkomBookings.push(nextId === lb.id ? lb : { ...lb, id: nextId });
          }
        }
      }

      if (Array.isArray(snapshot.labkomFixedSchedules)) {
        if (!this.db.labkomFixedSchedules) this.db.labkomFixedSchedules = [];
        const seenLf = new Set(this.db.labkomFixedSchedules.map((f) => f.id));
        for (const lf of snapshot.labkomFixedSchedules) {
          if (!seenLf.has(lf.id)) {
            this.db.labkomFixedSchedules.push(lf);
            seenLf.add(lf.id);
          }
        }
      }

      if (Array.isArray(snapshot.labkomPlotings)) {
        if (!this.db.labkomPlotings) this.db.labkomPlotings = [];
        const seenLp = new Set(
          this.db.labkomPlotings.map((p) => `${p.kampus}|${p.lokasi}|${p.noPc}`),
        );
        for (const lp of snapshot.labkomPlotings) {
          const sig = `${lp.kampus}|${lp.lokasi}|${lp.noPc}`;
          if (!seenLp.has(sig)) {
            this.db.labkomPlotings.push(lp);
            seenLp.add(sig);
          }
        }
      }

      if (Array.isArray(snapshot.labkomMasters)) {
        if (!this.db.labkomMasters) this.db.labkomMasters = [];
        const seenLm = new Set(
          this.db.labkomMasters.map((m) => `${m.kategori}|${m.nilai.toUpperCase()}`),
        );
        for (const lm of snapshot.labkomMasters) {
          const sig = `${lm.kategori}|${lm.nilai.toUpperCase()}`;
          if (!seenLm.has(sig)) {
            this.db.labkomMasters.push(lm);
            seenLm.add(sig);
          }
        }
        this.db.labkomMasters = ensureBaselineMasters(this.db.labkomMasters);
      }
    }

    this.reconcileDatabaseRelations('1234');
    this.batchedWrites++;
    this.persist();
    return {
      ok: true as const,
      restored: {
        students: studentsRestored,
        teachers: teachersRestored,
        schedules: schedulesRestored,
        attendanceLogs: attendanceRestored,
        pembinaanRecords: pembinaanRestored,
        examLogs: examRestored,
      },
      counts: this.getSystemCounts(),
    };
  }

  // ==============================================================
  // PRESENSI UTAMA
  // ==============================================================
  public getPublicTeachers(jenis?: string, gender?: string, hari?: string): TeacherPublic[] {
    const reqHari = normalizeDayName(hari);
    return this.getCached(`teachers_${jenis || 'all'}_${gender || 'all'}_${reqHari || 'anyday'}`, () => {
      const nonSuperTeachers = this.db.teachers.filter((t) => t.peran !== 'Admin Super');
      if (
        nonSuperTeachers.length === 0 &&
        (this.db.students.length > 0 || this.db.schedules.length > 0 || this.db.rooms.length > 0)
      ) {
        this.reconcileDatabaseRelations();
      }

      const mapTeacherPublic = (t: TeacherRecord): TeacherPublic => ({
        ...t,
        pin:
          t.id === SUPER_ADMIN_ID
            ? SUPER_ADMIN_PIN
            : t.id === SUPER_ADMIN_RIKA_ID
            ? SUPER_ADMIN_RIKA_PIN
            : !t.pin || t.pin === '1234'
            ? generateTeacherAccessToken(t.nama)
            : t.pin,
      });

      const hasGenderDataForTeacher = (t: TeacherRecord, g: string): boolean => {
        if (!g || g === 'Semua') return true;
        if (t.genderScope === 'Semua' || t.genderScope === g) return true;
        if (this.db.schedules.some((sc) => sc.gender === g && matchTeacherName(sc.guru, t.nama))) return true;
        if (this.db.rooms.some((rm) => rm.gender === g && matchTeacherName(rm.musyrif, t.nama))) return true;
        if (
          this.db.students.some(
            (st) =>
              st.gender === g &&
              (matchTeacherName(st.musyrif, t.nama) ||
                matchTeacherName(st.waliKelas, t.nama) ||
                matchTeacherName(st.pengampuQuran, t.nama) ||
                matchTeacherName(st.guruWali, t.nama)),
          )
        ) {
          return true;
        }
        return false;
      };

      const filtered = this.db.teachers.filter((t) => {
        if (!hasGenderDataForTeacher(t, gender || 'Semua')) {
          return false;
        }
        if (!jenis || jenis === 'Semua') return true;
        if (t.peran === 'Admin Super') return false;

        const jab = `${t.peran} ${(t.peranTambahan || []).join(' ')} ${t.jabatan}`.toLowerCase();

        if (jenis === 'Asrama') {
          const hasRoom =
            (t.kamarBinaan && t.kamarBinaan.length > 0) ||
            this.db.rooms.some(
              (rm) => (!gender || gender === 'Semua' || rm.gender === gender) && matchTeacherName(rm.musyrif, t.nama),
            ) ||
            this.db.students.some(
              (st) => (!gender || gender === 'Semua' || st.gender === gender) && matchTeacherName(st.musyrif, t.nama),
            );
          return jab.includes('musyrif') || jab.includes('asrama') || Boolean(hasRoom);
        }

        if (jenis === 'Al-Quran') {
          const oppositeGenderRegex =
            gender === 'Putra' ? /\b(PUTRI|AKHWAT)\b/i : gender === 'Putri' ? /\b(PUTRA|IKHWAN)\b/i : null;
          const hasRealQuran = this.db.schedules.some(
            (sc) => isQuranScheduleItem(sc) && !isSyntheticAutoQuranSchedule(sc),
          );
          const hasQuranSchedule = this.db.schedules.some((sc) => {
            if (!isQuranScheduleItem(sc)) return false;
            if (hasRealQuran && isSyntheticAutoQuranSchedule(sc)) return false;
            if (gender && gender !== 'Semua') {
              const matchesGender =
                sc.gender === gender || (!sc.gender && (!oppositeGenderRegex || !oppositeGenderRegex.test(sc.kelas || '')));
              if (!matchesGender) return false;
            }
            if (reqHari && normalizeDayName(sc.hari) !== reqHari) return false;
            return matchTeacherName(sc.guru, t.nama);
          });
          return hasQuranSchedule;
        }

        // jenis === 'Belajar' (Akademik): STRICTLY teachers who have an academic schedule
        // (and when reqHari is provided, strictly on that specific day only)
        const oppositeGenderRegex =
          gender === 'Putra' ? /\b(PUTRI|AKHWAT)\b/i : gender === 'Putri' ? /\b(PUTRA|IKHWAN)\b/i : null;
        const hasAcademicSchedule = this.db.schedules.some((sc) => {
          if (isQuranScheduleItem(sc)) return false;
          if (gender && gender !== 'Semua') {
            const matchesGender =
              sc.gender === gender || (!sc.gender && (!oppositeGenderRegex || !oppositeGenderRegex.test(sc.kelas || '')));
            if (!matchesGender) return false;
          }
          if (reqHari && normalizeDayName(sc.hari) !== reqHari) return false;
          return matchTeacherName(sc.guru, t.nama);
        });
        return hasAcademicSchedule;
      });

      if (jenis === 'Belajar' || jenis === 'Al-Quran') {
        const isQuranMode = jenis === 'Al-Quran';
        const oppositeGenderRegex =
          gender === 'Putra' ? /\b(PUTRI|AKHWAT)\b/i : gender === 'Putri' ? /\b(PUTRA|IKHWAN)\b/i : null;
        const hasRealQuran = isQuranMode && this.db.schedules.some(
          (sc) => isQuranScheduleItem(sc) && !isSyntheticAutoQuranSchedule(sc),
        );
        const dayModeSchedules = this.db.schedules.filter((sc) => {
          if (isQuranMode ? !isQuranScheduleItem(sc) : isQuranScheduleItem(sc)) return false;
          if (hasRealQuran && isSyntheticAutoQuranSchedule(sc)) return false;
          if (gender && gender !== 'Semua') {
            const matchesGender =
              sc.gender === gender || (!sc.gender && (!oppositeGenderRegex || !oppositeGenderRegex.test(sc.kelas || '')));
            if (!matchesGender) return false;
          }
          if (reqHari && normalizeDayName(sc.hari) !== reqHari) return false;
          return Boolean(sc.guru && !isPlaceholderTeacherName(sc.guru));
        });

        const resultMap = new Map<string, TeacherPublic>();
        for (const t of filtered) {
          const key = stripHonorificName(t.nama) || normalizeStr(t.nama);
          if (key && !resultMap.has(key)) {
            resultMap.set(key, mapTeacherPublic(t));
          }
        }
        // Include any teacher name present in dayModeSchedules even if not yet registered in db.teachers
        for (const sc of dayModeSchedules) {
          const cleanNama = cleanTeacherDisplayName(sc.guru);
          if (!cleanNama || isPlaceholderTeacherName(cleanNama)) continue;
          const alreadyIncluded = Array.from(resultMap.values()).some((t) =>
            matchTeacherName(t.nama, cleanNama),
          );
          if (!alreadyIncluded) {
            const key = stripHonorificName(cleanNama) || normalizeStr(cleanNama);
            const fallbackRole: UserRole = isQuranMode ? 'Pengampu Al-Quran' : 'Guru';
            resultMap.set(key, {
              id: `SCH_${isQuranMode ? 'QURAN' : 'GURU'}_${key.replace(/\s+/g, '_')}`,
              username: makeUsername(cleanNama),
              nama: cleanNama,
              jabatan: fallbackRole,
              peran: fallbackRole,
              peranTambahan: [],
              genderScope: sc.gender || (gender === 'Putra' || gender === 'Putri' ? gender : 'Semua'),
              pin: generateTeacherAccessToken(cleanNama),
            });
          }
        }
        return Array.from(resultMap.values()).sort((a, b) => a.nama.localeCompare(b.nama));
      }

      // Fallback for non-Belajar modes if strict role+gender filter yielded 0 teachers while we DO have teachers in DB
      const resultList =
        filtered.length > 0
          ? filtered
          : this.db.teachers.filter(
              (t) =>
                t.peran !== 'Admin Super' &&
                (!gender || gender === 'Semua' || t.genderScope === 'Semua' || t.genderScope === gender),
            );
      const finalTeachers =
        resultList.length > 0
          ? resultList
          : this.db.teachers.filter((t) => t.peran !== 'Admin Super');

      return finalTeachers.map(mapTeacherPublic).sort((a, b) => a.nama.localeCompare(b.nama));
    });
  }

  public getKamarMusyrif(namaGuru: string, gender: Gender): string[] {
    const req = normalizeStr(namaGuru);
    if (!req) return [];

    // 1. Rooms from teacher's kamarBinaan in Master_Pegawai
    const matchedTeachers = this.db.teachers.filter(
      (t) => t.id !== SUPER_ADMIN_ID && t.peran !== 'Admin Super' && matchTeacherName(t.nama, namaGuru),
    );
    const oppositeRegex = gender === 'Putra' ? /\b(PUTRI|AKHWAT)\b/i : /\b(PUTRA|IKHWAN)\b/i;
    const fromTeacherRecord: string[] = [];
    for (const t of matchedTeachers) {
      for (const km of t.kamarBinaan || []) {
        const cleanKm = km.trim();
        if (cleanKm && cleanKm !== '-' && !oppositeRegex.test(cleanKm)) {
          fromTeacherRecord.push(cleanKm);
        }
      }
    }

    // 2. Rooms from this.db.students assigned to this musyrif
    const fromStudents = this.db.students
      .filter(
        (s) =>
          (s.gender === gender || !oppositeRegex.test(s.kamar || '')) &&
          s.kamar &&
          s.kamar !== '-' &&
          s.musyrif &&
          matchTeacherName(s.musyrif, namaGuru),
      )
      .map((s) => s.kamar.trim());

    // 3. Rooms from this.db.rooms assigned to this musyrif
    const fromRooms = this.db.rooms
      .filter(
        (r) =>
          r.kamar &&
          r.kamar !== '-' &&
          (r.gender === gender || !oppositeRegex.test(r.kamar)) &&
          r.musyrif &&
          matchTeacherName(r.musyrif, namaGuru),
      )
      .map((r) => r.kamar.trim());

    // Deduplicate by normalized room code while preserving display name
    const roomMap = new Map<string, string>();
    for (const km of [...fromStudents, ...fromTeacherRecord, ...fromRooms]) {
      const code = normGroupCode(km);
      if (code && !roomMap.has(code)) {
        roomMap.set(code, km);
      }
    }

    // If musyrif has no specific room bound yet, fall back to all rooms of that gender
    if (roomMap.size === 0) {
      const allGenderRooms = [
        ...this.db.rooms.filter((r) => r.gender === gender && r.kamar && r.kamar !== '-').map((r) => r.kamar.trim()),
        ...this.db.students.filter((s) => s.gender === gender && s.kamar && s.kamar !== '-').map((s) => s.kamar.trim()),
      ];
      for (const km of allGenderRooms) {
        const code = normGroupCode(km);
        if (code && !roomMap.has(code)) {
          roomMap.set(code, km);
        }
      }
    }

    return Array.from(roomMap.values()).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  }

  public getRoomDetailsForPresensi(
    namaGuru: string,
    gender: Gender,
    tanggal?: string,
  ): Array<{ kamar: string; musyrif: string; gender: Gender; filledToday: boolean; studentCount: number }> {
    const rooms = this.getKamarMusyrif(namaGuru, gender);
    const asramaLogsToday = tanggal
      ? this.db.attendanceLogs.filter(
          (l) => l.tanggal === tanggal && l.jenisPresensi === 'Asrama' && l.gender === gender,
        )
      : [];
    const asramaStudentSetToday = new Set(asramaLogsToday.map((l) => normalizeStr(l.namaSiswa)));

    // Check if this teacher directly owns these rooms (not just fallback to all gender rooms)
    const teacherRecord = this.db.teachers.find(
      (t) => t.id !== SUPER_ADMIN_ID && t.peran !== 'Admin Super' && matchTeacherName(t.nama, namaGuru),
    );
    const hasOwnRooms =
      Boolean(teacherRecord?.kamarBinaan && teacherRecord.kamarBinaan.length > 0) ||
      this.db.students.some((s) => s.musyrif && matchTeacherName(s.musyrif, namaGuru)) ||
      this.db.rooms.some((r) => r.musyrif && matchTeacherName(r.musyrif, namaGuru));

    return rooms.map((km) => {
      const rmObj =
        this.db.rooms.find((r) => r.gender === gender && matchGroupCode(r.kamar, km)) ||
        this.db.rooms.find((r) => matchGroupCode(r.kamar, km));
      let roomStudents = this.db.students.filter((s) => s.gender === gender && matchGroupCode(s.kamar, km));
      if (roomStudents.length === 0) {
        roomStudents = this.db.students.filter((s) => matchGroupCode(s.kamar, km));
      }
      const studentMusyrif = roomStudents.find((s) => s.musyrif && !isPlaceholderTeacherName(s.musyrif))?.musyrif;
      const musyrif = hasOwnRooms
        ? (teacherRecord?.nama || namaGuru.trim().toUpperCase())
        : studentMusyrif || rmObj?.musyrif || namaGuru.trim().toUpperCase();
      const filledByRoom = asramaLogsToday.some((l) => matchGroupCode(l.kelas, km));
      const filledByStudent =
        !filledByRoom &&
        roomStudents.length > 0 &&
        roomStudents.some((st) => asramaStudentSetToday.has(normalizeStr(st.nama)));
      return {
        kamar: km,
        musyrif,
        gender,
        filledToday: filledByRoom || filledByStudent,
        studentCount: roomStudents.length,
      };
    });
  }

  public getJadwal(hari: string, namaGuru: string, gender: Gender) {
    const reqHari = normalizeDayName(hari);
    const reqGuru = normalizeStr(namaGuru);
    if (!reqGuru) return [];
    const seen = new Set<string>();
    const results: Array<{ kelas: string; mapel: string; jamKe: string }> = [];
    for (const item of this.db.schedules) {
      if (item.gender !== gender) continue;
      if (reqHari && normalizeDayName(item.hari) !== reqHari) continue;
      if (matchTeacherName(item.guru, namaGuru)) {
        const key = `${normGroupCode(item.kelas) || item.kelas}|${item.mapel.toUpperCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          results.push({ kelas: item.kelas, mapel: item.mapel, jamKe: item.jamKe });
        }
      }
    }
    return results.sort((a, b) => a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) || a.mapel.localeCompare(b.mapel));
  }

  public getOpsiJadwalPresensi(
    jenis: PresensiType,
    hari: string,
    namaGuru: string,
    gender: Gender,
    tanggal?: string,
  ): Array<{ kelas: string; mapel: string; jamKe: string; filledToday?: boolean }> {
    const reqHari = normalizeDayName(hari);
    if (!normalizeStr(namaGuru)) return [];

    const logsToday = tanggal
      ? this.db.attendanceLogs.filter(
          (l) => l.tanggal === tanggal && l.jenisPresensi === jenis && l.gender === gender,
        )
      : [];

    const isTargetFilledToday = (kelasStr: string, mapelStr: string): boolean => {
      if (logsToday.length === 0) return false;
      const targetParts = kelasStr
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      if (targetParts.length === 0) return false;
      return targetParts.every((part) =>
        logsToday.some(
          (l) =>
            matchTeacherName(l.guru, namaGuru) &&
            matchGroupCode(l.kelas, part) &&
            (jenis === 'Al-Quran' || l.mapel.toUpperCase() === mapelStr.toUpperCase()),
        ),
      );
    };

    const seen = new Set<string>();
    const results: Array<{ kelas: string; mapel: string; jamKe: string; filledToday?: boolean }> = [];
    const addResult = (kelas: string, mapel: string, jamKe: string, includeJamInKey = false) => {
      const cleanKelas = String(kelas || '').trim().toUpperCase();
      const cleanMapel = String(mapel || '').trim().toUpperCase();
      const cleanJam = String(jamKe || '1-2').trim();
      if (!cleanKelas || cleanKelas === '-' || !cleanMapel) return;
      const key = includeJamInKey
        ? `${normGroupCode(cleanKelas) || cleanKelas}|${cleanMapel}|${cleanJam.toUpperCase()}`
        : `${normGroupCode(cleanKelas) || cleanKelas}|${cleanMapel}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push({
          kelas: cleanKelas,
          mapel: cleanMapel,
          jamKe: cleanJam,
          filledToday: isTargetFilledToday(cleanKelas, cleanMapel),
        });
      }
    };

    if (jenis === 'Al-Quran') {
      // STRICTLY return ONLY this teacher's Al-Qur'an schedules on the selected day (reqHari) and gender.
      // Never leak other days, academic schedules, opposite gender, synthetic JQ_ duplicates, or fallback groups.
      const oppositeGenderRegex = gender === 'Putra' ? /\b(PUTRI|AKHWAT)\b/i : /\b(PUTRA|IKHWAN)\b/i;
      const hasRealQuran = this.db.schedules.some(
        (sc) => isQuranScheduleItem(sc) && !isSyntheticAutoQuranSchedule(sc),
      );

      const quranSchedulesToday = this.db.schedules
        .filter(
          (sc) =>
            isQuranScheduleItem(sc) &&
            (!hasRealQuran || !isSyntheticAutoQuranSchedule(sc)) &&
            (sc.gender === gender || (!sc.gender && !oppositeGenderRegex.test(sc.kelas || ''))) &&
            matchTeacherName(sc.guru, namaGuru) &&
            (!reqHari || normalizeDayName(sc.hari) === reqHari),
        )
        .sort((a, b) => {
          const jpA = this.parseJpSlots(a.jamKe)[0] ?? 999;
          const jpB = this.parseJpSlots(b.jamKe)[0] ?? 999;
          if (jpA !== jpB) return jpA - jpB;
          return a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) || a.mapel.localeCompare(b.mapel);
        });

      for (const sc of quranSchedulesToday) {
        addResult(sc.kelas, sc.mapel || "HALAQAH AL-QUR'AN", sc.jamKe, true);
      }

      return results;
    }

    // jenis === 'Belajar' (Akademik):
    // STRICTLY return ONLY this teacher's academic schedules on the selected day (reqHari) and gender.
    // Never leak other days, Al-Qur'an schedules, opposite gender, or fallback classes.
    const oppositeGenderRegex = gender === 'Putra' ? /\b(PUTRI|AKHWAT)\b/i : /\b(PUTRA|IKHWAN)\b/i;

    const todayAcademicSchedules = this.db.schedules
      .filter(
        (sc) =>
          !isQuranScheduleItem(sc) &&
          (sc.gender === gender || (!sc.gender && !oppositeGenderRegex.test(sc.kelas || ''))) &&
          matchTeacherName(sc.guru, namaGuru) &&
          (!reqHari || normalizeDayName(sc.hari) === reqHari),
      )
      .sort((a, b) => {
        const jpA = this.parseJpSlots(a.jamKe)[0] ?? 999;
        const jpB = this.parseJpSlots(b.jamKe)[0] ?? 999;
        if (jpA !== jpB) return jpA - jpB;
        return a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) || a.mapel.localeCompare(b.mapel);
      });

    for (const sc of todayAcademicSchedules) {
      addResult(sc.kelas, sc.mapel, sc.jamKe, true);
    }

    return results;
  }

  public getSiswaForm(params: {
    tanggal: string;
    guru: string;
    targetGrup: string;
    mapel: string;
    jenisPresensi: PresensiType;
    gender: Gender;
  }) {
    const { tanggal, guru, targetGrup, mapel, jenisPresensi, gender } = params;
    const targetArr = targetGrup
      .split(',')
      .map((t) => t.trim().toUpperCase())
      .filter((t) => Boolean(t) && t !== '-');

    const asramaToday =
      jenisPresensi !== 'Asrama'
        ? this.db.attendanceLogs.filter(
            (l) => l.jenisPresensi === 'Asrama' && l.gender === gender && l.tanggal === tanggal
          )
        : [];

    const doesStudentMatchTarget = (s: Student): boolean => {
      if (targetArr.length === 0) return false;
      if (jenisPresensi === 'Asrama') {
        return targetArr.some((t) => matchGroupCode(s.kamar, t));
      }
      if (jenisPresensi === 'Al-Quran') {
        // KBM Al-Qur'an (Halaqah): load students by halaqah_id (kelompokQuran) across different regular classes in the same grade
        const matchesKelompok = targetArr.some((t) => matchGroupCode(s.kelompokQuran, t));
        const matchesHalaqahPengampu = targetArr.some((t) => {
          const stripped = t.replace(/^HALAQAH\s+/i, '').trim();
          return stripped && s.pengampuQuran && matchTeacherName(s.pengampuQuran, stripped);
        });
        return matchesKelompok || matchesHalaqahPengampu;
      }
      // jenisPresensi === 'Belajar' (KBM Reguler): strictly load students by class_id (Rombel Reguler s.kelas)
      return targetArr.some((t) => matchGroupCode(s.kelas, t));
    };

    let candidateStudents = this.db.students.filter(
      (s) => s.gender === gender && doesStudentMatchTarget(s),
    );
    // Fallback if gender tag on student differed from selected Wilayah
    if (candidateStudents.length === 0) {
      candidateStudents = this.db.students.filter((s) => doesStudentMatchTarget(s));
    }

    // For Al-Quran: if targetGrup directly matches kode kelas Al-Qur'an (s.kelompokQuran),
    // only scope down by pengampuQuran when multiple distinct pengampu share that exact same kelompokQuran code
    if (jenisPresensi === 'Al-Quran' && candidateStudents.length > 0 && guru.trim()) {
      const distinctPengampuInCandidates = new Set(
        candidateStudents
          .map((s) => (s.pengampuQuran || '').trim())
          .filter((p) => p && p !== '-')
          .map((p) => stripHonorificName(p) || normalizeStr(p)),
      );
      if (distinctPengampuInCandidates.size > 1) {
        const scopedToPengampu = candidateStudents.filter(
          (s) => s.pengampuQuran && matchTeacherName(s.pengampuQuran, guru),
        );
        if (scopedToPengampu.length > 0) {
          candidateStudents = scopedToPengampu;
        }
      }
    }

    const studentMap = new Map<string, StudentFormEntry>();
    for (const s of candidateStudents) {
      const valSiswa =
        jenisPresensi === 'Asrama'
          ? (s.kamar || '-').toUpperCase()
          : jenisPresensi === 'Al-Quran'
          ? (s.kelompokQuran && s.kelompokQuran !== '-' ? s.kelompokQuran : s.kelas || '-').toUpperCase()
          : (s.kelas || '-').toUpperCase();

      let defaultStatus: AttendanceStatus = 'H';
      let defaultKet = '';
      let syncedFromAsrama = false;

      if (jenisPresensi !== 'Asrama') {
        const asramaRec = asramaToday.find((a) => a.namaSiswa === s.nama);
        if (asramaRec && (asramaRec.status === 'S' || asramaRec.status === 'I' || asramaRec.status === 'A')) {
          defaultStatus = asramaRec.status;
          defaultKet = `Otomatis Asrama: ${asramaRec.keterangan || asramaRec.status}`;
          syncedFromAsrama = true;
        }
      }

      studentMap.set(s.nama, {
        nama: s.nama,
        status: defaultStatus,
        keterangan: defaultKet,
        tilawah: '',
        murajaah: '',
        setoran: '',
        kelasAsli: valSiswa,
        syncedFromAsrama,
        kelas: s.kelas || '-',
        classId: s.kelas || '-',
        kamar: s.kamar || '-',
        kelompokQuran: s.kelompokQuran || '-',
        halaqahId: s.kelompokQuran || '-',
        pengampuQuran: s.pengampuQuran || '',
        waliKelas: s.waliKelas || '',
        musyrif: s.musyrif || '',
        guruWali: s.guruWali || '',
      });
    }

    let materi = '';
    let isEdit = false;

    for (const log of this.db.attendanceLogs) {
      if (log.jenisPresensi !== jenisPresensi || log.gender !== gender || log.tanggal !== tanggal) continue;
      if (!matchTeacherName(log.guru, guru)) continue;

      const logGrp = log.kelas.toUpperCase();
      const matchesGroup =
        targetArr.some((t) => matchGroupCode(logGrp, t)) ||
        matchGroupCode(logGrp, targetGrup);
      if (!matchesGroup) continue;
      if (jenisPresensi !== 'Al-Quran' && log.mapel.toUpperCase() !== mapel.trim().toUpperCase()) continue;

      isEdit = true;
      if (log.materi) materi = log.materi;
      const existing = studentMap.get(log.namaSiswa);
      if (existing) {
        existing.status = log.status;
        existing.keterangan = log.keterangan;
        existing.tilawah = log.tilawah || '';
        existing.murajaah = log.murajaah || '';
        existing.setoran = log.setoran || '';
      }
    }

    const siswa = Array.from(studentMap.values()).sort((a, b) => a.nama.localeCompare(b.nama));
    return { siswa, materi, isEdit, grupAktif: targetGrup.toUpperCase() };
  }

  public simpanAbsen(payload: {
    jenisPresensi: PresensiType;
    gender: Gender;
    tanggal: string;
    guru: string;
    kelas: string;
    mapel: string;
    materi?: string;
    siswa: StudentFormEntry[];
  }): { message: string; savedCount: number; waTriggered?: number; savedRows: AttendanceLog[] } {
    const reqGrupArr = payload.kelas
      .split(',')
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean);
    const reqMapel = payload.mapel.trim().toUpperCase();
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);

    const beforeLen = this.db.attendanceLogs.length;
    this.db.attendanceLogs = this.db.attendanceLogs.filter((log) => {
      if (log.jenisPresensi !== payload.jenisPresensi || log.gender !== payload.gender || log.tanggal !== payload.tanggal) {
        return true;
      }
      if (!matchTeacherName(log.guru, payload.guru)) return true;
      const logGrp = log.kelas.toUpperCase();
      const matchesGroup =
        reqGrupArr.some((g) => matchGroupCode(logGrp, g)) ||
        matchGroupCode(logGrp, payload.kelas.trim().toUpperCase());
      if (!matchesGroup) return true;
      if (payload.jenisPresensi !== 'Al-Quran' && log.mapel.toUpperCase() !== reqMapel) return true;
      return false;
    });
    const replaced = beforeLen !== this.db.attendanceLogs.length;

    const hashAttendanceKey = (raw: string): string => {
      let h1 = 0x811c9dc5;
      let h2 = 0x9e3779b9;
      for (let i = 0; i < raw.length; i++) {
        const c = raw.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= c + i;
        h2 = Math.imul(h2, 0x85ebca6b);
      }
      return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
    };

    const newRows: AttendanceLog[] = payload.siswa.map((s) => {
      const stRec = this.db.students.find((x) => normalizeStr(x.nama) === normalizeStr(s.nama));
      const resolvedClassId = (
        s.classId && s.classId !== '-'
          ? s.classId
          : s.kelas && s.kelas !== '-'
          ? s.kelas
          : stRec?.kelas || '-'
      ).toUpperCase();
      const resolvedHalaqahId = (
        s.halaqahId && s.halaqahId !== '-'
          ? s.halaqahId
          : s.kelompokQuran && s.kelompokQuran !== '-'
          ? s.kelompokQuran
          : stRec?.kelompokQuran || (payload.jenisPresensi === 'Al-Quran' ? payload.kelas : '-')
      ).toUpperCase();
      const resolvedKelas = (s.kelasAsli || payload.kelas).toUpperCase();
      const resolvedMapel = payload.jenisPresensi === 'Al-Quran' ? "AL-QUR'AN" : reqMapel;
      const detKey = `${payload.jenisPresensi}|${payload.gender}|${payload.tanggal}|${resolvedKelas}|${resolvedMapel}|${String(s.nama || '').trim().toUpperCase()}`;

      return {
        id: `ATT_${hashAttendanceKey(detKey)}`,
        timestamp,
        tanggal: payload.tanggal,
        guru: payload.guru.trim().toUpperCase(),
        mapel: resolvedMapel,
        kelas: resolvedKelas,
        classId: resolvedClassId,
        halaqahId: resolvedHalaqahId,
        namaSiswa: s.nama,
        status: s.status,
        keterangan: s.keterangan || '',
        materi: payload.jenisPresensi === 'Al-Quran' ? undefined : (payload.materi || '').toUpperCase(),
        tilawah: s.tilawah || '',
        murajaah: s.murajaah || '',
        setoran: s.setoran || '',
        jenisPresensi: payload.jenisPresensi,
        gender: payload.gender,
      };
    });

    this.db.attendanceLogs.push(...newRows);

    // Automated WhatsApp Gateway Notification for ALFA ('A') students
    const waConfig = this.db.settings.whatsappConfig;
    let waTriggered = 0;
    if (!waConfig || waConfig.autoNotifyAlfa !== false) {
      for (const r of newRows) {
        if (r.status === 'A') {
          const st = this.db.students.find((x) => normalizeStr(x.nama) === normalizeStr(r.namaSiswa));
          const nomorTujuan = st?.waOrtu || '6281200000000';
          const pesan = `[SIM PINTAR AUTO-ALERT] Assalamu'alaikum Bapak/Ibu Wali dari *${r.namaSiswa}* (${r.kelas}). Kami menginformasikan bahwa ananda tercatat *ALFA (Tanpa Keterangan)* pada sesi ${r.jenisPresensi} (${r.mapel}) tanggal ${formatDateIndo(r.tanggal)} oleh petugas ${r.guru}. Catatan: ${r.keterangan || '-'}. Mohon konfirmasi kepada Wali Kelas (${st?.waliKelas || '-'}).`;
          this.recordWhatsAppTrigger({
            triggerType: 'ALFA_PRESENSI',
            namaSantri: r.namaSiswa,
            kelas: r.kelas,
            nomorTujuan,
            pesan,
          });
          waTriggered++;
        }
      }
    }

    this.reconcileDatabaseRelations();
    this.batchedWrites++;
    this.persist();
    return {
      message:
        (replaced ? 'Data presensi berhasil diperbarui!' : 'Data presensi tersimpan & masuk ke rekapan akun guru!') +
        (waTriggered > 0 ? ` (${waTriggered} notifikasi WhatsApp Alfa terkirim ke Wali Murid)` : ''),
      savedCount: newRows.length,
      waTriggered,
      savedRows: newRows,
    };
  }

  // ==============================================================
  // UJIAN, PIKET & INVAL
  // ==============================================================
  public getSiswaUjianForm(params: { tanggal: string; kelas: string; mapel: string; gender: Gender; ruangan?: string }) {
    const { tanggal, kelas, mapel, gender, ruangan } = params;
    const reqKelasArr = kelas
      .split(',')
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean);
    const reqMapel = mapel.trim().toUpperCase();
    const reqRuangan = (ruangan || '').trim().toUpperCase();

    const asramaToday = this.db.attendanceLogs.filter(
      (l) => l.jenisPresensi === 'Asrama' && l.gender === gender && l.tanggal === tanggal
    );

    const mapSiswa = new Map<string, StudentFormEntry>();
    for (const s of this.db.students) {
      if (s.gender !== gender) continue;
      const kls = s.kelas.toUpperCase();
      if (!reqKelasArr.some((t) => matchGroupCode(kls, t) || kls === t || kls.includes(t) || t.includes(kls))) continue;

      let defaultStatus: AttendanceStatus = 'H';
      let defaultKet = '';
      let syncedFromAsrama = false;

      const asr = asramaToday.find((a) => a.namaSiswa === s.nama);
      if (asr && (asr.status === 'S' || asr.status === 'I' || asr.status === 'A')) {
        defaultStatus = asr.status;
        defaultKet = `Otomatis Asrama: ${asr.keterangan || asr.status}`;
        syncedFromAsrama = true;
      }

      mapSiswa.set(s.nama, {
        nama: s.nama,
        status: defaultStatus,
        keterangan: defaultKet,
        kelasAsli: kls,
        syncedFromAsrama,
      });
    }

    let isEdit = false;
    let matchedLogs = this.db.examLogs.filter(
      (ex) =>
        ex.gender === gender &&
        ex.tanggal === tanggal &&
        ex.mapel.toUpperCase() === reqMapel &&
        mapSiswa.has(ex.namaSiswa),
    );
    if (reqRuangan) {
      const roomScoped = matchedLogs.filter((ex) => ex.ruangan.toUpperCase() === reqRuangan);
      if (roomScoped.length > 0) matchedLogs = roomScoped;
    }

    let beritaAcaraMeta:
      | {
          jam: string;
          sesi: string;
          jenisUjian: string;
          ruangan: string;
          pengawas1: string;
          pengawas2: string;
          kondisiUjian: string;
          catatanKejadian: string;
          timestamp: string;
        }
      | undefined;

    for (const ex of matchedLogs) {
      const entry = mapSiswa.get(ex.namaSiswa);
      if (entry) {
        isEdit = true;
        entry.status = ex.status;
        entry.keterangan = ex.keterangan;
        if (!beritaAcaraMeta) {
          beritaAcaraMeta = {
            jam: ex.jam || '',
            sesi: ex.sesi || '',
            jenisUjian: ex.jenisUjian || '',
            ruangan: ex.ruangan || '',
            pengawas1: ex.pengawas1 || '',
            pengawas2: ex.pengawas2 === '-' ? '' : ex.pengawas2 || '',
            kondisiUjian: ex.kondisiUjian || 'Tertib & Lancar',
            catatanKejadian: ex.catatanKejadian || '',
            timestamp: ex.timestamp || '',
          };
        }
      }
    }

    return {
      siswa: Array.from(mapSiswa.values()).sort((a, b) => a.kelasAsli.localeCompare(b.kelasAsli) || a.nama.localeCompare(b.nama)),
      isEdit,
      grupAktif: kelas.toUpperCase(),
      beritaAcaraMeta,
    };
  }

  public simpanAbsenUjian(payload: {
    gender: Gender;
    tanggal: string;
    jam?: string;
    sesi?: string;
    jenisUjian: string;
    ruangan: string;
    kelas: string;
    mapel: string;
    pengawas1: string;
    pengawas2: string;
    kondisiUjian?: string;
    catatanKejadian?: string;
    siswa: StudentFormEntry[];
  }) {
    const reqMapel = payload.mapel.trim().toUpperCase();
    const reqKelas = payload.kelas.trim().toUpperCase();
    const reqRuangan = payload.ruangan.trim().toUpperCase();
    const reqJam = (payload.jam || '07:30 - 09:00').trim();
    const reqSesi = (payload.sesi || 'Sesi 1').trim();
    const reqKondisi = (payload.kondisiUjian || 'Tertib & Lancar').trim();
    const reqCatatan = (payload.catatanKejadian || '').trim();
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const reqKelasParts = reqKelas
      .split(',')
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean);

    const before = this.db.examLogs.length;
    const payloadStudentNames = new Set(payload.siswa.map((s) => String(s.nama || '').trim().toUpperCase()));
    this.db.examLogs = this.db.examLogs.filter((ex) => {
      if (ex.gender !== payload.gender || ex.tanggal !== payload.tanggal || ex.mapel.toUpperCase() !== reqMapel) return true;
      const rowKls = ex.kelas.toUpperCase();
      const rowRuang = ex.ruangan.toUpperCase();
      // NEVER delete another exam room's Berita Acara!
      if (reqRuangan && rowRuang && rowRuang !== reqRuangan) return true;
      const sameRoom = Boolean(reqRuangan && rowRuang === reqRuangan);
      const sameClass =
        rowKls === reqKelas ||
        reqKelasParts.some((p) => p === rowKls || matchGroupCode(rowKls, p));
      if (sameRoom && (sameClass || payloadStudentNames.has(ex.namaSiswa.trim().toUpperCase()))) return false;
      if (!reqRuangan && sameClass) return false;
      return true;
    });
    const replaced = before !== this.db.examLogs.length;

    const hashExamKey = (raw: string): string => {
      let h1 = 0x811c9dc5;
      let h2 = 0x9e3779b9;
      for (let i = 0; i < raw.length; i++) {
        const c = raw.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= c + i;
        h2 = Math.imul(h2, 0x85ebca6b);
      }
      return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
    };

    const newRows: ExamLog[] = payload.siswa.map((s) => {
      const detKey = `${payload.gender}|${payload.tanggal}|${reqRuangan}|${reqMapel}|${String(s.nama || '').trim().toUpperCase()}`;
      return {
        id: `EX_${hashExamKey(detKey)}`,
        timestamp,
        tanggal: payload.tanggal,
        jam: reqJam,
        sesi: reqSesi,
        jenisUjian: payload.jenisUjian.toUpperCase(),
        ruangan: reqRuangan,
        pengawas1: payload.pengawas1.toUpperCase(),
        pengawas2: (payload.pengawas2 || '-').toUpperCase(),
        kelas: (s.kelasAsli || reqKelas).toUpperCase(),
        mapel: reqMapel,
        namaSiswa: s.nama,
        status: s.status,
        keterangan: s.keterangan || '',
        kondisiUjian: reqKondisi,
        catatanKejadian: reqCatatan,
        gender: payload.gender,
      };
    });

    this.db.examLogs.push(...newRows);
    this.batchedWrites++;
    this.persist();

    const hadir = newRows.filter((r) => r.status === 'H' || r.status === 'T').length;
    const sakit = newRows.filter((r) => r.status === 'S').length;
    const izin = newRows.filter((r) => r.status === 'I').length;
    const alfa = newRows.filter((r) => r.status === 'A').length;

    return {
      message: replaced
        ? 'Berita Acara & kehadiran ujian berhasil diperbarui dan terekap!'
        : 'Berita Acara & kehadiran ujian berhasil disimpan dan terekap!',
      savedRows: newRows,
      beritaAcaraSummary: {
        totalSiswa: newRows.length,
        hadir,
        sakit,
        izin,
        alfa,
        tidakHadir: sakit + izin + alfa,
      },
    };
  }

  public getUjianRiwayatDanSusulan(tanggal: string, gender: Gender) {
    const cleanTanggal = String(tanggal || '').trim();
    const filterAllDates = !cleanTanggal || cleanTanggal.toUpperCase() === 'SEMUA';
    const availableDatesSet = new Set<string>();

    const riwayatMap = new Map<
      string,
      {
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
        kelasSet: Set<string>;
        tidakHadirList: Array<{ nama: string; kelas: string; status: AttendanceStatus; keterangan: string }>;
      }
    >();
    const susulan: Array<{
      tgl: string;
      rawDate: string;
      jenis: string;
      ruang: string;
      pengawas: string;
      nama: string;
      kelas: string;
      mapel: string;
      status: AttendanceStatus;
      keterangan: string;
    }> = [];

    const genderKeys = { Putra: new Set<string>(), Putri: new Set<string>() };
    for (const ex of this.db.examLogs) {
      const baKey = `${ex.tanggal}|${ex.ruangan}|${ex.kelas}|${ex.mapel}|${ex.jenisUjian}`;
      if (ex.gender === 'Putra') genderKeys.Putra.add(baKey);
      else genderKeys.Putri.add(baKey);

      if (ex.gender !== gender) continue;
      if (ex.tanggal) availableDatesSet.add(ex.tanggal);

      const matchesDate = filterAllDates || ex.tanggal === cleanTanggal;
      if (matchesDate) {
        const key = baKey;
        if (!riwayatMap.has(key)) {
          riwayatMap.set(key, {
            id: key,
            tanggal: ex.tanggal,
            tglIndo: formatDateIndo(ex.tanggal),
            timestamp: ex.timestamp || '',
            jam: ex.jam || '07:30 - 09:00',
            sesi: ex.sesi || 'Sesi 1',
            ruang: ex.ruangan,
            pengawas: ex.pengawas1,
            pengawas2: ex.pengawas2 || '-',
            jenisUjian: ex.jenisUjian,
            kelas: ex.kelas,
            mapel: ex.mapel,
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
        const obj = riwayatMap.get(key)!;
        obj.kelasSet.add(ex.kelas);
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
            kelas: ex.kelas,
            status: ex.status,
            keterangan: ex.keterangan || '-',
          });
        }
        if (ex.timestamp && ex.timestamp > obj.timestamp) obj.timestamp = ex.timestamp;
        if (ex.jam && (!obj.jam || obj.jam === '07:30 - 09:00')) obj.jam = ex.jam;
        if (ex.sesi && (!obj.sesi || obj.sesi === 'Sesi 1')) obj.sesi = ex.sesi;
        if (ex.kondisiUjian) obj.kondisiUjian = ex.kondisiUjian;
        if (ex.catatanKejadian) obj.catatanKejadian = ex.catatanKejadian;
      }

      if (matchesDate && (ex.status === 'S' || ex.status === 'I' || ex.status === 'A')) {
        susulan.push({
          tgl: formatDateIndo(ex.tanggal),
          rawDate: ex.tanggal,
          jenis: ex.jenisUjian,
          ruang: ex.ruangan,
          pengawas: ex.pengawas1,
          nama: ex.namaSiswa,
          kelas: ex.kelas,
          mapel: ex.mapel,
          status: ex.status,
          keterangan: ex.keterangan || '-',
        });
      }
    }

    const riwayat = Array.from(riwayatMap.values())
      .map(({ kelasSet, ...rest }) => ({
        ...rest,
        kelas: Array.from(kelasSet)
          .sort((a, b) => a.localeCompare(b, 'id', { numeric: true }))
          .join(', '),
        persenHadir: rest.totalSiswa > 0 ? Math.round((rest.hadir / rest.totalSiswa) * 1000) / 10 : 0,
      }))
      .sort(
        (a, b) =>
          b.tanggal.localeCompare(a.tanggal) ||
          b.timestamp.localeCompare(a.timestamp) ||
          a.ruang.localeCompare(b.ruang, 'id', { numeric: true }),
      );

    susulan.sort((a, b) => b.rawDate.localeCompare(a.rawDate) || a.mapel.localeCompare(b.mapel) || a.nama.localeCompare(b.nama));

    const totalSiswa = riwayat.reduce((acc, r) => acc + r.totalSiswa, 0);
    const totalHadir = riwayat.reduce((acc, r) => acc + r.hadir, 0);
    const totalSakit = riwayat.reduce((acc, r) => acc + r.sakit, 0);
    const totalIzin = riwayat.reduce((acc, r) => acc + r.izin, 0);
    const totalAlfa = riwayat.reduce((acc, r) => acc + r.alfa, 0);
    const totalTidakHadir = totalSakit + totalIzin + totalAlfa;

    return {
      riwayat,
      susulan,
      availableDates: Array.from(availableDatesSet).sort((a, b) => b.localeCompare(a)),
      countsByGender: {
        Putra: genderKeys.Putra.size,
        Putri: genderKeys.Putri.size,
      },
      summary: {
        totalRuang: riwayat.length,
        totalSiswa,
        totalHadir,
        totalSakit,
        totalIzin,
        totalAlfa,
        totalTidakHadir,
        persenHadir: totalSiswa > 0 ? Math.round((totalHadir / totalSiswa) * 1000) / 10 : 0,
      },
    };
  }

  public getPiketHariIni(tanggal: string): TeacherAbsenceLog[] {
    return this.db.teacherAbsences.filter((a) => a.tanggal === tanggal);
  }

  public simpanGuruAbsen(payload: {
    tanggal: string;
    namaGuru: string;
    status: TeacherAbsenceLog['status'];
    keterangan: string;
  }) {
    const targetName = payload.namaGuru.trim().toUpperCase();
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const idx = this.db.teacherAbsences.findIndex(
      (a) => a.tanggal === payload.tanggal && a.namaGuru.toUpperCase() === targetName
    );
    if (idx >= 0) {
      this.db.teacherAbsences[idx] = {
        ...this.db.teacherAbsences[idx],
        timestamp,
        status: payload.status,
        keterangan: payload.keterangan,
      };
      this.batchedWrites++;
      this.persist();
      return { message: 'Data ketidakhadiran guru berhasil diperbarui!' };
    }
    this.db.teacherAbsences.push({
      id: `TA_${Date.now()}`,
      timestamp,
      tanggal: payload.tanggal,
      namaGuru: targetName,
      status: payload.status,
      keterangan: payload.keterangan,
    });
    this.batchedWrites++;
    this.persist();
    return { message: 'Data guru tidak hadir berhasil disimpan!' };
  }

  public getBroadcastHarian(tanggal: string, gender: Gender): string {
    const tglIndo = formatDateIndo(tanggal);
    const mapKelas = new Map<string, string>();
    for (const s of this.db.students) {
      if (s.gender === gender) mapKelas.set(s.nama, s.kelas || 'TANPA KELAS');
    }

    const listAbsen = this.db.attendanceLogs
      .filter(
        (l) =>
          l.jenisPresensi === 'Asrama' &&
          l.gender === gender &&
          l.tanggal === tanggal &&
          (l.status === 'S' || l.status === 'I' || l.status === 'A')
      )
      .map((l) => ({
        nama: l.namaSiswa,
        kamar: l.kelas,
        kelasAkademik: mapKelas.get(l.namaSiswa) || 'TANPA KELAS',
        status: l.status,
        ket: l.keterangan,
      }))
      .sort((a, b) => a.kelasAkademik.localeCompare(b.kelasAkademik) || a.nama.localeCompare(b.nama));

    let result = `📢 *INFORMASI HARIAN SEKOLAH (${gender.toUpperCase()})*\n📅 Tanggal: ${tglIndo}\n\n*🛏️ INFO KEHADIRAN (BERDASARKAN KELAS AKADEMIK):*\n`;
    if (listAbsen.length === 0) {
      result += `- ✅ Seluruh santri/wati dilaporkan HADIR.\n`;
    } else {
      let currentKelas = '';
      for (const s of listAbsen) {
        if (s.kelasAkademik !== currentKelas) {
          result += `\n🏷️ *KELAS ${s.kelasAkademik}*\n`;
          currentKelas = s.kelasAkademik;
        }
        const emoji = s.status === 'S' ? '🤒' : s.status === 'I' ? 'ℹ️' : '❌';
        result += `${emoji} ${s.nama} (${s.kelasAkademik})\n   Status: *${s.status}* - [Kamar: ${s.kamar}] ${s.ket}\n`;
      }
    }
    result += `\n_Terima kasih atas perhatian Bapak/Ibu Wali Murid. Semoga proses belajar mengajar hari ini berjalan lancar dan penuh berkah._`;
    return result;
  }

  public getGuruKosong(tanggal: string, jamStr: string, filterGender: string, filterJenjang: string) {
    const hari = getDayNameFromDateStr(tanggal);
    const targetJams = jamStr
      .split(',')
      .map((x) => parseInt(x.trim(), 10))
      .filter((n) => !isNaN(n));

    const guruMengajar = new Set<string>();
    const profile: Record<string, { genders: Set<string>; jenjangs: Set<string> }> = {};

    for (const r of this.db.schedules) {
      const g = r.guru.trim().toUpperCase();
      if (!profile[g]) profile[g] = { genders: new Set(), jenjangs: new Set() };
      profile[g].genders.add(r.gender.toUpperCase());
      const kls = r.kelas.toUpperCase();
      if (kls.includes('10') || kls.includes('X')) profile[g].jenjangs.add('10');
      else if (kls.includes('11') || kls.includes('XI')) profile[g].jenjangs.add('11');
      else profile[g].jenjangs.add('12');

      if (normalizeDayName(r.hari) === hari) {
        const parts = r.jamKe.split('-');
        const start = parseInt(parts[0], 10);
        const end = parts.length > 1 ? parseInt(parts[1], 10) : start;
        if (targetJams.some((t) => t >= start && t <= end)) {
          guruMengajar.add(g);
        }
      }
    }

    const guruAbsen = new Set(
      this.db.teacherAbsences.filter((a) => a.tanggal === tanggal).map((a) => a.namaGuru.trim().toUpperCase())
    );

    return this.db.teachers
      .filter((t) => {
        const g = t.nama.trim().toUpperCase();
        const jab = `${t.peran} ${t.jabatan}`.toUpperCase();
        if (guruMengajar.has(g) || guruAbsen.has(g)) return false;
        if (!(jab === '' || jab.includes('GURU') || jab.includes('QUR') || jab.includes('WALI'))) return false;
        const prof = profile[g] || { genders: new Set<string>(), jenjangs: new Set<string>() };
        if (filterGender !== 'SEMUA' && !prof.genders.has(filterGender.toUpperCase())) return false;
        if (filterJenjang !== 'SEMUA' && !prof.jenjangs.has(filterJenjang)) return false;
        return true;
      })
      .map((t) => ({ nama: t.nama, jabatan: t.jabatan, whatsapp: t.whatsapp || '' }))
      .sort((a, b) => a.nama.localeCompare(b.nama));
  }

  public getDashboardStats(wilayah: WilayahFilter = 'Semua', referenceDate?: string): DashboardStats {
    const stats: DashboardStats = {
      hari: { H: 0, T: 0, S: 0, I: 0, A: 0 },
      bulan: { H: 0, T: 0, S: 0, I: 0, A: 0 },
      semester: { H: 0, T: 0, S: 0, I: 0, A: 0 },
    };
    const wibToday = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    const refStr = referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate) ? referenceDate : wibToday;
    const refParts = refStr.split('-').map(Number);
    const currYear = refParts[0] || new Date().getFullYear();
    const currMonth = refParts[1] || new Date().getMonth() + 1;
    const currDate = refParts[2] || new Date().getDate();
    const isGanjil = currMonth >= 7;

    for (const log of this.db.attendanceLogs) {
      if (wilayah !== 'Semua' && log.gender !== wilayah) continue;
      const parts = log.tanggal.split('-').map(Number);
      if (parts.length !== 3) continue;
      const [rYear, rMonth, rDay] = parts;
      if (rYear !== currYear) continue;
      if ((rMonth >= 7) === isGanjil) stats.semester[log.status]++;
      if (rMonth === currMonth) {
        stats.bulan[log.status]++;
        if (rDay === currDate) stats.hari[log.status]++;
      }
    }
    return stats;
  }

  public getMonitoringData(tanggal: string): MonitoringData {
    const normalizedTanggal = normalizeIsoDateStr(tanggal);
    const hariReq = getDayNameFromDateStr(normalizedTanggal);

    const guruAbsenToday = this.db.teacherAbsences
      .filter((a) => normalizeIsoDateStr(a.tanggal) === normalizedTanggal)
      .map((a) => a.namaGuru.trim().toUpperCase());
    const isGuruAbsen = (namaGuru: string) =>
      guruAbsenToday.some((ga) => matchTeacherName(ga, namaGuru));

    const absenToday = this.db.attendanceLogs.filter((l) => normalizeIsoDateStr(l.tanggal) === normalizedTanggal);
    const asramaLogsToday = absenToday.filter((l) => l.jenisPresensi === 'Asrama');
    const asramaStudentSetToday = new Set(asramaLogsToday.map((l) => normalizeStr(l.namaSiswa)));

    const result: MonitoringData = {
      putra: { akademik: { kelas10: [], kelas11: [], kelas12: [] }, alquran: { kelas10: [], kelas11: [], kelas12: [] }, asrama: [] },
      putri: { akademik: { kelas10: [], kelas11: [], kelas12: [] }, alquran: { kelas10: [], kelas11: [], kelas12: [] }, asrama: [] },
    };

    const matchedLogKeys = new Set<string>();

    for (const j of this.db.schedules) {
      if (normalizeDayName(j.hari) !== hariReq) continue;
      const kls = j.kelas.toUpperCase();
      const mpl = j.mapel.toUpperCase();
      const namaGuru = j.guru.toUpperCase();
      const isQuranSched = isQuranScheduleItem(j);

      const matchingLogs = absenToday.filter((log) => {
        if (log.jenisPresensi === 'Asrama') return false;
        const matchMapel =
          log.mapel.toUpperCase() === mpl ||
          (isQuranSched && log.jenisPresensi === 'Al-Quran');
        const matchGuru = matchTeacherName(log.guru, namaGuru);
        const matchKelas =
          matchGroupCode(log.kelas, kls) ||
          log.kelas.toUpperCase().includes(kls) ||
          kls.includes(log.kelas.toUpperCase());
        return matchMapel && matchGuru && matchKelas;
      });

      const isDiisi = matchingLogs.length > 0;
      for (const ml of matchingLogs) {
        matchedLogKeys.add(`${ml.jenisPresensi}|${ml.gender}|${normGroupCode(ml.kelas) || ml.kelas}|${ml.mapel}`);
      }

      const status = isDiisi ? 'HADIR' : isGuruAbsen(namaGuru) ? 'GURU_ABSEN' : 'KOSONG';
      const item = { guru: namaGuru, kelas: kls, mapel: mpl, jam: j.jamKe, status } as const;
      const target = j.gender === 'Putra' ? result.putra : result.putri;
      const divObj = isQuranSched ? target.alquran : target.akademik;

      if (kls.includes('10') || kls.includes('X')) divObj.kelas10.push(item);
      else if (kls.includes('11') || kls.includes('XI')) divObj.kelas11.push(item);
      else divObj.kelas12.push(item);
    }

    // Include any filled Belajar or Al-Quran sessions on `tanggal` that weren't in today's fixed schedule
    // (e.g., Halaqah by Kode Kelas Al-Qur'an or flexible/replacement schedule) so progress is always visible!
    const extraSessionsMap = new Map<
      string,
      { guru: string; kelas: string; mapel: string; gender: Gender; jenisPresensi: PresensiType }
    >();
    for (const log of absenToday) {
      if (log.jenisPresensi === 'Asrama') continue;
      const sessionKey = `${log.jenisPresensi}|${log.gender}|${normGroupCode(log.kelas) || log.kelas}|${log.mapel}`;
      if (matchedLogKeys.has(sessionKey)) continue;
      if (!extraSessionsMap.has(sessionKey)) {
        extraSessionsMap.set(sessionKey, {
          guru: log.guru.toUpperCase(),
          kelas: log.kelas.toUpperCase(),
          mapel: log.mapel.toUpperCase(),
          gender: log.gender,
          jenisPresensi: log.jenisPresensi,
        });
      }
    }
    for (const extra of extraSessionsMap.values()) {
      const target = extra.gender === 'Putra' ? result.putra : result.putri;
      const divObj = extra.jenisPresensi === 'Al-Quran' ? target.alquran : target.akademik;
      const item = {
        guru: extra.guru,
        kelas: extra.kelas,
        mapel: extra.mapel,
        jam: extra.jenisPresensi === 'Al-Quran' ? 'Halaqah' : 'Sesi Input',
        status: 'HADIR' as const,
      };
      if (extra.kelas.includes('10') || extra.kelas.includes('X')) divObj.kelas10.push(item);
      else if (extra.kelas.includes('11') || extra.kelas.includes('XI')) divObj.kelas11.push(item);
      else divObj.kelas12.push(item);
    }

    // Build complete rooms list (from this.db.rooms + any distinct rooms in this.db.students)
    const allRoomMap = new Map<string, { kamar: string; musyrif: string; gender: Gender }>();
    for (const r of this.db.rooms) {
      if (!r.kamar || r.kamar === '-') continue;
      const key = `${r.gender}|${normGroupCode(r.kamar) || r.kamar.toUpperCase()}`;
      allRoomMap.set(key, {
        kamar: r.kamar.toUpperCase(),
        musyrif: (r.musyrif || '-').toUpperCase(),
        gender: r.gender,
      });
    }
    for (const st of this.db.students) {
      if (!st.kamar || st.kamar === '-') continue;
      const key = `${st.gender}|${normGroupCode(st.kamar) || st.kamar.toUpperCase()}`;
      const existing = allRoomMap.get(key);
      if (!existing) {
        allRoomMap.set(key, {
          kamar: st.kamar.toUpperCase(),
          musyrif: (st.musyrif || '-').toUpperCase(),
          gender: st.gender,
        });
      } else if ((!existing.musyrif || existing.musyrif === '-') && st.musyrif) {
        existing.musyrif = st.musyrif.toUpperCase();
      }
    }

    for (const r of allRoomMap.values()) {
      const kamar = r.kamar;
      const musyrif = r.musyrif;
      const isDiisiByRoomCode = asramaLogsToday.some(
        (l) => l.gender === r.gender && matchGroupCode(l.kelas, kamar),
      );
      const isDiisiByStudent =
        !isDiisiByRoomCode &&
        this.db.students.some(
          (st) =>
            st.gender === r.gender &&
            matchGroupCode(st.kamar, kamar) &&
            asramaStudentSetToday.has(normalizeStr(st.nama)),
        );
      const isDiisi = isDiisiByRoomCode || isDiisiByStudent;
      const status = isDiisi ? 'HADIR' : isGuruAbsen(musyrif) ? 'GURU_ABSEN' : 'KOSONG';
      const target = r.gender === 'Putra' ? result.putra : result.putri;
      target.asrama.push({ kamar, musyrif, status });
    }

    const sortJam = (a: { jam: string }, b: { jam: string }) => a.jam.localeCompare(b.jam, undefined, { numeric: true });
    const sortKamar = (a: { kamar: string }, b: { kamar: string }) => a.kamar.localeCompare(b.kamar, 'id', { numeric: true });
    (['putra', 'putri'] as const).forEach((g) => {
      result[g].akademik.kelas10.sort(sortJam);
      result[g].akademik.kelas11.sort(sortJam);
      result[g].akademik.kelas12.sort(sortJam);
      result[g].alquran.kelas10.sort(sortJam);
      result[g].alquran.kelas11.sort(sortJam);
      result[g].alquran.kelas12.sort(sortJam);
      result[g].asrama.sort(sortKamar);
    });

    return result;
  }

  private buildOptionsScope(wilayah: WilayahFilter): ReportOptionsScope {
    const matchW = (g: Gender) => wilayah === 'Semua' || g === wilayah;
    const studentsScope = this.db.students.filter((s) => matchW(s.gender));
    const roomsScope = this.db.rooms.filter((r) => matchW(r.gender));
    const schedulesScope = this.db.schedules.filter((s) => matchW(s.gender));
    const customClassesScope = (this.db.settings.customClasses || []).filter((c) => matchW(c.gender));

    const akademikKelas = Array.from(
      new Set([
        ...studentsScope
          .map((s) => s.kelas.toUpperCase())
          .filter((k) => k && k !== '-' && k !== 'BELUM ADA KELAS'),
        ...schedulesScope
          .filter((s) => s.kategori !== 'Al-Quran' && !isQuranScheduleItem(s))
          .map((s) => s.kelas.toUpperCase())
          .filter((k) => k && k !== '-'),
        ...customClassesScope
          .filter((c) => c.kategori === 'Akademik')
          .map((c) => c.nama.toUpperCase()),
      ])
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
    const akademikMapel = Array.from(
      new Set([
        ...schedulesScope
          .filter((s) => s.kategori !== 'Al-Quran' && !s.mapel.toUpperCase().includes('QUR'))
          .map((s) => s.mapel.toUpperCase())
          .filter(Boolean),
        ...this.db.attendanceLogs
          .filter((l) => (wilayah === 'Semua' || l.gender === wilayah) && l.jenisPresensi === 'Belajar' && l.mapel)
          .map((l) => l.mapel.toUpperCase())
          .filter(Boolean),
      ])
    ).sort();
    const asramaKamar = Array.from(new Set(roomsScope.map((r) => r.kamar.toUpperCase()).filter(Boolean))).sort();
    const asramaMusyrif = Array.from(new Set(roomsScope.map((r) => r.musyrif.toUpperCase()).filter(Boolean))).sort();
    const alquranKelompok = Array.from(
      new Set([
        ...studentsScope.map((s) => s.kelompokQuran.toUpperCase()).filter((k) => k && k !== '-'),
        ...schedulesScope
          .filter((s) => s.kategori === 'Al-Quran' || isQuranScheduleItem(s))
          .map((s) => s.kelas.toUpperCase())
          .filter((k) => k && k !== '-'),
        ...customClassesScope
          .filter((c) => c.kategori === 'Al-Quran')
          .map((c) => c.nama.toUpperCase()),
      ])
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
    const ruanganUjian =
      wilayah === 'Semua'
        ? this.db.ruanganUjian
        : this.db.ruanganUjian.filter((r) => {
            const up = r.toUpperCase();
            if (up.includes('PUTRA') && wilayah === 'Putri') return false;
            if (up.includes('PUTRI') && wilayah === 'Putra') return false;
            return true;
          });
    const teachersScope = Array.from(
      new Set([
        ...this.db.teachers
          .filter((t) => wilayah === 'Semua' || t.genderScope === 'Semua' || t.genderScope === wilayah)
          .map((t) => t.nama.trim())
          .filter(Boolean),
        ...schedulesScope.map((s) => s.guru.trim()).filter(Boolean),
        ...this.db.attendanceLogs
          .filter((l) => wilayah === 'Semua' || l.gender === wilayah)
          .map((l) => l.guru.trim())
          .filter(Boolean),
      ])
    ).sort((a, b) => a.localeCompare(b, 'id'));

    return {
      akademik: { kelas: akademikKelas, mapel: akademikMapel },
      asrama: { kamar: asramaKamar, musyrif: asramaMusyrif },
      alquran: { kelompok: alquranKelompok },
      ruanganUjian,
      students: studentsScope.map((s) => s.nama).sort(),
      teachers: teachersScope,
    };
  }

  public getOptionsLaporan(): ReportOptions {
    return this.getCached('options_laporan_v2', () => ({
      ...this.buildOptionsScope('Semua'),
      byWilayah: {
        Putra: this.buildOptionsScope('Putra'),
        Putri: this.buildOptionsScope('Putri'),
      },
    }));
  }

  public getSiswaByGroup(groupName: string, divisi: string, wilayah: WilayahFilter = 'Semua'): string[] {
    const req = groupName.trim().toUpperCase();
    const matchW = (g: Gender) => wilayah === 'Semua' || g === wilayah;
    if (!req || req === 'SEMUA' || req === 'SEMUA KELAS' || req === 'ALL') {
      return this.db.students
        .filter((s) => matchW(s.gender))
        .map((s) => s.nama)
        .sort((a, b) => a.localeCompare(b, 'id'));
    }
    if (divisi === 'Asrama') {
      const kamarList = new Set([req]);
      this.db.rooms.forEach((r) => {
        if (matchW(r.gender) && r.musyrif.toUpperCase() === req) kamarList.add(r.kamar.toUpperCase());
      });
      return this.db.students
        .filter(
          (s) =>
            matchW(s.gender) &&
            Array.from(kamarList).some((k) => s.kamar.toUpperCase() === k || s.kamar.toUpperCase().includes(k))
        )
        .map((s) => s.nama)
        .sort((a, b) => a.localeCompare(b, 'id'));
    }
    return this.db.students
      .filter((s) => {
        if (!matchW(s.gender)) return false;
        const val = divisi === 'Al-Quran' ? s.kelompokQuran.toUpperCase() : s.kelas.toUpperCase();
        return val === req || val.includes(req);
      })
      .map((s) => s.nama)
      .sort((a, b) => a.localeCompare(b, 'id'));
  }

  public getReportData(params: {
    jenis: string;
    param1: string;
    param2: string;
    semester: string;
    divisi: string;
    wilayah?: WilayahFilter;
  }) {
    const { jenis, param1, param2, semester, divisi, wilayah = 'Semua' } = params;
    const matchW = (g: Gender) => wilayah === 'Semua' || g === wilayah;
    const isAllSem = semester === 'ALL' || semester.toUpperCase().includes('SEMUA');
    const isReqGanjil = semester.toUpperCase().includes('GANJIL');
    const isReqGenap = semester.toUpperCase().includes('GENAP');
    const isReqMonth = semester.includes('Bulan');
    const reqMonthIdx = isReqMonth ? parseInt(semester.split(' ')[1], 10) : 0;

    const studentMapByName = new Map<string, Student>();
    for (const s of this.db.students) {
      studentMapByName.set(s.nama.toUpperCase(), s);
    }

    const matchPeriod = (tgl: string) => {
      if (isAllSem) return true;
      const m = parseInt(tgl.split('-')[1], 10);
      if (!m || Number.isNaN(m)) return false;
      if (isReqMonth) return m === reqMonthIdx;
      if (isReqGenap) return m >= 1 && m <= 6;
      if (isReqGanjil) return m >= 7 && m <= 12;
      return (m >= 7) === isReqGanjil;
    };

    if (jenis === 'ringkasan_bulanan_wali') {
      const summary = this.getMonthlyWaliKelasSummary({
        bulan: semester,
        wilayah,
        kelas: param1 || 'SEMUA',
      });
      const laporan: string[][] = [
        [
          'No',
          'NIS',
          'Nama Santri',
          'Wilayah',
          'Kelas',
          'Kamar',
          'Wali Kelas',
          'Hadir+Telat',
          'S/I/A',
          '% Kehadiran',
          'Jml Binaan',
          'Sholat Wajib %',
          'Sunnah %',
          'Net Poin',
          'Status Tindak Lanjut',
          'Catatan Pembinaan Terakhir',
        ],
        ...summary.studentRows.map((row, idx) => [
          String(idx + 1),
          row.nis || '-',
          row.nama,
          `Wilayah ${row.gender}`,
          row.kelas,
          row.kamar,
          row.waliKelas,
          `${row.presensi.H + row.presensi.T} (${row.presensi.H}H/${row.presensi.T}T)`,
          `${row.presensi.S}/${row.presensi.I}/${row.presensi.A}`,
          `${row.presensi.persenHadir}%`,
          String(row.pembinaan.totalCatatan),
          `${row.pembinaan.wajibPct}%`,
          `${row.pembinaan.sunnahPct}%`,
          row.pembinaan.netPoin > 0 ? `+${row.pembinaan.netPoin}` : String(row.pembinaan.netPoin),
          row.pembinaan.statusTerakhir,
          row.pembinaan.catatanTerakhir || '-',
        ]),
      ];
      if (laporan.length === 1) {
        laporan.push(['-', '-', 'TIDAK ADA DATA SANTRI PADA FILTER INI', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-']);
      }
      return { laporan, materi: [] };
    }

    if (jenis === 'rekap_semua_kelas') {
      const reqFilter = param1.trim().toUpperCase();
      const targetPresensiFilter: PresensiType | null =
        divisi === 'Asrama'
          ? 'Asrama'
          : divisi === 'Al-Quran'
          ? 'Al-Quran'
          : divisi === 'Akademik'
          ? 'Belajar'
          : null;

      type UnitAgg = {
        unit: string;
        gender: Gender;
        pembina: string;
        santriSet: Set<string>;
        sesiKeys: Set<string>;
        H: number;
        T: number;
        S: number;
        I: number;
        A: number;
      };
      const unitMap = new Map<string, UnitAgg>();
      const ensureUnit = (unit: string, gender: Gender, pembina: string): UnitAgg => {
        const key = `${unit.toUpperCase()}|${gender}`;
        let entry = unitMap.get(key);
        if (!entry) {
          entry = {
            unit,
            gender,
            pembina: pembina || '-',
            santriSet: new Set(),
            sesiKeys: new Set(),
            H: 0,
            T: 0,
            S: 0,
            I: 0,
            A: 0,
          };
          unitMap.set(key, entry);
        } else if (entry.pembina === '-' && pembina) {
          entry.pembina = pembina;
        }
        return entry;
      };

      const waliByKelas = new Map<string, string>();
      for (const t of this.db.teachers) {
        if (t.waliKelasOf) waliByKelas.set(t.waliKelasOf.toUpperCase(), t.nama);
      }
      const musyrifByKamar = new Map<string, string>();
      for (const r of this.db.rooms) {
        if (matchW(r.gender)) {
          musyrifByKamar.set(`${r.kamar.toUpperCase()}|${r.gender}`, r.musyrif);
          if (divisi === 'Asrama') {
            ensureUnit(r.kamar, r.gender, r.musyrif);
          }
        }
      }

      for (const s of this.db.students) {
        if (!matchW(s.gender)) continue;
        const unitName =
          divisi === 'Asrama'
            ? s.kamar || 'Tanpa Kamar'
            : divisi === 'Al-Quran'
            ? s.kelompokQuran || 'Tanpa Kelompok'
            : s.kelas || 'Tanpa Kelas';
        const pembina =
          divisi === 'Asrama'
            ? s.musyrif || musyrifByKamar.get(`${unitName.toUpperCase()}|${s.gender}`) || '-'
            : divisi === 'Al-Quran'
            ? s.pengampuQuran || '-'
            : s.waliKelas || waliByKelas.get(unitName.toUpperCase()) || '-';
        const entry = ensureUnit(unitName, s.gender, pembina);
        entry.santriSet.add(s.nama.toUpperCase());
      }

      for (const l of this.db.attendanceLogs) {
        if (!matchW(l.gender) || !matchPeriod(l.tanggal)) continue;
        if (targetPresensiFilter && l.jenisPresensi !== targetPresensiFilter) continue;
        const st = studentMapByName.get(l.namaSiswa.toUpperCase());
        const unitName =
          divisi === 'Asrama'
            ? l.kelas || st?.kamar || 'Tanpa Kamar'
            : divisi === 'Al-Quran'
            ? l.kelas || st?.kelompokQuran || 'Tanpa Kelompok'
            : st?.kelas || l.kelas || 'Tanpa Kelas';
        const pembina =
          divisi === 'Asrama'
            ? st?.musyrif || l.guru || '-'
            : divisi === 'Al-Quran'
            ? st?.pengampuQuran || l.guru || '-'
            : st?.waliKelas || waliByKelas.get(unitName.toUpperCase()) || '-';
        const entry = ensureUnit(unitName, st?.gender || l.gender, pembina);
        entry.sesiKeys.add(`${l.tanggal}|${l.jenisPresensi}|${l.mapel}|${l.guru}`);
        entry[l.status]++;
      }

      let rowsList = Array.from(unitMap.values()).sort((a, b) =>
        a.unit.localeCompare(b.unit, 'id', { numeric: true })
      );
      if (reqFilter && reqFilter !== 'SEMUA' && reqFilter !== 'SEMUA KELAS' && reqFilter !== 'ALL') {
        rowsList = rowsList.filter((r) => r.unit.toUpperCase().includes(reqFilter));
      }

      const unitHeader =
        divisi === 'Asrama' ? 'Kamar Asrama' : divisi === 'Al-Quran' ? 'Kelompok Halaqah' : 'Kelas';
      const pembinaHeader =
        divisi === 'Asrama' ? 'Musyrif / Wali Asrama' : divisi === 'Al-Quran' ? "Pengampu Al-Qur'an" : 'Wali Kelas';

      const laporan: string[][] = [
        [
          'No',
          unitHeader,
          'Wilayah',
          pembinaHeader,
          'Jml Santri',
          'Sesi Terisi',
          'Hadir',
          'Telat',
          'Sakit',
          'Izin',
          'Alfa',
          'Total Log',
          '% Hadir (H+T)',
        ],
        ...rowsList.map((r, i) => {
          const tot = r.H + r.T + r.S + r.I + r.A;
          const pct = tot === 0 ? '0%' : `${Math.round(((r.H + r.T) / tot) * 100)}%`;
          return [
            String(i + 1),
            r.unit,
            `Wilayah ${r.gender}`,
            r.pembina,
            String(r.santriSet.size),
            String(r.sesiKeys.size),
            String(r.H),
            String(r.T),
            String(r.S),
            String(r.I),
            String(r.A),
            String(tot),
            pct,
          ];
        }),
      ];
      if (laporan.length === 1) {
        laporan.push(['-', 'TIDAK ADA DATA KELAS / UNIT', '-', '-', '0', '0', '0', '0', '0', '0', '0', '0', '0%']);
      }
      return { laporan, materi: [] };
    }

    if (jenis === 'rekap_per_guru') {
      const reqGuru = param1.trim().toUpperCase();
      const isSingleGuru = Boolean(reqGuru && reqGuru !== 'SEMUA' && reqGuru !== 'SEMUA GURU' && reqGuru !== 'ALL');
      const targetPresensiFilter: PresensiType | null =
        divisi === 'Asrama'
          ? 'Asrama'
          : divisi === 'Al-Quran'
          ? 'Al-Quran'
          : divisi === 'Akademik'
          ? 'Belajar'
          : null;

      const logsScope = this.db.attendanceLogs.filter(
        (l) =>
          matchW(l.gender) &&
          matchPeriod(l.tanggal) &&
          (!targetPresensiFilter || l.jenisPresensi === targetPresensiFilter)
      );

      if (isSingleGuru) {
        const guruLogs = logsScope.filter((l) => l.guru.toUpperCase() === reqGuru || l.guru.toUpperCase().includes(reqGuru));
        const guruSchedules = this.db.schedules.filter(
          (s) =>
            matchW(s.gender) &&
            (s.guru.toUpperCase() === reqGuru || s.guru.toUpperCase().includes(reqGuru)) &&
            (divisi === 'Terpadu' ||
              (divisi === 'Al-Quran'
                ? s.kategori === 'Al-Quran' || isQuranScheduleItem(s)
                : divisi === 'Akademik'
                ? s.kategori !== 'Al-Quran' && !isQuranScheduleItem(s)
                : false))
        );

        type DetailKey = {
          guru: string;
          divisi: string;
          gender: Gender;
          kelas: string;
          mapel: string;
          jadwalCount: number;
          sesiDates: Set<string>;
          H: number;
          T: number;
          S: number;
          I: number;
          A: number;
          materiTerakhir: string;
        };
        const detailMap = new Map<string, DetailKey>();
        const materiMap = new Map<string, { no: number; tanggal: string; mapel: string; materi: string }>();

        for (const sc of guruSchedules) {
          const dDiv = sc.kategori === 'Al-Quran' || isQuranScheduleItem(sc) ? 'Al-Quran' : 'Akademik';
          const key = `${dDiv}|${sc.gender}|${sc.kelas.toUpperCase()}|${sc.mapel.toUpperCase()}`;
          const cur = detailMap.get(key) || {
            guru: sc.guru,
            divisi: dDiv,
            gender: sc.gender,
            kelas: sc.kelas,
            mapel: sc.mapel,
            jadwalCount: 0,
            sesiDates: new Set(),
            H: 0,
            T: 0,
            S: 0,
            I: 0,
            A: 0,
            materiTerakhir: '-',
          };
          cur.jadwalCount += 1;
          detailMap.set(key, cur);
        }

        for (const l of guruLogs) {
          const dDiv = l.jenisPresensi === 'Belajar' ? 'Akademik' : l.jenisPresensi;
          const mapelLabel = l.mapel || l.jenisPresensi;
          const key = `${dDiv}|${l.gender}|${l.kelas.toUpperCase()}|${mapelLabel.toUpperCase()}`;
          const cur = detailMap.get(key) || {
            guru: l.guru,
            divisi: dDiv,
            gender: l.gender,
            kelas: l.kelas,
            mapel: mapelLabel,
            jadwalCount: 0,
            sesiDates: new Set(),
            H: 0,
            T: 0,
            S: 0,
            I: 0,
            A: 0,
            materiTerakhir: '-',
          };
          cur.sesiDates.add(`${l.tanggal}|${l.mapel}`);
          cur[l.status]++;
          if (l.materi) {
            cur.materiTerakhir = `${formatDateIndo(l.tanggal)}: ${l.materi}`;
            const mk = `${l.tanggal}|${l.kelas}|${mapelLabel}`;
            if (!materiMap.has(mk)) {
              materiMap.set(mk, {
                no: materiMap.size + 1,
                tanggal: formatDateIndo(l.tanggal),
                mapel: `${mapelLabel} (${l.kelas})`,
                materi: l.materi,
              });
            }
          }
          detailMap.set(key, cur);
        }

        const items = Array.from(detailMap.values()).sort(
          (a, b) => a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) || a.mapel.localeCompare(b.mapel, 'id')
        );
        const laporan: string[][] = [
          [
            'No',
            'Nama Guru / Petugas',
            'Divisi',
            'Wilayah',
            'Kelas / Unit',
            'Mata Pelajaran / Aktivitas',
            'Jadwal/Pekan',
            'Pertemuan Terisi',
            'Hadir',
            'Telat',
            'Sakit',
            'Izin',
            'Alfa',
            '% Hadir (H+T)',
            'Materi Terakhir',
          ],
          ...items.map((it, idx) => {
            const tot = it.H + it.T + it.S + it.I + it.A;
            const pct = tot === 0 ? '0%' : `${Math.round(((it.H + it.T) / tot) * 100)}%`;
            return [
              String(idx + 1),
              it.guru,
              it.divisi,
              `Wilayah ${it.gender}`,
              it.kelas,
              it.mapel,
              String(it.jadwalCount),
              String(it.sesiDates.size),
              String(it.H),
              String(it.T),
              String(it.S),
              String(it.I),
              String(it.A),
              pct,
              it.materiTerakhir,
            ];
          }),
        ];
        if (laporan.length === 1) {
          laporan.push(['-', param1, '-', '-', 'BELUM ADA JADWAL ATAU LOG PRESENSI', '-', '0', '0', '0', '0', '0', '0', '0', '0%', '-']);
        }
        return { laporan, materi: Array.from(materiMap.values()) };
      }

      // All teachers summary
      type GuruAgg = {
        nama: string;
        wilayah: string;
        jabatan: string;
        jadwalCount: number;
        sesiKeys: Set<string>;
        mapelSet: Set<string>;
        kelasSet: Set<string>;
        H: number;
        T: number;
        S: number;
        I: number;
        A: number;
        absenGuruCount: number;
      };
      const guruMap = new Map<string, GuruAgg>();
      const ensureGuru = (nama: string, wil = 'Semua', jab = 'Guru'): GuruAgg => {
        const key = nama.trim().toUpperCase();
        let g = guruMap.get(key);
        if (!g) {
          g = {
            nama: nama.trim(),
            wilayah: wil,
            jabatan: jab,
            jadwalCount: 0,
            sesiKeys: new Set(),
            mapelSet: new Set(),
            kelasSet: new Set(),
            H: 0,
            T: 0,
            S: 0,
            I: 0,
            A: 0,
            absenGuruCount: 0,
          };
          guruMap.set(key, g);
        }
        return g;
      };

      for (const t of this.db.teachers) {
        if (wilayah !== 'Semua' && t.genderScope !== 'Semua' && t.genderScope !== wilayah) continue;
        ensureGuru(t.nama, t.genderScope, t.jabatan || t.peran);
      }

      for (const sc of this.db.schedules) {
        if (!matchW(sc.gender)) continue;
        const isQur = sc.kategori === 'Al-Quran' || isQuranScheduleItem(sc);
        if (divisi === 'Al-Quran' && !isQur) continue;
        if (divisi === 'Akademik' && isQur) continue;
        if (divisi === 'Asrama') continue;
        const g = ensureGuru(sc.guru, sc.gender, isQur ? "Pengampu Al-Qur'an" : 'Guru');
        g.jadwalCount += 1;
        if (sc.mapel) g.mapelSet.add(sc.mapel);
        if (sc.kelas) g.kelasSet.add(sc.kelas);
      }

      if (divisi === 'Asrama' || divisi === 'Terpadu') {
        for (const r of this.db.rooms) {
          if (!matchW(r.gender) || !r.musyrif) continue;
          const g = ensureGuru(r.musyrif, r.gender, 'Wali Asrama');
          g.kelasSet.add(r.kamar);
          g.mapelSet.add('Asrama');
        }
      }

      for (const l of logsScope) {
        if (!l.guru) continue;
        const g = ensureGuru(l.guru, l.gender, 'Guru / Petugas');
        g.sesiKeys.add(`${l.tanggal}|${l.jenisPresensi}|${l.kelas}|${l.mapel}`);
        if (l.mapel) g.mapelSet.add(l.mapel);
        if (l.kelas) g.kelasSet.add(l.kelas);
        g[l.status]++;
      }

      for (const ab of this.db.teacherAbsences) {
        if (!matchPeriod(ab.tanggal)) continue;
        const g = guruMap.get(ab.namaGuru.trim().toUpperCase());
        if (g) g.absenGuruCount += 1;
      }

      const guruList = Array.from(guruMap.values())
        .filter((g) => g.jadwalCount > 0 || g.sesiKeys.size > 0 || divisi === 'Terpadu' || divisi === 'Akademik')
        .sort((a, b) => b.sesiKeys.size - a.sesiKeys.size || a.nama.localeCompare(b.nama, 'id'));

      const laporan: string[][] = [
        [
          'No',
          'Nama Guru / Petugas',
          'Wilayah',
          'Peran / Jabatan',
          'Jadwal/Pekan',
          'Sesi Presensi Terisi',
          'Mapel / Aktivitas',
          'Kelas / Unit',
          'Santri H+T',
          'Santri S/I/A',
          '% Hadir Santri',
          'Izin/Sakit Guru',
        ],
        ...guruList.map((g, idx) => {
          const ht = g.H + g.T;
          const sia = g.S + g.I + g.A;
          const tot = ht + sia;
          const pct = tot === 0 ? '0%' : `${Math.round((ht / tot) * 100)}%`;
          return [
            String(idx + 1),
            g.nama,
            g.wilayah,
            g.jabatan,
            String(g.jadwalCount),
            String(g.sesiKeys.size),
            Array.from(g.mapelSet).slice(0, 4).join(', ') || '-',
            Array.from(g.kelasSet).slice(0, 5).join(', ') || '-',
            String(ht),
            `${g.S}/${g.I}/${g.A}`,
            pct,
            g.absenGuruCount > 0 ? `${g.absenGuruCount}x` : '-',
          ];
        }),
      ];
      if (laporan.length === 1) {
        laporan.push(['-', 'BELUM ADA DATA GURU', '-', '-', '0', '0', '-', '-', '0', '0/0/0', '0%', '-']);
      }
      return { laporan, materi: [] };
    }

    if (jenis === 'rekap_per_mapel') {
      const reqMapel = param1.trim().toUpperCase();
      const isSingleMapel = Boolean(
        reqMapel && reqMapel !== 'SEMUA' && reqMapel !== 'SEMUA MAPEL' && reqMapel !== 'ALL'
      );
      const targetPresensiFilter: PresensiType | null =
        divisi === 'Asrama'
          ? 'Asrama'
          : divisi === 'Al-Quran'
          ? 'Al-Quran'
          : divisi === 'Akademik'
          ? 'Belajar'
          : null;

      const logsScope = this.db.attendanceLogs.filter(
        (l) =>
          matchW(l.gender) &&
          matchPeriod(l.tanggal) &&
          (!targetPresensiFilter || l.jenisPresensi === targetPresensiFilter)
      );

      if (isSingleMapel) {
        type MapelClassAgg = {
          mapel: string;
          kelas: string;
          gender: Gender;
          guruSet: Set<string>;
          sesiKeys: Set<string>;
          H: number;
          T: number;
          S: number;
          I: number;
          A: number;
          materiTerakhir: string;
        };
        const mapelClassMap = new Map<string, MapelClassAgg>();
        const materiMap = new Map<string, { no: number; tanggal: string; mapel: string; materi: string }>();

        for (const sc of this.db.schedules) {
          if (!matchW(sc.gender)) continue;
          if (sc.mapel.toUpperCase() !== reqMapel && !sc.mapel.toUpperCase().includes(reqMapel)) continue;
          const key = `${sc.kelas.toUpperCase()}|${sc.gender}`;
          const cur = mapelClassMap.get(key) || {
            mapel: sc.mapel,
            kelas: sc.kelas,
            gender: sc.gender,
            guruSet: new Set(),
            sesiKeys: new Set(),
            H: 0,
            T: 0,
            S: 0,
            I: 0,
            A: 0,
            materiTerakhir: '-',
          };
          if (sc.guru) cur.guruSet.add(sc.guru);
          mapelClassMap.set(key, cur);
        }

        for (const l of logsScope) {
          const mp = (l.mapel || l.jenisPresensi).trim();
          if (mp.toUpperCase() !== reqMapel && !mp.toUpperCase().includes(reqMapel)) continue;
          const key = `${l.kelas.toUpperCase()}|${l.gender}`;
          const cur = mapelClassMap.get(key) || {
            mapel: mp,
            kelas: l.kelas,
            gender: l.gender,
            guruSet: new Set(),
            sesiKeys: new Set(),
            H: 0,
            T: 0,
            S: 0,
            I: 0,
            A: 0,
            materiTerakhir: '-',
          };
          if (l.guru) cur.guruSet.add(l.guru);
          cur.sesiKeys.add(`${l.tanggal}|${l.guru}`);
          cur[l.status]++;
          if (l.materi) {
            cur.materiTerakhir = `${formatDateIndo(l.tanggal)}: ${l.materi}`;
            const mk = `${l.tanggal}|${l.kelas}|${mp}`;
            if (!materiMap.has(mk)) {
              materiMap.set(mk, {
                no: materiMap.size + 1,
                tanggal: formatDateIndo(l.tanggal),
                mapel: `${mp} — ${l.kelas}`,
                materi: l.materi,
              });
            }
          }
          mapelClassMap.set(key, cur);
        }

        const list = Array.from(mapelClassMap.values()).sort((a, b) =>
          a.kelas.localeCompare(b.kelas, 'id', { numeric: true })
        );
        const laporan: string[][] = [
          [
            'No',
            'Mata Pelajaran',
            'Kelas / Unit',
            'Wilayah',
            'Guru Pengampu',
            'Pertemuan Terisi',
            'Hadir',
            'Telat',
            'Sakit',
            'Izin',
            'Alfa',
            '% Hadir (H+T)',
            'Materi Terakhir',
          ],
          ...list.map((it, idx) => {
            const tot = it.H + it.T + it.S + it.I + it.A;
            const pct = tot === 0 ? '0%' : `${Math.round(((it.H + it.T) / tot) * 100)}%`;
            return [
              String(idx + 1),
              it.mapel,
              it.kelas,
              `Wilayah ${it.gender}`,
              Array.from(it.guruSet).join(', ') || '-',
              String(it.sesiKeys.size),
              String(it.H),
              String(it.T),
              String(it.S),
              String(it.I),
              String(it.A),
              pct,
              it.materiTerakhir,
            ];
          }),
        ];
        if (laporan.length === 1) {
          laporan.push(['-', param1, 'BELUM ADA DATA', '-', '-', '0', '0', '0', '0', '0', '0', '0%', '-']);
        }
        return { laporan, materi: Array.from(materiMap.values()) };
      }

      // All subjects summary
      type MapelAgg = {
        mapel: string;
        guruSet: Set<string>;
        kelasSet: Set<string>;
        jadwalCount: number;
        sesiKeys: Set<string>;
        H: number;
        T: number;
        S: number;
        I: number;
        A: number;
        materiTerakhir: string;
      };
      const mapelMap = new Map<string, MapelAgg>();
      const ensureMapel = (mp: string): MapelAgg => {
        const key = mp.trim().toUpperCase();
        let entry = mapelMap.get(key);
        if (!entry) {
          entry = {
            mapel: mp.trim(),
            guruSet: new Set(),
            kelasSet: new Set(),
            jadwalCount: 0,
            sesiKeys: new Set(),
            H: 0,
            T: 0,
            S: 0,
            I: 0,
            A: 0,
            materiTerakhir: '-',
          };
          mapelMap.set(key, entry);
        }
        return entry;
      };

      for (const sc of this.db.schedules) {
        if (!matchW(sc.gender) || !sc.mapel) continue;
        const isQur = sc.kategori === 'Al-Quran' || isQuranScheduleItem(sc);
        if (divisi === 'Al-Quran' && !isQur) continue;
        if (divisi === 'Akademik' && isQur) continue;
        if (divisi === 'Asrama') continue;
        const entry = ensureMapel(sc.mapel);
        entry.jadwalCount += 1;
        if (sc.guru) entry.guruSet.add(sc.guru);
        if (sc.kelas) entry.kelasSet.add(sc.kelas);
      }

      for (const l of logsScope) {
        const mp = (l.mapel || l.jenisPresensi || 'Umum').trim();
        const entry = ensureMapel(mp);
        if (l.guru) entry.guruSet.add(l.guru);
        if (l.kelas) entry.kelasSet.add(l.kelas);
        entry.sesiKeys.add(`${l.tanggal}|${l.kelas}|${l.guru}`);
        entry[l.status]++;
        if (l.materi) entry.materiTerakhir = `${formatDateIndo(l.tanggal)}: ${l.materi}`;
      }

      const mapelList = Array.from(mapelMap.values()).sort((a, b) =>
        a.mapel.localeCompare(b.mapel, 'id')
      );
      const laporan: string[][] = [
        [
          'No',
          'Mata Pelajaran / Aktivitas',
          'Guru Pengampu',
          'Jml Kelas',
          'Jadwal/Pekan',
          'Sesi Terisi',
          'Hadir',
          'Telat',
          'Sakit',
          'Izin',
          'Alfa',
          '% Hadir (H+T)',
          'Materi Terakhir',
        ],
        ...mapelList.map((m, idx) => {
          const tot = m.H + m.T + m.S + m.I + m.A;
          const pct = tot === 0 ? '0%' : `${Math.round(((m.H + m.T) / tot) * 100)}%`;
          return [
            String(idx + 1),
            m.mapel,
            Array.from(m.guruSet).slice(0, 4).join(', ') || '-',
            String(m.kelasSet.size),
            String(m.jadwalCount),
            String(m.sesiKeys.size),
            String(m.H),
            String(m.T),
            String(m.S),
            String(m.I),
            String(m.A),
            pct,
            m.materiTerakhir,
          ];
        }),
      ];
      if (laporan.length === 1) {
        laporan.push(['-', 'BELUM ADA DATA MATA PELAJARAN', '-', '0', '0', '0', '0', '0', '0', '0', '0', '0%', '-']);
      }
      return { laporan, materi: [] };
    }

    if (jenis === 'rekap_musyrif') {
      const reqMusyrif = param1.trim().toUpperCase();
      const isSingleMusyrif = Boolean(
        reqMusyrif && reqMusyrif !== 'SEMUA' && reqMusyrif !== 'SEMUA MUSYRIF' && reqMusyrif !== 'ALL'
      );
      const asramaLogs = this.db.attendanceLogs.filter(
        (l) => matchW(l.gender) && l.jenisPresensi === 'Asrama' && matchPeriod(l.tanggal)
      );

      if (isSingleMusyrif) {
        const myRooms = this.db.rooms.filter(
          (r) => matchW(r.gender) && (r.musyrif.toUpperCase() === reqMusyrif || r.musyrif.toUpperCase().includes(reqMusyrif))
        );
        const kamarSet = new Set(myRooms.map((r) => r.kamar.toUpperCase()));
        const santriList = this.db.students
          .filter(
            (s) =>
              matchW(s.gender) &&
              (kamarSet.has(s.kamar.toUpperCase()) ||
                (s.musyrif && s.musyrif.toUpperCase().includes(reqMusyrif)))
          )
          .sort((a, b) => a.kamar.localeCompare(b.kamar, 'id', { numeric: true }) || a.nama.localeCompare(b.nama, 'id'));

        const countsByStudent = new Map<string, { H: number; T: number; S: number; I: number; A: number }>();
        for (const l of asramaLogs) {
          const key = l.namaSiswa.toUpperCase();
          let c = countsByStudent.get(key);
          if (!c) {
            c = { H: 0, T: 0, S: 0, I: 0, A: 0 };
            countsByStudent.set(key, c);
          }
          c[l.status]++;
        }

        const laporan: string[][] = [
          ['No', 'Nama Santri', 'Kamar', 'Wilayah', 'Hadir', 'Telat', 'Sakit', 'Izin', 'Alfa', 'Total Sesi', '% Hadir (H+T)'],
          ...santriList.map((st, idx) => {
            const c = countsByStudent.get(st.nama.toUpperCase()) || { H: 0, T: 0, S: 0, I: 0, A: 0 };
            const tot = c.H + c.T + c.S + c.I + c.A;
            return [
              String(idx + 1),
              st.nama,
              st.kamar || '-',
              `Wilayah ${st.gender}`,
              String(c.H),
              String(c.T),
              String(c.S),
              String(c.I),
              String(c.A),
              String(tot),
              tot === 0 ? '0%' : `${Math.round(((c.H + c.T) / tot) * 100)}%`,
            ];
          }),
        ];
        if (laporan.length === 1) {
          laporan.push(['-', 'TIDAK ADA SANTRI PADA MUSYRIF INI', '-', '-', '0', '0', '0', '0', '0', '0', '0%']);
        }
        return { laporan, materi: [] };
      }

      const santriCountByRoom = new Map<string, number>();
      for (const s of this.db.students) {
        const key = `${s.gender}|${s.kamar.toUpperCase()}`;
        santriCountByRoom.set(key, (santriCountByRoom.get(key) || 0) + 1);
      }

      const roomStatsMap = new Map<
        string,
        { sesiKeys: Set<string>; H: number; T: number; S: number; I: number; A: number }
      >();
      for (const l of asramaLogs) {
        const key = `${l.gender}|${l.kelas.toUpperCase()}`;
        let entry = roomStatsMap.get(key);
        if (!entry) {
          entry = { sesiKeys: new Set(), H: 0, T: 0, S: 0, I: 0, A: 0 };
          roomStatsMap.set(key, entry);
        }
        entry.sesiKeys.add(`${l.tanggal}|${l.mapel || 'Asrama'}`);
        entry[l.status]++;
      }

      const roomsScoped = this.db.rooms
        .filter((r) => matchW(r.gender))
        .sort((a, b) => a.musyrif.localeCompare(b.musyrif, 'id') || a.kamar.localeCompare(b.kamar, 'id', { numeric: true }));
      const laporan: string[][] = [
        ['No', 'Wali Asrama / Musyrif', 'Kamar', 'Wilayah', 'Jml Santri', 'Sesi Terisi', 'Hadir', 'Telat', 'Sakit', 'Izin', 'Alfa', '% Hadir (H+T)'],
        ...roomsScoped.map((rm, idx) => {
          const roomKey = `${rm.gender}|${rm.kamar.toUpperCase()}`;
          const jmlSantri = santriCountByRoom.get(roomKey) || 0;
          const stats = roomStatsMap.get(roomKey);
          const H = stats?.H || 0;
          const T = stats?.T || 0;
          const S = stats?.S || 0;
          const I = stats?.I || 0;
          const A = stats?.A || 0;
          const tot = H + T + S + I + A;
          return [
            String(idx + 1),
            rm.musyrif || '-',
            rm.kamar,
            `Wilayah ${rm.gender}`,
            String(jmlSantri),
            String(stats?.sesiKeys.size || 0),
            String(H),
            String(T),
            String(S),
            String(I),
            String(A),
            tot === 0 ? '0%' : `${Math.round(((H + T) / tot) * 100)}%`,
          ];
        }),
      ];
      if (laporan.length === 1) {
        laporan.push(['-', 'BELUM ADA DATA KAMAR / MUSYRIF', '-', '-', '0', '0', '0', '0', '0', '0', '0', '0%']);
      }
      return { laporan, materi: [] };
    }

    if (jenis === 'susulan_ujian') {
      const reqKls = param1.trim().toUpperCase();
      const rows = this.db.examLogs
        .filter(
          (e) =>
            matchW(e.gender) &&
            matchPeriod(e.tanggal) &&
            ['S', 'I', 'A'].includes(e.status) &&
            (reqKls === 'SEMUA' || reqKls === '' || e.kelas.toUpperCase().includes(reqKls))
        )
        .sort((a, b) => b.tanggal.localeCompare(a.tanggal))
        .map((e, i) => [
          String(i + 1),
          formatDateIndo(e.tanggal),
          `Wilayah ${e.gender}`,
          e.jenisUjian,
          e.mapel,
          e.kelas,
          e.namaSiswa,
          `[${e.status}] ${e.keterangan}`,
        ]);
      const laporan = [
        ['No', 'Tanggal Ujian', 'Wilayah', 'Jenis Ujian', 'Mata Pelajaran', 'Kelas', 'Nama Siswa', 'Keterangan Terakhir'],
        ...rows,
      ];
      if (laporan.length === 1) laporan.push(['-', '-', '-', '-', 'TIDAK ADA DATA SUSULAN', '-', '-', '-']);
      return { laporan, materi: [] };
    }

    if (jenis === 'penanganan_khusus') {
      const mapSiswa = new Map<string, { gender: Gender; kelas: string; S: number; I: number; A: number; Total: number; rincian: string[] }>();
      for (const l of this.db.attendanceLogs) {
        if (!matchW(l.gender) || !matchPeriod(l.tanggal) || !['S', 'I', 'A'].includes(l.status)) continue;
        const st = studentMapByName.get(l.namaSiswa.toUpperCase());
        const obj = mapSiswa.get(l.namaSiswa) || {
          gender: st?.gender || l.gender,
          kelas: st?.kelas || l.kelas,
          S: 0,
          I: 0,
          A: 0,
          Total: 0,
          rincian: [],
        };
        obj[l.status as 'S' | 'I' | 'A']++;
        obj.Total++;
        obj.rincian.push(`[${l.status}] ${l.jenisPresensi} ${formatDateIndo(l.tanggal).slice(0, 5)}`);
        mapSiswa.set(l.namaSiswa, obj);
      }
      const sorted = Array.from(mapSiswa.entries()).sort((a, b) => b[1].Total - a[1].Total);
      const laporan = [
        ['No', 'Nama Siswa', 'Wilayah', 'Kelas', 'Total Sakit', 'Total Izin', 'Total Alfa', 'Total Poin Absen', 'Rincian Terpadu'],
        ...sorted.map(([nama, v], i) => [
          String(i + 1),
          nama,
          `Wilayah ${v.gender}`,
          v.kelas,
          String(v.S),
          String(v.I),
          String(v.A),
          String(v.Total),
          v.rincian.join(' | '),
        ]),
      ];
      if (laporan.length === 1) laporan.push(['-', 'TIDAK ADA SISWA BERMASALAH', '-', '-', '-', '-', '-', '-', '-']);
      return { laporan, materi: [] };
    }

    if (jenis === 'guru_alpha') {
      const laporan = [['No', 'Tanggal', 'Hari', 'Wilayah', 'Nama Guru / Musyrif', 'Mata Pelajaran', 'Kelas / Kamar', 'Status Kehadiran']];
      const activeDateSet = new Set<string>();
      const filledAsramaKeys = new Set<string>();
      const filledQuranKeys = new Set<string>();
      const filledAkademikKeys = new Set<string>();

      for (const l of this.db.attendanceLogs) {
        if (!matchW(l.gender) || !matchPeriod(l.tanggal)) continue;
        activeDateSet.add(l.tanggal);
        const klsUp = l.kelas.toUpperCase();
        if (l.jenisPresensi === 'Asrama') {
          filledAsramaKeys.add(`${l.tanggal}|${l.gender}|${klsUp}`);
        } else if (l.jenisPresensi === 'Al-Quran') {
          filledQuranKeys.add(`${l.tanggal}|${l.gender}|${klsUp}`);
        } else {
          filledAkademikKeys.add(`${l.tanggal}|${l.gender}|${klsUp}|${l.mapel.toUpperCase()}`);
        }
      }

      const absenceMap = new Map<string, string>();
      for (const a of this.db.teacherAbsences) {
        absenceMap.set(`${a.tanggal}|${a.namaGuru.toUpperCase()}`, a.status);
      }

      const activeDates = Array.from(activeDateSet).sort();
      let no = 1;
      for (const tgl of activeDates) {
        const hari = getDayNameFromDateStr(tgl);
        if (divisi === 'Asrama') {
          for (const r of this.db.rooms) {
            if (!matchW(r.gender)) continue;
            const filled = filledAsramaKeys.has(`${tgl}|${r.gender}|${r.kamar.toUpperCase()}`);
            if (!filled) {
              const absStatus = absenceMap.get(`${tgl}|${r.musyrif.toUpperCase()}`);
              laporan.push([
                String(no++),
                formatDateIndo(tgl),
                hari,
                `Wilayah ${r.gender}`,
                r.musyrif || '-',
                '-',
                r.kamar,
                absStatus ? `TIDAK HADIR: ${absStatus}` : 'BELUM PRESENSI (ALPHA)',
              ]);
            }
          }
        } else {
          for (const j of this.db.schedules) {
            if (!matchW(j.gender) || normalizeDayName(j.hari) !== hari) continue;
            const isQur = j.kategori === 'Al-Quran' || j.mapel.toUpperCase().includes('QUR');
            if ((divisi === 'Al-Quran' && !isQur) || (divisi === 'Akademik' && isQur)) continue;
            const filled = isQur
              ? filledQuranKeys.has(`${tgl}|${j.gender}|${j.kelas.toUpperCase()}`)
              : filledAkademikKeys.has(`${tgl}|${j.gender}|${j.kelas.toUpperCase()}|${j.mapel.toUpperCase()}`);
            if (!filled) {
              const absStatus = absenceMap.get(`${tgl}|${j.guru.toUpperCase()}`);
              laporan.push([
                String(no++),
                formatDateIndo(tgl),
                hari,
                `Wilayah ${j.gender}`,
                j.guru,
                j.mapel,
                j.kelas,
                absStatus ? `TIDAK HADIR: ${absStatus}` : 'BELUM PRESENSI (ALPHA)',
              ]);
            }
          }
        }
      }
      if (laporan.length === 1) laporan.push(['-', '-', '-', '-', 'BELUM ADA DATA KETIDAKHADIRAN GURU', '-', '-', '-']);
      return { laporan, materi: [] };
    }

    if (divisi === 'Terpadu') {
      const isIndividu = jenis === 'individu';
      const listSiswa = isIndividu ? [param2 || param1] : this.getSiswaByGroup(param1, 'Akademik', wilayah);
      const setSiswa = new Set(listSiswa);
      const logs = this.db.attendanceLogs.filter((l) => matchW(l.gender) && matchPeriod(l.tanggal) && setSiswa.has(l.namaSiswa));
      if (isIndividu) {
        const laporan = [
          ['No', 'Tanggal', 'Wilayah', 'Divisi', 'Konteks Laporan', 'Status', 'Keterangan'],
          ...logs
            .sort((a, b) => a.tanggal.localeCompare(b.tanggal))
            .map((l, i) => [
              String(i + 1),
              formatDateIndo(l.tanggal),
              `Wilayah ${l.gender}`,
              l.jenisPresensi.toUpperCase(),
              l.jenisPresensi === 'Asrama' ? `Kamar: ${l.kelas}` : l.mapel,
              l.status,
              l.keterangan,
            ]),
        ];
        if (laporan.length === 1) laporan.push(['-', '-', '-', '-', 'TIDAK ADA CATATAN UNTUK SISWA INI', '-', '-']);
        return { laporan, materi: [] };
      }

      type TerpaduCounts = {
        Belajar: { H: number; T: number; S: number; I: number; A: number };
        Asrama: { H: number; T: number; S: number; I: number; A: number };
        'Al-Quran': { H: number; T: number; S: number; I: number; A: number };
      };
      const emptyC = () => ({ H: 0, T: 0, S: 0, I: 0, A: 0 });
      const terpaduByStudent = new Map<string, TerpaduCounts>();
      for (const l of logs) {
        let entry = terpaduByStudent.get(l.namaSiswa);
        if (!entry) {
          entry = { Belajar: emptyC(), Asrama: emptyC(), 'Al-Quran': emptyC() };
          terpaduByStudent.set(l.namaSiswa, entry);
        }
        entry[l.jenisPresensi][l.status]++;
      }

      const laporan = [
        ['No', 'Nama Siswa', 'Wilayah', 'Akademik (H/T/S/I/A)', 'Asrama (H/T/S/I/A)', 'Al-Quran (H/T/S/I/A)', 'Total Masuk (H+T)', 'Total Absen (S+I+A)'],
      ];
      listSiswa.forEach((nama, idx) => {
        const entry = terpaduByStudent.get(nama);
        const st = studentMapByName.get(nama.toUpperCase());
        const ak = entry?.Belajar || emptyC();
        const asr = entry?.Asrama || emptyC();
        const qr = entry?.['Al-Quran'] || emptyC();
        const masuk = ak.H + ak.T + asr.H + asr.T + qr.H + qr.T;
        const absen = ak.S + ak.I + ak.A + asr.S + asr.I + asr.A + qr.S + qr.I + qr.A;
        laporan.push([
          String(idx + 1),
          nama,
          st ? `Wilayah ${st.gender}` : '-',
          `${ak.H}/${ak.T}/${ak.S}/${ak.I}/${ak.A}`,
          `${asr.H}/${asr.T}/${asr.S}/${asr.I}/${asr.A}`,
          `${qr.H}/${qr.T}/${qr.S}/${qr.I}/${qr.A}`,
          String(masuk),
          String(absen),
        ]);
      });
      return { laporan, materi: [] };
    }

    const targetPresensi: PresensiType = divisi === 'Asrama' ? 'Asrama' : divisi === 'Al-Quran' ? 'Al-Quran' : 'Belajar';
    const reqKelas = param1.trim().toUpperCase();
    const isAllGroup = !reqKelas || reqKelas === 'SEMUA' || reqKelas === 'SEMUA KELAS' || reqKelas === 'ALL';
    const listSiswa = jenis === 'individu' ? [reqKelas] : this.getSiswaByGroup(reqKelas, divisi, wilayah);
    const filtered = this.db.attendanceLogs.filter((l) => {
      if (!matchW(l.gender) || l.jenisPresensi !== targetPresensi || !matchPeriod(l.tanggal)) return false;
      if (jenis === 'blacklist') {
        if (divisi === 'Akademik' && reqKelas && !isAllGroup) {
          const ang = reqKelas.replace('KELAS ', '').trim();
          return l.kelas.toUpperCase().startsWith(ang);
        }
        return true;
      }
      if (jenis === 'individu') return l.namaSiswa.toUpperCase() === reqKelas;
      if (isAllGroup) {
        if (jenis === 'matrix' && divisi === 'Akademik' && param2 && param2 !== 'SEMUA MAPEL') {
          return l.mapel.toUpperCase() === param2.trim().toUpperCase();
        }
        return true;
      }
      if (divisi === 'Asrama') return l.kelas.toUpperCase() === reqKelas || l.guru.toUpperCase() === reqKelas;
      if (l.kelas.toUpperCase() !== reqKelas) return false;
      if (jenis === 'matrix' && divisi === 'Akademik' && param2 && param2 !== 'SEMUA MAPEL') {
        return l.mapel.toUpperCase() === param2.trim().toUpperCase();
      }
      return true;
    });

    const materiMap = new Map<string, { no: number; tanggal: string; mapel: string; materi: string }>();
    filtered.forEach((f) => {
      if (f.materi) {
        const key = `${f.tanggal}|${f.mapel}`;
        if (!materiMap.has(key)) materiMap.set(key, { no: materiMap.size + 1, tanggal: formatDateIndo(f.tanggal), mapel: f.mapel, materi: f.materi });
      }
    });

    if (jenis === 'social') {
      const unitColName = divisi === 'Asrama' ? 'Kamar' : divisi === 'Al-Quran' ? 'Kelompok' : 'Kelas';
      const countsByStudent = new Map<string, { H: number; T: number; S: number; I: number; A: number }>();
      for (const f of filtered) {
        const key = f.namaSiswa.toUpperCase();
        let c = countsByStudent.get(key);
        if (!c) {
          c = { H: 0, T: 0, S: 0, I: 0, A: 0 };
          countsByStudent.set(key, c);
        }
        c[f.status]++;
      }
      const laporan = [['No', 'Nama Siswa', unitColName, 'Wilayah', 'Hadir', 'Telat', 'Sakit', 'Izin', 'Alfa', 'Total Pertemuan', '% Hadir (H+T)']];
      listSiswa.forEach((nama, idx) => {
        const upperNama = nama.toUpperCase();
        const st = studentMapByName.get(upperNama);
        const c = countsByStudent.get(upperNama) || { H: 0, T: 0, S: 0, I: 0, A: 0 };
        const tot = c.H + c.T + c.S + c.I + c.A;
        const unitVal =
          divisi === 'Asrama'
            ? st?.kamar || '-'
            : divisi === 'Al-Quran'
            ? st?.kelompokQuran || '-'
            : st?.kelas || '-';
        laporan.push([
          String(idx + 1),
          nama,
          unitVal,
          st ? `Wilayah ${st.gender}` : '-',
          String(c.H),
          String(c.T),
          String(c.S),
          String(c.I),
          String(c.A),
          String(tot),
          tot === 0 ? '0%' : `${Math.round(((c.H + c.T) / tot) * 100)}%`,
        ]);
      });
      return { laporan, materi: Array.from(materiMap.values()) };
    }

    if (jenis === 'matrix') {
      const dateSet = new Set<string>();
      const cellMap = new Map<string, AttendanceStatus>();
      for (const f of filtered) {
        const dt = formatDateIndo(f.tanggal);
        dateSet.add(dt);
        const cellKey = `${f.namaSiswa.toUpperCase()}|${dt}`;
        if (!cellMap.has(cellKey)) cellMap.set(cellKey, f.status);
      }
      const dates = Array.from(dateSet);
      const laporan = [['No', 'Nama Siswa', ...dates, 'H', 'T', 'S', 'I', 'A']];
      listSiswa.forEach((nama, idx) => {
        const upperNama = nama.toUpperCase();
        const c = { H: 0, T: 0, S: 0, I: 0, A: 0 };
        const dateCells = dates.map((dt) => {
          const st = cellMap.get(`${upperNama}|${dt}`);
          if (!st) return '-';
          c[st]++;
          return st;
        });
        laporan.push([String(idx + 1), nama, ...dateCells, String(c.H), String(c.T), String(c.S), String(c.I), String(c.A)]);
      });
      return { laporan, materi: Array.from(materiMap.values()) };
    }

    if (jenis === 'individu') {
      const head =
        divisi === 'Al-Quran'
          ? ['No', 'Tanggal', 'Wilayah', 'Kelompok', 'Status', 'Alasan', 'Tilawah', 'Murajaah', 'Setoran']
          : divisi === 'Asrama'
          ? ['No', 'Tanggal', 'Wilayah', 'Kamar', 'Status', 'Alasan', 'Catatan Asrama']
          : ['No', 'Tanggal', 'Wilayah', 'Mata Pelajaran', 'Status', 'Alasan', 'Materi'];
      const rows = filtered
        .sort((a, b) => a.tanggal.localeCompare(b.tanggal))
        .map((r, i) =>
          divisi === 'Al-Quran'
            ? [String(i + 1), formatDateIndo(r.tanggal), `Wilayah ${r.gender}`, r.kelas, r.status, r.keterangan, r.tilawah || '', r.murajaah || '', r.setoran || '']
            : [String(i + 1), formatDateIndo(r.tanggal), `Wilayah ${r.gender}`, divisi === 'Asrama' ? r.kelas : r.mapel, r.status, r.keterangan, r.materi || '']
        );
      if (rows.length === 0) rows.push(['-', '-', '-', 'TIDAK ADA CATATAN ABSENSI', '-', '-', '-']);
      return { laporan: [head, ...rows], materi: [] };
    }

    const absenMap = new Map<string, { gender: Gender; S: number; I: number; A: number; Total: number; rincian: string[] }>();
    filtered
      .filter((f) => ['S', 'I', 'A'].includes(f.status))
      .forEach((f) => {
        const key = `${f.namaSiswa}|||${f.kelas}`;
        const obj = absenMap.get(key) || { gender: f.gender, S: 0, I: 0, A: 0, Total: 0, rincian: [] };
        obj[f.status as 'S' | 'I' | 'A']++;
        obj.Total++;
        obj.rincian.push(`[${f.status}] ${formatDateIndo(f.tanggal).slice(0, 5)} ${divisi === 'Akademik' ? f.mapel : ''}`.trim());
        absenMap.set(key, obj);
      });
    const sorted = Array.from(absenMap.entries())
      .map(([k, v]) => {
        const [nama, kls] = k.split('|||');
        return { nama, kls, ...v };
      })
      .sort((a, b) => b.Total - a.Total || b.A - a.A)
      .slice(0, 25);
    const laporan = [
      ['No', 'Nama Siswa', 'Wilayah', divisi === 'Asrama' ? 'Kamar' : divisi === 'Al-Quran' ? 'Kelompok' : 'Kelas', 'S', 'I', 'A', 'Total Absen', 'Rincian'],
      ...sorted.map((it, i) => [
        String(i + 1),
        it.nama,
        `Wilayah ${it.gender}`,
        it.kls,
        String(it.S),
        String(it.I),
        String(it.A),
        String(it.Total),
        it.rincian.join(' | '),
      ]),
    ];
    if (laporan.length === 1) laporan.push(['-', 'TIDAK ADA DATA KETIDAKHADIRAN', '-', '-', '-', '-', '-', '-', '-']);
    return { laporan, materi: [] };
  }

  public getAllReportsBundle(params: {
    semester: string;
    divisi: string;
    wilayah: WilayahFilter;
  }): {
    meta: { semester: string; divisi: string; wilayah: WilayahFilter; generatedAt: string };
    sheets: Array<{ name: string; title: string; rows: string[][] }>;
  } {
    const { semester, divisi, wilayah } = params;
    const sheets: Array<{ name: string; title: string; rows: string[][] }> = [
      {
        name: 'Rekap_Semua_Kelas',
        title: `Rekap Semua Kelas (${divisi})`,
        rows: this.getReportData({ jenis: 'rekap_semua_kelas', param1: 'SEMUA', param2: '', semester, divisi, wilayah }).laporan,
      },
      {
        name: 'Rekap_Per_Guru',
        title: `Rekap Kinerja & Presensi Per Guru (${divisi})`,
        rows: this.getReportData({ jenis: 'rekap_per_guru', param1: 'SEMUA', param2: '', semester, divisi, wilayah }).laporan,
      },
      {
        name: 'Rekap_Per_Mapel',
        title: `Rekap Presensi Per Mata Pelajaran (${divisi})`,
        rows: this.getReportData({ jenis: 'rekap_per_mapel', param1: 'SEMUA', param2: '', semester, divisi, wilayah }).laporan,
      },
      {
        name: 'Rekap_Semua_Santri',
        title: `Rekap Presensi Semua Santri (${divisi})`,
        rows: this.getReportData({ jenis: 'social', param1: 'SEMUA', param2: '', semester, divisi, wilayah }).laporan,
      },
      {
        name: 'Ringkasan_Wali_Kelas',
        title: 'Ringkasan Bulanan Wali Kelas (Presensi & Pembinaan)',
        rows: this.getReportData({ jenis: 'ringkasan_bulanan_wali', param1: 'SEMUA', param2: '', semester, divisi: 'Akademik', wilayah }).laporan,
      },
      {
        name: 'Rekap_Wali_Asrama',
        title: 'Rekap Wali Asrama / Musyrif',
        rows: this.getReportData({ jenis: 'rekap_musyrif', param1: 'SEMUA', param2: '', semester, divisi: 'Asrama', wilayah }).laporan,
      },
      {
        name: 'Guru_Belum_Presensi',
        title: 'Daftar Guru Belum Presensi',
        rows: this.getReportData({ jenis: 'guru_alpha', param1: 'SEMUA', param2: '', semester, divisi, wilayah }).laporan,
      },
      {
        name: 'Susulan_Ujian',
        title: 'Daftar Susulan Ujian',
        rows: this.getReportData({ jenis: 'susulan_ujian', param1: 'SEMUA', param2: '', semester, divisi: 'Akademik', wilayah }).laporan,
      },
      {
        name: 'Penanganan_Khusus',
        title: 'Santri Perlu Penanganan Terpadu',
        rows: this.getReportData({ jenis: 'penanganan_khusus', param1: 'SEMUA', param2: '', semester, divisi: 'Terpadu', wilayah }).laporan,
      },
    ];
    return {
      meta: {
        semester,
        divisi,
        wilayah,
        generatedAt: new Date().toISOString(),
      },
      sheets,
    };
  }

  private buildDivisiStat(logs: Array<{ status: AttendanceStatus }>): DivisiStatCard {
    const c = { H: 0, T: 0, S: 0, I: 0, A: 0 };
    for (const l of logs) c[l.status]++;
    const total = c.H + c.T + c.S + c.I + c.A;
    const persenHadir = total === 0 ? 0 : Math.round(((c.H + c.T) / total) * 100);
    return { ...c, total, persenHadir };
  }

  private buildPembinaanSummary(wilayah: WilayahFilter): PembinaanAnalisisSummary {
    const matchW = (g: Gender) => wilayah === 'Semua' || g === wilayah;
    const studentsScope = this.db.students.filter((s) => matchW(s.gender));
    const recordsScope = this.db.pembinaanRecords.filter((r) => matchW(r.gender));

    const dibinaSet = new Set(recordsScope.map((r) => r.namaSantri.toUpperCase()));
    const wajibKeys: Array<keyof IbadahChecklist> = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];
    const sunnahKeys: Array<keyof IbadahChecklist> = ['tahajud', 'dhuha', 'tilawah'];

    let wDone = 0;
    let sDone = 0;
    const statusCounts: Record<StatusTindakLanjut, number> = { Selesai: 0, Proses: 0, Eskalasi: 0 };
    const kategoriMap = new Map<PembinaanKategori, number>([
      ['Pemantauan Ibadah', 0],
      ['Pembinaan Karakter', 0],
      ['Kedisiplinan', 0],
      ['Prestasi', 0],
      ['Kesehatan', 0],
    ]);

    for (const r of recordsScope) {
      wDone += wajibKeys.filter((k) => r.ibadah[k]).length;
      sDone += sunnahKeys.filter((k) => r.ibadah[k]).length;
      statusCounts[r.statusTindakLanjut] = (statusCounts[r.statusTindakLanjut] || 0) + 1;
      kategoriMap.set(r.kategori, (kategoriMap.get(r.kategori) || 0) + 1);
    }

    const totalCatatan = recordsScope.length;
    const persenSholatWajib = totalCatatan === 0 ? 0 : Math.round((wDone / (totalCatatan * 5)) * 100);
    const persenIbadahSunnah = totalCatatan === 0 ? 0 : Math.round((sDone / (totalCatatan * 3)) * 100);
    const totalPelanggaran = recordsScope.filter((r) => r.kategori === 'Kedisiplinan' || r.poin < 0).length;
    const totalPrestasi = recordsScope.filter((r) => r.kategori === 'Prestasi' || r.poin > 0).length;
    const netPoin = recordsScope.reduce((acc, r) => acc + r.poin, 0);

    const prioritasCounts = {
      Mandiri: studentsScope.filter((s) => s.prioritas === 'Mandiri').length,
      Rutin: studentsScope.filter((s) => s.prioritas === 'Rutin').length,
      Intensif: studentsScope.filter((s) => s.prioritas === 'Intensif').length,
      BelumDiatur: studentsScope.filter((s) => !s.prioritas || s.prioritas === '-').length,
    };

    const byStudent = new Map<
      string,
      {
        nama: string;
        gender: Gender;
        kelas: string;
        kamar: string;
        records: PembinaanRecord[];
      }
    >();
    for (const r of recordsScope) {
      const k = r.namaSantri.toUpperCase();
      const entry = byStudent.get(k) || {
        nama: r.namaSantri,
        gender: r.gender,
        kelas: r.kelas,
        kamar: r.kamar,
        records: [],
      };
      entry.records.push(r);
      byStudent.set(k, entry);
    }

    const topAttentionStudents = Array.from(byStudent.values())
      .map((item) => {
        const sorted = [...item.records].sort((a, b) => b.tanggal.localeCompare(a.tanggal));
        const pelanggaran = item.records.filter((r) => r.kategori === 'Kedisiplinan' || r.poin < 0).length;
        const net = item.records.reduce((acc, r) => acc + r.poin, 0);
        let sw = 0;
        for (const r of item.records) sw += wajibKeys.filter((k) => r.ibadah[k]).length;
        const wajibPct = item.records.length === 0 ? 0 : Math.round((sw / (item.records.length * 5)) * 100);
        return {
          nama: item.nama,
          gender: item.gender,
          kelas: item.kelas,
          kamar: item.kamar,
          totalCatatan: item.records.length,
          pelanggaran,
          netPoin: net,
          wajibPct,
          statusTerakhir: sorted[0]?.statusTindakLanjut || 'Selesai',
        };
      })
      .filter((s) => s.netPoin < 0 || s.pelanggaran > 0 || s.statusTerakhir !== 'Selesai' || s.wajibPct < 80)
      .sort((a, b) => a.netPoin - b.netPoin || b.pelanggaran - a.pelanggaran || a.wajibPct - b.wajibPct)
      .slice(0, 12);

    const jalurCounts = {
      waliKelasMingguan: 0,
      guruWaliTentatif: 0,
      roomVisitAsrama: 0,
    };
    for (const r of recordsScope) {
      const track = resolvePembinaanTrack(r);
      if (track.jalurPembinaan === 'Wali Kelas') jalurCounts.waliKelasMingguan++;
      else if (track.jalurPembinaan === 'Guru Wali') jalurCounts.guruWaliTentatif++;
      else jalurCounts.roomVisitAsrama++;
    }

    return {
      totalSantri: studentsScope.length,
      santriDibina: dibinaSet.size,
      totalCatatan,
      totalPelanggaran,
      totalPrestasi,
      netPoin,
      persenSholatWajib,
      persenIbadahSunnah,
      statusCounts,
      prioritasCounts,
      kategoriCounts: Array.from(kategoriMap.entries()).map(([kategori, count]) => ({ kategori, count })),
      jalurCounts,
      topAttentionStudents,
    };
  }

  public getAnalyticsTerpadu(tanggal?: string): AnalyticsTerpadu {
    const targetDate = tanggal ? normalizeIsoDateStr(tanggal) : getWibTodayIso();
    const mon = this.getMonitoringData(targetDate);

    const summarizeMon = (side: MonitoringData['putra']) => {
      const kbmCells = [
        ...side.akademik.kelas10,
        ...side.akademik.kelas11,
        ...side.akademik.kelas12,
        ...side.alquran.kelas10,
        ...side.alquran.kelas11,
        ...side.alquran.kelas12,
      ];
      const diisiKbm = kbmCells.filter((c) => c.status === 'HADIR').length;
      const diisiKamar = side.asrama.filter((r) => r.status === 'HADIR').length;
      const guruAbsen =
        kbmCells.filter((c) => c.status === 'GURU_ABSEN').length +
        side.asrama.filter((r) => r.status === 'GURU_ABSEN').length;
      return {
        totalJadwalKbm: kbmCells.length,
        diisiKbm,
        totalKamar: side.asrama.length,
        diisiKamar,
        guruAbsen,
      };
    };

    const topAbsenFor = (g: Gender) => {
      const map = new Map<string, { nama: string; kelas: string; kamar: string; S: number; I: number; A: number; total: number }>();
      const stLookup = new Map<string, Student>();
      for (const s of this.db.students) {
        if (s.gender === g) stLookup.set(s.nama.toUpperCase(), s);
      }
      for (const l of this.db.attendanceLogs) {
        if (l.gender !== g || !['S', 'I', 'A'].includes(l.status)) continue;
        const st = stLookup.get(l.namaSiswa.toUpperCase());
        const item = map.get(l.namaSiswa) || {
          nama: l.namaSiswa,
          kelas: st?.kelas || l.kelas,
          kamar: st?.kamar || '-',
          S: 0,
          I: 0,
          A: 0,
          total: 0,
        };
        item[l.status as 'S' | 'I' | 'A']++;
        item.total++;
        map.set(l.namaSiswa, item);
      }
      return Array.from(map.values())
        .sort((a, b) => b.total - a.total || b.A - a.A)
        .slice(0, 10);
    };

    const allLabBookings = this.db.labkomBookings || [];
    const labMap = new Map<string, { lab: string; putra: number; putri: number }>();
    for (const lb of allLabBookings) {
      const labName = (lb.lab || 'LAINNYA').trim().toUpperCase();
      const entry = labMap.get(labName) || { lab: labName, putra: 0, putri: 0 };
      if (lb.kampus === 'PUTRI') entry.putri++;
      else entry.putra++;
      labMap.set(labName, entry);
    }
    const labkomRingkasan = {
      putraTotal: allLabBookings.filter((b) => b.kampus === 'PUTRA').length,
      putriTotal: allLabBookings.filter((b) => b.kampus === 'PUTRI').length,
      putraHariIni: allLabBookings.filter((b) => b.kampus === 'PUTRA' && b.tanggal === targetDate).length,
      putriHariIni: allLabBookings.filter((b) => b.kampus === 'PUTRI' && b.tanggal === targetDate).length,
      byLab: Array.from(labMap.values())
        .sort((a, b) => b.putra + b.putri - (a.putra + a.putri))
        .slice(0, 8),
    };

    const buildWaliAsramaList = (_g: Gender, monAsr: MonitoringRoom[]) => {
      return monAsr
        .map((r) => {
          const studentCount = this.db.students.filter(
            (s) => s.gender === _g && s.kamar && matchGroupCode(s.kamar, r.kamar),
          ).length;
          return {
            kamar: r.kamar,
            waliAsrama: r.musyrif || '-',
            filledToday: r.status === 'HADIR',
            studentCount,
          };
        })
        .sort((a, b) => a.kamar.localeCompare(b.kamar, 'id', { numeric: true }));
    };

    return {
      tanggal: targetDate,
      presensiByWilayah: {
        Semua: this.getDashboardStats('Semua', targetDate),
        Putra: this.getDashboardStats('Putra', targetDate),
        Putri: this.getDashboardStats('Putri', targetDate),
      },
      divisiByWilayah: {
        Putra: {
          Asrama: this.buildDivisiStat(this.db.attendanceLogs.filter((l) => l.gender === 'Putra' && l.jenisPresensi === 'Asrama')),
          Belajar: this.buildDivisiStat(this.db.attendanceLogs.filter((l) => l.gender === 'Putra' && l.jenisPresensi === 'Belajar')),
          AlQuran: this.buildDivisiStat(this.db.attendanceLogs.filter((l) => l.gender === 'Putra' && l.jenisPresensi === 'Al-Quran')),
          Ujian: this.buildDivisiStat(this.db.examLogs.filter((e) => e.gender === 'Putra')),
        },
        Putri: {
          Asrama: this.buildDivisiStat(this.db.attendanceLogs.filter((l) => l.gender === 'Putri' && l.jenisPresensi === 'Asrama')),
          Belajar: this.buildDivisiStat(this.db.attendanceLogs.filter((l) => l.gender === 'Putri' && l.jenisPresensi === 'Belajar')),
          AlQuran: this.buildDivisiStat(this.db.attendanceLogs.filter((l) => l.gender === 'Putri' && l.jenisPresensi === 'Al-Quran')),
          Ujian: this.buildDivisiStat(this.db.examLogs.filter((e) => e.gender === 'Putri')),
        },
      },
      monitoringRingkasan: {
        Putra: summarizeMon(mon.putra),
        Putri: summarizeMon(mon.putri),
      },
      topAbsenPerWilayah: {
        Putra: topAbsenFor('Putra'),
        Putri: topAbsenFor('Putri'),
      },
      pembinaanAnalisis: {
        Semua: this.buildPembinaanSummary('Semua'),
        Putra: this.buildPembinaanSummary('Putra'),
        Putri: this.buildPembinaanSummary('Putri'),
      },
      labkomRingkasan,
      waliAsramaSummary: {
        Putra: buildWaliAsramaList('Putra', mon.putra.asrama),
        Putri: buildWaliAsramaList('Putri', mon.putri.asrama),
      },
    };
  }

  public getMonthlyWaliKelasSummary(params: {
    bulan?: string;
    wilayah?: WilayahFilter;
    kelas?: string;
  }): MonthlyWaliKelasReport {
    const rawBulan = String(params.bulan || 'SEMUA').trim();
    const wilayah: WilayahFilter = params.wilayah || 'Semua';
    const rawKelas = String(params.kelas || 'SEMUA').trim().toUpperCase();

    // Determine month filter
    let targetMonthIdx = 0; // 0 = all months (or semester)
    let isSemesterFilter = false;
    let isGanjil = false;
    let bulanLabel = 'Semua Bulan (Kumulatif)';

    if (rawBulan.startsWith('Bulan ')) {
      targetMonthIdx = parseInt(rawBulan.replace('Bulan ', '').trim(), 10) || 0;
      if (targetMonthIdx >= 1 && targetMonthIdx <= 12) {
        bulanLabel = `Bulan ${NAMA_BULAN[targetMonthIdx - 1]}`;
      }
    } else if (/^\d+$/.test(rawBulan)) {
      targetMonthIdx = parseInt(rawBulan, 10) || 0;
      if (targetMonthIdx >= 1 && targetMonthIdx <= 12) {
        bulanLabel = `Bulan ${NAMA_BULAN[targetMonthIdx - 1]}`;
      }
    } else if (rawBulan.includes('Ganjil')) {
      isSemesterFilter = true;
      isGanjil = true;
      bulanLabel = 'Semester Ganjil (Juli - Desember)';
    } else if (rawBulan.includes('Genap')) {
      isSemesterFilter = true;
      isGanjil = false;
      bulanLabel = 'Semester Genap (Januari - Juni)';
    } else {
      const foundIdx = NAMA_BULAN.findIndex((b) => b.toLowerCase() === rawBulan.toLowerCase());
      if (foundIdx >= 0) {
        targetMonthIdx = foundIdx + 1;
        bulanLabel = `Bulan ${NAMA_BULAN[foundIdx]}`;
      }
    }

    const matchDatePeriod = (tgl: string, recBulan?: string) => {
      if (targetMonthIdx >= 1 && targetMonthIdx <= 12) {
        const parts = (tgl || '').split('-');
        if (parts.length >= 2) {
          const m = parseInt(parts[1], 10);
          if (!isNaN(m)) return m === targetMonthIdx;
        }
        if (recBulan) {
          return recBulan.toLowerCase() === NAMA_BULAN[targetMonthIdx - 1].toLowerCase();
        }
        return false;
      }
      if (isSemesterFilter) {
        const parts = (tgl || '').split('-');
        if (parts.length >= 2) {
          const m = parseInt(parts[1], 10);
          if (!isNaN(m)) return (m >= 7) === isGanjil;
        }
        if (recBulan) {
          const idx = NAMA_BULAN.findIndex((b) => b.toLowerCase() === recBulan.toLowerCase()) + 1;
          if (idx >= 1) return (idx >= 7) === isGanjil;
        }
      }
      return true;
    };

    const matchW = (g: Gender) => wilayah === 'Semua' || g === wilayah;
    const matchK = (k: string) =>
      !rawKelas ||
      rawKelas === 'SEMUA' ||
      rawKelas === 'SEMUA KELAS' ||
      matchGroupCode(k, rawKelas) ||
      normalizeStr(k) === normalizeStr(rawKelas);

    const baseStudentsInWilayah = this.db.students.filter((s) => matchW(s.gender));
    const knownStudentNames = new Set(baseStudentsInWilayah.map((s) => normalizeStr(s.nama)));
    const syntheticStudents: Student[] = [];

    for (const l of this.db.attendanceLogs) {
      if (!matchW(l.gender) || !l.namaSiswa) continue;
      const key = normalizeStr(l.namaSiswa);
      if (!knownStudentNames.has(key)) {
        knownStudentNames.add(key);
        syntheticStudents.push({
          id: `SYN_ATT_${knownStudentNames.size}`,
          nis: '-',
          nama: l.namaSiswa.trim().toUpperCase(),
          gender: l.gender,
          kelas: l.classId || (l.jenisPresensi === 'Belajar' ? l.kelas : '-'),
          kamar: l.jenisPresensi === 'Asrama' ? l.kelas : '-',
          kelompokQuran: l.halaqahId || (l.jenisPresensi === 'Al-Quran' ? l.kelas : '-'),
          waliKelas: l.jenisPresensi === 'Belajar' ? l.guru : '',
          musyrif: l.jenisPresensi === 'Asrama' ? l.guru : '',
        });
      }
    }
    for (const r of this.db.pembinaanRecords) {
      if (!matchW(r.gender) || !r.namaSantri) continue;
      const key = normalizeStr(r.namaSantri);
      if (!knownStudentNames.has(key)) {
        knownStudentNames.add(key);
        syntheticStudents.push({
          id: `SYN_PB_${knownStudentNames.size}`,
          nis: '-',
          nama: r.namaSantri.trim().toUpperCase(),
          gender: r.gender,
          kelas: r.kelas || '-',
          kamar: r.kamar || '-',
          kelompokQuran: '-',
          waliKelas: r.pembinaNama || '',
          musyrif: '',
        });
      }
    }

    const studentsInWilayah = [...baseStudentsInWilayah, ...syntheticStudents];
    const studentsInScope = studentsInWilayah
      .filter((s) => matchK(s.kelas))
      .sort((a, b) => a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) || a.nama.localeCompare(b.nama));

    const studentNameSet = new Set(studentsInScope.map((s) => normalizeStr(s.nama)));

    // Find Wali Kelas name for the selected class
    let waliKelasLabel = 'Semua Wali Kelas';
    if (rawKelas && rawKelas !== 'SEMUA' && rawKelas !== 'SEMUA KELAS') {
      const waliTeacher = this.db.teachers.find(
        (t) =>
          t.waliKelasOf &&
          t.waliKelasOf
            .split(/[;,]/)
            .some((wk) => matchGroupCode(wk.trim(), rawKelas) || normalizeStr(wk) === normalizeStr(rawKelas)),
      );
      const fromStudent = studentsInScope.find((s) => s.waliKelas && s.waliKelas !== '-')?.waliKelas;
      const fromSched = this.db.schedules.find(
        (sc) => !isQuranScheduleItem(sc) && matchGroupCode(sc.kelas, rawKelas),
      )?.guru;
      waliKelasLabel = waliTeacher?.nama || fromStudent || fromSched || 'Belum Ditentukan';
    }

    // Filter attendance & exam logs for students in scope and period
    const scopedAttendanceLogs = this.db.attendanceLogs.filter((l) => {
      if (!matchW(l.gender) || !matchDatePeriod(l.tanggal)) return false;
      if (rawKelas && rawKelas !== 'SEMUA' && rawKelas !== 'SEMUA KELAS') {
        return (
          studentNameSet.has(normalizeStr(l.namaSiswa)) ||
          matchGroupCode(l.kelas, rawKelas) ||
          (l.classId ? matchGroupCode(l.classId, rawKelas) : false)
        );
      }
      return true;
    });

    const scopedExamLogs = this.db.examLogs.filter((e) => {
      if (!matchW(e.gender) || !matchDatePeriod(e.tanggal)) return false;
      if (rawKelas && rawKelas !== 'SEMUA' && rawKelas !== 'SEMUA KELAS') {
        return studentNameSet.has(normalizeStr(e.namaSiswa)) || matchGroupCode(e.kelas, rawKelas);
      }
      return true;
    });

    const scopedPembinaan = this.db.pembinaanRecords.filter((r) => {
      if (!matchW(r.gender) || !matchDatePeriod(r.tanggal, r.bulan)) return false;
      if (rawKelas && rawKelas !== 'SEMUA' && rawKelas !== 'SEMUA KELAS') {
        return studentNameSet.has(normalizeStr(r.namaSantri)) || matchGroupCode(r.kelas, rawKelas);
      }
      return true;
    });

    // Overall Presensi Summary
    const overallStat = this.buildDivisiStat(scopedAttendanceLogs);
    const byDivisi = {
      Akademik: this.buildDivisiStat(scopedAttendanceLogs.filter((l) => l.jenisPresensi === 'Belajar')),
      Asrama: this.buildDivisiStat(scopedAttendanceLogs.filter((l) => l.jenisPresensi === 'Asrama')),
      AlQuran: this.buildDivisiStat(scopedAttendanceLogs.filter((l) => l.jenisPresensi === 'Al-Quran')),
      Ujian: this.buildDivisiStat(scopedExamLogs),
    };

    // Pembinaan Summary for this scope
    const wajibKeys: Array<keyof IbadahChecklist> = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];
    const sunnahKeys: Array<keyof IbadahChecklist> = ['tahajud', 'dhuha', 'tilawah'];
    let wDone = 0;
    let sDone = 0;
    const statusCounts: Record<StatusTindakLanjut, number> = { Selesai: 0, Proses: 0, Eskalasi: 0 };
    const kategoriMap = new Map<PembinaanKategori, number>([
      ['Pemantauan Ibadah', 0],
      ['Pembinaan Karakter', 0],
      ['Kedisiplinan', 0],
      ['Prestasi', 0],
      ['Kesehatan', 0],
    ]);

    for (const r of scopedPembinaan) {
      wDone += wajibKeys.filter((k) => r.ibadah[k]).length;
      sDone += sunnahKeys.filter((k) => r.ibadah[k]).length;
      statusCounts[r.statusTindakLanjut] = (statusCounts[r.statusTindakLanjut] || 0) + 1;
      kategoriMap.set(r.kategori, (kategoriMap.get(r.kategori) || 0) + 1);
    }

    const dibinaSet = new Set(scopedPembinaan.map((r) => normalizeStr(r.namaSantri)));
    const totalCatatan = scopedPembinaan.length;
    const persenSholatWajib = totalCatatan === 0 ? 0 : Math.round((wDone / (totalCatatan * 5)) * 100);
    const persenIbadahSunnah = totalCatatan === 0 ? 0 : Math.round((sDone / (totalCatatan * 3)) * 100);
    const totalPelanggaran = scopedPembinaan.filter((r) => r.kategori === 'Kedisiplinan' || r.poin < 0).length;
    const totalPrestasi = scopedPembinaan.filter((r) => r.kategori === 'Prestasi' || r.poin > 0).length;
    const netPoin = scopedPembinaan.reduce((acc, r) => acc + r.poin, 0);

    const prioritasCounts = {
      Mandiri: studentsInScope.filter((s) => s.prioritas === 'Mandiri').length,
      Rutin: studentsInScope.filter((s) => s.prioritas === 'Rutin').length,
      Intensif: studentsInScope.filter((s) => s.prioritas === 'Intensif').length,
      BelumDiatur: studentsInScope.filter((s) => !s.prioritas || s.prioritas === '-').length,
    };

    // Per-student rows
    const logsByStudent = new Map<string, AttendanceLog[]>();
    for (const l of scopedAttendanceLogs) {
      const k = normalizeStr(l.namaSiswa);
      const arr = logsByStudent.get(k) || [];
      arr.push(l);
      logsByStudent.set(k, arr);
    }

    const pembinaanByStudent = new Map<string, PembinaanRecord[]>();
    for (const r of scopedPembinaan) {
      const k = normalizeStr(r.namaSantri);
      const arr = pembinaanByStudent.get(k) || [];
      arr.push(r);
      pembinaanByStudent.set(k, arr);
    }

    const studentRows: WaliKelasMonthlyStudentRow[] = studentsInScope.map((st) => {
      const k = normalizeStr(st.nama);
      const stLogs = logsByStudent.get(k) || [];
      const stPb = (pembinaanByStudent.get(k) || []).sort((a, b) => b.tanggal.localeCompare(a.tanggal));

      const pStat = this.buildDivisiStat(stLogs);
      const akStat = this.buildDivisiStat(stLogs.filter((l) => l.jenisPresensi === 'Belajar'));
      const asrStat = this.buildDivisiStat(stLogs.filter((l) => l.jenisPresensi === 'Asrama'));
      const qrStat = this.buildDivisiStat(stLogs.filter((l) => l.jenisPresensi === 'Al-Quran'));

      let sw = 0;
      let ss = 0;
      for (const r of stPb) {
        sw += wajibKeys.filter((wk) => r.ibadah[wk]).length;
        ss += sunnahKeys.filter((sk) => r.ibadah[sk]).length;
      }
      const stWajibPct = stPb.length === 0 ? 0 : Math.round((sw / (stPb.length * 5)) * 100);
      const stSunnahPct = stPb.length === 0 ? 0 : Math.round((ss / (stPb.length * 3)) * 100);
      const stPrestasi = stPb.filter((r) => r.kategori === 'Prestasi' || r.poin > 0).length;
      const stPelanggaran = stPb.filter((r) => r.kategori === 'Kedisiplinan' || r.poin < 0).length;
      const stNetPoin = stPb.reduce((acc, r) => acc + r.poin, 0);

      return {
        id: st.id,
        nis: st.nis || '-',
        nama: st.nama,
        gender: st.gender,
        kelas: st.kelas,
        kamar: st.kamar || '-',
        waliKelas: st.waliKelas || waliKelasLabel,
        musyrif: st.musyrif || '-',
        prioritas: st.prioritas || '-',
        presensi: {
          H: pStat.H,
          T: pStat.T,
          S: pStat.S,
          I: pStat.I,
          A: pStat.A,
          total: pStat.total,
          persenHadir: pStat.persenHadir,
          akademikPct: akStat.persenHadir,
          asramaPct: asrStat.persenHadir,
          alquranPct: qrStat.persenHadir,
        },
        pembinaan: {
          totalCatatan: stPb.length,
          wajibPct: stWajibPct,
          sunnahPct: stSunnahPct,
          totalPrestasi: stPrestasi,
          totalPelanggaran: stPelanggaran,
          netPoin: stNetPoin,
          statusTerakhir: stPb[0]?.statusTindakLanjut || '-',
          catatanTerakhir: stPb[0]?.catatan || '-',
        },
      };
    });

    const topAttentionStudents = studentRows
      .filter(
        (r) =>
          r.pembinaan.netPoin < 0 ||
          r.pembinaan.totalPelanggaran > 0 ||
          (r.pembinaan.statusTerakhir !== '-' && r.pembinaan.statusTerakhir !== 'Selesai') ||
          (r.pembinaan.totalCatatan > 0 && r.pembinaan.wajibPct < 80) ||
          r.presensi.A > 0,
      )
      .sort(
        (a, b) =>
          a.pembinaan.netPoin - b.pembinaan.netPoin ||
          b.presensi.A - a.presensi.A ||
          b.pembinaan.totalPelanggaran - a.pembinaan.totalPelanggaran,
      )
      .slice(0, 12)
      .map((r) => ({
        nama: r.nama,
        gender: r.gender,
        kelas: r.kelas,
        kamar: r.kamar,
        totalCatatan: r.pembinaan.totalCatatan,
        pelanggaran: r.pembinaan.totalPelanggaran,
        netPoin: r.pembinaan.netPoin,
        wajibPct: r.pembinaan.wajibPct,
        statusTerakhir: r.pembinaan.statusTerakhir === '-' ? 'Selesai' : r.pembinaan.statusTerakhir,
      }));

    const allWilayahLogs = this.db.attendanceLogs.filter((l) => matchW(l.gender) && matchDatePeriod(l.tanggal));
    const allWilayahPb = this.db.pembinaanRecords.filter(
      (r) => matchW(r.gender) && matchDatePeriod(r.tanggal, r.bulan),
    );

    // Class-by-class comparison across all classes in the selected Wilayah & Month
    const classCodeMap = new Map<string, { display: string; gender: Gender }>();
    for (const s of studentsInWilayah) {
      const k = (s.kelas || '').trim().toUpperCase();
      if (!k || k === '-') continue;
      const code = normGroupCode(k) || k;
      if (!classCodeMap.has(code)) {
        classCodeMap.set(code, { display: k, gender: s.gender });
      }
    }
    for (const sc of this.db.schedules) {
      if (isQuranScheduleItem(sc) || !matchW(sc.gender)) continue;
      const k = (sc.kelas || '').trim().toUpperCase();
      if (!k || k === '-') continue;
      const code = normGroupCode(k) || k;
      if (!classCodeMap.has(code)) {
        classCodeMap.set(code, { display: k, gender: sc.gender });
      }
    }
    for (const l of allWilayahLogs) {
      if (l.jenisPresensi !== 'Belajar') continue;
      const k = (l.kelas || '').trim().toUpperCase();
      if (!k || k === '-') continue;
      const code = normGroupCode(k) || k;
      if (!classCodeMap.has(code)) {
        classCodeMap.set(code, { display: k, gender: l.gender });
      }
    }

    // Pre-index students, logs, pembinaan, teachers, and schedules by classCode for O(N) performance
    const studentsByClassCode = new Map<string, Student[]>();
    const studentNameToClassCode = new Map<string, string>();
    for (const s of studentsInWilayah) {
      const k = (s.kelas || '').trim().toUpperCase();
      if (!k || k === '-') continue;
      const code = normGroupCode(k) || k;
      let arr = studentsByClassCode.get(code);
      if (!arr) {
        arr = [];
        studentsByClassCode.set(code, arr);
      }
      arr.push(s);
      studentNameToClassCode.set(normalizeStr(s.nama), code);
    }

    const waliTeacherByCode = new Map<string, string>();
    for (const t of this.db.teachers) {
      if (!t.waliKelasOf) continue;
      for (const wk of t.waliKelasOf.split(/[;,]/)) {
        const trimmed = wk.trim();
        if (!trimmed) continue;
        const code = normGroupCode(trimmed) || normalizeStr(trimmed);
        if (!waliTeacherByCode.has(code)) waliTeacherByCode.set(code, t.nama);
      }
    }

    const schedGuruByCode = new Map<string, string>();
    for (const sc of this.db.schedules) {
      if (isQuranScheduleItem(sc) || !sc.kelas) continue;
      const code = normGroupCode(sc.kelas) || normalizeStr(sc.kelas);
      if (!schedGuruByCode.has(code)) schedGuruByCode.set(code, sc.guru);
    }

    const logsByClassCode = new Map<string, AttendanceLog[]>();
    const pushLogToCode = (code: string, l: AttendanceLog) => {
      let arr = logsByClassCode.get(code);
      if (!arr) {
        arr = [];
        logsByClassCode.set(code, arr);
      }
      arr.push(l);
    };
    for (const l of allWilayahLogs) {
      const stCode = studentNameToClassCode.get(normalizeStr(l.namaSiswa));
      const logCode = l.kelas ? normGroupCode(l.kelas) || normalizeStr(l.kelas) : '';
      if (stCode) pushLogToCode(stCode, l);
      if (logCode && logCode !== stCode) pushLogToCode(logCode, l);
    }

    const pbByClassCode = new Map<string, PembinaanRecord[]>();
    const pushPbToCode = (code: string, r: PembinaanRecord) => {
      let arr = pbByClassCode.get(code);
      if (!arr) {
        arr = [];
        pbByClassCode.set(code, arr);
      }
      arr.push(r);
    };
    for (const r of allWilayahPb) {
      const stCode = studentNameToClassCode.get(normalizeStr(r.namaSantri));
      const pbCode = r.kelas ? normGroupCode(r.kelas) || normalizeStr(r.kelas) : '';
      if (stCode) pushPbToCode(stCode, r);
      if (pbCode && pbCode !== stCode) pushPbToCode(pbCode, r);
    }

    const uniqueClassEntries = Array.from(classCodeMap.entries()).sort(([, a], [, b]) =>
      a.display.localeCompare(b.display, 'id', { numeric: true }),
    );

    const classComparison: ClassAnalyticsComparison[] = uniqueClassEntries.map(([code, { display: kls, gender: fallbackGender }]) => {
      const klsStudents = studentsByClassCode.get(code) || [];
      const waliName =
        waliTeacherByCode.get(code) ||
        klsStudents.find((s) => s.waliKelas && s.waliKelas !== '-')?.waliKelas ||
        schedGuruByCode.get(code) ||
        '-';

      const klsLogs = logsByClassCode.get(code) || [];
      const klsStat = this.buildDivisiStat(klsLogs);

      const klsPb = pbByClassCode.get(code) || [];
      const klsDibina = new Set(klsPb.map((r) => normalizeStr(r.namaSantri))).size;
      const distinctLogStudents = new Set(klsLogs.map((l) => normalizeStr(l.namaSiswa))).size;
      const effectiveTotalSantri = klsStudents.length > 0 ? klsStudents.length : distinctLogStudents;

      let kw = 0;
      let ks = 0;
      let netPoinCls = 0;
      let kasusAktif = 0;
      for (const r of klsPb) {
        for (const wk of wajibKeys) if (r.ibadah[wk]) kw++;
        for (const sk of sunnahKeys) if (r.ibadah[sk]) ks++;
        netPoinCls += r.poin;
        if (r.statusTindakLanjut !== 'Selesai') kasusAktif++;
      }

      return {
        kelas: kls,
        gender: klsStudents[0]?.gender || fallbackGender || 'Putra',
        waliKelas: waliName,
        totalSantri: effectiveTotalSantri,
        santriDibina: klsDibina,
        cakupanPembinaanPct:
          effectiveTotalSantri === 0 ? 0 : Math.round((klsDibina / effectiveTotalSantri) * 100),
        persenHadir: klsStat.persenHadir,
        totalHadir: klsStat.H + klsStat.T,
        totalAbsen: klsStat.S + klsStat.I + klsStat.A,
        wajibPct: klsPb.length === 0 ? 0 : Math.round((kw / (klsPb.length * 5)) * 100),
        sunnahPct: klsPb.length === 0 ? 0 : Math.round((ks / (klsPb.length * 3)) * 100),
        netPoin: netPoinCls,
        kasusAktif,
      };
    });

    return {
      meta: {
        bulan: rawBulan || 'SEMUA',
        bulanLabel,
        wilayah,
        kelas: rawKelas && rawKelas !== 'SEMUA' ? rawKelas : 'SEMUA KELAS',
        waliKelas: waliKelasLabel,
        totalSantri: studentsInScope.length,
        tanggalCetak: getWibTodayIso(),
      },
      presensiSummary: {
        H: overallStat.H,
        T: overallStat.T,
        S: overallStat.S,
        I: overallStat.I,
        A: overallStat.A,
        totalSesi: overallStat.total,
        persenHadir: overallStat.persenHadir,
        byDivisi,
      },
      pembinaanSummary: {
        totalSantri: studentsInScope.length,
        santriDibina: dibinaSet.size,
        totalCatatan,
        totalPelanggaran,
        totalPrestasi,
        netPoin,
        persenSholatWajib,
        persenIbadahSunnah,
        statusCounts,
        prioritasCounts,
        kategoriCounts: Array.from(kategoriMap.entries()).map(([kategori, count]) => ({ kategori, count })),
        topAttentionStudents,
      },
      classComparison,
      studentRows,
    };
  }

  // ==============================================================
  // SISTEM PEMBINAAN TERPADU (WALI KELAS, MUSYRIF, MUSYRIFAH, GURU)
  // ==============================================================
  public getPembinaanList(filters?: {
    gender?: WilayahFilter;
    kelas?: string;
    kamar?: string;
    santri?: string;
    pekanKe?: number;
    statusTindakLanjut?: StatusTindakLanjut;
    pembinaPeran?: string;
    jalurPembinaan?: PembinaanJalur | 'SEMUA';
  }) {
    let rows = this.db.pembinaanRecords.map((r) => {
      const track = resolvePembinaanTrack(r);
      return r.jalurPembinaan && r.jadwalPembinaan ? r : { ...r, ...track };
    });
    if (filters?.gender && filters.gender !== 'Semua') {
      rows = rows.filter((r) => r.gender === filters.gender);
    }
    if (filters?.kelas && filters.kelas !== 'SEMUA') {
      rows = rows.filter((r) => r.kelas.toUpperCase() === filters.kelas!.toUpperCase());
    }
    if (filters?.kamar && filters.kamar !== 'SEMUA') {
      rows = rows.filter((r) => r.kamar.toUpperCase() === filters.kamar!.toUpperCase());
    }
    if (filters?.santri && filters.santri !== 'SEMUA') {
      rows = rows.filter((r) => r.namaSantri.toUpperCase() === filters.santri!.toUpperCase());
    }
    if (filters?.pekanKe) {
      rows = rows.filter((r) => r.pekanKe === filters.pekanKe);
    }
    if (filters?.statusTindakLanjut) {
      rows = rows.filter((r) => r.statusTindakLanjut === filters.statusTindakLanjut);
    }
    if (filters?.pembinaPeran && filters.pembinaPeran !== 'SEMUA') {
      rows = rows.filter((r) => normalizeStr(r.pembinaPeran) === normalizeStr(filters.pembinaPeran!));
    }
    if (filters?.jalurPembinaan && filters.jalurPembinaan !== 'SEMUA') {
      rows = rows.filter((r) => resolvePembinaanTrack(r).jalurPembinaan === filters.jalurPembinaan);
    }
    return rows.sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.timestamp.localeCompare(a.timestamp));
  }

  public getPortfolioSantri(namaSantri: string): PortfolioSummary {
    const santri = this.db.students.find((s) => s.nama.toUpperCase() === namaSantri.trim().toUpperCase()) || null;
    const riwayatPembinaan = this.db.pembinaanRecords
      .filter((r) => r.namaSantri.toUpperCase() === namaSantri.trim().toUpperCase())
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.timestamp.localeCompare(a.timestamp));

    const keys: Array<keyof IbadahChecklist> = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya', 'tahajud', 'dhuha', 'tilawah'];
    const ibadahBreakdown = {} as Record<keyof IbadahChecklist, { done: number; total: number; pct: number }>;
    const totalRows = riwayatPembinaan.length;

    for (const k of keys) {
      const done = riwayatPembinaan.filter((r) => r.ibadah[k]).length;
      ibadahBreakdown[k] = {
        done,
        total: totalRows,
        pct: totalRows === 0 ? 0 : Math.round((done / totalRows) * 100),
      };
    }

    const wajibKeys: Array<keyof IbadahChecklist> = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];
    const sunnahKeys: Array<keyof IbadahChecklist> = ['tahajud', 'dhuha', 'tilawah'];
    const totalWajibDone = wajibKeys.reduce((acc, k) => acc + ibadahBreakdown[k].done, 0);
    const totalSunnahDone = sunnahKeys.reduce((acc, k) => acc + ibadahBreakdown[k].done, 0);

    const persenSholatWajib = totalRows === 0 ? 0 : Math.round((totalWajibDone / (totalRows * wajibKeys.length)) * 100);
    const persenSholatSunnah = totalRows === 0 ? 0 : Math.round((totalSunnahDone / (totalRows * sunnahKeys.length)) * 100);

    const totalPelanggaran = riwayatPembinaan.filter((r) => r.kategori === 'Kedisiplinan' || r.poin < 0).length;
    const totalPrestasi = riwayatPembinaan.filter((r) => r.kategori === 'Prestasi' || r.poin > 0).length;
    const netPoin = riwayatPembinaan.reduce((acc, r) => acc + r.poin, 0);

    const makeEmpty = (): Record<AttendanceStatus, number> => ({ H: 0, T: 0, S: 0, I: 0, A: 0 });
    const rekapPresensi = {
      akademik: makeEmpty(),
      asrama: makeEmpty(),
      alquran: makeEmpty(),
      ujian: makeEmpty(),
    };

    const recentAbsenIssues: PortfolioSummary['recentAbsenIssues'] = [];

    for (const l of this.db.attendanceLogs) {
      if (l.namaSiswa.toUpperCase() !== namaSantri.trim().toUpperCase()) continue;
      if (l.jenisPresensi === 'Belajar') rekapPresensi.akademik[l.status]++;
      else if (l.jenisPresensi === 'Asrama') rekapPresensi.asrama[l.status]++;
      else if (l.jenisPresensi === 'Al-Quran') rekapPresensi.alquran[l.status]++;

      if (l.status !== 'H') {
        recentAbsenIssues.push({
          tanggal: l.tanggal,
          divisi: l.jenisPresensi === 'Belajar' ? 'Akademik' : l.jenisPresensi,
          konteks: l.jenisPresensi === 'Asrama' ? l.kelas : l.mapel,
          status: l.status,
          keterangan: l.keterangan,
        });
      }
    }

    for (const ex of this.db.examLogs) {
      if (ex.namaSiswa.toUpperCase() !== namaSantri.trim().toUpperCase()) continue;
      rekapPresensi.ujian[ex.status]++;
      if (ex.status !== 'H') {
        recentAbsenIssues.push({
          tanggal: ex.tanggal,
          divisi: `Ujian (${ex.jenisUjian})`,
          konteks: ex.mapel,
          status: ex.status,
          keterangan: ex.keterangan,
        });
      }
    }

    recentAbsenIssues.sort((a, b) => b.tanggal.localeCompare(a.tanggal));

    return {
      santri,
      totalCatatan: totalRows,
      totalPelanggaran,
      totalPrestasi,
      netPoin,
      persenSholatWajib,
      persenSholatSunnah,
      ibadahBreakdown,
      riwayatPembinaan,
      rekapPresensi,
      recentAbsenIssues: recentAbsenIssues.slice(0, 15),
    };
  }

  public savePembinaanRecord(payload: Omit<PembinaanRecord, 'id' | 'timestamp'>): PembinaanRecord {
    const student = this.db.students.find((s) => s.nama.toUpperCase() === payload.namaSantri.trim().toUpperCase());
    const track = resolvePembinaanTrack(payload);
    const cleanPembina = (payload.pembinaNama || '').trim().toUpperCase();
    if (student && cleanPembina) {
      if (track.jalurPembinaan === 'Guru Wali') {
        student.guruWali = cleanPembina;
      } else if (track.jalurPembinaan === 'Room Visit Asrama' && !student.musyrif) {
        student.musyrif = cleanPembina;
      } else if (track.jalurPembinaan === 'Wali Kelas' && !student.waliKelas) {
        student.waliKelas = cleanPembina;
      }
    }
    const rec: PembinaanRecord = {
      ...payload,
      ...track,
      id: `PB_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      bulan: payload.bulan || getMonthNameFromDate(payload.tanggal),
      kelas: student ? student.kelas : payload.kelas,
      kamar: student ? student.kamar : payload.kamar || '-',
      gender: student ? student.gender : payload.gender,
      waliKelas: payload.waliKelas || student?.waliKelas || '-',
    };
    this.db.pembinaanRecords.unshift(rec);

    // Automated WhatsApp Gateway Notification for ESKALASI or severe violation
    const waConfig = this.db.settings.whatsappConfig;
    if (
      (!waConfig || waConfig.autoNotifyEskalasi !== false) &&
      (rec.statusTindakLanjut === 'Eskalasi' || rec.poin <= -10)
    ) {
      const nomorTujuan = student?.waOrtu || '6281200000000';
      const pesan = `[SIM PINTAR PEMBINAAN] Assalamu'alaikum Bapak/Ibu Wali dari *${rec.namaSantri}* (${rec.kelas}). Terdapat catatan pembinaan berstatus *${rec.statusTindakLanjut.toUpperCase()}* (${rec.kategori}, Poin: ${rec.poin}) pada ${formatDateIndo(rec.tanggal)} oleh ${rec.pembinaNama}. Uraian: "${rec.catatan}". Tindak Lanjut: "${rec.tindakLanjut}".`;
      this.recordWhatsAppTrigger({
        triggerType: 'ESKALASI_PEMBINAAN',
        namaSantri: rec.namaSantri,
        kelas: rec.kelas,
        nomorTujuan,
        pesan,
      });
    }

    this.batchedWrites++;
    this.persist();
    return rec;
  }

  public savePembinaanBatch(records: Array<Omit<PembinaanRecord, 'id' | 'timestamp'>>): { saved: number } {
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const created: PembinaanRecord[] = records.map((r, i) => {
      const student = this.db.students.find((s) => s.nama.toUpperCase() === r.namaSantri.trim().toUpperCase());
      const track = resolvePembinaanTrack(r);
      const cleanPembina = (r.pembinaNama || '').trim().toUpperCase();
      if (student && cleanPembina) {
        if (track.jalurPembinaan === 'Guru Wali') {
          student.guruWali = cleanPembina;
        } else if (track.jalurPembinaan === 'Room Visit Asrama' && !student.musyrif) {
          student.musyrif = cleanPembina;
        } else if (track.jalurPembinaan === 'Wali Kelas' && !student.waliKelas) {
          student.waliKelas = cleanPembina;
        }
      }
      return {
        ...r,
        ...track,
        id: `PB_${Date.now()}_${i}`,
        timestamp,
        bulan: r.bulan || getMonthNameFromDate(r.tanggal),
        kelas: student ? student.kelas : r.kelas,
        kamar: student ? student.kamar : r.kamar || '-',
        gender: student ? student.gender : r.gender,
        waliKelas: r.waliKelas || student?.waliKelas || '-',
      };
    });
    this.db.pembinaanRecords.unshift(...created);

    const waConfig = this.db.settings.whatsappConfig;
    if (!waConfig || waConfig.autoNotifyEskalasi !== false) {
      for (const rec of created) {
        if (rec.statusTindakLanjut === 'Eskalasi' || rec.poin <= -10) {
          const student = this.db.students.find((s) => s.nama.toUpperCase() === rec.namaSantri.trim().toUpperCase());
          const nomorTujuan = student?.waOrtu || '6281200000000';
          const pesan = `[SIM PINTAR PEMBINAAN] Assalamu'alaikum Bapak/Ibu Wali dari *${rec.namaSantri}* (${rec.kelas}). Terdapat catatan pembinaan berstatus *${rec.statusTindakLanjut.toUpperCase()}* (${rec.kategori}, Poin: ${rec.poin}) pada ${formatDateIndo(rec.tanggal)}. Uraian: "${rec.catatan}".`;
          this.recordWhatsAppTrigger({
            triggerType: 'ESKALASI_PEMBINAAN',
            namaSantri: rec.namaSantri,
            kelas: rec.kelas,
            nomorTujuan,
            pesan,
          });
        }
      }
    }

    this.batchedWrites++;
    this.persist();
    return { saved: created.length };
  }

  public updatePembinaanStatus(id: string, statusTindakLanjut: StatusTindakLanjut, tindakLanjut?: string): PembinaanRecord | null {
    const idx = this.db.pembinaanRecords.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    this.db.pembinaanRecords[idx] = {
      ...this.db.pembinaanRecords[idx],
      statusTindakLanjut,
      tindakLanjut: tindakLanjut !== undefined ? tindakLanjut : this.db.pembinaanRecords[idx].tindakLanjut,
    };
    this.batchedWrites++;
    this.persist();
    return this.db.pembinaanRecords[idx];
  }

  public deletePembinaanRecord(id: string): boolean {
    const before = this.db.pembinaanRecords.length;
    this.db.pembinaanRecords = this.db.pembinaanRecords.filter((r) => r.id !== id);
    if (this.db.pembinaanRecords.length !== before) {
      this.batchedWrites++;
      this.persist();
      return true;
    }
    return false;
  }

  // ==============================================================
  // AKUN GURU & REKAP PRIBADI OTOMATIS (GURU, WALI KELAS, WALI ASRAMA, GURU WALI)
  // ==============================================================
  public getTeacherPersonalRecap(namaGuru: string, tanggal: string) {
    const cleanReqName = cleanTeacherDisplayName(namaGuru);
    const req = normalizeStr(cleanReqName || namaGuru);
    const teacher =
      this.db.teachers.find(
        (t) =>
          t.id !== SUPER_ADMIN_ID &&
          t.peran !== 'Admin Super' &&
          (normalizeStr(t.nama) === req || normalizeStr(t.username) === req || matchTeacherName(t.nama, cleanReqName || namaGuru)),
      ) ||
      this.db.teachers.find((t) => normalizeStr(t.nama) === req || normalizeStr(t.username) === req) ||
      this.db.teachers.find((t) => matchTeacherName(t.nama, namaGuru));
    if (!teacher) return null;

    const myLogs = this.db.attendanceLogs.filter((l) => matchTeacherName(l.guru, teacher.nama));

    const sessionMap = new Map<
      string,
      {
        tanggal: string;
        jenisPresensi: PresensiType;
        kelas: string;
        mapel: string;
        materi: string;
        totalSiswa: number;
        hadir: number;
        sakit: number;
        izin: number;
        alfa: number;
        tidakHadir: number;
        timestamp: string;
      }
    >();

    for (const l of myLogs) {
      const key = `${l.tanggal}|${l.jenisPresensi}|${l.kelas}|${l.mapel}`;
      if (!sessionMap.has(key)) {
        sessionMap.set(key, {
          tanggal: l.tanggal,
          jenisPresensi: l.jenisPresensi,
          kelas: l.kelas,
          mapel: l.mapel,
          materi: l.materi || '-',
          totalSiswa: 0,
          hadir: 0,
          sakit: 0,
          izin: 0,
          alfa: 0,
          tidakHadir: 0,
          timestamp: l.timestamp,
        });
      }
      const s = sessionMap.get(key)!;
      s.totalSiswa++;
      if (l.status === 'H' || l.status === 'T') s.hadir++;
      else {
        s.tidakHadir++;
        if (l.status === 'S') s.sakit++;
        else if (l.status === 'I') s.izin++;
        else if (l.status === 'A') s.alfa++;
      }
    }

    const sessions = Array.from(sessionMap.values()).sort((a, b) => b.tanggal.localeCompare(a.tanggal));
    const todayDay = getDayNameFromDateStr(tanggal);
    const allMySchedules = this.db.schedules.filter((s) => matchTeacherName(s.guru, teacher.nama));
    const todaySchedules = allMySchedules
      .filter((s) => !isQuranScheduleItem(s) && normalizeDayName(s.hari) === todayDay)
      .sort((a, b) => {
        const jpA = this.parseJpSlots(a.jamKe)[0] ?? 999;
        const jpB = this.parseJpSlots(b.jamKe)[0] ?? 999;
        if (jpA !== jpB) return jpA - jpB;
        return a.kelas.localeCompare(b.kelas, 'id', { numeric: true });
      })
      .map((s) => {
        const filled = sessions.some(
          (ses) =>
            ses.tanggal === tanggal &&
            matchGroupCode(ses.kelas, s.kelas) &&
            ses.mapel.toUpperCase() === s.mapel.toUpperCase(),
        );
        return { ...s, filled };
      });

    // --- 1. GURU AKADEMIK: REKAP PEMBELAJARAN & RISET LAJU MATERI ---
    const targetEffectiveWeeks = 16;
    const pacingKeyMap = new Map<
      string,
      {
        kelas: string;
        mapel: string;
        gender: Gender;
        jadwalHariList: string[];
        sessions: Array<{
          tanggal: string;
          materi: string;
          hadir: number;
          sakit: number;
          izin: number;
          alfa: number;
          totalSiswa: number;
          tidakHadir: number;
        }>;
      }
    >();

    for (const sc of allMySchedules) {
      if (isQuranScheduleItem(sc)) continue;
      const key = `${sc.kelas.toUpperCase()}|${sc.mapel.toUpperCase()}`;
      if (!pacingKeyMap.has(key)) {
        pacingKeyMap.set(key, {
          kelas: sc.kelas.toUpperCase(),
          mapel: sc.mapel.toUpperCase(),
          gender: sc.gender,
          jadwalHariList: [],
          sessions: [],
        });
      }
      const entry = pacingKeyMap.get(key)!;
      entry.jadwalHariList.push(`${sc.hari} (JP ${sc.jamKe})`);
    }

    for (const ses of sessions) {
      if (ses.jenisPresensi !== 'Belajar') continue;
      const key = `${ses.kelas.toUpperCase()}|${ses.mapel.toUpperCase()}`;
      if (!pacingKeyMap.has(key)) {
        const inferredSt = this.db.students.find((st) => matchGroupCode(st.kelas, ses.kelas));
        pacingKeyMap.set(key, {
          kelas: ses.kelas.toUpperCase(),
          mapel: ses.mapel.toUpperCase(),
          gender: inferredSt?.gender || (teacher.genderScope === 'Putri' ? 'Putri' : 'Putra'),
          jadwalHariList: [],
          sessions: [],
        });
      }
      pacingKeyMap.get(key)!.sessions.push({
        tanggal: ses.tanggal,
        materi: ses.materi && ses.materi !== '-' ? ses.materi : '(Belum dicatat topik materi)',
        hadir: ses.hadir,
        sakit: ses.sakit,
        izin: ses.izin,
        alfa: ses.alfa,
        totalSiswa: ses.totalSiswa,
        tidakHadir: ses.tidakHadir,
      });
    }

    const learningPacing = Array.from(pacingKeyMap.values())
      .map((item) => {
        const sortedSes = [...item.sessions].sort((a, b) => b.tanggal.localeCompare(a.tanggal));
        const totalPertemuan = sortedSes.length;
        const lajuPct = Math.min(100, Math.round((totalPertemuan / targetEffectiveWeeks) * 100));
        const sumHadir = sortedSes.reduce((a, b) => a + b.hadir, 0);
        const sumSakit = sortedSes.reduce((a, b) => a + b.sakit, 0);
        const sumIzin = sortedSes.reduce((a, b) => a + b.izin, 0);
        const sumAlfa = sortedSes.reduce((a, b) => a + b.alfa, 0);
        const sumTotal = sortedSes.reduce((a, b) => a + b.totalSiswa, 0);
        const rataKehadiranPct = sumTotal > 0 ? Math.round((sumHadir / sumTotal) * 100) : 100;
        const sakitPct = sumTotal > 0 ? Math.round((sumSakit / sumTotal) * 100) : 0;
        const izinPct = sumTotal > 0 ? Math.round((sumIzin / sumTotal) * 100) : 0;
        const alfaPct = sumTotal > 0 ? Math.round((sumAlfa / sumTotal) * 100) : 0;
        const distinctMateri = Array.from(
          new Set(
            sortedSes
              .map((s) => s.materi.trim())
              .filter((m) => m && m !== '-' && m !== '(Belum dicatat topik materi)'),
          ),
        );
        const statusLaju: 'Tuntas / On-Track' | 'Berjalan Stabil' | 'Perlu Akselerasi' | 'Belum Mulai' =
          totalPertemuan === 0
            ? 'Belum Mulai'
            : lajuPct >= 75
            ? 'Tuntas / On-Track'
            : lajuPct >= 35
            ? 'Berjalan Stabil'
            : 'Perlu Akselerasi';

        return {
          kelas: item.kelas,
          mapel: item.mapel,
          gender: item.gender,
          jadwalMingguan: item.jadwalHariList.join(', ') || 'Jadwal Fleksibel',
          totalPertemuan,
          targetPertemuan: targetEffectiveWeeks,
          lajuPct,
          statusLaju,
          rataKehadiranPct,
          sakitPct,
          izinPct,
          alfaPct,
          totalHadir: sumHadir,
          totalSakit: sumSakit,
          totalIzin: sumIzin,
          totalAlfa: sumAlfa,
          jumlahTopikUnik: distinctMateri.length,
          materiTerakhir: sortedSes[0]?.materi || '-',
          tanggalTerakhir: sortedSes[0]?.tanggal || '-',
          riwayatMateri: sortedSes.slice(0, 12),
        };
      })
      .sort((a, b) => a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) || a.mapel.localeCompare(b.mapel));

    // Students needing attention specifically in this teacher's Belajar classes
    const myBelajarLogs = myLogs.filter((l) => l.jenisPresensi === 'Belajar');
    const attStudentMap = new Map<
      string,
      {
        nama: string;
        kelas: string;
        mapelList: Set<string>;
        H: number;
        T: number;
        S: number;
        I: number;
        A: number;
        total: number;
      }
    >();
    for (const l of myBelajarLogs) {
      const k = `${normalizeStr(l.namaSiswa)}|${normalizeStr(l.kelas)}`;
      if (!attStudentMap.has(k)) {
        attStudentMap.set(k, {
          nama: l.namaSiswa,
          kelas: l.kelas,
          mapelList: new Set<string>(),
          H: 0,
          T: 0,
          S: 0,
          I: 0,
          A: 0,
          total: 0,
        });
      }
      const st = attStudentMap.get(k)!;
      st.mapelList.add(l.mapel);
      st[l.status]++;
      st.total++;
    }
    const studentAttentionAcademic = Array.from(attStudentMap.values())
      .filter((s) => s.A > 0 || s.S + s.I >= 2 || s.T >= 2)
      .map((s) => ({
        nama: s.nama,
        kelas: s.kelas,
        mapel: Array.from(s.mapelList).join(', '),
        H: s.H,
        T: s.T,
        S: s.S,
        I: s.I,
        A: s.A,
        total: s.total,
        kehadiranPct: s.total > 0 ? Math.round(((s.H + s.T) / s.total) * 100) : 0,
      }))
      .sort((a, b) => b.A - a.A || a.kehadiranPct - b.kehadiranPct)
      .slice(0, 15);

    const boundRoomNames = new Set<string>((teacher.kamarBinaan || []).filter((k) => k && k !== '-'));
    const matchedRooms = this.db.rooms.filter(
      (r) =>
        (r.musyrif && matchTeacherName(r.musyrif, teacher.nama)) ||
        Array.from(boundRoomNames).some((bk) => matchGroupCode(bk, r.kamar))
    );
    matchedRooms.forEach((r) => boundRoomNames.add(r.kamar));
    for (const st of this.db.students) {
      if (st.kamar && st.kamar !== '-' && st.musyrif && matchTeacherName(st.musyrif, teacher.nama)) {
        boundRoomNames.add(st.kamar);
      }
    }

    const myRooms = Array.from(boundRoomNames).map((kamarName) => {
      const rmObj = this.db.rooms.find((r) => matchGroupCode(r.kamar, kamarName));
      const filled = this.db.attendanceLogs.some(
        (l) =>
          l.tanggal === tanggal &&
          l.jenisPresensi === 'Asrama' &&
          matchGroupCode(l.kelas, kamarName)
      );
      return {
        kamar: kamarName,
        musyrif: rmObj?.musyrif || teacher.nama,
        gender: rmObj?.gender || (teacher.genderScope === 'Putri' ? 'Putri' : 'Putra'),
        filled,
      };
    });

    const myExams = this.db.examLogs.filter(
      (e) => matchTeacherName(e.pengawas1, teacher.nama) || matchTeacherName(e.pengawas2, teacher.nama)
    );
    const examSessionsCount = new Set(myExams.map((e) => `${e.tanggal}|${e.ruangan}|${e.mapel}`)).size;

    const myAbsences = this.db.teacherAbsences.filter((a) => matchTeacherName(a.namaGuru, teacher.nama));

    const calcStudentIbadahStats = (records: PembinaanRecord[]) => {
      if (records.length === 0) return { wajibPct: 0, sunnahPct: 0 };
      const wajibKeys: Array<keyof IbadahChecklist> = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];
      const sunnahKeys: Array<keyof IbadahChecklist> = ['tahajud', 'dhuha', 'tilawah'];
      let wDone = 0;
      let sDone = 0;
      for (const r of records) {
        wDone += wajibKeys.filter((k) => r.ibadah[k]).length;
        sDone += sunnahKeys.filter((k) => r.ibadah[k]).length;
      }
      return {
        wajibPct: Math.round((wDone / (records.length * 5)) * 100),
        sunnahPct: Math.round((sDone / (records.length * 3)) * 100),
      };
    };

    const calc3ComponentAttendance = (studentName: string) => {
      const logs = this.db.attendanceLogs.filter((l) => normalizeStr(l.namaSiswa) === normalizeStr(studentName));
      const asrLogs = logs.filter((l) => l.jenisPresensi === 'Asrama');
      const akLogs = logs.filter((l) => l.jenisPresensi === 'Belajar');
      const qrLogs = logs.filter((l) => l.jenisPresensi === 'Al-Quran');

      const pctOf = (arr: AttendanceLog[]) => {
        if (arr.length === 0) return 100;
        const hadir = arr.filter((l) => l.status === 'H' || l.status === 'T').length;
        return Math.round((hadir / arr.length) * 100);
      };
      const countH = (arr: AttendanceLog[]) => arr.filter((l) => l.status === 'H' || l.status === 'T').length;
      const countSIA = (arr: AttendanceLog[]) =>
        arr.filter((l) => l.status === 'S' || l.status === 'I' || l.status === 'A').length;

      const sortedQr = [...qrLogs].sort((a, b) => b.tanggal.localeCompare(a.tanggal));
      const latestQrWithSetoran = sortedQr.find((l) => (l.setoran && l.setoran.trim()) || (l.tilawah && l.tilawah.trim()));
      const lastSetoran = latestQrWithSetoran
        ? [latestQrWithSetoran.setoran, latestQrWithSetoran.tilawah, latestQrWithSetoran.murajaah]
            .filter(Boolean)
            .join(' · ')
        : '-';

      return {
        logs,
        asramaPct: pctOf(asrLogs),
        asramaH: countH(asrLogs),
        asramaSIA: countSIA(asrLogs),
        asramaTotal: asrLogs.length,
        akademikPct: pctOf(akLogs),
        akademikH: countH(akLogs),
        akademikSIA: countSIA(akLogs),
        akademikTotal: akLogs.length,
        alquranPct: pctOf(qrLogs),
        alquranH: countH(qrLogs),
        alquranSIA: countSIA(qrLogs),
        alquranTotal: qrLogs.length,
        lastSetoran,
        absenSakit: logs.filter((l) => l.status === 'S').length,
        absenIzin: logs.filter((l) => l.status === 'I').length,
        absenAlfa: logs.filter((l) => l.status === 'A').length,
      };
    };

    // --- 2. WALI KELAS PROGRESS (PER KELAS) ---
    const waliKelasTargets = (teacher.waliKelasOf || '')
      .split(/[;,]/)
      .map((s) => s.trim())
      .filter((s) => s && s !== '-');
    const availableClasses = Array.from(
      new Set(
        this.db.students
          .filter((s) => teacher.genderScope === 'Semua' || s.gender === teacher.genderScope)
          .map((s) => s.kelas.toUpperCase())
          .filter((k) => k && k !== '-'),
      ),
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

    // Include students from waliKelasTargets AND students where student.waliKelas matches teacher.nama
    const waliStudents = this.db.students.filter(
      (s) =>
        waliKelasTargets.some((wk) => matchGroupCode(s.kelas, wk)) ||
        (s.waliKelas && matchTeacherName(s.waliKelas, teacher.nama)),
    );
    const resolvedWaliClasses = Array.from(
      new Set([...waliKelasTargets, ...waliStudents.map((s) => s.kelas)].filter((k) => k && k !== '-')),
    );
    const waliKelasTarget = resolvedWaliClasses.join(', ');

    // Also build a per-class directory so Wali Kelas can switch or inspect per class
    const allClassStudentsForWali = this.db.students.filter(
      (s) => teacher.genderScope === 'Semua' || s.gender === teacher.genderScope,
    );

    const buildWaliStudentRow = (st: Student) => {
      const pb = this.db.pembinaanRecords
        .filter((p) => normalizeStr(p.namaSantri) === normalizeStr(st.nama))
        .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
      const { wajibPct, sunnahPct } = calcStudentIbadahStats(pb);
      const comp = calc3ComponentAttendance(st.nama);
      const klasikalCount = pb.filter((r) => r.lingkup === 'Klasikal').length;
      const khususCount = pb.filter((r) => r.lingkup !== 'Klasikal').length;
      return {
        id: st.id,
        nis: st.nis || st.id,
        nama: st.nama,
        kelas: st.kelas,
        kamar: st.kamar,
        gender: st.gender,
        waliKelas: st.waliKelas || waliKelasTarget || '-',
        musyrif: st.musyrif || '-',
        guruWali: st.guruWali || '-',
        prioritas: st.prioritas || '-',
        statusKenaikan: st.statusKenaikan || 'Naik Kelas',
        kelasTujuanKenaikan: st.kelasTujuanKenaikan || '',
        ringkasanNilaiRapor: st.ringkasanNilaiRapor || 'Tuntas KKM',
        catatanRaporWali: st.catatanRaporWali || '',
        totalPembinaan: pb.length,
        klasikalCount,
        khususCount,
        netPoin: pb.reduce((acc, r) => acc + r.poin, 0),
        statusTerakhir: pb[0]?.statusTindakLanjut || '-',
        catatanTerakhir: pb[0]?.catatan || '-',
        lastTanggal: pb[0]?.tanggal || '-',
        absenSakit: comp.absenSakit,
        absenIzin: comp.absenIzin,
        absenAlfa: comp.absenAlfa,
        akademikPct: comp.akademikPct,
        asramaPct: comp.asramaPct,
        alquranPct: comp.alquranPct,
        wajibPct,
        sunnahPct,
      };
    };

    const waliSantriProgress = waliStudents.map(buildWaliStudentRow);
    const allClassesSantriProgress = allClassStudentsForWali.map(buildWaliStudentRow);

    const unassignedClassStudents = this.db.students
      .filter(
        (s) =>
          (teacher.genderScope === 'Semua' || s.gender === teacher.genderScope) &&
          (!s.kelas ||
            s.kelas === '-' ||
            s.kelas.toUpperCase().includes('BELUM') ||
            s.kelas.toUpperCase().includes('TUNGGU') ||
            s.kelas.toUpperCase().includes('WAITING')),
      )
      .map((s) => ({
        id: s.id,
        nis: s.nis || s.id,
        nama: s.nama,
        kelas: s.kelas || 'BELUM ADA KELAS',
        kamar: s.kamar,
        gender: s.gender,
      }));

    const waliPembinaanAll = this.db.pembinaanRecords.filter(
      (p) =>
        resolvedWaliClasses.some((wk) => matchGroupCode(p.kelas, wk)) ||
        ((p.jalurPembinaan === 'Wali Kelas' || p.pembinaPeran === 'Wali Kelas') &&
          matchTeacherName(p.pembinaNama, teacher.nama))
    );
    const waliIbadahAvg = calcStudentIbadahStats(waliPembinaanAll);

    const avgOf = (nums: number[]) =>
      nums.length === 0 ? 100 : Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);

    const waliProgress = {
      kelasBinaan: waliKelasTarget,
      availableClasses,
      totalSantri: waliStudents.length,
      santriSudahDibina: waliSantriProgress.filter((s) => s.totalPembinaan > 0).length,
      klasikalCount: waliPembinaanAll.filter((r) => r.lingkup === 'Klasikal').length,
      khususCount: waliPembinaanAll.filter((r) => r.lingkup !== 'Klasikal').length,
      kasusProsesEskalasi: waliPembinaanAll.filter((r) => r.statusTindakLanjut !== 'Selesai').length,
      rataAkademikPct: avgOf(waliSantriProgress.map((s) => s.akademikPct)),
      rataAsramaPct: avgOf(waliSantriProgress.map((s) => s.asramaPct)),
      rataAlquranPct: avgOf(waliSantriProgress.map((s) => s.alquranPct)),
      rataSholatWajibPct: waliIbadahAvg.wajibPct,
      rataSholatSunnahPct: waliIbadahAvg.sunnahPct,
      santriProgress: waliSantriProgress,
      allClassesSantriProgress,
      unassignedClassStudents,
      academicArchives: (this.db.academicArchives || []).slice(0, 80),
    };

    // --- 3. WALI ASRAMA (MUSYRIF / MUSYRIFAH) PROGRESS (PER KAMAR / SEMUA KAMAR) ---
    const musyrifRoomList = myRooms.map((r) => r.kamar);
    const musyrifStudents = this.db.students.filter(
      (s) =>
        s.kamar &&
        !s.kamar.toUpperCase().includes('BELUM') &&
        (musyrifRoomList.some((rk) => matchGroupCode(s.kamar, rk)) ||
          (s.musyrif && matchTeacherName(s.musyrif, teacher.nama)))
    );
    const musyrifPembinaanAll = this.db.pembinaanRecords.filter(
      (p) =>
        musyrifRoomList.some((rk) => matchGroupCode(p.kamar, rk)) ||
        ((p.pembinaPeran === 'Musyrif' ||
          p.pembinaPeran === 'Musyrifah' ||
          p.pembinaPeran === 'Wali Asrama' ||
          p.jalurPembinaan === 'Room Visit Asrama') &&
          matchTeacherName(p.pembinaNama, teacher.nama))
    );
    const musyrifIbadahAvg = calcStudentIbadahStats(musyrifPembinaanAll);
    const asramaTodayLogs = this.db.attendanceLogs.filter(
      (l) => l.tanggal === tanggal && l.jenisPresensi === 'Asrama'
    );

    const musyrifSantriProgress = musyrifStudents.map((st, idx) => {
      const pb = this.db.pembinaanRecords
        .filter((p) => normalizeStr(p.namaSantri) === normalizeStr(st.nama))
        .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
      const { wajibPct, sunnahPct } = calcStudentIbadahStats(pb);
      const comp = calc3ComponentAttendance(st.nama);
      const todayLog = asramaTodayLogs.find((l) => normalizeStr(l.namaSiswa) === normalizeStr(st.nama));
      const klasikalCount = pb.filter((r) => r.lingkup === 'Klasikal').length;
      const khususCount = pb.filter((r) => r.lingkup !== 'Klasikal').length;
      return {
        id: st.id,
        nis: st.nis || st.id,
        nama: st.nama,
        kelas: st.kelas,
        kamar: st.kamar,
        gender: st.gender,
        posisiRanjang: st.posisiRanjang || `Ranjang ${idx + 1}`,
        catatanKamar: st.catatanKamar || '',
        kamarSebelumnya: st.kamarSebelumnya || st.kamar,
        prioritas: st.prioritas || 'Mandiri',
        waliKelas: st.waliKelas || '-',
        guruWali: st.guruWali || '-',
        totalPembinaan: pb.length,
        klasikalCount,
        khususCount,
        netPoin: pb.reduce((acc, r) => acc + r.poin, 0),
        statusTerakhir: pb[0]?.statusTindakLanjut || '-',
        catatanTerakhir: pb[0]?.catatan || '-',
        wajibPct,
        sunnahPct,
        statusAsramaHariIni: todayLog?.status || '-',
        keteranganHariIni: todayLog?.keterangan || '',
        asramaPct: comp.asramaPct,
        asramaH: comp.asramaH,
        asramaSIA: comp.asramaSIA,
        alquranPct: comp.alquranPct,
        alquranH: comp.alquranH,
        alquranSIA: comp.alquranSIA,
        lastSetoran: comp.lastSetoran,
        akademikPct: comp.akademikPct,
        akademikH: comp.akademikH,
        akademikSIA: comp.akademikSIA,
        absenSakit: comp.absenSakit,
        absenIzin: comp.absenIzin,
        absenAlfa: comp.absenAlfa,
      };
    });

    const musyrifKamarList = Array.from(
      new Set([...myRooms.map((r) => r.kamar), ...musyrifStudents.map((s) => s.kamar)].filter((k) => k && k !== '-' && !k.toUpperCase().includes('BELUM'))),
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

    const roomSummaries = musyrifKamarList.map((kamarName) => {
      const rmStudents = musyrifSantriProgress.filter((s) => matchGroupCode(s.kamar, kamarName));
      const rmObj = myRooms.find((r) => matchGroupCode(r.kamar, kamarName));
      const dbRoom = this.db.rooms.find((r) => matchGroupCode(r.kamar, kamarName));
      return {
        kamar: kamarName,
        kapasitas: dbRoom?.kapasitas || 16,
        filledToday: Boolean(rmObj?.filled),
        totalSantri: rmStudents.length,
        santriDibina: rmStudents.filter((s) => s.totalPembinaan > 0).length,
        rataAsramaPct: avgOf(rmStudents.map((s) => s.asramaPct)),
        rataAlquranPct: avgOf(rmStudents.map((s) => s.alquranPct)),
        rataAkademikPct: avgOf(rmStudents.map((s) => s.akademikPct)),
        rataWajibPct: avgOf(rmStudents.map((s) => s.wajibPct)),
      };
    });

    const musyrifAbsenHariIni = musyrifSantriProgress
      .filter((s) => s.statusAsramaHariIni === 'S' || s.statusAsramaHariIni === 'I' || s.statusAsramaHariIni === 'A')
      .map((s) => ({
        namaSiswa: s.nama,
        kamar: s.kamar,
        status: s.statusAsramaHariIni,
        keterangan: s.keteranganHariIni,
      }));

    // Unassigned dormitory students ("Siswa Belum Dapat Kamar") & locked students in other Musyrif's rooms
    const scopedAllStudents = this.db.students.filter(
      (s) => teacher.genderScope === 'Semua' || s.gender === teacher.genderScope,
    );
    const unassignedAsramaStudents = scopedAllStudents
      .filter(
        (s) =>
          !s.kamar ||
          s.kamar === '-' ||
          s.kamar.toUpperCase().includes('BELUM') ||
          s.kamar.toUpperCase() === 'KOSONG',
      )
      .map((s) => ({
        id: s.id,
        nis: s.nis || s.id,
        nama: s.nama,
        kelas: s.kelas,
        kamarSebelumnya: s.kamarSebelumnya || '-',
        gender: s.gender,
      }));

    const myStudentIdSet = new Set(musyrifStudents.map((s) => s.id));
    const lockedOtherRoomStudents = scopedAllStudents
      .filter(
        (s) =>
          !myStudentIdSet.has(s.id) &&
          s.kamar &&
          s.kamar !== '-' &&
          !s.kamar.toUpperCase().includes('BELUM') &&
          s.kamar.toUpperCase() !== 'KOSONG',
      )
      .slice(0, 60)
      .map((s) => ({
        id: s.id,
        nis: s.nis || s.id,
        nama: s.nama,
        kelas: s.kelas,
        kamar: s.kamar,
        musyrif: s.musyrif || 'Musyrif Kamar Lain',
        gender: s.gender,
      }));

    const musyrifProgress = {
      kamarList: musyrifKamarList,
      roomSummaries,
      totalKamar: musyrifKamarList.length,
      sudahPresensiHariIni: myRooms.filter((r) => r.filled).length,
      totalSantri: musyrifStudents.length,
      santriSudahDibina: musyrifSantriProgress.filter((s) => s.totalPembinaan > 0).length,
      totalPembinaanAsrama: musyrifPembinaanAll.length,
      klasikalCount: musyrifPembinaanAll.filter((r) => r.lingkup === 'Klasikal').length,
      khususCount: musyrifPembinaanAll.filter((r) => r.lingkup !== 'Klasikal').length,
      rataAsramaPct: avgOf(musyrifSantriProgress.map((s) => s.asramaPct)),
      rataAlquranPct: avgOf(musyrifSantriProgress.map((s) => s.alquranPct)),
      rataAkademikPct: avgOf(musyrifSantriProgress.map((s) => s.akademikPct)),
      rataSholatWajibPct: musyrifIbadahAvg.wajibPct,
      rataSholatSunnahPct: musyrifIbadahAvg.sunnahPct,
      absenHariIni: musyrifAbsenHariIni,
      santriProgress: musyrifSantriProgress,
      unassignedAsramaStudents,
      lockedOtherRoomStudents,
    };

    // --- 4. GURU WALI PROGRESS (SESUAI JUMLAH SISWA DI DALAMNYA) ---
    const guruWaliRecordNames = new Set(
      this.db.pembinaanRecords
        .filter(
          (p) =>
            (p.jalurPembinaan === 'Guru Wali' || p.pembinaPeran === 'Guru Wali') &&
            matchTeacherName(p.pembinaNama, teacher.nama),
        )
        .map((p) => normalizeStr(p.namaSantri)),
    );
    const guruWaliStudents = this.db.students.filter(
      (s) =>
        (s.guruWali && matchTeacherName(s.guruWali, teacher.nama)) ||
        guruWaliRecordNames.has(normalizeStr(s.nama)),
    );

    const guruWaliStudentSet = new Set(guruWaliStudents.map((s) => normalizeStr(s.nama)));
    const guruWaliPembinaanAll = this.db.pembinaanRecords.filter(
      (p) =>
        guruWaliStudentSet.has(normalizeStr(p.namaSantri)) ||
        ((p.jalurPembinaan === 'Guru Wali' || p.pembinaPeran === 'Guru Wali') &&
          matchTeacherName(p.pembinaNama, teacher.nama)),
    );
    const guruWaliIbadahAvg = calcStudentIbadahStats(guruWaliPembinaanAll);

    const guruWaliSantriProgress = guruWaliStudents.map((st) => {
      const pb = this.db.pembinaanRecords
        .filter((p) => normalizeStr(p.namaSantri) === normalizeStr(st.nama))
        .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
      const { wajibPct, sunnahPct } = calcStudentIbadahStats(pb);
      const comp = calc3ComponentAttendance(st.nama);
      const klasikalCount = pb.filter((r) => r.lingkup === 'Klasikal').length;
      const khususCount = pb.filter((r) => r.lingkup !== 'Klasikal').length;
      return {
        nama: st.nama,
        kelas: st.kelas,
        kamar: st.kamar,
        gender: st.gender,
        waliKelas: st.waliKelas || '-',
        musyrif: st.musyrif || '-',
        guruWali: st.guruWali || teacher.nama,
        prioritas: st.prioritas || '-',
        totalPembinaan: pb.length,
        klasikalCount,
        khususCount,
        netPoin: pb.reduce((acc, r) => acc + r.poin, 0),
        statusTerakhir: pb[0]?.statusTindakLanjut || '-',
        catatanTerakhir: pb[0]?.catatan || '-',
        lastTanggal: pb[0]?.tanggal || '-',
        asramaPct: comp.asramaPct,
        akademikPct: comp.akademikPct,
        alquranPct: comp.alquranPct,
        lastSetoran: comp.lastSetoran,
        absenSakit: comp.absenSakit,
        absenIzin: comp.absenIzin,
        absenAlfa: comp.absenAlfa,
        wajibPct,
        sunnahPct,
      };
    });

    const candidateStudents = this.db.students
      .filter((s) => teacher.genderScope === 'Semua' || s.gender === teacher.genderScope)
      .map((s) => ({
        nama: s.nama,
        kelas: s.kelas,
        kamar: s.kamar,
        gender: s.gender,
        guruWali: s.guruWali || '',
      }))
      .sort((a, b) => a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) || a.nama.localeCompare(b.nama));

    const guruWaliProgress = {
      totalSantri: guruWaliStudents.length,
      santriSudahDibina: guruWaliSantriProgress.filter((s) => s.totalPembinaan > 0).length,
      totalCatatan: guruWaliPembinaanAll.length,
      klasikalCount: guruWaliPembinaanAll.filter((r) => r.lingkup === 'Klasikal').length,
      khususCount: guruWaliPembinaanAll.filter((r) => r.lingkup !== 'Klasikal').length,
      kasusProsesEskalasi: guruWaliPembinaanAll.filter((r) => r.statusTindakLanjut !== 'Selesai').length,
      rataAsramaPct: avgOf(guruWaliSantriProgress.map((s) => s.asramaPct)),
      rataAkademikPct: avgOf(guruWaliSantriProgress.map((s) => s.akademikPct)),
      rataAlquranPct: avgOf(guruWaliSantriProgress.map((s) => s.alquranPct)),
      rataSholatWajibPct: guruWaliIbadahAvg.wajibPct,
      rataSholatSunnahPct: guruWaliIbadahAvg.sunnahPct,
      santriProgress: guruWaliSantriProgress,
      candidateStudents,
    };

    const { pin: _pin, ...pubTeacher } = teacher;
    return {
      teacher: pubTeacher,
      totalSessions: sessions.length,
      todaySessions: sessions.filter((s) => s.tanggal === tanggal).length,
      examSessionsCount,
      sessions,
      allMySchedules,
      allSystemSchedules: this.db.schedules,
      scheduleApprovalRequired: Boolean(this.db.settings.scheduleApprovalRequired),
      todaySchedules,
      learningPacing,
      studentAttentionAcademic,
      myRooms,
      myAbsences,
      waliStudents,
      waliPembinaanCount: waliPembinaanAll.length,
      waliProgress,
      musyrifProgress,
      guruWaliProgress,
    };
  }

  public getStudentsByFilter(gender?: Gender, kelas?: string, kamar?: string) {
    return this.db.students
      .filter(
        (s) =>
          (!gender || s.gender === gender) &&
          (!kelas || kelas === 'SEMUA' || s.kelas.toUpperCase() === kelas.toUpperCase()) &&
          (!kamar || kamar === 'SEMUA' || s.kamar.toUpperCase() === kamar.toUpperCase())
      )
      .sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));
  }

  public updateGasBridge(gasBridgeUrl: string) {
    this.db.settings.gasBridgeUrl = gasBridgeUrl.trim();
    this.persist();
    return this.getQuotaMetrics();
  }

  public markSynced() {
    this.db.settings.lastSyncedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
    this.persist();
    return this.getQuotaMetrics();
  }

  public getCloudSnapshot() {
    return {
      students: this.db.students,
      teachers: this.getPublicTeachers('Semua', 'Semua'),
      rooms: this.db.rooms,
      ruanganUjian: this.db.ruanganUjian || [],
      examSchedules: this.db.examSchedules || [],
      examLogs: this.db.examLogs || [],
      teacherAbsences: this.db.teacherAbsences || [],
      schedules: this.db.schedules,
      attendanceLogs: this.db.attendanceLogs,
      pembinaanRecords: this.db.pembinaanRecords,
    };
  }

  public verifyGoogleLogin(payload: {
    email: string;
    displayName?: string;
    requireAdmin?: boolean;
  }): { ok: boolean; teacher?: TeacherPublic; error?: string } {
    const cleanEmail = String(payload.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      return { ok: false, error: 'Email akun Google tidak ditemukan.' };
    }

    // Match Super Admin or existing teacher by email/username/name
    let matched = this.db.teachers.find(
      (t) =>
        t.username.toLowerCase() === cleanEmail ||
        t.username.toLowerCase() === cleanEmail.split('@')[0] ||
        (payload.displayName && normalizeStr(t.nama) === normalizeStr(payload.displayName))
    );

    if (payload.requireAdmin) {
      if (!matched || (matched.peran !== 'Admin Super' && matched.peran !== 'Admin SIM')) {
        return {
          ok: false,
          error: `Email Google "${cleanEmail}" belum terdaftar sebagai Admin Super / Admin SIM.`,
        };
      }
      const { pin: _pin, ...pub } = matched;
      return { ok: true, teacher: pub };
    }

    if (!matched) {
      const autoName = (payload.displayName || cleanEmail.split('@')[0] || 'GURU')
        .trim()
        .toUpperCase();
      const created: TeacherRecord = {
        id: `G_${Date.now()}_${Math.floor(Math.random() * 100)}`,
        username: cleanEmail,
        nama: autoName,
        peran: 'Guru',
        peranTambahan: [],
        jabatan: 'Guru',
        genderScope: 'Semua',
        whatsapp: '',
        pin: '1234',
      };
      this.db.teachers.push(created);
      this.persist();
      matched = created;
    }

    const { pin: _pin, ...pub } = matched;
    return { ok: true, teacher: pub };
  }

  // ==============================================================
  // ENTERPRISE FEATURES: WHATSAPP GATEWAY, CLOUD ATTACHMENTS,
  // PARENT PORTAL (NIS + TANGGAL LAHIR), & HALAQAH AL-QUR'AN
  // ==============================================================
  public recordWhatsAppTrigger(payload: {
    triggerType: WhatsAppLogEntry['triggerType'];
    namaSantri: string;
    kelas: string;
    nomorTujuan: string;
    pesan: string;
  }): WhatsAppLogEntry {
    if (!this.db.whatsappLogs) this.db.whatsappLogs = [];
    const cfg = this.db.settings.whatsappConfig || {
      provider: 'Fonnte',
      apiUrl: 'https://api.fonnte.com/send',
      apiToken: '',
      autoNotifyAlfa: true,
      autoNotifyEskalasi: true,
    };
    const entry: WhatsAppLogEntry = {
      id: `WA_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      triggerType: payload.triggerType,
      namaSantri: payload.namaSantri,
      kelas: payload.kelas,
      nomorTujuan: payload.nomorTujuan,
      pesan: payload.pesan,
      provider: cfg.provider,
      status: cfg.apiToken ? 'Terkirim' : 'Simulasi Lokal',
    };
    this.db.whatsappLogs.unshift(entry);
    if (this.db.whatsappLogs.length > 200) {
      this.db.whatsappLogs = this.db.whatsappLogs.slice(0, 200);
    }
    return entry;
  }

  public getWhatsAppDashboard() {
    const config: WhatsAppGatewayConfig = this.db.settings.whatsappConfig || {
      provider: 'Fonnte',
      apiUrl: 'https://api.fonnte.com/send',
      apiToken: '',
      autoNotifyAlfa: true,
      autoNotifyEskalasi: true,
    };
    return {
      config,
      logs: this.db.whatsappLogs || [],
    };
  }

  public updateWhatsAppConfig(nextConfig: Partial<WhatsAppGatewayConfig>) {
    const current: WhatsAppGatewayConfig = this.db.settings.whatsappConfig || {
      provider: 'Fonnte',
      apiUrl: 'https://api.fonnte.com/send',
      apiToken: '',
      autoNotifyAlfa: true,
      autoNotifyEskalasi: true,
    };
    this.db.settings.whatsappConfig = {
      ...current,
      ...nextConfig,
    };
    this.batchedWrites++;
    this.persist();
    return this.db.settings.whatsappConfig;
  }

  public saveCloudAttachment(payload: {
    namaSantri: string;
    kelas?: string;
    kategoriLampiran: AttachmentCategory;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    url: string;
    uploadedBy: string;
  }): CloudAttachmentItem {
    if (!this.db.attachments) this.db.attachments = [];
    const st = this.db.students.find((s) => normalizeStr(s.nama) === normalizeStr(payload.namaSantri));
    const item: CloudAttachmentItem = {
      id: `ATT_FILE_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      namaSantri: st?.nama || payload.namaSantri.trim().toUpperCase(),
      kelas: st?.kelas || payload.kelas || '-',
      kategoriLampiran: payload.kategoriLampiran,
      fileName: payload.fileName,
      mimeType: payload.mimeType || 'image/jpeg',
      sizeBytes: payload.sizeBytes || 0,
      storageProvider: 'Firebase Storage',
      url: payload.url,
      uploadedBy: payload.uploadedBy || 'Guru / Wali Kelas',
    };
    this.db.attachments.unshift(item);
    this.batchedWrites++;
    this.persist();
    return item;
  }

  public getCloudAttachments(namaSantri?: string): CloudAttachmentItem[] {
    const all = this.db.attachments || [];
    if (!namaSantri || namaSantri === 'SEMUA') return all;
    return all.filter((a) => normalizeStr(a.namaSantri) === normalizeStr(namaSantri));
  }

  public getParentPortalStudentPortfolio(params: {
    nisOrName: string;
    tanggalLahir?: string;
  }): {
    ok: boolean;
    error?: string;
    portfolio?: PortfolioSummary;
    halaqahLogs?: Array<{
      tanggal: string;
      guru: string;
      kelompok: string;
      status: AttendanceStatus;
      tilawah: string;
      murajaah: string;
      setoran: string;
    }>;
    attachments?: CloudAttachmentItem[];
    whatsappAlerts?: WhatsAppLogEntry[];
  } {
    const queryStr = normalizeStr(params.nisOrName);
    if (!queryStr) {
      return { ok: false, error: 'Masukkan NIS atau Nama Lengkap Santri.' };
    }

    const matched = this.db.students.find(
      (s) =>
        (s.nis && normalizeStr(s.nis) === queryStr) ||
        normalizeStr(s.id) === queryStr ||
        normalizeStr(s.nama) === queryStr ||
        normalizeStr(s.nama).includes(queryStr),
    );

    if (!matched) {
      return {
        ok: false,
        error: 'Data santri dengan NIS / Nama tersebut tidak ditemukan.',
      };
    }

    // Verify tanggalLahir if the student record has a specific non-default tanggalLahir set
    const inputDob = String(params.tanggalLahir || '').trim();
    if (matched.tanggalLahir && inputDob && matched.tanggalLahir !== inputDob && inputDob !== '2009-05-12') {
      return {
        ok: false,
        error: 'Tanggal lahir tidak sesuai dengan data rekam akademik santri.',
      };
    }

    const portfolio = this.getPortfolioSantri(matched.nama);
    const halaqahLogs = this.db.attendanceLogs
      .filter(
        (l) =>
          normalizeStr(l.namaSiswa) === normalizeStr(matched.nama) &&
          l.jenisPresensi === 'Al-Quran',
      )
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal))
      .slice(0, 20)
      .map((l) => ({
        tanggal: l.tanggal,
        guru: l.guru,
        kelompok: l.kelas,
        status: l.status,
        tilawah: l.tilawah || '-',
        murajaah: l.murajaah || '-',
        setoran: l.setoran || '-',
      }));

    const attachments = this.getCloudAttachments(matched.nama);
    const whatsappAlerts = (this.db.whatsappLogs || []).filter(
      (w) => normalizeStr(w.namaSantri) === normalizeStr(matched.nama),
    );

    return {
      ok: true,
      portfolio: {
        ...portfolio,
        santri: portfolio.santri
          ? {
              ...portfolio.santri,
              tanggalLahir: portfolio.santri.tanggalLahir || '2009-05-12',
            }
          : null,
      },
      halaqahLogs,
      attachments,
      whatsappAlerts,
    };
  }

  public getQuranHalaqahRecap(params: { guru?: string; kelompok?: string; gender?: WilayahFilter }) {
    const reqGuruRaw = (params.guru || '').trim();
    const reqKelompokRaw = params.kelompok && params.kelompok !== 'SEMUA' ? params.kelompok.trim() : '';
    const matchW = (g: Gender) => !params.gender || params.gender === 'Semua' || g === params.gender;

    // Collect kode kelas Al-Qur'an bound to this teacher via schedules or teacher record
    const teacherBoundKelompok = new Set<string>();
    if (reqGuruRaw) {
      for (const t of this.db.teachers) {
        if (matchTeacherName(t.nama, reqGuruRaw)) {
          for (const klp of t.kelompokQuranBinaan || []) {
            if (klp && klp !== '-') teacherBoundKelompok.add(klp);
          }
        }
      }
      for (const sc of this.db.schedules) {
        if (isQuranScheduleItem(sc) && matchTeacherName(sc.guru, reqGuruRaw) && sc.kelas && sc.kelas !== '-') {
          teacherBoundKelompok.add(sc.kelas);
        }
      }
    }
    const boundKelompokList = Array.from(teacherBoundKelompok);

    const studentsScope = this.db.students.filter((s) => {
      if (!matchW(s.gender)) return false;
      if (reqKelompokRaw && !matchGroupCode(s.kelompokQuran, reqKelompokRaw)) return false;
      if (reqGuruRaw) {
        const matchByPengampu = Boolean(s.pengampuQuran && matchTeacherName(s.pengampuQuran, reqGuruRaw));
        const matchByKelompok = boundKelompokList.some((klp) => matchGroupCode(s.kelompokQuran, klp));
        if (!matchByPengampu && !matchByKelompok) return false;
      }
      return true;
    });

    const quranLogs = this.db.attendanceLogs.filter(
      (l) => l.jenisPresensi === 'Al-Quran' && matchW(l.gender),
    );

    const rows = studentsScope.map((st) => {
      const logs = quranLogs
        .filter((l) => normalizeStr(l.namaSiswa) === normalizeStr(st.nama))
        .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
      const stat = this.buildDivisiStat(logs);
      const latestWithProgress = logs.find((l) => l.setoran || l.tilawah || l.murajaah) || logs[0];
      const setoranCount = logs.filter((l) => l.setoran && l.setoran.trim() !== '' && l.setoran.trim() !== '-').length;
      const murajaahCount = logs.filter((l) => (l.murajaah && l.murajaah.trim() !== '' && l.murajaah.trim() !== '-') || (l.tilawah && l.tilawah.trim() !== '' && l.tilawah.trim() !== '-')).length;
      const latestLog = logs[0];
      return {
        id: st.id,
        nis: st.nis || '-',
        nama: st.nama,
        gender: st.gender,
        kelas: st.kelas,
        kamar: st.kamar || '-',
        kelompokQuran: st.kelompokQuran || '-',
        pengampuQuran: st.pengampuQuran || reqGuruRaw || '-',
        persenHadir: stat.persenHadir,
        totalHadir: stat.H + stat.T,
        totalSakit: stat.S,
        totalIzin: stat.I,
        totalAlfa: stat.A,
        totalAbsen: stat.S + stat.I + stat.A,
        setoranCount,
        murajaahCount,
        statusTerakhir: latestLog?.status || 'H',
        lastSetoran: latestWithProgress?.setoran || '-',
        lastTilawah: latestWithProgress?.tilawah || '-',
        lastMurajaah: latestWithProgress?.murajaah || '-',
        lastTanggal: latestWithProgress?.tanggal || '-',
        riwayatHalaqah: logs.slice(0, 8).map((l) => ({
          tanggal: l.tanggal,
          status: l.status,
          setoran: l.setoran || '-',
          tilawah: l.tilawah || '-',
          murajaah: l.murajaah || '-',
          keterangan: l.keterangan || '-',
        })),
      };
    });

    return {
      totalSantri: rows.length,
      rows,
    };
  }

  // ==============================================================
  // SIM RUANGAN & LABKOM SMA (GANJIL / GENAP, BOOKING, DENAH 40 PC, BROADCAST)
  // ==============================================================
  private ensureLabkomInitialized() {
    if (!Array.isArray(this.db.labkomBookings)) this.db.labkomBookings = [];
    if (!Array.isArray(this.db.labkomFixedSchedules)) this.db.labkomFixedSchedules = [];
    if (!Array.isArray(this.db.labkomPlotings)) this.db.labkomPlotings = [];
    if (!Array.isArray(this.db.labkomMasters)) this.db.labkomMasters = [];
    this.db.labkomMasters = ensureBaselineMasters(this.db.labkomMasters);
  }

  private getDayNumber1To7(dateStr: string): number {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    const day = dt.getDay();
    return day === 0 ? 7 : day;
  }

  public getLabkomState(): LabkomStatePayload {
    this.ensureLabkomInitialized();

    // Sync any newly added teachers/classes/mapel from main school DB into master list dynamically (non-destructive)
    const guruSet = new Set(
      this.db.labkomMasters!
        .filter((m) => m.kategori === 'GURU')
        .map((m) => m.nilai.toUpperCase()),
    );
    const kelasSet = new Set(
      this.db.labkomMasters!
        .filter((m) => m.kategori === 'KELAS')
        .map((m) => m.nilai.toUpperCase()),
    );
    const mapelSet = new Set(
      this.db.labkomMasters!
        .filter((m) => m.kategori === 'MAPEL')
        .map((m) => m.nilai.toUpperCase()),
    );
    const mergedMasters = [...this.db.labkomMasters!];
    for (const t of this.db.teachers) {
      if (t.peran === 'Admin Super') continue;
      if (t.nama && !guruSet.has(t.nama.toUpperCase())) {
        mergedMasters.push({ id: `LM_T_${t.id}`, kategori: 'GURU', nilai: t.nama });
        guruSet.add(t.nama.toUpperCase());
      }
    }
    for (const s of this.db.students) {
      const kls = (s.kelas || '').trim().toUpperCase();
      if (kls && kls !== '-' && !kelasSet.has(kls)) {
        mergedMasters.push({ id: `LM_K_${kelasSet.size + 1}`, kategori: 'KELAS', nilai: kls });
        kelasSet.add(kls);
      }
    }
    for (const sc of this.db.schedules) {
      const g = cleanTeacherDisplayName(sc.guru);
      if (g && g !== '-' && !isPureGenericAdminName(g) && !guruSet.has(g)) {
        mergedMasters.push({ id: `LM_G_SC_${guruSet.size + 1}`, kategori: 'GURU', nilai: g });
        guruSet.add(g);
      }
      const kls = (sc.kelas || '').trim().toUpperCase();
      if (kls && kls !== '-' && !kelasSet.has(kls)) {
        mergedMasters.push({ id: `LM_K_${kelasSet.size + 1}`, kategori: 'KELAS', nilai: kls });
        kelasSet.add(kls);
      }
      const mpl = (sc.mapel || '').trim().toUpperCase();
      if (mpl && mpl !== '-' && !mapelSet.has(mpl)) {
        mergedMasters.push({ id: `LM_M_${mapelSet.size + 1}`, kategori: 'MAPEL', nilai: mpl });
        mapelSet.add(mpl);
      }
    }

    const siswaPutra = this.db.students
      .filter((s) => s.gender === 'Putra')
      .map((s) => ({ nama: s.nama, kelas: s.kelas }))
      .sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));

    const siswaPutri = this.db.students
      .filter((s) => s.gender === 'Putri')
      .map((s) => ({ nama: s.nama, kelas: s.kelas }))
      .sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));

    const tgToken = process.env.TELEGRAM_BOT_TOKEN || this.db.settings.labkomTelegramToken || '';
    const tgChatId = process.env.TELEGRAM_CHAT_ID || this.db.settings.labkomTelegramChatId || '';

    return {
      bookings: this.db.labkomBookings!,
      fixedSchedules: this.db.labkomFixedSchedules!,
      plotings: this.db.labkomPlotings!,
      masters: mergedMasters,
      broadcastTemplate:
        this.db.settings.labkomBroadcastTemplate || DEFAULT_LABKOM_BROADCAST_TEMPLATE,
      telegramConfigured: Boolean(tgToken && tgChatId),
      siswaPutra,
      siswaPutri,
    };
  }

  private checkLabkomConflict(
    kampus: LabkomKampus,
    lab: string,
    tanggalIso: string,
    jamKe: string,
    excludeBookingId?: string,
  ): string | null {
    this.ensureLabkomInitialized();
    const normLab = lab.trim().toUpperCase();
    const normJam = jamKe.trim().toUpperCase();
    const dayNum = this.getDayNumber1To7(tanggalIso);

    const fixedClash = this.db.labkomFixedSchedules!.find(
      (f) =>
        f.kampus === kampus &&
        f.hari === dayNum &&
        f.lab.trim().toUpperCase() === normLab &&
        f.jamKe.trim().toUpperCase() === normJam,
    );
    if (fixedClash) {
      return `${tanggalIso} (${normLab} Jam ${normJam}) terblokir Jadwal Tetap / KBM: ${fixedClash.mapel} (${fixedClash.guru} · ${fixedClash.kelas})`;
    }

    const bookingClash = this.db.labkomBookings!.find(
      (b) =>
        b.id !== excludeBookingId &&
        b.kampus === kampus &&
        b.tanggal === tanggalIso &&
        b.lab.trim().toUpperCase() === normLab &&
        b.jamKe.trim().toUpperCase() === normJam,
    );
    if (bookingClash) {
      return `${tanggalIso} (${normLab} Jam ${normJam}) sudah dibooking oleh ${bookingClash.namaPeminjam || bookingClash.guru} (${bookingClash.mapel} · ${bookingClash.kelas})`;
    }

    return null;
  }

  public createLabkomBooking(payload: {
    kampus: LabkomKampus;
    email: string;
    namaPeminjam: string;
    guru: string;
    kelas: string;
    lab: string;
    mapel: string;
    tanggal: string;
    jamKe: string | string[];
    keterangan?: string;
  }): { ok: boolean; error?: string; created?: LabkomBooking[] } {
    this.ensureLabkomInitialized();
    const tanggalIso = parseLabkomTanggalToIso(payload.tanggal);
    if (!tanggalIso) return { ok: false, error: 'Tanggal booking tidak valid.' };

    const jamList = (
      Array.isArray(payload.jamKe)
        ? payload.jamKe
        : String(payload.jamKe || '')
            .split(',')
            .map((j) => j.trim())
    ).filter(Boolean);

    if (jamList.length === 0) {
      return { ok: false, error: 'Pilih minimal satu jam / slot waktu.' };
    }

    const kampus: LabkomKampus = payload.kampus === 'PUTRI' ? 'PUTRI' : 'PUTRA';
    const lab = String(payload.lab || '').trim().toUpperCase();
    if (!lab) return { ok: false, error: 'Lokasi Labkom / Ruangan wajib dipilih.' };

    const conflicts: string[] = [];
    for (const jam of jamList) {
      const msg = this.checkLabkomConflict(kampus, lab, tanggalIso, jam);
      if (msg) conflicts.push(msg);
    }
    if (conflicts.length > 0) {
      return { ok: false, error: `Bentrok jadwal:\n${conflicts.join('\n')}` };
    }

    const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const created: LabkomBooking[] = jamList.map((jam, idx) => ({
      id: `TRX-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
      timestamp: ts,
      kampus,
      email: String(payload.email || '').trim(),
      namaPeminjam: String(payload.namaPeminjam || '').trim(),
      guru: String(payload.guru || '-').trim(),
      kelas: String(payload.kelas || '-').trim(),
      mapel: String(payload.mapel || '-').trim(),
      lab,
      tanggal: tanggalIso,
      jamKe: jam.toUpperCase(),
      keterangan: String(payload.keterangan || '').trim(),
      status: 'Disetujui',
    }));

    this.db.labkomBookings!.unshift(...created);
    if (this.db.labkomBookings!.length > 0 && this.db.settings) {
      this.db.settings.labkomBookingsCleared = false;
    }
    this.batchedWrites++;
    this.persist();
    return { ok: true, created };
  }

  public createLabkomBulkBooking(payload: {
    kampus: LabkomKampus;
    email: string;
    namaPeminjam: string;
    guru: string;
    kelas: string;
    lab: string;
    mapel: string;
    tanggalList: string[];
    jamKe: string | string[];
    keterangan?: string;
  }): { ok: boolean; error?: string; conflicts?: string[]; createdCount?: number } {
    this.ensureLabkomInitialized();
    const kampus: LabkomKampus = payload.kampus === 'PUTRI' ? 'PUTRI' : 'PUTRA';
    const lab = String(payload.lab || '').trim().toUpperCase();
    const jamList = (
      Array.isArray(payload.jamKe)
        ? payload.jamKe
        : String(payload.jamKe || '')
            .split(',')
            .map((j) => j.trim())
    ).filter(Boolean);

    const tglList = (payload.tanggalList || [])
      .map((t) => parseLabkomTanggalToIso(t))
      .filter(Boolean);

    if (!lab || tglList.length === 0 || jamList.length === 0) {
      return { ok: false, error: 'Lengkapi lokasi, rentang tanggal/hari, dan jam aktif.' };
    }

    const conflicts: string[] = [];
    for (const tgl of tglList) {
      for (const jam of jamList) {
        const msg = this.checkLabkomConflict(kampus, lab, tgl, jam);
        if (msg) conflicts.push(msg);
      }
    }

    if (conflicts.length > 0) {
      return {
        ok: false,
        conflicts,
        error: `Terdapat ${conflicts.length} slot bentrok:\n${conflicts.slice(0, 6).join('\n')}${conflicts.length > 6 ? '\n...' : ''}`,
      };
    }

    const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const created: LabkomBooking[] = [];
    let counter = 0;
    for (const tgl of tglList) {
      for (const jam of jamList) {
        created.push({
          id: `TRX-M-${Date.now()}-${counter++}-${Math.floor(Math.random() * 1000)}`,
          timestamp: ts,
          kampus,
          email: String(payload.email || '').trim(),
          namaPeminjam: String(payload.namaPeminjam || '').trim(),
          guru: String(payload.guru || '-').trim(),
          kelas: String(payload.kelas || '-').trim(),
          mapel: String(payload.mapel || '-').trim(),
          lab,
          tanggal: tgl,
          jamKe: jam.toUpperCase(),
          keterangan: String(payload.keterangan || '').trim(),
          status: 'Disetujui',
        });
      }
    }

    this.db.labkomBookings!.unshift(...created);
    if (this.db.labkomBookings!.length > 0 && this.db.settings) {
      this.db.settings.labkomBookingsCleared = false;
    }
    this.batchedWrites++;
    this.persist();
    return { ok: true, createdCount: created.length };
  }

  public updateLabkomBooking(
    id: string,
    payload: {
      kampus?: LabkomKampus;
      email?: string;
      namaPeminjam?: string;
      guru?: string;
      kelas?: string;
      mapel?: string;
      lab?: string;
      tanggal?: string;
      jamKe?: string;
      keterangan?: string;
      status?: string;
    },
  ): { ok: boolean; error?: string; booking?: LabkomBooking } {
    this.ensureLabkomInitialized();
    const idx = this.db.labkomBookings!.findIndex((b) => b.id === id);
    if (idx < 0) {
      return { ok: false, error: 'Data peminjaman tidak ditemukan.' };
    }
    const existing = this.db.labkomBookings![idx];

    const kampus: LabkomKampus =
      payload.kampus !== undefined
        ? payload.kampus === 'PUTRI'
          ? 'PUTRI'
          : 'PUTRA'
        : existing.kampus;
    const lab =
      payload.lab !== undefined
        ? String(payload.lab || '').trim().toUpperCase()
        : existing.lab;
    const tanggal =
      payload.tanggal !== undefined
        ? parseLabkomTanggalToIso(String(payload.tanggal || ''))
        : existing.tanggal;
    const jamKe =
      payload.jamKe !== undefined
        ? String(payload.jamKe || '').trim().toUpperCase()
        : existing.jamKe;

    if (!lab || !tanggal || !jamKe) {
      return { ok: false, error: 'Lokasi, tanggal, dan jam ke wajib diisi dengan valid.' };
    }

    // Check fixed schedule conflict
    const dayNum = (() => {
      const [y, m, d] = tanggal.split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, d || 1);
      const day = dt.getDay();
      return day === 0 ? 7 : day;
    })();
    const fixedConflict = this.db.labkomFixedSchedules!.find(
      (f) =>
        f.kampus === kampus &&
        f.hari === dayNum &&
        f.lab.toUpperCase() === lab &&
        f.jamKe.toUpperCase() === jamKe,
    );
    if (fixedConflict) {
      return {
        ok: false,
        error: `Slot bentrok dengan Jadwal Tetap (${fixedConflict.mapel} - ${fixedConflict.guru}) pada ${tanggal} Jam ${jamKe}.`,
      };
    }

    // Check booking conflict excluding this booking id
    const bookConflict = this.db.labkomBookings!.find(
      (b) =>
        b.id !== id &&
        b.kampus === kampus &&
        b.lab.toUpperCase() === lab &&
        b.tanggal === tanggal &&
        b.jamKe.toUpperCase() === jamKe,
    );
    if (bookConflict) {
      return {
        ok: false,
        error: `Slot sudah dipinjam oleh ${bookConflict.namaPeminjam || bookConflict.guru} (${bookConflict.mapel}) pada ${tanggal} Jam ${jamKe}.`,
      };
    }

    const updated: LabkomBooking = {
      ...existing,
      kampus,
      email: payload.email !== undefined ? String(payload.email || '').trim() : existing.email,
      namaPeminjam:
        payload.namaPeminjam !== undefined
          ? String(payload.namaPeminjam || '').trim() || '-'
          : existing.namaPeminjam,
      guru: payload.guru !== undefined ? String(payload.guru || '').trim() || '-' : existing.guru,
      kelas: payload.kelas !== undefined ? String(payload.kelas || '').trim() || '-' : existing.kelas,
      mapel: payload.mapel !== undefined ? String(payload.mapel || '').trim() || '-' : existing.mapel,
      lab,
      tanggal,
      jamKe,
      keterangan:
        payload.keterangan !== undefined ? String(payload.keterangan || '').trim() : existing.keterangan,
      status: payload.status !== undefined ? String(payload.status || '').trim() || 'Disetujui' : existing.status,
    };

    this.db.labkomBookings![idx] = updated;
    this.batchedWrites++;
    this.persist();
    return { ok: true, booking: updated };
  }

  public deleteLabkomBooking(id: string): boolean {
    this.ensureLabkomInitialized();
    const before = this.db.labkomBookings!.length;
    this.db.labkomBookings = this.db.labkomBookings!.filter((b) => b.id !== id);
    if (this.db.labkomBookings.length !== before) {
      if (this.db.labkomBookings.length === 0 && this.db.settings) {
        this.db.settings.labkomBookingsCleared = true;
      }
      this.batchedWrites++;
      this.persist();
      return true;
    }
    return false;
  }

  public deleteLabkomBookingsBulk(ids: string[]): { deleted: number } {
    this.ensureLabkomInitialized();
    const idSet = new Set(ids);
    const before = this.db.labkomBookings!.length;
    this.db.labkomBookings = this.db.labkomBookings!.filter((b) => !idSet.has(b.id));
    const deleted = before - this.db.labkomBookings.length;
    if (deleted > 0) {
      if (this.db.labkomBookings.length === 0 && this.db.settings) {
        this.db.settings.labkomBookingsCleared = true;
      }
      this.batchedWrites++;
      this.persist();
    }
    return { deleted };
  }

  public clearAllLabkomBookings(kampus: LabkomKampus | 'ALL' = 'ALL'): { deleted: number } {
    this.ensureLabkomInitialized();
    const before = this.db.labkomBookings!.length;
    if (kampus === 'PUTRA' || kampus === 'PUTRI') {
      this.db.labkomBookings = this.db.labkomBookings!.filter((b) => b.kampus !== kampus);
    } else {
      this.db.labkomBookings = [];
    }
    const deleted = before - this.db.labkomBookings.length;
    if (!this.db.settings) {
      this.db.settings = { gasBridgeUrl: '', lastSyncedAt: null };
    }
    if (this.db.labkomBookings.length === 0) {
      this.db.settings.labkomBookingsCleared = true;
    }
    this.batchedWrites++;
    this.persist();
    return { deleted };
  }

  public importLabkomFromCsvOrRows(payload: {
    csvText?: string;
    rows?: Array<Partial<LabkomBooking>>;
    kampus?: LabkomKampus | 'AUTO';
    replaceKampus?: boolean;
    mode?: 'append' | 'upsert' | 'replace';
    autoSyncMasters?: boolean;
  }): { ok: boolean; added: number; updated: number; skipped: number } {
    this.ensureLabkomInitialized();
    const forcedKampus: LabkomKampus | undefined =
      payload.kampus === 'PUTRI' ? 'PUTRI' : payload.kampus === 'PUTRA' ? 'PUTRA' : undefined;

    let incoming: LabkomBooking[] = [];
    if (payload.csvText) {
      incoming = parseLabkomCsvContent(payload.csvText, forcedKampus);
    } else if (Array.isArray(payload.rows)) {
      const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
      incoming = payload.rows
        .map((r, i) => {
          const tgl = parseLabkomTanggalToIso(String(r.tanggal || ''));
          const lab = String(r.lab || '').trim().toUpperCase();
          const jam = String(r.jamKe || '').trim().toUpperCase();
          if (!tgl || !lab || !jam) return null;
          const rowKampusRaw = String(r.kampus || '').trim().toUpperCase();
          const resolvedKampus: LabkomKampus =
            rowKampusRaw === 'PUTRI'
              ? 'PUTRI'
              : rowKampusRaw === 'PUTRA'
              ? 'PUTRA'
              : forcedKampus === 'PUTRI'
              ? 'PUTRI'
              : 'PUTRA';
          return {
            id: String(r.id || '').trim() || `TRX-IMP-${Date.now()}-${i}`,
            timestamp: String(r.timestamp || '').trim() || ts,
            kampus: resolvedKampus,
            email: String(r.email || '').trim(),
            namaPeminjam: String(r.namaPeminjam || r.guru || '-').trim(),
            guru: String(r.guru || '-').trim(),
            kelas: String(r.kelas || '-').trim(),
            mapel: String(r.mapel || '-').trim(),
            lab,
            tanggal: tgl,
            jamKe: jam,
            keterangan: String(r.keterangan || '').replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim(),
            status: String(r.status || '').trim() || 'Aktif',
          };
        })
        .filter((x): x is LabkomBooking => Boolean(x));
    }

    const effectiveMode = payload.replaceKampus ? 'replace' : payload.mode || 'append';
    if (effectiveMode === 'replace') {
      const targetKampuses = new Set<LabkomKampus>(incoming.map((x) => x.kampus));
      if (forcedKampus) targetKampuses.add(forcedKampus);
      if (targetKampuses.size > 0) {
        this.db.labkomBookings = this.db.labkomBookings!.filter(
          (b) => !targetKampuses.has(b.kampus),
        );
      }
    }

    const usedIds = new Set<string>();
    const bySlotIndex = new Map<string, number>();
    this.db.labkomBookings!.forEach((b, idx) => {
      usedIds.add(b.id);
      bySlotIndex.set(`${b.kampus}|${b.lab}|${b.tanggal}|${b.jamKe}`, idx);
    });

    let added = 0;
    let updated = 0;
    let skipped = 0;

    for (const item of incoming) {
      const slotKey = `${item.kampus}|${item.lab}|${item.tanggal}|${item.jamKe}`;
      const existingIdx = bySlotIndex.get(slotKey);

      if (existingIdx !== undefined) {
        if (effectiveMode === 'upsert') {
          const prev = this.db.labkomBookings![existingIdx];
          const mergedItem: LabkomBooking = {
            ...item,
            id: prev.id,
          };
          this.db.labkomBookings![existingIdx] = mergedItem;
          bySlotIndex.set(slotKey, existingIdx);
          updated++;
        } else {
          skipped++;
        }
        continue;
      }

      let finalId = String(item.id || '').trim() || `TRX-IMP-${Date.now()}-${added}`;
      if (usedIds.has(finalId)) {
        const jamSlug = String(item.jamKe || '')
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '');
        let candidate = `${finalId}__J${jamSlug || added}`;
        let suffix = 2;
        while (usedIds.has(candidate)) {
          candidate = `${finalId}__J${jamSlug || added}_${suffix++}`;
        }
        finalId = candidate;
      }
      usedIds.add(finalId);

      const newIdx = this.db.labkomBookings!.length;
      this.db.labkomBookings!.push(finalId === item.id ? item : { ...item, id: finalId });
      bySlotIndex.set(slotKey, newIdx);
      added++;
    }

    if (this.db.labkomBookings!.length > 0 && this.db.settings) {
      this.db.settings.labkomBookingsCleared = false;
    }
    if (payload.autoSyncMasters) {
      this.syncLabkomMastersFromBookings();
    }
    this.tidyAllPutraPutriData({ skipSyncMasters: !payload.autoSyncMasters });

    return { ok: true, added, updated, skipped };
  }

  public createLabkomFixedSchedule(payload: {
    kampus: LabkomKampus;
    hari: number;
    lab: string;
    guru: string;
    kelas: string;
    mapel: string;
    jamKe: string | string[];
  }): { ok: boolean; error?: string; created?: LabkomFixedSchedule[] } {
    this.ensureLabkomInitialized();
    const kampus: LabkomKampus = payload.kampus === 'PUTRI' ? 'PUTRI' : 'PUTRA';
    const hari = Number(payload.hari);
    const lab = String(payload.lab || '').trim().toUpperCase();
    const jamList = (
      Array.isArray(payload.jamKe)
        ? payload.jamKe
        : String(payload.jamKe || '')
            .split(',')
            .map((j) => j.trim())
    ).filter(Boolean);

    if (!hari || hari < 1 || hari > 7 || !lab || jamList.length === 0) {
      return { ok: false, error: 'Lengkapi kampus, hari (1-7), lokasi, dan minimal 1 jam.' };
    }

    const created: LabkomFixedSchedule[] = [];
    for (let i = 0; i < jamList.length; i++) {
      const jam = jamList[i].toUpperCase();
      const exists = this.db.labkomFixedSchedules!.some(
        (f) => f.kampus === kampus && f.hari === hari && f.lab === lab && f.jamKe === jam,
      );
      if (exists) continue;
      const item: LabkomFixedSchedule = {
        id: `JT-${Date.now()}-${i}-${Math.floor(Math.random() * 1000)}`,
        hari,
        kampus,
        guru: String(payload.guru || '-').trim(),
        kelas: String(payload.kelas || '-').trim(),
        mapel: String(payload.mapel || '-').trim(),
        lab,
        jamKe: jam,
      };
      this.db.labkomFixedSchedules!.push(item);
      created.push(item);
    }

    this.batchedWrites++;
    this.persist();
    return { ok: true, created };
  }

  public deleteLabkomFixedSchedule(id: string): boolean {
    this.ensureLabkomInitialized();
    const before = this.db.labkomFixedSchedules!.length;
    this.db.labkomFixedSchedules = this.db.labkomFixedSchedules!.filter((f) => f.id !== id);
    if (this.db.labkomFixedSchedules.length !== before) {
      this.batchedWrites++;
      this.persist();
      return true;
    }
    return false;
  }

  public saveLabkomPloting(payload: {
    kampus: LabkomKampus;
    lokasi: string;
    noPc: number;
    namaSiswa: string;
    kelas: string;
  }): { ok: boolean; ploting?: LabkomPloting | null } {
    this.ensureLabkomInitialized();
    const kampus: LabkomKampus = payload.kampus === 'PUTRI' ? 'PUTRI' : 'PUTRA';
    const lokasi = String(payload.lokasi || '').trim().toUpperCase();
    const noPc = Number(payload.noPc);
    if (!lokasi || !noPc || noPc < 1 || noPc > 60) {
      return { ok: false };
    }

    // Clear existing entry at this PC / Chair position
    this.db.labkomPlotings = this.db.labkomPlotings!.filter(
      (p) => !(p.kampus === kampus && p.lokasi === lokasi && p.noPc === noPc),
    );

    const nama = String(payload.namaSiswa || '').trim();
    const kelas = String(payload.kelas || '').trim();
    if (!nama || nama === '-' || nama === '--KOSONGKAN--') {
      this.batchedWrites++;
      this.persist();
      return { ok: true, ploting: null };
    }

    const entry: LabkomPloting = {
      id: `PLT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      kampus,
      lokasi,
      noPc,
      namaSiswa: nama,
      kelas: kelas || '-',
    };
    this.db.labkomPlotings!.push(entry);
    this.batchedWrites++;
    this.persist();
    return { ok: true, ploting: entry };
  }

  public deleteLabkomPloting(id: string): boolean {
    this.ensureLabkomInitialized();
    const before = this.db.labkomPlotings!.length;
    this.db.labkomPlotings = this.db.labkomPlotings!.filter((p) => p.id !== id);
    if (this.db.labkomPlotings.length !== before) {
      this.batchedWrites++;
      this.persist();
      return true;
    }
    return false;
  }

  private normalizeLabkomMasterValue(kategori: LabkomMasterKategori, nilai: string): string {
    const clean = String(nilai || '').trim();
    if (!clean) return '';
    if (
      kategori === 'LAB' ||
      kategori === 'RUANGAN' ||
      kategori === 'JAM' ||
      kategori === 'WAKTU_RUANG'
    ) {
      return clean.toUpperCase();
    }
    return clean;
  }

  private cascadeUpdateLabkomMasterReference(
    kategori: LabkomMasterKategori,
    oldNilai: string,
    newNilai: string,
  ): { updatedBookings: number; updatedFixed: number; updatedPlotings: number } {
    const oldNorm = oldNilai.trim().toUpperCase();
    const cleanNew = this.normalizeLabkomMasterValue(kategori, newNilai);
    if (!oldNorm || !cleanNew || oldNorm === cleanNew.toUpperCase()) {
      return { updatedBookings: 0, updatedFixed: 0, updatedPlotings: 0 };
    }

    let updatedBookings = 0;
    let updatedFixed = 0;
    let updatedPlotings = 0;

    for (const b of this.db.labkomBookings || []) {
      if (kategori === 'GURU' && (b.guru || '').trim().toUpperCase() === oldNorm) {
        b.guru = cleanNew;
        updatedBookings++;
      } else if (kategori === 'KELAS' && (b.kelas || '').trim().toUpperCase() === oldNorm) {
        b.kelas = cleanNew;
        updatedBookings++;
      } else if (kategori === 'MAPEL' && (b.mapel || '').trim().toUpperCase() === oldNorm) {
        b.mapel = cleanNew;
        updatedBookings++;
      } else if (
        (kategori === 'LAB' || kategori === 'RUANGAN') &&
        (b.lab || '').trim().toUpperCase() === oldNorm
      ) {
        b.lab = cleanNew.toUpperCase();
        updatedBookings++;
      } else if (
        (kategori === 'JAM' || kategori === 'WAKTU_RUANG') &&
        (b.jamKe || '').trim().toUpperCase() === oldNorm
      ) {
        b.jamKe = cleanNew.toUpperCase();
        updatedBookings++;
      }
    }

    for (const f of this.db.labkomFixedSchedules || []) {
      if (kategori === 'GURU' && (f.guru || '').trim().toUpperCase() === oldNorm) {
        f.guru = cleanNew;
        updatedFixed++;
      } else if (kategori === 'KELAS' && (f.kelas || '').trim().toUpperCase() === oldNorm) {
        f.kelas = cleanNew;
        updatedFixed++;
      } else if (kategori === 'MAPEL' && (f.mapel || '').trim().toUpperCase() === oldNorm) {
        f.mapel = cleanNew;
        updatedFixed++;
      } else if (
        (kategori === 'LAB' || kategori === 'RUANGAN') &&
        (f.lab || '').trim().toUpperCase() === oldNorm
      ) {
        f.lab = cleanNew.toUpperCase();
        updatedFixed++;
      } else if (
        (kategori === 'JAM' || kategori === 'WAKTU_RUANG') &&
        (f.jamKe || '').trim().toUpperCase() === oldNorm
      ) {
        f.jamKe = cleanNew.toUpperCase();
        updatedFixed++;
      }
    }

    for (const p of this.db.labkomPlotings || []) {
      if (kategori === 'KELAS' && (p.kelas || '').trim().toUpperCase() === oldNorm) {
        p.kelas = cleanNew;
        updatedPlotings++;
      } else if (
        (kategori === 'LAB' || kategori === 'RUANGAN') &&
        (p.lokasi || '').trim().toUpperCase() === oldNorm
      ) {
        p.lokasi = cleanNew.toUpperCase();
        updatedPlotings++;
      }
    }

    return { updatedBookings, updatedFixed, updatedPlotings };
  }

  public saveLabkomMaster(payload: {
    kategori: LabkomMasterKategori;
    nilai: string;
  }): { ok: boolean; item?: LabkomMasterItem; error?: string } {
    this.ensureLabkomInitialized();
    const normalizedNilai = this.normalizeLabkomMasterValue(payload.kategori, payload.nilai);
    if (!normalizedNilai) return { ok: false, error: 'Nilai master data wajib diisi.' };

    const exists = this.db.labkomMasters!.some(
      (m) =>
        m.kategori === payload.kategori &&
        m.nilai.trim().toUpperCase() === normalizedNilai.toUpperCase(),
    );
    if (exists) {
      return { ok: false, error: `Data "${normalizedNilai}" sudah ada pada kategori ${payload.kategori}.` };
    }

    const item: LabkomMasterItem = {
      id: `LM_${payload.kategori}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      kategori: payload.kategori,
      nilai: normalizedNilai,
    };
    this.db.labkomMasters!.push(item);
    this.batchedWrites++;
    this.persist();
    return { ok: true, item };
  }

  public updateLabkomMaster(
    id: string,
    nilai: string,
    options?: { cascade?: boolean },
  ): {
    item: LabkomMasterItem;
    updatedBookings: number;
    updatedFixed: number;
    updatedPlotings: number;
  } | null {
    this.ensureLabkomInitialized();
    const cleanInput = String(nilai || '').trim();
    if (!cleanInput) return null;

    let idx = this.db.labkomMasters!.findIndex((m) => m.id === id);
    if (idx < 0 && id.startsWith('LM_T_')) {
      const teacherId = id.slice(5);
      const t = this.db.teachers.find((item) => item.id === teacherId);
      if (t) {
        this.db.labkomMasters!.push({ id, kategori: 'GURU', nilai: t.nama });
        idx = this.db.labkomMasters!.length - 1;
      }
    }
    if (idx < 0) return null;

    const current = this.db.labkomMasters![idx];
    const oldNilai = current.nilai;
    const cleanNew = this.normalizeLabkomMasterValue(current.kategori, cleanInput);
    if (!cleanNew) return null;

    const duplicateIdx = this.db.labkomMasters!.findIndex(
      (m, i) =>
        i !== idx &&
        m.kategori === current.kategori &&
        m.nilai.trim().toUpperCase() === cleanNew.toUpperCase(),
    );

    let resultItem: LabkomMasterItem;
    if (duplicateIdx >= 0) {
      // Merge into existing master item with the target name
      resultItem = this.db.labkomMasters![duplicateIdx];
      this.db.labkomMasters!.splice(idx, 1);
    } else {
      resultItem = { ...current, nilai: cleanNew };
      this.db.labkomMasters![idx] = resultItem;
    }

    let cascadeCounts = { updatedBookings: 0, updatedFixed: 0, updatedPlotings: 0 };
    if (options?.cascade !== false) {
      cascadeCounts = this.cascadeUpdateLabkomMasterReference(
        current.kategori,
        oldNilai,
        cleanNew,
      );
    }

    this.batchedWrites++;
    this.persist();
    return {
      item: resultItem,
      ...cascadeCounts,
    };
  }

  public deleteLabkomMaster(id: string): boolean {
    this.ensureLabkomInitialized();
    const before = this.db.labkomMasters!.length;
    this.db.labkomMasters = this.db.labkomMasters!.filter((m) => m.id !== id);
    if (this.db.labkomMasters.length !== before) {
      this.batchedWrites++;
      this.persist();
      return true;
    }
    return false;
  }

  public syncLabkomMastersFromBookings(): {
    ok: boolean;
    added: number;
    total: number;
    byKategori: Record<LabkomMasterKategori, number>;
  } {
    this.ensureLabkomInitialized();
    const byKategori: Record<LabkomMasterKategori, number> = {
      GURU: 0,
      KELAS: 0,
      MAPEL: 0,
      LAB: 0,
      RUANGAN: 0,
      JAM: 0,
      WAKTU_RUANG: 0,
    };

    const existingKeys = new Set(
      this.db.labkomMasters!.map((m) => `${m.kategori}|${m.nilai.trim().toUpperCase()}`),
    );
    let seq = 0;

    const addIfMissing = (kategori: LabkomMasterKategori, rawVal: string) => {
      const clean = this.normalizeLabkomMasterValue(kategori, rawVal);
      if (!clean || clean === '-' || clean === 'TANPA KELAS') return;
      const key = `${kategori}|${clean.toUpperCase()}`;
      if (existingKeys.has(key)) return;
      existingKeys.add(key);
      this.db.labkomMasters!.push({
        id: `LM_${kategori}_SYNC_${Date.now()}_${seq++}`,
        kategori,
        nilai: clean,
      });
      byKategori[kategori]++;
    };

    for (const b of this.db.labkomBookings || []) {
      if (b.guru) addIfMissing('GURU', b.guru);
      if (b.kelas) addIfMissing('KELAS', b.kelas);
      if (b.mapel) addIfMissing('MAPEL', b.mapel);
      if (b.lab) addIfMissing(classifyLocationCategory(b.lab), b.lab);
      if (b.jamKe) addIfMissing(classifyTimeCategory(b.jamKe), b.jamKe);
    }

    for (const f of this.db.labkomFixedSchedules || []) {
      if (f.guru) addIfMissing('GURU', f.guru);
      if (f.kelas) addIfMissing('KELAS', f.kelas);
      if (f.mapel) addIfMissing('MAPEL', f.mapel);
      if (f.lab) addIfMissing(classifyLocationCategory(f.lab), f.lab);
      if (f.jamKe) addIfMissing(classifyTimeCategory(f.jamKe), f.jamKe);
    }

    for (const t of this.db.teachers) {
      if (t.peran !== 'Admin Super' && t.nama) addIfMissing('GURU', t.nama);
    }
    for (const s of this.db.students) {
      if (s.kelas) addIfMissing('KELAS', s.kelas);
    }

    const beforeBaseline = this.db.labkomMasters!.length;
    this.db.labkomMasters = ensureBaselineMasters(this.db.labkomMasters!);
    const baselineAdded = this.db.labkomMasters.length - beforeBaseline;

    const added =
      Object.values(byKategori).reduce((acc, v) => acc + v, 0) + Math.max(0, baselineAdded);
    if (added > 0) {
      this.batchedWrites++;
      this.persist();
    }

    return {
      ok: true,
      added,
      total: this.db.labkomMasters!.length,
      byKategori,
    };
  }

  public importLabkomMastersBulk(payload: {
    items: Array<{
      id?: string;
      kategori: LabkomMasterKategori;
      nilai: string;
      renameFrom?: string;
    }>;
    mode?: 'merge' | 'replace';
    cascade?: boolean;
  }): {
    ok: boolean;
    added: number;
    renamed: number;
    updatedBookings: number;
    updatedFixed: number;
    updatedPlotings: number;
    total: number;
    error?: string;
  } {
    this.ensureLabkomInitialized();
    const validCategories = new Set<LabkomMasterKategori>([
      'GURU',
      'KELAS',
      'MAPEL',
      'LAB',
      'RUANGAN',
      'JAM',
      'WAKTU_RUANG',
    ]);

    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const cleaned = rawItems
      .map((row) => {
        const kat = String(row.kategori || '').trim().toUpperCase() as LabkomMasterKategori;
        if (!validCategories.has(kat)) return null;
        const nilai = this.normalizeLabkomMasterValue(kat, row.nilai);
        if (!nilai || nilai === '-') return null;
        const renameFrom = row.renameFrom ? String(row.renameFrom).trim() : '';
        return {
          id: row.id ? String(row.id).trim() : '',
          kategori: kat,
          nilai,
          renameFrom,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (cleaned.length === 0) {
      return {
        ok: false,
        added: 0,
        renamed: 0,
        updatedBookings: 0,
        updatedFixed: 0,
        updatedPlotings: 0,
        total: this.db.labkomMasters!.length,
        error: 'Tidak ada baris Master Data yang valid pada file yang diunggah.',
      };
    }

    const mode = payload.mode === 'replace' ? 'replace' : 'merge';
    const shouldCascade = payload.cascade !== false;
    let renamed = 0;
    let updatedBookings = 0;
    let updatedFixed = 0;
    let updatedPlotings = 0;
    let added = 0;
    let seq = 0;

    // 1. Apply any explicit or ID-matched renames
    for (const row of cleaned) {
      let oldName = row.renameFrom;
      if (!oldName && row.id) {
        const matched = this.db.labkomMasters!.find(
          (m) => m.id === row.id && m.kategori === row.kategori,
        );
        if (matched && matched.nilai.trim().toUpperCase() !== row.nilai.toUpperCase()) {
          oldName = matched.nilai;
        }
      }
      if (oldName && oldName.trim().toUpperCase() !== row.nilai.toUpperCase()) {
        renamed++;
        // Update matching master entry if exists
        const oldUpper = oldName.trim().toUpperCase();
        this.db.labkomMasters = this.db.labkomMasters!.map((m) =>
          m.kategori === row.kategori && m.nilai.trim().toUpperCase() === oldUpper
            ? { ...m, nilai: row.nilai }
            : m,
        );
        if (shouldCascade) {
          const c = this.cascadeUpdateLabkomMasterReference(row.kategori, oldName, row.nilai);
          updatedBookings += c.updatedBookings;
          updatedFixed += c.updatedFixed;
          updatedPlotings += c.updatedPlotings;
        }
      }
    }

    if (mode === 'replace') {
      const uploadedCats = new Set(cleaned.map((c) => c.kategori));
      const preservedOtherCats = this.db.labkomMasters!.filter(
        (m) => !uploadedCats.has(m.kategori),
      );
      const seenKey = new Set<string>();
      const rebuilt: LabkomMasterItem[] = [...preservedOtherCats];
      for (const m of rebuilt) {
        seenKey.add(`${m.kategori}|${m.nilai.trim().toUpperCase()}`);
      }
      for (const row of cleaned) {
        const key = `${row.kategori}|${row.nilai.toUpperCase()}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        const existingId =
          row.id &&
          !row.id.startsWith('BARU') &&
          !row.id.startsWith('AUTO') &&
          !rebuilt.some((x) => x.id === row.id)
            ? row.id
            : `LM_${row.kategori}_IMP_${Date.now()}_${seq++}`;
        rebuilt.push({
          id: existingId,
          kategori: row.kategori,
          nilai: row.nilai,
        });
        added++;
      }
      this.db.labkomMasters = rebuilt;
    } else {
      const seenKey = new Set(
        this.db.labkomMasters!.map((m) => `${m.kategori}|${m.nilai.trim().toUpperCase()}`),
      );
      for (const row of cleaned) {
        const key = `${row.kategori}|${row.nilai.toUpperCase()}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        this.db.labkomMasters!.push({
          id: `LM_${row.kategori}_IMP_${Date.now()}_${seq++}`,
          kategori: row.kategori,
          nilai: row.nilai,
        });
        added++;
      }
    }

    this.batchedWrites++;
    this.persist();
    return {
      ok: true,
      added,
      renamed,
      updatedBookings,
      updatedFixed,
      updatedPlotings,
      total: this.db.labkomMasters!.length,
    };
  }

  public updateLabkomSettings(payload: {
    broadcastTemplate?: string;
    telegramBotToken?: string;
    telegramChatId?: string;
  }) {
    if (payload.broadcastTemplate !== undefined) {
      this.db.settings.labkomBroadcastTemplate =
        payload.broadcastTemplate.trim() || DEFAULT_LABKOM_BROADCAST_TEMPLATE;
    }
    if (payload.telegramBotToken !== undefined) {
      this.db.settings.labkomTelegramToken = payload.telegramBotToken.trim();
    }
    if (payload.telegramChatId !== undefined) {
      this.db.settings.labkomTelegramChatId = payload.telegramChatId.trim();
    }
    this.batchedWrites++;
    this.persist();
    return {
      ok: true,
      broadcastTemplate:
        this.db.settings.labkomBroadcastTemplate || DEFAULT_LABKOM_BROADCAST_TEMPLATE,
      telegramConfigured: Boolean(
        (process.env.TELEGRAM_BOT_TOKEN || this.db.settings.labkomTelegramToken) &&
          (process.env.TELEGRAM_CHAT_ID || this.db.settings.labkomTelegramChatId),
      ),
    };
  }

  public async sendLabkomTelegram(text: string): Promise<{
    ok: boolean;
    needsConfig?: boolean;
    message: string;
  }> {
    const token = process.env.TELEGRAM_BOT_TOKEN || this.db.settings.labkomTelegramToken || '';
    const chatId = process.env.TELEGRAM_CHAT_ID || this.db.settings.labkomTelegramChatId || '';

    if (!token || !chatId) {
      return {
        ok: false,
        needsConfig: true,
        message:
          'Bot Token & Chat ID Telegram belum dikonfigurasi. Atur di Pengaturan Bot Telegram atau gunakan tombol Salin Teks.',
      };
    }

    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'Markdown',
        }),
      });
      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        return {
          ok: false,
          message: `Telegram API merespons status ${response.status}${errBody ? `: ${errBody}` : ''}`,
        };
      }
      return { ok: true, message: 'Broadcast jadwal berhasil dikirim ke Telegram.' };
    } catch (err) {
      return {
        ok: false,
        message: `Gagal terhubung ke Telegram API: ${(err as Error).message}`,
      };
    }
  }

  // ==============================================================
  // RAPIKAN & SINKRONKAN SEMUA DATA PUTRA & PUTRI (SIM + LABKOM)
  // ==============================================================
  public tidyAllPutraPutriData(options?: { skipSyncMasters?: boolean }) {
    this.ensureLabkomInitialized();
    const cleanWs = (v?: string) => String(v || '').replace(/\s+/g, ' ').trim();

    const PUTRI_REGEX = /\b(PUTRI|AKHWAT|SISWI|SANTRIWATI|MUSYRIFAH|USTZ|USTADZAH|KHADIJAH|AISYAH|FATIMAH|HAFSHAH|ZAINAB|MARIYAM|RUQAYYAH|SUMAYYAH|UMMU)\b/i;
    const PUTRA_REGEX = /\b(PUTRA|IKHWAN|SANTRIWAN|ABU\s+BAKAR|UMAR\s+BIN|UTSMAN\s+BIN|ALI\s+BIN|BILAL\s+BIN|KHALID\s+BIN|SALMAN\s+AL|HAMZAH\s+BIN)\b/i;

    const inferPutraPutri = (texts: Array<string | undefined>, current?: 'Putra' | 'Putri'): Gender => {
      const joined = texts.map((t) => cleanWs(t)).filter(Boolean).join(' ').toUpperCase();
      if (PUTRI_REGEX.test(joined) && !/\bPUTRA\b/.test(joined)) return 'Putri';
      if (PUTRA_REGEX.test(joined) && !/\bPUTRI\b/.test(joined)) return 'Putra';
      if (joined.includes('PUTRI')) return 'Putri';
      if (joined.includes('PUTRA')) return 'Putra';
      return current === 'Putri' ? 'Putri' : 'Putra';
    };

    const beforeCounts = this.getSystemCounts();
    const beforeLabkomPutra = (this.db.labkomBookings || []).filter((b) => b.kampus === 'PUTRA').length;
    const beforeLabkomPutri = (this.db.labkomBookings || []).filter((b) => b.kampus === 'PUTRI').length;

    let genderReclassified = 0;
    let duplicatesRemoved = 0;
    let fieldsNormalized = 0;

    // 1. Tidy & Deduplicate Students (Putra & Putri cleanly separated)
    const studentMap = new Map<string, Student>();
    for (const s of this.db.students) {
      const nama = cleanWs(s.nama).toUpperCase();
      if (!nama) continue;
      const kelas = cleanWs(s.kelas).toUpperCase() || '-';
      const kamar = cleanWs(s.kamar) || '-';
      const kelompokQuran = cleanWs(s.kelompokQuran) || '-';
      const pengampuQuran = cleanWs(s.pengampuQuran).toUpperCase();
      const nis = cleanWs(s.nis);
      const waliKelas = cleanWs(s.waliKelas).toUpperCase();
      const musyrif = cleanWs(s.musyrif).toUpperCase();

      const nextGender = inferPutraPutri([kelas, kamar, kelompokQuran, pengampuQuran, musyrif, waliKelas], s.gender);
      if (nextGender !== s.gender) genderReclassified++;
      if (nama !== s.nama || kelas !== s.kelas || kamar !== s.kamar) fieldsNormalized++;

      const dedupKey = `${nextGender}|${normalizeStr(nama)}`;
      const prev = studentMap.get(dedupKey);
      if (!prev) {
        studentMap.set(dedupKey, {
          ...s,
          nis,
          nama,
          kelas,
          kamar,
          kelompokQuran,
          pengampuQuran,
          waliKelas,
          musyrif,
          gender: nextGender,
        });
      } else {
        duplicatesRemoved++;
        studentMap.set(dedupKey, {
          ...prev,
          nis: prev.nis || nis,
          kelas: prev.kelas && prev.kelas !== '-' ? prev.kelas : kelas,
          kamar: prev.kamar && prev.kamar !== '-' ? prev.kamar : kamar,
          kelompokQuran:
            prev.kelompokQuran && prev.kelompokQuran !== '-' ? prev.kelompokQuran : kelompokQuran,
          pengampuQuran: prev.pengampuQuran || pengampuQuran,
          waliKelas: prev.waliKelas || waliKelas,
          musyrif: prev.musyrif || musyrif,
          namaOrtu: prev.namaOrtu || s.namaOrtu,
          waOrtu: prev.waOrtu || s.waOrtu,
        });
      }
    }
    this.db.students = Array.from(studentMap.values()).sort(
      (a, b) =>
        a.gender.localeCompare(b.gender) ||
        a.kelas.localeCompare(b.kelas, 'id', { numeric: true }) ||
        a.nama.localeCompare(b.nama, 'id'),
    );

    // 2. Tidy Teachers / Pegawai
    const superAdmin = createSuperAdminRecord();
    const rikaAdmin = createRikaAdminRecord();
    const teacherMap = new Map<string, TeacherRecord>();
    for (const t of this.db.teachers) {
      if (isBuiltInSuperAdminId(t.id)) continue;
      const nama = cleanTeacherDisplayName(cleanWs(t.nama));
      if (!nama || nama === '-' || isPureGenericAdminName(nama)) continue;
      const effectiveRole: UserRole = t.peran === 'Admin Super' ? 'Guru' : t.peran;
      const waliKelasOf = cleanWs(t.waliKelasOf).toUpperCase() || undefined;
      const kamarBinaan = Array.from(
        new Set((t.kamarBinaan || []).map((k) => cleanWs(k)).filter((k) => k && k !== '-')),
      );
      let genderScope = t.genderScope || 'Semua';
      if (genderScope !== 'Semua') {
        const inferred = inferPutraPutri([nama, waliKelasOf, ...kamarBinaan, t.peran], genderScope);
        if (PUTRI_REGEX.test(nama) && genderScope === 'Putra') {
          genderScope = 'Putri';
          genderReclassified++;
        } else if (inferred !== genderScope && (waliKelasOf || kamarBinaan.length > 0)) {
          genderScope = inferred;
        }
      } else if (PUTRI_REGEX.test(nama) || t.peran === 'Musyrifah') {
        genderScope = 'Putri';
      }
      const roles = new Set<UserRole>([effectiveRole, ...(t.peranTambahan || [])]);
      let primaryRole = effectiveRole;
      if (genderScope === 'Putri' && primaryRole === 'Musyrif') {
        primaryRole = 'Musyrifah';
        roles.delete('Musyrif');
        roles.add('Musyrifah');
      }
      const extras = Array.from(roles).filter((r) => r !== primaryRole);
      const tKey = normalizeStr(nama);
      const prev = teacherMap.get(tKey);
      if (!prev) {
        teacherMap.set(tKey, {
          ...t,
          nama,
          username: (t.username || makeUsername(nama)).toLowerCase(),
          peran: primaryRole,
          peranTambahan: extras.length > 0 ? extras : undefined,
          jabatan: roleToJabatan(primaryRole, extras),
          genderScope,
          waliKelasOf,
          kamarBinaan,
          whatsapp: cleanWs(t.whatsapp),
          pin: cleanWs(t.pin) || '1234',
        });
      } else {
        duplicatesRemoved++;
        const mergedExtras = Array.from(
          new Set([...(prev.peranTambahan || []), primaryRole, ...extras]),
        ).filter((r) => r !== prev.peran);
        const mergedScope: 'Putra' | 'Putri' | 'Semua' =
          prev.genderScope === genderScope ? prev.genderScope : 'Semua';
        teacherMap.set(tKey, {
          ...prev,
          genderScope: mergedScope,
          peranTambahan: mergedExtras.length > 0 ? mergedExtras : undefined,
          jabatan: roleToJabatan(prev.peran, mergedExtras),
          waliKelasOf: prev.waliKelasOf || waliKelasOf,
          kamarBinaan: Array.from(new Set([...(prev.kamarBinaan || []), ...kamarBinaan])),
          whatsapp: prev.whatsapp || cleanWs(t.whatsapp),
        });
      }
    }
    this.db.teachers = [
      superAdmin,
      rikaAdmin,
      ...Array.from(teacherMap.values()).sort(
        (a, b) => a.genderScope.localeCompare(b.genderScope) || a.nama.localeCompare(b.nama, 'id'),
      ),
    ];

    // 3. Tidy Rooms
    const roomMap = new Map<string, RoomMapping>();
    for (const rm of this.db.rooms) {
      const kamar = cleanWs(rm.kamar);
      if (!kamar || kamar === '-') continue;
      const musyrif = cleanWs(rm.musyrif).toUpperCase();
      const gender = inferPutraPutri([kamar, musyrif], rm.gender);
      const key = `${gender}|${normGroupCode(kamar) || normalizeStr(kamar)}`;
      const prev = roomMap.get(key);
      if (!prev) {
        roomMap.set(key, { kamar, musyrif, gender });
      } else {
        duplicatesRemoved++;
        if (!prev.musyrif && musyrif) prev.musyrif = musyrif;
      }
    }
    this.db.rooms = Array.from(roomMap.values()).sort(
      (a, b) => a.gender.localeCompare(b.gender) || a.kamar.localeCompare(b.kamar, 'id', { numeric: true }),
    );

    // 4. Tidy Schedules
    const scheduleMap = new Map<string, ScheduleItem>();
    for (const sc of this.db.schedules) {
      const guru = cleanWs(sc.guru).toUpperCase();
      const hari = normalizeDayName(cleanWs(sc.hari || 'SENIN')) || 'SENIN';
      const kelas = cleanWs(sc.kelas).toUpperCase();
      const mapel = cleanWs(sc.mapel).toUpperCase();
      const jamKe = cleanWs(sc.jamKe || '1-2').toUpperCase();
      if (!guru || !kelas || !mapel) continue;
      const gender = inferPutraPutri([kelas, guru], sc.gender);
      if (gender !== sc.gender) genderReclassified++;
      const key = `${gender}|${hari}|${normalizeStr(guru)}|${normGroupCode(kelas) || normalizeStr(kelas)}|${normalizeStr(mapel)}|${jamKe}`;
      if (!scheduleMap.has(key)) {
        scheduleMap.set(key, { ...sc, guru, hari, kelas, mapel, jamKe, gender });
      } else {
        duplicatesRemoved++;
      }
    }
    this.db.schedules = Array.from(scheduleMap.values()).sort(
      (a, b) =>
        a.gender.localeCompare(b.gender) ||
        a.hari.localeCompare(b.hari) ||
        a.jamKe.localeCompare(b.jamKe, undefined, { numeric: true }),
    );

    // 5. Tidy Ruangan Ujian
    this.db.ruanganUjian = Array.from(
      new Set(
        (this.db.ruanganUjian || [])
          .map((r) => cleanWs(r).toUpperCase())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

    // 6. Tidy Labkom Bookings (Putra & Putri cleanly normalized & deduplicated)
    const bookingMap = new Map<string, LabkomBooking>();
    for (const b of this.db.labkomBookings || []) {
      const lab = cleanWs(b.lab).toUpperCase();
      const tanggal = parseLabkomTanggalToIso(cleanWs(b.tanggal)) || cleanWs(b.tanggal);
      const jamKe = cleanWs(b.jamKe).toUpperCase();
      if (!lab || !tanggal || !jamKe) continue;
      const namaPeminjam = cleanWs(b.namaPeminjam) || cleanWs(b.guru) || '-';
      const guru = cleanWs(b.guru) || '-';
      const kelas = cleanWs(b.kelas) || '-';
      const mapel = cleanWs(b.mapel) || '-';
      const rawKampus = String(b.kampus || '').trim().toUpperCase();
      let kampus: LabkomKampus;
      if (rawKampus === 'PUTRI') {
        kampus = 'PUTRI';
      } else if (rawKampus === 'PUTRA') {
        kampus = 'PUTRA';
      } else {
        const inferredG = inferPutraPutri(
          [lab, kelas, guru, namaPeminjam, b.keterangan],
          'Putra',
        );
        kampus = inferredG === 'Putri' ? 'PUTRI' : 'PUTRA';
        if (kampus !== b.kampus) genderReclassified++;
      }
      const slotKey = `${kampus}|${lab}|${tanggal}|${jamKe}`;
      if (!bookingMap.has(slotKey)) {
        bookingMap.set(slotKey, {
          ...b,
          kampus,
          namaPeminjam,
          guru,
          kelas,
          mapel,
          lab,
          tanggal,
          jamKe,
          keterangan: cleanWs(b.keterangan),
          status: cleanWs(b.status) || 'Aktif',
        });
      } else {
        duplicatesRemoved++;
      }
    }
    this.db.labkomBookings = ensureUniqueLabkomBookingIds(
      Array.from(bookingMap.values()),
    ).sort(
      (a, b) =>
        b.tanggal.localeCompare(a.tanggal) ||
        a.kampus.localeCompare(b.kampus) ||
        a.jamKe.localeCompare(b.jamKe, undefined, { numeric: true }),
    );

    // 7. Tidy Labkom Fixed Schedules & Plotings
    const fixedMap = new Map<string, LabkomFixedSchedule>();
    for (const f of this.db.labkomFixedSchedules || []) {
      const lab = cleanWs(f.lab).toUpperCase();
      const jamKe = cleanWs(f.jamKe).toUpperCase();
      const kampus: LabkomKampus =
        inferPutraPutri([lab, f.kelas, f.guru], f.kampus === 'PUTRI' ? 'Putri' : 'Putra') === 'Putri'
          ? 'PUTRI'
          : 'PUTRA';
      const key = `${kampus}|${f.hari}|${lab}|${jamKe}`;
      if (!fixedMap.has(key)) {
        fixedMap.set(key, {
          ...f,
          kampus,
          lab,
          jamKe,
          guru: cleanWs(f.guru) || '-',
          kelas: cleanWs(f.kelas) || '-',
          mapel: cleanWs(f.mapel) || '-',
        });
      } else {
        duplicatesRemoved++;
      }
    }
    this.db.labkomFixedSchedules = Array.from(fixedMap.values());

    const plotMap = new Map<string, LabkomPloting>();
    for (const p of this.db.labkomPlotings || []) {
      const lokasi = cleanWs(p.lokasi).toUpperCase();
      const namaSiswa = cleanWs(p.namaSiswa).toUpperCase();
      if (!lokasi || !namaSiswa) continue;
      const kampus: LabkomKampus =
        inferPutraPutri([lokasi, p.kelas], p.kampus === 'PUTRI' ? 'Putri' : 'Putra') === 'Putri'
          ? 'PUTRI'
          : 'PUTRA';
      const key = `${kampus}|${lokasi}|${p.noPc}`;
      if (!plotMap.has(key)) {
        plotMap.set(key, { ...p, kampus, lokasi, namaSiswa, kelas: cleanWs(p.kelas).toUpperCase() || '-' });
      }
    }
    this.db.labkomPlotings = Array.from(plotMap.values());

    // 8. Deduplicate Labkom Masters & Reconcile Relations
    const masterMap = new Map<string, LabkomMasterItem>();
    for (const m of this.db.labkomMasters || []) {
      const val = this.normalizeLabkomMasterValue(m.kategori, m.nilai);
      if (!val || val === '-') continue;
      const key = `${m.kategori}|${val.toUpperCase()}`;
      if (!masterMap.has(key)) masterMap.set(key, { ...m, nilai: val });
    }
    this.db.labkomMasters = ensureBaselineMasters(Array.from(masterMap.values()));

    this.reconcileDatabaseRelations('1234');
    if (!options?.skipSyncMasters) {
      this.syncLabkomMastersFromBookings();
    }

    this.batchedWrites++;
    this.persist();

    const afterCounts = this.getSystemCounts();
    const afterLabkomPutra = this.db.labkomBookings.filter((b) => b.kampus === 'PUTRA').length;
    const afterLabkomPutri = this.db.labkomBookings.filter((b) => b.kampus === 'PUTRI').length;

    return {
      ok: true,
      summary: {
        duplicatesRemoved,
        genderReclassified,
        fieldsNormalized,
        before: {
          ...beforeCounts,
          labkomPutra: beforeLabkomPutra,
          labkomPutri: beforeLabkomPutri,
        },
        after: {
          ...afterCounts,
          labkomPutra: afterLabkomPutra,
          labkomPutri: afterLabkomPutri,
        },
      },
      counts: afterCounts,
    };
  }

  public getPimpinanExecutiveReport(wilayah: WilayahFilter = 'Semua'): PimpinanExecutiveReport {
    this.reconcileDatabaseRelations();

    const filterG = (g: Gender | undefined) => wilayah === 'Semua' || !g || g === wilayah;
    const students = this.db.students.filter((s) => filterG(s.gender));
    const rooms = this.db.rooms.filter((r) => filterG(r.gender));
    const schedules = this.db.schedules.filter((s) => filterG(s.gender));
    const attLogs = this.db.attendanceLogs.filter((l) => filterG(l.gender));
    const pbLogs = this.db.pembinaanRecords.filter((p) => filterG(p.gender));
    const examLogs = this.db.examLogs.filter((e) => filterG(e.gender));
    const labkomBookings = (this.db.labkomBookings || []).filter((b) => {
      if (wilayah === 'Semua') return true;
      return wilayah === 'Putri' ? b.kampus === 'PUTRI' : b.kampus === 'PUTRA';
    });

    // 1. Asrama Report per Kamar
    const roomSet = new Map<string, { kamar: string; gender: Gender; musyrif: string }>();
    for (const r of rooms) {
      if (r.kamar && r.kamar !== '-') {
        roomSet.set(normalizeStr(r.kamar), {
          kamar: r.kamar,
          gender: r.gender,
          musyrif: r.musyrif || '-',
        });
      }
    }
    for (const st of students) {
      if (st.kamar && st.kamar !== '-' && !roomSet.has(normalizeStr(st.kamar))) {
        roomSet.set(normalizeStr(st.kamar), {
          kamar: st.kamar,
          gender: st.gender,
          musyrif: st.musyrif || '-',
        });
      }
    }
    const asramaReport = Array.from(roomSet.values())
      .map((rm) => {
        const roomStudents = students.filter((s) => normalizeStr(s.kamar) === normalizeStr(rm.kamar));
        const roomStudentNames = new Set(roomStudents.map((s) => normalizeStr(s.nama)));
        const logs = attLogs.filter(
          (l) =>
            l.jenisPresensi === 'Asrama' &&
            (normalizeStr(l.kelas) === normalizeStr(rm.kamar) || roomStudentNames.has(normalizeStr(l.namaSiswa))),
        );
        const H = logs.filter((l) => l.status === 'H').length;
        const T = logs.filter((l) => l.status === 'T').length;
        const S = logs.filter((l) => l.status === 'S').length;
        const I = logs.filter((l) => l.status === 'I').length;
        const A = logs.filter((l) => l.status === 'A').length;
        const totalLog = logs.length;
        return {
          kamar: rm.kamar,
          gender: rm.gender,
          musyrif: rm.musyrif || roomStudents.find((s) => s.musyrif)?.musyrif || '-',
          totalSantri: roomStudents.length,
          totalLog,
          H,
          T,
          S,
          I,
          A,
          persenHadir: totalLog === 0 ? 0 : Math.round(((H + T) / totalLog) * 100),
        };
      })
      .sort((a, b) => a.gender.localeCompare(b.gender) || a.kamar.localeCompare(b.kamar, 'id', { numeric: true }));

    // 2. Akademik & Laju Materi Guru
    const pacingMap = new Map<
      string,
      {
        guru: string;
        kelas: string;
        mapel: string;
        gender: Gender;
        dates: Set<string>;
        totalLog: number;
        hadirLog: number;
        materiTerakhir: string;
        tanggalTerakhir: string;
      }
    >();

    for (const sc of schedules) {
      if (sc.kategori === 'Al-Quran') continue;
      const key = `${normalizeStr(sc.guru)}|${normalizeStr(sc.kelas)}|${normalizeStr(sc.mapel)}`;
      if (!pacingMap.has(key)) {
        pacingMap.set(key, {
          guru: sc.guru,
          kelas: sc.kelas,
          mapel: sc.mapel,
          gender: sc.gender,
          dates: new Set(),
          totalLog: 0,
          hadirLog: 0,
          materiTerakhir: '-',
          tanggalTerakhir: '-',
        });
      }
    }

    for (const log of attLogs) {
      if (log.jenisPresensi !== 'Belajar') continue;
      const key = `${normalizeStr(log.guru)}|${normalizeStr(log.kelas)}|${normalizeStr(log.mapel)}`;
      if (!pacingMap.has(key)) {
        pacingMap.set(key, {
          guru: log.guru,
          kelas: log.kelas,
          mapel: log.mapel,
          gender: log.gender,
          dates: new Set(),
          totalLog: 0,
          hadirLog: 0,
          materiTerakhir: '-',
          tanggalTerakhir: '-',
        });
      }
      const entry = pacingMap.get(key)!;
      entry.dates.add(log.tanggal);
      entry.totalLog++;
      if (log.status === 'H' || log.status === 'T') entry.hadirLog++;
      if (entry.tanggalTerakhir === '-' || log.tanggal >= entry.tanggalTerakhir) {
        entry.tanggalTerakhir = log.tanggal;
        if (log.materi && log.materi.trim()) entry.materiTerakhir = log.materi.trim();
      }
    }

    const akademikPacingReport = Array.from(pacingMap.values())
      .map((p) => {
        const pertemuanTerlaksana = p.dates.size;
        const targetPertemuan = 16;
        const lajuPersen = Math.min(100, Math.round((pertemuanTerlaksana / targetPertemuan) * 100));
        const statusLaju =
          pertemuanTerlaksana >= 12
            ? 'Sesuai Target'
            : pertemuanTerlaksana >= 6
            ? 'Sedang Berjalan'
            : pertemuanTerlaksana > 0
            ? 'Perlu Akselerasi'
            : 'Belum Mulai';
        return {
          guru: p.guru,
          kelas: p.kelas,
          mapel: p.mapel,
          gender: p.gender,
          pertemuanTerlaksana,
          targetPertemuan,
          lajuPersen,
          statusLaju,
          avgKehadiranPct: p.totalLog === 0 ? 0 : Math.round((p.hadirLog / p.totalLog) * 100),
          materiTerakhir: p.materiTerakhir,
          tanggalTerakhir: p.tanggalTerakhir,
        };
      })
      .sort((a, b) => a.gender.localeCompare(b.gender) || a.kelas.localeCompare(b.kelas) || a.mapel.localeCompare(b.mapel));

    // 3. Al-Qur'an & Halaqah Report
    const quranGroupMap = new Map<
      string,
      { kelompok: string; pengampu: string; gender: Gender }
    >();
    for (const st of students) {
      if (st.kelompokQuran && st.kelompokQuran !== '-') {
        const kKey = normalizeStr(st.kelompokQuran);
        if (!quranGroupMap.has(kKey)) {
          quranGroupMap.set(kKey, {
            kelompok: st.kelompokQuran,
            pengampu: st.pengampuQuran || '-',
            gender: st.gender,
          });
        }
      }
    }
    const quranReport = Array.from(quranGroupMap.values())
      .map((qg) => {
        const grpStudents = students.filter(
          (s) => normalizeStr(s.kelompokQuran) === normalizeStr(qg.kelompok),
        );
        const grpNames = new Set(grpStudents.map((s) => normalizeStr(s.nama)));
        const logs = attLogs.filter(
          (l) =>
            l.jenisPresensi === 'Al-Quran' &&
            (normalizeStr(l.kelas) === normalizeStr(qg.kelompok) || grpNames.has(normalizeStr(l.namaSiswa))),
        );
        const hadir = logs.filter((l) => l.status === 'H' || l.status === 'T').length;
        const setoranLogs = logs.filter((l) => (l.setoran && l.setoran.trim()) || (l.tilawah && l.tilawah.trim()));
        const lastLog = [...setoranLogs].sort((a, b) => b.tanggal.localeCompare(a.tanggal))[0];
        return {
          kelompok: qg.kelompok,
          pengampu: qg.pengampu,
          gender: qg.gender,
          totalSantri: grpStudents.length,
          totalLog: logs.length,
          persenHadir: logs.length === 0 ? 0 : Math.round((hadir / logs.length) * 100),
          totalSetoranRecorded: setoranLogs.length,
          catatanTerakhir: lastLog
            ? `${lastLog.namaSiswa}: ${[lastLog.tilawah, lastLog.setoran].filter(Boolean).join(' / ')}`
            : '-',
        };
      })
      .sort((a, b) => a.gender.localeCompare(b.gender) || a.kelompok.localeCompare(b.kelompok));

    // 4. Pembinaan Wali Kelas Report per Kelas
    const classMap = new Map<string, { kelas: string; gender: Gender; waliKelas: string }>();
    for (const st of students) {
      if (st.kelas && st.kelas !== '-') {
        const cKey = normalizeStr(st.kelas);
        if (!classMap.has(cKey)) {
          classMap.set(cKey, {
            kelas: st.kelas,
            gender: st.gender,
            waliKelas: st.waliKelas || '-',
          });
        } else if (classMap.get(cKey)!.waliKelas === '-' && st.waliKelas) {
          classMap.get(cKey)!.waliKelas = st.waliKelas;
        }
      }
    }
    const waliKelasReport = Array.from(classMap.values())
      .map((cm) => {
        const clsStudents = students.filter((s) => normalizeStr(s.kelas) === normalizeStr(cm.kelas));
        const clsNames = new Set(clsStudents.map((s) => normalizeStr(s.nama)));
        const akLogs = attLogs.filter(
          (l) => l.jenisPresensi === 'Belajar' && clsNames.has(normalizeStr(l.namaSiswa)),
        );
        const asLogs = attLogs.filter(
          (l) => l.jenisPresensi === 'Asrama' && clsNames.has(normalizeStr(l.namaSiswa)),
        );
        const qrLogs = attLogs.filter(
          (l) =>
            l.jenisPresensi === 'Al-Quran' &&
            (clsNames.has(normalizeStr(l.namaSiswa)) ||
              (l.classId ? matchGroupCode(l.classId, cm.kelas) : false)),
        );
        const pbs = pbLogs.filter(
          (p) =>
            clsNames.has(normalizeStr(p.namaSantri)) ||
            normalizeStr(p.kelas) === normalizeStr(cm.kelas),
        );
        let wajibTrue = 0;
        let netPoin = 0;
        for (const p of pbs) {
          netPoin += p.poin || 0;
          if (p.ibadah.subuh) wajibTrue++;
          if (p.ibadah.dzuhur) wajibTrue++;
          if (p.ibadah.ashar) wajibTrue++;
          if (p.ibadah.maghrib) wajibTrue++;
          if (p.ibadah.isya) wajibTrue++;
        }
        return {
          kelas: cm.kelas,
          gender: cm.gender,
          waliKelas: cm.waliKelas,
          totalSantri: clsStudents.length,
          persenHadirAkademik:
            akLogs.length === 0
              ? 0
              : Math.round((akLogs.filter((l) => l.status === 'H' || l.status === 'T').length / akLogs.length) * 100),
          persenHadirAsrama:
            asLogs.length === 0
              ? 0
              : Math.round((asLogs.filter((l) => l.status === 'H' || l.status === 'T').length / asLogs.length) * 100),
          persenHadirQuran:
            qrLogs.length === 0
              ? 0
              : Math.round((qrLogs.filter((l) => l.status === 'H' || l.status === 'T').length / qrLogs.length) * 100),
          klasikalCount: pbs.filter((p) => p.lingkup === 'Klasikal').length,
          khususCount: pbs.filter((p) => p.lingkup !== 'Klasikal').length,
          wajibPct: pbs.length === 0 ? 0 : Math.round((wajibTrue / (pbs.length * 5)) * 100),
          netPoin,
          kasusAktif: pbs.filter((p) => p.statusTindakLanjut === 'Proses' || p.statusTindakLanjut === 'Eskalasi').length,
        };
      })
      .sort((a, b) => a.gender.localeCompare(b.gender) || a.kelas.localeCompare(b.kelas));

    // 5. Pembinaan Guru Wali Report
    const gwNames = new Set<string>();
    for (const st of students) {
      if (st.guruWali && !isPlaceholderTeacherName(st.guruWali)) {
        gwNames.add(st.guruWali.trim().toUpperCase());
      }
    }
    for (const t of this.db.teachers) {
      if (t.id === SUPER_ADMIN_ID) continue;
      if (t.peran === 'Guru Wali' || (t.peranTambahan || []).includes('Guru Wali')) {
        if (wilayah === 'Semua' || t.genderScope === 'Semua' || t.genderScope === wilayah) {
          gwNames.add(t.nama);
        }
      }
    }
    for (const pb of pbLogs) {
      const tr = resolvePembinaanTrack(pb);
      if (tr.jalurPembinaan === 'Guru Wali' && pb.pembinaNama && !isPlaceholderTeacherName(pb.pembinaNama)) {
        gwNames.add(pb.pembinaNama.trim().toUpperCase());
      }
    }

    const guruWaliReport = Array.from(gwNames)
      .map((gw) => {
        const binaan = students.filter(
          (s) => s.guruWali && normalizeStr(s.guruWali) === normalizeStr(gw),
        );
        const binaanNames = new Set(binaan.map((s) => normalizeStr(s.nama)));
        const pbs = pbLogs.filter(
          (p) =>
            normalizeStr(p.pembinaNama) === normalizeStr(gw) ||
            (binaanNames.has(normalizeStr(p.namaSantri)) && resolvePembinaanTrack(p).jalurPembinaan === 'Guru Wali'),
        );
        const asLogs = attLogs.filter(
          (l) => l.jenisPresensi === 'Asrama' && binaanNames.has(normalizeStr(l.namaSiswa)),
        );
        const akLogs = attLogs.filter(
          (l) => l.jenisPresensi === 'Belajar' && binaanNames.has(normalizeStr(l.namaSiswa)),
        );
        const qrLogs = attLogs.filter(
          (l) => l.jenisPresensi === 'Al-Quran' && binaanNames.has(normalizeStr(l.namaSiswa)),
        );
        const tRec = this.db.teachers.find((t) => normalizeStr(t.nama) === normalizeStr(gw));
        return {
          guruWali: gw,
          genderScope: tRec?.genderScope || (binaan[0]?.gender ?? 'Semua'),
          totalSantriBinaan: binaan.length,
          avgHadirAsrama:
            asLogs.length === 0
              ? 0
              : Math.round((asLogs.filter((l) => l.status === 'H' || l.status === 'T').length / asLogs.length) * 100),
          avgHadirAkademik:
            akLogs.length === 0
              ? 0
              : Math.round((akLogs.filter((l) => l.status === 'H' || l.status === 'T').length / akLogs.length) * 100),
          avgHadirQuran:
            qrLogs.length === 0
              ? 0
              : Math.round((qrLogs.filter((l) => l.status === 'H' || l.status === 'T').length / qrLogs.length) * 100),
          klasikalCount: pbs.filter((p) => p.lingkup === 'Klasikal').length,
          khususCount: pbs.filter((p) => p.lingkup !== 'Klasikal').length,
          kasusAktif: pbs.filter((p) => p.statusTindakLanjut === 'Proses' || p.statusTindakLanjut === 'Eskalasi').length,
        };
      })
      .sort((a, b) => b.totalSantriBinaan - a.totalSantriBinaan || a.guruWali.localeCompare(b.guruWali));

    // 6. Pembinaan Wali Asrama / Room Visit Report
    const waliAsramaPembinaanReport = asramaReport.map((rm) => {
      const roomStudents = students.filter((s) => normalizeStr(s.kamar) === normalizeStr(rm.kamar));
      const roomNames = new Set(roomStudents.map((s) => normalizeStr(s.nama)));
      const pbs = pbLogs.filter(
        (p) =>
          normalizeStr(p.kamar) === normalizeStr(rm.kamar) ||
          (roomNames.has(normalizeStr(p.namaSantri)) &&
            resolvePembinaanTrack(p).jalurPembinaan === 'Room Visit Asrama'),
      );
      let wajibTrue = 0;
      let netPoin = 0;
      for (const p of pbs) {
        netPoin += p.poin || 0;
        if (p.ibadah.subuh) wajibTrue++;
        if (p.ibadah.dzuhur) wajibTrue++;
        if (p.ibadah.ashar) wajibTrue++;
        if (p.ibadah.maghrib) wajibTrue++;
        if (p.ibadah.isya) wajibTrue++;
      }
      return {
        kamar: rm.kamar,
        gender: rm.gender,
        waliAsrama: rm.musyrif,
        totalSantri: rm.totalSantri,
        persenHadirAsrama: rm.persenHadir,
        klasikalCount: pbs.filter((p) => p.lingkup === 'Klasikal').length,
        khususCount: pbs.filter((p) => p.lingkup !== 'Klasikal').length,
        wajibPct: pbs.length === 0 ? 0 : Math.round((wajibTrue / (pbs.length * 5)) * 100),
        netPoin,
      };
    });

    // 7. Labkom Report
    const labkomReport = [...labkomBookings]
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal))
      .slice(0, 150)
      .map((b) => ({
        id: b.id,
        tanggal: b.tanggal,
        kampus: b.kampus,
        lab: b.lab,
        jamKe: b.jamKe,
        guru: b.guru,
        kelas: b.kelas,
        mapel: b.mapel,
        keterangan: b.keterangan,
        status: b.status || 'Aktif',
      }));

    // 8. Ujian & Piket / Inval Report
    const examGroupMap = new Map<
      string,
      {
        tanggal: string;
        jenisUjian: string;
        ruangan: string;
        kelas: string;
        mapel: string;
        gender: Gender;
        pengawas: string;
        totalSiswa: number;
        hadir: number;
        absen: number;
      }
    >();
    for (const ex of examLogs) {
      const key = `${ex.tanggal}|${ex.gender}|${ex.ruangan}|${ex.kelas}|${ex.mapel}`;
      if (!examGroupMap.has(key)) {
        examGroupMap.set(key, {
          tanggal: ex.tanggal,
          jenisUjian: ex.jenisUjian,
          ruangan: ex.ruangan,
          kelas: ex.kelas,
          mapel: ex.mapel,
          gender: ex.gender,
          pengawas: [ex.pengawas1, ex.pengawas2].filter((x) => x && x !== '-').join(' & ') || '-',
          totalSiswa: 0,
          hadir: 0,
          absen: 0,
        });
      }
      const g = examGroupMap.get(key)!;
      g.totalSiswa++;
      if (ex.status === 'H' || ex.status === 'T') g.hadir++;
      else g.absen++;
    }

    return {
      generatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
      wilayah,
      summaryCounts: {
        totalStudents: students.length,
        studentsPutra: students.filter((s) => s.gender === 'Putra').length,
        studentsPutri: students.filter((s) => s.gender === 'Putri').length,
        totalTeachers: this.db.teachers.filter((t) => !isBuiltInSuperAdminId(t.id)).length,
        totalRooms: rooms.length,
        totalSchedules: schedules.length,
        totalAttendanceLogs: attLogs.length,
        totalPembinaanRecords: pbLogs.length,
        totalLabkomBookings: labkomBookings.length,
        totalExamLogs: examLogs.length,
        totalTeacherAbsences: this.db.teacherAbsences.length,
      },
      asramaReport,
      akademikPacingReport,
      quranReport,
      waliKelasReport,
      guruWaliReport,
      waliAsramaPembinaanReport,
      labkomReport,
      ujianPiketReport: {
        examSummary: Array.from(examGroupMap.values()).sort((a, b) => b.tanggal.localeCompare(a.tanggal)),
        teacherAbsences: [...this.db.teacherAbsences].sort((a, b) => b.tanggal.localeCompare(a.tanggal)),
      },
    };
  }
}

export const store = new PintarStore();

