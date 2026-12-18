/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookCheck,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Cloud,
  CloudUpload,
  Database,
  FileSpreadsheet,
  Info,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  Sun,
  Upload,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  formatFirebaseAuthError,
  googleProvider,
  onAuthStateChanged,
  pullSnapshotFromFirestore,
  pushSnapshotToFirestore,
  signInWithPopup,
  type CloudSyncSnapshotPayload,
  type User as FirebaseUser,
} from './firebase';
import { AkunGuruModule } from './components/AkunGuruModule';
import { DasborTerpaduModule } from './components/DasborTerpaduModule';
import { ImportDataLogModule } from './components/ImportDataLogModule';
import { ImportSimModule } from './components/ImportSimModule';
import { JadwalModule } from './components/JadwalModule';
import { LabkomRuangModule } from './components/LabkomRuangModule';
import { LoginPortal, type LoginPortalTab } from './components/LoginPortal';
import { MonitoringLaporanModule } from './components/MonitoringLaporanModule';
import { ParentPortalModule } from './components/ParentPortalModule';
import { PiketInvalModule } from './components/PiketInvalModule';
import { PresensiModule } from './components/PresensiModule';
import { QuotaBridgeModule } from './components/QuotaBridgeModule';
import { TimetableGeneratorAdmin } from './components/TimetableGeneratorAdmin';
import { UjianModule } from './components/UjianModule';
import { WaliKelasModule } from './components/WaliKelasModule';
import type {
  DashboardStats,
  ExamScheduleItem,
  Gender,
  PembinaanJalur,
  PresensiType,
  ReportOptions,
  RoomMapping,
  SystemCounts,
  TeacherPublic,
  WilayahFilter,
} from './types';
import { getAcademicSemester } from './utils/semesterHelpers';
import {
  DB_EXPLICIT_EMPTY_KEY,
  DB_MIRROR_KEY,
  LEGACY_BUNDLED_MIRROR_KEY,
  buildInstantBootstrapFromMirror,
  cleanGuruDisplayName,
  ensureServerHydratedFromMirror,
  getLocalMirrorSnapshot,
  loadPersistedModule,
  loadPersistedQuickGuru,
  loadPersistedUser,
  mergeIntoLocalMirror,
  mergeSnapshotsNonDestructive,
  savePersistedModule,
  savePersistedQuickGuru,
  savePersistedUser,
  scoreSnapshotObject,
} from './utils/sessionPersistence';

const VALID_MODULES: readonly ActiveModule[] = [
  'presensi',
  'labkom',
  'walikelas',
  'dashboard',
  'jadwal',
  'timetable',
  'akunguru',
  'ujian',
  'piket',
  'monitoring',
  'parentportal',
  'import',
  'importlog',
  'quota',
];

type ActiveModule =
  | 'presensi'
  | 'labkom'
  | 'walikelas'
  | 'dashboard'
  | 'jadwal'
  | 'timetable'
  | 'akunguru'
  | 'ujian'
  | 'piket'
  | 'monitoring'
  | 'parentportal'
  | 'import'
  | 'importlog'
  | 'quota';

interface BootstrapPayload {
  teachers: TeacherPublic[];
  rooms: RoomMapping[];
  options: ReportOptions;
  stats: DashboardStats;
  counts: SystemCounts;
  examSchedules?: ExamScheduleItem[];
}

