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
  Eye,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Lock,
  LockOpen,
  Plus,
  PlusCircle,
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
import { emitDataMutated, getLocalMirrorSnapshot } from '../utils/sessionPersistence';
import {
  DAY_NUMBER_TO_NAME,
  DEFAULT_DAY_LIMITS,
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
  generateTimetable,
  getSubjectColorStyle,
  validateTimetablePreflight,
  type Assignment,
  type DayPeriodLimitMap,
  type GlobalBlockedSlot,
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
  onPublished: () => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface MasterClassItem {
  id: string;
  name: string;
  level: 'Kelas 10' | 'Kelas 11' | 'Kelas 12';
  gender: Gender;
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
      const res = await fetch('/api/jadwal/list');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.schedules)) {
          setLiveSchedules(data.schedules);
          if (showNotice) {
            notify(`Berhasil menarik ${data.schedules.length} jadwal terbaru dari database SIM aktif.`, 'info');
          }
          return data.schedules as ScheduleItem[];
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
  const [viewSubTab, setViewSubTab] = useState<'class' | 'teacher'>('class');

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

  const [inpClassName, setInpClassName] = useState('');
  const [inpClassLevel, setInpClassLevel] = useState<'Kelas 10' | 'Kelas 11' | 'Kelas 12'>('Kelas 10');
  const [inpClassGender, setInpClassGender] = useState<Gender>('Putra');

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

  // Build Unified Master Teachers List
  const masterTeachers = useMemo<MasterTeacherItem[]>(() => {
    const map = new Map<string, MasterTeacherItem>();

    teachers.forEach((t, idx) => {
      if (t.peran === 'Admin Super') return;
      const upperName = t.nama.trim().toUpperCase();
      if (!upperName || removedTeacherNames.has(upperName)) return;
      if (scopeGender !== 'Semua' && t.genderScope !== 'Semua' && t.genderScope !== scopeGender) return;
      map.set(upperName, {
        id: t.id || `T_${idx + 1}`,
        code: `GR${String(idx + 1).padStart(2, '0')}`,
        name: upperName,
        gender: t.genderScope || 'Putra',
        peran: [t.peran, ...(t.peranTambahan || [])].join(' · '),
      });
    });

    assignments.forEach((a) => {
      const upperName = a.teacherId.trim().toUpperCase();
      if (!upperName || removedTeacherNames.has(upperName)) return;
      if (scopeGender !== 'Semua' && a.gender !== scopeGender) return;
      if (!map.has(upperName)) {
        map.set(upperName, {
          id: `T_ASG_${map.size + 1}`,
          code: `GR${String(map.size + 1).padStart(2, '0')}`,
          name: upperName,
          gender: a.gender,
          peran: a.kategori === 'Al-Quran' ? 'Pengampu Al-Quran' : 'Guru',
        });
      }
    });

    customTeachers.forEach((ct) => {
      const upperName = ct.name.trim().toUpperCase();
      if (!upperName || removedTeacherNames.has(upperName)) return;
      if (scopeGender !== 'Semua' && ct.gender !== 'Semua' && ct.gender !== scopeGender) return;
      map.set(upperName, { ...ct, name: upperName });
    });

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [teachers, assignments, customTeachers, removedTeacherNames, scopeGender]);

  // Build Unified Master Classes List
  const masterClasses = useMemo<MasterClassItem[]>(() => {
    const map = new Map<string, MasterClassItem>();

    const addCls = (rawName: string, explicitGender?: Gender, explicitLevel?: 'Kelas 10' | 'Kelas 11' | 'Kelas 12') => {
      const upper = (rawName || '').trim().toUpperCase();
      if (!upper || removedClassNames.has(upper)) return;
      const gender: Gender =
        explicitGender || (/\b(PUTRI|AKHWAT|BANAT)\b/i.test(upper) ? 'Putri' : 'Putra');
      if (scopeGender !== 'Semua' && gender !== scopeGender) return;
      const grade = detectClassGradeLevel(upper);
      const level: 'Kelas 10' | 'Kelas 11' | 'Kelas 12' =
        explicitLevel || (grade === '12' ? 'Kelas 12' : grade === '11' ? 'Kelas 11' : 'Kelas 10');
      if (!map.has(upper)) {
        map.set(upper, {
          id: `CLS_${upper}`,
          name: upper,
          level,
          gender,
        });
      }
    };

    kelasList.forEach((k) => addCls(k));
    assignments.forEach((a) => addCls(a.classId, a.gender));
    activeSlots.forEach((s) => addCls(s.classId, s.gender));
    customClasses.forEach((cc) => addCls(cc.name, cc.gender, cc.level));

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }));
  }, [kelasList, assignments, activeSlots, customClasses, removedClassNames, scopeGender]);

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

    // Always include KBM Al-Qur'an
    addSubj("KBM AL-QUR'AN", 'Al-Quran', 'QUR', 'emerald');
    teachers.forEach((t) => {
      const maybeMapel = (t as TeacherPublic & { mapel?: string }).mapel;
      if (maybeMapel) addSubj(maybeMapel, t.peran === 'Pengampu Al-Quran' ? 'Al-Quran' : 'Akademik');
    });
    assignments.forEach((a) => addSubj(a.subjectId, a.kategori));
    activeSlots.forEach((s) => addSubj(s.subjectId, s.kategori));
    customSubjects.forEach((cs) => addSubj(cs.name, cs.kategori, cs.code, cs.color));

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [teachers, assignments, activeSlots, customSubjects, removedSubjectNames]);

  // Initialize default selections
  useEffect(() => {
    if (!asgTeacherName && masterTeachers.length > 0) {
      setAsgTeacherName(masterTeachers[0].name);
    }
    if (!portalTeacherName && masterTeachers.length > 0) {
      const myUpper = currentUser?.nama?.trim().toUpperCase();
      const found = myUpper ? masterTeachers.find((t) => t.name === myUpper) : null;
      setPortalTeacherName(found ? found.name : masterTeachers[0].name);
    }
  }, [masterTeachers, asgTeacherName, portalTeacherName, currentUser?.nama]);

  useEffect(() => {
    if (!asgSubjectName && masterSubjects.length > 0) {
      const firstMatch = masterSubjects.find((s) => s.kategori === asgKategori) || masterSubjects[0];
      if (firstMatch) setAsgSubjectName(firstMatch.name);
    }
  }, [masterSubjects, asgSubjectName, asgKategori]);

  useEffect(() => {
    if (asgSelectedClasses.length === 0 && masterClasses.length > 0) {
      setAsgSelectedClasses([masterClasses[0].name]);
    }
  }, [masterClasses, asgSelectedClasses.length]);

  // Subject Color lookup helper
  const getColorForSubject = (subjectName: string) => {
    const upper = (subjectName || '').trim().toUpperCase();
    const found = masterSubjects.find((s) => s.name === upper);
    return getSubjectColorStyle(upper, found?.color);
  };

  // Teacher & Class JP Summaries
  const { teacherJPMap, classJPMap, totalRequestedJP } = useMemo(() => {
    const tMap: Record<string, number> = {};
    const cMap: Record<string, number> = {};
    let total = 0;

    assignments.forEach((a) => {
      const jp = a.duration * (a.freq || 1);
      const tKey = a.teacherId.trim().toUpperCase();
      const cKey = a.classId.trim().toUpperCase();
      tMap[tKey] = (tMap[tKey] || 0) + jp;
      cMap[cKey] = (cMap[cKey] || 0) + jp;
      total += jp;
    });

    // If Fixed Sequential Al-Qur'an Rule is enabled, add 6 JP (3 days x 2 JP) for any class that doesn't already have an explicit Al-Qur'an assignment
    if (quranRule.enabled) {
      masterClasses.forEach((cls) => {
        const hasExplicitQuran = assignments.some(
          (a) =>
            a.classId.trim().toUpperCase() === cls.name &&
            (a.kategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(a.subjectId)),
        );
        if (!hasExplicitQuran) {
          cMap[cls.name] = (cMap[cls.name] || 0) + quranRule.days.length * 2;
        }
      });
    }

    return { teacherJPMap: tMap, classJPMap: cMap, totalRequestedJP: total };
  }, [assignments, quranRule.enabled, quranRule.days.length, masterClasses]);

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
  // Handlers: Master Data CRUD
  // ============================================================================
  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = inpTeacherName.trim().toUpperCase();
    const code = inpTeacherCode.trim().toUpperCase() || `GR${String(masterTeachers.length + 1).padStart(2, '0')}`;
    if (!name) return;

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
      },
    ]);

    // Also persist to SIM PINTAR backend so the teacher appears across the entire system
    try {
      await fetch('/api/admin/teachers/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nama: name,
          peran: inpTeacherRole,
          peranTambahan: [inpTeacherRole],
          genderScope: inpTeacherGender === 'Semua' ? 'Putra' : inpTeacherGender,
          pin: '1234',
        }),
      });
      onPublished();
    } catch {
      // local state updated regardless
    }

    setInpTeacherName('');
    setInpTeacherCode('');
    setAsgTeacherName(name);
    notify(`Guru ${name} (${code}) berhasil ditambahkan ke daftar guru.`, 'success');
  };

  const handleDeleteTeacher = (teacherName: string) => {
    const upper = teacherName.trim().toUpperCase();
    setRemovedTeacherNames((prev) => new Set(prev).add(upper));
    setCustomTeachers((prev) => prev.filter((t) => t.name !== upper));
    setAssignments((prev) => prev.filter((a) => a.teacherId.trim().toUpperCase() !== upper));
    setActiveSlots((prev) => prev.filter((s) => s.teacherId.trim().toUpperCase() !== upper));
    notify(`Guru ${upper} dihapus dari daftar penjadwalan.`, 'info');
  };

  const handleAddClass = (e: React.FormEvent) => {
    e.preventDefault();
    const name = inpClassName.trim().toUpperCase();
    if (!name) return;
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
      },
    ]);
    setInpClassName('');
    notify(`Kelas ${name} (${inpClassLevel} · ${inpClassGender}) berhasil ditambahkan.`, 'success');
  };

  const handleDeleteClass = (className: string) => {
    const upper = className.trim().toUpperCase();
    setRemovedClassNames((prev) => new Set(prev).add(upper));
    setCustomClasses((prev) => prev.filter((c) => c.name !== upper));
    setAssignments((prev) => prev.filter((a) => a.classId.trim().toUpperCase() !== upper));
    setActiveSlots((prev) => prev.filter((s) => s.classId.trim().toUpperCase() !== upper));
    notify(`Kelas ${upper} dihapus dari daftar penjadwalan.`, 'info');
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
      setAsgSelectedClasses(masterClasses.map((c) => c.name));
      return;
    }
    const targetLevel = grade === '12' ? 'Kelas 12' : grade === '11' ? 'Kelas 11' : 'Kelas 10';
    const matching = masterClasses.filter((c) => c.level === targetLevel).map((c) => c.name);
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
      `Berhasil menambahkan tugas ${finalSubj} (${tch}) untuk ${newItems.length} kelas (${
        newItems[0].duration
      } JP × ${newItems[0].freq || 1} = ${newItems[0].duration * (newItems[0].freq || 1)} JP/kelas).`,
      'success',
    );
  };

  const handleApplySequentialQuranScheduleNow = () => {
    const fixedSlots = buildFixedQuranSequentialSlots({
      rule: { ...quranRule, enabled: true },
      allClasses: masterClasses.map((c) => c.name),
      assignments,
      existingSlots: activeSlots,
      scopeGender,
    });

    setQuranRule((prev) => ({ ...prev, enabled: true }));

    // Merge fixed Al-Qur'an slots into activeSlots without touching non-clashing academic slots
    const fixedKeySet = new Set(
      fixedSlots.map((fs) => `${fs.classId.toUpperCase()}|${fs.day}|${fs.period}`),
    );
    const remainingSlots = activeSlots.filter((s) => {
      // Remove old Senin-Rabu Al-Qur'an slots or any slot occupying the locked sequential Al-Qur'an period
      if (s.kategori === 'Al-Quran' && quranRule.days.includes(s.day)) return false;
      return !fixedKeySet.has(`${s.classId.toUpperCase()}|${s.day}|${s.period}`);
    });

    setActiveSlots([...fixedSlots, ...remainingSlots]);
    setTimetableStatus('draft');
    notify(
      `Jadwal Tetap KBM Al-Qur'an (Senin, Selasa, Rabu: Kelas 10 JP ${quranRule.gradePeriods['10'][0]}-${quranRule.gradePeriods['10'][1]}, Kelas 11 JP ${quranRule.gradePeriods['11'][0]}-${quranRule.gradePeriods['11'][1]}, Kelas 12 JP ${quranRule.gradePeriods['12'][0]}-${quranRule.gradePeriods['12'][1]}) berhasil dikunci (${fixedSlots.length} JP)!`,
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
        message: `Berhasil menempatkan 100% (${res.stats.totalJpPlaced} JP total · ${res.stats.fixedQuranSlotsCount} JP KBM Al-Qur'an Tetap Senin–Rabu + ${
          res.stats.totalJpPlaced - res.stats.fixedQuranSlotsCount
        } JP KBM Akademik) tanpa bentrok dalam ${elapsed} ms (${res.stats.backtrackSteps.toLocaleString('id-ID')} langkah backtrack · ${res.stats.swapsApplied} optimasi local search).`,
      });
      notify(
        'Jadwal Draft otomatis berhasil dibuat 100% tanpa bentrok! (Portal Guru tetap aman hingga Anda menekan Publish)',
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
  ) => {
    const cleanTarget = (targetName || '').trim().toUpperCase();
    const maxP = Math.max(periodsPerDay, ...activeDays.map((d) => dayLimits[d] || periodsPerDay));
    const canSwap = type === 'class' && !readOnly;

    return (
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full border-collapse min-w-[740px]">
          <thead>
            <tr className="bg-slate-100 text-slate-700">
              <th className="px-3 py-3 text-xs font-bold border border-slate-200 w-16 text-center">
                Jam
              </th>
              <th className="px-3 py-3 text-xs font-bold border border-slate-200 w-28 text-center">
                Waktu
              </th>
              {activeDays.map((d) => (
                <th key={d} className="px-3 py-3 text-xs font-bold border border-slate-200 text-center">
                  <div>{DAY_NUMBER_TO_NAME[d]}</div>
                  <div className="text-[10px] font-medium text-slate-400">
                    Maks {dayLimits[d] || periodsPerDay} JP
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="bg-white">
            {Array.from({ length: maxP }, (_, idx) => idx + 1).map((p) => (
              <React.Fragment key={p}>
                <tr>
                  <td className="px-3 py-2.5 text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 whitespace-nowrap text-center">
                    JP {p}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-500 bg-slate-50 border border-slate-200 whitespace-nowrap text-center font-mono">
                    {PERIOD_TIMES[p] || '-'}
                  </td>
                  {activeDays.map((d) => {
                    const dayMax = dayLimits[d] || periodsPerDay;
                    if (p > dayMax) {
                      return (
                        <td
                          key={`${d}-${p}`}
                          className="p-2 border border-slate-200 bg-slate-50/70 text-center text-[11px] text-slate-300"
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
                          <div className="px-2 py-1.5 rounded-lg border border-slate-300 bg-slate-200/70 text-[10px] font-bold text-slate-700 flex items-center justify-center gap-1">
                            <Lock className="w-3 h-3 text-slate-600 shrink-0" />
                            <span>{globalBlocked.label}</span>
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
                          type === 'class' ? 'cursor-pointer hover:bg-slate-50' : ''
                        } ${isSwapSelected ? 'ring-2 ring-indigo-600 bg-indigo-50/60' : ''}`}
                      >
                        <div className={`p-2 rounded-lg border ${col.bg} ${col.border} h-full`}>
                          {type === 'class' ? (
                            <>
                              <div className="flex items-start justify-between gap-1">
                                <div className={`text-xs font-bold ${col.text} leading-snug`}>
                                  {slot.subjectId}
                                </div>
                                {isQuranSlot && (d === 1 || d === 2 || d === 3) && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold text-white shrink-0">
                                    <Lock className="w-2.5 h-2.5" />
                                    Tetap
                                  </span>
                                )}
                              </div>
                              <div
                                className="text-[11px] text-slate-600 mt-0.5 truncate"
                                title={slot.teacherId}
                              >
                                {slot.teacherId}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center justify-between gap-1">
                                <span className={`text-xs font-bold ${col.text}`}>
                                  {slot.classId}
                                </span>
                                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${col.badge}`}>
                                  {makeSubjectCode(slot.subjectId)}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-600 mt-0.5 truncate">
                                {slot.subjectId}
                              </div>
                              {matches.length > 1 && (
                                <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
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
                  <tr className="bg-amber-50/80">
                    <td
                      colSpan={activeDays.length + 2}
                      className="px-4 py-2 text-center text-xs font-bold text-amber-800 border border-amber-200 tracking-wider"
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

  // Filtered Lists for Master & Assignments
  const filteredMasterTeachers = useMemo(() => {
    const q = teacherSearchQ.trim().toLowerCase();
    if (!q) return masterTeachers;
    return masterTeachers.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.code.toLowerCase().includes(q) ||
        t.peran.toLowerCase().includes(q),
    );
  }, [masterTeachers, teacherSearchQ]);

  const filteredAssignments = useMemo(() => {
    return assignments.filter((a) => {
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
  }, [assignments, asgFilterTeacher, asgSearchQuery]);

  // ============================================================================
  // Render
  // ============================================================================
  return (
    <div className="space-y-6">
      {/* Unavailability Modal (Layer 3: Teacher Unavailability Matrix + Whole-Day MGMP Block & Capacity Check) */}
      {unavailModalTeacher && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            {(() => {
              const unavailSet = getTeacherUnavailableSet(unavailModalTeacher);
              const assignedJp = teacherJPMap[unavailModalTeacher.toUpperCase()] || 0;
              const availJp = Math.max(0, maxWeeklySlotsPerClass - unavailSet.size);
              const isOver = assignedJp > availJp;
              return (
                <>
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">
                        Matriks Ketidaksediaan Guru (Libur / MGMP / Izin)
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        <b>{unavailModalTeacher}</b> — Klik sel untuk memblokir jam tertentu, atau klik nama hari untuk memblokir <b>1 Hari Penuh (MGMP)</b>.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-bold">
                          Beban Mengajar: {assignedJp} JP
                        </span>
                        <span
                          className={`px-2.5 py-1 rounded-lg font-bold ${
                            isOver
                              ? 'bg-rose-100 text-rose-700 border border-rose-300'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          Sisa Slot Tersedia: {availJp} JP ({unavailSet.size} Slot Libur)
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUnavailModalTeacher(null)}
                      className="p-2 rounded-xl hover:bg-slate-100 text-slate-500"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr>
                          <th className="px-3 py-2 text-xs font-bold text-slate-600 bg-slate-100 border border-slate-200">
                            Jam
                          </th>
                          {activeDays.map((d) => (
                            <th
                              key={d}
                              className="px-2 py-2 text-xs font-bold text-slate-700 bg-slate-100 border border-slate-200 text-center"
                            >
                              <div>{DAY_NUMBER_TO_NAME[d]}</div>
                              <button
                                type="button"
                                onClick={() => toggleTeacherWholeDayUnavailable(unavailModalTeacher, d)}
                                className="mt-1 px-2 py-0.5 rounded bg-white hover:bg-rose-50 text-[10px] font-semibold text-indigo-600 hover:text-rose-600 border border-slate-200"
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
                            <td className="px-3 py-2 text-xs font-semibold text-slate-600 bg-slate-50 border border-slate-200 text-center">
                              JP {p}
                            </td>
                            {activeDays.map((d) => {
                              const key = `${d}-${p}`;
                              const isUnavail = unavailSet.has(key);
                              return (
                                <td key={key} className="p-1.5 border border-slate-200 text-center">
                                  <button
                                    type="button"
                                    onClick={() => toggleTeacherUnavailableSlot(unavailModalTeacher, d, p)}
                                    className={`w-full py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                      isUnavail
                                        ? 'bg-rose-500 text-white'
                                        : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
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

            <div className="flex justify-between items-center mt-5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() =>
                  setConstraints((prev) =>
                    prev.filter((c) => c.teacherId.toUpperCase() !== unavailModalTeacher.toUpperCase()),
                  )
                }
                className="text-xs font-semibold text-rose-600 hover:underline"
              >
                Reset Semua Slot Tersedia
              </button>
              <button
                type="button"
                onClick={() => setUnavailModalTeacher(null)}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
              >
                Selesai &amp; Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SmartTimetable Top Navigation Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs px-4 sm:px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <CalendarClock className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 leading-tight">
                SmartTimetable — SIM PINTAR
              </h2>
              <p className="text-xs text-slate-500">
                Penjadwalan Otomatis (CSP MRV), Jadwal Tetap Al-Qur&apos;an Senin–Rabu &amp; Portal Guru
              </p>
            </div>
          </div>

          {/* Wilayah Filter & Mode Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
              {(['Semua', 'Putra', 'Putri'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setScopeGender(g)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    scopeGender === g
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {g === 'Semua' ? 'Semua Wilayah' : `Wilayah ${g}`}
                </button>
              ))}
            </div>

            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setMode('admin')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold transition-all ${
                  mode === 'admin'
                    ? 'bg-white text-indigo-600 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Mode Admin</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('teacher')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold transition-all ${
                  mode === 'teacher'
                    ? 'bg-white text-indigo-600 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCheck className="w-4 h-4" />
                <span>Portal Guru</span>
              </button>
            </div>
          </div>

          {/* Right Status & Sync */}
          <div className="flex items-center gap-2">
            {timetableStatus === 'published' ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Published
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-700">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                Draft
              </span>
            )}
            <button
              type="button"
              onClick={() => fetchLatestSchedules(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 border border-slate-200 transition-colors"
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
          <div className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-xs">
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
                  className={`flex-1 min-w-[150px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                    adminTab === t.id
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4" />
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
                  className={`px-4 py-2 rounded-xl text-sm font-semibold border transition ${
                    masterSubTab === 'teachers'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Data Guru ({masterTeachers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMasterSubTab('classes')}
                  className={`px-4 py-2 rounded-xl text-sm font-semibold border transition ${
                    masterSubTab === 'classes'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Data Kelas ({masterClasses.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMasterSubTab('subjects')}
                  className={`px-4 py-2 rounded-xl text-sm font-semibold border transition ${
                    masterSubTab === 'subjects'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Mata Pelajaran ({masterSubjects.length})
                </button>
              </div>

              {masterSubTab === 'teachers' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  {/* Left: Tambah Guru */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs h-fit">
                    <h3 className="font-bold text-slate-900 mb-4 flex items-center gap-2">
                      <UserPlus className="w-4 h-4 text-indigo-600" />
                      <span>Tambah Guru</span>
                    </h3>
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
                            Peran KBM
                          </label>
                          <select
                            value={inpTeacherRole}
                            onChange={(e) => setInpTeacherRole(e.target.value as 'Guru' | 'Pengampu Al-Quran')}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          >
                            <option value="Guru">Guru Akademik</option>
                            <option value="Pengampu Al-Quran">Pengampu Al-Qur&apos;an</option>
                          </select>
                        </div>
                      </div>
                      <button
                        type="submit"
                        className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition"
                      >
                        Simpan Guru
                      </button>
                    </form>
                  </div>

                  {/* Right: Daftar Semua Guru & Jam Tidak Bersedia */}
                  <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                      <div>
                        <h3 className="font-bold text-slate-900">
                          Daftar Semua Guru &amp; Jam Tidak Bersedia ({filteredMasterTeachers.length})
                        </h3>
                        <p className="text-xs text-slate-500">
                          Klik <b>+ Kasih Tugas KBM</b> untuk langsung memberikan kelas, mapel, dan jumlah jam ke guru tersebut.
                        </p>
                      </div>
                      <div className="relative min-w-[220px]">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={teacherSearchQ}
                          onChange={(e) => setTeacherSearchQ(e.target.value)}
                          placeholder="Cari nama guru..."
                          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:border-indigo-500 outline-none"
                        />
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="sticky top-0 bg-white z-10">
                          <tr className="border-b border-slate-200 text-xs text-slate-500">
                            <th className="py-2.5 px-3">Kode</th>
                            <th className="py-2.5 px-3">Nama Guru</th>
                            <th className="py-2.5 px-3">Beban KBM</th>
                            <th className="py-2.5 px-3">Batasan Jam</th>
                            <th className="py-2.5 px-3 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {filteredMasterTeachers.map((t) => {
                            const unavailCount = getTeacherUnavailableSet(t.name).size;
                            const totalJp = teacherJPMap[t.name] || 0;
                            return (
                              <tr key={t.name} className="hover:bg-slate-50">
                                <td className="py-3 px-3 font-semibold text-indigo-600 text-xs">
                                  {t.code}
                                </td>
                                <td className="py-3 px-3">
                                  <div className="font-semibold text-slate-800">{t.name}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {t.peran} · Wilayah {t.gender}
                                  </div>
                                </td>
                                <td className="py-3 px-3">
                                  <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold">
                                    {totalJp} JP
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
                                        setAsgTeacherName(t.name);
                                        setAsgFilterTeacher(t.name);
                                        setAdminTab('assignments');
                                      }}
                                      className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
                                    >
                                      + Kasih Tugas KBM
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
                  {/* Left: Tambah Kelas */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs h-fit">
                    <h3 className="font-bold text-slate-900 mb-4 flex items-center gap-2">
                      <PlusCircle className="w-4 h-4 text-indigo-600" />
                      <span>Tambah Kelas</span>
                    </h3>
                    <form onSubmit={handleAddClass} className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Nama Kelas
                        </label>
                        <input
                          type="text"
                          required
                          value={inpClassName}
                          onChange={(e) => setInpClassName(e.target.value)}
                          placeholder="Contoh: 10 ABU BAKAR / X-C"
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
                      <button
                        type="submit"
                        className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition"
                      >
                        Simpan Kelas
                      </button>
                    </form>
                  </div>

                  {/* Right: Daftar Kelas */}
                  <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                    <h3 className="font-bold text-slate-900 mb-1">
                      Daftar Rombongan Belajar (Kelas) &amp; Slot Tetap Al-Qur&apos;an Senin–Rabu
                    </h3>
                    <p className="text-xs text-slate-500 mb-4">
                      Setiap tingkat memiliki slot tetap KBM Al-Qur&apos;an pada hari <b>Senin, Selasa, dan Rabu</b> secara berurutan: Kelas 10 (JP 1–2), Kelas 11 (JP 3–4), Kelas 12 (JP 5–6).
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-[500px] overflow-y-auto">
                      {masterClasses.map((c) => {
                        const grade = detectClassGradeLevel(c.name);
                        const [qStart, qEnd] = quranRule.gradePeriods[grade] || [1, 2];
                        return (
                          <div
                            key={c.name}
                            className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 text-sm truncate">{c.name}</div>
                              <div className="text-xs text-slate-500">
                                {c.level} · {c.gender}
                              </div>
                              <div className="mt-1 inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                <Lock className="w-2.5 h-2.5" />
                                Qur&apos;an Sen–Rab: JP {qStart}–{qEnd}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteClass(c.name)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 shrink-0"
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
          {/* TAB 2: PEMBAGIAN TUGAS (Daftar Guru, Tambah Kelas, Mapel, Jam)   */}
          {/* ---------------------------------------------------------------- */}
          {adminTab === 'assignments' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Left Form: Tambah Beban Mengajar (Multi-Kelas & Mapel & Jumlah Jam KBM) */}
              <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs h-fit space-y-5">
                <div>
                  <h3 className="font-bold text-slate-900 mb-1 flex items-center gap-2">
                    <Plus className="w-4 h-4 text-indigo-600" />
                    <span>Tambah Beban Mengajar (KBM)</span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    Pilih nama guru dari daftar, pilih mata pelajaran &amp; kelas (bisa banyak kelas sekaligus), lalu tentukan jumlah jam KBM.
                  </p>
                </div>

                <form onSubmit={handleAddAssignment} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      1. Pilih Nama Guru ({masterTeachers.length} Guru)
                    </label>
                    <select
                      value={asgTeacherName}
                      onChange={(e) => setAsgTeacherName(e.target.value)}
                      required
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-medium"
                    >
                      {masterTeachers.map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name} ({t.code} · {teacherJPMap[t.name] || 0} JP)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      2. Kategori KBM
                    </label>
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setAsgKategori('Akademik')}
                        className={`py-1.5 rounded-lg text-xs font-semibold transition ${
                          asgKategori === 'Akademik'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-600'
                        }`}
                      >
                        KBM Akademik
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAsgKategori('Al-Quran');
                          setAsgSubjectName("KBM AL-QUR'AN");
                          setAsgDuration(2);
                          setAsgFreq(3);
                        }}
                        className={`py-1.5 rounded-lg text-xs font-semibold transition ${
                          asgKategori === 'Al-Quran'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-slate-600'
                        }`}
                      >
                        KBM Al-Qur&apos;an (Sen–Rab)
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      3. Mata Pelajaran (Pilih atau Ketik Mapel Baru)
                    </label>
                    <select
                      value={asgSubjectName}
                      onChange={(e) => setAsgSubjectName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm mb-2"
                    >
                      {masterSubjects.map((s) => (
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
                        4. Pilih Kelas ({asgSelectedClasses.length} dipilih)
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

                    {/* Quick select buttons by Grade Level */}
                    <div className="flex flex-wrap gap-1 mb-2">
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
                        Pilih Semua Kelas
                      </button>
                    </div>

                    <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 p-2 space-y-1 bg-slate-50/60">
                      {masterClasses.map((c) => {
                        const checked = asgSelectedClasses.includes(c.name);
                        return (
                          <label
                            key={c.name}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition ${
                              checked
                                ? 'bg-indigo-600 text-white font-semibold'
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
                                checked ? 'text-indigo-100' : 'text-slate-400'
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
                        5. JP / Pertemuan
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
                    className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition"
                  >
                    Tambahkan Tugas ke {asgSelectedClasses.length || 1} Kelas
                  </button>
                </form>

                {/* Ringkasan JP Per Kelas */}
                <div className="pt-5 border-t border-slate-200">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
                    Ringkasan Beban Per Kelas (Maks {maxWeeklySlotsPerClass} JP)
                  </h4>
                  <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                    {masterClasses.map((c) => {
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
                              className={`h-1.5 rounded-full ${over ? 'bg-rose-500' : 'bg-indigo-500'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Right Column: Daftar Semua Guru (Clickable Chips), Aturan Tetap KBM Al-Qur'an, & Tabel Tugas */}
              <div className="lg:col-span-2 space-y-6">
                {/* Banner Aturan Tetap KBM Al-Qur'an Senin, Selasa, Rabu Berurutan Per Tingkat */}
                <div className="bg-emerald-50/90 border border-emerald-200 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-900 uppercase tracking-wide">
                      <Lock className="w-4 h-4 text-emerald-700" />
                      <span>Jadwal Tetap KBM Al-Qur&apos;an (Senin, Selasa, Rabu Berurutan Per Tingkat)</span>
                    </div>
                    <p className="text-xs text-emerald-800 leading-relaxed">
                      Hari <b>Senin, Selasa, dan Rabu</b> otomatis dikunci berurutan per tingkat:{' '}
                      <b>Tingkat Kelas 10 = Jam {quranRule.gradePeriods['10'][0]} &amp; {quranRule.gradePeriods['10'][1]}</b> ·{' '}
                      <b>Tingkat Kelas 11 = Jam {quranRule.gradePeriods['11'][0]} &amp; {quranRule.gradePeriods['11'][1]}</b> ·{' '}
                      <b>Tingkat Kelas 12 = Jam {quranRule.gradePeriods['12'][0]} &amp; {quranRule.gradePeriods['12'][1]}</b>.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleApplySequentialQuranScheduleNow}
                    className="px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 whitespace-nowrap shrink-0 shadow-xs"
                  >
                    Terapkan Jadwal Tetap Al-Qur&apos;an
                  </button>
                </div>

                {/* Daftar Semua Nama Guru & Ringkasan Total JP Per Guru (Klik untuk Pilih & Kasih Tugas) */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                      <h3 className="font-bold text-slate-900">
                        Daftar Nama Guru &amp; Ringkasan Total JP ({masterTeachers.length} Guru)
                      </h3>
                      <p className="text-xs text-slate-500">
                        Klik nama guru di bawah ini untuk memilih guru tersebut pada form sebelah kiri &amp; melihat rincian kelas/mapelnya.
                      </p>
                    </div>
                    {asgFilterTeacher !== 'ALL' && (
                      <button
                        type="button"
                        onClick={() => setAsgFilterTeacher('ALL')}
                        className="text-xs font-semibold text-indigo-600 hover:underline"
                      >
                        Tampilkan Semua Guru ({assignments.length} Tugas)
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-0.5">
                    {masterTeachers.map((t) => {
                      const jp = teacherJPMap[t.name] || 0;
                      const selected = asgTeacherName === t.name || asgFilterTeacher === t.name;
                      return (
                        <button
                          key={t.name}
                          type="button"
                          onClick={() => {
                            setAsgTeacherName(t.name);
                            setAsgFilterTeacher((prev) => (prev === t.name ? 'ALL' : t.name));
                          }}
                          className={`px-3 py-1.5 rounded-xl border text-xs flex items-center gap-2 transition ${
                            selected
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white hover:border-indigo-300'
                          }`}
                        >
                          <span className="font-semibold">{t.name}</span>
                          <span
                            className={`px-2 py-0.5 rounded-md font-bold ${
                              selected
                                ? 'bg-white/20 text-white'
                                : jp > 0
                                ? 'bg-indigo-100 text-indigo-700'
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
                    <h3 className="font-bold text-slate-900">
                      Daftar Pembagian Tugas ({filteredAssignments.length} Item)
                    </h3>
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
                          <th className="py-2 px-3">Kelas</th>
                          <th className="py-2 px-3">Mata Pelajaran</th>
                          <th className="py-2 px-3">Guru Pengampu</th>
                          <th className="py-2 px-3">Pola JP</th>
                          <th className="py-2 px-3 text-right">Hapus</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {filteredAssignments.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                              Belum ada tugas mengajar untuk filter ini. Pilih guru di atas atau tambahkan tugas di sebelah kiri.
                            </td>
                          </tr>
                        ) : (
                          filteredAssignments.map((a) => {
                            const col = getColorForSubject(a.subjectId);
                            const freq = a.freq || 1;
                            const grade = detectClassGradeLevel(a.classId);
                            const isQuran =
                              a.kategori === 'Al-Quran' || /QUR|TAHFIDZ|TAHSIN|HALAQAH/i.test(a.subjectId);
                            const [qStart, qEnd] = quranRule.gradePeriods[grade] || [1, 2];
                            return (
                              <tr key={a.id} className="hover:bg-slate-50">
                                <td className="py-2.5 px-3">
                                  <div className="font-bold text-slate-800">{a.classId}</div>
                                  <div className="text-[10px] text-slate-400">Tingkat {grade}</div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <span className={`px-2 py-0.5 rounded-md text-xs font-semibold ${col.badge}`}>
                                    {a.subjectId}
                                  </span>
                                  {isQuran && quranRule.enabled && (
                                    <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
                                      Tetap Sen–Rab: JP {qStart}–{qEnd}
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

                  {/* Aturan Jadwal Tetap KBM Al-Qur'an Senin, Selasa, Rabu */}
                  <div className="pt-3 border-t border-slate-200 space-y-3">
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
                          Kunci Jadwal Tetap KBM Al-Qur&apos;an (Senin, Selasa, Rabu)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Berurutan setiap tingkat di Jam 1–2, Jam 3–4, dan Jam 5–6.
                        </div>
                      </div>
                    </label>

                    {quranRule.enabled && (
                      <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 p-3 space-y-2">
                        {(
                          [
                            { grade: '10', label: 'Tingkat Kelas 10 (X)' },
                            { grade: '11', label: 'Tingkat Kelas 11 (XI)' },
                            { grade: '12', label: 'Tingkat Kelas 12 (XII)' },
                          ] as const
                        ).map((row) => {
                          const currentPair = quranRule.gradePeriods[row.grade].join('-');
                          return (
                            <div
                              key={row.grade}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-semibold text-emerald-950">{row.label}</span>
                              <select
                                value={currentPair}
                                onChange={(e) => {
                                  const [s, end] = e.target.value.split('-').map(Number);
                                  setQuranRule((prev) => ({
                                    ...prev,
                                    gradePeriods: {
                                      ...prev.gradePeriods,
                                      [row.grade]: [s, end] as [number, number],
                                    },
                                  }));
                                }}
                                className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-bold text-emerald-900"
                              >
                                <option value="1-2">Jam ke-1 &amp; 2</option>
                                <option value="3-4">Jam ke-3 &amp; 4</option>
                                <option value="5-6">Jam ke-5 &amp; 6</option>
                              </select>
                            </div>
                          );
                        })}
                        <div className="text-[10px] text-emerald-800 pt-1">
                          Hari: <b>Senin, Selasa, Rabu</b> (Otomatis terkunci sebelum menyusun mapel Akademik).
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
                      Algoritma menyusun jadwal secara otomatis dengan <b>7 lapisan validasi</b>: Pre-Flight Check kapasitas kelas &amp; guru, pemecahan blok JP &amp; anti-mapel ganda sehari, kunci jadwal tetap <b>KBM Al-Qur&apos;an Senin–Rabu berurutan per tingkat</b> (Kelas 10 JP 1–2, Kelas 11 JP 3–4, Kelas 12 JP 5–6), safeguard anti-hang <b>50.000 iterasi</b> dengan variasi acak, serta isolasi state <b>Draft Admin vs Published Portal Guru</b>.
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
          {/* TAB 4: LIHAT & DOWNLOAD                                          */}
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
                <>
                  {/* Toolbar */}
                  <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setViewSubTab('class')}
                        className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${
                          viewSubTab === 'class'
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        Jadwal Per Kelas ({masterClasses.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewSubTab('teacher')}
                        className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${
                          viewSubTab === 'teacher'
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        Jadwal Per Guru ({masterTeachers.length})
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {viewSubTab === 'class' ? (
                        <select
                          value={selectedClassFilter}
                          onChange={(e) => setSelectedClassFilter(e.target.value)}
                          className="px-3 py-2 rounded-xl border border-slate-300 text-sm font-medium bg-white"
                        >
                          <option value="all">Tampilkan Semua Kelas ({masterClasses.length})</option>
                          {masterClasses.map((c) => (
                            <option key={c.name} value={c.name}>
                              Kelas {c.name} ({c.level})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <select
                          value={selectedTeacherFilter}
                          onChange={(e) => setSelectedTeacherFilter(e.target.value)}
                          className="px-3 py-2 rounded-xl border border-slate-300 text-sm font-medium bg-white"
                        >
                          <option value="all">Tampilkan Semua Guru ({masterTeachers.length})</option>
                          {masterTeachers.map((t) => (
                            <option key={t.name} value={t.name}>
                              {t.name} ({t.code})
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          if (viewSubTab === 'class') {
                            const targetClasses =
                              selectedClassFilter === 'all'
                                ? masterClasses.map((c) => c.name)
                                : [selectedClassFilter];
                            downloadTimetablePdfPerKelas(activeSlots, targetClasses, periodsPerDay);
                          } else {
                            const targetTeachers =
                              selectedTeacherFilter === 'all'
                                ? masterTeachers.map((t) => t.name)
                                : [selectedTeacherFilter];
                            downloadTimetablePdfPerGuru(activeSlots, targetTeachers, periodsPerDay);
                          }
                          notify('File PDF Jadwal (A4 Landscape) berhasil diunduh.', 'success');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 transition"
                      >
                        <FileText className="w-4 h-4" />
                        <span>
                          {(viewSubTab === 'class' ? selectedClassFilter : selectedTeacherFilter) === 'all'
                            ? 'PDF Batch (Semua)'
                            : 'Download PDF'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (viewSubTab === 'class') {
                            const targetClasses =
                              selectedClassFilter === 'all'
                                ? masterClasses.map((c) => c.name)
                                : [selectedClassFilter];
                            downloadTimetableExcelPerKelas(activeSlots, targetClasses, periodsPerDay);
                          } else {
                            const targetTeachers =
                              selectedTeacherFilter === 'all'
                                ? masterTeachers.map((t) => t.name)
                                : [selectedTeacherFilter];
                            downloadTimetableExcelPerGuru(activeSlots, targetTeachers, periodsPerDay);
                          }
                          notify('File Excel (.xlsx) Multi-Sheet berhasil diunduh.', 'success');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition"
                      >
                        <FileSpreadsheet className="w-4 h-4" />
                        <span>Excel (.xlsx)</span>
                      </button>
                    </div>
                  </div>

                  {/* Timetable Cards List */}
                  <div className="space-y-6">
                    {viewSubTab === 'class'
                      ? (selectedClassFilter === 'all'
                          ? masterClasses
                          : masterClasses.filter((c) => c.name === selectedClassFilter)
                        ).map((cls) => {
                          const grade = detectClassGradeLevel(cls.name);
                          const [qStart, qEnd] = quranRule.gradePeriods[grade] || [1, 2];
                          return (
                            <div
                              key={cls.name}
                              className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                                <div>
                                  <div className="flex items-center gap-2">
                                    <h3 className="text-base font-bold text-slate-900">
                                      Jadwal Pelajaran Kelas {cls.name}
                                    </h3>
                                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                                      KBM Al-Qur&apos;an Sen–Rab: JP {qStart}–{qEnd}
                                    </span>
                                  </div>
                                  <p className="text-xs text-slate-500">
                                    {cls.level} · Wilayah {cls.gender} · Klik 2 sel pada tabel untuk menukar posisi jam pelajaran
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    downloadTimetablePdfPerKelas(activeSlots, [cls.name], periodsPerDay);
                                    notify(`PDF Jadwal Kelas ${cls.name} berhasil diunduh.`, 'success');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-700 text-xs font-semibold transition"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Unduh PDF Satuan</span>
                                </button>
                              </div>
                              {renderTimetableGrid('class', cls.name)}
                            </div>
                          );
                        })
                      : (selectedTeacherFilter === 'all'
                          ? masterTeachers
                          : masterTeachers.filter((t) => t.name === selectedTeacherFilter)
                        ).map((tch) => {
                          const tSlots = activeSlots.filter(
                            (s) => s.teacherId.trim().toUpperCase() === tch.name,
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
                                    <h3 className="text-base font-bold text-slate-900">
                                      Jadwal Mengajar: {tch.name} ({tch.code})
                                    </h3>
                                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-100 text-indigo-800">
                                      Total: {tSlots.length} JP / Minggu
                                    </span>
                                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
                                      {tClasses.length} Kelas
                                    </span>
                                  </div>
                                  <p className="text-xs text-slate-500 mt-0.5">
                                    {tch.peran} · Wilayah {tch.gender}
                                    {tSubjects.length > 0 ? ` · Mapel: ${tSubjects.join(', ')}` : ''}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    downloadTimetablePdfPerGuru(activeSlots, [tch.name], periodsPerDay);
                                    notify(`PDF Jadwal Guru ${tch.name} berhasil diunduh.`, 'success');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-700 text-xs font-semibold transition"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Unduh PDF Satuan</span>
                                </button>
                              </div>
                              {renderTimetableGrid('teacher', tch.name, activeSlots, true)}
                            </div>
                          );
                        })}
                  </div>
                </>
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
            const selectedTeacher =
              masterTeachers.find((t) => t.name === portalTeacherName) || masterTeachers[0];
            if (!selectedTeacher) {
              return (
                <div className="p-8 bg-white rounded-2xl border border-slate-200 text-center text-slate-500">
                  Belum ada data guru.
                </div>
              );
            }

            // Layer 5: Portal Guru strictly reads from publishedSlots (official published state)
            const portalSourceSlots = publishedSlots.length > 0 ? publishedSlots : activeSlots;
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

                {/* Indigo-900 Welcome & Teacher Selector Bar */}
                <div className="bg-indigo-900 text-white p-6 rounded-2xl shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                      <GraduationCap className="w-7 h-7 text-indigo-200" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-indigo-300 uppercase tracking-wider">
                        Portal Guru (Read-Only Otomatis — Single Source of Truth)
                      </div>
                      <h2 className="text-xl font-bold mt-0.5">
                        Selamat Datang, {selectedTeacher.name}
                      </h2>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 bg-white/10 p-2 rounded-xl border border-white/15">
                    <span className="text-xs text-indigo-200 pl-2 whitespace-nowrap">
                      Pilih Guru:
                    </span>
                    <select
                      value={selectedTeacher.name}
                      onChange={(e) => setPortalTeacherName(e.target.value)}
                      className="bg-white text-slate-900 text-sm font-semibold px-3 py-1.5 rounded-lg outline-none max-w-[260px]"
                    >
                      {masterTeachers.map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name} ({t.code})
                        </option>
                      ))}
                    </select>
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
                        Total Beban Mengajar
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
                        Jumlah Kelas Diampu
                      </div>
                      <div className="text-2xl font-extrabold text-slate-900">
                        {uniqueClasses.size} Kelas
                      </div>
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
                        <span>Jadwal Mengajar Pribadi — {selectedTeacher.name}</span>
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
                  {renderTimetableGrid('teacher', selectedTeacher.name, portalSourceSlots, true)}
                </div>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
};
