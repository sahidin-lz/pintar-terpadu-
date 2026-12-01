import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { Gender, ScheduleItem } from '../types';

export interface Assignment {
  id: string;
  classId: string;
  teacherId: string;
  subjectId: string;
  duration: number; // JP per pertemuan (misal: 2 JP berturut-turut)
  freq?: number; // Frekuensi pertemuan per minggu (default: 1)
  gender: Gender;
  kategori: 'Akademik' | 'Al-Quran';
}

export interface TeacherConstraint {
  teacherId: string;
  unavailableSlots: string[]; // format: "hari-jam", misal ["1-1", "5-6"]
}

export interface ScheduleSlot {
  day: number; // 1 = SENIN .. 6 = SABTU
  period: number; // Jam ke-1, 2, 3...
  classId: string;
  teacherId: string;
  subjectId: string;
  gender: Gender;
  kategori: 'Akademik' | 'Al-Quran';
  assignmentId?: string;
  isFixedQuran?: boolean;
}

export interface DayPeriodLimitMap {
  [day: number]: number;
}

export interface GlobalBlockedSlot {
  day: number; // 1..6
  period: number; // 1..10
  label: string; // misal: "UPACARA BENDERA", "SHALAT JUMAT"
}

export interface QuranSequentialRuleConfig {
  enabled: boolean;
  days: number[]; // Default: [1, 2, 3] (Senin, Selasa, Rabu)
  gradePeriods: {
    '10': [number, number]; // Default: [1, 2] (Jam ke-1 & 2)
    '11': [number, number]; // Default: [3, 4] (Jam ke-3 & 4)
    '12': [number, number]; // Default: [5, 6] (Jam ke-5 & 6)
  };
}

export const DEFAULT_QURAN_SEQUENTIAL_RULE: QuranSequentialRuleConfig = {
  enabled: true,
  days: [1, 2, 3], // Senin, Selasa, Rabu
  gradePeriods: {
    '10': [1, 2],
    '11': [3, 4],
    '12': [5, 6],
  },
};

export interface UnplacedAssignmentDetail {
  assignment: Assignment;
  reason: string;
}

export interface PreflightIssue {
  type: 'CLASS_OVERLOAD' | 'TEACHER_OVERLOAD' | 'ORPHAN_DATA';
  severity: 'error' | 'warning';
  entityName: string;
  requestedJP: number;
  availableJP: number;
  message: string;
  assignmentId?: string;
}

export interface PreflightValidationResult {
  valid: boolean;
  maxWeeklySlotsPerClass: number;
  classOverloads: PreflightIssue[];
  teacherOverloads: PreflightIssue[];
  orphanAssignments: PreflightIssue[];
  allIssues: PreflightIssue[];
}

export interface TimetableGenerationResult {
  success: boolean;
  slots: ScheduleSlot[];
  unplacedAssignments: Assignment[];
  unplacedDetails: UnplacedAssignmentDetail[];
  preflight: PreflightValidationResult;
  stats: {
    totalAssignments: number;
    placedAssignments: number;
    totalJpRequested: number;
    totalJpPlaced: number;
    fixedQuranSlotsCount: number;
    globalBlockedSlotsCount: number;
    hardClashes: number;
    softScore: number;
    backtrackSteps: number;
    maxBacktrackLimit: number;
    swapsApplied: number;
  };
}

export const DAY_NUMBER_TO_NAME: Record<number, string> = {
  1: 'SENIN',
  2: 'SELASA',
  3: 'RABU',
  4: 'KAMIS',
  5: 'JUMAT',
  6: 'SABTU',
};

export const DAY_NAME_TO_NUMBER: Record<string, number> = {
  SENIN: 1,
  SELASA: 2,
  RABU: 3,
  KAMIS: 4,
  JUMAT: 5,
  SABTU: 6,
};

export const PERIOD_TIMES: Record<number, string> = {
  1: '07:00 - 07:45',
  2: '07:45 - 08:30',
  3: '08:30 - 09:15',
  4: '09:15 - 10:00',
  5: '10:20 - 11:05',
  6: '11:05 - 11:50',
  7: '12:30 - 13:15',
  8: '13:15 - 14:00',
  9: '14:00 - 14:45',
  10: '14:45 - 15:30',
};

export interface SubjectColorStyle {
  id: string;
  label: string;
  bg: string;
  border: string;
  text: string;
  badge: string;
}

