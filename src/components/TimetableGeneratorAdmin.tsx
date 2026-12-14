import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Briefcase,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarOff,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  LayoutGrid,
  Lock,
  LockOpen,
  Plus,
  PlusCircle,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { auth, pushSnapshotToFirestore } from '../firebase';
import type { Gender, ScheduleItem, TeacherPublic } from '../types';
import { downloadOnePageMasterTimetablePdf } from '../utils/exportHelpers';
import { MASTER_MAPEL_AKADEMIK, MASTER_MAPEL_ALQURAN } from '../utils/mapelCatalog';
import { emitDataMutated, getLocalMirrorSnapshot } from '../utils/sessionPersistence';
import {
  DAY_NUMBER_TO_NAME,
  DEFAULT_DAY_LIMITS,
  DEFAULT_QURAN_DAILY_ROTATION,
  DEFAULT_QURAN_SEQUENTIAL_RULE,
  PERIOD_TIMES,
  SUBJECT_COLORS,
  auditTimetableSlots,
  buildFixedQuranSequentialSlots,
  compressSlotsToScheduleItems,
  detectClassGradeLevel,
  downloadTimetableExcelPerGuru,
  downloadTimetableExcelPerKelas,
  downloadTimetablePdfPerGuru,
  downloadTimetablePdfPerKelas,
  expandScheduleItemsToSlots,
  extractAssignmentsFromSchedules,
  formatQuranGradeRotationSummary,
  generateTimetable,
  getQuranGradePeriodsForDay,
  getSubjectColorStyle,
  isQuranClassName,
  validateTimetablePreflight,
  type Assignment,
  type DayPeriodLimitMap,
  type GlobalBlockedSlot,
  type GradeLevelKey,
  type QuranClassTeacherBinding,
  type QuranSequentialRuleConfig,
  type ScheduleSlot,
  type TeacherConstraint,
  type UnplacedAssignmentDetail,
} from '../utils/timetableGenerator';

interface TimetableGeneratorAdminProps {
  currentUser?: TeacherPublic | null;
  schedules?: ScheduleItem[];
  teachers: TeacherPublic[];
  kelasList: string[];
  kelompokList?: string[];
  onPublished: () => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface MasterClassItem {
  id: string;
  name: string;
  level: 'Kelas 10' | 'Kelas 11' | 'Kelas 12';
  gender: Gender;
  kategori: 'Akademik' | 'Al-Quran';
  pengampuList: string[];
}

interface MasterSubjectItem {
  id: string;
  code: string;
  name: string;
  color: string;
  kategori: 'Akademik' | 'Al-Quran';
}

interface MasterTeacherItem {
  id: string;
  code: string;
  name: string;
  gender: Gender | 'Semua';
  peran: string;
  isAcademic: boolean;
  isQuran: boolean;
  academicClasses: string[];
  quranClasses: string[];
}

interface GenerateLogInfo {
  success: boolean;
  timeMs: number;
  totalBlocks?: number;
  totalJP?: number;
  fixedQuranSlots?: number;
  backtrackSteps?: number;
  maxBacktrackLimit?: number;
  swapsApplied?: number;
  message: string;
  details?: string[];
  unplacedDetails?: UnplacedAssignmentDetail[];
  timestamp: string;
}

function makeSubjectCode(name: string): string {
  const clean = (name || '').trim().toUpperCase();
  if (!clean) return 'MPL';
  if (/QUR|TAHFIDZ|TAHSIN|HALAQAH/.test(clean)) return 'QUR';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 3);
  return words
    .map((w) => w[0])
    .join('')
    .slice(0, 4);
}

