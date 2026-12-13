import type {
  DashboardStats,
  ExamScheduleItem,
  ReportOptions,
  ReportOptionsScope,
  RoomMapping,
  ScheduleItem,
  Student,
  SystemCounts,
  TeacherPublic,
} from '../types';

export interface InstantBootstrapPayload {
  teachers: TeacherPublic[];
  rooms: RoomMapping[];
  options: ReportOptions;
  stats: DashboardStats;
  counts: SystemCounts;
  examSchedules?: ExamScheduleItem[];
}

const SESSION_USER_KEY = 'pintar_unlocked_teacher_v1';
const LAST_MODULE_KEY = 'pintar_last_module_v1';
const QUICK_GURU_KEY = 'pintar_quick_guru_v1';

export function loadPersistedUser(): TeacherPublic | null {
  try {
    const raw =
      sessionStorage.getItem(SESSION_USER_KEY) || localStorage.getItem(SESSION_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TeacherPublic;
    return parsed && parsed.nama ? parsed : null;
  } catch {
    return null;
  }
}

export function savePersistedUser(teacher: TeacherPublic | null): void {
  try {
    if (teacher) {
      const serialized = JSON.stringify(teacher);
      sessionStorage.setItem(SESSION_USER_KEY, serialized);
      localStorage.setItem(SESSION_USER_KEY, serialized);
    } else {
      sessionStorage.removeItem(SESSION_USER_KEY);
      localStorage.removeItem(SESSION_USER_KEY);
    }
  } catch {
    // Ignore storage quota or private mode issues
  }
}

export function loadPersistedModule<T extends string>(validModules: readonly T[], fallback: T): T {
  try {
    const hash = window.location.hash.replace(/^#\/?/, '').trim() as T;
    if (hash && validModules.includes(hash)) {
      return hash;
    }
    const saved = localStorage.getItem(LAST_MODULE_KEY) as T | null;
    if (saved && validModules.includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore
  }
  return fallback;
}

export function savePersistedModule(moduleId: string): void {
  try {
    localStorage.setItem(LAST_MODULE_KEY, moduleId);
    if (typeof window !== 'undefined' && window.location.hash !== `#${moduleId}`) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${moduleId}`);
    }
  } catch {
    // Ignore
  }
}

export function cleanGuruDisplayName(nama?: string | null): string {
  if (!nama) return '';
  return nama
    .replace(/\(\s*ADMIN\s+SUPER\s*\)/gi, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function isAdminSuperName(nama?: string | null): boolean {
  const up = cleanGuruDisplayName(nama).toUpperCase();
  return !up || up === 'ADMIN SUPER' || up === 'ADMIN SIM' || up === 'ADMIN';
}

function stripHonorificClient(val?: string | null): string {
  const raw = cleanGuruDisplayName(val)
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

export function matchTeacherClient(a?: string | null, b?: string | null): boolean {
  const na = cleanGuruDisplayName(a).toLowerCase();
  const nb = cleanGuruDisplayName(b).toLowerCase();
  if (!na || !nb || na === '-' || nb === '-') return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const ca = stripHonorificClient(a);
  const cb = stripHonorificClient(b);
  if (!ca || !cb || ca.length < 3 || cb.length < 3) return false;
  return ca === cb || ca.includes(cb) || cb.includes(ca);
}

export function normGroupClient(raw?: string | null): string {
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

export function matchGroupClient(a?: string | null, b?: string | null): boolean {
  const rawA = String(a || '').trim().toUpperCase();
  const rawB = String(b || '').trim().toUpperCase();
  if (!rawA || !rawB || rawA === '-' || rawB === '-') return false;
  if (rawA === rawB) return true;
  const na = normGroupClient(rawA);
  const nb = normGroupClient(rawB);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const stripG = (v: string) =>
    v
      .replace(/\b(PUTRA|PUTRI|IKHWAN|AKHWAT)\b/g, '')
      .replace(/\s*\.\s*/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const baseA = stripG(na);
  const baseB = stripG(nb);
  if (!baseA || !baseB) return false;
  if (baseA === baseB) return true;
  const numsA = (baseA.match(/\d+/g) || []).join('.');
  const numsB = (baseB.match(/\d+/g) || []).join('.');
  if (numsA !== numsB) return false;
  if (/[A-Z]{3,}/.test(baseA) && /[A-Z]{3,}/.test(baseB)) {
    return (
      baseA.startsWith(baseB + ' ') ||
      baseB.startsWith(baseA + ' ') ||
      baseA.startsWith(baseB + '.') ||
      baseB.startsWith(baseA + '.')
    );
  }
  return false;
}

export function loadPersistedQuickGuru(fallback = ''): string {
  try {
    const saved = cleanGuruDisplayName(localStorage.getItem(QUICK_GURU_KEY));
    if (saved && !isAdminSuperName(saved)) return saved;
    if (saved && isAdminSuperName(saved)) {
      localStorage.removeItem(QUICK_GURU_KEY);
    }
  } catch {
    // Ignore
  }
  const cleanFallback = cleanGuruDisplayName(fallback);
  return isAdminSuperName(cleanFallback) ? '' : cleanFallback;
}

export function savePersistedQuickGuru(nama: string): void {
  try {
    const clean = cleanGuruDisplayName(nama);
    if (clean && !isAdminSuperName(clean)) {
      localStorage.setItem(QUICK_GURU_KEY, clean);
    } else {
      localStorage.removeItem(QUICK_GURU_KEY);
    }
  } catch {
    // Ignore
  }
}

export function loadSubTab<T extends string>(storageKey: string, valid: readonly T[], fallback: T): T {
  try {
    const val = localStorage.getItem(storageKey) as T | null;
    if (val && valid.includes(val)) return val;
  } catch {
    // Ignore
  }
  return fallback;
}

export function saveSubTab(storageKey: string, value: string): void {
  try {
    localStorage.setItem(storageKey, value);
  } catch {
    // Ignore
  }
}

export function loadScopedState<T>(storageKey: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveScopedState<T>(storageKey: string, value: T): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Ignore
  }
}

export function emitDataMutated(): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pintar:data-mutated'));
    }
  } catch {
    // Ignore
  }
}

export const DB_MIRROR_KEY = 'pintar_db_template_only_v2';
export const LEGACY_BUNDLED_MIRROR_KEY = 'pintar_db_mirror_v1';
export const DB_EXPLICIT_EMPTY_KEY = 'pintar_db_explicit_empty_v1';

export function scoreSnapshotObject(snap: Record<string, unknown> | null | undefined): number {
  if (!snap) return 0;
  const arrLen = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  return (
    arrLen(snap.students) * 5 +
    Math.max(0, arrLen(snap.teachers) - 1) * 3 +
    arrLen(snap.schedules) * 2 +
    arrLen(snap.rooms) +
    arrLen(snap.ruanganUjian) * 4 +
    arrLen(snap.examSchedules) * 4 +
    arrLen(snap.attendanceLogs) * 3 +
    arrLen(snap.pembinaanRecords) * 3 +
    arrLen(snap.examLogs) * 2 +
    arrLen(snap.teacherAbsences) * 2
  );
}

export function saveSnapshotToLocalMirror(snap: Record<string, unknown> | null | undefined): boolean {
  if (!snap || scoreSnapshotObject(snap) <= 0) return false;
  try {
    localStorage.removeItem(DB_EXPLICIT_EMPTY_KEY);
    localStorage.removeItem(LEGACY_BUNDLED_MIRROR_KEY);
  } catch {
    // Ignore
  }

  const compactAttachments = Array.isArray(snap.attachments)
    ? snap.attachments.slice(0, 50).map((att: Record<string, unknown>) => ({
        ...att,
        url: typeof att.url === 'string' && att.url.length > 65536 ? '' : att.url,
      }))
    : [];

  try {
    const compactSnap = { ...snap, attachments: compactAttachments };
    localStorage.setItem(DB_MIRROR_KEY, JSON.stringify(compactSnap));
    return true;
  } catch {
    // Fallback if localStorage quota is tight: strip attachments & whatsappLogs
    try {
      const slimSnap = { ...snap, attachments: [], whatsappLogs: [] };
      localStorage.setItem(DB_MIRROR_KEY, JSON.stringify(slimSnap));
      return true;
    } catch {
      return false;
    }
  }
}

let hydrationInFlight: Promise<boolean> | null = null;
let hasHydratedInSession = false;

export function getLocalMirrorSnapshot(): Record<string, unknown> | null {
  if (typeof window === 'undefined') return null;
  try {
    const mirrorRaw =
      localStorage.getItem(DB_MIRROR_KEY) || localStorage.getItem(LEGACY_BUNDLED_MIRROR_KEY);
    if (!mirrorRaw) return null;
    const parsed = JSON.parse(mirrorRaw) as Record<string, unknown>;
    return scoreSnapshotObject(parsed) > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function buildInstantBootstrapFromMirror(): InstantBootstrapPayload | null {
  const snap = getLocalMirrorSnapshot();
  if (!snap) return null;
  try {
    const students = (Array.isArray(snap.students) ? snap.students : []) as Student[];
    const teachers = (Array.isArray(snap.teachers) ? snap.teachers : []) as TeacherPublic[];
    const rooms = (Array.isArray(snap.rooms) ? snap.rooms : []) as RoomMapping[];
    const schedules = (Array.isArray(snap.schedules) ? snap.schedules : []) as ScheduleItem[];
    const ruanganUjian = (Array.isArray(snap.ruanganUjian) ? snap.ruanganUjian : []) as string[];
    const examSchedules = (Array.isArray(snap.examSchedules) ? snap.examSchedules : []) as ExamScheduleItem[];
    const attendanceLogs = Array.isArray(snap.attendanceLogs) ? snap.attendanceLogs : [];
    const examLogs = Array.isArray(snap.examLogs) ? snap.examLogs : [];
    const pembinaanRecords = Array.isArray(snap.pembinaanRecords) ? snap.pembinaanRecords : [];
    const labkomBookings = Array.isArray(snap.labkomBookings) ? snap.labkomBookings : [];

    const sortNat = (arr: Array<string | undefined | null>) =>
      Array.from(new Set(arr.filter((v): v is string => Boolean(v) && v !== '-'))).sort((a, b) =>
        a.localeCompare(b, 'id', { numeric: true })
      );

    const buildScope = (gender?: 'Putra' | 'Putri'): ReportOptionsScope => {
      const scopedStudents = gender ? students.filter((s) => s.gender === gender) : students;
      const scopedRooms = gender ? rooms.filter((r) => r.gender === gender) : rooms;
      const scopedSchedules = gender ? schedules.filter((s) => s.gender === gender) : schedules;
      return {
        akademik: {
          kelas: sortNat([...scopedStudents.map((s) => s.kelas), ...scopedSchedules.map((s) => s.kelas)]),
          mapel: sortNat(scopedSchedules.map((s) => s.mapel)),
        },
        asrama: {
          kamar: sortNat([...scopedStudents.map((s) => s.kamar), ...scopedRooms.map((r) => r.kamar)]),
          musyrif: sortNat([...scopedRooms.map((r) => r.musyrif), ...scopedStudents.map((s) => s.musyrif)]),
        },
        alquran: {
          kelompok: sortNat(scopedStudents.map((s) => s.kelompokQuran)),
        },
        ruanganUjian: sortNat(ruanganUjian),
        students: sortNat(scopedStudents.map((s) => s.nama)),
      };
    };

    const emptyStats = () => ({ H: 0, T: 0, S: 0, I: 0, A: 0 });

    return {
      options: {
        ...buildScope(),
        byWilayah: {
          Putra: buildScope('Putra'),
          Putri: buildScope('Putri'),
        },
      },
      rooms,
      teachers,
      examSchedules,
      stats: {
        hari: emptyStats(),
        bulan: emptyStats(),
        semester: emptyStats(),
      },
      counts: {
        students: students.length,
        teachers: teachers.length,
        rooms: rooms.length,
        schedules: schedules.length,
        attendanceLogs: attendanceLogs.length,
        pembinaanRecords: pembinaanRecords.length,
        examLogs: examLogs.length,
        labkomBookings: labkomBookings.length,
      },
    };
  } catch {
    return null;
  }
}

export interface MirrorCounts {
  st: number;
  tc: number;
  rm: number;
  er: number;
  es: number;
  sc: number;
  at: number;
  el: number;
  ta: number;
  pb: number;
  lb: number;
  atd?: string;
  eld?: string;
}

function maxTanggalInArr(v: unknown): string {
  if (!Array.isArray(v)) return '';
  let max = '';
  for (const item of v) {
    if (item && typeof item === 'object') {
      const d = String((item as { tanggal?: unknown }).tanggal || '').trim();
      if (d > max) max = d;
    }
  }
  return max;
}

export function getCountsFromSnapshot(snap: Record<string, unknown> | null | undefined): MirrorCounts {
  const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  if (!snap) {
    return { st: 0, tc: 0, rm: 0, er: 0, es: 0, sc: 0, at: 0, el: 0, ta: 0, pb: 0, lb: 0, atd: '', eld: '' };
  }
  return {
    st: len(snap.students),
    tc: len(snap.teachers),
    rm: len(snap.rooms),
    er: len(snap.ruanganUjian),
    es: len(snap.examSchedules),
    sc: len(snap.schedules),
    at: len(snap.attendanceLogs),
    el: len(snap.examLogs),
    ta: len(snap.teacherAbsences),
    pb: len(snap.pembinaanRecords),
    lb: len(snap.labkomBookings),
    atd: maxTanggalInArr(snap.attendanceLogs),
    eld: maxTanggalInArr(snap.examLogs),
  };
}

export function getMirrorCounts(): MirrorCounts | null {
  const snap = getLocalMirrorSnapshot();
  if (!snap) return null;
  return getCountsFromSnapshot(snap);
}

export function parseServerCountsHeader(headerVal: string | null): MirrorCounts | null {
  if (!headerVal) return null;
  const out: MirrorCounts = { st: 0, tc: 0, rm: 0, er: 0, es: 0, sc: 0, at: 0, el: 0, ta: 0, pb: 0, lb: 0, atd: '', eld: '' };
  let parsedAny = false;
  for (const part of headerVal.split(';')) {
    const [k, v] = part.split('=');
    if (k === 'atd' || k === 'eld') {
      out[k] = String(v || '').trim();
      parsedAny = true;
      continue;
    }
    const num = Number(v);
    if (!Number.isFinite(num)) continue;
    if (k in out) {
      (out as unknown as Record<string, number>)[k] = num;
      parsedAny = true;
    }
  }
  return parsedAny ? out : null;
}

export function isServerBehindMirror(server: MirrorCounts, mirror: MirrorCounts): boolean {
  return (
    server.st < mirror.st ||
    (mirror.tc > 2 && server.tc < mirror.tc) ||
    server.rm < mirror.rm ||
    server.er < mirror.er ||
    server.es < mirror.es ||
    server.sc < mirror.sc ||
    server.at < mirror.at ||
    server.el < mirror.el ||
    server.ta < mirror.ta ||
    server.pb < mirror.pb ||
    server.lb < mirror.lb ||
    Boolean(mirror.atd && (!server.atd || server.atd < mirror.atd)) ||
    Boolean(mirror.eld && (!server.eld || server.eld < mirror.eld))
  );
}

function mergeByKey<T extends Record<string, unknown>>(
  baseArr: T[],
  incomingArr: T[],
  getKey: (item: T) => string,
): T[] {
  const map = new Map<string, T>();
  const order: string[] = [];
  for (const item of baseArr) {
    if (!item || typeof item !== 'object') continue;
    const k = getKey(item);
    if (!k) continue;
    if (!map.has(k)) order.push(k);
    map.set(k, item);
  }
  for (const item of incomingArr) {
    if (!item || typeof item !== 'object') continue;
    const k = getKey(item);
    if (!k) continue;
    if (!map.has(k)) {
      order.push(k);
      map.set(k, item);
    } else {
      const prev = map.get(k)!;
      const prevTs = typeof prev.timestamp === 'string' ? prev.timestamp : '';
      const nextTs = typeof item.timestamp === 'string' ? item.timestamp : '';
      if (prevTs && nextTs && prevTs > nextTs) {
        map.set(k, { ...item, ...prev });
      } else {
        map.set(k, { ...prev, ...item });
      }
    }
  }
  return order.map((k) => map.get(k)!);
}

function mergeStringSet(baseArr: unknown[], incomingArr: unknown[]): string[] {
  const set = new Set<string>();
  for (const item of [...baseArr, ...incomingArr]) {
    const clean = String(item || '').trim().toUpperCase();
    if (clean) set.add(clean);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
}

export function mergeSnapshotsNonDestructive(
  base: Record<string, unknown> | null | undefined,
  incoming: Record<string, unknown> | null | undefined,
  options?: { replaceCollections?: string[] },
): Record<string, unknown> {
  const a = (base && typeof base === 'object' ? base : {}) as Record<string, unknown>;
  const b = (incoming && typeof incoming === 'object' ? incoming : {}) as Record<string, unknown>;
  const replaceSet = new Set(options?.replaceCollections || []);

  const asArr = (obj: Record<string, unknown>, key: string): Record<string, unknown>[] =>
    Array.isArray(obj[key]) ? (obj[key] as Record<string, unknown>[]) : [];

  const pickOrMerge = (
    key: string,
    getKey: (item: Record<string, unknown>) => string,
  ): Record<string, unknown>[] => {
    if (replaceSet.has(key) && Array.isArray(b[key])) {
      return b[key] as Record<string, unknown>[];
    }
    return mergeByKey(asArr(a, key), asArr(b, key), getKey);
  };

  const ruanganUjian =
    replaceSet.has('ruanganUjian') && Array.isArray(b.ruanganUjian)
      ? Array.from(
          new Set(
            (b.ruanganUjian as unknown[])
              .map((r) => String(r || '').trim().toUpperCase())
              .filter(Boolean),
          ),
        ).sort((x, y) => x.localeCompare(y, 'id', { numeric: true }))
      : mergeStringSet(
          Array.isArray(a.ruanganUjian) ? a.ruanganUjian : [],
          Array.isArray(b.ruanganUjian) ? b.ruanganUjian : [],
        );

  return {
    ...a,
    ...b,
    students: pickOrMerge('students', (s) =>
      `${String(s.nama || s.id || '').trim().toUpperCase()}|${s.gender === 'Putri' ? 'Putri' : 'Putra'}`,
    ),
    teachers: pickOrMerge('teachers', (t) => String(t.id || t.username || t.nama).toUpperCase()),
    rooms: pickOrMerge('rooms', (r) => `${String(r.gender || 'Putra')}|${String(r.kamar || '').toUpperCase()}`),
    ruanganUjian,
    examSchedules: pickOrMerge('examSchedules', (x) => String(x.id || `${x.tanggal}|${x.ruangan}|${x.mapel}`)),
    schedules: pickOrMerge('schedules', (s) => String(s.id || `${s.hari}|${s.guru}|${s.kelas}|${s.jamKe}`)),
    attendanceLogs: pickOrMerge('attendanceLogs', (l) =>
      String(l.id || `${l.tanggal}|${l.jenisPresensi}|${l.kelas}|${l.mapel}|${l.namaSiswa}`),
    ),
    examLogs: pickOrMerge('examLogs', (e) => {
      const g = e.gender === 'Putra' ? 'Putra' : 'Putri';
      const tgl = String(e.tanggal || '').trim();
      const rg = String(e.ruangan || '').trim().toUpperCase();
      const mpl = String(e.mapel || '').trim().toUpperCase();
      const nm = String(e.namaSiswa || '').trim().toUpperCase();
      return tgl && mpl && nm ? `${g}|${tgl}|${rg}|${mpl}|${nm}` : String(e.id || '');
    }),
    teacherAbsences: pickOrMerge('teacherAbsences', (t) => String(t.id || `${t.tanggal}|${t.namaGuru}`)),
    pembinaanRecords: pickOrMerge('pembinaanRecords', (p) => String(p.id || `${p.tanggal}|${p.namaSantri}|${p.kategori}`)),
    labkomBookings: pickOrMerge('labkomBookings', (l) => String(l.id || `${l.kampus}|${l.lab}|${l.tanggal}|${l.jamKe}`)),
    labkomFixedSchedules: pickOrMerge('labkomFixedSchedules', (l) => String(l.id || `${l.kampus}|${l.lab}|${l.hari}|${l.jamKe}`)),
    labkomPlotings: pickOrMerge('labkomPlotings', (l) => String(l.id || `${l.kampus}|${l.lab}|${l.kelas}`)),
    labkomMasters: pickOrMerge('labkomMasters', (l) => String(l.id || `${l.kategori}|${l.nilai}`)),
    attachments: pickOrMerge('attachments', (x) => String(x.id || x.nama)),
    whatsappLogs: pickOrMerge('whatsappLogs', (x) => String(x.id || `${x.timestamp}|${x.tujuan}`)),
    settings: {
      ...((a.settings as Record<string, unknown>) || {}),
      ...((b.settings as Record<string, unknown>) || {}),
    },
  };
}

export function mergeIntoLocalMirror(
  incoming: Record<string, unknown> | null | undefined,
  options?: { replaceCollections?: string[] },
): Record<string, unknown> | null {
  if (!incoming || typeof incoming !== 'object') return getLocalMirrorSnapshot();
  const existing = getLocalMirrorSnapshot();
  const merged = mergeSnapshotsNonDestructive(existing, incoming, options);
  saveSnapshotToLocalMirror(merged);
  return merged;
}

export function patchLocalMirrorCollection(
  collectionKey: string,
  nextValue: unknown[],
  replace = true,
): Record<string, unknown> | null {
  if (!Array.isArray(nextValue)) return getLocalMirrorSnapshot();
  return mergeIntoLocalMirror(
    { [collectionKey]: nextValue },
    replace ? { replaceCollections: [collectionKey] } : undefined,
  );
}

export function ensureServerHydratedFromMirror(
  forceIfServerEmpty = false,
  mode: 'merge' | 'replace' = 'merge',
): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (hydrationInFlight) return hydrationInFlight;
  if (hasHydratedInSession && !forceIfServerEmpty) {
    return Promise.resolve(false);
  }

  hydrationInFlight = (async () => {
    try {
      const mirrorSnap = getLocalMirrorSnapshot();
      if (!mirrorSnap) {
        hasHydratedInSession = true;
        return false;
      }

      try {
        localStorage.removeItem(DB_EXPLICIT_EMPTY_KEY);
      } catch {
        // Ignore
      }

      hasHydratedInSession = true;
      const restoreRes = await fetch('/api/system/restore-snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: mirrorSnap, mode }),
      });

      if (restoreRes.ok) {
        try {
          const payload = await restoreRes.clone().json();
          if (payload?.snapshot && typeof payload.snapshot === 'object') {
            mergeIntoLocalMirror(payload.snapshot as Record<string, unknown>);
          }
        } catch {
          // ignore
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('pintar:data-restored'));
        }
      }

      return restoreRes.ok;
    } catch {
      return false;
    } finally {
      hydrationInFlight = null;
    }
  })();

  return hydrationInFlight;
}

export function markCloudDirty(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('pintar_cloud_dirty_v1', '1');
  } catch {
    // ignore storage errors
  }
}