export const SUBJECT_COLORS: SubjectColorStyle[] = [
  { id: 'indigo', label: 'Indigo', bg: 'bg-indigo-50', border: 'border-indigo-200', text: 'text-indigo-800', badge: 'bg-indigo-100 text-indigo-700' },
  { id: 'emerald', label: 'Emerald', bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-800', badge: 'bg-emerald-100 text-emerald-700' },
  { id: 'amber', label: 'Amber', bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-800', badge: 'bg-amber-100 text-amber-700' },
  { id: 'rose', label: 'Rose', bg: 'bg-rose-50', border: 'border-rose-200', text: 'text-rose-800', badge: 'bg-rose-100 text-rose-700' },
  { id: 'sky', label: 'Sky', bg: 'bg-sky-50', border: 'border-sky-200', text: 'text-sky-800', badge: 'bg-sky-100 text-sky-700' },
  { id: 'purple', label: 'Purple', bg: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-800', badge: 'bg-purple-100 text-purple-700' },
  { id: 'teal', label: 'Teal', bg: 'bg-teal-50', border: 'border-teal-200', text: 'text-teal-800', badge: 'bg-teal-100 text-teal-700' },
  { id: 'orange', label: 'Orange', bg: 'bg-orange-50', border: 'border-orange-200', text: 'text-orange-800', badge: 'bg-orange-100 text-orange-700' },
  { id: 'pink', label: 'Pink', bg: 'bg-pink-50', border: 'border-pink-200', text: 'text-pink-800', badge: 'bg-pink-100 text-pink-700' },
];

export function getSubjectColorStyle(subjectName: string, customColorId?: string): SubjectColorStyle {
  if (customColorId) {
    const found = SUBJECT_COLORS.find((c) => c.id === customColorId);
    if (found) return found;
  }
  const upper = (subjectName || '').toUpperCase();
  if (/QUR|TAHFIDZ|TAHSIN|HALAQAH/.test(upper)) {
    return SUBJECT_COLORS[1]; // Emerald for Al-Qur'an
  }
  let hash = 0;
  for (let i = 0; i < upper.length; i++) {
    hash = (hash * 31 + upper.charCodeAt(i)) >>> 0;
  }
  return SUBJECT_COLORS[hash % SUBJECT_COLORS.length];
}

export function detectClassGradeLevel(className: string): '10' | '11' | '12' {
  const s = (className || '').trim().toUpperCase();
  if (/^(12|XII)\b/.test(s) || /\b(KELAS\s*12|KELAS\s*XII|12\s*[A-Z]|XII[-\s])/i.test(s)) {
    return '12';
  }
  if (/^(11|XI)\b/.test(s) || /\b(KELAS\s*11|KELAS\s*XI|11\s*[A-Z]|XI[-\s])/i.test(s)) {
    return '11';
  }
  return '10';
}

export const DEFAULT_DAY_LIMITS: DayPeriodLimitMap = {
  1: 8, // Senin 8 JP
  2: 8, // Selasa 8 JP
  3: 8, // Rabu 8 JP
  4: 8, // Kamis 8 JP
  5: 6, // Jumat 6 JP
  6: 7, // Sabtu 7 JP
};

const HEAVY_SUBJECT_KEYWORDS = [
  'MATEMATIKA',
  'FISIKA',
  'KIMIA',
  'BIOLOGI',
  'BAHASA ARAB',
  'QUR',
  'TAHFIDZ',
  'TAHSIN',
  'HALAQAH',
  'INFORMATIKA',
  'EKONOMI',
];

export function isHeavySubject(subjectId: string): boolean {
  const upper = (subjectId || '').toUpperCase();
  return HEAVY_SUBJECT_KEYWORDS.some((kw) => upper.includes(kw));
}

export function parseJpRangeToPeriods(jamKe: string): number[] {
  const raw = String(jamKe || '').trim();
  if (!raw) return [1];
  const nums = raw.match(/\d+/g)?.map(Number).filter((n) => n >= 1 && n <= 16) || [];
  if (nums.length === 0) return [1];
  if (nums.length === 1) return [nums[0]];
  const start = Math.min(...nums);
  const end = Math.max(...nums);
  const out: number[] = [];
  for (let p = start; p <= end; p++) {
    out.push(p);
  }
  return out;
}

/**
 * Layer 1: Logika Validasi Kapasitas & Data Master (Pre-Flight Check)
 * - Cek Kapasitas Kelas (total JP mapel + slot tetap tidak melebihi slot mingguan tersedia)
 * - Cek Kapasitas Guru (total JP mengajar tidak melebihi sisa slot ketersediaan setelah dikurangi jam libur)
 * - Relasi Data / Referential Integrity (mendeteksi orphan assignments jika guru/kelas/mapel tidak terdaftar)
 */
export function validateTimetablePreflight(params: {
  assignments: Assignment[];
  days: number[];
  periodsPerDayOrMap: number | DayPeriodLimitMap;
  constraints: TeacherConstraint[];
  quranSequentialRule?: QuranSequentialRuleConfig;
  globalBlockedSlots?: GlobalBlockedSlot[];
  knownClasses?: string[];
  knownTeachers?: string[];
  knownSubjects?: string[];
}): PreflightValidationResult {
  const {
    assignments,
    days,
    periodsPerDayOrMap,
    constraints,
    quranSequentialRule = DEFAULT_QURAN_SEQUENTIAL_RULE,
    globalBlockedSlots = [],
    knownClasses,
    knownTeachers,
    knownSubjects,
  } = params;

  const getMaxP = (day: number): number =>
    typeof periodsPerDayOrMap === 'number' ? periodsPerDayOrMap : periodsPerDayOrMap[day] ?? 8;

  const activeBlocked = globalBlockedSlots.filter(
    (b) => days.includes(b.day) && b.period >= 1 && b.period <= getMaxP(b.day),
  );
  const blockedKeySet = new Set(activeBlocked.map((b) => `${b.day}-${b.period}`));

  const rawWeeklySlots = days.reduce((sum, d) => sum + getMaxP(d), 0);
  const maxWeeklySlotsPerClass = Math.max(0, rawWeeklySlots - blockedKeySet.size);

  const classOverloads: PreflightIssue[] = [];
  const teacherOverloads: PreflightIssue[] = [];
  const orphanAssignments: PreflightIssue[] = [];

  const knownClassSet = knownClasses ? new Set(knownClasses.map((c) => c.trim().toUpperCase())) : null;
  const knownTeacherSet = knownTeachers ? new Set(knownTeachers.map((t) => t.trim().toUpperCase())) : null;
  const knownSubjectSet = knownSubjects ? new Set(knownSubjects.map((s) => s.trim().toUpperCase())) : null;

  // 1. Referential Integrity (Orphan Data Check)
  for (const a of assignments) {
    const cKey = (a.classId || '').trim().toUpperCase();
    const tKey = (a.teacherId || '').trim().toUpperCase();
    const sKey = (a.subjectId || '').trim().toUpperCase();

    const missingParts: string[] = [];
    if (!cKey || (knownClassSet && !knownClassSet.has(cKey))) missingParts.push(`Kelas "${cKey || '-'}"`);
    if (!tKey || (knownTeacherSet && !knownTeacherSet.has(tKey))) missingParts.push(`Guru "${tKey || '-'}"`);
    if (!sKey || (knownSubjectSet && !knownSubjectSet.has(sKey))) missingParts.push(`Mapel "${sKey || '-'}"`);

    if (missingParts.length > 0) {
      orphanAssignments.push({
        type: 'ORPHAN_DATA',
        severity: 'warning',
        entityName: `${sKey} (${cKey})`,
        requestedJP: a.duration * (a.freq || 1),
        availableJP: 0,
        assignmentId: a.id,
        message: `Tugas "${sKey}" di kelas "${cKey}" oleh "${tKey}" merujuk ke data master yang telah dihapus (${missingParts.join(', ')}).`,
      });
    }
  }

  // 2. Class Capacity Check
  const classJpMap = new Map<string, number>();
  const classHasExplicitQuran = new Set<string>();

  for (const a of assignments) {
    const cKey = a.classId.trim().toUpperCase();
    const jp = a.duration * (a.freq || 1);
    const isQ = a.kategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(a.subjectId);
    if (isQ) classHasExplicitQuran.add(cKey);
    classJpMap.set(cKey, (classJpMap.get(cKey) || 0) + jp);
  }

  if (quranSequentialRule.enabled) {
    const activeQuranDays = quranSequentialRule.days.filter((d) => days.includes(d));
    const fixedQuranJpPerClass = activeQuranDays.length * 2;
    const allClassKeys = new Set<string>([
      ...(knownClassSet ? Array.from(knownClassSet) : []),
      ...Array.from(classJpMap.keys()),
    ]);
    for (const cKey of allClassKeys) {
      if (!classHasExplicitQuran.has(cKey) && (classJpMap.get(cKey) || 0) > 0) {
        classJpMap.set(cKey, (classJpMap.get(cKey) || 0) + fixedQuranJpPerClass);
      }
    }
  }

  for (const [cKey, reqJp] of classJpMap.entries()) {
    if (reqJp > maxWeeklySlotsPerClass) {
      classOverloads.push({
        type: 'CLASS_OVERLOAD',
        severity: 'error',
        entityName: cKey,
        requestedJP: reqJp,
        availableJP: maxWeeklySlotsPerClass,
        message: `Kapasitas Kelas ${cKey} melebihi batas: beban ${reqJp} JP > maksimal ${maxWeeklySlotsPerClass} JP slot tersedia (kelebihan ${reqJp - maxWeeklySlotsPerClass} JP).`,
      });
    }
  }

  // 3. Teacher Capacity Check
  const teacherJpMap = new Map<string, number>();
  for (const a of assignments) {
    const tKey = a.teacherId.trim().toUpperCase();
    const jp = a.duration * (a.freq || 1);
    teacherJpMap.set(tKey, (teacherJpMap.get(tKey) || 0) + jp);
  }

  const unavailByTeacher = new Map<string, Set<string>>();
  for (const c of constraints) {
    const tKey = c.teacherId.trim().toUpperCase();
    const set = unavailByTeacher.get(tKey) || new Set<string>();
    c.unavailableSlots.forEach((s) => {
      const [dStr, pStr] = s.split('-');
      const d = Number(dStr);
      const p = Number(pStr);
      if (days.includes(d) && p >= 1 && p <= getMaxP(d) && !blockedKeySet.has(`${d}-${p}`)) {
        set.add(`${d}-${p}`);
      }
    });
    unavailByTeacher.set(tKey, set);
  }

  for (const [tKey, reqJp] of teacherJpMap.entries()) {
    const unavailCount = unavailByTeacher.get(tKey)?.size || 0;
    const availForTeacher = Math.max(0, maxWeeklySlotsPerClass - unavailCount);
    if (reqJp > availForTeacher) {
      teacherOverloads.push({
        type: 'TEACHER_OVERLOAD',
        severity: 'error',
        entityName: tKey,
        requestedJP: reqJp,
        availableJP: availForTeacher,
        message: `Kapasitas Guru ${tKey} tidak cukup: beban mengajar ${reqJp} JP > sisa ketersediaan ${availForTeacher} JP (${unavailCount} slot diblokir libur/izin).`,
      });
    }
  }

  const allIssues = [...classOverloads, ...teacherOverloads, ...orphanAssignments];
  return {
    valid: classOverloads.length === 0 && teacherOverloads.length === 0,
    maxWeeklySlotsPerClass,
    classOverloads,
    teacherOverloads,
    orphanAssignments,
    allIssues,
  };
}

/**
 * Layer 2: Logika Pemecahan Blok JP (Chunking)
 * Expands assignments by frequency (`freq`) and splits blocks >= 4 JP into 2+2 when `splitFourJp` is enabled.
 */
export function normalizeAndSplitAssignments(
  assignments: Assignment[],
  splitFourJp = true,
): Assignment[] {
  const result: Assignment[] = [];
  for (const a of assignments) {
    const freq = Math.max(1, Math.min(6, Math.round(Number(a.freq) || 1)));
    const cleanDuration = Math.max(1, Math.min(8, Math.round(Number(a.duration) || 2)));
    for (let f = 1; f <= freq; f++) {
      const baseId = freq > 1 ? `${a.id}_F${f}` : a.id;
      if (splitFourJp && cleanDuration >= 4) {
        let remaining = cleanDuration;
        let part = 1;
        while (remaining > 0) {
          const chunk = remaining >= 4 ? 2 : remaining === 3 ? 2 : remaining;
          result.push({
            ...a,
            id: `${baseId}_P${part}`,
            duration: chunk,
            freq: 1,
          });
          remaining -= chunk;
          part++;
        }
      } else {
        result.push({
          ...a,
          id: baseId,
          duration: cleanDuration,
          freq: 1,
        });
      }
    }
  }
  return result;
}

/**
 * Layer 3: Logika Slot Terkunci & Jam Khusus (Time Blocking)
 * Builds the locked KBM Al-Qur'an slots for Senin, Selasa, Rabu sequentially by Grade Level:
 * - Tingkat 10 (Kelas 10 / X): Jam ke-1 & 2
 * - Tingkat 11 (Kelas 11 / XI): Jam ke-3 & 4
 * - Tingkat 12 (Kelas 12 / XII): Jam ke-5 & 6
 *
 * Places fixed slots both for each Academic Class (Rombel) AND for any Al-Qur'an assignments/teachers.
 */
export function buildFixedQuranSequentialSlots(params: {
  rule: QuranSequentialRuleConfig;
  allClasses: string[];
  assignments: Assignment[];
  existingSlots?: ScheduleSlot[];
  scopeGender?: Gender | 'Semua';
}): ScheduleSlot[] {
  const { rule, allClasses, assignments, existingSlots = [], scopeGender = 'Semua' } = params;
  if (!rule.enabled) return [];

  const fixedSlots: ScheduleSlot[] = [];
  const seenKey = new Set<string>(); // "classId|day|period"

  // Map any existing Al-Qur'an assignment or slot by classId so we use the assigned Pengampu Al-Qur'an if present
  const quranTeacherByClass = new Map<string, { teacherId: string; subjectId: string; gender: Gender }>();

  for (const a of assignments) {
    if (a.kategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(a.subjectId)) {
      const cKey = a.classId.trim().toUpperCase();
      if (!quranTeacherByClass.has(cKey)) {
        quranTeacherByClass.set(cKey, {
          teacherId: a.teacherId.trim().toUpperCase(),
          subjectId: a.subjectId.trim().toUpperCase() || "KBM AL-QUR'AN",
          gender: a.gender,
        });
      }
    }
  }

  for (const s of existingSlots) {
    if (s.kategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(s.subjectId)) {
      const cKey = s.classId.trim().toUpperCase();
      if (!quranTeacherByClass.has(cKey)) {
        quranTeacherByClass.set(cKey, {
          teacherId: s.teacherId.trim().toUpperCase(),
          subjectId: s.subjectId.trim().toUpperCase() || "KBM AL-QUR'AN",
          gender: s.gender,
        });
      }
    }
  }

  // Lock every Academic Class on Senin, Selasa, Rabu at its grade's sequential periods (10 -> 1-2, 11 -> 3-4, 12 -> 5-6)
  const targetClasses = new Set<string>();
  allClasses.forEach((c) => {
    const upper = c.trim().toUpperCase();
    if (upper) targetClasses.add(upper);
  });
  assignments.forEach((a) => {
    const upper = a.classId.trim().toUpperCase();
    if (upper) targetClasses.add(upper);
  });

  for (const cls of Array.from(targetClasses)) {
    const inferredGender: Gender = /\b(PUTRI|AKHWAT|BANAT)\b/i.test(cls)
      ? 'Putri'
      : scopeGender === 'Putri'
      ? 'Putri'
      : 'Putra';
    if (scopeGender !== 'Semua' && inferredGender !== scopeGender) continue;

    const grade = detectClassGradeLevel(cls);
    const [pStart, pEnd] = rule.gradePeriods[grade] || [1, 2];
    const mappedQuran = quranTeacherByClass.get(cls);
    const teacherName = mappedQuran?.teacherId || `TIM AL-QUR'AN TINGKAT ${grade}`;
    const subjectName = mappedQuran?.subjectId || `KBM AL-QUR'AN (TINGKAT ${grade})`;

    for (const day of rule.days) {
      for (let p = pStart; p <= pEnd; p++) {
        const key = `${cls}|${day}|${p}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        fixedSlots.push({
          day,
          period: p,
          classId: cls,
          teacherId: teacherName,
          subjectId: subjectName,
          gender: mappedQuran?.gender || inferredGender,
          kategori: 'Al-Quran',
          assignmentId: `FIXED_QURAN_${cls}_D${day}`,
          isFixedQuran: true,
        });
      }
    }
  }

  return fixedSlots;
}

/**
 * Core Engine: Heuristic Backtracking with MRV (Minimum Remaining Values) + 7-Layer SmartTimetable Logic:
 * 1. Pre-flight capacity & referential integrity validation
 * 2. Block chunking (split >= 4 JP into 2+2) & anti-duplicate subject on same day
 * 3. Fixed Sequential KBM Al-Qur'an (Sen-Rab: Kls 10 JP 1-2, Kls 11 JP 3-4, Kls 12 JP 5-6) + Global Blocked Slots + Teacher Unavailability Matrix
 * 4. Anti-Hang safeguard (MAX_BACKTRACK_STEPS = 50,000), detailed Unplaced Task reason diagnosis, & Randomized Tie-Breaking for schedule variation
 */
export function generateTimetable(
  rawAssignments: Assignment[],
  days: number[],
  periodsPerDayOrMap: number | DayPeriodLimitMap,
  constraints: TeacherConstraint[],
  options?: {
    splitFourJp?: boolean;
    preventSameDayDuplicateSubject?: boolean;
    prioritizeMorningHeavy?: boolean;
    optimizeLocalSearch?: boolean;
    randomizeTieBreaking?: boolean;
    breakAfterPeriod?: number;
    maxBacktrackLimit?: number;
    quranSequentialRule?: QuranSequentialRuleConfig;
    globalBlockedSlots?: GlobalBlockedSlot[];
    allClasses?: string[];
    knownTeachers?: string[];
    knownSubjects?: string[];
    scopeGender?: Gender | 'Semua';
  },
): TimetableGenerationResult {
  const splitFourJp = options?.splitFourJp ?? true;
  const preventSameDayDuplicate = options?.preventSameDayDuplicateSubject ?? true;
  const prioritizeMorningHeavy = options?.prioritizeMorningHeavy ?? true;
  const optimizeLocalSearch = options?.optimizeLocalSearch ?? true;
  const randomizeTieBreaking = options?.randomizeTieBreaking ?? true;
  const breakAfterPeriod = options?.breakAfterPeriod ?? 4;
  const MAX_BACKTRACK_STEPS = options?.maxBacktrackLimit ?? 50000;
  const quranRule = options?.quranSequentialRule ?? DEFAULT_QURAN_SEQUENTIAL_RULE;
  const globalBlockedSlots = options?.globalBlockedSlots ?? [];

  // Layer 1: Run pre-flight check & filter out any broken orphan records with empty fields
  const preflight = validateTimetablePreflight({
    assignments: rawAssignments,
    days,
    periodsPerDayOrMap,
    constraints,
    quranSequentialRule: quranRule,
    globalBlockedSlots,
    knownClasses: options?.allClasses,
    knownTeachers: options?.knownTeachers,
    knownSubjects: options?.knownSubjects,
  });

  const validRawAssignments = rawAssignments.filter(
    (a) => Boolean(a.classId?.trim() && a.teacherId?.trim() && a.subjectId?.trim()),
  );

  // Separate Al-Qur'an assignments if fixed rule is active so we don't duplicate them on random days
  const nonFixedAssignments = quranRule.enabled
    ? validRawAssignments.filter(
        (a) => a.kategori !== 'Al-Quran' && !/^(KBM AL-QUR'AN|HALAQAH AL-QUR'AN|AL-QUR'AN)/i.test(a.subjectId),
      )
    : validRawAssignments;

  const assignments = normalizeAndSplitAssignments(nonFixedAssignments, splitFourJp);
  const schedule: ScheduleSlot[] = [];

  const getMaxPeriodForDay = (day: number): number => {
    if (typeof periodsPerDayOrMap === 'number') return periodsPerDayOrMap;
    return periodsPerDayOrMap[day] ?? 8;
  };

  // O(1) lookup structures for Hard Constraints
  const teacherBusy = new Set<string>(); // "teacherId-day-period"
  const classBusy = new Set<string>(); // "classId-day-period"
  const lockedSlotKeys = new Set<string>(); // "classId-day-period"
  const globalBlockedKeys = new Set<string>(); // "day-period"
  const classSubjectDayCount = new Map<string, number>(); // "classId|subjectId|day" -> count
  const unavailableMap = new Map<string, Set<string>>();

  for (const gb of globalBlockedSlots) {
    if (days.includes(gb.day) && gb.period >= 1 && gb.period <= getMaxPeriodForDay(gb.day)) {
      globalBlockedKeys.add(`${gb.day}-${gb.period}`);
    }
  }

  constraints.forEach((c) => {
    const key = c.teacherId.trim().toUpperCase();
    const existing = unavailableMap.get(key) || new Set<string>();
    c.unavailableSlots.forEach((s) => existing.add(s.trim()));
    unavailableMap.set(key, existing);
  });

  // Pre-seed Fixed KBM Al-Qur'an Sequential Slots (Senin, Selasa, Rabu: Kelas 10 JP 1-2, Kelas 11 JP 3-4, Kelas 12 JP 5-6)
  const fixedQuranSlots = quranRule.enabled
    ? buildFixedQuranSequentialSlots({
        rule: quranRule,
        allClasses: options?.allClasses || Array.from(new Set(validRawAssignments.map((a) => a.classId))),
        assignments: validRawAssignments,
        scopeGender: options?.scopeGender || 'Semua',
      })
    : [];

  const seedFixedSlots = () => {
    for (const fs of fixedQuranSlots) {
      const cKey = fs.classId.trim().toUpperCase();
      const tKey = fs.teacherId.trim().toUpperCase();
      classBusy.add(`${cKey}-${fs.day}-${fs.period}`);
      lockedSlotKeys.add(`${cKey}-${fs.day}-${fs.period}`);
      if (!tKey.startsWith('TIM AL-QUR')) {
        teacherBusy.add(`${tKey}-${fs.day}-${fs.period}`);
      }
      schedule.push({ ...fs });
    }
  };

  seedFixedSlots();

  // Compute total teacher load for MRV heuristic
  const teacherTotalLoad = new Map<string, number>();
  for (const a of assignments) {
    const tKey = a.teacherId.trim().toUpperCase();
    teacherTotalLoad.set(tKey, (teacherTotalLoad.get(tKey) || 0) + a.duration);
  }

  // Heuristik MRV: Urutkan tugas dengan durasi terbesar, guru paling banyak batasan + beban JP, dan mapel berat lebih dulu
  const sortedAssignments = [...assignments].sort((a, b) => {
    if (b.duration !== a.duration) return b.duration - a.duration;
    const tA = a.teacherId.trim().toUpperCase();
    const tB = b.teacherId.trim().toUpperCase();
    const scoreA = (unavailableMap.get(tA)?.size || 0) * 2 + (teacherTotalLoad.get(tA) || 0);
    const scoreB = (unavailableMap.get(tB)?.size || 0) * 2 + (teacherTotalLoad.get(tB) || 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    const heavyA = isHeavySubject(a.subjectId) ? 1 : 0;
    const heavyB = isHeavySubject(b.subjectId) ? 1 : 0;
    if (heavyB !== heavyA) return heavyB - heavyA;
    if (randomizeTieBreaking) return Math.random() - 0.5;
    return a.classId.localeCompare(b.classId);
  });

  function crossesBreak(startPeriod: number, duration: number): boolean {
    if (!breakAfterPeriod || breakAfterPeriod <= 0) return false;
    const endPeriod = startPeriod + duration - 1;
    return startPeriod <= breakAfterPeriod && endPeriod > breakAfterPeriod;
  }

  function isValid(
    task: Assignment,
    day: number,
    startPeriod: number,
    allowSameDayRepeat: boolean,
    allowCrossBreak = false,
  ): boolean {
    const maxPeriod = getMaxPeriodForDay(day);
    if (startPeriod + task.duration - 1 > maxPeriod) return false;
    if (!allowCrossBreak && crossesBreak(startPeriod, task.duration)) return false;

    const tKey = task.teacherId.trim().toUpperCase();
    const cKey = task.classId.trim().toUpperCase();
    const sKey = task.subjectId.trim().toUpperCase();
    const teacherUnavail = unavailableMap.get(tKey);

    if (preventSameDayDuplicate && !allowSameDayRepeat) {
      const sameDayUsed = classSubjectDayCount.get(`${cKey}|${sKey}|${day}`) || 0;
      if (sameDayUsed > 0) return false;
    }

    for (let i = 0; i < task.duration; i++) {
      const p = startPeriod + i;
      if (globalBlockedKeys.has(`${day}-${p}`)) return false;
      if (teacherBusy.has(`${tKey}-${day}-${p}`)) return false;
      if (classBusy.has(`${cKey}-${day}-${p}`)) return false;
      if (teacherUnavail?.has(`${day}-${p}`)) return false;
    }
    return true;
  }

  // Score candidate slot for soft constraints (lower cost = better slot)
  // Includes controlled random jitter (0..1.5) when randomizeTieBreaking is active so Re-Generate yields varied schedules
  function candidateSoftCost(task: Assignment, day: number, startPeriod: number): number {
    let cost = 0;
    const tKey = task.teacherId.trim().toUpperCase();
    const cKey = task.classId.trim().toUpperCase();
    const heavy = isHeavySubject(task.subjectId);

    // 1. Prioritize morning slots for heavy subjects
    if (prioritizeMorningHeavy && heavy) {
      cost += (startPeriod - 1) * 4;
    } else if (!heavy && startPeriod <= 2) {
      cost += 2;
    }

    // 2. Spread class load evenly across days
    let classLoadOnDay = 0;
    let teacherLoadOnDay = 0;
    let minTeacherPeriod = 99;
    let maxTeacherPeriod = 0;
    const maxP = getMaxPeriodForDay(day);
    for (let p = 1; p <= maxP; p++) {
      if (classBusy.has(`${cKey}-${day}-${p}`)) classLoadOnDay++;
      if (teacherBusy.has(`${tKey}-${day}-${p}`)) {
        teacherLoadOnDay++;
        if (p < minTeacherPeriod) minTeacherPeriod = p;
        if (p > maxTeacherPeriod) maxTeacherPeriod = p;
      }
    }
    cost += classLoadOnDay * 2;

    // 3. Minimize teacher idle gap (jeda kosong terlalu lama di hari yang sama)
    if (teacherLoadOnDay > 0) {
      const endPeriod = startPeriod + task.duration - 1;
      const gapBefore = startPeriod > maxTeacherPeriod ? startPeriod - maxTeacherPeriod - 1 : 0;
      const gapAfter = endPeriod < minTeacherPeriod ? minTeacherPeriod - endPeriod - 1 : 0;
      const gap = Math.max(gapBefore, gapAfter);
      if (gap >= 3) cost += gap * 3;
      else if (gap === 0) cost += 1;
    }

    if (randomizeTieBreaking) {
      cost += Math.random() * 2.5;
    }

    return cost;
  }

  function placeTask(task: Assignment, day: number, startPeriod: number) {
    const tKey = task.teacherId.trim().toUpperCase();
    const cKey = task.classId.trim().toUpperCase();
    const sKey = task.subjectId.trim().toUpperCase();
    const csKey = `${cKey}|${sKey}|${day}`;
    classSubjectDayCount.set(csKey, (classSubjectDayCount.get(csKey) || 0) + 1);

    for (let i = 0; i < task.duration; i++) {
      const currentP = startPeriod + i;
      teacherBusy.add(`${tKey}-${day}-${currentP}`);
      classBusy.add(`${cKey}-${day}-${currentP}`);
      schedule.push({
        day,
        period: currentP,
        classId: task.classId,
        teacherId: task.teacherId,
        subjectId: task.subjectId,
        gender: task.gender,
        kategori: task.kategori,
        assignmentId: task.id,
      });
    }
  }

  function removeTask(task: Assignment, day: number, startPeriod: number) {
    const tKey = task.teacherId.trim().toUpperCase();
    const cKey = task.classId.trim().toUpperCase();
    const sKey = task.subjectId.trim().toUpperCase();
    const csKey = `${cKey}|${sKey}|${day}`;
    const prev = classSubjectDayCount.get(csKey) || 0;
    if (prev <= 1) classSubjectDayCount.delete(csKey);
    else classSubjectDayCount.set(csKey, prev - 1);

    for (let i = 0; i < task.duration; i++) {
      const currentP = startPeriod + i;
      teacherBusy.delete(`${tKey}-${day}-${currentP}`);
      classBusy.delete(`${cKey}-${day}-${currentP}`);
      schedule.pop();
    }
  }

  //Diagnose exact reason why a task could not be placed
  function diagnoseUnplacedReason(task: Assignment): string {
    const tKey = task.teacherId.trim().toUpperCase();
    const cKey = task.classId.trim().toUpperCase();
    const unavail = unavailableMap.get(tKey);
    const unavailCount = unavail?.size || 0;

    let freeClassSlots = 0;
    let freeTeacherSlots = 0;
    let simultaneousFreeSingleSlots = 0;

    for (const d of days) {
      const maxP = getMaxPeriodForDay(d);
      for (let p = 1; p <= maxP; p++) {
        if (globalBlockedKeys.has(`${d}-${p}`)) continue;
        const cFree = !classBusy.has(`${cKey}-${d}-${p}`);
        const tFree = !teacherBusy.has(`${tKey}-${d}-${p}`) && !unavail?.has(`${d}-${p}`);
        if (cFree) freeClassSlots++;
        if (tFree) freeTeacherSlots++;
        if (cFree && tFree) simultaneousFreeSingleSlots++;
      }
    }

    if (freeClassSlots < task.duration) {
      return `Slot kelas ${cKey} sudah penuh (tersisa ${freeClassSlots} JP kosong, butuh ${task.duration} JP).`;
    }
    if (freeTeacherSlots < task.duration) {
      return `Guru ${tKey} kehabisan jam tersedia (tersisa ${freeTeacherSlots} JP kosong, ${unavailCount} slot diblokir libur).`;
    }
    if (simultaneousFreeSingleSlots < task.duration) {
      return `Tidak ada jam kosong yang cocok bersamaan antara Kelas ${cKey} dan Guru ${tKey} (${unavailCount} slot libur guru).`;
    }
    return `Tersedia ${simultaneousFreeSingleSlots} slot kosong terpisah, namun tidak ada ${task.duration} JP berturut-turut dalam 1 hari tanpa terpotong jam istirahat/jadwal tetap.`;
  }

  let backtrackSteps = 0;

  function backtrack(index: number): boolean {
    if (index === sortedAssignments.length) return true;
    if (backtrackSteps > MAX_BACKTRACK_STEPS) return false;

    const task = sortedAssignments[index];

    const candidates: Array<{ day: number; period: number; cost: number }> = [];
    for (const day of days) {
      const maxP = getMaxPeriodForDay(day);
      for (let p = 1; p <= maxP; p++) {
        if (isValid(task, day, p, false)) {
          candidates.push({ day, period: p, cost: candidateSoftCost(task, day, p) });
        }
      }
    }

    if (candidates.length === 0) {
      for (const day of days) {
        const maxP = getMaxPeriodForDay(day);
        for (let p = 1; p <= maxP; p++) {
          if (isValid(task, day, p, true)) {
            candidates.push({ day, period: p, cost: candidateSoftCost(task, day, p) + 25 });
          }
        }
      }
    }

    candidates.sort((a, b) => a.cost - b.cost);

    for (const cand of candidates) {
      placeTask(task, cand.day, cand.period);
      if (backtrack(index + 1)) return true;
      backtrackSteps++;
      removeTask(task, cand.day, cand.period);
      if (backtrackSteps > MAX_BACKTRACK_STEPS) break;
    }

    return false;
  }

  const exactSuccess = backtrack(0);
  const unplacedAssignments: Assignment[] = [];
  const unplacedDetails: UnplacedAssignmentDetail[] = [];

  // Fallback greedy placement if strict backtracking hit step ceiling due to over-constrained class/teacher
  if (!exactSuccess) {
    schedule.length = 0;
    teacherBusy.clear();
    classBusy.clear();
    lockedSlotKeys.clear();
    classSubjectDayCount.clear();
    seedFixedSlots();

    for (const task of sortedAssignments) {
      const candidates: Array<{ day: number; period: number; cost: number }> = [];
      for (const day of days) {
        const maxP = getMaxPeriodForDay(day);
        for (let p = 1; p <= maxP; p++) {
          if (isValid(task, day, p, false, false)) {
            candidates.push({ day, period: p, cost: candidateSoftCost(task, day, p) });
          }
        }
      }
      if (candidates.length === 0) {
        for (const day of days) {
          const maxP = getMaxPeriodForDay(day);
          for (let p = 1; p <= maxP; p++) {
            if (isValid(task, day, p, true, true)) {
              candidates.push({ day, period: p, cost: candidateSoftCost(task, day, p) + 25 });
            }
          }
        }
      }
      if (candidates.length > 0) {
        candidates.sort((a, b) => a.cost - b.cost);
        placeTask(task, candidates[0].day, candidates[0].period);
      } else {
        unplacedAssignments.push(task);
        unplacedDetails.push({
          assignment: task,
          reason: diagnoseUnplacedReason(task),
        });
      }
    }
  }

  // Optional Step 4: Local Search Swapping to improve Soft Constraint score (never swaps fixed KBM Al-Qur'an slots)
  let swapsApplied = 0;
  if (optimizeLocalSearch && schedule.length > 1) {
    const classes = Array.from(new Set(schedule.map((s) => s.classId)));
    for (const cls of classes) {
      for (const day of days) {
        const daySlots = schedule
          .filter((s) => s.classId === cls && s.day === day && !s.isFixedQuran)
          .sort((a, b) => a.period - b.period);
        for (let i = 0; i < daySlots.length; i++) {
          for (let j = i + 1; j < daySlots.length; j++) {
            const early = daySlots[i];
            const late = daySlots[j];
            if (early.period >= late.period) continue;
            if (early.isFixedQuran || late.isFixedQuran) continue;
            if (!isHeavySubject(late.subjectId) || isHeavySubject(early.subjectId)) continue;
            const earlyCount = daySlots.filter((s) => s.assignmentId === early.assignmentId).length;
            const lateCount = daySlots.filter((s) => s.assignmentId === late.assignmentId).length;
            if (earlyCount !== 1 || lateCount !== 1) continue;

            const tEarly = early.teacherId.trim().toUpperCase();
            const tLate = late.teacherId.trim().toUpperCase();
            const earlyUnavail = unavailableMap.get(tEarly);
            const lateUnavail = unavailableMap.get(tLate);

            const canLateTakeEarly =
              !teacherBusy.has(`${tLate}-${day}-${early.period}`) &&
              !lateUnavail?.has(`${day}-${early.period}`);
            const canEarlyTakeLate =
              !teacherBusy.has(`${tEarly}-${day}-${late.period}`) &&
              !earlyUnavail?.has(`${day}-${late.period}`);

            if (canLateTakeEarly && canEarlyTakeLate) {
              teacherBusy.delete(`${tEarly}-${day}-${early.period}`);
              teacherBusy.delete(`${tLate}-${day}-${late.period}`);
              teacherBusy.add(`${tEarly}-${day}-${late.period}`);
              teacherBusy.add(`${tLate}-${day}-${early.period}`);
              const tmpPeriod = early.period;
              early.period = late.period;
              late.period = tmpPeriod;
              swapsApplied++;
            }
          }
        }
      }
    }
  }

  const audit = auditTimetableSlots(schedule);
  const totalJpRequested =
    sortedAssignments.reduce((acc, a) => acc + a.duration, 0) + fixedQuranSlots.length;

  return {
    success: unplacedAssignments.length === 0 && audit.hardClashes === 0,
    slots: schedule,
    unplacedAssignments,
    unplacedDetails,
    preflight,
    stats: {
      totalAssignments: sortedAssignments.length,
      placedAssignments: sortedAssignments.length - unplacedAssignments.length,
      totalJpRequested,
      totalJpPlaced: schedule.length,
      fixedQuranSlotsCount: fixedQuranSlots.length,
      globalBlockedSlotsCount: globalBlockedKeys.size,
      hardClashes: audit.hardClashes,
      softScore: audit.softScore,
      backtrackSteps,
      maxBacktrackLimit: MAX_BACKTRACK_STEPS,
      swapsApplied,
    },
  };
}

/**
 * Audits a ScheduleSlot array for hard clashes (teacher / class double-booking) and soft constraint quality score (0-100).
 */
export function auditTimetableSlots(slots: ScheduleSlot[]): {
  hardClashes: number;
  clashMessages: string[];
  softScore: number;
} {
  const teacherMap = new Map<string, ScheduleSlot>();
  const classMap = new Map<string, ScheduleSlot>();
  const clashMessages: string[] = [];
  let hardClashes = 0;
  let heavyMorningHits = 0;
  let heavyTotal = 0;

  for (const s of slots) {
    const tKey = `${s.teacherId.trim().toUpperCase()}-${s.day}-${s.period}`;
    const cKey = `${s.classId.trim().toUpperCase()}-${s.day}-${s.period}`;

    const prevT = teacherMap.get(tKey);
    if (prevT && prevT.classId.toUpperCase() !== s.classId.toUpperCase()) {
      hardClashes++;
      if (clashMessages.length < 15) {
        clashMessages.push(
          `Bentrok Guru (${DAY_NUMBER_TO_NAME[s.day]} Jam ke-${s.period}): ${s.teacherId} terjadwal di ${prevT.classId} dan ${s.classId}.`
        );
      }
    } else {
      teacherMap.set(tKey, s);
    }

    const prevC = classMap.get(cKey);
    if (
      prevC &&
      (prevC.teacherId.toUpperCase() !== s.teacherId.toUpperCase() ||
        prevC.subjectId.toUpperCase() !== s.subjectId.toUpperCase())
    ) {
      hardClashes++;
      if (clashMessages.length < 15) {
        clashMessages.push(
          `Bentrok Kelas (${DAY_NUMBER_TO_NAME[s.day]} Jam ke-${s.period}): ${s.classId} memiliki 2 mapel (${prevC.subjectId} & ${s.subjectId}).`
        );
      }
    } else {
      classMap.set(cKey, s);
    }

    if (isHeavySubject(s.subjectId)) {
      heavyTotal++;
      if (s.period <= 4) heavyMorningHits++;
    }
  }

  const morningRatio = heavyTotal > 0 ? heavyMorningHits / heavyTotal : 1;
  const softScore = Math.max(0, Math.min(100, Math.round(78 + morningRatio * 22 - hardClashes * 15)));

  return { hardClashes, clashMessages, softScore };
}

/**
 * Extracts Assignment list (Teaching Load: Class + Teacher + Subject + Duration JP) from existing ScheduleItem[]
 */
export function extractAssignmentsFromSchedules(
  schedules: ScheduleItem[],
  filter?: {
    gender?: Gender | 'Semua';
    kategori?: 'Akademik' | 'Al-Quran' | 'Semua';
  },
): Assignment[] {
  const filtered = schedules.filter((sc) => {
    if (filter?.gender && filter.gender !== 'Semua' && sc.gender !== filter.gender) return false;
    const kat = sc.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik';
    if (filter?.kategori && filter.kategori !== 'Semua' && kat !== filter.kategori) return false;
    return Boolean(sc.guru && sc.kelas && sc.mapel);
  });

  // Group identical (classId, teacherId, subjectId, duration, gender, kategori) across different days into freq
  const grouped = new Map<string, Assignment>();
  filtered.forEach((sc, idx) => {
    const periods = parseJpRangeToPeriods(sc.jamKe);
    const duration = Math.max(1, periods.length);
    const classId = sc.kelas.trim().toUpperCase();
    const teacherId = sc.guru.trim().toUpperCase();
    const subjectId = sc.mapel.trim().toUpperCase();
    const gender: Gender = sc.gender === 'Putri' ? 'Putri' : 'Putra';
    const kategori: 'Akademik' | 'Al-Quran' = sc.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik';
    const key = `${classId}|${teacherId}|${subjectId}|${duration}|${gender}|${kategori}`;

    const existing = grouped.get(key);
    if (existing) {
      existing.freq = (existing.freq || 1) + 1;
    } else {
      grouped.set(key, {
        id: `ASG_${idx + 1}_${Date.now().toString(36)}`,
        classId,
        teacherId,
        subjectId,
        duration,
        freq: 1,
        gender,
        kategori,
      });
    }
  });

  return Array.from(grouped.values());
}

/**
 * Expands SIM PINTAR ScheduleItem[] into per-period ScheduleSlot[] for matrix visualization & drag-and-drop editing
 */
export function expandScheduleItemsToSlots(
  schedules: ScheduleItem[],
  filter?: {
    gender?: Gender | 'Semua';
    kategori?: 'Akademik' | 'Al-Quran' | 'Semua';
  },
): ScheduleSlot[] {
  const slots: ScheduleSlot[] = [];
  for (const sc of schedules) {
    if (filter?.gender && filter.gender !== 'Semua' && sc.gender !== filter.gender) continue;
    const kat: 'Akademik' | 'Al-Quran' = sc.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik';
    if (filter?.kategori && filter.kategori !== 'Semua' && kat !== filter.kategori) continue;

    const dayNum = DAY_NAME_TO_NUMBER[(sc.hari || '').trim().toUpperCase()];
    if (!dayNum) continue;
    const periods = parseJpRangeToPeriods(sc.jamKe);
    const isFixedQ = kat === 'Al-Quran' && (dayNum === 1 || dayNum === 2 || dayNum === 3);
    for (const p of periods) {
      slots.push({
        day: dayNum,
        period: p,
        classId: sc.kelas.trim().toUpperCase(),
        teacherId: sc.guru.trim().toUpperCase(),
        subjectId: sc.mapel.trim().toUpperCase(),
        gender: sc.gender === 'Putri' ? 'Putri' : 'Putra',
        kategori: kat,
        assignmentId: sc.id,
        isFixedQuran: isFixedQ,
      });
    }
  }
  return slots;
}

/**
 * Compresses per-period ScheduleSlot[] back into compact consecutive ScheduleItem[] (e.g. Jam Ke "1-2")
 * ready for Single Source of Truth publishing.
 */
export function compressSlotsToScheduleItems(
  slots: ScheduleSlot[],
): Array<{
  guru: string;
  hari: string;
  kelas: string;
  mapel: string;
  jamKe: string;
  gender: Gender;
  kategori: 'Akademik' | 'Al-Quran';
}> {
  const sorted = [...slots].sort(
    (a, b) =>
      a.day - b.day ||
      a.classId.localeCompare(b.classId, 'id', { numeric: true }) ||
      a.teacherId.localeCompare(b.teacherId) ||
      a.period - b.period,
  );

  const items: Array<{
    guru: string;
    hari: string;
    kelas: string;
    mapel: string;
    startP: number;
    endP: number;
    gender: Gender;
    kategori: 'Akademik' | 'Al-Quran';
  }> = [];

  for (const s of sorted) {
    const hari = DAY_NUMBER_TO_NAME[s.day] || 'SENIN';
    const prev = items[items.length - 1];
    if (
      prev &&
      prev.hari === hari &&
      prev.kelas === s.classId &&
      prev.guru === s.teacherId &&
      prev.mapel === s.subjectId &&
      prev.kategori === s.kategori &&
      s.period === prev.endP + 1
    ) {
      prev.endP = s.period;
    } else {
      items.push({
        guru: s.teacherId,
        hari,
        kelas: s.classId,
        mapel: s.subjectId,
        startP: s.period,
        endP: s.period,
        gender: s.gender,
        kategori: s.kategori,
      });
    }
  }

  return items.map((it) => ({
    guru: it.guru,
    hari: it.hari,
    kelas: it.kelas,
    mapel: it.mapel,
    jamKe: it.startP === it.endP ? `${it.startP}` : `${it.startP}-${it.endP}`,
    gender: it.gender,
    kategori: it.kategori,
  }));
}

// ============================================================================
// Matrix Pivot & Export Helpers (PDF A4 Landscape & Multi-Sheet Excel)
// ============================================================================
const EXPORT_DAYS = [1, 2, 3, 4, 5, 6];

function sanitizeSheetName(name: string, usedNames: Set<string>): string {
  const base =
    String(name || 'SHEET')
      .replace(/[\\/?*[\]:]/g, ' ')
      .trim()
      .slice(0, 28) || 'SHEET';
  let candidate = base;
  let counter = 2;
  while (usedNames.has(candidate.toUpperCase())) {
    candidate = `${base.slice(0, 24)}_${counter}`;
    counter++;
  }
  usedNames.add(candidate.toUpperCase());
  return candidate;
}

/**
 * Layer 6: Logika Pivot Data (Satu Data, Dua Perspektif — Mode Per Kelas)
 * Rows = Period (Jam Ke-1..maxPeriod + baris ISTIRAHAT), Columns = JAM | WAKTU | SENIN..SABTU
 * Isi Sel = "NAMA MAPEL\n(Nama Guru)"
 */
export function buildClassPivotMatrix(
  slots: ScheduleSlot[],
  classId: string,
  maxPeriod = 8,
  breakAfterPeriod = 4,
): string[][] {
  const target = classId.trim().toUpperCase();
  const classSlots = slots.filter((s) => s.classId.trim().toUpperCase() === target);
  const rows: string[][] = [];

  for (let p = 1; p <= maxPeriod; p++) {
    const row: string[] = [`JP ${p}`, PERIOD_TIMES[p] || '-'];
    for (const d of EXPORT_DAYS) {
      const matched = classSlots.filter((s) => s.day === d && s.period === p);
      if (matched.length === 0) {
        row.push('-');
      } else {
        row.push(matched.map((m) => `${m.subjectId}\n(${m.teacherId})`).join('\n---\n'));
      }
    }
    rows.push(row);

    if (breakAfterPeriod > 0 && p === breakAfterPeriod && p < maxPeriod) {
      rows.push([
        'ISTIRAHAT',
        '10:00 - 10:20',
        'ISTIRAHAT',
        'ISTIRAHAT',
        'ISTIRAHAT',
        'ISTIRAHAT',
        'ISTIRAHAT',
        'ISTIRAHAT',
      ]);
    }
  }
  return rows;
}

/**
 * Layer 6: Logika Pivot Data (Satu Data, Dua Perspektif — Mode Per Guru)
 * Rows = Period (Jam Ke-1..maxPeriod + baris ISTIRAHAT), Columns = JAM | WAKTU | SENIN..SABTU
 * Isi Sel = "NAMA KELAS\n(Nama Mapel)"
 */
export function buildTeacherPivotMatrix(
  slots: ScheduleSlot[],
  teacherId: string,
  maxPeriod = 8,
  breakAfterPeriod = 4,
): string[][] {
  const target = teacherId.trim().toUpperCase();
  const teacherSlots = slots.filter((s) => s.teacherId.trim().toUpperCase() === target);
  const rows: string[][] = [];

  for (let p = 1; p <= maxPeriod; p++) {
    const row: string[] = [`JP ${p}`, PERIOD_TIMES[p] || '-'];
    for (const d of EXPORT_DAYS) {
      const matched = teacherSlots.filter((s) => s.day === d && s.period === p);
      if (matched.length === 0) {
        row.push('-');
      } else {
        row.push(matched.map((m) => `${m.classId}\n(${m.subjectId})`).join('\n---\n'));
      }
    }
    rows.push(row);

    if (breakAfterPeriod > 0 && p === breakAfterPeriod && p < maxPeriod) {
      rows.push([
        'ISTIRAHAT',
        '10:00 - 10:20',
        'ISTIRAHAT',
        'ISTIRAHAT',
        'ISTIRAHAT',
        'ISTIRAHAT',
        'ISTIRAHAT',
        'ISTIRAHAT',
      ]);
    }
  }
  return rows;
}

/**
 * Layer 7: Export PDF (A4 Landscape Padat): 1 Page per Class (Single or Batch All Classes with Page Breaks)
 */
export function downloadTimetablePdfPerKelas(
  slots: ScheduleSlot[],
  classList: string[],
  maxPeriod = 8,
  academicYearLabel = '2026/2027',
  breakAfterPeriod = 4,
): void {
  if (classList.length === 0) return;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const headers = [['JAM', 'WAKTU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU']];

  classList.forEach((cls, index) => {
    if (index > 0) doc.addPage('a4', 'landscape');
    const classSlots = slots.filter((s) => s.classId.trim().toUpperCase() === cls.trim().toUpperCase());
    const totalJp = classSlots.length;
    const uniqueSubjects = new Set(classSlots.map((s) => s.subjectId)).size;
    const grade = detectClassGradeLevel(cls);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(`JADWAL PELAJARAN KELAS: ${cls} (TINGKAT ${grade})`, 12, 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(
      `SIM PINTAR Boarding School · Tahun Ajaran ${academicYearLabel} · Total Terjadwal: ${totalJp} JP/Minggu (${uniqueSubjects} Mapel)`,
      12,
      19,
    );

    const body = buildClassPivotMatrix(slots, cls, maxPeriod, breakAfterPeriod);

    autoTable(doc, {
      startY: 23,
      head: headers,
      body,
      theme: 'grid',
      styles: {
        fontSize: 7.2,
        cellPadding: 1.8,
        valign: 'middle',
        halign: 'center',
        lineWidth: 0.15,
        lineColor: [203, 213, 225],
      },
      headStyles: {
        fillColor: [15, 118, 110],
        textColor: 255,
        fontStyle: 'bold',
        fontSize: 8,
      },
      columnStyles: {
        0: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 16 },
        1: { fontStyle: 'normal', fillColor: [248, 250, 252], cellWidth: 23 },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.raw && (data.row.raw as string[])[0] === 'ISTIRAHAT') {
          data.cell.styles.fillColor = [254, 243, 199];
          data.cell.styles.textColor = [146, 64, 14];
          data.cell.styles.fontStyle = 'bold';
        }
      },
      margin: { left: 12, right: 12, top: 10, bottom: 10 },
    });
  });

  const fileSuffix =
    classList.length === 1 ? classList[0].replace(/[^a-zA-Z0-9_-]/g, '_') : `Batch_${classList.length}_Kelas`;
  doc.save(`Jadwal_Kelas_${fileSuffix}.pdf`);
}

/**
 * Layer 7: Export PDF (A4 Landscape Padat): 1 Page per Teacher (Single or Batch All Teachers with Page Breaks)
 */
export function downloadTimetablePdfPerGuru(
  slots: ScheduleSlot[],
  teacherList: string[],
  maxPeriod = 8,
  academicYearLabel = '2026/2027',
  breakAfterPeriod = 4,
): void {
  if (teacherList.length === 0) return;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const headers = [['JAM', 'WAKTU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU']];

  teacherList.forEach((guru, index) => {
    if (index > 0) doc.addPage('a4', 'landscape');
    const teacherSlots = slots.filter((s) => s.teacherId.trim().toUpperCase() === guru.trim().toUpperCase());
    const totalJp = teacherSlots.length;
    const uniqueClasses = new Set(teacherSlots.map((s) => s.classId)).size;
    const uniqueSubjects = Array.from(new Set(teacherSlots.map((s) => s.subjectId))).join(', ') || '-';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(`JADWAL MENGAJAR PRIBADI GURU: ${guru}`, 12, 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(
      `SIM PINTAR Boarding School · Tahun Ajaran ${academicYearLabel} · Total Beban: ${totalJp} JP/Minggu · ${uniqueClasses} Kelas · Mapel: ${uniqueSubjects}`,
      12,
      19,
    );

    const body = buildTeacherPivotMatrix(slots, guru, maxPeriod, breakAfterPeriod);

    autoTable(doc, {
      startY: 23,
      head: headers,
      body,
      theme: 'grid',
      styles: {
        fontSize: 7.2,
        cellPadding: 1.8,
        valign: 'middle',
        halign: 'center',
        lineWidth: 0.15,
        lineColor: [203, 213, 225],
      },
      headStyles: {
        fillColor: [30, 64, 175],
        textColor: 255,
        fontStyle: 'bold',
        fontSize: 8,
      },
      columnStyles: {
        0: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 16 },
        1: { fontStyle: 'normal', fillColor: [248, 250, 252], cellWidth: 23 },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.raw && (data.row.raw as string[])[0] === 'ISTIRAHAT') {
          data.cell.styles.fillColor = [254, 243, 199];
          data.cell.styles.textColor = [146, 64, 14];
          data.cell.styles.fontStyle = 'bold';
        }
      },
      margin: { left: 12, right: 12, top: 10, bottom: 10 },
    });
  });

  const fileSuffix =
    teacherList.length === 1 ? teacherList[0].replace(/[^a-zA-Z0-9_-]/g, '_') : `Batch_${teacherList.length}_Guru`;
  doc.save(`Jadwal_Guru_${fileSuffix}.pdf`);
}

/**
 * Layer 7: Multi-Sheet Excel (.xlsx) Per Kelas: Each Class gets its own separate worksheet + Master Schedule sheet
 */
export function downloadTimetableExcelPerKelas(
  slots: ScheduleSlot[],
  classList: string[],
  maxPeriod = 8,
  breakAfterPeriod = 4,
): void {
  if (classList.length === 0) return;
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>();

  // 1. Master flat sheet
  const compressed = compressSlotsToScheduleItems(slots);
  const masterRows = compressed.map((it, idx) => ({
    NO: idx + 1,
    HARI: it.hari,
    JAM_KE: it.jamKe,
    KELAS: it.kelas,
    MAPEL: it.mapel,
    GURU_PENGAMPU: it.guru,
    WILAYAH: it.gender,
    KATEGORI: it.kategori,
  }));
  const masterWs = XLSX.utils.json_to_sheet(masterRows);
  XLSX.utils.book_append_sheet(wb, masterWs, sanitizeSheetName('Rekap_Master', usedSheetNames));

  // 2. Per-Class Matrix sheets
  for (const cls of classList) {
    const totalJp = slots.filter((s) => s.classId.trim().toUpperCase() === cls.trim().toUpperCase()).length;
    const matrix = buildClassPivotMatrix(slots, cls, maxPeriod, breakAfterPeriod);
    const aoa: string[][] = [
      [`JADWAL PELAJARAN KELAS: ${cls} (Total: ${totalJp} JP/Minggu)`],
      ['JAM', 'WAKTU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU'],
      ...matrix.map((row) => row.map((cell) => cell.replace(/\n/g, ' '))),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
      { wch: 12 },
      { wch: 16 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(cls, usedSheetNames));
  }

  const suffix =
    classList.length === 1 ? classList[0].replace(/[^a-zA-Z0-9_-]/g, '_') : `Semua_${classList.length}_Kelas`;
  XLSX.writeFile(wb, `Matriks_Jadwal_Kelas_${suffix}.xlsx`);
}

/**
 * Layer 7: Multi-Sheet Excel (.xlsx) Per Guru: Each Teacher gets their own separate worksheet + Master Schedule sheet
 */
export function downloadTimetableExcelPerGuru(
  slots: ScheduleSlot[],
  teacherList: string[],
  maxPeriod = 8,
  breakAfterPeriod = 4,
): void {
  if (teacherList.length === 0) return;
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>();

  // 1. Master flat sheet
  const compressed = compressSlotsToScheduleItems(slots);
  const masterRows = compressed.map((it, idx) => ({
    NO: idx + 1,
    GURU_PENGAMPU: it.guru,
    HARI: it.hari,
    JAM_KE: it.jamKe,
    KELAS: it.kelas,
    MAPEL: it.mapel,
    WILAYAH: it.gender,
    KATEGORI: it.kategori,
  }));
  const masterWs = XLSX.utils.json_to_sheet(masterRows);
  XLSX.utils.book_append_sheet(wb, masterWs, sanitizeSheetName('Rekap_Master', usedSheetNames));

  // 2. Per-Teacher Matrix sheets
  for (const guru of teacherList) {
    const teacherSlots = slots.filter((s) => s.teacherId.trim().toUpperCase() === guru.trim().toUpperCase());
    const totalJp = teacherSlots.length;
    const uniqueClasses = new Set(teacherSlots.map((s) => s.classId)).size;
    const matrix = buildTeacherPivotMatrix(slots, guru, maxPeriod, breakAfterPeriod);
    const aoa: string[][] = [
      [`JADWAL MENGAJAR PRIBADI GURU: ${guru} (Beban: ${totalJp} JP/Minggu · ${uniqueClasses} Kelas)`],
      ['JAM', 'WAKTU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU'],
      ...matrix.map((row) => row.map((cell) => cell.replace(/\n/g, ' '))),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
      { wch: 12 },
      { wch: 16 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(guru, usedSheetNames));
  }

  const suffix =
    teacherList.length === 1 ? teacherList[0].replace(/[^a-zA-Z0-9_-]/g, '_') : `Semua_${teacherList.length}_Guru`;
  XLSX.writeFile(wb, `Matriks_Jadwal_Guru_${suffix}.xlsx`);
}