export const TimetableGeneratorAdmin: React.FC<TimetableGeneratorAdminProps> = ({
  currentUser,
  schedules: propSchedules,
  teachers,
  kelasList,
  kelompokList = [],
  onPublished,
  notify,
}) => {
  // Live Schedules from SIM PINTAR server or local mirror
  const [liveSchedules, setLiveSchedules] = useState<ScheduleItem[]>(() => {
    if (Array.isArray(propSchedules) && propSchedules.length > 0) return propSchedules;
    const snap = getLocalMirrorSnapshot();
    return Array.isArray(snap?.schedules) ? (snap.schedules as ScheduleItem[]) : [];
  });

  const fetchLatestSchedules = async (showNotice = false) => {
    try {
      const res = await fetch('/api/jadwal');
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data : Array.isArray(data?.schedules) ? data.schedules : null;
        if (list) {
          setLiveSchedules(list);
          if (showNotice) {
            notify(`Berhasil menarik ${list.length} jadwal terbaru dari database SIM aktif.`, 'info');
          }
          return list as ScheduleItem[];
        }
      }
    } catch {
      // fallback to mirror
    }
    return liveSchedules;
  };

  useEffect(() => {
    if (Array.isArray(propSchedules) && propSchedules.length > 0) {
      setLiveSchedules(propSchedules);
    } else {
      fetchLatestSchedules(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propSchedules]);

  // Top-level SmartTimetable Mode & Tabs
  const isAdminUser =
    !currentUser || currentUser.peran === 'Admin Super' || currentUser.peran === 'Admin SIM' || currentUser.peran === 'Pimpinan';

  const [mode, setMode] = useState<'admin' | 'teacher'>(isAdminUser ? 'admin' : 'teacher');
  const [adminTab, setAdminTab] = useState<'master' | 'assignments' | 'generator' | 'view'>('generator');
  const [masterSubTab, setMasterSubTab] = useState<'teachers' | 'classes' | 'subjects'>('teachers');
  const [masterTeacherKategoriFilter, setMasterTeacherKategoriFilter] = useState<'Akademik' | 'Al-Quran' | 'Semua'>('Akademik');
  const [masterClassKategoriFilter, setMasterClassKategoriFilter] = useState<'Akademik' | 'Al-Quran'>('Akademik');
  const [viewSubTab, setViewSubTab] = useState<'class' | 'teacher' | 'wallchart'>('class');
  const [viewKategori, setViewKategori] = useState<'Akademik' | 'Al-Quran'>('Akademik');

  // Scope Wilayah
  const [scopeGender, setScopeGender] = useState<Gender | 'Semua'>(() => {
    if (currentUser?.genderScope === 'Putri') return 'Putri';
    return 'Semua';
  });

  // Slot & Solver Safeguard Settings (Layers 2, 3, 4)
  const [activeDaysCount, setActiveDaysCount] = useState<5 | 6>(6);
  const [periodsPerDay, setPeriodsPerDay] = useState<number>(8);
  const [breakAfterPeriod, setBreakAfterPeriod] = useState<number>(4);
  const [dayLimits, setDayLimits] = useState<DayPeriodLimitMap>({ ...DEFAULT_DAY_LIMITS });
  const [splitFourJp, setSplitFourJp] = useState<boolean>(true);
  const [preventSameDayDuplicate, setPreventSameDayDuplicate] = useState<boolean>(true);
  const [prioritizeMorningHeavy, setPrioritizeMorningHeavy] = useState<boolean>(true);
  const [optimizeLocalSearch, setOptimizeLocalSearch] = useState<boolean>(true);
  const [randomizeTieBreaking, setRandomizeTieBreaking] = useState<boolean>(true);
  const [globalBlockedSlots, setGlobalBlockedSlots] = useState<GlobalBlockedSlot[]>([]);

  // KBM Al-Qur'an Fixed Sequential Rule (Senin, Selasa, Rabu: Tingkat 10 JP 1-2, Tingkat 11 JP 3-4, Tingkat 12 JP 5-6)
  const [quranRule, setQuranRule] = useState<QuranSequentialRuleConfig>({
    ...DEFAULT_QURAN_SEQUENTIAL_RULE,
  });

  const activeDays = useMemo(
    () => (activeDaysCount === 5 ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6]),
    [activeDaysCount],
  );

  // Master Data State (synchronized with SIM PINTAR props + local additions)
  const [customTeachers, setCustomTeachers] = useState<MasterTeacherItem[]>([]);
  const [customClasses, setCustomClasses] = useState<MasterClassItem[]>([]);
  const [customSubjects, setCustomSubjects] = useState<MasterSubjectItem[]>([]);
  const [removedTeacherNames, setRemovedTeacherNames] = useState<Set<string>>(new Set());
  const [removedClassNames, setRemovedClassNames] = useState<Set<string>>(new Set());
  const [removedSubjectNames, setRemovedSubjectNames] = useState<Set<string>>(new Set());

  // Layer 5: Isolasi Draft vs Published (activeSlots = Admin Draft Area, publishedSlots = Official Teacher Portal Data)
  const [assignments, setAssignments] = useState<Assignment[]>(() =>
    extractAssignmentsFromSchedules(liveSchedules, { gender: 'Semua', kategori: 'Semua' }),
  );
  const [constraints, setConstraints] = useState<TeacherConstraint[]>([]);
  const [activeSlots, setActiveSlots] = useState<ScheduleSlot[]>(() =>
    expandScheduleItemsToSlots(liveSchedules, { gender: 'Semua', kategori: 'Semua' }),
  );
  const [publishedSlots, setPublishedSlots] = useState<ScheduleSlot[]>(() =>
    expandScheduleItemsToSlots(liveSchedules, { gender: 'Semua', kategori: 'Semua' }),
  );
  const [timetableStatus, setTimetableStatus] = useState<'published' | 'draft'>('published');
  const [lastGenerateLog, setLastGenerateLog] = useState<GenerateLogInfo | null>(null);
  const [publishing, setPublishing] = useState<boolean>(false);

  // Unavailability Modal State
  const [unavailModalTeacher, setUnavailModalTeacher] = useState<string | null>(null);

  // Master Tab Form Inputs
  const [inpTeacherCode, setInpTeacherCode] = useState('');
  const [inpTeacherName, setInpTeacherName] = useState('');
  const [inpTeacherGender, setInpTeacherGender] = useState<Gender | 'Semua'>('Putra');
  const [inpTeacherRole, setInpTeacherRole] = useState<'Guru' | 'Pengampu Al-Quran'>('Guru');
  const [teacherSearchQ, setTeacherSearchQ] = useState('');
  const [editingTeacherOriginalName, setEditingTeacherOriginalName] = useState<string | null>(null);

  const [inpClassName, setInpClassName] = useState('');
  const [inpClassLevel, setInpClassLevel] = useState<'Kelas 10' | 'Kelas 11' | 'Kelas 12'>('Kelas 10');
  const [inpClassGender, setInpClassGender] = useState<Gender>('Putra');
  const [inpClassKategori, setInpClassKategori] = useState<'Akademik' | 'Al-Quran'>('Akademik');
  const [classSearchQ, setClassSearchQ] = useState('');
  const [editingClassOriginalName, setEditingClassOriginalName] = useState<string | null>(null);

  const [inpSubjCode, setInpSubjCode] = useState('');
  const [inpSubjName, setInpSubjName] = useState('');
  const [inpSubjColor, setInpSubjColor] = useState('indigo');
  const [inpSubjKategori, setInpSubjKategori] = useState<'Akademik' | 'Al-Quran'>('Akademik');

  // Assignments Tab Form Inputs (Supports Multi-Class & New Subject)
  const [asgTeacherName, setAsgTeacherName] = useState('');
  const [asgKategori, setAsgKategori] = useState<'Akademik' | 'Al-Quran'>('Akademik');
  const [asgSubjectName, setAsgSubjectName] = useState('');
  const [asgCustomSubject, setAsgCustomSubject] = useState('');
  const [asgSelectedClasses, setAsgSelectedClasses] = useState<string[]>([]);
  const [asgDuration, setAsgDuration] = useState<number>(2);
  const [asgFreq, setAsgFreq] = useState<number>(1);
  const [asgFilterTeacher, setAsgFilterTeacher] = useState<string>('ALL');
  const [asgSearchQuery, setAsgSearchQuery] = useState<string>('');

  // View & Download Tab Filters
  const [selectedClassFilter, setSelectedClassFilter] = useState<string>('all');
  const [selectedTeacherFilter, setSelectedTeacherFilter] = useState<string>('all');
  const [swapSourceCell, setSwapSourceCell] = useState<{ classId: string; day: number; period: number } | null>(null);

  // Teacher Portal State
  const [portalKategori, setPortalKategori] = useState<'Akademik' | 'Al-Quran'>(() =>
    currentUser?.peran === 'Pengampu Al-Quran' ? 'Al-Quran' : 'Akademik',
  );
  const [portalTeacherName, setPortalTeacherName] = useState<string>('');

  // Sync assignments & slots when liveSchedules or scopeGender changes initially
  useEffect(() => {
    const extracted = extractAssignmentsFromSchedules(liveSchedules, {
      gender: scopeGender,
      kategori: 'Semua',
    });
    const expanded = expandScheduleItemsToSlots(liveSchedules, {
      gender: scopeGender,
      kategori: 'Semua',
    });
    setAssignments(extracted);
    setActiveSlots(expanded);
    setPublishedSlots(expanded);
  }, [liveSchedules, scopeGender]);

  // Known Class Sets for Strict Separation of Kelas Akademik vs Kelas/Kelompok Al-Qur'an
  const { knownAcademicClassSet, knownQuranClassSet, resolveAcademicClassName } = useMemo(() => {
    const acadSet = new Set<string>();
    const quranSet = new Set<string>();

    const normalizeRawCls = (raw: string): string => {
      const up = (raw || '').trim().toUpperCase();
      if (/^13\s+/.test(up)) return up.replace(/^13\s+/, '11 ');
      return up;
    };

    kelasList.forEach((k) => {
      const up = normalizeRawCls(k);
      if (up && up !== '-' && up !== 'BELUM ADA KELAS' && !isQuranClassName(up)) {
        acadSet.add(up);
      }
    });
    kelompokList.forEach((k) => {
      const up = (k || '').trim().toUpperCase();
      if (up && up !== '-' && !acadSet.has(up)) quranSet.add(up);
    });

    const resolveAcad = (rawName: string, hintGender?: Gender): string => {
      const up = normalizeRawCls(rawName);
      if (!up || up === '-') return '';
      if (acadSet.has(up)) return up;
      const gSuffix = (hintGender || 'Putra').toUpperCase();
      if (acadSet.has(`${up} ${gSuffix}`)) return `${up} ${gSuffix}`;
      // Prefix match against canonical classes in acadSet (e.g. "10 ABU BAKAR" -> "10 ABU BAKAR AS-SHIDDIQ")
      const prefixMatches = Array.from(acadSet).filter(
        (c) => c.startsWith(`${up} `) || c.startsWith(`${up}-`),
      );
      if (prefixMatches.length === 1) return prefixMatches[0];
      if (prefixMatches.length > 1 && hintGender) {
        const byG = prefixMatches.find((c) => c.includes(gSuffix));
        if (byG) return byG;
      }
      if (prefixMatches.length > 0) return prefixMatches[0];
      return up;
    };

    teachers.forEach((t) => {
      const tGender: Gender | undefined =
        t.genderScope === 'Putri' ? 'Putri' : t.genderScope === 'Putra' ? 'Putra' : undefined;
      if (t.waliKelasOf) {
        t.waliKelasOf
          .split(/[;,]/)
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean)
          .forEach((up) => {
            if (!isQuranClassName(up)) {
              const resolved = resolveAcad(up, tGender);
              if (resolved && (acadSet.size === 0 || acadSet.has(resolved))) {
                acadSet.add(resolved);
              }
            }
          });
      }
      (t.kelompokQuranBinaan || []).forEach((klp) => {
        const up = (klp || '').trim().toUpperCase();
        if (up && up !== '-' && !acadSet.has(up)) quranSet.add(up);
      });
    });

    return {
      knownAcademicClassSet: acadSet,
      knownQuranClassSet: quranSet,
      resolveAcademicClassName: resolveAcad,
    };
  }, [kelasList, kelompokList, teachers]);

  // Build Unified Master Classes List (Strictly tagged with kategori: 'Akademik' | 'Al-Quran')
  const masterClasses = useMemo<MasterClassItem[]>(() => {
    const map = new Map<string, MasterClassItem>();

    const classifyCls = (upper: string, explicitKat?: 'Akademik' | 'Al-Quran'): 'Akademik' | 'Al-Quran' => {
      if (knownAcademicClassSet.has(upper) && !knownQuranClassSet.has(upper)) return 'Akademik';
      if (knownQuranClassSet.has(upper) && !knownAcademicClassSet.has(upper)) return 'Al-Quran';
      if (isQuranClassName(upper, knownQuranClassSet, knownAcademicClassSet)) return 'Al-Quran';
      if (explicitKat) return explicitKat;
      return 'Akademik';
    };

    const addCls = (
      rawName: string,
      explicitGender?: Gender,
      explicitLevel?: 'Kelas 10' | 'Kelas 11' | 'Kelas 12',
      explicitKat?: 'Akademik' | 'Al-Quran',
      pengampuName?: string,
      onlyAttachIfExistingAcademic = false,
    ) => {
      const rawUpper = (rawName || '').trim().toUpperCase();
      if (!rawUpper || rawUpper === '-' || rawUpper === 'BELUM ADA KELAS') return;
      const preliminaryKat = classifyCls(rawUpper, explicitKat);
      const upper =
        preliminaryKat === 'Akademik'
          ? resolveAcademicClassName(rawUpper, explicitGender)
          : rawUpper;
      if (!upper || upper === '-' || removedClassNames.has(upper)) return;
      if (onlyAttachIfExistingAcademic && preliminaryKat === 'Akademik' && !map.has(upper)) {
        return;
      }
      const gender: Gender =
        explicitGender || (/\b(PUTRI|AKHWAT|BANAT|KHADIJAH|AISYAH|FATIMAH|HAFSHAH|RUQAYYAH|ASIAH|MARYAM)\b/i.test(upper) ? 'Putri' : 'Putra');
      if (scopeGender !== 'Semua' && gender !== scopeGender) return;
      const grade = detectClassGradeLevel(upper);
      const level: 'Kelas 10' | 'Kelas 11' | 'Kelas 12' =
        explicitLevel || (grade === '12' ? 'Kelas 12' : grade === '11' ? 'Kelas 11' : 'Kelas 10');
      const kategori = classifyCls(upper, explicitKat);
      const cleanPengampu = (pengampuName || '').trim().toUpperCase();
      const validPengampu =
        cleanPengampu && !cleanPengampu.startsWith('TIM AL-QUR') && !cleanPengampu.startsWith('TIM QUR')
          ? cleanPengampu
          : '';

      const existing = map.get(upper);
      if (!existing) {
        map.set(upper, {
          id: `CLS_${kategori}_${upper}`,
          name: upper,
          level,
          gender,
          kategori,
          pengampuList: validPengampu ? [validPengampu] : [],
        });
      } else if (validPengampu && !existing.pengampuList.includes(validPengampu)) {
        existing.pengampuList.push(validPengampu);
      }
    };

    // 1. Kelas Akademik (Rombel)
    kelasList.forEach((k) => addCls(k, undefined, undefined, 'Akademik'));
    // 2. Kelas / Kelompok Al-Qur'an (Halaqah)
    kelompokList.forEach((k) => addCls(k, undefined, undefined, 'Al-Quran'));
    teachers.forEach((t) => {
      if (t.peran === 'Admin Super') return;
      const tGender: Gender | undefined = t.genderScope === 'Putri' ? 'Putri' : t.genderScope === 'Putra' ? 'Putra' : undefined;
      if (t.waliKelasOf) {
        t.waliKelasOf
          .split(/[;,]/)
          .map((x) => x.trim())
          .filter(Boolean)
          .forEach((k) => addCls(k, tGender, undefined, 'Akademik', t.nama, kelasList.length > 0));
      }
      (t.kelompokQuranBinaan || []).forEach((klp) => {
        if (!knownAcademicClassSet.has(klp.trim().toUpperCase())) {
          addCls(klp, tGender, undefined, 'Al-Quran', t.nama);
        }
      });
    });

    assignments.forEach((a) => addCls(a.classId, a.gender, undefined, a.kategori, a.teacherId));
    activeSlots.forEach((s) => addCls(s.classId, s.gender, undefined, s.kategori, s.teacherId));
    customClasses.forEach((cc) => addCls(cc.name, cc.gender, cc.level, cc.kategori));

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }));
  }, [
    kelasList,
    kelompokList,
    teachers,
    assignments,
    activeSlots,
    customClasses,
    removedClassNames,
    scopeGender,
    knownAcademicClassSet,
    knownQuranClassSet,
    resolveAcademicClassName,
  ]);

  const masterAcademicClasses = useMemo(
    () => masterClasses.filter((c) => c.kategori === 'Akademik'),
    [masterClasses],
  );

  const masterQuranClasses = useMemo(
    () => masterClasses.filter((c) => c.kategori === 'Al-Quran'),
    [masterClasses],
  );

  // Build Unified Master Teachers List (Strictly tracking Guru Akademik vs Guru Al-Qur'an & their respective classes)
  const masterTeachers = useMemo<MasterTeacherItem[]>(() => {
    const map = new Map<string, MasterTeacherItem>();
    const acadClsNameSet = new Set(masterAcademicClasses.map((c) => c.name));
    const quranClsNameSet = new Set(masterQuranClasses.map((c) => c.name));

    const ensureTeacher = (
      upperName: string,
      defaults: {
        id: string;
        code: string;
        gender: Gender | 'Semua';
        peran: string;
        isAcademic: boolean;
        isQuran: boolean;
      },
    ): MasterTeacherItem => {
      const existing = map.get(upperName);
      if (existing) {
        if (defaults.isAcademic) existing.isAcademic = true;
        if (defaults.isQuran) existing.isQuran = true;
        return existing;
      }
      const created: MasterTeacherItem = {
        ...defaults,
        name: upperName,
        academicClasses: [],
        quranClasses: [],
      };
      map.set(upperName, created);
      return created;
    };

    teachers.forEach((t, idx) => {
      if (t.peran === 'Admin Super') return;
      const upperName = t.nama.trim().toUpperCase();
      if (!upperName || upperName.startsWith('TIM AL-QUR') || removedTeacherNames.has(upperName)) return;
      if (scopeGender !== 'Semua' && t.genderScope !== 'Semua' && t.genderScope !== scopeGender) return;

      const allRoles = new Set([t.peran, ...(t.peranTambahan || [])]);
      const hasQuranBinaan = (t.kelompokQuranBinaan || []).some(
        (klp) => klp && klp !== '-' && !acadClsNameSet.has(klp.trim().toUpperCase()),
      );
      const isQuranRole = allRoles.has('Pengampu Al-Quran') || hasQuranBinaan;
      const isAcademicRole =
        allRoles.has('Guru') ||
        allRoles.has('Wali Kelas') ||
        allRoles.has('Guru Wali') ||
        (!isQuranRole && !allRoles.has('Musyrif') && !allRoles.has('Musyrifah') && !allRoles.has('Wali Asrama'));

      const rec = ensureTeacher(upperName, {
        id: t.id || `T_${idx + 1}`,
        code: `GR${String(idx + 1).padStart(2, '0')}`,
        gender: t.genderScope || 'Putra',
        peran: [t.peran, ...(t.peranTambahan || [])].join(' · '),
        isAcademic: isAcademicRole,
        isQuran: isQuranRole,
      });

      const tGender: Gender | undefined =
        t.genderScope === 'Putri' ? 'Putri' : t.genderScope === 'Putra' ? 'Putra' : undefined;
      if (t.waliKelasOf) {
        t.waliKelasOf
          .split(/[;,]/)
          .map((x) => resolveAcademicClassName(x.trim().toUpperCase(), tGender))
          .filter(Boolean)
          .forEach((cls) => {
            if (!quranClsNameSet.has(cls) && !rec.academicClasses.includes(cls)) {
              rec.academicClasses.push(cls);
            }
          });
      }
      (t.kelompokQuranBinaan || []).forEach((klp) => {
        const upKlp = (klp || '').trim().toUpperCase();
        if (upKlp && upKlp !== '-' && !acadClsNameSet.has(upKlp) && !rec.quranClasses.includes(upKlp)) {
          rec.quranClasses.push(upKlp);
        }
      });
    });

    assignments.forEach((a) => {
      const upperName = a.teacherId.trim().toUpperCase();
      if (!upperName || upperName.startsWith('TIM AL-QUR') || removedTeacherNames.has(upperName)) return;
      if (scopeGender !== 'Semua' && a.gender !== scopeGender) return;
      const isQ = a.kategori === 'Al-Quran' || quranClsNameSet.has(a.classId.trim().toUpperCase());
      const rec = ensureTeacher(upperName, {
        id: `T_ASG_${map.size + 1}`,
        code: `GR${String(map.size + 1).padStart(2, '0')}`,
        gender: a.gender,
        peran: isQ ? 'Pengampu Al-Quran' : 'Guru',
        isAcademic: !isQ,
        isQuran: isQ,
      });
      const cUp = a.classId.trim().toUpperCase();
      if (isQ) {
        if (!acadClsNameSet.has(cUp) && !rec.quranClasses.includes(cUp)) rec.quranClasses.push(cUp);
      } else {
        if (!quranClsNameSet.has(cUp) && !rec.academicClasses.includes(cUp)) rec.academicClasses.push(cUp);
      }
    });

    customTeachers.forEach((ct) => {
      const upperName = ct.name.trim().toUpperCase();
      if (!upperName || removedTeacherNames.has(upperName)) return;
      if (scopeGender !== 'Semua' && ct.gender !== 'Semua' && ct.gender !== scopeGender) return;
      const rec = ensureTeacher(upperName, {
        id: ct.id,
        code: ct.code,
        gender: ct.gender,
        peran: ct.peran,
        isAcademic: ct.isAcademic,
        isQuran: ct.isQuran,
      });
      ct.academicClasses.forEach((c) => {
        if (!rec.academicClasses.includes(c)) rec.academicClasses.push(c);
      });
      ct.quranClasses.forEach((c) => {
        if (!rec.quranClasses.includes(c)) rec.quranClasses.push(c);
      });
    });

    return Array.from(map.values())
      .map((t) => ({
        ...t,
        academicClasses: t.academicClasses.sort((a, b) => a.localeCompare(b, 'id', { numeric: true })),
        quranClasses: t.quranClasses.sort((a, b) => a.localeCompare(b, 'id', { numeric: true })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [teachers, assignments, customTeachers, removedTeacherNames, scopeGender, masterAcademicClasses, masterQuranClasses]);

  const masterAcademicTeachers = useMemo(
    () => masterTeachers.filter((t) => t.isAcademic),
    [masterTeachers],
  );

  const masterQuranTeachers = useMemo(
    () => masterTeachers.filter((t) => t.isQuran),
    [masterTeachers],
  );

  // Authoritative bindings between Guru Al-Qur'an and their Kelas/Kelompok Al-Qur'an
  const quranClassTeacherBindings = useMemo<QuranClassTeacherBinding[]>(() => {
    const list: QuranClassTeacherBinding[] = [];
    const seen = new Set<string>();
    const addBind = (classId: string, teacherId: string, gender: Gender) => {
      const cUp = classId.trim().toUpperCase();
      const tUp = teacherId.trim().toUpperCase();
      if (!cUp || !tUp || tUp.startsWith('TIM AL-QUR')) return;
      const key = `${cUp}|${tUp}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({
        classId: cUp,
        teacherId: tUp,
        subjectId: "HALAQAH AL-QUR'AN",
        gender,
      });
    };

    masterQuranTeachers.forEach((t) => {
      t.quranClasses.forEach((klp) => {
        const clsObj = masterQuranClasses.find((c) => c.name === klp);
        const g: Gender =
          clsObj?.gender ||
          (t.gender === 'Putri' || /\b(PUTRI|AKHWAT)\b/i.test(klp) ? 'Putri' : 'Putra');
        addBind(klp, t.name, g);
      });
    });

    masterQuranClasses.forEach((c) => {
      c.pengampuList.forEach((pName) => addBind(c.name, pName, c.gender));
    });

    return list;
  }, [masterQuranTeachers, masterQuranClasses]);

  // Build Unified Master Subjects List
  const masterSubjects = useMemo<MasterSubjectItem[]>(() => {
    const map = new Map<string, MasterSubjectItem>();

    const addSubj = (
      rawName: string,
      kat: 'Akademik' | 'Al-Quran' = 'Akademik',
      customCode?: string,
      customCol?: string,
    ) => {
      const upper = (rawName || '').trim().toUpperCase();
      if (!upper || removedSubjectNames.has(upper)) return;
      const inferredKat: 'Akademik' | 'Al-Quran' =
        kat === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(upper) ? 'Al-Quran' : 'Akademik';
      const style = getSubjectColorStyle(upper, customCol);
      map.set(upper, {
        id: `SUBJ_${upper}`,
        code: customCode || makeSubjectCode(upper),
        name: upper,
        color: customCol || style.id,
        kategori: inferredKat,
      });
    };

    // Always include complete school Akademik & Al-Qur'an subject catalog
    MASTER_MAPEL_AKADEMIK.forEach((m) => addSubj(m, 'Akademik'));
    MASTER_MAPEL_ALQURAN.forEach((m) => addSubj(m, 'Al-Quran'));
    addSubj("HALAQAH AL-QUR'AN", 'Al-Quran', 'HLQ', 'emerald');
    addSubj("KBM AL-QUR'AN", 'Al-Quran', 'QUR', 'emerald');
    addSubj("TAHFIDZ AL-QUR'AN", 'Al-Quran', 'THF', 'teal');
    addSubj("TAHSIN AL-QUR'AN", 'Al-Quran', 'THS', 'emerald');
    teachers.forEach((t) => {
      const maybeMapel = (t as TeacherPublic & { mapel?: string }).mapel;
      if (maybeMapel) addSubj(maybeMapel, t.peran === 'Pengampu Al-Quran' ? 'Al-Quran' : 'Akademik');
    });
    assignments.forEach((a) => addSubj(a.subjectId, a.kategori));
    activeSlots.forEach((s) => addSubj(s.subjectId, s.kategori));
    customSubjects.forEach((cs) => addSubj(cs.name, cs.kategori, cs.code, cs.color));

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [teachers, assignments, activeSlots, customSubjects, removedSubjectNames]);

  // Keep selections in sync when switching between Akademik and Al-Quran
  const activeAsgTeacherPool = asgKategori === 'Al-Quran' ? masterQuranTeachers : masterAcademicTeachers;
  const activeAsgClassPool = asgKategori === 'Al-Quran' ? masterQuranClasses : masterAcademicClasses;
  const activeAsgSubjectPool = useMemo(
    () => masterSubjects.filter((s) => s.kategori === asgKategori),
    [masterSubjects, asgKategori],
  );

  useEffect(() => {
    if (activeAsgTeacherPool.length > 0 && !activeAsgTeacherPool.some((t) => t.name === asgTeacherName)) {
      const nextTeacher = activeAsgTeacherPool[0];
      setAsgTeacherName(nextTeacher.name);
      const boundClasses = asgKategori === 'Al-Quran' ? nextTeacher.quranClasses : nextTeacher.academicClasses;
      if (boundClasses.length > 0) {
        setAsgSelectedClasses(boundClasses);
      }
    }
  }, [activeAsgTeacherPool, asgTeacherName, asgKategori]);

  useEffect(() => {
    const portalPool = portalKategori === 'Al-Quran' ? masterQuranTeachers : masterAcademicTeachers;
    if (portalPool.length > 0 && !portalPool.some((t) => t.name === portalTeacherName)) {
      const myUpper = currentUser?.nama?.trim().toUpperCase();
      const found = myUpper ? portalPool.find((t) => t.name === myUpper) : null;
      setPortalTeacherName(found ? found.name : portalPool[0].name);
    }
  }, [portalKategori, masterAcademicTeachers, masterQuranTeachers, portalTeacherName, currentUser?.nama]);

  useEffect(() => {
    if (activeAsgSubjectPool.length > 0 && !activeAsgSubjectPool.some((s) => s.name === asgSubjectName)) {
      setAsgSubjectName(activeAsgSubjectPool[0].name);
    }
  }, [activeAsgSubjectPool, asgSubjectName]);

  useEffect(() => {
    const validClassNames = new Set(activeAsgClassPool.map((c) => c.name));
    const filteredSelection = asgSelectedClasses.filter((c) => validClassNames.has(c));
    if (filteredSelection.length !== asgSelectedClasses.length) {
      if (filteredSelection.length > 0) {
        setAsgSelectedClasses(filteredSelection);
      } else {
        const selectedT = activeAsgTeacherPool.find((t) => t.name === asgTeacherName);
        const bound =
          asgKategori === 'Al-Quran' ? selectedT?.quranClasses || [] : selectedT?.academicClasses || [];
        const validBound = bound.filter((c) => validClassNames.has(c));
        if (validBound.length > 0) {
          setAsgSelectedClasses(validBound);
        } else if (activeAsgClassPool.length > 0) {
          setAsgSelectedClasses([activeAsgClassPool[0].name]);
        } else {
          setAsgSelectedClasses([]);
        }
      }
    } else if (asgSelectedClasses.length === 0 && activeAsgClassPool.length > 0) {
      setAsgSelectedClasses([activeAsgClassPool[0].name]);
    }
  }, [activeAsgClassPool, asgSelectedClasses, activeAsgTeacherPool, asgTeacherName, asgKategori]);

  // Subject Color lookup helper
  const getColorForSubject = (subjectName: string) => {
    const upper = (subjectName || '').trim().toUpperCase();
    const found = masterSubjects.find((s) => s.name === upper);
    return getSubjectColorStyle(upper, found?.color);
  };

  // Teacher & Class JP Summaries (Separated by Akademik vs Al-Qur'an)
  const {
    teacherJPMap,
    teacherAcademicJPMap,
    teacherQuranJPMap,
    classJPMap,
    totalRequestedJP,
  } = useMemo(() => {
    const tMap: Record<string, number> = {};
    const tAcadMap: Record<string, number> = {};
    const tQuranMap: Record<string, number> = {};
    const cMap: Record<string, number> = {};
    let total = 0;

    assignments.forEach((a) => {
      const jp = a.duration * (a.freq || 1);
      const tKey = a.teacherId.trim().toUpperCase();
      const cKey = a.classId.trim().toUpperCase();
      const isQ = a.kategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(a.subjectId);
      tMap[tKey] = (tMap[tKey] || 0) + jp;
      if (isQ) {
        tQuranMap[tKey] = (tQuranMap[tKey] || 0) + jp;
      } else {
        tAcadMap[tKey] = (tAcadMap[tKey] || 0) + jp;
      }
      cMap[cKey] = (cMap[cKey] || 0) + jp;
      total += jp;
    });

    // If Fixed Sequential Al-Qur'an Rule is enabled, add 6 JP (3 days x 2 JP) for Academic Classes (reserved slot) and bound Al-Qur'an Classes
    if (quranRule.enabled) {
      const fixedJp = quranRule.days.length * 2;
      masterAcademicClasses.forEach((cls) => {
        cMap[cls.name] = (cMap[cls.name] || 0) + fixedJp;
      });
      quranClassTeacherBindings.forEach((b) => {
        const hasExplicit = assignments.some(
          (a) =>
            a.classId.trim().toUpperCase() === b.classId &&
            a.teacherId.trim().toUpperCase() === b.teacherId &&
            a.kategori === 'Al-Quran',
        );
        if (!hasExplicit) {
          cMap[b.classId] = Math.max(cMap[b.classId] || 0, fixedJp);
          tQuranMap[b.teacherId] = (tQuranMap[b.teacherId] || 0) + fixedJp;
          tMap[b.teacherId] = (tMap[b.teacherId] || 0) + fixedJp;
        }
      });
    }

    return {
      teacherJPMap: tMap,
      teacherAcademicJPMap: tAcadMap,
      teacherQuranJPMap: tQuranMap,
      classJPMap: cMap,
      totalRequestedJP: total,
    };
  }, [assignments, quranRule.enabled, quranRule.days.length, masterAcademicClasses, quranClassTeacherBindings]);

  const maxWeeklySlotsPerClass = useMemo(() => {
    const rawTotal = activeDays.reduce((sum, d) => sum + (dayLimits[d] || periodsPerDay), 0);
    const activeBlocked = globalBlockedSlots.filter(
      (b) => activeDays.includes(b.day) && b.period >= 1 && b.period <= (dayLimits[b.day] || periodsPerDay),
    );
    return Math.max(0, rawTotal - activeBlocked.length);
  }, [activeDays, dayLimits, periodsPerDay, globalBlockedSlots]);

  // Layer 1: Live Pre-Flight Check (Class Capacity, Teacher Capacity, Referential Integrity)
  const preflightValidation = useMemo(() => {
    const effectiveLimits: DayPeriodLimitMap = {};
    for (const d of [1, 2, 3, 4, 5, 6]) {
      effectiveLimits[d] = dayLimits[d] || periodsPerDay;
    }
    return validateTimetablePreflight({
      assignments,
      days: activeDays,
      periodsPerDayOrMap: effectiveLimits,
      constraints,
      quranSequentialRule: quranRule,
      globalBlockedSlots,
      knownClasses: masterClasses.map((c) => c.name),
      knownTeachers: masterTeachers.map((t) => t.name),
      knownSubjects: masterSubjects.map((s) => s.name),
    });
  }, [
    assignments,
    activeDays,
    dayLimits,
    periodsPerDay,
    constraints,
    quranRule,
    globalBlockedSlots,
    masterClasses,
    masterTeachers,
    masterSubjects,
  ]);

  const handleCleanOrphanAssignments = () => {
    const validClasses = new Set(masterClasses.map((c) => c.name.trim().toUpperCase()));
    const validTeachers = new Set(masterTeachers.map((t) => t.name.trim().toUpperCase()));
    const validSubjects = new Set(masterSubjects.map((s) => s.name.trim().toUpperCase()));
    const before = assignments.length;
    const cleaned = assignments.filter(
      (a) =>
        validClasses.has(a.classId.trim().toUpperCase()) &&
        validTeachers.has(a.teacherId.trim().toUpperCase()) &&
        validSubjects.has(a.subjectId.trim().toUpperCase()),
    );
    setAssignments(cleaned);
    notify(`Berhasil membersihkan ${before - cleaned.length} data penugasan yatim (orphan data).`, 'success');
  };

  const toggleGlobalBlockedSlot = (day: number, period: number, label: string) => {
    setGlobalBlockedSlots((prev) => {
      const exists = prev.some((b) => b.day === day && b.period === period);
      if (exists) {
        return prev.filter((b) => !(b.day === day && b.period === period));
      }
      return [...prev, { day, period, label }];
    });
  };

  const liveAudit = useMemo(() => auditTimetableSlots(activeSlots), [activeSlots]);

  // ============================================================================
  // Handlers: Master Data CRUD (Lihat, Tambah, Edit, Hapus Guru & Kelas)
  // ============================================================================
  const handleStartEditTeacher = (t: MasterTeacherItem) => {
    setEditingTeacherOriginalName(t.name);
    setInpTeacherCode(t.code);
    setInpTeacherName(t.name);
    setInpTeacherGender(t.gender);
    setInpTeacherRole(t.isQuran && !t.isAcademic ? 'Pengampu Al-Quran' : 'Guru');
  };

  const handleCancelEditTeacher = () => {
    setEditingTeacherOriginalName(null);
    setInpTeacherCode('');
    setInpTeacherName('');
  };

  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = inpTeacherName.trim().toUpperCase();
    const code = inpTeacherCode.trim().toUpperCase() || `GR${String(masterTeachers.length + 1).padStart(2, '0')}`;
    if (!name) return;

    // Mode Edit Guru
    if (editingTeacherOriginalName) {
      const oldUpper = editingTeacherOriginalName.trim().toUpperCase();
      setRemovedTeacherNames((prev) => {
        const next = new Set(prev);
        next.delete(name);
        if (oldUpper !== name) next.add(oldUpper);
        return next;
      });
      setCustomTeachers((prev) => [
        ...prev.filter((t) => t.name !== oldUpper && t.name !== name),
        {
          id: `CT_${Date.now()}`,
          code,
          name,
          gender: inpTeacherGender,
          peran: inpTeacherRole,
          isAcademic: inpTeacherRole === 'Guru',
          isQuran: inpTeacherRole === 'Pengampu Al-Quran',
          academicClasses: [],
          quranClasses: [],
        },
      ]);
      if (oldUpper !== name) {
        setAssignments((prev) =>
          prev.map((a) => (a.teacherId.trim().toUpperCase() === oldUpper ? { ...a, teacherId: name } : a)),
        );
        setActiveSlots((prev) =>
          prev.map((s) => (s.teacherId.trim().toUpperCase() === oldUpper ? { ...s, teacherId: name } : s)),
        );
        setPublishedSlots((prev) =>
          prev.map((s) => (s.teacherId.trim().toUpperCase() === oldUpper ? { ...s, teacherId: name } : s)),
        );
      }

      const matchedBackendTeacher = teachers.find((t) => t.nama.trim().toUpperCase() === oldUpper);
      try {
        if (matchedBackendTeacher) {
          await fetch(`/api/guru/${encodeURIComponent(matchedBackendTeacher.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              nama: name,
              peran: inpTeacherRole,
              genderScope: inpTeacherGender,
            }),
          });
        } else {
          await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              nama: name,
              peran: inpTeacherRole,
              genderScope: inpTeacherGender,
              pin: '1234',
            }),
          });
        }
        emitDataMutated();
        onPublished();
      } catch {
        // local state updated regardless
      }

      setEditingTeacherOriginalName(null);
      setInpTeacherName('');
      setInpTeacherCode('');
      notify(`Data guru ${oldUpper} berhasil diperbarui menjadi ${name}.`, 'success');
      return;
    }

    // Mode Tambah Guru Baru
    setRemovedTeacherNames((prev) => {
      const next = new Set(prev);
      next.delete(name);
      return next;
    });
    setCustomTeachers((prev) => [
      ...prev.filter((t) => t.name !== name),
      {
        id: `CT_${Date.now()}`,
        code,
        name,
        gender: inpTeacherGender,
        peran: inpTeacherRole,
        isAcademic: inpTeacherRole === 'Guru',
        isQuran: inpTeacherRole === 'Pengampu Al-Quran',
        academicClasses: [],
        quranClasses: [],
      },
    ]);

    try {
      await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nama: name,
          peran: inpTeacherRole,
          genderScope: inpTeacherGender,
          pin: '1234',
        }),
      });
      emitDataMutated();
      onPublished();
    } catch {
      // local state updated regardless
    }

    setInpTeacherName('');
    setInpTeacherCode('');
    setAsgKategori(inpTeacherRole === 'Pengampu Al-Quran' ? 'Al-Quran' : 'Akademik');
    setAsgTeacherName(name);
    notify(
      `Guru ${name} (${code}) [${inpTeacherRole === 'Pengampu Al-Quran' ? "Guru Al-Qur'an" : 'Guru Akademik'}] berhasil ditambahkan.`,
      'success',
    );
  };

  const handleDeleteTeacher = async (teacherName: string) => {
    const upper = teacherName.trim().toUpperCase();
    setRemovedTeacherNames((prev) => new Set(prev).add(upper));
    setCustomTeachers((prev) => prev.filter((t) => t.name !== upper));
    setAssignments((prev) => prev.filter((a) => a.teacherId.trim().toUpperCase() !== upper));
    setActiveSlots((prev) => prev.filter((s) => s.teacherId.trim().toUpperCase() !== upper));
    if (editingTeacherOriginalName === upper) {
      handleCancelEditTeacher();
    }

    const matchedBackendTeacher = teachers.find((t) => t.nama.trim().toUpperCase() === upper);
    if (matchedBackendTeacher) {
      try {
        await fetch(`/api/guru/${encodeURIComponent(matchedBackendTeacher.id)}`, {
          method: 'DELETE',
        });
        emitDataMutated();
        onPublished();
      } catch {
        // local state updated regardless
      }
    }
    notify(`Guru ${upper} dihapus dari daftar guru & penjadwalan.`, 'info');
  };

  const handleStartEditClass = (c: MasterClassItem) => {
    setEditingClassOriginalName(c.name);
    setInpClassName(c.name);
    setInpClassLevel(c.level);
    setInpClassGender(c.gender);
    setInpClassKategori(c.kategori);
  };

  const handleCancelEditClass = () => {
    setEditingClassOriginalName(null);
    setInpClassName('');
  };

  const handleAddClass = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = inpClassName.trim().toUpperCase();
    if (!name) return;

    // Mode Edit Kelas
    if (editingClassOriginalName) {
      const oldUpper = editingClassOriginalName.trim().toUpperCase();
      setRemovedClassNames((prev) => {
        const next = new Set(prev);
        next.delete(name);
        if (oldUpper !== name) next.add(oldUpper);
        return next;
      });
      setCustomClasses((prev) => [
        ...prev.filter((c) => c.name !== oldUpper && c.name !== name),
        {
          id: `CC_${Date.now()}`,
          name,
          level: inpClassLevel,
          gender: inpClassGender,
          kategori: inpClassKategori,
          pengampuList: [],
        },
      ]);
      if (oldUpper !== name) {
        setAssignments((prev) =>
          prev.map((a) => (a.classId.trim().toUpperCase() === oldUpper ? { ...a, classId: name } : a)),
        );
        setActiveSlots((prev) =>
          prev.map((s) => (s.classId.trim().toUpperCase() === oldUpper ? { ...s, classId: name } : s)),
        );
        setPublishedSlots((prev) =>
          prev.map((s) => (s.classId.trim().toUpperCase() === oldUpper ? { ...s, classId: name } : s)),
        );
      }

      try {
        await fetch('/api/classes', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            oldNama: oldUpper,
            newNama: name,
            gender: inpClassGender,
            kategori: inpClassKategori,
          }),
        });
        emitDataMutated();
        onPublished();
      } catch {
        // local state updated regardless
      }

      setEditingClassOriginalName(null);
      setInpClassName('');
      notify(`Kelas ${oldUpper} berhasil diperbarui menjadi ${name}.`, 'success');
      return;
    }

    // Mode Tambah Kelas Baru
    setRemovedClassNames((prev) => {
      const next = new Set(prev);
      next.delete(name);
      return next;
    });
    setCustomClasses((prev) => [
      ...prev.filter((c) => c.name !== name),
      {
        id: `CC_${Date.now()}`,
        name,
        level: inpClassLevel,
        gender: inpClassGender,
        kategori: inpClassKategori,
        pengampuList: [],
      },
    ]);
    try {
      await fetch('/api/classes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nama: name,
          gender: inpClassGender,
          kategori: inpClassKategori,
        }),
      });
      emitDataMutated();
      onPublished();
    } catch {
      // local state updated regardless
    }
    setInpClassName('');
    notify(
      `${inpClassKategori === 'Al-Quran' ? "Kelas/Kelompok Al-Qur'an" : 'Kelas Akademik'} ${name} (${inpClassLevel} · ${inpClassGender}) berhasil ditambahkan.`,
      'success',
    );
  };

  const handleDeleteClass = async (className: string) => {
    const upper = className.trim().toUpperCase();
    setRemovedClassNames((prev) => new Set(prev).add(upper));
    setCustomClasses((prev) => prev.filter((c) => c.name !== upper));
    setAssignments((prev) => prev.filter((a) => a.classId.trim().toUpperCase() !== upper));
    setActiveSlots((prev) => prev.filter((s) => s.classId.trim().toUpperCase() !== upper));
    if (editingClassOriginalName === upper) {
      handleCancelEditClass();
    }
    try {
      await fetch('/api/classes', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama: upper }),
      });
      emitDataMutated();
      onPublished();
    } catch {
      // local state updated regardless
    }
    notify(`Kelas ${upper} dihapus dari daftar kelas & penjadwalan.`, 'info');
  };

  const handleAddSubject = (e: React.FormEvent) => {
    e.preventDefault();
    const name = inpSubjName.trim().toUpperCase();
    const code = inpSubjCode.trim().toUpperCase() || makeSubjectCode(name);
    if (!name) return;
    setRemovedSubjectNames((prev) => {
      const next = new Set(prev);
      next.delete(name);
      return next;
    });
    setCustomSubjects((prev) => [
      ...prev.filter((s) => s.name !== name),
      {
        id: `CS_${Date.now()}`,
        code,
        name,
        color: inpSubjColor,
        kategori: inpSubjKategori,
      },
    ]);
    setInpSubjName('');
    setInpSubjCode('');
    setAsgSubjectName(name);
    notify(`Mata pelajaran ${name} (${code}) berhasil ditambahkan.`, 'success');
  };

  const handleDeleteSubject = (subjName: string) => {
    const upper = subjName.trim().toUpperCase();
    setRemovedSubjectNames((prev) => new Set(prev).add(upper));
    setCustomSubjects((prev) => prev.filter((s) => s.name !== upper));
    setAssignments((prev) => prev.filter((a) => a.subjectId.trim().toUpperCase() !== upper));
    setActiveSlots((prev) => prev.filter((s) => s.subjectId.trim().toUpperCase() !== upper));
    notify(`Mata pelajaran ${upper} dihapus.`, 'info');
  };

  // ============================================================================
  // Handlers: Teacher Unavailability Modal
  // ============================================================================
  const getTeacherUnavailableSet = (teacherName: string): Set<string> => {
    const upper = (teacherName || '').trim().toUpperCase();
    const found = constraints.find((c) => c.teacherId.toUpperCase() === upper);
    return new Set(found?.unavailableSlots || []);
  };

  const toggleTeacherUnavailableSlot = (teacherName: string, day: number, period: number) => {
    const cleanT = teacherName.trim().toUpperCase();
    if (!cleanT) return;
    const slotKey = `${day}-${period}`;
    setConstraints((prev) => {
      const existing = prev.find((c) => c.teacherId.toUpperCase() === cleanT);
      if (!existing) {
        return [...prev, { teacherId: cleanT, unavailableSlots: [slotKey] }];
      }
      const hasSlot = existing.unavailableSlots.includes(slotKey);
      const nextSlots = hasSlot
        ? existing.unavailableSlots.filter((s) => s !== slotKey)
        : [...existing.unavailableSlots, slotKey];
      return prev
        .map((c) => (c.teacherId.toUpperCase() === cleanT ? { ...c, unavailableSlots: nextSlots } : c))
        .filter((c) => c.unavailableSlots.length > 0);
    });
  };

  const toggleTeacherWholeDayUnavailable = (teacherName: string, day: number) => {
    const cleanT = teacherName.trim().toUpperCase();
    if (!cleanT) return;
    const maxP = dayLimits[day] || periodsPerDay;
    const dayKeys = Array.from({ length: maxP }, (_, idx) => `${day}-${idx + 1}`);
    setConstraints((prev) => {
      const existing = prev.find((c) => c.teacherId.toUpperCase() === cleanT);
      const currentSet = new Set(existing?.unavailableSlots || []);
      const allBlocked = dayKeys.every((k) => currentSet.has(k));
      if (allBlocked) {
        dayKeys.forEach((k) => currentSet.delete(k));
      } else {
        dayKeys.forEach((k) => currentSet.add(k));
      }
      const nextSlots = Array.from(currentSet);
      const without = prev.filter((c) => c.teacherId.toUpperCase() !== cleanT);
      return nextSlots.length > 0 ? [...without, { teacherId: cleanT, unavailableSlots: nextSlots }] : without;
    });
  };

  // ============================================================================
  // Handlers: Teaching Assignments (Beban Mengajar Multi-Kelas & KBM Al-Qur'an)
  // ============================================================================
  const toggleAsgClassSelection = (className: string) => {
    setAsgSelectedClasses((prev) =>
      prev.includes(className) ? prev.filter((c) => c !== className) : [...prev, className],
    );
  };

  const selectClassesByGrade = (grade: '10' | '11' | '12' | 'ALL') => {
    if (grade === 'ALL') {
      setAsgSelectedClasses(activeAsgClassPool.map((c) => c.name));
      return;
    }
    const targetLevel = grade === '12' ? 'Kelas 12' : grade === '11' ? 'Kelas 11' : 'Kelas 10';
    const matching = activeAsgClassPool.filter((c) => c.level === targetLevel).map((c) => c.name);
    setAsgSelectedClasses(matching);
  };

  const handleAddAssignment = (e: React.FormEvent) => {
    e.preventDefault();
    const tch = asgTeacherName.trim().toUpperCase();
    const finalSubj = (asgCustomSubject.trim() || asgSubjectName.trim()).toUpperCase();
    if (!tch) {
      notify('Pilih nama guru terlebih dahulu.', 'error');
      return;
    }
    if (!finalSubj) {
      notify('Pilih atau ketik nama mata pelajaran.', 'error');
      return;
    }
    if (asgSelectedClasses.length === 0) {
      notify('Pilih minimal 1 kelas tujuan.', 'error');
      return;
    }

    // If custom subject was typed, also register it in masterSubjects
    if (asgCustomSubject.trim()) {
      setCustomSubjects((prev) => [
        ...prev.filter((s) => s.name !== finalSubj),
        {
          id: `CS_${Date.now()}`,
          code: makeSubjectCode(finalSubj),
          name: finalSubj,
          color: asgKategori === 'Al-Quran' ? 'emerald' : 'indigo',
          kategori: asgKategori,
        },
      ]);
      setAsgSubjectName(finalSubj);
      setAsgCustomSubject('');
    }

    const isQuran =
      asgKategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(finalSubj);

    const newItems: Assignment[] = asgSelectedClasses.map((clsName, idx) => {
      const clsObj = masterClasses.find((c) => c.name === clsName);
      const inferredGender: Gender =
        clsObj?.gender || (/\b(PUTRI|AKHWAT|BANAT)\b/i.test(clsName) ? 'Putri' : 'Putra');

      // If KBM Al-Qur'an with Fixed Rule enabled, default to 2 JP x 3x Seminggu (Senin, Selasa, Rabu)
      const duration = isQuran && quranRule.enabled ? 2 : Math.max(1, Math.min(6, Number(asgDuration) || 2));
      const freq = isQuran && quranRule.enabled ? quranRule.days.length : Math.max(1, Math.min(6, Number(asgFreq) || 1));

      return {
        id: `ASG_MANUAL_${Date.now()}_${idx}`,
        classId: clsName.trim().toUpperCase(),
        teacherId: tch,
        subjectId: finalSubj,
        duration,
        freq,
        gender: inferredGender,
        kategori: isQuran ? 'Al-Quran' : 'Akademik',
      };
    });

    setAssignments((prev) => [...newItems, ...prev]);
    notify(
      `Berhasil menambahkan tugas ${finalSubj} (${tch}) untuk ${newItems.length} ${
        isQuran ? "Kelas/Kelompok Al-Qur'an" : 'Kelas Akademik'
      } (${newItems[0].duration} JP × ${newItems[0].freq || 1} = ${
        newItems[0].duration * (newItems[0].freq || 1)
      } JP/kelas).`,
      'success',
    );
  };

  const handleApplySequentialQuranScheduleNow = () => {
    const fixedSlots = buildFixedQuranSequentialSlots({
      rule: { ...quranRule, enabled: true },
      allClasses: masterClasses.map((c) => c.name),
      academicClasses: masterAcademicClasses.map((c) => c.name),
      quranClasses: masterQuranClasses.map((c) => c.name),
      quranClassTeacherBindings,
      assignments,
      existingSlots: activeSlots,
      scopeGender,
    });

    setQuranRule((prev) => ({ ...prev, enabled: true }));

    // Merge fixed Al-Qur'an slots into activeSlots and remove any Academic slot occupying the locked Senin–Kamis rotating Al-Qur'an periods
    const fixedKeySet = new Set(
      fixedSlots.map((fs) => `${fs.classId.toUpperCase()}|${fs.day}|${fs.period}`),
    );
    const knownQuranSet = new Set(masterQuranClasses.map((c) => c.name));
    const knownAcademicSet = new Set(masterAcademicClasses.map((c) => c.name));

    const remainingSlots = activeSlots.filter((s) => {
      if (s.kategori === 'Al-Quran' && quranRule.days.includes(s.day)) return false;
      if (fixedKeySet.has(`${s.classId.toUpperCase()}|${s.day}|${s.period}`)) return false;
      // Clear any Academic slot occupying the grade's reserved rotating Al-Qur'an window on Senin–Kamis
      if (
        !isQuranClassName(s.classId, knownQuranSet, knownAcademicSet) &&
        quranRule.days.includes(s.day)
      ) {
        const grade = detectClassGradeLevel(s.classId);
        const [pStart, pEnd] = getQuranGradePeriodsForDay(quranRule, s.day, grade);
        if (s.period >= pStart && s.period <= pEnd) return false;
      }
      return true;
    });

    setActiveSlots([...fixedSlots, ...remainingSlots]);
    setTimetableStatus('draft');
    notify(
      `Jadwal Paten & Rotasi KBM Al-Qur'an (Senin–Kamis · 2 JP/hari berputar per Angkatan 10, 11, 12) berhasil dikunci pada Kelompok Halaqah (${fixedSlots.length} JP)!`,
      'success',
    );
  };

  // ============================================================================
  // Handlers: Core Timetable Generator (MRV) & Publish
  // ============================================================================
  const handleRunGenerator = () => {
    const t0 = performance.now();
    if (assignments.length === 0 && !quranRule.enabled) {
      notify('Belum ada data pembagian tugas mengajar!', 'error');
      return;
    }

    // Build effective day limits
    const effectiveLimits: DayPeriodLimitMap = {};
    for (const d of [1, 2, 3, 4, 5, 6]) {
      effectiveLimits[d] = dayLimits[d] || periodsPerDay;
    }

    const res = generateTimetable(assignments, activeDays, effectiveLimits, constraints, {
      splitFourJp,
      preventSameDayDuplicateSubject: preventSameDayDuplicate,
      prioritizeMorningHeavy,
      optimizeLocalSearch,
      randomizeTieBreaking,
      breakAfterPeriod,
      maxBacktrackLimit: 50000,
      quranSequentialRule: quranRule,
      globalBlockedSlots,
      allClasses: masterClasses.map((c) => c.name),
      academicClasses: masterAcademicClasses.map((c) => c.name),
      quranClasses: masterQuranClasses.map((c) => c.name),
      quranClassTeacherBindings,
      knownTeachers: masterTeachers.map((t) => t.name),
      knownSubjects: masterSubjects.map((s) => s.name),
      scopeGender,
    });

    const elapsed = Math.max(1, Math.round(performance.now() - t0));
    // Layer 5: Only update Draft (activeSlots), keeping publishedSlots untouched for Portal Guru until Publish
    setActiveSlots(res.slots);
    setTimetableStatus('draft');
    setSwapSourceCell(null);

    if (res.success) {
      setLastGenerateLog({
        success: true,
        timeMs: elapsed,
        totalBlocks: res.stats.placedAssignments,
        totalJP: res.stats.totalJpPlaced,
        fixedQuranSlots: res.stats.fixedQuranSlotsCount,
        backtrackSteps: res.stats.backtrackSteps,
        maxBacktrackLimit: res.stats.maxBacktrackLimit,
        swapsApplied: res.stats.swapsApplied,
        timestamp: new Date().toLocaleString('id-ID'),
        message: `Berhasil menempatkan 100% (${res.stats.totalJpPlaced} JP total · ${res.stats.fixedQuranSlotsCount} JP KBM Al-Qur'an Rotasi Paten Senin–Kamis pada Kelompok Halaqah + ${
          res.stats.totalJpPlaced - res.stats.fixedQuranSlotsCount
        } JP KBM Reguler pada Rombel Reguler) tanpa bentrok dalam ${elapsed} ms (${res.stats.backtrackSteps.toLocaleString('id-ID')} langkah backtrack · ${res.stats.swapsApplied} optimasi local search).`,
      });
      notify(
        'Jadwal Draft otomatis berhasil dibuat 100% tanpa bentrok (Slot KBM Al-Qur\'an Senin–Kamis terkunci & KBM Reguler tersusun rapi)!',
        'success',
      );
    } else {
      const details: string[] = [];
      if (res.preflight.classOverloads.length > 0) {
        res.preflight.classOverloads.slice(0, 3).forEach((co) => details.push(co.message));
      }
      if (res.preflight.teacherOverloads.length > 0) {
        res.preflight.teacherOverloads.slice(0, 3).forEach((to) => details.push(to.message));
      }
      if (res.unplacedDetails.length > 0) {
        details.push(
          `${res.unplacedDetails.length} blok pertemuan gagal ditempatkan setelah ${res.stats.backtrackSteps.toLocaleString('id-ID')} iterasi (batas safeguard ${res.stats.maxBacktrackLimit.toLocaleString('id-ID')}). Lihat rincian alasan tiap mapel/guru di bawah.`,
        );
      }
      setLastGenerateLog({
        success: false,
        timeMs: elapsed,
        totalBlocks: res.stats.placedAssignments,
        totalJP: res.stats.totalJpPlaced,
        fixedQuranSlots: res.stats.fixedQuranSlotsCount,
        backtrackSteps: res.stats.backtrackSteps,
        maxBacktrackLimit: res.stats.maxBacktrackLimit,
        swapsApplied: res.stats.swapsApplied,
        timestamp: new Date().toLocaleString('id-ID'),
        message: `Terjadwal sebagian: ${res.stats.totalJpPlaced}/${res.stats.totalJpRequested} JP berhasil ditempatkan dalam ${elapsed} ms.`,
        details,
        unplacedDetails: res.unplacedDetails,
      });
      notify(
        `Jadwal disusun sebagian (${res.stats.totalJpPlaced}/${res.stats.totalJpRequested} JP). Cek rincian tugas gagal pada log hasil generate.`,
        'info',
      );
    }
  };

  const handlePublishToPortalAndSim = async () => {
    if (activeSlots.length === 0) {
      notify('Generate jadwal terlebih dahulu sebelum Publish!', 'error');
      return;
    }
    if (liveAudit.hardClashes > 0) {
      notify(
        `Masih terdapat ${liveAudit.hardClashes} bentrok jadwal. Klik Generate Jadwal Otomatis terlebih dahulu.`,
        'error',
      );
      return;
    }

    setPublishing(true);
    try {
      const compressedItems = compressSlotsToScheduleItems(activeSlots);
      const res = await fetch('/api/jadwal/publish-timetable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schedules: compressedItems,
          scopeGender,
          scopeKategori: 'Semua',
          replaceScope: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mem-publish jadwal ke server.');
      }

      // Layer 5: Promote draft (activeSlots) to official publishedSlots for Teacher Portal
      setPublishedSlots([...activeSlots]);
      setTimetableStatus('published');
      await fetchLatestSchedules(false);
      onPublished();
      emitDataMutated();

      if (auth.currentUser) {
        fetch('/api/firebase/snapshot')
          .then((r) => (r.ok ? r.json() : null))
          .then((snap) => (snap ? pushSnapshotToFirestore(snap) : null))
          .catch(() => {});
      }

      notify(
        `Jadwal berhasil di-PUBLISH (${data.publishedCount} blok KBM Akademik & Al-Qur'an)! Kini otomatis tayang di Portal Guru, Presensi & tersimpan di Firebase.`,
        'success',
      );
    } catch (err) {
      notify(`Gagal mem-publish jadwal: ${(err as Error).message}`, 'error');
    } finally {
      setPublishing(false);
    }
  };

  // Interactive cell click-to-swap in Class Matrix
  const handleMatrixCellSwap = (classId: string, day: number, period: number) => {
    const cleanClass = classId.trim().toUpperCase();
    const knownQuranSet = new Set(masterQuranClasses.map((c) => c.name));
    const knownAcademicSet = new Set(masterAcademicClasses.map((c) => c.name));
    const isAcademicCls = !isQuranClassName(cleanClass, knownQuranSet, knownAcademicSet);
    const grade = detectClassGradeLevel(cleanClass);
    const [qStart, qEnd] = getQuranGradePeriodsForDay(quranRule, day, grade);
    if (
      isAcademicCls &&
      quranRule.enabled &&
      quranRule.days.includes(day) &&
      period >= qStart &&
      period <= qEnd
    ) {
      notify(
        `Slot ${DAY_NUMBER_TO_NAME[day]} JP ${qStart}–${qEnd} terkunci paten untuk KBM Al-Qur'an / Halaqah (Kelas ${grade}).`,
        'error',
      );
      return;
    }

    if (!swapSourceCell || swapSourceCell.classId !== cleanClass) {
      setSwapSourceCell({ classId: cleanClass, day, period });
      return;
    }
    if (swapSourceCell.day === day && swapSourceCell.period === period) {
      setSwapSourceCell(null);
      return;
    }

    const sourceSlot = activeSlots.find(
      (s) =>
        s.classId.toUpperCase() === cleanClass &&
        s.day === swapSourceCell.day &&
        s.period === swapSourceCell.period,
    );
    const destSlot = activeSlots.find(
      (s) => s.classId.toUpperCase() === cleanClass && s.day === day && s.period === period,
    );

    if (!sourceSlot && !destSlot) {
      setSwapSourceCell(null);
      return;
    }

    const nextSlots = activeSlots.map((s) => {
      if (
        sourceSlot &&
        s.classId.toUpperCase() === cleanClass &&
        s.day === swapSourceCell.day &&
        s.period === swapSourceCell.period
      ) {
        return { ...s, day, period, isFixedQuran: false };
      }
      if (
        destSlot &&
        s.classId.toUpperCase() === cleanClass &&
        s.day === day &&
        s.period === period
      ) {
        return { ...s, day: swapSourceCell.day, period: swapSourceCell.period, isFixedQuran: false };
      }
      return s;
    });

    setActiveSlots(nextSlots);
    setTimetableStatus('draft');
    setSwapSourceCell(null);
    notify(
      `Slot ${DAY_NUMBER_TO_NAME[swapSourceCell.day]} JP ${swapSourceCell.period} ↔ ${DAY_NUMBER_TO_NAME[day]} JP ${period} (${cleanClass}) berhasil ditukar.`,
      'info',
    );
  };

  // ============================================================================
  // Reusable Timetable Grid Renderer (Matches SmartTimetable HTML)
  // ============================================================================
  const renderTimetableGrid = (
    type: 'class' | 'teacher',
    targetName: string,
    sourceSlots: ScheduleSlot[] = activeSlots,
    readOnly = false,
    kategoriFilter?: 'Akademik' | 'Al-Quran',
  ) => {
    const cleanTarget = (targetName || '').trim().toUpperCase();
    const maxP = Math.max(periodsPerDay, ...activeDays.map((d) => dayLimits[d] || periodsPerDay));
    const canSwap = type === 'class' && !readOnly;
    const knownQuranSet = new Set(masterQuranClasses.map((c) => c.name));
    const knownAcademicSet = new Set(masterAcademicClasses.map((c) => c.name));
    const isTargetAcademicClass =
      type === 'class' && !isQuranClassName(cleanTarget, knownQuranSet, knownAcademicSet);
    const targetGrade = type === 'class' ? detectClassGradeLevel(cleanTarget) : '10';

    const DAY_HEADER_THEMES: Record<number, { bg: string; sub: string }> = {
      1: { bg: 'bg-emerald-600 text-white border-emerald-700', sub: 'text-emerald-100' },
      2: { bg: 'bg-sky-600 text-white border-sky-700', sub: 'text-sky-100' },
      3: { bg: 'bg-indigo-600 text-white border-indigo-700', sub: 'text-indigo-100' },
      4: { bg: 'bg-violet-600 text-white border-violet-700', sub: 'text-violet-100' },
      5: { bg: 'bg-teal-600 text-white border-teal-700', sub: 'text-teal-100' },
      6: { bg: 'bg-amber-600 text-white border-amber-700', sub: 'text-amber-100' },
    };

    const JP_PILL_COLORS: Record<number, string> = {
      1: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      2: 'bg-sky-100 text-sky-800 border-sky-200',
      3: 'bg-indigo-100 text-indigo-800 border-indigo-200',
      4: 'bg-violet-100 text-violet-800 border-violet-200',
      5: 'bg-amber-100 text-amber-800 border-amber-200',
      6: 'bg-rose-100 text-rose-800 border-rose-200',
      7: 'bg-teal-100 text-teal-800 border-teal-200',
      8: 'bg-cyan-100 text-cyan-800 border-cyan-200',
    };

    return (
      <div className="overflow-x-auto rounded-2xl border border-slate-200 shadow-2xs">
        <table className="w-full border-collapse min-w-[760px]">
          <thead>
            <tr>
              <th className="px-3 py-3 text-xs font-extrabold border border-slate-800 bg-slate-900 text-white w-16 text-center uppercase tracking-wider">
                Jam
              </th>
              <th className="px-3 py-3 text-xs font-extrabold border border-slate-800 bg-slate-800 text-slate-100 w-28 text-center uppercase tracking-wider">
                Waktu
              </th>
              {activeDays.map((d) => {
                const dayTheme = DAY_HEADER_THEMES[d] || DAY_HEADER_THEMES[1];
                return (
                  <th
                    key={d}
                    className={`px-3 py-3 text-xs font-extrabold border text-center uppercase tracking-wider ${dayTheme.bg}`}
                  >
                    <div>{DAY_NUMBER_TO_NAME[d]}</div>
                    <div className={`text-[10px] font-semibold mt-0.5 ${dayTheme.sub}`}>
                      Maks {dayLimits[d] || periodsPerDay} JP
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="bg-white">
            {Array.from({ length: maxP }, (_, idx) => idx + 1).map((p) => (
              <React.Fragment key={p}>
                <tr className="hover:bg-slate-50/40">
                  <td className="px-2.5 py-2.5 text-xs font-extrabold bg-slate-50 border border-slate-200 whitespace-nowrap text-center">
                    <span
                      className={`inline-flex items-center justify-center px-2 py-0.5 rounded-lg border text-[11px] font-extrabold ${
                        JP_PILL_COLORS[p] || 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      JP {p}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-xs font-semibold text-slate-600 bg-slate-50/70 border border-slate-200 whitespace-nowrap text-center font-mono">
                    {PERIOD_TIMES[p] || '-'}
                  </td>
                  {activeDays.map((d) => {
                    const dayMax = dayLimits[d] || periodsPerDay;
                    if (p > dayMax) {
                      return (
                        <td
                          key={`${d}-${p}`}
                          className="p-2 border border-slate-200 bg-slate-100/60 text-center text-[11px] text-slate-300"
                        >
                          —
                        </td>
                      );
                    }

                    const globalBlocked = globalBlockedSlots.find((gb) => gb.day === d && gb.period === p);
                    const matches = sourceSlots.filter(
                      (s) =>
                        s.day === d &&
                        s.period === p &&
                        (!kategoriFilter || s.kategori === kategoriFilter) &&
                        (type === 'class'
                          ? s.classId.trim().toUpperCase() === cleanTarget
                          : s.teacherId.trim().toUpperCase() === cleanTarget),
                    );
                    const slot = matches[0];
                    const isSwapSelected =
                      canSwap &&
                      swapSourceCell?.classId === cleanTarget &&
                      swapSourceCell.day === d &&
                      swapSourceCell.period === p;

                    if (!slot && globalBlocked) {
                      return (
                        <td
                          key={`${d}-${p}`}
                          className="p-1.5 border border-slate-200 bg-slate-100/80 text-center align-middle"
                        >
                          <div className="px-2 py-1.5 rounded-lg border border-slate-300 bg-slate-200/80 text-[10px] font-bold text-slate-700 flex items-center justify-center gap-1">
                            <Lock className="w-3 h-3 text-slate-600 shrink-0" />
                            <span>{globalBlocked.label}</span>
                          </div>
                        </td>
                      );
                    }

                    // Show locked rotating Al-Qur'an window on Jadwal Per Kelas (Rombel Reguler) on Senin–Kamis
                    const [reservedQStart, reservedQEnd] = getQuranGradePeriodsForDay(
                      quranRule,
                      d,
                      targetGrade,
                    );
                    if (
                      !slot &&
                      isTargetAcademicClass &&
                      quranRule.enabled &&
                      quranRule.days.includes(d) &&
                      p >= reservedQStart &&
                      p <= reservedQEnd
                    ) {
                      return (
                        <td
                          key={`${d}-${p}`}
                          className="p-1.5 border border-slate-200 bg-emerald-50/70 text-center align-middle"
                        >
                          <div className="px-2.5 py-2 rounded-xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50 to-teal-100/90 text-[10px] font-bold text-emerald-950 shadow-2xs">
                            <div className="flex items-center justify-center gap-1">
                              <Lock className="w-3 h-3 text-emerald-700 shrink-0" />
                              <span>KBM Al-Qur&apos;an / Halaqah</span>
                            </div>
                            <div className="text-[9px] font-semibold text-emerald-800 mt-0.5">
                              Angkatan Kelas {targetGrade} (Jam {reservedQStart}–{reservedQEnd}) · Slot Paten
                            </div>
                          </div>
                        </td>
                      );
                    }

                    if (!slot) {
                      return (
                        <td
                          key={`${d}-${p}`}
                          onClick={() => canSwap && handleMatrixCellSwap(cleanTarget, d, p)}
                          className={`p-2 border border-slate-200 text-center text-xs text-slate-300 transition-colors ${
                            canSwap ? 'cursor-pointer hover:bg-indigo-50/40' : ''
                          } ${isSwapSelected ? 'ring-2 ring-indigo-600 bg-indigo-50' : ''}`}
                        >
                          -
                        </td>
                      );
                    }

                    const col = getColorForSubject(slot.subjectId);
                    const isQuranSlot =
                      slot.kategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(slot.subjectId);

                    return (
                      <td
                        key={`${d}-${p}`}
                        onClick={() => type === 'class' && handleMatrixCellSwap(cleanTarget, d, p)}
                        title={
                          type === 'class'
                            ? 'Klik 2 sel pada tabel kelas ini untuk menukar posisi jam pelajaran'
                            : undefined
                        }
                        className={`p-1.5 border border-slate-200 align-top transition-all ${
                          type === 'class' ? 'cursor-pointer hover:brightness-95' : ''
                        } ${isSwapSelected ? 'ring-2 ring-indigo-600 bg-indigo-50/60' : ''}`}
                      >
                        <div className={`p-2.5 rounded-xl border-2 ${col.bg} ${col.border} h-full shadow-2xs`}>
                          {type === 'class' ? (
                            <>
                              <div className="flex items-start justify-between gap-1">
                                <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md ${col.badge}`}>
                                  {makeSubjectCode(slot.subjectId)}
                                </span>
                                {isQuranSlot && (d === 1 || d === 2 || d === 3 || d === 4) && (
                                  <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold text-white shrink-0">
                                    <Lock className="w-2.5 h-2.5" />
                                    Paten
                                  </span>
                                )}
                              </div>
                              <div className={`text-xs font-extrabold ${col.text} leading-snug mt-1`}>
                                {slot.subjectId}
                              </div>
                              <div
                                className="text-[11px] font-semibold text-slate-700 mt-1 truncate bg-white/70 px-1.5 py-0.5 rounded-md border border-black/5"
                                title={slot.teacherId}
                              >
                                {slot.teacherId}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center justify-between gap-1">
                                <span className={`text-xs font-extrabold ${col.text}`}>
                                  {slot.classId}
                                </span>
                                <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md ${col.badge}`}>
                                  {makeSubjectCode(slot.subjectId)}
                                </span>
                              </div>
                              <div className="text-[11px] font-bold text-slate-700 mt-1 truncate bg-white/70 px-1.5 py-0.5 rounded-md border border-black/5">
                                {slot.subjectId}
                              </div>
                              {matches.length > 1 && (
                                <div className="text-[10px] font-bold text-emerald-700 mt-1">
                                  +{matches.length - 1} kelas paralel
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>

                {/* Break Row after breakAfterPeriod */}
                {breakAfterPeriod > 0 && p === breakAfterPeriod && p < maxP && (
                  <tr className="bg-gradient-to-r from-amber-50 via-yellow-50 to-amber-50">
                    <td
                      colSpan={activeDays.length + 2}
                      className="px-4 py-2 text-center text-xs font-extrabold text-amber-800 border border-amber-200 tracking-wider"
                    >
                      ☕ ISTIRAHAT (10:00 - 10:20) — Blok Jam Pelajaran Tidak Memotong Istirahat
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  // Filtered Lists for Master & Assignments (Separated by Akademik vs Al-Qur'an)
  const filteredMasterTeachers = useMemo(() => {
    const basePool =
      masterTeacherKategoriFilter === 'Akademik'
        ? masterAcademicTeachers
        : masterTeacherKategoriFilter === 'Al-Quran'
        ? masterQuranTeachers
        : masterTeachers;
    const q = teacherSearchQ.trim().toLowerCase();
    if (!q) return basePool;
    return basePool.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.code.toLowerCase().includes(q) ||
        t.peran.toLowerCase().includes(q) ||
        t.academicClasses.some((c) => c.toLowerCase().includes(q)) ||
        t.quranClasses.some((c) => c.toLowerCase().includes(q)),
    );
  }, [masterTeachers, masterAcademicTeachers, masterQuranTeachers, masterTeacherKategoriFilter, teacherSearchQ]);

  const filteredMasterClasses = useMemo(() => {
    const pool = masterClassKategoriFilter === 'Al-Quran' ? masterQuranClasses : masterAcademicClasses;
    const q = classSearchQ.trim().toLowerCase();
    if (!q) return pool;
    return pool.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.level.toLowerCase().includes(q) ||
        c.gender.toLowerCase().includes(q) ||
        c.pengampuList.some((p) => p.toLowerCase().includes(q)),
    );
  }, [masterClassKategoriFilter, masterAcademicClasses, masterQuranClasses, classSearchQ]);

  const filteredAssignments = useMemo(() => {
    return assignments.filter((a) => {
      if (a.kategori !== asgKategori) return false;
      if (asgFilterTeacher !== 'ALL' && a.teacherId.trim().toUpperCase() !== asgFilterTeacher) {
        return false;
      }
      const q = asgSearchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        a.classId.toLowerCase().includes(q) ||
        a.teacherId.toLowerCase().includes(q) ||
        a.subjectId.toLowerCase().includes(q)
      );
    });
  }, [assignments, asgKategori, asgFilterTeacher, asgSearchQuery]);

  // ============================================================================
  // Render
  // ============================================================================
  return (
    <div className="space-y-6">
      {/* Unavailability Modal (Layer 3: Teacher Unavailability Matrix + Whole-Day MGMP Block & Capacity Check) */}
      {unavailModalTeacher && (
        <div className="fixed inset-0 bg-[#0d1526]/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#131b2e] border border-[#dde3ec] dark:border-[#273454] rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            {(() => {
              const unavailSet = getTeacherUnavailableSet(unavailModalTeacher);
              const assignedJp = teacherJPMap[unavailModalTeacher.toUpperCase()] || 0;
              const availJp = Math.max(0, maxWeeklySlotsPerClass - unavailSet.size);
              const isOver = assignedJp > availJp;
              return (
                <>
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div>
                      <h3 className="text-lg font-bold text-[#16233f] dark:text-[#e8edf6]">
                        Matriks Ketidaksediaan Guru (Libur / MGMP / Izin)
                      </h3>
                      <p className="text-xs text-[#64748b] dark:text-[#98a6c4] mt-0.5">
                        <strong className="text-[#16233f] dark:text-[#e8edf6]">{unavailModalTeacher}</strong> — Klik sel untuk memblokir jam tertentu, atau klik tombol hari untuk memblokir <strong className="text-[#16233f] dark:text-[#e8edf6]">1 Hari Penuh (MGMP)</strong>.
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs font-mono-num">
                        <span className="px-2.5 py-1 rounded-lg bg-[#eef2fa] dark:bg-[#1d2b4d] text-[#243b73] dark:text-[#9bb4f5] font-semibold border border-[#cfd8e6] dark:border-[#2d3b5c]">
                          Beban Mengajar: {assignedJp} JP
                        </span>
                        <span
                          className={`px-2.5 py-1 rounded-lg font-semibold border ${
                            isOver
                              ? 'bg-[#fef4f5] dark:bg-[#2b1419] text-[#b42332] dark:text-[#fda4af] border-[#f5c2c7] dark:border-[#6e242c]'
                              : 'bg-[#f2fbf7] dark:bg-[#10291e] text-[#176944] dark:text-[#6ee7b7] border-[#bde5d3] dark:border-[#215940]'
                          }`}
                        >
                          Sisa Slot Tersedia: {availJp} JP ({unavailSet.size} Slot Libur)
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUnavailModalTeacher(null)}
                      className="p-2 rounded-lg hover:bg-[#f1f4f9] dark:hover:bg-[#19233d] text-[#64748b] dark:text-[#98a6c4] cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr>
                          <th className="px-3 py-2 text-xs font-bold text-[#4a5a75] dark:text-[#c7d3ea] bg-[#f8fafc] dark:bg-[#19233d] border border-[#dde3ec] dark:border-[#273454]">
                            Jam
                          </th>
                          {activeDays.map((d) => (
                            <th
                              key={d}
                              className="px-2 py-2 text-xs font-bold text-[#16233f] dark:text-[#e8edf6] bg-[#f8fafc] dark:bg-[#19233d] border border-[#dde3ec] dark:border-[#273454] text-center"
                            >
                              <div>{DAY_NUMBER_TO_NAME[d]}</div>
                              <button
                                type="button"
                                onClick={() => toggleTeacherWholeDayUnavailable(unavailModalTeacher, d)}
                                className="mt-1 px-2 py-0.5 rounded bg-white dark:bg-[#0f1629] hover:bg-[#fef4f5] dark:hover:bg-[#2b1419] text-[10px] font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:text-[#b42332] dark:hover:text-[#fda4af] border border-[#cfd8e6] dark:border-[#2d3b5c] cursor-pointer"
                              >
                                Libur Sehari
                              </button>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {Array.from({ length: periodsPerDay }, (_, idx) => idx + 1).map((p) => (
                          <tr key={p}>
                            <td className="px-3 py-2 text-xs font-mono-num font-semibold text-[#4a5a75] dark:text-[#c7d3ea] bg-[#f8fafc] dark:bg-[#0f1629] border border-[#dde3ec] dark:border-[#273454] text-center">
                              JP {p}
                            </td>
                            {activeDays.map((d) => {
                              const key = `${d}-${p}`;
                              const isUnavail = unavailSet.has(key);
                              return (
                                <td key={key} className="p-1.5 border border-[#dde3ec] dark:border-[#273454] text-center">
                                  <button
                                    type="button"
                                    onClick={() => toggleTeacherUnavailableSlot(unavailModalTeacher, d, p)}
                                    className={`w-full py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                                      isUnavail
                                        ? 'bg-[#b42332] text-white'
                                        : 'bg-[#f2fbf7] dark:bg-[#10291e] text-[#176944] dark:text-[#6ee7b7] hover:bg-[#e5f6ee] dark:hover:bg-[#143728]'
                                    }`}
                                  >
                                    {isUnavail ? 'Libur / Sibuk' : 'Tersedia'}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              );
            })()}

            <div className="flex justify-between items-center mt-5 pt-3 border-t border-[#dde3ec] dark:border-[#273454]">
              <button
                type="button"
                onClick={() =>
                  setConstraints((prev) =>
                    prev.filter((c) => c.teacherId.toUpperCase() !== unavailModalTeacher.toUpperCase()),
                  )
                }
                className="text-xs font-semibold text-[#b42332] dark:text-[#fda4af] hover:underline cursor-pointer"
              >
                Reset Semua Slot Tersedia
              </button>
              <button
                type="button"
                onClick={() => setUnavailModalTeacher(null)}
                className="px-5 py-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] text-white dark:text-[#0d1526] text-xs font-semibold hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] transition-colors cursor-pointer"
              >
                Selesai &amp; Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SmartTimetable Top Navigation Bar */}
      <div className="bg-white dark:bg-[#131b2e] rounded-xl border border-[#dde3ec] dark:border-[#273454] px-4 sm:px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#16233f] dark:bg-[#19233d] border border-[#243b73]/30 dark:border-[#34456c] text-[#f0c24b] flex items-center justify-center shrink-0">
              <CalendarClock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#16233f] dark:text-[#e8edf6] leading-tight">
                SmartTimetable — Generator Jadwal
              </h2>
              <p className="text-xs text-[#64748b] dark:text-[#98a6c4] mt-0.5">
                Penjadwalan otomatis (CSP MRV), rotasi Al-Qur&apos;an Senin–Kamis &amp; Portal Guru
              </p>
            </div>
          </div>

          {/* Wilayah Filter & Mode Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-[#f1f4f9] dark:bg-[#19233d] p-1 rounded-xl border border-[#dde3ec] dark:border-[#273454]">
              {(['Semua', 'Putra', 'Putri'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setScopeGender(g)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    scopeGender === g
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0d1526]'
                      : 'text-[#4a5a75] dark:text-[#98a6c4] hover:text-[#16233f] dark:hover:text-[#e8edf6]'
                  }`}
                >
                  {g === 'Semua' ? 'Semua Wilayah' : `Wilayah ${g}`}
                </button>
              ))}
            </div>

            <div className="flex items-center bg-[#f1f4f9] dark:bg-[#19233d] p-1 rounded-xl border border-[#dde3ec] dark:border-[#273454]">
              <button
                type="button"
                onClick={() => setMode('admin')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'admin'
                    ? 'bg-white dark:bg-[#0f1629] text-[#243b73] dark:text-[#9bb4f5] border border-[#dde3ec] dark:border-[#2d3b5c]'
                    : 'text-[#4a5a75] dark:text-[#98a6c4] hover:text-[#16233f] dark:hover:text-[#e8edf6]'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Mode Admin</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('teacher')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'teacher'
                    ? 'bg-white dark:bg-[#0f1629] text-[#243b73] dark:text-[#9bb4f5] border border-[#dde3ec] dark:border-[#2d3b5c]'
                    : 'text-[#4a5a75] dark:text-[#98a6c4] hover:text-[#16233f] dark:hover:text-[#e8edf6]'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Portal Guru</span>
              </button>
            </div>
          </div>

          {/* Right Status & Sync */}
          <div className="flex items-center gap-2">
            {timetableStatus === 'published' ? (
              <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-semibold bg-[#f2fbf7] dark:bg-[#10291e] text-[#176944] dark:text-[#6ee7b7] border border-[#bde5d3] dark:border-[#215940] whitespace-nowrap">
                Published
              </span>
            ) : (
              <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-semibold bg-[#fef9ec] dark:bg-[#2c220f] text-[#92600a] dark:text-[#fcd34d] border border-[#f5dca0] dark:border-[#6e5114] whitespace-nowrap">
                Draft
              </span>
            )}
            <button
              type="button"
              onClick={() => fetchLatestSchedules(true)}
              className="inline-flex h-9 items-center gap-1.5 px-3 rounded-lg text-xs font-semibold text-[#4a5a75] dark:text-[#c7d3ea] hover:text-[#243b73] dark:hover:text-[#9bb4f5] hover:bg-[#eef2fa] dark:hover:bg-[#19233d] border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] transition-colors cursor-pointer whitespace-nowrap"
              title="Muat ulang jadwal & daftar guru dari database SIM aktif"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Tarik Data SIM</span>
            </button>
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* MODE ADMIN VIEW */}
      {/* ==================================================================== */}
      {mode === 'admin' ? (
        <div className="space-y-6">
          {/* Admin 4 Sub-Navigation Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 bg-[#f1f4f9] dark:bg-[#19233d] p-1.5 rounded-xl border border-[#dde3ec] dark:border-[#273454]">
            {(
              [
                { id: 'master', label: '1. Master Data', icon: Database },
                { id: 'assignments', label: '2. Pembagian Tugas', icon: Briefcase },
                { id: 'generator', label: '3. Generator & Publish', icon: Cpu },
                { id: 'view', label: '4. Lihat & Download', icon: Download },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAdminTab(t.id)}
                  className={`flex-1 min-w-[150px] flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    adminTab === t.id
                      ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0d1526]'
                      : 'text-[#4a5a75] dark:text-[#98a6c4] hover:bg-white dark:hover:bg-[#131b2e] hover:text-[#16233f] dark:hover:text-[#e8edf6]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* ---------------------------------------------------------------- */}
          {/* TAB 1: MASTER DATA (Data Guru, Data Kelas, Mata Pelajaran)       */}
          {/* ---------------------------------------------------------------- */}
          {adminTab === 'master' && (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setMasterSubTab('teachers')}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
                    masterSubTab === 'teachers'
                      ? 'bg-[#16233f] dark:bg-[#9bb4f5] text-white dark:text-[#0d1526] border-[#16233f] dark:border-[#9bb4f5]'
                      : 'bg-white dark:bg-[#131b2e] text-[#4a5a75] dark:text-[#c7d3ea] border-[#dde3ec] dark:border-[#273454] hover:bg-[#f8fafc] dark:hover:bg-[#19233d]'
                  }`}
                >
                  Data Guru <span className="font-mono-num">(Akademik: {masterAcademicTeachers.length} · Al-Qur&apos;an: {masterQuranTeachers.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMasterSubTab('classes')}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
                    masterSubTab === 'classes'
                      ? 'bg-[#16233f] dark:bg-[#9bb4f5] text-white dark:text-[#0d1526] border-[#16233f] dark:border-[#9bb4f5]'
                      : 'bg-white dark:bg-[#131b2e] text-[#4a5a75] dark:text-[#c7d3ea] border-[#dde3ec] dark:border-[#273454] hover:bg-[#f8fafc] dark:hover:bg-[#19233d]'
                  }`}
                >
                  Data Kelas <span className="font-mono-num">(Akademik: {masterAcademicClasses.length} · Al-Qur&apos;an: {masterQuranClasses.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMasterSubTab('subjects')}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
                    masterSubTab === 'subjects'
                      ? 'bg-[#16233f] dark:bg-[#9bb4f5] text-white dark:text-[#0d1526] border-[#16233f] dark:border-[#9bb4f5]'
                      : 'bg-white dark:bg-[#131b2e] text-[#4a5a75] dark:text-[#c7d3ea] border-[#dde3ec] dark:border-[#273454] hover:bg-[#f8fafc] dark:hover:bg-[#19233d]'
                  }`}
                >
                  Mata Pelajaran <span className="font-mono-num">({masterSubjects.length})</span>
                </button>
              </div>

              {masterSubTab === 'teachers' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  {/* Left: Tambah / Edit Guru */}
                  <div className="bg-white dark:bg-[#131b2e] p-5 rounded-xl border border-[#dde3ec] dark:border-[#273454] h-fit">
                    <div className="flex items-center justify-between gap-2 mb-4">
                      <h3 className="font-bold text-slate-900 flex items-center gap-2">
                        {editingTeacherOriginalName ? (
                          <>
                            <Edit3 className="w-4 h-4 text-amber-600" />
                            <span>Edit Data Guru</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-4 h-4 text-indigo-600" />
                            <span>Tambah Guru (Akademik / Al-Qur&apos;an)</span>
                          </>
                        )}
                      </h3>
                      {editingTeacherOriginalName && (
                        <button
                          type="button"
                          onClick={handleCancelEditTeacher}
                          className="text-xs font-semibold text-slate-500 hover:text-rose-600"
                        >
                          Batal Edit
                        </button>
                      )}
                    </div>
                    {editingTeacherOriginalName && (
                      <div className="mb-3 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        Sedang mengedit: <b>{editingTeacherOriginalName}</b>. Perubahan nama otomatis memperbarui jadwal &amp; kelas terkait.
                      </div>
                    )}
                    <form onSubmit={handleAddTeacher} className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Kode / NIP Singkat
                        </label>
                        <input
                          type="text"
                          value={inpTeacherCode}
                          onChange={(e) => setInpTeacherCode(e.target.value)}
                          placeholder={`Contoh: GR${String(masterTeachers.length + 1).padStart(2, '0')}`}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Nama Lengkap &amp; Gelar
                        </label>
                        <input
                          type="text"
                          required
                          value={inpTeacherName}
                          onChange={(e) => setInpTeacherName(e.target.value)}
                          placeholder="Contoh: UST. AHMAD FAUZI, S.PD."
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Wilayah
                          </label>
                          <select
                            value={inpTeacherGender}
                            onChange={(e) => setInpTeacherGender(e.target.value as Gender | 'Semua')}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          >
                            <option value="Putra">Putra</option>
                            <option value="Putri">Putri</option>
                            <option value="Semua">Semua</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Kategori Guru
                          </label>
                          <select
                            value={inpTeacherRole}
                            onChange={(e) => setInpTeacherRole(e.target.value as 'Guru' | 'Pengampu Al-Quran')}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          >
                            <option value="Guru">Guru Akademik</option>
                            <option value="Pengampu Al-Quran">Guru Al-Qur&apos;an</option>
                          </select>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          className={`flex-1 py-2.5 rounded-xl text-white text-sm font-semibold transition ${
                            editingTeacherOriginalName
                              ? 'bg-amber-600 hover:bg-amber-700'
                              : 'bg-indigo-600 hover:bg-indigo-700'
                          }`}
                        >
                          {editingTeacherOriginalName ? 'Simpan Perubahan Guru' : 'Simpan Guru Baru'}
                        </button>
                        {editingTeacherOriginalName && (
                          <button
                            type="button"
                            onClick={handleCancelEditTeacher}
                            className="px-3 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-sm font-semibold hover:bg-slate-200"
                          >
                            Batal
                          </button>
                        )}
                      </div>
                    </form>
                  </div>

                  {/* Right: Daftar Guru Terpisah (Guru Akademik vs Guru Al-Qur'an) & Kelasnya */}
                  <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                      <div>
                        <h3 className="font-bold text-slate-900">
                          Daftar Guru &amp; Kelas yang Diampu ({filteredMasterTeachers.length})
                        </h3>
                        <p className="text-xs text-slate-500">
                          Guru Akademik terikat dengan <b>Kelas Akademik (Rombel)</b>, sedangkan Guru Al-Qur&apos;an terikat dengan <b>Kelas / Kelompok Al-Qur&apos;an</b>.
                        </p>
                      </div>
                      <div className="relative min-w-[220px]">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={teacherSearchQ}
                          onChange={(e) => setTeacherSearchQ(e.target.value)}
                          placeholder="Cari nama guru atau kelas..."
                          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:border-indigo-500 outline-none"
                        />
                      </div>
                    </div>

                    {/* Filter Tabs: Guru Akademik vs Guru Al-Qur'an */}
                    <div className="flex flex-wrap items-center gap-2 mb-4 p-1.5 rounded-xl bg-slate-100 border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setMasterTeacherKategoriFilter('Akademik')}
                        className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition ${
                          masterTeacherKategoriFilter === 'Akademik'
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Guru Akademik ({masterAcademicTeachers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMasterTeacherKategoriFilter('Al-Quran')}
                        className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition ${
                          masterTeacherKategoriFilter === 'Al-Quran'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Guru Al-Qur&apos;an ({masterQuranTeachers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMasterTeacherKategoriFilter('Semua')}
                        className={`py-1.5 px-3 rounded-lg text-xs font-bold transition ${
                          masterTeacherKategoriFilter === 'Semua'
                            ? 'bg-slate-800 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Semua ({masterTeachers.length})
                      </button>
                    </div>

                    <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="sticky top-0 bg-white z-10">
                          <tr className="border-b border-slate-200 text-xs text-slate-500">
                            <th className="py-2.5 px-3">Kode</th>
                            <th className="py-2.5 px-3">Nama Guru &amp; Kategori</th>
                            <th className="py-2.5 px-3">Kelas yang Diampu</th>
                            <th className="py-2.5 px-3">Beban KBM</th>
                            <th className="py-2.5 px-3">Batasan Jam</th>
                            <th className="py-2.5 px-3 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {filteredMasterTeachers.map((t) => {
                            const unavailCount = getTeacherUnavailableSet(t.name).size;
                            const acadJp = teacherAcademicJPMap[t.name] || 0;
                            const quranJp = teacherQuranJPMap[t.name] || 0;
                            const isShowingQuran =
                              masterTeacherKategoriFilter === 'Al-Quran' ||
                              (masterTeacherKategoriFilter === 'Semua' && t.isQuran && !t.isAcademic);
                            const displayedClasses =
                              masterTeacherKategoriFilter === 'Akademik'
                                ? t.academicClasses
                                : masterTeacherKategoriFilter === 'Al-Quran'
                                ? t.quranClasses
                                : [...t.academicClasses, ...t.quranClasses];
                            const displayedJp =
                              masterTeacherKategoriFilter === 'Akademik'
                                ? acadJp
                                : masterTeacherKategoriFilter === 'Al-Quran'
                                ? quranJp
                                : acadJp + quranJp;

                            return (
                              <tr key={t.name} className="hover:bg-slate-50">
                                <td className="py-3 px-3 font-semibold text-indigo-600 text-xs">
                                  {t.code}
                                </td>
                                <td className="py-3 px-3">
                                  <div className="font-semibold text-slate-800">{t.name}</div>
                                  <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                    {t.isAcademic && (
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
                                        Guru Akademik
                                      </span>
                                    )}
                                    {t.isQuran && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">
                                        Guru Al-Qur&apos;an
                                      </span>
                                    )}
                                    <span className="text-[11px] text-slate-500">· {t.gender}</span>
                                  </div>
                                </td>
                                <td className="py-3 px-3">
                                  {displayedClasses.length > 0 ? (
                                    <div className="flex flex-wrap gap-1 max-w-[230px]">
                                      {displayedClasses.map((clsName) => {
                                        const isQCls = t.quranClasses.includes(clsName);
                                        return (
                                          <span
                                            key={clsName}
                                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                              isQCls
                                                ? 'bg-emerald-100 text-emerald-800'
                                                : 'bg-slate-100 text-slate-700'
                                            }`}
                                          >
                                            {clsName}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  ) : (
                                    <span className="text-[11px] text-slate-400 italic">
                                      Belum ada kelas terikat
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3">
                                  <span
                                    className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                                      isShowingQuran
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : 'bg-indigo-50 text-indigo-700'
                                    }`}
                                  >
                                    {displayedJp} JP
                                  </span>
                                </td>
                                <td className="py-3 px-3">
                                  <button
                                    type="button"
                                    onClick={() => setUnavailModalTeacher(t.name)}
                                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold ${
                                      unavailCount > 0
                                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                    }`}
                                  >
                                    <CalendarOff className="w-3.5 h-3.5" />
                                    {unavailCount > 0 ? `${unavailCount} Slot Libur` : 'Atur Libur'}
                                  </button>
                                </td>
                                <td className="py-3 px-3 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const targetKat: 'Akademik' | 'Al-Quran' = isShowingQuran
                                          ? 'Al-Quran'
                                          : 'Akademik';
                                        setAsgKategori(targetKat);
                                        setAsgTeacherName(t.name);
                                        setAsgFilterTeacher(t.name);
                                        if (targetKat === 'Al-Quran') {
                                          setAsgSubjectName("KBM AL-QUR'AN");
                                          setAsgDuration(2);
                                          setAsgFreq(3);
                                          if (t.quranClasses.length > 0) {
                                            setAsgSelectedClasses(t.quranClasses);
                                          }
                                        } else if (t.academicClasses.length > 0) {
                                          setAsgSelectedClasses(t.academicClasses);
                                        }
                                        setAdminTab('assignments');
                                      }}
                                      className={`px-2.5 py-1 rounded-lg text-white text-xs font-semibold transition ${
                                        isShowingQuran
                                          ? 'bg-emerald-600 hover:bg-emerald-700'
                                          : 'bg-indigo-600 hover:bg-indigo-700'
                                      }`}
                                    >
                                      {isShowingQuran ? "+ Tugas Al-Qur'an" : '+ Tugas Akademik'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleStartEditTeacher(t)}
                                      className="p-1.5 text-slate-500 hover:text-amber-600 rounded-lg hover:bg-amber-50"
                                      title="Edit data guru"
                                    >
                                      <Edit3 className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteTeacher(t.name)}
                                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                                      title="Hapus guru"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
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

              {masterSubTab === 'classes' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  {/* Left: Tambah / Edit Kelas (Akademik vs Al-Qur'an) */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs h-fit">
                    <div className="flex items-center justify-between gap-2 mb-4">
                      <h3 className="font-bold text-slate-900 flex items-center gap-2">
                        {editingClassOriginalName ? (
                          <>
                            <Edit3 className="w-4 h-4 text-amber-600" />
                            <span>Edit Data Kelas</span>
                          </>
                        ) : (
                          <>
                            <PlusCircle className="w-4 h-4 text-indigo-600" />
                            <span>Tambah Kelas (Akademik / Al-Qur&apos;an)</span>
                          </>
                        )}
                      </h3>
                      {editingClassOriginalName && (
                        <button
                          type="button"
                          onClick={handleCancelEditClass}
                          className="text-xs font-semibold text-slate-500 hover:text-rose-600"
                        >
                          Batal Edit
                        </button>
                      )}
                    </div>
                    {editingClassOriginalName && (
                      <div className="mb-3 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        Sedang mengedit kelas: <b>{editingClassOriginalName}</b>. Perubahan nama kelas otomatis diterapkan ke jadwal &amp; siswa.
                      </div>
                    )}
                    <form onSubmit={handleAddClass} className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Kategori Kelas
                        </label>
                        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200">
                          <button
                            type="button"
                            onClick={() => {
                              setInpClassKategori('Akademik');
                              setMasterClassKategoriFilter('Akademik');
                            }}
                            className={`py-1.5 rounded-lg text-xs font-bold transition ${
                              inpClassKategori === 'Akademik'
                                ? 'bg-indigo-600 text-white shadow-2xs'
                                : 'text-slate-600'
                            }`}
                          >
                            Kelas Akademik
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setInpClassKategori('Al-Quran');
                              setMasterClassKategoriFilter('Al-Quran');
                            }}
                            className={`py-1.5 rounded-lg text-xs font-bold transition ${
                              inpClassKategori === 'Al-Quran'
                                ? 'bg-emerald-600 text-white shadow-2xs'
                                : 'text-slate-600'
                            }`}
                          >
                            Kelas Al-Qur&apos;an
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          {inpClassKategori === 'Al-Quran'
                            ? "Nama Kelas / Kelompok Al-Qur'an"
                            : 'Nama Kelas Akademik (Rombel)'}
                        </label>
                        <input
                          type="text"
                          required
                          value={inpClassName}
                          onChange={(e) => setInpClassName(e.target.value)}
                          placeholder={
                            inpClassKategori === 'Al-Quran'
                              ? 'Contoh: 10-08 PUTRA / 10-01 PUTRI'
                              : 'Contoh: 10 ABU BAKAR AS-SHIDDIQ'
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Tingkat (Jadwal Qur&apos;an)
                          </label>
                          <select
                            value={inpClassLevel}
                            onChange={(e) =>
                              setInpClassLevel(e.target.value as 'Kelas 10' | 'Kelas 11' | 'Kelas 12')
                            }
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          >
                            <option value="Kelas 10">Kelas 10 (JP 1-2)</option>
                            <option value="Kelas 11">Kelas 11 (JP 3-4)</option>
                            <option value="Kelas 12">Kelas 12 (JP 5-6)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Wilayah
                          </label>
                          <select
                            value={inpClassGender}
                            onChange={(e) => setInpClassGender(e.target.value as Gender)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          >
                            <option value="Putra">Putra</option>
                            <option value="Putri">Putri</option>
                          </select>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          className={`flex-1 py-2.5 rounded-xl text-white text-sm font-semibold transition ${
                            editingClassOriginalName
                              ? 'bg-amber-600 hover:bg-amber-700'
                              : inpClassKategori === 'Al-Quran'
                              ? 'bg-emerald-600 hover:bg-emerald-700'
                              : 'bg-indigo-600 hover:bg-indigo-700'
                          }`}
                        >
                          {editingClassOriginalName
                            ? 'Simpan Perubahan Kelas'
                            : `Simpan ${inpClassKategori === 'Al-Quran' ? "Kelas Al-Qur'an" : 'Kelas Akademik'}`}
                        </button>
                        {editingClassOriginalName && (
                          <button
                            type="button"
                            onClick={handleCancelEditClass}
                            className="px-3 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-sm font-semibold hover:bg-slate-200"
                          >
                            Batal
                          </button>
                        )}
                      </div>
                    </form>
                  </div>

                  {/* Right: Daftar Kelas Terpisah (Rombel Akademik vs Kelompok Al-Qur'an) */}
                  <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                      <div>
                        <h3 className="font-bold text-slate-900">
                          Daftar Rombel Reguler (class_id) vs Kelompok Halaqah Al-Qur&apos;an (halaqah_id)
                        </h3>
                        <p className="text-xs text-slate-500">
                          Lihat, tambah, edit nama kelas, atau hapus kelas akademik maupun kelompok halaqah Al-Qur&apos;an.
                        </p>
                      </div>
                      <div className="relative min-w-[210px]">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={classSearchQ}
                          onChange={(e) => setClassSearchQ(e.target.value)}
                          placeholder="Cari nama kelas..."
                          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:border-indigo-500 outline-none"
                        />
                      </div>
                    </div>

                    {/* Switcher: Kelas Akademik vs Kelas Al-Qur'an */}
                    <div className="flex flex-wrap items-center gap-2 mb-4 p-1.5 rounded-xl bg-slate-100 border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setMasterClassKategoriFilter('Akademik')}
                        className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition ${
                          masterClassKategoriFilter === 'Akademik'
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Rombel KBM Reguler / class_id ({masterAcademicClasses.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMasterClassKategoriFilter('Al-Quran')}
                        className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition ${
                          masterClassKategoriFilter === 'Al-Quran'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Kelompok Halaqah Al-Qur&apos;an / halaqah_id ({masterQuranClasses.length})
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-[500px] overflow-y-auto">
                      {filteredMasterClasses.map((c) => {
                        const grade = detectClassGradeLevel(c.name);
                        const rotationSummary = formatQuranGradeRotationSummary(quranRule, grade);
                        const isQ = c.kategori === 'Al-Quran';
                        const isEditingThis = editingClassOriginalName === c.name;
                        return (
                          <div
                            key={c.name}
                            className={`p-3.5 rounded-xl border flex items-start justify-between gap-2 transition ${
                              isEditingThis
                                ? 'border-amber-400 bg-amber-50/60 ring-2 ring-amber-300'
                                : isQ
                                ? 'border-emerald-200 bg-emerald-50/40'
                                : 'border-slate-200 bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                    isQ
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-indigo-600 text-white'
                                  }`}
                                >
                                  {isQ ? 'Kelompok Halaqah (halaqah_id)' : 'Rombel Reguler (class_id)'}
                                </span>
                              </div>
                              <div className="font-bold text-slate-900 text-sm truncate mt-1">
                                {c.name}
                              </div>
                              <div className="text-xs text-slate-500">
                                {c.level} · {c.gender}
                              </div>
                              {isQ && c.pengampuList.length > 0 && (
                                <div className="mt-1 text-[11px] font-semibold text-emerald-800 truncate">
                                  Pembimbing: {c.pengampuList.join(', ')}
                                </div>
                              )}
                              <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                <Lock className="w-2.5 h-2.5 shrink-0" />
                                <span className="truncate" title={rotationSummary}>
                                  {isQ ? `Rotasi: ${rotationSummary}` : `Terkunci Halaqah: ${rotationSummary}`}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleStartEditClass(c)}
                                className="p-1.5 text-slate-500 hover:text-amber-600 rounded-lg hover:bg-amber-50"
                                title="Edit kelas"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteClass(c.name)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                                title="Hapus kelas"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {masterSubTab === 'subjects' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  {/* Left: Tambah Mapel */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs h-fit">
                    <h3 className="font-bold text-slate-900 mb-4 flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-indigo-600" />
                      <span>Tambah Mata Pelajaran</span>
                    </h3>
                    <form onSubmit={handleAddSubject} className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Kode Mapel
                        </label>
                        <input
                          type="text"
                          value={inpSubjCode}
                          onChange={(e) => setInpSubjCode(e.target.value)}
                          placeholder="Contoh: FIS / MTK / QUR"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Nama Mata Pelajaran
                        </label>
                        <input
                          type="text"
                          required
                          value={inpSubjName}
                          onChange={(e) => setInpSubjName(e.target.value)}
                          placeholder="Contoh: FISIKA / MATEMATIKA"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Kategori
                          </label>
                          <select
                            value={inpSubjKategori}
                            onChange={(e) =>
                              setInpSubjKategori(e.target.value as 'Akademik' | 'Al-Quran')
                            }
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          >
                            <option value="Akademik">KBM Akademik</option>
                            <option value="Al-Quran">KBM Al-Qur&apos;an</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Warna Label
                          </label>
                          <select
                            value={inpSubjColor}
                            onChange={(e) => setInpSubjColor(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          >
                            {SUBJECT_COLORS.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <button
                        type="submit"
                        className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition"
                      >
                        Simpan Mapel
                      </button>
                    </form>
                  </div>

                  {/* Right: Daftar Mapel */}
                  <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                    <h3 className="font-bold text-slate-900 mb-4">
                      Daftar Mata Pelajaran ({masterSubjects.length})
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[500px] overflow-y-auto">
                      {masterSubjects.map((s) => {
                        const col = getSubjectColorStyle(s.name, s.color);
                        return (
                          <div
                            key={s.name}
                            className={`p-3.5 rounded-xl border ${col.border} ${col.bg} flex items-center justify-between`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className={`px-2.5 py-1 rounded-lg text-xs font-bold ${col.badge}`}>
                                {s.code}
                              </span>
                              <div className="min-w-0">
                                <div className={`font-semibold text-sm truncate ${col.text}`}>
                                  {s.name}
                                </div>
                                <div className="text-[10px] text-slate-500">{s.kategori}</div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteSubject(s.name)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-white/60 shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ---------------------------------------------------------------- */}
          {/* TAB 2: PEMBAGIAN TUGAS (TERPISAH GURU AKADEMIK VS GURU AL-QUR'AN) */}
          {/* ---------------------------------------------------------------- */}
          {adminTab === 'assignments' && (
            <div className="space-y-5">
              {/* Top Category Switcher Banner: KBM Akademik vs KBM Al-Qur'an */}
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                    Mode Pembagian Tugas Guru &amp; Kelas Terpisah
                  </div>
                  <p className="text-xs text-slate-500">
                    Pilih kategori di sebelah kanan untuk memisahkan <b>Guru Akademik + Kelas Akademik (Rombel)</b> dengan <b>Guru Al-Qur&apos;an + Kelas/Kelompok Al-Qur&apos;an</b>.
                  </p>
                </div>
                <div className="flex items-center gap-2 bg-slate-100 p-1.5 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setAsgKategori('Akademik');
                      setAsgFilterTeacher('ALL');
                    }}
                    className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                      asgKategori === 'Akademik'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Guru &amp; Kelas Akademik ({masterAcademicTeachers.length} Guru · {masterAcademicClasses.length} Kelas)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAsgKategori('Al-Quran');
                      setAsgFilterTeacher('ALL');
                      setAsgSubjectName("KBM AL-QUR'AN");
                      setAsgDuration(2);
                      setAsgFreq(3);
                    }}
                    className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                      asgKategori === 'Al-Quran'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Guru &amp; Kelas Al-Qur&apos;an ({masterQuranTeachers.length} Guru · {masterQuranClasses.length} Kelompok)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Left Form: Tambah Beban Mengajar (Multi-Kelas & Mapel & Jumlah Jam KBM) */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs h-fit space-y-5">
                  <div>
                    <h3 className="font-bold text-slate-900 mb-1 flex items-center gap-2">
                      <Plus className="w-4 h-4 text-indigo-600" />
                      <span>
                        {asgKategori === 'Al-Quran'
                          ? "Tambah Tugas Guru Al-Qur'an"
                          : 'Tambah Tugas Guru Akademik'}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-500">
                      {asgKategori === 'Al-Quran'
                        ? "Pilih Guru Al-Qur'an dan Kelompok Halaqah (halaqah_id) binaannya (otomatis mengikuti rotasi paten Senin–Kamis sesuai angkatan)."
                        : 'Pilih Guru Akademik, Mata Pelajaran Reguler, dan Rombel Reguler (class_id) tujuan.'}
                    </p>
                  </div>

                  <form onSubmit={handleAddAssignment} className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        1. Pilih {asgKategori === 'Al-Quran' ? "Guru Al-Qur'an" : 'Guru Akademik'} ({activeAsgTeacherPool.length} Guru)
                      </label>
                      <select
                        value={asgTeacherName}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          setAsgTeacherName(nextName);
                          const found = activeAsgTeacherPool.find((t) => t.name === nextName);
                          const bound =
                            asgKategori === 'Al-Quran'
                              ? found?.quranClasses || []
                              : found?.academicClasses || [];
                          if (bound.length > 0) {
                            setAsgSelectedClasses(bound);
                          }
                        }}
                        required
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-medium"
                      >
                        {activeAsgTeacherPool.map((t) => {
                          const jp =
                            asgKategori === 'Al-Quran'
                              ? teacherQuranJPMap[t.name] || 0
                              : teacherAcademicJPMap[t.name] || 0;
                          return (
                            <option key={t.name} value={t.name}>
                              {t.name} ({t.code} · {jp} JP)
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        2. Mata Pelajaran {asgKategori === 'Al-Quran' ? "Al-Qur'an" : 'Akademik'}
                      </label>
                      <select
                        value={asgSubjectName}
                        onChange={(e) => setAsgSubjectName(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm mb-2"
                      >
                        {activeAsgSubjectPool.map((s) => (
                          <option key={s.name} value={s.name}>
                            {s.name} ({s.code})
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={asgCustomSubject}
                        onChange={(e) => setAsgCustomSubject(e.target.value)}
                        placeholder="Atau ketik nama mapel baru di sini..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:border-indigo-500 outline-none"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-slate-600">
                          3. Pilih {asgKategori === 'Al-Quran' ? "Kelas/Kelompok Al-Qur'an" : 'Kelas Akademik'} ({asgSelectedClasses.length} dipilih)
                        </label>
                        {asgSelectedClasses.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setAsgSelectedClasses([])}
                            className="text-[11px] font-semibold text-rose-600 hover:underline"
                          >
                            Reset Pilihan
                          </button>
                        )}
                      </div>

                      {/* Quick select buttons by Teacher's Bound Classes or Grade Level */}
                      <div className="flex flex-wrap gap-1 mb-2">
                        {(() => {
                          const currentT = activeAsgTeacherPool.find((t) => t.name === asgTeacherName);
                          const bound =
                            asgKategori === 'Al-Quran'
                              ? currentT?.quranClasses || []
                              : currentT?.academicClasses || [];
                          if (bound.length === 0) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => setAsgSelectedClasses(bound)}
                              className="px-2 py-1 rounded-lg bg-emerald-100 text-emerald-800 hover:bg-emerald-200 text-[11px] font-bold"
                            >
                              Kelas Binaan Guru Ini ({bound.length})
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => selectClassesByGrade('10')}
                          className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-[11px] font-semibold text-slate-700"
                        >
                          Semua Kls 10
                        </button>
                        <button
                          type="button"
                          onClick={() => selectClassesByGrade('11')}
                          className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-[11px] font-semibold text-slate-700"
                        >
                          Semua Kls 11
                        </button>
                        <button
                          type="button"
                          onClick={() => selectClassesByGrade('12')}
                          className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-[11px] font-semibold text-slate-700"
                        >
                          Semua Kls 12
                        </button>
                        <button
                          type="button"
                          onClick={() => selectClassesByGrade('ALL')}
                          className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[11px] font-bold"
                        >
                          Pilih Semua ({activeAsgClassPool.length})
                        </button>
                      </div>

                      <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 p-2 space-y-1 bg-slate-50/60">
                        {activeAsgClassPool.map((c) => {
                          const checked = asgSelectedClasses.includes(c.name);
                          return (
                            <label
                              key={c.name}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition ${
                                checked
                                  ? asgKategori === 'Al-Quran'
                                    ? 'bg-emerald-600 text-white font-semibold'
                                    : 'bg-indigo-600 text-white font-semibold'
                                  : 'hover:bg-white text-slate-700'
                              }`}
                            >
                              <span className="flex items-center gap-2 truncate">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleAsgClassSelection(c.name)}
                                  className="rounded border-slate-300"
                                />
                                <span className="truncate">{c.name}</span>
                              </span>
                              <span
                                className={`text-[10px] shrink-0 ${
                                  checked ? 'text-white/90' : 'text-slate-400'
                                }`}
                              >
                                {c.level}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          4. JP / Pertemuan
                        </label>
                        <select
                          value={asgDuration}
                          onChange={(e) => setAsgDuration(Number(e.target.value))}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                        >
                          <option value={1}>1 JP</option>
                          <option value={2}>2 JP (Blok)</option>
                          <option value={3}>3 JP (Blok)</option>
                          <option value={4}>4 JP (2+2)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Frekuensi / Minggu
                        </label>
                        <select
                          value={asgFreq}
                          onChange={(e) => setAsgFreq(Number(e.target.value))}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                        >
                          <option value={1}>1x Seminggu</option>
                          <option value={2}>2x Seminggu</option>
                          <option value={3}>3x Seminggu</option>
                        </select>
                      </div>
                    </div>

                    <div className="rounded-xl bg-indigo-50/80 border border-indigo-200 px-3 py-2 text-xs text-indigo-900 flex items-center justify-between">
                      <span>Total Jam KBM:</span>
                      <span className="font-bold">
                        {asgDuration * asgFreq} JP / Kelas ({asgSelectedClasses.length * asgDuration * asgFreq} JP Total)
                      </span>
                    </div>

                    <button
                      type="submit"
                      className={`w-full py-2.5 rounded-xl text-white text-sm font-semibold transition ${
                        asgKategori === 'Al-Quran'
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'bg-indigo-600 hover:bg-indigo-700'
                      }`}
                    >
                      Tambahkan Tugas ke {asgSelectedClasses.length || 1}{' '}
                      {asgKategori === 'Al-Quran' ? "Kelas Al-Qur'an" : 'Kelas Akademik'}
                    </button>
                  </form>

                  {/* Ringkasan JP Per Kelas Sesuai Kategori Aktif */}
                  <div className="pt-5 border-t border-slate-200">
                    <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
                      Ringkasan Beban {asgKategori === 'Al-Quran' ? "Kelas Al-Qur'an" : 'Kelas Akademik'} (Maks {maxWeeklySlotsPerClass} JP)
                    </h4>
                    <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                      {activeAsgClassPool.map((c) => {
                        const jp = classJPMap[c.name] || 0;
                        const pct = Math.min(100, Math.round((jp / Math.max(1, maxWeeklySlotsPerClass)) * 100));
                        const over = jp > maxWeeklySlotsPerClass;
                        return (
                          <div key={c.name}>
                            <div className="flex justify-between text-xs font-medium mb-1">
                              <span className="truncate">{c.name}</span>
                              <span className={over ? 'text-rose-600 font-bold' : 'text-slate-600'}>
                                {jp} / {maxWeeklySlotsPerClass} JP
                              </span>
                            </div>
                            <div className="w-full bg-slate-100 rounded-full h-1.5">
                              <div
                                className={`h-1.5 rounded-full ${
                                  over
                                    ? 'bg-rose-500'
                                    : asgKategori === 'Al-Quran'
                                    ? 'bg-emerald-500'
                                    : 'bg-indigo-500'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right Column: Daftar Guru Kategori Aktif (Clickable Chips), Aturan Tetap KBM Al-Qur'an, & Tabel Tugas */}
                <div className="lg:col-span-2 space-y-6">
                  {/* Banner Aturan Jadwal Paten & Rotasi KBM Al-Qur'an (Senin–Kamis) */}
                  <div className="bg-emerald-50/90 border border-emerald-200 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-900 uppercase tracking-wide">
                        <Lock className="w-4 h-4 text-emerald-700" />
                        <span>Aturan Jadwal Paten &amp; Rotasi KBM Al-Qur&apos;an (Senin s.d. Kamis · 2 JP/Hari)</span>
                      </div>
                      <p className="text-xs text-emerald-800 leading-relaxed">
                        KBM Al-Qur&apos;an (Halaqah) berjalan serentak per Angkatan pada <b>Kelompok Halaqah (halaqah_id)</b> dan otomatis mengunci seluruh <b>Rombel Reguler (class_id)</b> angkatan terkait:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px] text-emerald-900 pt-0.5">
                        <div className="bg-white/80 border border-emerald-200 rounded-lg px-2.5 py-1">
                          <b>Kelas 10:</b> {formatQuranGradeRotationSummary(quranRule, '10')}
                        </div>
                        <div className="bg-white/80 border border-emerald-200 rounded-lg px-2.5 py-1">
                          <b>Kelas 11:</b> {formatQuranGradeRotationSummary(quranRule, '11')}
                        </div>
                        <div className="bg-white/80 border border-emerald-200 rounded-lg px-2.5 py-1">
                          <b>Kelas 12:</b> {formatQuranGradeRotationSummary(quranRule, '12')}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleApplySequentialQuranScheduleNow}
                      className="px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 whitespace-nowrap shrink-0 shadow-xs"
                    >
                      Terapkan Rotasi Al-Qur&apos;an (Senin–Kamis)
                    </button>
                  </div>

                  {/* Daftar Nama Guru Sesuai Kategori & Ringkasan Total JP Per Guru */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div>
                        <h3 className="font-bold text-slate-900">
                          Daftar {asgKategori === 'Al-Quran' ? "Guru Al-Qur'an & Kelompoknya" : 'Guru Akademik & Kelasnya'} ({activeAsgTeacherPool.length} Guru)
                        </h3>
                        <p className="text-xs text-slate-500">
                          Klik nama guru di bawah ini untuk memilih guru beserta kelas binaannya pada form sebelah kiri.
                        </p>
                      </div>
                      {asgFilterTeacher !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => setAsgFilterTeacher('ALL')}
                          className="text-xs font-semibold text-indigo-600 hover:underline"
                        >
                          Tampilkan Semua Guru {asgKategori}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-0.5">
                      {activeAsgTeacherPool.map((t) => {
                        const jp =
                          asgKategori === 'Al-Quran'
                            ? teacherQuranJPMap[t.name] || 0
                            : teacherAcademicJPMap[t.name] || 0;
                        const boundClasses =
                          asgKategori === 'Al-Quran' ? t.quranClasses : t.academicClasses;
                        const selected = asgTeacherName === t.name || asgFilterTeacher === t.name;
                        return (
                          <button
                            key={t.name}
                            type="button"
                            onClick={() => {
                              setAsgTeacherName(t.name);
                              if (boundClasses.length > 0) {
                                setAsgSelectedClasses(boundClasses);
                              }
                              setAsgFilterTeacher((prev) => (prev === t.name ? 'ALL' : t.name));
                            }}
                            className={`px-3 py-1.5 rounded-xl border text-xs flex items-center gap-2 transition ${
                              selected
                                ? asgKategori === 'Al-Quran'
                                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                  : 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white hover:border-indigo-300'
                            }`}
                          >
                            <span className="font-semibold">{t.name}</span>
                            {boundClasses.length > 0 && (
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded ${
                                  selected ? 'bg-black/20 text-white' : 'bg-slate-200/80 text-slate-700'
                                }`}
                              >
                                {boundClasses.slice(0, 2).join(', ')}
                                {boundClasses.length > 2 ? ` +${boundClasses.length - 2}` : ''}
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold ${
                                selected
                                  ? 'bg-white/20 text-white'
                                  : jp > 0
                                  ? asgKategori === 'Al-Quran'
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-indigo-100 text-indigo-700'
                                  : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {jp} JP
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Daftar Pembagian Tugas Table */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                      <div>
                        <h3 className="font-bold text-slate-900">
                          Daftar Tugas {asgKategori === 'Al-Quran' ? "Guru Al-Qur'an (Kelas Al-Qur'an)" : 'Guru Akademik (Kelas Akademik)'} ({filteredAssignments.length} Item)
                        </h3>
                        {asgKategori === 'Al-Quran' && quranClassTeacherBindings.length > 0 && (
                          <p className="text-xs text-emerald-700">
                            Termasuk {quranClassTeacherBindings.length} relasi Kelompok Halaqah (halaqah_id) &amp; Guru Pembimbing yang otomatis dikunci mengikuti rotasi Senin–Kamis.
                          </p>
                        )}
                      </div>
                      <div className="relative min-w-[220px]">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={asgSearchQuery}
                          onChange={(e) => setAsgSearchQuery(e.target.value)}
                          placeholder="Cari kelas, mapel, atau guru..."
                          className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs focus:border-indigo-500 outline-none"
                        />
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="sticky top-0 bg-white z-10">
                          <tr className="border-b border-slate-200 text-xs text-slate-500">
                            <th className="py-2 px-3">
                              {asgKategori === 'Al-Quran' ? 'Kelompok Halaqah (halaqah_id)' : 'Rombel Reguler (class_id)'}
                            </th>
                            <th className="py-2 px-3">Mata Pelajaran</th>
                            <th className="py-2 px-3">
                              {asgKategori === 'Al-Quran' ? "Guru Al-Qur'an" : 'Guru Akademik'}
                            </th>
                            <th className="py-2 px-3">Pola JP</th>
                            <th className="py-2 px-3 text-right">Hapus</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {filteredAssignments.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                                {asgKategori === 'Al-Quran'
                                  ? "Relasi Guru Al-Qur'an & Kelompok Halaqah otomatis dijadwalkan mengikuti rotasi Senin–Kamis saat klik Terapkan Rotasi Al-Qur'an atau Generate Jadwal. Anda juga dapat menambah tugas tambahan di sebelah kiri."
                                  : 'Belum ada tugas mengajar Guru Akademik untuk filter ini. Pilih guru di atas atau tambahkan tugas di sebelah kiri.'}
                              </td>
                            </tr>
                          ) : (
                            filteredAssignments.map((a) => {
                              const col = getColorForSubject(a.subjectId);
                              const freq = a.freq || 1;
                              const grade = detectClassGradeLevel(a.classId);
                              const isQuran =
                                a.kategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(a.subjectId);
                              const rotationSummary = formatQuranGradeRotationSummary(quranRule, grade);
                              return (
                                <tr key={a.id} className="hover:bg-slate-50">
                                  <td className="py-2.5 px-3">
                                    <div className="font-bold text-slate-800">{a.classId}</div>
                                    <div className="text-[10px] text-slate-400">
                                      Tingkat {grade} · {isQuran ? 'Kelompok Halaqah (halaqah_id)' : 'Rombel Reguler (class_id)'}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <span className={`px-2 py-0.5 rounded-md text-xs font-semibold ${col.badge}`}>
                                      {a.subjectId}
                                    </span>
                                    {isQuran && quranRule.enabled && (
                                      <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
                                        Rotasi Sen–Kam: {rotationSummary}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-slate-700 font-medium">{a.teacherId}</td>
                                  <td className="py-2.5 px-3 text-xs font-medium text-slate-600">
                                    {a.duration} JP × {freq} = <b>{a.duration * freq} JP</b>
                                  </td>
                                  <td className="py-2.5 px-3 text-right">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setAssignments((prev) => prev.filter((item) => item.id !== a.id))
                                      }
                                      className="p-1 text-slate-400 hover:text-rose-600"
                                    >
                                      <Trash2 className="w-4 h-4" />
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
                </div>
              </div>
            </div>
          )}

          {/* ---------------------------------------------------------------- */}
          {/* TAB 3: GENERATOR & PUBLISH                                       */}
          {/* ---------------------------------------------------------------- */}
          {adminTab === 'generator' && (
            <div className="space-y-6">
              {/* 4 Stats Cards (Matches SmartTimetable HTML) */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="text-xs font-semibold text-slate-500">Total Kelas</div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-1">
                    {masterClasses.length}
                  </div>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="text-xs font-semibold text-slate-500">Total Guru</div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-1">
                    {masterTeachers.length}
                  </div>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="text-xs font-semibold text-slate-500">Total Beban Mengajar</div>
                  <div className="text-2xl font-extrabold text-indigo-600 mt-1">
                    {activeSlots.length || totalRequestedJP} JP
                  </div>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="text-xs font-semibold text-slate-500">Status Portal Guru</div>
                  <div className="mt-1.5">
                    {timetableStatus === 'published' ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        PUBLISHED
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-700">
                        <Clock className="w-3.5 h-3.5" />
                        DRAFT
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Left Card: Pengaturan Slot Waktu & Aturan Jadwal Tetap Al-Qur'an */}
                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
                  <h3 className="font-bold text-slate-900 flex items-center gap-2">
                    <Sliders className="w-5 h-5 text-indigo-600" />
                    <span>Pengaturan Slot Waktu</span>
                  </h3>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Hari Aktif Sekolah
                    </label>
                    <select
                      value={activeDaysCount}
                      onChange={(e) => setActiveDaysCount(Number(e.target.value) as 5 | 6)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm"
                    >
                      <option value={5}>Senin – Jumat (5 Hari)</option>
                      <option value={6}>Senin – Sabtu (6 Hari)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Jumlah JP Per Hari
                    </label>
                    <select
                      value={periodsPerDay}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setPeriodsPerDay(val);
                        setDayLimits({ 1: val, 2: val, 3: val, 4: val, 5: Math.min(val, 6), 6: val });
                      }}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm"
                    >
                      {[6, 7, 8, 9, 10].map((n) => (
                        <option key={n} value={n}>
                          {n} Jam Pelajaran
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Jam Istirahat (Blok JP tidak memotong)
                    </label>
                    <select
                      value={breakAfterPeriod}
                      onChange={(e) => setBreakAfterPeriod(Number(e.target.value))}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm"
                    >
                      <option value={0}>Tanpa Istirahat</option>
                      <option value={3}>Setelah JP ke-3</option>
                      <option value={4}>Setelah JP ke-4 (10:00 - 10:20)</option>
                    </select>
                  </div>

                  {/* Aturan Jadwal Paten & Rotasi KBM Al-Qur'an (Senin–Kamis) */}
                  <div className="pt-3 border-t border-slate-200 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={quranRule.enabled}
                          onChange={(e) =>
                            setQuranRule((prev) => ({ ...prev, enabled: e.target.checked }))
                          }
                          className="mt-0.5 rounded border-slate-300 text-emerald-600"
                        />
                        <div>
                          <div className="text-xs font-bold text-slate-900">
                            Kunci Jadwal Paten &amp; Rotasi Al-Qur&apos;an (Senin–Kamis)
                          </div>
                          <div className="text-[11px] text-slate-500">
                            2 JP/hari serentak per Angkatan (Kelas 10, 11, 12) berputar di blok Jam 1–2, 3–4, dan 5–6.
                          </div>
                        </div>
                      </label>
                      {quranRule.enabled && (
                        <button
                          type="button"
                          onClick={() =>
                            setQuranRule({
                              ...DEFAULT_QURAN_SEQUENTIAL_RULE,
                              dailyRotation: {
                                1: { ...DEFAULT_QURAN_DAILY_ROTATION[1] },
                                2: { ...DEFAULT_QURAN_DAILY_ROTATION[2] },
                                3: { ...DEFAULT_QURAN_DAILY_ROTATION[3] },
                                4: { ...DEFAULT_QURAN_DAILY_ROTATION[4] },
                              },
                            })
                          }
                          className="text-[10px] font-bold text-emerald-700 hover:text-emerald-900 underline shrink-0"
                        >
                          Reset Default
                        </button>
                      )}
                    </div>

                    {quranRule.enabled && (
                      <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 p-3 space-y-2.5">
                        <div className="overflow-x-auto">
                          <table className="w-full text-[11px] border-collapse">
                            <thead>
                              <tr className="border-b border-emerald-200 text-emerald-950 font-bold">
                                <th className="py-1 pr-2 text-left">Hari</th>
                                <th className="py-1 px-1 text-center">Kelas 10</th>
                                <th className="py-1 px-1 text-center">Kelas 11</th>
                                <th className="py-1 pl-1 text-center">Kelas 12</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-emerald-100">
                              {(
                                [
                                  { day: 1, label: 'Senin' },
                                  { day: 2, label: 'Selasa' },
                                  { day: 3, label: 'Rabu' },
                                  { day: 4, label: 'Kamis' },
                                ] as const
                              ).map((dRow) => (
                                <tr key={dRow.day}>
                                  <td className="py-1.5 pr-2 font-bold text-emerald-950">
                                    {dRow.label}
                                  </td>
                                  {(['10', '11', '12'] as GradeLevelKey[]).map((gKey) => {
                                    const pair = getQuranGradePeriodsForDay(
                                      quranRule,
                                      dRow.day,
                                      gKey,
                                    ).join('-');
                                    return (
                                      <td key={gKey} className="py-1 px-0.5 text-center">
                                        <select
                                          value={pair}
                                          onChange={(e) => {
                                            const [s, end] = e.target.value.split('-').map(Number);
                                            setQuranRule((prev) => {
                                              const prevDaily = prev.dailyRotation || {
                                                1: { ...DEFAULT_QURAN_DAILY_ROTATION[1] },
                                                2: { ...DEFAULT_QURAN_DAILY_ROTATION[2] },
                                                3: { ...DEFAULT_QURAN_DAILY_ROTATION[3] },
                                                4: { ...DEFAULT_QURAN_DAILY_ROTATION[4] },
                                              };
                                              const prevDayMap = prevDaily[dRow.day] || {
                                                '10': [1, 2],
                                                '11': [3, 4],
                                                '12': [5, 6],
                                              };
                                              const nextDaily = {
                                                ...prevDaily,
                                                [dRow.day]: {
                                                  ...prevDayMap,
                                                  [gKey]: [s, end] as [number, number],
                                                },
                                              };
                                              return {
                                                ...prev,
                                                days: [1, 2, 3, 4],
                                                gradePeriods:
                                                  dRow.day === 1
                                                    ? {
                                                        ...prev.gradePeriods,
                                                        [gKey]: [s, end] as [number, number],
                                                      }
                                                    : prev.gradePeriods,
                                                dailyRotation: nextDaily,
                                              };
                                            });
                                          }}
                                          className="w-full rounded-md border border-emerald-300 bg-white px-1.5 py-1 text-[10px] font-bold text-emerald-900"
                                        >
                                          <option value="1-2">Jam 1–2</option>
                                          <option value="3-4">Jam 3–4</option>
                                          <option value="5-6">Jam 5–6</option>
                                        </select>
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <div className="text-[10px] text-emerald-800 pt-0.5 leading-relaxed">
                          Hari: <b>Senin s.d. Kamis</b> · Seluruh Rombel Reguler (X, XI, XII) otomatis terkunci pada jam Al-Qur&apos;an angkatannya sebelum generator menyusun KBM Reguler.
                        </div>
                      </div>
                    )}
                  </div>
                  {/* Layer 3: Global Blocked Slots (Upacara / Shalat Jumat / Jam Khusus) */}
                  <div className="pt-3 border-t border-slate-200 space-y-2.5">
                    <div className="text-xs font-bold text-slate-900">
                      Slot Terkunci Global (Time Blocking Sekolah)
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Kunci jam khusus secara global agar dilewati generator pada seluruh kelas:
                    </p>
                    <div className="space-y-1.5">
                      {[
                        { day: 4, period: 1, label: 'PEMBINAAN / APEL KAMIS (KAMIS JP 1)' },
                        { day: 5, period: 6, label: 'PERSIAPAN SHALAT JUMAT (JUMAT JP 6)' },
                        { day: 6, period: 7, label: 'EKSKUL / PRAMUKA (SABTU JP 7)' },
                      ].map((preset) => {
                        const active = globalBlockedSlots.some(
                          (b) => b.day === preset.day && b.period === preset.period,
                        );
                        return (
                          <label
                            key={`${preset.day}-${preset.period}`}
                            className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={() =>
                                toggleGlobalBlockedSlot(preset.day, preset.period, preset.label)
                              }
                              className="rounded border-slate-300 text-indigo-600"
                            />
                            <span>{preset.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right Card: Mesin Generator Otomatis, Pre-Flight Check & Publish */}
                <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900 text-lg flex items-center gap-2">
                      <Sparkles className="w-5 h-5 text-indigo-600" />
                      <span>Mesin Generator Otomatis (Heuristic Backtracking - MRV + 7 Lapisan Logika)</span>
                    </h3>
                    <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                      Algoritma menyusun jadwal secara otomatis dengan <b>7 lapisan validasi</b>: Pre-Flight Check kapasitas kelas &amp; guru, pemecahan blok JP &amp; anti-mapel ganda sehari, kunci jadwal rotasi paten <b>KBM Al-Qur&apos;an Senin–Kamis per angkatan</b> (2 JP/hari berputar di Jam 1–2, 3–4, 5–6), safeguard anti-hang <b>50.000 iterasi</b> dengan variasi acak, serta isolasi state <b>Draft Admin vs Published Portal Guru</b>.
                    </p>

                    {/* Layer 1: Pre-Flight Check Summary Badges */}
                    <div className="mt-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                          Status Pre-Flight Check (Kapasitas &amp; Integritas Data)
                        </span>
                        {preflightValidation.orphanAssignments.length > 0 && (
                          <button
                            type="button"
                            onClick={handleCleanOrphanAssignments}
                            className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-bold hover:bg-amber-700"
                          >
                            Bersihkan {preflightValidation.orphanAssignments.length} Orphan Data
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                        <div
                          className={`p-2.5 rounded-lg border flex items-center justify-between ${
                            preflightValidation.classOverloads.length === 0
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          <span className="font-semibold">1. Kapasitas Kelas</span>
                          <span className="font-bold">
                            {preflightValidation.classOverloads.length === 0
                              ? `Aman (≤${maxWeeklySlotsPerClass} JP)`
                              : `${preflightValidation.classOverloads.length} Overload`}
                          </span>
                        </div>
                        <div
                          className={`p-2.5 rounded-lg border flex items-center justify-between ${
                            preflightValidation.teacherOverloads.length === 0
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          <span className="font-semibold">2. Kapasitas Guru</span>
                          <span className="font-bold">
                            {preflightValidation.teacherOverloads.length === 0
                              ? 'Aman'
                              : `${preflightValidation.teacherOverloads.length} Overload`}
                          </span>
                        </div>
                        <div
                          className={`p-2.5 rounded-lg border flex items-center justify-between ${
                            preflightValidation.orphanAssignments.length === 0
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          <span className="font-semibold">3. Relasi Master</span>
                          <span className="font-bold">
                            {preflightValidation.orphanAssignments.length === 0
                              ? '100% Valid'
                              : `${preflightValidation.orphanAssignments.length} Orphan`}
                          </span>
                        </div>
                      </div>
                      {preflightValidation.allIssues.length > 0 && (
                        <ul className="text-[11px] text-rose-700 list-disc list-inside space-y-0.5 pt-1">
                          {preflightValidation.allIssues.slice(0, 4).map((iss, idx) => (
                            <li key={idx}>{iss.message}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Layer 2 & 4: Chunking, Anti-Duplicate & Randomized Variation Toggles */}
                    <div className="flex flex-wrap items-center gap-4 mt-4 pt-3 border-t border-slate-100 text-xs text-slate-700">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={splitFourJp}
                          onChange={(e) => setSplitFourJp(e.target.checked)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>Chunking: Pecah Mapel &ge; 4 JP menjadi 2+2</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={preventSameDayDuplicate}
                          onChange={(e) => setPreventSameDayDuplicate(e.target.checked)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>Anti-Mapel Ganda Sehari di Kelas Sama</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prioritizeMorningHeavy}
                          onChange={(e) => setPrioritizeMorningHeavy(e.target.checked)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>Prioritas Mapel Berat Pagi</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={optimizeLocalSearch}
                          onChange={(e) => setOptimizeLocalSearch(e.target.checked)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>Optimasi Local Search (Minimalkan Jeda)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={randomizeTieBreaking}
                          onChange={(e) => setRandomizeTieBreaking(e.target.checked)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>Variasi Jadwal Acak Saat Generate Ulang</span>
                      </label>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap gap-3 mt-6">
                      <button
                        type="button"
                        onClick={handleRunGenerator}
                        className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700 shadow-md shadow-indigo-200 transition"
                      >
                        <Zap className="w-4 h-4" />
                        {activeSlots.length > 0 ? 'Generate / Acak Variasi Jadwal Baru' : 'Generate Jadwal Otomatis'}
                      </button>

                      <button
                        type="button"
                        disabled={publishing || activeSlots.length === 0}
                        onClick={handlePublishToPortalAndSim}
                        className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 shadow-md shadow-emerald-200 transition disabled:opacity-50"
                      >
                        <Send className="w-4 h-4" />
                        {publishing ? 'Mem-publish...' : 'Publish ke Portal Guru & SIM'}
                      </button>

                      {timetableStatus === 'draft' && publishedSlots.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSlots([...publishedSlots]);
                            setTimetableStatus('published');
                            notify('Draft dibatalkan, kembali ke jadwal Published resmi.', 'info');
                          }}
                          className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-100 text-slate-700 font-semibold text-sm hover:bg-slate-200 transition"
                        >
                          <RotateCcw className="w-4 h-4" />
                          Kembalikan ke Jadwal Published
                        </button>
                      )}

                      {activeSlots.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setAdminTab('view')}
                          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-slate-100 text-slate-700 font-semibold text-sm hover:bg-slate-200 transition"
                        >
                          <Eye className="w-4 h-4" />
                          Lihat &amp; Download Jadwal
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Log Hasil Generate Terakhir & Laporan Tugas Gagal Spesifik (Layer 4) */}
                  <div className="mt-6 pt-5 border-t border-slate-200">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                        Log Hasil Generate &amp; Status Isolasi Draft vs Published
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">
                        Draft Admin: <b>{activeSlots.length} JP</b> · Tayang di Portal Guru (Published):{' '}
                        <b className="text-emerald-700">{publishedSlots.length} JP</b>
                      </span>
                    </div>
                    {lastGenerateLog ? (
                      <div
                        className={`p-4 rounded-xl border ${
                          lastGenerateLog.success
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}
                      >
                        <div className="flex items-center gap-2 font-bold text-sm">
                          {lastGenerateLog.success ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          )}
                          <span>{lastGenerateLog.message}</span>
                        </div>
                        {lastGenerateLog.details && lastGenerateLog.details.length > 0 && (
                          <ul className="list-disc list-inside text-xs mt-2 space-y-1">
                            {lastGenerateLog.details.map((d, i) => (
                              <li key={i}>{d}</li>
                            ))}
                          </ul>
                        )}
                        {lastGenerateLog.unplacedDetails && lastGenerateLog.unplacedDetails.length > 0 && (
                          <div className="mt-3 pt-2.5 border-t border-amber-200/80">
                            <div className="text-xs font-bold text-amber-950 mb-1.5">
                              Laporan Spesifik Tugas Gagal Masuk ({lastGenerateLog.unplacedDetails.length} Blok):
                            </div>
                            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                              {lastGenerateLog.unplacedDetails.map((ud, idx) => (
                                <div
                                  key={`${ud.assignment.id}_${idx}`}
                                  className="p-2 rounded-lg bg-white/80 border border-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                                >
                                  <span className="font-bold text-slate-800">
                                    {ud.assignment.subjectId} — Kelas {ud.assignment.classId} ({ud.assignment.teacherId} · {ud.assignment.duration} JP)
                                  </span>
                                  <span className="text-rose-700 font-medium">{ud.reason}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        <div className="text-xs mt-2 opacity-80">
                          Waktu generate: {lastGenerateLog.timestamp} · Iterasi Backtrack:{' '}
                          {(lastGenerateLog.backtrackSteps || 0).toLocaleString('id-ID')} /{' '}
                          {(lastGenerateLog.maxBacktrackLimit || 50000).toLocaleString('id-ID')} · Status Bentrok:{' '}
                          {liveAudit.hardClashes} Bentrok
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center justify-between gap-3">
                        <span>
                          Saat ini termuat <b>{activeSlots.length} JP</b> pada area kerja Admin ({liveAudit.hardClashes} bentrok) dan{' '}
                          <b>{publishedSlots.length} JP</b> tayang resmi di Portal Guru. Klik tombol{' '}
                          <b>&quot;Generate / Acak Variasi Jadwal Baru&quot;</b> untuk menyusun jadwal baru tanpa mengganggu Portal Guru.
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ---------------------------------------------------------------- */}
          {/* TAB 4: LIHAT & DOWNLOAD (TERPISAH AKADEMIK VS AL-QUR'AN)         */}
          {/* ---------------------------------------------------------------- */}
          {adminTab === 'view' && (
            <div className="space-y-6">
              {activeSlots.length === 0 ? (
                <div className="bg-white p-12 rounded-2xl border border-slate-200 text-center">
                  <div className="w-16 h-16 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-4">
                    <AlertCircle className="w-8 h-8" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900">Jadwal Belum Tersedia</h3>
                  <p className="text-sm text-slate-500 mt-1 mb-5">
                    Silakan generate jadwal otomatis terlebih dahulu pada tab Generator.
                  </p>
                  <button
                    type="button"
                    onClick={() => setAdminTab('generator')}
                    className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
                  >
                    Ke Halaman Generator
                  </button>
                </div>
              ) : (
                (() => {
                  const viewClassPool =
                    viewKategori === 'Al-Quran' ? masterQuranClasses : masterAcademicClasses;
                  const viewTeacherPool =
                    viewKategori === 'Al-Quran' ? masterQuranTeachers : masterAcademicTeachers;
                  const viewSlotsForExport = activeSlots.filter((s) => s.kategori === viewKategori);

                  return (
                    <>
                      {/* Top Category Switcher: Jadwal Akademik vs Jadwal Al-Qur'an */}
                      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                            Kategori Jadwal Terpisah (Guru &amp; Kelas)
                          </div>
                          <p className="text-xs text-slate-500">
                            Pilih kategori di sebelah kanan untuk melihat dan mengunduh <b>Jadwal Guru &amp; Kelas Akademik</b> atau <b>Jadwal Guru &amp; Kelas/Kelompok Al-Qur&apos;an</b> secara terpisah.
                          </p>
                        </div>
                        <div className="flex items-center gap-2 bg-slate-100 p-1.5 rounded-xl border border-slate-200">
                          <button
                            type="button"
                            onClick={() => {
                              setViewKategori('Akademik');
                              setSelectedClassFilter('all');
                              setSelectedTeacherFilter('all');
                            }}
                            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                              viewKategori === 'Akademik'
                                ? 'bg-indigo-600 text-white shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            KBM Akademik ({masterAcademicClasses.length} Kelas · {masterAcademicTeachers.length} Guru)
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setViewKategori('Al-Quran');
                              setSelectedClassFilter('all');
                              setSelectedTeacherFilter('all');
                            }}
                            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                              viewKategori === 'Al-Quran'
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            KBM Al-Qur&apos;an ({masterQuranClasses.length} Kelas · {masterQuranTeachers.length} Guru)
                          </button>
                        </div>
                      </div>

                      {/* Toolbar */}
                      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setViewSubTab('class')}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${
                              viewSubTab === 'class'
                                ? viewKategori === 'Al-Quran'
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'bg-indigo-600 text-white shadow-xs'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {viewKategori === 'Al-Quran'
                              ? `Jadwal Per Kelas Al-Qur'an (${viewClassPool.length})`
                              : `Jadwal Per Kelas Akademik (${viewClassPool.length})`}
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewSubTab('teacher')}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${
                              viewSubTab === 'teacher'
                                ? viewKategori === 'Al-Quran'
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'bg-indigo-600 text-white shadow-xs'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {viewKategori === 'Al-Quran'
                              ? `Jadwal Per Guru Al-Qur'an (${viewTeacherPool.length})`
                              : `Jadwal Per Guru Akademik (${viewTeacherPool.length})`}
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewSubTab('wallchart')}
                            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition ${
                              viewSubTab === 'wallchart'
                                ? 'bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-600 text-white shadow-xs'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            <LayoutGrid className="w-4 h-4" />
                            <span>Matriks Semua Kelas (1 Halaman)</span>
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {viewSubTab === 'class' && (
                            <select
                              value={selectedClassFilter}
                              onChange={(e) => setSelectedClassFilter(e.target.value)}
                              className="px-3 py-2 rounded-xl border border-slate-300 text-sm font-medium bg-white"
                            >
                              <option value="all">
                                Tampilkan Semua {viewKategori === 'Al-Quran' ? "Kelas Al-Qur'an" : 'Kelas Akademik'} ({viewClassPool.length})
                              </option>
                              {viewClassPool.map((c) => (
                                <option key={c.name} value={c.name}>
                                  {c.name} ({c.level})
                                </option>
                              ))}
                            </select>
                          )}
                          {viewSubTab === 'teacher' && (
                            <select
                              value={selectedTeacherFilter}
                              onChange={(e) => setSelectedTeacherFilter(e.target.value)}
                              className="px-3 py-2 rounded-xl border border-slate-300 text-sm font-medium bg-white"
                            >
                              <option value="all">
                                Tampilkan Semua {viewKategori === 'Al-Quran' ? "Guru Al-Qur'an" : 'Guru Akademik'} ({viewTeacherPool.length})
                              </option>
                              {viewTeacherPool.map((t) => (
                                <option key={t.name} value={t.name}>
                                  {t.name} ({t.code})
                                </option>
                              ))}
                            </select>
                          )}

                          {/* 1-PAGE MASTER TIMETABLE WALL POSTER DOWNLOAD */}
                          <button
                            type="button"
                            onClick={() => {
                              const targetClasses = viewClassPool.map((c) => ({
                                kelas: c.name,
                                gender: c.gender,
                                waliKelas: c.pengampuList[0] || undefined,
                              }));
                              const compressedItems: ScheduleItem[] = compressSlotsToScheduleItems(
                                viewSlotsForExport,
                              ).map((item, idx) => ({
                                ...item,
                                id: `POSTER_${idx + 1}`,
                              }));
                              downloadOnePageMasterTimetablePdf({
                                schedules: compressedItems.length > 0 ? compressedItems : liveSchedules,
                                classes: targetClasses,
                                wilayahLabel: `Wilayah ${scopeGender}`,
                                kategoriLabel: viewKategori === 'Al-Quran' ? "KBM Al-Qur'an" : 'KBM Akademik',
                              });
                              notify(
                                `Poster Time Table Semua Kelas (${targetClasses.length} Kelas dalam 1 Halaman) siap diunduh / dicetak untuk ditempel!`,
                                'success',
                              );
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-600 text-white text-sm font-bold hover:brightness-105 shadow-xs transition"
                            title="Download seluruh jadwal semua kelas dalam 1 halaman penuh untuk dicetak & ditempel di papan Time Table"
                          >
                            <Printer className="w-4 h-4" />
                            <span>Unduh Semua Kelas 1 Halaman (Siap Tempel)</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (viewSubTab === 'teacher') {
                                const targetTeachers =
                                  selectedTeacherFilter === 'all'
                                    ? viewTeacherPool.map((t) => t.name)
                                    : [selectedTeacherFilter];
                                downloadTimetablePdfPerGuru(viewSlotsForExport, targetTeachers, periodsPerDay);
                              } else {
                                const targetClasses =
                                  selectedClassFilter === 'all' || viewSubTab === 'wallchart'
                                    ? viewClassPool.map((c) => c.name)
                                    : [selectedClassFilter];
                                downloadTimetablePdfPerKelas(viewSlotsForExport, targetClasses, periodsPerDay);
                              }
                              notify(`File PDF Jadwal ${viewKategori} (A4 Landscape) berhasil diunduh.`, 'success');
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 transition"
                          >
                            <FileText className="w-4 h-4" />
                            <span>
                              {viewSubTab === 'teacher'
                                ? selectedTeacherFilter === 'all'
                                  ? 'PDF Per Guru'
                                  : 'Download PDF'
                                : selectedClassFilter === 'all'
                                ? 'PDF Per Kelas'
                                : 'Download PDF'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (viewSubTab === 'teacher') {
                                const targetTeachers =
                                  selectedTeacherFilter === 'all'
                                    ? viewTeacherPool.map((t) => t.name)
                                    : [selectedTeacherFilter];
                                downloadTimetableExcelPerGuru(viewSlotsForExport, targetTeachers, periodsPerDay);
                              } else {
                                const targetClasses =
                                  selectedClassFilter === 'all' || viewSubTab === 'wallchart'
                                    ? viewClassPool.map((c) => c.name)
                                    : [selectedClassFilter];
                                downloadTimetableExcelPerKelas(viewSlotsForExport, targetClasses, periodsPerDay);
                              }
                              notify(`File Excel (.xlsx) Jadwal ${viewKategori} berhasil diunduh.`, 'success');
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition"
                          >
                            <FileSpreadsheet className="w-4 h-4" />
                            <span>Excel (.xlsx)</span>
                          </button>
                        </div>
                      </div>

                      {/* Timetable Cards List or 1-Page All-Classes Wallchart */}
                      {viewSubTab === 'wallchart' ? (
                        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <h3 className="text-base font-extrabold text-slate-900">
                                Master Time Table Semua Kelas ({viewClassPool.length} Kelas · Senin s.d. Sabtu)
                              </h3>
                              <p className="text-xs text-slate-500">
                                Tampilan poster penuh seluruh kelas dalam satu halaman warna-warni — klik tombol <b>&quot;Unduh Semua Kelas 1 Halaman (Siap Tempel)&quot;</b> di atas untuk mencetak dan menempel di papan Time Table.
                              </p>
                            </div>
                          </div>
                          <div className="overflow-x-auto rounded-2xl border border-slate-200">
                            <table className="w-full border-collapse text-xs min-w-[1100px]">
                              <thead>
                                <tr className="bg-slate-900 text-white">
                                  <th className="p-2.5 border border-slate-700 text-center w-24 uppercase font-extrabold">
                                    Hari
                                  </th>
                                  <th className="p-2.5 border border-slate-700 text-center w-16 uppercase font-extrabold">
                                    Jam
                                  </th>
                                  {viewClassPool.map((cls) => (
                                    <th
                                      key={cls.name}
                                      className="p-2.5 border border-slate-700 text-center font-extrabold uppercase tracking-wide"
                                    >
                                      <div>{cls.name}</div>
                                      <div className="text-[10px] font-medium text-slate-300">
                                        {cls.level} · {cls.gender}
                                      </div>
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {activeDays.map((d) => {
                                  const dayMax = dayLimits[d] || periodsPerDay;
                                  const dayBadgeColors: Record<number, string> = {
                                    1: 'bg-emerald-600 text-white',
                                    2: 'bg-sky-600 text-white',
                                    3: 'bg-indigo-600 text-white',
                                    4: 'bg-violet-600 text-white',
                                    5: 'bg-teal-600 text-white',
                                    6: 'bg-amber-600 text-white',
                                  };
                                  return Array.from({ length: dayMax }, (_, idx) => idx + 1).map((p, pIdx) => (
                                    <tr key={`${d}-${p}`} className="hover:bg-slate-50/60">
                                      {pIdx === 0 && (
                                        <td
                                          rowSpan={dayMax}
                                          className={`p-2 border border-slate-300 text-center font-extrabold uppercase tracking-wider align-middle ${
                                            dayBadgeColors[d] || 'bg-slate-800 text-white'
                                          }`}
                                        >
                                          {DAY_NUMBER_TO_NAME[d]}
                                        </td>
                                      )}
                                      <td className="p-1.5 border border-slate-200 bg-slate-50 text-center font-extrabold text-slate-700 whitespace-nowrap">
                                        JP {p}
                                      </td>
                                      {viewClassPool.map((cls) => {
                                        const slot = activeSlots.find(
                                          (s) =>
                                            s.day === d &&
                                            s.period === p &&
                                            s.kategori === viewKategori &&
                                            s.classId.trim().toUpperCase() === cls.name,
                                        );
                                        if (!slot) {
                                          return (
                                            <td
                                              key={`${d}-${p}-${cls.name}`}
                                              className="p-1 border border-slate-200 text-center text-slate-300"
                                            >
                                              -
                                            </td>
                                          );
                                        }
                                        const col = getColorForSubject(slot.subjectId);
                                        return (
                                          <td
                                            key={`${d}-${p}-${cls.name}`}
                                            className="p-1 border border-slate-200 align-top"
                                          >
                                            <div className={`p-1.5 rounded-lg border ${col.bg} ${col.border}`}>
                                              <div className={`text-[10px] font-extrabold ${col.text} leading-tight`}>
                                                {slot.subjectId}
                                              </div>
                                              <div className="text-[9px] font-semibold text-slate-600 truncate mt-0.5">
                                                {slot.teacherId}
                                              </div>
                                            </div>
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ));
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-6">
                          {viewSubTab === 'class'
                            ? (selectedClassFilter === 'all'
                                ? viewClassPool
                                : viewClassPool.filter((c) => c.name === selectedClassFilter)
                              ).map((cls) => {
                                const grade = detectClassGradeLevel(cls.name);
                                const rotationSummary = formatQuranGradeRotationSummary(quranRule, grade);
                                const isQ = cls.kategori === 'Al-Quran';
                                return (
                                  <div
                                    key={cls.name}
                                    className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                                      <div>
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span
                                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                              isQ
                                                ? 'bg-emerald-600 text-white'
                                                : 'bg-indigo-600 text-white'
                                            }`}
                                          >
                                            {isQ ? 'Kelompok Halaqah (halaqah_id)' : 'Rombel Reguler (class_id)'}
                                          </span>
                                          <h3 className="text-base font-bold text-slate-900">
                                            Jadwal {isQ ? "KBM Al-Qur'an / Halaqah" : 'KBM Reguler'} — {cls.name}
                                          </h3>
                                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                                            {isQ
                                              ? `Rotasi Paten: ${rotationSummary}`
                                              : `KBM Al-Qur'an / Halaqah Terkunci: ${rotationSummary}`}
                                          </span>
                                        </div>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                          {cls.level} · Wilayah {cls.gender}
                                          {isQ && cls.pengampuList.length > 0
                                            ? ` · Guru/Pembimbing Al-Qur'an: ${cls.pengampuList.join(', ')}`
                                            : ' · Klik 2 sel pada tabel untuk menukar posisi jam pelajaran'}
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          downloadTimetablePdfPerKelas(viewSlotsForExport, [cls.name], periodsPerDay);
                                          notify(`PDF Jadwal Kelas ${cls.name} berhasil diunduh.`, 'success');
                                        }}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-700 text-xs font-semibold transition"
                                      >
                                        <Download className="w-3.5 h-3.5" />
                                        <span>Unduh PDF Satuan</span>
                                      </button>
                                    </div>
                                    {renderTimetableGrid('class', cls.name, activeSlots, false, viewKategori)}
                                  </div>
                                );
                              })
                            : (selectedTeacherFilter === 'all'
                                ? viewTeacherPool
                                : viewTeacherPool.filter((t) => t.name === selectedTeacherFilter)
                              ).map((tch) => {
                                const tSlots = activeSlots.filter(
                                  (s) =>
                                    s.teacherId.trim().toUpperCase() === tch.name &&
                                    s.kategori === viewKategori,
                                );
                                const tClasses = Array.from(new Set(tSlots.map((s) => s.classId)));
                                const tSubjects = Array.from(new Set(tSlots.map((s) => s.subjectId)));
                                return (
                                  <div
                                    key={tch.name}
                                    className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                                      <div>
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span
                                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                              viewKategori === 'Al-Quran'
                                                ? 'bg-emerald-600 text-white'
                                                : 'bg-indigo-600 text-white'
                                            }`}
                                          >
                                            {viewKategori === 'Al-Quran' ? "Guru Al-Qur'an" : 'Guru Akademik'}
                                          </span>
                                          <h3 className="text-base font-bold text-slate-900">
                                            Jadwal Mengajar: {tch.name} ({tch.code})
                                          </h3>
                                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-100 text-indigo-800">
                                            Total: {tSlots.length} JP / Minggu
                                          </span>
                                          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
                                            {tClasses.length}{' '}
                                            {viewKategori === 'Al-Quran' ? "Kelas Al-Qur'an" : 'Kelas Akademik'}
                                          </span>
                                        </div>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                          Wilayah {tch.gender}
                                          {tClasses.length > 0 ? ` · Kelas: ${tClasses.join(', ')}` : ''}
                                          {tSubjects.length > 0 ? ` · Mapel: ${tSubjects.join(', ')}` : ''}
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          downloadTimetablePdfPerGuru(viewSlotsForExport, [tch.name], periodsPerDay);
                                          notify(`PDF Jadwal Guru ${tch.name} berhasil diunduh.`, 'success');
                                        }}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-700 text-xs font-semibold transition"
                                      >
                                        <Download className="w-3.5 h-3.5" />
                                        <span>Unduh PDF Satuan</span>
                                      </button>
                                    </div>
                                    {renderTimetableGrid('teacher', tch.name, activeSlots, true, viewKategori)}
                                  </div>
                                );
                              })}
                        </div>
                      )}
                    </>
                  );
                })()
              )}
            </div>
          )}
        </div>
      ) : (
        /* ==================================================================== */
        /* PORTAL GURU VIEW (LAYER 5: READ-ONLY DARI PUBLISHED SCHEDULE)        */
        /* ==================================================================== */
        <div className="space-y-6">
          {(() => {
            const portalPool =
              portalKategori === 'Al-Quran' ? masterQuranTeachers : masterAcademicTeachers;
            const selectedTeacher =
              portalPool.find((t) => t.name === portalTeacherName) ||
              portalPool[0] ||
              masterTeachers[0];
            if (!selectedTeacher) {
              return (
                <div className="p-8 bg-white rounded-2xl border border-slate-200 text-center text-slate-500">
                  Belum ada data guru.
                </div>
              );
            }

            // Layer 5: Portal Guru strictly reads from publishedSlots (official published state) and filters by portalKategori
            const portalSourceSlots = (publishedSlots.length > 0 ? publishedSlots : activeSlots).filter(
              (s) => s.kategori === portalKategori,
            );
            const mySlots = portalSourceSlots.filter(
              (s) => s.teacherId.trim().toUpperCase() === selectedTeacher.name,
            );
            const uniqueClasses = new Set(mySlots.map((s) => s.classId));
            const jsDay = new Date().getDay();
            const todayDayNum = jsDay >= 1 && jsDay <= 6 ? jsDay : 1;
            const todaySlots = mySlots
              .filter((s) => s.day === todayDayNum)
              .sort((a, b) => a.period - b.period);

            return (
              <>
                {timetableStatus === 'draft' && isAdminUser && (
                  <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <b>Isolasi Draft vs Published Aktif:</b> Portal Guru di bawah ini menampilkan jadwal resmi terakhir yang di-<b>Publish ({publishedSlots.length} JP)</b>. Perubahan terbaru di Mode Admin (Draft: {activeSlots.length} JP) tidak akan mengganggu tampilan guru sebelum Anda menekan tombol <b>Publish</b>.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('admin');
                        setAdminTab('generator');
                      }}
                      className="px-3 py-1 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700"
                    >
                      Ke Panel Publish
                    </button>
                  </div>
                )}

                {/* Welcome & Category + Teacher Selector Bar */}
                <div
                  className={`${
                    portalKategori === 'Al-Quran' ? 'bg-emerald-900' : 'bg-indigo-900'
                  } text-white p-6 rounded-2xl shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors`}
                >
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                      <GraduationCap className="w-7 h-7 text-white/90" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-white/80 uppercase tracking-wider">
                        Portal {portalKategori === 'Al-Quran' ? "Guru Al-Qur'an (Kelas / Kelompok Al-Qur'an)" : 'Guru Akademik (Kelas Akademik / Rombel)'}
                      </div>
                      <h2 className="text-xl font-bold mt-0.5">
                        Selamat Datang, {selectedTeacher.name}
                      </h2>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center bg-black/20 p-1 rounded-xl border border-white/15">
                      <button
                        type="button"
                        onClick={() => setPortalKategori('Akademik')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                          portalKategori === 'Akademik'
                            ? 'bg-white text-indigo-950'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        Guru Akademik ({masterAcademicTeachers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPortalKategori('Al-Quran')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                          portalKategori === 'Al-Quran'
                            ? 'bg-white text-emerald-950'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        Guru Al-Qur&apos;an ({masterQuranTeachers.length})
                      </button>
                    </div>

                    <div className="flex items-center gap-2 bg-white/10 p-2 rounded-xl border border-white/15">
                      <span className="text-xs text-white/80 pl-2 whitespace-nowrap">
                        Pilih Guru:
                      </span>
                      <select
                        value={selectedTeacher.name}
                        onChange={(e) => setPortalTeacherName(e.target.value)}
                        className="bg-white text-slate-900 text-sm font-semibold px-3 py-1.5 rounded-lg outline-none max-w-[260px]"
                      >
                        {portalPool.map((t) => (
                          <option key={t.name} value={t.name}>
                            {t.name} ({t.code})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* 3 Summary Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex items-center gap-4">
                    <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                      <Clock className="w-6 h-6" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-500">
                        Total Beban Mengajar ({portalKategori})
                      </div>
                      <div className="text-2xl font-extrabold text-slate-900">
                        {mySlots.length} JP / Minggu
                      </div>
                    </div>
                  </div>

                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex items-center gap-4">
                    <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                      <Users className="w-6 h-6" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-500">
                        {portalKategori === 'Al-Quran'
                          ? "Kelompok Al-Qur'an Diampu"
                          : 'Kelas Akademik Diampu'}
                      </div>
                      <div className="text-2xl font-extrabold text-slate-900">
                        {uniqueClasses.size} Kelas
                      </div>
                      {uniqueClasses.size > 0 && (
                        <div className="text-[11px] font-semibold text-slate-500 truncate max-w-[200px]">
                          {Array.from(uniqueClasses).join(', ')}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex items-center gap-4">
                    <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                      <CalendarCheck className="w-6 h-6" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-500">
                        Jadwal Hari {DAY_NUMBER_TO_NAME[todayDayNum]}
                      </div>
                      <div className="text-2xl font-extrabold text-slate-900">
                        {todaySlots.length} JP
                      </div>
                    </div>
                  </div>
                </div>

                {/* Personal Timetable Card */}
                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                        <Calendar className="w-5 h-5 text-indigo-600" />
                        <span>
                          Jadwal Mengajar Pribadi ({portalKategori === 'Al-Quran' ? "Guru Al-Qur'an" : 'Guru Akademik'}) — {selectedTeacher.name}
                        </span>
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tersinkronisasi otomatis dari jadwal Published SIM PINTAR (Read-Only).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        downloadTimetablePdfPerGuru(portalSourceSlots, [selectedTeacher.name], periodsPerDay);
                        notify(`PDF Jadwal ${selectedTeacher.name} berhasil diunduh.`, 'success');
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 shadow-xs transition"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download PDF Jadwal Saya</span>
                    </button>
                  </div>
                  {renderTimetableGrid('teacher', selectedTeacher.name, portalSourceSlots, true, portalKategori)}
                </div>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
};