interface ToastItem {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

const MODULE_META: Record<
  ActiveModule,
  {
    title: string;
    shortLabel: string;
    group: string;
  }
> = {
  dashboard: {
    title: 'Dasbor harian',
    shortLabel: 'Dasbor',
    group: 'Ringkasan',
  },
  presensi: {
    title: 'Buku presensi harian',
    shortLabel: 'Presensi',
    group: 'Kegiatan harian',
  },
  walikelas: {
    title: 'Pembinaan santri',
    shortLabel: 'Pembinaan',
    group: 'Pendampingan',
  },
  labkom: {
    title: 'Peminjaman labkom & ruang',
    shortLabel: 'Labkom',
    group: 'Kegiatan harian',
  },
  monitoring: {
    title: 'Monitoring & laporan',
    shortLabel: 'Laporan',
    group: 'Ringkasan',
  },
  parentportal: {
    title: 'Portal wali santri',
    shortLabel: 'Portal wali',
    group: 'Pendampingan',
  },
  ujian: {
    title: 'Ujian & berita acara',
    shortLabel: 'Ujian',
    group: 'Akademik',
  },
  piket: {
    title: 'Piket & guru pengganti',
    shortLabel: 'Piket',
    group: 'Akademik',
  },
  jadwal: {
    title: 'Jadwal & perubahan JP',
    shortLabel: 'Jadwal',
    group: 'Akademik',
  },
  timetable: {
    title: 'Susun matriks jadwal',
    shortLabel: 'Matriks jadwal',
    group: 'Akademik',
  },
  akunguru: {
    title: 'Dasbor akun guru & wali',
    shortLabel: 'Akun saya',
    group: 'Pengaturan',
  },
  import: {
    title: 'Data santri, akun & sistem',
    shortLabel: 'Data & sistem',
    group: 'Pengaturan',
  },
  importlog: {
    title: 'Import Data Log',
    shortLabel: 'Import Log',
    group: 'Pengaturan',
  },
  quota: {
    title: 'Sinkronisasi & cadangan cloud',
    shortLabel: 'Cloud & Sheets',
    group: 'Pengaturan',
  },
};

function scoreCounts(c?: SystemCounts | null): number {
  if (!c) return 0;
  return (
    (c.students || 0) * 5 +
    Math.max(0, (c.teachers || 0) - 1) * 3 +
    (c.schedules || 0) * 2 +
    (c.rooms || 0) +
    (c.attendanceLogs || 0) * 3 +
    (c.pembinaanRecords || 0) * 3 +
    (c.examLogs || 0) * 2
  );
}

export default function App() {
  // Halaman depan langsung terbuka untuk input presensi & pembinaan tanpa login,
  // atau kembali ke halaman terakhir yang diakses saat refresh.
  const [entryMode, setEntryMode] = useState<'app' | 'login'>('app');
  const [loginTab, setLoginTab] = useState<LoginPortalTab>('guru');
  const [activeModule, setActiveModule] = useState<ActiveModule>(() => {
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    if (params?.get('guru')) return 'presensi';
    return loadPersistedModule(VALID_MODULES, 'presensi');
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarMinimized, setSidebarMinimized] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem('pintar_sidebar_minimized_v1') === '1';
    } catch {
      return false;
    }
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.classList.contains('dark');
  });
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      localStorage.setItem('pintar_sidebar_minimized_v1', sidebarMinimized ? '1' : '0');
    } catch {
      // ignore
    }
  }, [sidebarMinimized]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('pintar_theme_v1', darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(() =>
    buildInstantBootstrapFromMirror(),
  );
  const [unlockedTeacher, setUnlockedTeacher] = useState<TeacherPublic | null>(() =>
    loadPersistedUser(),
  );
  const [quickGuru, setQuickGuru] = useState<string>(() => {
    const u = loadPersistedUser();
    const fallbackName = u ? cleanGuruDisplayName(u.nama) : '';
    return loadPersistedQuickGuru(fallbackName);
  });
  const [presensiPreset, setPresensiPreset] = useState<{
    key: number;
    jenis?: PresensiType;
    gender?: Gender;
    target?: string;
  }>({ key: 0 });
  const [pembinaanPreset, setPembinaanPreset] = useState<{
    key: number;
    jalur?: PembinaanJalur;
    wilayah?: WilayahFilter;
  }>({ key: 0 });
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(() => auth.currentUser);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [lastCloudSyncTime, setLastCloudSyncTime] = useState<string>('');
  const [dismissedVercelBanner, setDismissedVercelBanner] = useState(false);
  const isVercelHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.vercel.app') || window.location.hostname.includes('vercel'));
  const firebaseRestoredUidRef = useRef<string | null>(null);
  const cloudPushInFlightRef = useRef<boolean>(false);
  const cloudPushPendingRef = useRef<boolean>(false);
  const cloudRetryCountRef = useRef<number>(0);
  const suppressCloudPushUntilRef = useRef<number>(0);
  const lastHiddenAtRef = useRef<number>(0);

  const CLOUD_DIRTY_KEY = 'pintar_cloud_dirty_v1';
  const markCloudDirty = useCallback(() => {
    try {
      localStorage.setItem(CLOUD_DIRTY_KEY, '1');
    } catch {
      // ignore
    }
  }, []);
  const clearCloudDirty = useCallback(() => {
    try {
      localStorage.removeItem(CLOUD_DIRTY_KEY);
    } catch {
      // ignore
    }
  }, []);
  const isCloudDirty = useCallback(() => {
    try {
      return localStorage.getItem(CLOUD_DIRTY_KEY) === '1';
    } catch {
      return false;
    }
  }, []);

  const persistSessionUser = useCallback((teacher: TeacherPublic | null) => {
    savePersistedUser(teacher);
  }, []);

  useEffect(() => {
    savePersistedModule(activeModule);
  }, [activeModule]);

  useEffect(() => {
    savePersistedQuickGuru(quickGuru);
  }, [quickGuru]);

  const toggleGroupCollapsed = (groupName: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupName]: !prev[groupName] }));
  };

  const notify = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const syncBrowserMirror = useCallback(async () => {
    try {
      const res = await fetch('/api/system/snapshot');
      if (!res.ok) return;
      const snap = (await res.json()) as Record<string, unknown>;
      const serverSnapScore = scoreSnapshotObject(snap);
      if (serverSnapScore <= 0) return;

      // Always merge non-destructively so a cold Vercel serverless container can NEVER wipe
      // rooms, exam rooms, exam schedules, Berita Acara logs, attendance, or pembinaan saved locally.
      mergeIntoLocalMirror(snap);
    } catch {
      // Ignore localStorage quota or transient network errors
    }
  }, []);

  const handleExplicitReset = useCallback(() => {
    try {
      localStorage.removeItem(DB_MIRROR_KEY);
      localStorage.removeItem(LEGACY_BUNDLED_MIRROR_KEY);
      localStorage.setItem(DB_EXPLICIT_EMPTY_KEY, '1');
    } catch {
      // Ignore
    }
  }, []);

  const loadBootstrap = useCallback(async (options?: { skipMirrorWrite?: boolean; skipRestoreCheck?: boolean }) => {
    try {
      const res = await fetch('/api/bootstrap');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as BootstrapPayload;

      // Whenever a Vercel serverless container wakes up cold or lags behind our local mirror,
      // automatically hydrate that container before displaying data.
      const serverScore =
        scoreCounts(data.counts) +
        (data.options?.ruanganUjian?.length || 0) * 4 +
        (data.examSchedules?.length || 0) * 4 +
        (data.counts?.labkomBookings || 0) * 2;

      if (!options?.skipRestoreCheck) {
        try {
          const mirrorSnap = getLocalMirrorSnapshot();
          if (mirrorSnap) {
            const mirrorScore = scoreSnapshotObject(mirrorSnap);
            const arrLen = (v: unknown) => (Array.isArray(v) ? v.length : 0);
            const mirrorHasMore =
              arrLen(mirrorSnap.students) > (data.counts.students || 0) ||
              arrLen(mirrorSnap.schedules) > (data.counts.schedules || 0) ||
              arrLen(mirrorSnap.rooms) > (data.counts.rooms || 0) ||
              arrLen(mirrorSnap.ruanganUjian) > (data.options?.ruanganUjian?.length || 0) ||
              arrLen(mirrorSnap.examSchedules) > (data.examSchedules?.length || 0) ||
              arrLen(mirrorSnap.attendanceLogs) > (data.counts.attendanceLogs || 0) ||
              arrLen(mirrorSnap.pembinaanRecords) > (data.counts.pembinaanRecords || 0) ||
              arrLen(mirrorSnap.examLogs) > (data.counts.examLogs || 0) ||
              arrLen(mirrorSnap.labkomBookings) > (data.counts.labkomBookings || 0);

            if (mirrorScore > serverScore || mirrorHasMore) {
              const restored = await ensureServerHydratedFromMirror(true, 'merge');
              if (restored) {
                const refreshed = await fetch('/api/bootstrap');
                if (refreshed.ok) {
                  const refreshedData = (await refreshed.json()) as BootstrapPayload;
                  setBootstrap(refreshedData);
                  return;
                }
              }
            }
          }
        } catch {
          // Proceed with live bootstrap data
        }
      }

      setBootstrap(data);
      setUnlockedTeacher((prev) => {
        if (!prev) return prev;
        const fresh = data.teachers.find(
          (t) =>
            t.id === prev.id ||
            t.username.toLowerCase() === prev.username.toLowerCase() ||
            t.nama.toUpperCase() === prev.nama.toUpperCase(),
        );
        if (fresh) {
          persistSessionUser(fresh);
          return fresh;
        }
        return prev;
      });
      if (!options?.skipMirrorWrite && serverScore > 0) {
        syncBrowserMirror();
      }
    } catch {
      notify('Gagal memuat data master dari server.', 'error');
    }
  }, [notify, persistSessionUser, syncBrowserMirror]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const guruParam = params.get('guru');
    if (guruParam) {
      setQuickGuru(guruParam);
      setActiveModule('presensi');
      setEntryMode('app');
    }
    loadBootstrap();
  }, [loadBootstrap]);

  const pushCurrentDataToFirebase = useCallback(
    async (opts?: { silent?: boolean; snapshotOverride?: CloudSyncSnapshotPayload }) => {
      if (!auth.currentUser) return;
      if (cloudPushInFlightRef.current) {
        cloudPushPendingRef.current = true;
        return;
      }
      cloudPushInFlightRef.current = true;
      setCloudSyncing(true);
      try {
        let baseSnapshot: Record<string, unknown> | null = opts?.snapshotOverride
          ? (opts.snapshotOverride as unknown as Record<string, unknown>)
          : null;

        if (!baseSnapshot) {
          const snapRes = await fetch('/api/firebase/snapshot');
          const serverSnap = snapRes.ok ? ((await snapRes.json()) as Record<string, unknown>) : null;
          const mirrorSnap = getLocalMirrorSnapshot();
          // Merge local mirror + server snapshot non-destructively so a cold Vercel container
          // can never push an incomplete snapshot to Firebase.
          baseSnapshot = mergeSnapshotsNonDestructive(mirrorSnap, serverSnap);
        }

        const snapshot = baseSnapshot as unknown as CloudSyncSnapshotPayload;
        const totalLocal =
          (Array.isArray(snapshot.students) ? snapshot.students.length : 0) +
          (Array.isArray(snapshot.teachers) ? snapshot.teachers.length : 0) +
          (Array.isArray(snapshot.rooms) ? snapshot.rooms.length : 0) +
          (Array.isArray(snapshot.ruanganUjian) ? snapshot.ruanganUjian.length : 0) +
          (Array.isArray(snapshot.examSchedules) ? snapshot.examSchedules.length : 0) +
          (Array.isArray(snapshot.examLogs) ? snapshot.examLogs.length : 0) +
          (Array.isArray(snapshot.teacherAbsences) ? snapshot.teacherAbsences.length : 0) +
          (Array.isArray(snapshot.schedules) ? snapshot.schedules.length : 0) +
          (Array.isArray(snapshot.attendanceLogs) ? snapshot.attendanceLogs.length : 0) +
          (Array.isArray(snapshot.pembinaanRecords) ? snapshot.pembinaanRecords.length : 0);
        if (totalLocal === 0) return;

        // Always use non-destructive upsert (pruneRemoved: false) during automatic/general syncs
        const summary = await pushSnapshotToFirestore(snapshot, { pruneRemoved: false });
        clearCloudDirty();
        cloudRetryCountRef.current = 0;
        const nowTime = new Date().toTimeString().slice(0, 5);
        setLastCloudSyncTime(nowTime);
        await fetch('/api/firebase/mark-synced', { method: 'POST' }).catch(() => {});
        if (!opts?.silent) {
          notify(
            `Tersimpan otomatis ke Firebase: ${summary.studentsSynced} santri, ${summary.staffSynced} pegawai, ${summary.schedulesSynced} jadwal, ${summary.examRoomsSynced} ruang ujian, ${summary.examSchedulesSynced} jadwal ujian, ${summary.examLogsSynced} BA ujian, ${summary.attendanceSynced} presensi.`,
            'success'
          );
        }
      } catch (err) {
        markCloudDirty();
        if (!opts?.silent) {
          notify(`Gagal menyimpan ke Firebase: ${(err as Error).message}`, 'error');
        } else if (cloudRetryCountRef.current < 3 && navigator.onLine !== false) {
          cloudRetryCountRef.current += 1;
          window.setTimeout(() => {
            if (auth.currentUser && isCloudDirty()) {
              pushCurrentDataToFirebase({ silent: true });
            }
          }, 6000);
        }
      } finally {
        cloudPushInFlightRef.current = false;
        setCloudSyncing(false);
        if (cloudPushPendingRef.current) {
          cloudPushPendingRef.current = false;
          window.setTimeout(() => {
            pushCurrentDataToFirebase({ silent: true });
          }, 700);
        }
      }
    },
    [clearCloudDirty, isCloudDirty, markCloudDirty, notify]
  );

  const reconcileWithFirebaseOnConnect = useCallback(
    async (user: FirebaseUser, forceReconcile = false) => {
      if (!forceReconcile && firebaseRestoredUidRef.current === user.uid) return;
      firebaseRestoredUidRef.current = user.uid;
      setCloudSyncing(true);
      try {
        const [bootRes, cloudData] = await Promise.all([
          fetch('/api/bootstrap').then((r) => (r.ok ? (r.json() as Promise<BootstrapPayload>) : null)),
          pullSnapshotFromFirestore(),
        ]);
        const cloudTotal =
          cloudData.students.length +
          cloudData.teachers.length +
          cloudData.rooms.length +
          cloudData.ruanganUjian.length +
          cloudData.examSchedules.length +
          cloudData.examLogs.length +
          cloudData.teacherAbsences.length +
          cloudData.schedules.length +
          cloudData.attendanceLogs.length +
          cloudData.pembinaanRecords.length;

        // First, immediately merge Cloud data into local browser mirror so it's protected against any cold container
        const mergedWithMirror =
          cloudTotal > 0
            ? mergeIntoLocalMirror(cloudData as unknown as Record<string, unknown>)
            : getLocalMirrorSnapshot();

        const serverCounts = bootRes?.counts;
        const serverExamRoomsCount = bootRes?.options?.ruanganUjian?.length || 0;
        const serverExamSchedulesCount = bootRes?.examSchedules?.length || 0;
        const serverHasData =
          scoreCounts(serverCounts) > 0 || serverExamRoomsCount > 0 || serverExamSchedulesCount > 0;

        let authoritativeMerged: Record<string, unknown> | null = mergedWithMirror;
        const mergedCount = (key: string) =>
          authoritativeMerged && Array.isArray(authoritativeMerged[key])
            ? (authoritativeMerged[key] as unknown[]).length
            : 0;

        const cloudOrMirrorHasMoreData =
          Math.max(cloudData.students.length, mergedCount('students')) > (serverCounts?.students || 0) ||
          Math.max(cloudData.schedules.length, mergedCount('schedules')) > (serverCounts?.schedules || 0) ||
          Math.max(cloudData.rooms.length, mergedCount('rooms')) > (serverCounts?.rooms || 0) ||
          Math.max(cloudData.ruanganUjian.length, mergedCount('ruanganUjian')) > serverExamRoomsCount ||
          Math.max(cloudData.examSchedules.length, mergedCount('examSchedules')) > serverExamSchedulesCount ||
          Math.max(cloudData.examLogs.length, mergedCount('examLogs')) > (serverCounts?.examLogs || 0) ||
          Math.max(cloudData.teacherAbsences.length, mergedCount('teacherAbsences')) > 0 ||
          Math.max(cloudData.attendanceLogs.length, mergedCount('attendanceLogs')) > (serverCounts?.attendanceLogs || 0) ||
          Math.max(cloudData.pembinaanRecords.length, mergedCount('pembinaanRecords')) >
            (serverCounts?.pembinaanRecords || 0);

        // Always merge Cloud + local mirror into the active server container when any data exists.
        // Comparing raw array lengths alone can miss Tuesday/date-specific or edited records when counts match!
        const hasMergePayload =
          cloudTotal > 0 ||
          Boolean(
            mergedWithMirror &&
              (mergedCount('students') > 0 ||
                mergedCount('schedules') > 0 ||
                mergedCount('examSchedules') > 0 ||
                mergedCount('examLogs') > 0 ||
                mergedCount('attendanceLogs') > 0 ||
                mergedCount('pembinaanRecords') > 0 ||
                mergedCount('teacherAbsences') > 0),
          );

        if (hasMergePayload && (!serverHasData || cloudTotal > 0 || cloudOrMirrorHasMoreData)) {
          suppressCloudPushUntilRef.current = Date.now() + 4000;
          const restoreRes = await fetch('/api/system/restore-snapshot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ snapshot: mergedWithMirror || cloudData, mode: 'merge' }),
          });
          if (restoreRes.ok) {
            const restoredJson = await restoreRes.json().catch(() => null);
            if (restoredJson?.snapshot && typeof restoredJson.snapshot === 'object') {
              authoritativeMerged = mergeIntoLocalMirror(
                restoredJson.snapshot as Record<string, unknown>,
              );
            }
            await loadBootstrap({ skipRestoreCheck: true, skipMirrorWrite: true });
            window.dispatchEvent(new CustomEvent('pintar:data-restored'));
            if (cloudTotal > 0 && !forceReconcile) {
              notify(
                `Data dipulihkan otomatis dari Firebase (${cloudData.students.length} santri, ${cloudData.schedules.length} jadwal, ${cloudData.ruanganUjian.length} ruang ujian, ${cloudData.examSchedules.length} jadwal ujian, ${cloudData.examLogs.length} BA ujian).`,
                'success'
              );
            }
          }
        }

        const mergedLen = (key: string) =>
          authoritativeMerged && Array.isArray(authoritativeMerged[key])
            ? (authoritativeMerged[key] as unknown[]).length
            : 0;

        const localHasNewerRecords =
          mergedLen('students') > cloudData.students.length ||
          mergedLen('schedules') > cloudData.schedules.length ||
          mergedLen('rooms') > cloudData.rooms.length ||
          mergedLen('ruanganUjian') > cloudData.ruanganUjian.length ||
          mergedLen('examSchedules') > cloudData.examSchedules.length ||
          mergedLen('examLogs') > cloudData.examLogs.length ||
          mergedLen('teacherAbsences') > cloudData.teacherAbsences.length ||
          mergedLen('attendanceLogs') > cloudData.attendanceLogs.length ||
          mergedLen('pembinaanRecords') > cloudData.pembinaanRecords.length;

        const hasPendingDirty = isCloudDirty();

        if ((serverHasData || mergedWithMirror) && (cloudTotal === 0 || localHasNewerRecords || hasPendingDirty)) {
          await pushCurrentDataToFirebase({
            silent: true,
            snapshotOverride: authoritativeMerged
              ? (authoritativeMerged as unknown as CloudSyncSnapshotPayload)
              : undefined,
          });
        } else if (cloudTotal > 0) {
          setLastCloudSyncTime(new Date().toTimeString().slice(0, 5));
        }
      } catch (err) {
        firebaseRestoredUidRef.current = null;
        console.warn('Reconcile Firebase tertunda:', err);
      } finally {
        setCloudSyncing(false);
      }
    },
    [isCloudDirty, loadBootstrap, notify, pushCurrentDataToFirebase]
  );

  // Track Firebase Google Auth session and automatically reconcile cloud data across updates
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      if (user) {
        reconcileWithFirebaseOnConnect(user);
      } else {
        firebaseRestoredUidRef.current = null;
      }
    });
    return () => unsub();
  }, [reconcileWithFirebaseOnConnect]);

  const handleQuickFirebaseAction = async () => {
    if (!fbUser) {
      try {
        const res = await signInWithPopup(auth, googleProvider);
        setFbUser(res.user);
        notify(`Terhubung ke Firebase (${res.user.email}). Sinkronisasi otomatis aktif tanpa perlu klik simpan manual.`, 'success');
      } catch (err) {
        notify(formatFirebaseAuthError(err), 'error');
      }
      return;
    }
    await reconcileWithFirebaseOnConnect(fbUser, true);
    await pushCurrentDataToFirebase({ silent: false });
  };

  // Automatic mirror & Firebase Firestore sync whenever any module emits pintar:data-mutated
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let syncTimer: number | null = null;
    let cloudTimer: number | null = null;

    const scheduleMirrorSync = () => {
      markCloudDirty();
      cloudRetryCountRef.current = 0;

      if (syncTimer) window.clearTimeout(syncTimer);
      syncTimer = window.setTimeout(() => {
        syncBrowserMirror();
      }, 30);

      if (auth.currentUser) {
        if (cloudTimer) window.clearTimeout(cloudTimer);
        const now = Date.now();
        const delay =
          now > suppressCloudPushUntilRef.current
            ? 600
            : Math.max(600, suppressCloudPushUntilRef.current - now + 200);
        cloudTimer = window.setTimeout(() => {
          pushCurrentDataToFirebase({ silent: true });
        }, delay);
      }
    };

    const flushPendingIfNeeded = () => {
      syncBrowserMirror();
      if (auth.currentUser && isCloudDirty() && Date.now() > suppressCloudPushUntilRef.current) {
        pushCurrentDataToFirebase({ silent: true });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAtRef.current = Date.now();
        flushPendingIfNeeded();
      } else if (document.visibilityState === 'visible' && auth.currentUser) {
        if (isCloudDirty()) {
          pushCurrentDataToFirebase({ silent: true });
        } else if (lastHiddenAtRef.current > 0 && Date.now() - lastHiddenAtRef.current > 15_000) {
          reconcileWithFirebaseOnConnect(auth.currentUser, true);
        }
      }
    };

    const onOnline = () => {
      cloudRetryCountRef.current = 0;
      if (auth.currentUser) {
        if (isCloudDirty()) {
          pushCurrentDataToFirebase({ silent: true });
        } else {
          reconcileWithFirebaseOnConnect(auth.currentUser, true);
        }
      }
    };

    const onDataRestored = () => {
      suppressCloudPushUntilRef.current = Date.now() + 3000;
      loadBootstrap({ skipRestoreCheck: true });
    };

    window.addEventListener('pintar:data-mutated', scheduleMirrorSync);
    window.addEventListener('pintar:data-restored', onDataRestored);
    window.addEventListener('pagehide', flushPendingIfNeeded);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pintar:data-mutated', scheduleMirrorSync);
      window.removeEventListener('pintar:data-restored', onDataRestored);
      window.removeEventListener('pagehide', flushPendingIfNeeded);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (syncTimer) window.clearTimeout(syncTimer);
      if (cloudTimer) window.clearTimeout(cloudTimer);
    };
  }, [isCloudDirty, loadBootstrap, markCloudDirty, pushCurrentDataToFirebase, reconcileWithFirebaseOnConnect, syncBrowserMirror]);

  const navGroups: Array<{
    group: string;
    items: Array<{
      id: ActiveModule;
      label: string;
      sub: string;
      icon: React.ComponentType<{ className?: string }>;
      requiresLogin?: boolean;
    }>;
  }> = [
    {
      group: 'Kegiatan harian',
      items: [
        { id: 'presensi', label: 'Presensi harian', sub: "Asrama, Al-Qur'an, kelas", icon: BookCheck },
        { id: 'ujian', label: 'Ujian & berita acara', sub: 'Kehadiran & susulan', icon: ClipboardCheck },
        { id: 'walikelas', label: 'Pembinaan santri', sub: 'Catatan wali & musyrif', icon: ShieldCheck },
        { id: 'labkom', label: 'Peminjaman labkom', sub: 'Ruang & denah PC', icon: Monitor },
      ],
    },
    {
      group: 'Ringkasan & wali',
      items: [
        { id: 'dashboard', label: 'Dasbor harian', sub: 'Ringkasan Putra & Putri', icon: LayoutDashboard },
        { id: 'monitoring', label: 'Monitoring & laporan', sub: 'Rekap harian & bulanan', icon: BarChart3 },
        { id: 'parentportal', label: 'Portal wali santri', sub: 'Cek perkembangan via NIS', icon: Users },
      ],
    },
    {
      group: 'Jadwal & piket',
      items: [
        { id: 'piket', label: 'Piket & pengganti', sub: 'Guru berhalangan & inval', icon: UserX },
        { id: 'jadwal', label: 'Jadwal mengajar', sub: 'Atur JP & pindah kelas', icon: CalendarClock, requiresLogin: true },
        { id: 'timetable', label: 'Matriks jadwal', sub: 'Susun & unduh jadwal', icon: CalendarClock, requiresLogin: true },
      ],
    },
    {
      group: 'Akun & sistem',
      items: [
        { id: 'akunguru', label: 'Dasbor akun guru', sub: 'Rekap mengajar & binaan', icon: UserCheck, requiresLogin: true },
        { id: 'import', label: 'Data & sistem', sub: 'Santri, akun & impor', icon: Upload, requiresLogin: true },
        { id: 'importlog', label: 'Import Data Log', sub: 'CSV/XLSX presensi per sesi', icon: FileSpreadsheet, requiresLogin: true },
        { id: 'quota', label: 'Sinkronisasi cloud', sub: 'Cadangan & Google Sheets', icon: Database, requiresLogin: true },
      ],
    },
  ];

  const openLoginPortal = (tab: LoginPortalTab) => {
    setLoginTab(tab);
    setMenuOpen(false);
    setEntryMode('login');
  };

  const handleSelectModule = (id: ActiveModule) => {
    setActiveModule(id);
    setMenuOpen(false);
  };

  const handleNavigateFromDashboard = useCallback(
    (
      mod: ActiveModule,
      opts?: { presensiJenis?: PresensiType; pembinaanJalur?: PembinaanJalur; wilayah?: WilayahFilter }
    ) => {
      if (mod === 'presensi' && (opts?.presensiJenis || opts?.wilayah)) {
        setPresensiPreset({
          key: Date.now(),
          jenis: opts.presensiJenis,
          gender: opts.wilayah === 'Putra' || opts.wilayah === 'Putri' ? opts.wilayah : undefined,
        });
      }
      if (mod === 'walikelas' && (opts?.pembinaanJalur || opts?.wilayah)) {
        setPembinaanPreset({
          key: Date.now(),
          jalur: opts.pembinaanJalur,
          wilayah: opts.wilayah,
        });
      }
      setActiveModule(mod);
      setMenuOpen(false);
    },
    []
  );

  const handleLoginSuccess = (teacher: TeacherPublic) => {
    setUnlockedTeacher(teacher);
    persistSessionUser(teacher);
    const isAdmin = teacher.peran === 'Admin Super' || teacher.peran === 'Admin SIM';
    setQuickGuru(isAdmin ? '' : teacher.nama);
    if (activeModule !== 'timetable' && activeModule !== 'jadwal') {
      setActiveModule(isAdmin ? 'import' : 'akunguru');
    }
    setEntryMode('app');
    loadBootstrap();
  };

  const handleAccountCreated = (teacher: TeacherPublic) => {
    setUnlockedTeacher(teacher);
    persistSessionUser(teacher);
    const isAdmin = teacher.peran === 'Admin Super' || teacher.peran === 'Admin SIM';
    setQuickGuru(isAdmin ? '' : teacher.nama);
    if (activeModule !== 'timetable' && activeModule !== 'jadwal') {
      setActiveModule(isAdmin ? 'import' : 'akunguru');
    }
    setEntryMode('app');
    loadBootstrap();
  };

  const handleLogout = () => {
    setUnlockedTeacher(null);
    persistSessionUser(null);
    setQuickGuru('');
    if (
      activeModule === 'akunguru' ||
      activeModule === 'import' ||
      activeModule === 'importlog' ||
      activeModule === 'quota' ||
      activeModule === 'jadwal' ||
      activeModule === 'timetable'
    ) {
      setActiveModule('presensi');
    }
  };

  const toastLayer = (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-5 right-3 sm:right-5 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-1.5rem)] sm:w-full pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs font-medium shadow-lg ${
            t.type === 'success'
              ? 'border-[#1f8a5b]/30 bg-white dark:bg-[#151d33] text-[#166643] dark:text-[#6ee0aa]'
              : t.type === 'error'
              ? 'border-[#c53030]/35 bg-white dark:bg-[#151d33] text-[#9b2020] dark:text-[#f59797]'
              : 'border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] text-[#16233f] dark:text-slate-100'
          }`}
        >
          {t.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-[#1f8a5b] dark:text-[#4cc38a] shrink-0 mt-0.5" />
          ) : t.type === 'error' ? (
            <AlertCircle className="h-4 w-4 text-[#c53030] dark:text-[#f27a7a] shrink-0 mt-0.5" />
          ) : (
            <Info className="h-4 w-4 text-[#243b73] dark:text-[#9bb4f5] shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-relaxed">{t.message}</span>
        </div>
      ))}
    </div>
  );

  const renderLoginGate = (title: string, description: string, adminOnly = false, fallbackModule: ActiveModule = 'presensi') => (
    <div className="mx-auto max-w-lg py-8">
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-6 sm:p-8 text-center space-y-4">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-[#16233f]/8 dark:bg-[#9bb4f5]/12 text-[#243b73] dark:text-[#9bb4f5]">
          <Lock className="h-5 w-5" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-display text-lg font-semibold text-[#16233f] dark:text-white">
            {title}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-md mx-auto">
            {description}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {!adminOnly && (
            <button
              type="button"
              onClick={() => openLoginPortal('guru')}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] rounded-lg bg-[#243b73] hover:bg-[#1b2d59] dark:bg-[#9bb4f5] dark:hover:bg-[#b6c8fa] px-4 py-2 text-xs font-semibold text-white dark:text-[#0a0f1d] transition-colors"
            >
              <UserCheck className="h-4 w-4" />
              Masuk sebagai guru
            </button>
          )}
          <button
            type="button"
            onClick={() => openLoginPortal('admin')}
            className={`inline-flex items-center justify-center gap-2 min-h-[42px] rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
              adminOnly
                ? 'bg-[#243b73] hover:bg-[#1b2d59] dark:bg-[#9bb4f5] dark:hover:bg-[#b6c8fa] text-white dark:text-[#0a0f1d]'
                : 'border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1c2742] text-[#16233f] dark:text-slate-100 hover:bg-[#f4f6f9] dark:hover:bg-[#243354]'
            }`}
          >
            <LogIn className="h-4 w-4" />
            Masuk sebagai admin
          </button>
          <button
            type="button"
            onClick={() => setActiveModule(fallbackModule)}
            className="inline-flex items-center justify-center min-h-[42px] rounded-lg px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#16233f] dark:hover:text-white transition-colors"
          >
            Kembali ke {MODULE_META[fallbackModule].shortLabel.toLowerCase()}
          </button>
        </div>
      </div>
    </div>
  );

  const renderSidebarContent = (isMobileDrawer = false) => {
    const isCompact = !isMobileDrawer && sidebarMinimized;

    return (
      <div className="flex h-full flex-col bg-[#16233f] dark:bg-[#0a0f1d] text-slate-100">
        {/* Brand header with book-gold spine line */}
        <div
          className={`flex h-16 items-center border-b border-white/10 ${
            isCompact ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (!isMobileDrawer && isCompact) setSidebarMinimized(false);
              }}
              title={isCompact ? 'Perluas menu utama' : 'SIM PINTAR'}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f0c24b] text-[#16233f] shrink-0 transition-transform hover:scale-[1.03]"
            >
              <BookOpen className="h-4 w-4" />
            </button>
            {!isCompact && (
              <div className="min-w-0">
                <div className="font-display text-base font-bold tracking-tight text-white truncate">
                  SIM PINTAR
                </div>
                <div className="text-[11px] text-slate-300/80 truncate">
                  Buku absen &amp; pembinaan
                </div>
              </div>
            )}
          </div>
          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
              aria-label="Tutup menu"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            !isCompact && (
              <button
                type="button"
                onClick={() => setSidebarMinimized(true)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition-colors shrink-0"
                aria-label="Perkecil menu utama"
                title="Perkecil menu utama"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )
          )}
        </div>

        {/* Navigation groups */}
        <nav
          className={`flex-1 overflow-y-auto ${
            isCompact ? 'px-2 py-3 space-y-3' : 'px-3 py-4 space-y-5'
          }`}
          aria-label="Navigasi utama"
        >
          {navGroups.map((grp, grpIdx) => {
            const hasActiveItem = grp.items.some((it) => it.id === activeModule);
            const isGroupCollapsed = !isCompact && Boolean(collapsedGroups[grp.group]) && !hasActiveItem;
            return (
              <div
                key={grp.group}
                className={
                  isCompact
                    ? grpIdx > 0
                      ? 'pt-2.5 border-t border-white/10 space-y-1'
                      : 'space-y-1'
                    : 'space-y-1'
                }
              >
                {!isCompact && (
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapsed(grp.group)}
                    className="flex w-full items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-slate-400 hover:text-slate-200 transition-colors"
                  >
                    <span>{grp.group}</span>
                    {isGroupCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 opacity-70" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                    )}
                  </button>
                )}

                {!isGroupCollapsed && (
                  <div className="space-y-0.5">
                    {grp.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeModule === item.id;
                      const locked =
                        item.id === 'import' || item.id === 'importlog' || item.id === 'quota'
                          ? !unlockedTeacher ||
                            (unlockedTeacher.peran !== 'Admin Super' && unlockedTeacher.peran !== 'Admin SIM')
                          : Boolean(item.requiresLogin && !unlockedTeacher);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectModule(item.id)}
                          aria-current={active ? 'page' : undefined}
                          title={isCompact ? `${item.label} — ${item.sub}` : undefined}
                          className={`relative flex w-full items-center rounded-lg transition-colors ${
                            isCompact
                              ? 'justify-center h-10 px-0'
                              : 'justify-between gap-2.5 px-2.5 py-2.5 text-left'
                          } ${
                            active
                              ? 'bg-white/12 text-white font-semibold'
                              : 'text-slate-300 hover:bg-white/7 hover:text-white'
                          }`}
                        >
                          {active && (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-[#f0c24b]"
                            />
                          )}
                          {isCompact ? (
                            <span className="relative flex items-center justify-center">
                              <Icon
                                className={`h-[18px] w-[18px] shrink-0 ${
                                  active ? 'text-[#f0c24b]' : 'text-slate-300'
                                }`}
                              />
                              {locked && (
                                <span
                                  aria-hidden="true"
                                  className="absolute -top-1 -right-1.5 h-1.5 w-1.5 rounded-full bg-slate-400"
                                />
                              )}
                            </span>
                          ) : (
                            <>
                              <span className="flex items-center gap-2.5 min-w-0">
                                <Icon
                                  className={`h-4 w-4 shrink-0 ${
                                    active ? 'text-[#f0c24b]' : 'text-slate-400'
                                  }`}
                                />
                                <span className="min-w-0">
                                  <span className="block text-[13px] leading-snug truncate">
                                    {item.label}
                                  </span>
                                  <span className="block text-[11px] font-normal text-slate-400 truncate">
                                    {item.sub}
                                  </span>
                                </span>
                              </span>
                              {locked && <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
                            </>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Quiet register footer */}
        {isCompact ? (
          <div className="border-t border-white/10 p-2 flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarMinimized(false)}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
              aria-label="Perluas menu utama"
              title="Perluas menu utama"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="border-t border-white/10 px-4 py-3 text-[11px] text-slate-300/80 space-y-1">
            <div className="flex items-center justify-between tabular-nums">
              <span>Santri terdaftar</span>
              <span className="font-mono-num font-semibold text-white">
                {bootstrap?.counts?.students ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between tabular-nums text-slate-400">
              <span>Putra {bootstrap?.counts?.byWilayah?.Putra.students ?? 0} · Putri {bootstrap?.counts?.byWilayah?.Putri.students ?? 0}</span>
              <span>{bootstrap?.counts?.teachers ?? 0} guru</span>
            </div>
            <div className="pt-1 text-[10px] text-slate-400 truncate">
              {getAcademicSemester().labelLengkap}
            </div>
          </div>
        )}
      </div>
    );
  };

  if (entryMode === 'login') {
    return (
      <>
        <LoginPortal
          initialTab={loginTab}
          teachers={bootstrap?.teachers || []}
          counts={bootstrap?.counts || null}
          onLoginSuccess={handleLoginSuccess}
          onAccountCreated={handleAccountCreated}
          onBackToPublic={(target = 'presensi') => {
            setActiveModule(target);
            setEntryMode('app');
          }}
          notify={notify}
        />
        {toastLayer}
      </>
    );
  }

  const mobileTabs: Array<{
    id: ActiveModule | 'more';
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'presensi', label: 'Presensi', icon: BookCheck },
    { id: 'dashboard', label: 'Dasbor', icon: LayoutDashboard },
    { id: 'ujian', label: 'Ujian', icon: ClipboardCheck },
    { id: 'walikelas', label: 'Pembinaan', icon: ShieldCheck },
    { id: 'more', label: 'Lainnya', icon: Menu },
  ];

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-[#f4f6f9] dark:bg-[#0e1424] text-[#16233f] dark:text-slate-100 flex">
      {/* Desktop Collapsible Ink Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen border-r border-[#16233f]/15 dark:border-[#273454] transition-[width] duration-200 ${
          sidebarMinimized ? 'w-[68px]' : 'w-64'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Slide-Over Ink Drawer (only mounted when open so hidden elements never trap focus) */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0a0f1d]/50 backdrop-blur-[1px]"
            onClick={() => setMenuOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 max-w-full overflow-x-clip">
        {/* Clean Top Header */}
        <header className="sticky top-0 z-20 flex h-14 sm:h-16 items-center justify-between gap-2 sm:gap-4 border-b border-[#dde3ec] dark:border-[#273454] bg-white/95 dark:bg-[#151d33]/95 backdrop-blur-md px-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1c2742] text-[#16233f] dark:text-slate-100 hover:bg-[#f4f6f9] dark:hover:bg-[#243354] shrink-0 transition-colors"
              aria-label="Buka menu navigasi"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarMinimized((prev) => !prev)}
              className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1c2742] text-[#16233f] dark:text-slate-100 hover:bg-[#f4f6f9] dark:hover:bg-[#243354] shrink-0 transition-colors"
              aria-label={sidebarMinimized ? 'Perluas menu utama' : 'Perkecil menu utama'}
              title={sidebarMinimized ? 'Perluas menu utama' : 'Perkecil menu utama'}
            >
              {sidebarMinimized ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-[#16233f] dark:text-white truncate">
                {MODULE_META[activeModule].title}
              </h1>
              <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span>{MODULE_META[activeModule].group}</span>
                <span aria-hidden="true">·</span>
                <span>{getAcademicSemester().labelLengkap}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Light / Dark Mode Switch */}
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1c2742] text-slate-600 dark:text-slate-200 hover:text-[#16233f] dark:hover:text-white hover:bg-[#f4f6f9] dark:hover:bg-[#243354] transition-colors shrink-0"
              aria-label={darkMode ? 'Beralih ke mode terang' : 'Beralih ke mode gelap'}
              title={darkMode ? 'Mode terang' : 'Mode gelap'}
            >
              {darkMode ? <Sun className="h-4 w-4 text-[#f0c24b]" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Cloud Firebase Sync Button */}
            <button
              type="button"
              disabled={cloudSyncing}
              onClick={handleQuickFirebaseAction}
              title={
                fbUser
                  ? `Sinkronisasi cloud aktif (${fbUser.email}${lastCloudSyncTime ? ` · terakhir ${lastCloudSyncTime}` : ''})`
                  : 'Hubungkan Google Firebase agar semua data tersimpan otomatis ke cloud'
              }
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                fbUser
                  ? 'border-[#1f8a5b]/30 bg-[#1f8a5b]/10 text-[#166643] dark:border-[#4cc38a]/35 dark:bg-[#4cc38a]/15 dark:text-[#6ee0aa]'
                  : 'border-[#b7791f]/35 bg-[#b7791f]/10 text-[#8f5c12] dark:border-[#e0ac4c]/35 dark:bg-[#e0ac4c]/15 dark:text-[#ecc06b]'
              }`}
            >
              {fbUser ? (
                <CloudUpload className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Cloud className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="hidden md:inline">
                {cloudSyncing
                  ? 'Menyinkronkan...'
                  : fbUser
                  ? lastCloudSyncTime
                    ? `Cloud · ${lastCloudSyncTime}`
                    : 'Cloud aktif'
                  : 'Hubungkan cloud'}
              </span>
            </button>

            {unlockedTeacher ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setActiveModule(
                      unlockedTeacher.peran === 'Admin Super' || unlockedTeacher.peran === 'Admin SIM'
                        ? 'import'
                        : 'akunguru'
                    )
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f4f6f9] dark:bg-[#1c2742] px-2.5 sm:px-3 text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-[#e9eef6] dark:hover:bg-[#243354] whitespace-nowrap transition-colors"
                >
                  <UserCheck className="h-3.5 w-3.5 text-[#243b73] dark:text-[#9bb4f5] shrink-0" />
                  <span className="max-w-[110px] sm:max-w-[150px] truncate">{unlockedTeacher.nama}</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1c2742] px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-200 hover:text-[#c53030] dark:hover:text-[#f27a7a] whitespace-nowrap transition-colors"
                  title="Keluar dari akun"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Keluar</span>
                </button>
              </>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openLoginPortal('guru')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#1c2742] px-3 text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-[#f4f6f9] dark:hover:bg-[#243354] whitespace-nowrap transition-colors"
                >
                  <UserCheck className="h-3.5 w-3.5 text-[#243b73] dark:text-[#9bb4f5]" />
                  <span>Masuk guru</span>
                </button>
                <button
                  type="button"
                  onClick={() => openLoginPortal('admin')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#243b73] hover:bg-[#1b2d59] dark:bg-[#9bb4f5] dark:hover:bg-[#b6c8fa] px-3 text-xs font-semibold text-white dark:text-[#0a0f1d] whitespace-nowrap transition-colors"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Admin</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Peringatan ringkas khusus Vercel bila Firebase Cloud belum dihubungkan */}
        {isVercelHost && !fbUser && !dismissedVercelBanner && (
          <div className="border-b border-[#b7791f]/25 bg-[#b7791f]/10 dark:bg-[#e0ac4c]/12 px-4 py-2 text-xs text-[#6f480e] dark:text-[#f0c24b]">
            <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Cloud className="h-4 w-4 shrink-0" />
                <span>
                  Data baru tersimpan di perangkat ini. Hubungkan <strong>Google Firebase</strong> agar tersimpan permanen lintas perangkat.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleQuickFirebaseAction}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#243b73] dark:bg-[#f0c24b] px-3 py-1 text-xs font-semibold text-white dark:text-[#16233f] hover:opacity-90"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  Hubungkan sekarang
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedVercelBanner(true)}
                  className="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/10"
                  aria-label="Tutup pemberitahuan"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace Viewport (centered, proportioned, never overflows horizontally) */}
        <main
          className={`flex-1 mx-auto w-full min-w-0 px-3 py-4 sm:px-5 sm:py-5 lg:px-7 pb-24 lg:pb-10 space-y-5 transition-[max-width] duration-200 ${
            sidebarMinimized ? 'max-w-[1280px]' : 'max-w-[1160px]'
          }`}
        >
          {activeModule === 'dashboard' && (
            <DasborTerpaduModule
              currentUser={unlockedTeacher}
              counts={bootstrap?.counts || null}
              onNavigate={handleNavigateFromDashboard}
              notify={notify}
            />
          )}

          {activeModule === 'presensi' && (
            <PresensiModule
              initialGuru={quickGuru}
              initialJenis={presensiPreset.jenis}
              initialGender={presensiPreset.gender}
              initialTarget={presensiPreset.target}
              presetKey={presensiPreset.key}
              loggedInUser={unlockedTeacher}
              onSaved={loadBootstrap}
              onOpenJadwal={() => setActiveModule('jadwal')}
              onOpenImport={() => setActiveModule('import')}
              notify={notify}
            />
          )}

          {activeModule === 'walikelas' && (
            <WaliKelasModule
              unlockedTeacher={unlockedTeacher}
              teachers={bootstrap?.teachers || []}
              initialJalur={pembinaanPreset.jalur}
              initialWilayah={pembinaanPreset.wilayah}
              presetKey={pembinaanPreset.key}
              onOpenImport={() => setActiveModule('import')}
              onRequestLogin={() => openLoginPortal('guru')}
              notify={notify}
            />
          )}

          {activeModule === 'labkom' && (
            <LabkomRuangModule
              currentUser={unlockedTeacher}
              onRequestLogin={() => openLoginPortal('guru')}
              notify={notify}
            />
          )}

          {activeModule === 'jadwal' &&
            (unlockedTeacher ? (
              <JadwalModule
                currentUser={unlockedTeacher}
                teachers={bootstrap?.teachers || []}
                kelasList={bootstrap?.options.akademik.kelas || []}
                kelompokList={bootstrap?.options.alquran.kelompok || []}
                rooms={bootstrap?.rooms || []}
                onChanged={loadBootstrap}
                notify={notify}
              />
            ) : (
              renderLoginGate(
                'Masuk untuk membuka jadwal mengajar',
                'Pengaturan jadwal pelajaran per JP, pengajuan pindah jadwal, dan pindah kelas santri dibuka setelah masuk dengan akun guru, wali kelas, musyrif, atau admin.',
              )
            ))}

          {activeModule === 'akunguru' && (
            <AkunGuruModule
              teachers={bootstrap?.teachers || []}
              unlockedTeacher={unlockedTeacher}
              onUnlock={(t) => {
                setUnlockedTeacher(t);
                persistSessionUser(t);
                if (t) {
                  const cleaned = cleanGuruDisplayName(t.nama);
                  if (cleaned) setQuickGuru(cleaned);
                }
              }}
              onOpenQuickPresensi={(nama, opts) => {
                const cleaned = cleanGuruDisplayName(nama);
                if (cleaned) setQuickGuru(cleaned);
                if (opts) {
                  setPresensiPreset((prev) => ({
                    key: prev.key + 1,
                    jenis: opts.jenis,
                    gender: opts.gender,
                    target: opts.target,
                  }));
                }
                setActiveModule('presensi');
              }}
              onOpenWaliKelas={() => setActiveModule('walikelas')}
              onOpenJadwal={() => setActiveModule('jadwal')}
              onOpenRegisterPortal={() => openLoginPortal('register')}
              onDataUpdated={loadBootstrap}
              notify={notify}
            />
          )}

          {activeModule === 'ujian' && (
            <UjianModule
              teachers={bootstrap?.teachers || []}
              ruanganUjian={bootstrap?.options.ruanganUjian || []}
              kelasList={bootstrap?.options.akademik.kelas || []}
              options={bootstrap?.options || null}
              examSchedules={bootstrap?.examSchedules || []}
              examLogsCount={bootstrap?.counts?.examLogs || 0}
              onDataUpdated={loadBootstrap}
              notify={notify}
            />
          )}

          {activeModule === 'piket' && (
            <PiketInvalModule
              teachers={bootstrap?.teachers || []}
              notify={notify}
            />
          )}

          {activeModule === 'monitoring' && (
            <MonitoringLaporanModule
              stats={bootstrap?.stats || null}
              options={bootstrap?.options || null}
              notify={notify}
            />
          )}

          {activeModule === 'parentportal' && <ParentPortalModule />}

          {activeModule === 'timetable' &&
            (unlockedTeacher ? (
              <TimetableGeneratorAdmin
                currentUser={unlockedTeacher}
                teachers={bootstrap?.teachers || []}
                kelasList={bootstrap?.options.akademik.kelas || []}
                kelompokList={bootstrap?.options.alquran.kelompok || []}
                onPublished={loadBootstrap}
                notify={notify}
              />
            ) : (
              renderLoginGate(
                'Masuk untuk membuka matriks jadwal',
                'Matriks jadwal per kelas dan per guru, unduhan PDF maupun Excel, serta penyusunan jadwal otomatis dapat dibuka setelah masuk ke akun Anda.',
              )
            ))}

          {activeModule === 'import' && (
            <ImportSimModule
              currentUser={unlockedTeacher}
              teachers={bootstrap?.teachers || []}
              counts={bootstrap?.counts || null}
              ruanganUjian={bootstrap?.options.ruanganUjian || []}
              kelasList={bootstrap?.options.akademik.kelas || []}
              rooms={bootstrap?.rooms || []}
              options={bootstrap?.options || null}
              examSchedules={bootstrap?.examSchedules || []}
              onOpenUjian={() => setActiveModule('ujian')}
              onDataUpdated={loadBootstrap}
              onExplicitReset={handleExplicitReset}
              onAdminLogin={(t) => {
                setUnlockedTeacher(t);
                persistSessionUser(t);
                setQuickGuru(t.nama);
                loadBootstrap();
              }}
              notify={notify}
            />
          )}

          {activeModule === 'importlog' &&
            (unlockedTeacher?.peran === 'Admin Super' || unlockedTeacher?.peran === 'Admin SIM' ? (
              <ImportDataLogModule currentUser={unlockedTeacher} notify={notify} />
            ) : (
              renderLoginGate(
                'Akses khusus admin',
                'Halaman Import Data Log (CSV/XLSX per sesi) ke koleksi Firestore presensi_sesi hanya tersedia untuk akun Admin SIM atau Admin Super.',
                true,
                'presensi',
              )
            ))}

          {activeModule === 'quota' &&
            (unlockedTeacher?.peran === 'Admin Super' || unlockedTeacher?.peran === 'Admin SIM' ? (
              <QuotaBridgeModule notify={notify} />
            ) : (
              renderLoginGate(
                'Akses khusus admin',
                'Pengaturan sinkronisasi cloud dan integrasi Google Sheets dikelola melalui akun Admin.',
                true,
                'monitoring',
              )
            ))}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (4 primary tabs + Lainnya, >= 44px touch targets) */}
      <nav
        aria-label="Navigasi cepat ponsel"
        className="fixed bottom-0 inset-x-0 z-30 lg:hidden border-t border-[#dde3ec] dark:border-[#273454] bg-white/95 dark:bg-[#151d33]/95 backdrop-blur-md"
      >
        <div className="grid grid-cols-5 h-16">
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id !== 'more' && activeModule === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (tab.id === 'more') {
                    setMenuOpen(true);
                  } else {
                    handleSelectModule(tab.id);
                  }
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[44px] text-[11px] font-medium transition-colors ${
                  isActive
                    ? 'text-[#243b73] dark:text-[#9bb4f5] font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-4 h-0.5 rounded-b-full bg-[#f0c24b]"
                  />
                )}
                <Icon className="h-5 w-5" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {toastLayer}
    </div>
  );
}
