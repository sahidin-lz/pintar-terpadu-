import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Home,
  BookMarked,
  Save,
  UserCheck,
  AlertCircle,
} from 'lucide-react';
import type {
  AttendanceLog,
  AttendanceStatus,
  Gender,
  PresensiType,
  RoomMapping,
  Student,
  StudentFormEntry,
  TeacherPublic,
} from '../types';
import { auth, syncAttendanceLogsToFirestore } from '../firebase';
import {
  ALASAN_ALFA,
  ALASAN_IZIN,
  ALASAN_SAKIT,
  getNamaHariFromDate,
  getTodayDateStr,
  shiftDateStr,
} from '../utils/exportHelpers';
import {
  cleanGuruDisplayName,
  emitDataMutated,
  ensureServerHydratedFromMirror,
  getLocalMirrorSnapshot,
  isAdminSuperName,
  loadScopedState,
  loadSubTab,
  matchGroupClient,
  matchTeacherClient,
  markCloudDirty,
  mergeIntoLocalMirror,
  saveScopedState,
  saveSubTab,
} from '../utils/sessionPersistence';
import { STATUS_ORDER, STATUS_STAMPS } from '../utils/statusStamps';

interface PresensiModuleProps {
  initialGuru?: string;
  initialJenis?: PresensiType;
  initialGender?: Gender;
  initialTarget?: string;
  presetKey?: number;
  loggedInUser?: TeacherPublic | null;
  onSaved?: () => void;
  onOpenJadwal?: () => void;
  onOpenImport?: () => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface TargetOption {
  value: string;
  label: string;
  grup: string;
  mapel: string;
  filledToday?: boolean;
  isBatchAll?: boolean;
}

interface EnrichedRoomDetail extends RoomMapping {
  filledToday?: boolean;
  studentCount?: number;
}

export const PresensiModule: React.FC<PresensiModuleProps> = ({
  initialGuru,
  initialJenis,
  initialGender,
  initialTarget,
  presetKey,
  loggedInUser,
  onSaved,
  onOpenJadwal,
  onOpenImport,
  notify,
}) => {
  const [jenis, setJenis] = useState<PresensiType>(() =>
    initialJenis ||
    loadSubTab(
      'pintar_presensi_jenis_v1',
      ['Asrama', 'Belajar', 'Al-Quran'] as const,
      loggedInUser?.peran === 'Musyrif' || loggedInUser?.peran === 'Musyrifah' || loggedInUser?.peran === 'Wali Asrama'
        ? 'Asrama'
        : loggedInUser?.peran === 'Guru'
        ? 'Belajar'
        : 'Asrama',
    ),
  );
  const [gender, setGender] = useState<Gender>(() =>
    initialGender ||
    loadSubTab(
      'pintar_presensi_gender_v1',
      ['Putra', 'Putri'] as const,
      loggedInUser?.genderScope === 'Putri' ? 'Putri' : loggedInUser?.genderScope === 'Putra' ? 'Putra' : 'Putri',
    ),
  );
  const [tanggal, setTanggal] = useState<string>(getTodayDateStr());
  const [teachers, setTeachers] = useState<TeacherPublic[]>([]);
  const isRealTeachingUser = (u?: TeacherPublic | null): boolean =>
    Boolean(u?.nama && !isAdminSuperName(u.nama));

  const isValidGuruName = (name?: string | null): boolean =>
    Boolean(name && !isAdminSuperName(name));

  const [namaGuru, setNamaGuru] = useState<string>(() => {
    if (isValidGuruName(initialGuru)) return cleanGuruDisplayName(initialGuru);
    const saved = cleanGuruDisplayName(loadScopedState<string>('pintar_presensi_guru_v1', ''));
    if (isValidGuruName(saved)) return saved;
    return isRealTeachingUser(loggedInUser) ? cleanGuruDisplayName(loggedInUser!.nama) : '';
  });

  useEffect(() => {
    saveSubTab('pintar_presensi_jenis_v1', jenis);
  }, [jenis]);

  useEffect(() => {
    saveSubTab('pintar_presensi_gender_v1', gender);
  }, [gender]);

  useEffect(() => {
    if (isValidGuruName(namaGuru)) {
      saveScopedState('pintar_presensi_guru_v1', cleanGuruDisplayName(namaGuru));
    }
  }, [namaGuru]);
  const [targetOptions, setTargetOptions] = useState<TargetOption[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<string>(initialTarget || '');
  const [loadingTargets, setLoadingTargets] = useState<boolean>(false);
  const [targetRefreshTick, setTargetRefreshTick] = useState<number>(0);

  const [siswaList, setSiswaList] = useState<StudentFormEntry[]>([]);
  const [materi, setMateri] = useState<string>('');
  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [grupAktif, setGrupAktif] = useState<string>('');
  const [loadingSiswa, setLoadingSiswa] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [openReasonIdx, setOpenReasonIdx] = useState<number | null>(null);
  const [controlsMinimized, setControlsMinimized] = useState<boolean>(false);

  const hari = getNamaHariFromDate(tanggal);

  useEffect(() => {
    if (presetKey && initialJenis) setJenis(initialJenis);
    if (presetKey && initialGender) setGender(initialGender);
    if (presetKey && initialTarget) setSelectedTarget(initialTarget);
  }, [presetKey, initialJenis, initialGender, initialTarget]);

  // Sync only when external initialGuru or loggedInUser prop changes — never fight user dropdown clicks
  useEffect(() => {
    if (isValidGuruName(initialGuru)) {
      setNamaGuru(cleanGuruDisplayName(initialGuru));
    } else if (isRealTeachingUser(loggedInUser)) {
      setNamaGuru((prev) => (isValidGuruName(prev) ? prev : cleanGuruDisplayName(loggedInUser!.nama)));
      if (loggedInUser!.genderScope === 'Putri' || loggedInUser!.genderScope === 'Putra') {
        setGender(loggedInUser!.genderScope);
      }
    } else {
      setNamaGuru((prev) => (isValidGuruName(prev) ? prev : ''));
    }
  }, [initialGuru, loggedInUser]);

  useEffect(() => {
    const onSync = () => {
      setTargetRefreshTick((n) => n + 1);
    };
    window.addEventListener('pintar:data-restored', onSync);
    window.addEventListener('pintar:data-mutated', onSync);
    return () => {
      window.removeEventListener('pintar:data-restored', onSync);
      window.removeEventListener('pintar:data-mutated', onSync);
    };
  }, []);

  // Load filtered teacher list whenever jenis, gender, hari (for Belajar & Al-Quran), or targetRefreshTick changes
  useEffect(() => {
    let active = true;
    const hariQuery =
      (jenis === 'Belajar' || jenis === 'Al-Quran') && hari ? `&hari=${encodeURIComponent(hari)}` : '';

    const loadTeachersForPresensi = async () => {
      try {
        const res = await fetch(
          `/api/presensi/teachers?jenis=${encodeURIComponent(jenis)}&gender=${encodeURIComponent(gender)}${hariQuery}`,
        );
        let list: TeacherPublic[] = res.ok ? await res.json() : [];

        // If serverless container or dev server cold-started empty, auto-restore from localStorage mirror
        if (list.length === 0) {
          const restored = await ensureServerHydratedFromMirror();
          if (restored) {
            const retryRes = await fetch(
              `/api/presensi/teachers?jenis=${encodeURIComponent(jenis)}&gender=${encodeURIComponent(gender)}${hariQuery}`,
            );
            if (retryRes.ok) {
              list = await retryRes.json();
            }
          }
        }

        // If current gender has 0 teachers but the other Wilayah has scheduled teachers on this day, switch automatically
        if (list.length === 0) {
          const otherGender: Gender = gender === 'Putri' ? 'Putra' : 'Putri';
          const otherRes = await fetch(
            `/api/presensi/teachers?jenis=${encodeURIComponent(jenis)}&gender=${encodeURIComponent(otherGender)}${hariQuery}`,
          );
          const otherList: TeacherPublic[] = otherRes.ok ? await otherRes.json() : [];
          if (active && otherList.length > 0) {
            setGender(otherGender);
            return;
          }
        }

        if (!active) return;
        setTeachers(Array.isArray(list) ? list : []);

        if (Array.isArray(list) && list.length > 0) {
          setNamaGuru((prev) => {
            if (prev) {
              const exactOrFlexMatch =
                list.find((t) => cleanGuruDisplayName(t.nama).toUpperCase() === cleanGuruDisplayName(prev).toUpperCase()) ||
                list.find((t) => matchTeacherClient(t.nama, prev));
              if (exactOrFlexMatch) return exactOrFlexMatch.nama;
            }
            if (isRealTeachingUser(loggedInUser)) {
              const matchedUser =
                list.find((t) => cleanGuruDisplayName(t.nama).toUpperCase() === cleanGuruDisplayName(loggedInUser!.nama).toUpperCase()) ||
                list.find((t) => matchTeacherClient(t.nama, loggedInUser!.nama));
              if (matchedUser) return matchedUser.nama;
            }
            return list[0].nama;
          });
        } else if (jenis === 'Belajar' || jenis === 'Al-Quran') {
          setNamaGuru('');
        } else {
          setNamaGuru((prev) => (isAdminSuperName(prev) ? '' : cleanGuruDisplayName(prev)));
        }
      } catch {
        // Ignore network errors
      }
    };

    loadTeachersForPresensi();
    return () => {
      active = false;
    };
  }, [jenis, gender, hari, loggedInUser, targetRefreshTick]);

  // Refresh teachers, schedule targets, and roster automatically whenever Firebase restores data
  useEffect(() => {
    const handleRestored = () => {
      setTargetRefreshTick((n) => n + 1);
    };
    window.addEventListener('pintar:data-restored', handleRestored);
    return () => window.removeEventListener('pintar:data-restored', handleRestored);
  }, []);

  // Load target rooms / classes whenever guru, jenis, gender, tanggal, or targetRefreshTick changes
  useEffect(() => {
    if (!isValidGuruName(namaGuru) || !tanggal) {
      setLoadingTargets(false);
      setTargetOptions([]);
      setSelectedTarget('');
      setSiswaList([]);
      return;
    }

    let active = true;
    setLoadingTargets(true);

    const url = `/api/presensi/opsi?jenis=${encodeURIComponent(jenis)}&gender=${encodeURIComponent(gender)}&guru=${encodeURIComponent(namaGuru)}&hari=${encodeURIComponent(hari)}&tanggal=${encodeURIComponent(tanggal)}`;

    const fetchAndBuildTargets = async () => {
      try {
        let res = await fetch(url);
        let data = res.ok ? await res.json() : {};
        const isEmpty =
          jenis === 'Asrama'
            ? !Array.isArray(data.rooms) || data.rooms.length === 0
            : !Array.isArray(data.jadwal) || data.jadwal.length === 0;

        if (isEmpty) {
          const restored = await ensureServerHydratedFromMirror();
          if (restored) {
            res = await fetch(url);
            data = res.ok ? await res.json() : {};
          }
        }

        if (!active) return;
        const mirrorSnap = getLocalMirrorSnapshot();
        const mirrorLogsToday: AttendanceLog[] = Array.isArray(mirrorSnap?.attendanceLogs)
          ? (mirrorSnap.attendanceLogs as AttendanceLog[]).filter(
              (l) =>
                String(l.tanggal || '').trim() === tanggal &&
                l.jenisPresensi === jenis &&
                l.gender === gender,
            )
          : [];
        const isMirrorFilled = (grupStr: string, mapelStr: string): boolean => {
          if (mirrorLogsToday.length === 0) return false;
          const parts = grupStr
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean);
          if (parts.length === 0) return false;
          return parts.every((part) =>
            mirrorLogsToday.some(
              (l) =>
                matchGroupClient(l.kelas, part) &&
                (jenis === 'Asrama' ||
                  jenis === 'Al-Quran' ||
                  String(l.mapel || '').trim().toUpperCase() === mapelStr.trim().toUpperCase()),
            ),
          );
        };

        const opts: TargetOption[] = [];
        let mirrorAheadOfServer = false;
        if (jenis === 'Asrama' && Array.isArray(data.rooms)) {
          const details: EnrichedRoomDetail[] = Array.isArray(data.roomDetails) ? data.roomDetails : [];
          const detailMap = new Map(
            details.map((d) => [d.kamar.trim().toUpperCase(), d]),
          );
          const resolvedRooms = (data.rooms as string[]).map((rm) => {
            const detail = detailMap.get(rm.trim().toUpperCase());
            const mirrorFilled = isMirrorFilled(rm, 'KELUAR ASRAMA');
            if (mirrorFilled && !detail?.filledToday) mirrorAheadOfServer = true;
            return {
              rm,
              wali: detail?.musyrif || namaGuru,
              filledToday: Boolean(detail?.filledToday) || mirrorFilled,
            };
          });
          const allFilled = resolvedRooms.length > 0 && resolvedRooms.every((d) => d.filledToday);
          if (resolvedRooms.length > 1) {
            const filledCount = resolvedRooms.filter((d) => d.filledToday).length;
            opts.push({
              value: `${data.rooms.join(',')}|KELUAR ASRAMA`,
              label: `Semua Kamar Binaan (${data.rooms.length})${filledCount > 0 ? ` · ${filledCount}/${data.rooms.length} Sudah Diisi` : ''}`,
              grup: data.rooms.join(','),
              mapel: 'KELUAR ASRAMA',
              filledToday: allFilled,
              isBatchAll: true,
            });
          }
          resolvedRooms.forEach(({ rm, wali, filledToday }) => {
            const filledBadge = filledToday ? ' ✓ Sudah Presensi' : '';
            opts.push({
              value: `${rm}|KELUAR ASRAMA`,
              label: `${rm} — Wali Asrama: ${wali}${filledBadge}`,
              grup: rm,
              mapel: 'KELUAR ASRAMA',
              filledToday,
            });
          });
        } else if (Array.isArray(data.jadwal)) {
          data.jadwal.forEach((j: { kelas: string; mapel: string; jamKe: string; filledToday?: boolean }) => {
            const jamLabel =
              j.jamKe.toLowerCase().includes('jam') ||
              j.jamKe.toLowerCase().includes('halaqah') ||
              j.jamKe.toLowerCase().includes('harian') ||
              j.jamKe.toLowerCase().includes('kelompok') ||
              j.jamKe.toLowerCase().includes('pengampu') ||
              j.jamKe.toLowerCase().includes('kode')
                ? j.jamKe
                : `Jam ${j.jamKe}`;
            const mirrorFilled = isMirrorFilled(j.kelas, j.mapel);
            if (mirrorFilled && !j.filledToday) mirrorAheadOfServer = true;
            const filledToday = Boolean(j.filledToday) || mirrorFilled;
            const filledBadge = filledToday ? ' ✓ Sudah Presensi' : '';
            opts.push({
              value: `${j.kelas}|${j.mapel}`,
              label: `${j.kelas} — ${j.mapel} (${jamLabel})${filledBadge}`,
              grup: j.kelas,
              mapel: j.mapel,
              filledToday,
              isBatchAll: j.kelas.includes(','),
            });
          });
        }
        if (mirrorAheadOfServer) {
          void ensureServerHydratedFromMirror(true, 'merge');
        }
        setTargetOptions(opts);
        setSelectedTarget((prev) => {
          const desired = initialTarget || prev;
          if (desired) {
            const exact = opts.find((o) => o.value.toUpperCase() === desired.toUpperCase());
            if (exact) return exact.value;
            const [dGrup, dMapel] = desired.split('|');
            const byGroup = opts.find(
              (o) =>
                matchGroupClient(o.grup, dGrup) &&
                (!dMapel || o.mapel.toUpperCase() === dMapel.toUpperCase()),
            );
            if (byGroup) return byGroup.value;
          }
          if (prev && opts.some((o) => o.value === prev)) {
            return prev;
          }
          return opts.length >= 1 ? opts[0].value : '';
        });
      } finally {
        if (active) setLoadingTargets(false);
      }
    };

    fetchAndBuildTargets();

    return () => {
      active = false;
    };
  }, [jenis, gender, namaGuru, tanggal, hari, targetRefreshTick, initialTarget]);

  // Load student roster when selectedTarget changes
  useEffect(() => {
    if (!selectedTarget || !namaGuru.trim()) {
      setSiswaList([]);
      return;
    }
    const [targetGrup, mapel] = selectedTarget.split('|');
    let active = true;
    setLoadingSiswa(true);
    const url = `/api/presensi/siswa?tanggal=${encodeURIComponent(tanggal)}&guru=${encodeURIComponent(namaGuru)}&targetGrup=${encodeURIComponent(targetGrup)}&mapel=${encodeURIComponent(mapel)}&jenisPresensi=${encodeURIComponent(jenis)}&gender=${encodeURIComponent(gender)}`;

    const fetchRoster = async () => {
      try {
        let res = await fetch(url);
        let data = res.ok ? await res.json() : {};
        const mirrorSnap = getLocalMirrorSnapshot();
        const mirrorHasLogsForTarget =
          !data.isEdit &&
          Array.isArray(mirrorSnap?.attendanceLogs) &&
          (mirrorSnap.attendanceLogs as Array<{ tanggal?: string; kelas?: string; gender?: string }>).some(
            (l) =>
              String(l.tanggal || '').trim() === tanggal &&
              (!l.gender || l.gender === gender) &&
              matchGroupClient(String(l.kelas || ''), targetGrup),
          );
        if (!Array.isArray(data.siswa) || data.siswa.length === 0 || mirrorHasLogsForTarget) {
          const restored = await ensureServerHydratedFromMirror(true, 'merge');
          if (restored) {
            res = await fetch(url);
            data = res.ok ? await res.json() : {};
          }
        }
        if (!active) return;
        if (data.error) {
          notify(data.error, 'error');
          return;
        }
        setSiswaList(data.siswa || []);
        setMateri(data.materi || '');
        setIsEditMode(Boolean(data.isEdit));
        setGrupAktif(data.grupAktif || targetGrup);
      } finally {
        if (active) setLoadingSiswa(false);
      }
    };

    fetchRoster();
    return () => {
      active = false;
    };
  }, [selectedTarget, tanggal, namaGuru, jenis, gender, targetRefreshTick, notify]);

  const handleStatusChange = (idx: number, status: AttendanceStatus) => {
    setSiswaList((prev) =>
      prev.map((item, i) =>
        i === idx
          ? {
              ...item,
              status,
              keterangan: status === 'H' || status === 'T' ? '' : item.keterangan,
              syncedFromAsrama: false,
            }
          : item
      )
    );
    if (status === 'S' || status === 'I' || status === 'A') {
      setOpenReasonIdx(idx);
    } else {
      setOpenReasonIdx(null);
    }
  };

  const handleFieldChange = (idx: number, field: keyof StudentFormEntry, value: string) => {
    setSiswaList((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item)));
  };

  const handleSave = async () => {
    if (!selectedTarget || !namaGuru.trim() || siswaList.length === 0) return;
    const [kelas, mapel] = selectedTarget.split('|');
    setSaving(true);
    try {
      const res = await fetch('/api/presensi/simpan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jenisPresensi: jenis,
          gender,
          tanggal,
          guru: namaGuru,
          kelas,
          mapel,
          materi,
          siswa: siswaList,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'Gagal menyimpan presensi.', 'error');
      } else {
        const savedRows: AttendanceLog[] = Array.isArray(data.savedRows)
          ? (data.savedRows as AttendanceLog[])
          : [];
        const savedLogs: AttendanceLog[] = Array.isArray(data.attendanceLogs)
          ? (data.attendanceLogs as AttendanceLog[])
          : [];
        const logsForMirror = savedRows.length > 0 ? [...savedLogs, ...savedRows] : savedLogs;
        if (logsForMirror.length > 0) {
          mergeIntoLocalMirror({ attendanceLogs: logsForMirror });
        }
        setIsEditMode(true);
        setTargetRefreshTick((n) => n + 1);
        emitDataMutated();
        onSaved?.();

        const rowsToSync =
          savedRows.length > 0
            ? savedRows
            : savedLogs.filter((l) => String(l.tanggal || '').trim() === tanggal);

        if (auth.currentUser && rowsToSync.length > 0) {
          const mirrorSnap = getLocalMirrorSnapshot();
          const mirrorStudents = Array.isArray(mirrorSnap?.students)
            ? (mirrorSnap.students as Student[])
            : undefined;
          try {
            const syncRes = await syncAttendanceLogsToFirestore(rowsToSync, mirrorStudents);
            if (syncRes.attendanceSynced > 0 && syncRes.skippedMissingStudents === 0) {
              notify(
                (data.message || 'Presensi berhasil disimpan.') +
                  ` (${syncRes.attendanceSynced} data tersinkron otomatis ke Firebase!)`,
                'success',
              );
            } else {
              markCloudDirty();
              notify(
                'Presensi tersimpan lokal. Sebagian data sedang menunggu sinkronisasi santri ke Firebase.',
                'info',
              );
            }
          } catch (fbErr) {
            markCloudDirty();
            notify(
              `Presensi tersimpan lokal, namun sinkron Firebase tertunda: ${(fbErr as Error).message}`,
              'error',
            );
          }
        } else {
          markCloudDirty();
          notify(
            'Presensi tersimpan di perangkat ini! Klik "Hubungkan Firebase" di pojok kanan atas agar otomatis masuk ke cloud.',
            'info',
          );
        }
      }
    } catch {
      notify('Terjadi kesalahan jaringan saat menyimpan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const copyQuickLink = () => {
    if (!namaGuru.trim()) {
      notify('Pilih nama guru terlebih dahulu untuk menyalin tautan cepat.', 'info');
      return;
    }
    const url = `${window.location.origin}/?guru=${encodeURIComponent(namaGuru.trim())}`;
    navigator.clipboard.writeText(url);
    notify(`Tautan cepat tanpa login untuk ${namaGuru} berhasil disalin.`, 'success');
  };

  const roleLabel =
    jenis === 'Asrama'
      ? gender === 'Putra'
        ? 'Wali Asrama (Musyrif Putra)'
        : 'Wali Asrama (Musyrifah Putri)'
      : jenis === 'Al-Quran'
      ? "Pengampu Al-Qur'an"
      : 'Guru Akademik';

  const handleMarkAllHadir = () => {
    setSiswaList((prev) =>
      prev.map((item) => ({
        ...item,
        status: 'H',
        keterangan: '',
        syncedFromAsrama: false,
      })),
    );
    setOpenReasonIdx(null);
    notify('Semua santri ditandai Hadir.', 'info');
  };

  const syncedCount = siswaList.filter((s) => s.syncedFromAsrama).length;
  const counts = siswaList.reduce(
    (acc, s) => {
      acc[s.status]++;
      return acc;
    },
    { H: 0, T: 0, S: 0, I: 0, A: 0 } as Record<AttendanceStatus, number>,
  );

  return (
    <div className={`space-y-5 ${siswaList.length > 0 ? 'pb-20 lg:pb-0' : ''}`}>
      {/* Division Switcher & Quick Link Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#dde3ec] dark:border-[#24314f] pb-4">
        <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 rounded-xl bg-[#e9eef6] dark:bg-[#151d33] p-1 border border-[#dde3ec] dark:border-[#273454] w-full sm:w-auto">
          {(
            [
              { id: 'Asrama', label: 'Asrama', icon: Home },
              { id: 'Belajar', label: 'Akademik', icon: BookOpen },
              { id: 'Al-Quran', label: "Al-Qur'an", icon: BookMarked },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = jenis === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setJenis(tab.id)}
                className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg px-2.5 sm:px-4 py-2 min-h-[40px] text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
                  active
                    ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-[#1e2947] hover:text-[#16233f] dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
            <UserCheck className="h-4 w-4 text-[#1f8a5b] dark:text-[#4cc38a]" />
            Tersimpan otomatis ke rekapan guru
          </span>
          {namaGuru.trim() && (
            <button
              type="button"
              onClick={copyQuickLink}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#151d33] px-3 py-1.5 min-h-[36px] text-xs font-semibold text-[#243b73] dark:text-[#9bb4f5] hover:bg-slate-50 dark:hover:bg-[#1a243e] whitespace-nowrap shrink-0 transition-colors"
            >
              <Copy className="h-3.5 w-3.5" />
              Salin tautan saya
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* Left / Minimized Control Panel */}
        {controlsMinimized ? (
          <div className="lg:col-span-12 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-[#16233f] dark:text-white">{jenis}</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-[#16233f] dark:text-white">Wilayah {gender}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{tanggal} ({hari})</span>
              {namaGuru && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#16233f] dark:text-white">{namaGuru}</span>
                </>
              )}
              {grupAktif && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#243b73] dark:text-[#9bb4f5]">{grupAktif}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              {siswaList.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:opacity-50 transition-colors"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Menyimpan...' : isEditMode ? 'Perbarui presensi' : 'Simpan presensi'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setControlsMinimized(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#1a243e] px-3 py-2 min-h-[40px] text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223052] whitespace-nowrap transition-colors"
              >
                <ChevronDown className="h-3.5 w-3.5" />
                Ubah filter
              </button>
            </div>
          </div>
        ) : (
          <div className="lg:col-span-4 xl:col-span-3 rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#e8edf5] dark:border-[#24314f] pb-3">
              <div>
                <h2 className="font-display text-sm font-bold text-[#16233f] dark:text-white">Pengaturan Sesi</h2>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">{hari}</span>
              </div>
              <button
                type="button"
                onClick={() => setControlsMinimized(true)}
                title="Ringkas panel pengaturan"
                className="inline-flex items-center gap-1 rounded-md border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1a243e] transition-colors"
              >
                <ChevronUp className="h-3.5 w-3.5" />
                Ringkas
              </button>
            </div>

            {/* Wilayah Putra / Putri */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Wilayah</label>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#f4f6f9] dark:bg-[#0e1424] border border-[#dde3ec] dark:border-[#24314f] p-1">
                {(['Putri', 'Putra'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGender(g)}
                    className={`rounded-md py-2 min-h-[38px] text-xs font-semibold transition-colors whitespace-nowrap ${
                      gender === g
                        ? 'bg-[#243b73] text-white dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-[#16233f] dark:hover:text-white'
                    }`}
                  >
                    Wilayah {g}
                  </button>
                ))}
              </div>
            </div>

            {/* Tanggal */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Tanggal</label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTanggal((t) => shiftDateStr(t, -1))}
                  aria-label="Hari sebelumnya"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-[#f8fafc] dark:bg-[#0e1424] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1a243e] transition-colors"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <input
                  type="date"
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-semibold text-[#16233f] dark:text-slate-100 font-mono-num focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setTanggal((t) => shiftDateStr(t, 1))}
                  aria-label="Hari berikutnya"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-[#f8fafc] dark:bg-[#0e1424] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1a243e] transition-colors"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Nama Guru */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">{roleLabel}</label>
              <select
                value={namaGuru}
                onChange={(e) => setNamaGuru(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-medium text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              >
                <option value="">
                  {jenis === 'Belajar' && teachers.length === 0
                    ? `-- Tidak ada jadwal akademik hari ${hari} --`
                    : jenis === 'Al-Quran' && teachers.length === 0
                    ? `-- Tidak ada jadwal Al-Qur'an hari ${hari} --`
                    : `-- Pilih ${roleLabel} --`}
                </option>
                {teachers.map((t) => {
                  const hint =
                    jenis === 'Asrama' && t.kamarBinaan?.length
                      ? ` (${t.kamarBinaan.join(', ')})`
                      : jenis === 'Al-Quran' && t.kelompokQuranBinaan?.length
                      ? ` (${t.kelompokQuranBinaan.join(', ')})`
                      : jenis === 'Belajar' && t.waliKelasOf
                      ? ` (Wali Kelas ${t.waliKelasOf})`
                      : '';
                  return (
                    <option key={t.id} value={t.nama}>
                      {t.nama}
                      {hint}
                    </option>
                  );
                })}
              </select>
              {namaGuru && (() => {
                const activeT = teachers.find((t) => t.nama === namaGuru);
                if (!activeT) return null;
                const allRoles = Array.from(new Set([activeT.peran, ...(activeT.peranTambahan || [])]));
                return (
                  <div className="mt-2 rounded-lg border border-[#e8edf5] dark:border-[#24314f] bg-[#f8fafc] dark:bg-[#0e1424] px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                    <div className="font-semibold text-[#16233f] dark:text-slate-100">
                      {allRoles.join(' · ')}
                    </div>
                    {activeT.waliKelasOf && (
                      <div>Wali Kelas: <span className="font-semibold text-[#16233f] dark:text-slate-100">{activeT.waliKelasOf}</span></div>
                    )}
                    {activeT.kamarBinaan && activeT.kamarBinaan.length > 0 && (
                      <div>Kamar: <span className="font-semibold text-[#16233f] dark:text-slate-100">{activeT.kamarBinaan.join(', ')}</span></div>
                    )}
                    {activeT.kelompokQuranBinaan && activeT.kelompokQuranBinaan.length > 0 && (
                      <div>Halaqah: <span className="font-semibold text-[#16233f] dark:text-slate-100">{activeT.kelompokQuranBinaan.join(', ')}</span></div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Kamar / Kelas / Halaqah */}
            <div>
              <div className="flex items-center justify-between mb-1.5 gap-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {jenis === 'Asrama'
                    ? 'Kamar binaan'
                    : jenis === 'Al-Quran'
                    ? "Kelompok Al-Qur'an"
                    : 'Kelas & mata pelajaran'}
                </label>
                {(() => {
                  const singleOpts = targetOptions.filter((o) => !o.isBatchAll);
                  if (singleOpts.length === 0) return null;
                  const filledCount = singleOpts.filter((o) => o.filledToday).length;
                  return (
                    <span
                      className={`text-[11px] font-semibold font-mono-num ${
                        filledCount === singleOpts.length && singleOpts.length > 0
                          ? STATUS_STAMPS.H.text
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {filledCount}/{singleOpts.length} selesai
                    </span>
                  );
                })()}
              </div>
              <select
                value={selectedTarget}
                onChange={(e) => setSelectedTarget(e.target.value)}
                disabled={loadingTargets || targetOptions.length === 0}
                className="h-10 w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-2.5 text-xs font-medium text-[#16233f] dark:text-slate-100 disabled:opacity-50 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
              >
                <option value="">
                  {loadingTargets
                    ? 'Memuat jadwal...'
                    : !namaGuru
                    ? '-- Pilih nama terlebih dahulu --'
                    : targetOptions.length === 0
                    ? jenis === 'Belajar'
                      ? `Tidak ada jadwal hari ${hari}`
                      : jenis === 'Al-Quran'
                      ? `Tidak ada jadwal Al-Qur'an hari ${hari}`
                      : 'Tidak ada kamar terdaftar'
                    : '-- Pilih target --'}
                </option>
                {targetOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              {/* Quick Clickable Progress Buttons per Kamar / Jadwal */}
              {(() => {
                const singleOpts = targetOptions.filter((o) => !o.isBatchAll);
                if (singleOpts.length === 0) return null;
                return (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {singleOpts.map((opt) => {
                      const isSelected = selectedTarget === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setSelectedTarget(opt.value)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            opt.filledToday
                              ? isSelected
                                ? STATUS_STAMPS.H.activeBtn
                                : STATUS_STAMPS.H.stamp
                              : isSelected
                              ? 'border-[#243b73] bg-[#243b73] text-white dark:border-[#9bb4f5] dark:bg-[#9bb4f5] dark:text-[#0a0f1d]'
                              : 'border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0e1424] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a243e]'
                          }`}
                        >
                          {opt.filledToday && <Check className="h-3 w-3 shrink-0" />}
                          <span>{opt.grup}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Materi / Catatan */}
            {jenis !== 'Al-Quran' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  {jenis === 'Asrama' ? 'Catatan asrama' : 'Materi hari ini'}
                </label>
                <textarea
                  rows={3}
                  value={materi}
                  onChange={(e) => setMateri(e.target.value.toUpperCase())}
                  placeholder={jenis === 'Asrama' ? 'Catatan apel pagi atau kebersihan...' : 'Pokok bahasan hari ini...'}
                  className="w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] p-2.5 text-xs text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                />
              </div>
            )}

            {/* Desktop Save Button */}
            <button
              type="button"
              disabled={saving || siswaList.length === 0}
              onClick={handleSave}
              className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 py-2.5 text-sm font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:cursor-not-allowed disabled:opacity-45 transition-colors"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Menyimpan...' : isEditMode ? 'Perbarui presensi' : 'Simpan presensi'}
            </button>
          </div>
        )}

        {/* Right Student Ledger */}
        <div
          className={`${
            controlsMinimized ? 'lg:col-span-12' : 'lg:col-span-8 xl:col-span-9'
          } rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] overflow-hidden`}
        >
          {/* Ledger Header Bar */}
          <div className="border-b border-[#dde3ec] dark:border-[#24314f] bg-[#f8fafc] dark:bg-[#11192c] px-4 sm:px-5 py-4 space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-lg font-bold text-[#16233f] dark:text-white leading-tight">
                    {selectedTarget
                      ? `${
                          jenis === 'Asrama'
                            ? 'Kamar'
                            : jenis === 'Al-Quran'
                            ? 'Halaqah'
                            : 'Kelas'
                        } ${grupAktif}`
                      : `Daftar Santri · Wilayah ${gender}`}
                  </h3>
                  {isEditMode ? (
                    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ${STATUS_STAMPS.H.stamp}`}>
                      <Check className="h-3.5 w-3.5" />
                      Tersimpan
                    </span>
                  ) : siswaList.length > 0 ? (
                    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ${STATUS_STAMPS.T.stamp}`}>
                      Belum disimpan
                    </span>
                  ) : null}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-medium text-[#16233f] dark:text-slate-200">Wilayah {gender}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedTarget ? selectedTarget.split('|')[1] : 'Pilih guru dan kelas pada panel di samping'}</span>
                  {isValidGuruName(namaGuru) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#16233f] dark:text-slate-200">{namaGuru}</span>
                    </>
                  )}
                  {syncedCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className={`inline-flex items-center gap-1 font-medium ${STATUS_STAMPS.S.text}`}>
                        <AlertCircle className="h-3.5 w-3.5" />
                        {syncedCount} sinkron dari asrama
                      </span>
                    </>
                  )}
                </div>
              </div>

              {siswaList.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleMarkAllHadir}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1f8a5b]/30 dark:border-[#4cc38a]/35 bg-[#1f8a5b]/10 dark:bg-[#4cc38a]/15 px-3 py-2 min-h-[38px] text-xs font-semibold text-[#166643] dark:text-[#6ee0aa] hover:bg-[#1f8a5b]/15 dark:hover:bg-[#4cc38a]/25 transition-colors"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Semua hadir
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSave}
                    className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:opacity-50 transition-colors"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saving ? 'Menyimpan...' : isEditMode ? 'Perbarui' : 'Simpan'}
                  </button>
                </div>
              )}
            </div>

            {/* Live Counter Strip & Proportional Status Bar */}
            {siswaList.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-num">
                    <span className="font-semibold text-[#16233f] dark:text-slate-100">
                      {siswaList.length} santri
                    </span>
                    <span className="text-slate-300 dark:text-slate-600">|</span>
                    {STATUS_ORDER.map((code) => (
                      <span key={code} className={`font-semibold ${STATUS_STAMPS[code].text}`}>
                        {counts[code]} {code}
                      </span>
                    ))}
                  </div>
                  <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-slate-400">
                    H Hadir · T Terlambat · S Sakit · I Izin · A Alfa
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#223052] overflow-hidden flex">
                  {STATUS_ORDER.map((code) => (
                    <div
                      key={code}
                      style={{ width: `${(counts[code] / siswaList.length) * 100}%` }}
                      className={`${STATUS_STAMPS[code].bar} transition-all duration-200`}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Concise Al-Qur'an Rotation Note */}
            {jenis === 'Al-Quran' && (
              <div className="rounded-lg border border-[#1f8a5b]/25 dark:border-[#4cc38a]/25 bg-[#1f8a5b]/5 dark:bg-[#4cc38a]/10 px-3 py-2 text-xs text-[#16233f] dark:text-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Kelompok halaqah lintas kelas · tetap terhubung ke pantauan Wali Kelas.
                </span>
                <span className="font-mono-num text-[11px] font-semibold text-[#166643] dark:text-[#6ee0aa]">
                  {hari === 'SENIN'
                    ? 'Senin: Kls 10 (JP 1–2) · Kls 11 (JP 3–4) · Kls 12 (JP 5–6)'
                    : hari === 'SELASA'
                    ? 'Selasa: Kls 11 (JP 1–2) · Kls 12 (JP 3–4) · Kls 10 (JP 5–6)'
                    : hari === 'RABU'
                    ? 'Rabu: Kls 12 (JP 1–2) · Kls 10 (JP 3–4) · Kls 11 (JP 5–6)'
                    : hari === 'KAMIS'
                    ? 'Kamis: Kls 10 (JP 1–2) · Kls 11 (JP 3–4) · Kls 12 (JP 5–6)'
                    : `Hari ${hari}`}
                </span>
              </div>
            )}
          </div>

          {/* Ledger Rows Body */}
          <div>
            {loadingSiswa ? (
              <div className="p-5 space-y-2.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="h-14 animate-pulse rounded-lg bg-slate-100 dark:bg-[#1a243e]" />
                ))}
              </div>
            ) : siswaList.length === 0 ? (
              <div className="py-14 px-5 text-center space-y-3">
                <p className="font-display text-base font-bold text-[#16233f] dark:text-white">
                  Belum ada daftar santri dipilih
                </p>
                <p className="mx-auto max-w-md text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Pilih nama guru atau wali asrama serta kelas atau kamar di panel pengaturan untuk mulai mengisi presensi.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {onOpenJadwal && (
                    <button
                      type="button"
                      onClick={onOpenJadwal}
                      className="rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#1a243e] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#16233f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223052] transition-colors"
                    >
                      Buka jadwal mengajar
                    </button>
                  )}
                  {onOpenImport && (
                    <button
                      type="button"
                      onClick={onOpenImport}
                      className="rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] transition-colors"
                    >
                      Unggah data Excel
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#e8edf5] dark:divide-[#24314f]">
                {siswaList.map((s, idx) => {
                  const reasonList =
                    s.status === 'S' ? ALASAN_SAKIT : s.status === 'I' ? ALASAN_IZIN : s.status === 'A' ? ALASAN_ALFA : [];
                  const isNonHadir = s.status !== 'H';
                  const metaParts: string[] = [];
                  if (jenis === 'Al-Quran') {
                    if (s.kelas && s.kelas !== '-') metaParts.push(`Kelas ${s.classId || s.kelas}`);
                    if (s.kamar && s.kamar !== '-') metaParts.push(`Kamar ${s.kamar}`);
                  } else if (jenis === 'Belajar') {
                    if (s.kamar && s.kamar !== '-') metaParts.push(`Kamar ${s.kamar}`);
                    if (s.kelompokQuran && s.kelompokQuran !== '-') metaParts.push(`Halaqah ${s.halaqahId || s.kelompokQuran}`);
                  } else {
                    if (s.kelas && s.kelas !== '-') metaParts.push(`Kelas ${s.kelas}`);
                    if (s.kelasAsli && s.kelasAsli !== grupAktif) metaParts.push(s.kelasAsli);
                  }
                  if (s.syncedFromAsrama) metaParts.push('Sinkron asrama');

                  return (
                    <div
                      key={s.nama}
                      className={`px-4 sm:px-5 py-3 transition-colors ${
                        isNonHadir
                          ? 'bg-[#fbf9f3] dark:bg-[#1a243e]/80'
                          : 'bg-white dark:bg-[#151d33] hover:bg-[#f8fafc] dark:hover:bg-[#18223a]'
                      }`}
                    >
                      {/* Main Horizontal Ledger Row: Index + Name/Meta | 5 Tactile H T S I A Stamps */}
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-baseline gap-3 min-w-0">
                          <span className="font-mono-num text-xs font-semibold text-slate-400 dark:text-slate-500 w-6 shrink-0">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#16233f] dark:text-slate-100 truncate">
                              {s.nama}
                            </div>
                            {metaParts.length > 0 && (
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {metaParts.join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 5 Tactile H · T · S · I · A Stamp Buttons (>= 44px height) */}
                        <div
                          className="grid grid-cols-5 sm:inline-flex items-center gap-1.5 shrink-0 pl-9 sm:pl-0"
                          role="group"
                          aria-label={`Status kehadiran ${s.nama}`}
                        >
                          {STATUS_ORDER.map((code) => {
                            const stamp = STATUS_STAMPS[code];
                            const selected = s.status === code;
                            return (
                              <button
                                key={code}
                                type="button"
                                title={stamp.label}
                                aria-pressed={selected}
                                onClick={() => handleStatusChange(idx, code)}
                                className={`min-h-[44px] sm:min-h-[40px] sm:min-w-[40px] rounded-lg border font-mono-num text-xs font-bold transition-colors ${
                                  selected ? stamp.activeBtn : stamp.idleBtn
                                }`}
                              >
                                {code}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Note / Quick Reason Input (prominent on non-H, subtle inline for H if desired) */}
                      {(isNonHadir || s.keterangan || openReasonIdx === idx) && (
                        <div className="mt-2.5 pl-9">
                          <input
                            type="text"
                            value={s.keterangan}
                            onFocus={() => {
                              if (s.status === 'S' || s.status === 'I' || s.status === 'A') setOpenReasonIdx(idx);
                            }}
                            onChange={(e) => handleFieldChange(idx, 'keterangan', e.target.value)}
                            placeholder={
                              s.status === 'T'
                                ? 'Catatan keterlambatan (opsional)...'
                                : 'Pilih alasan atau ketik keterangan...'
                            }
                            className="h-9 w-full rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] px-3 text-xs text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
                          />

                          {openReasonIdx === idx && reasonList.length > 0 && (
                            <div className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-white dark:bg-[#0e1424] p-1 shadow-sm">
                              {reasonList.map((reason) => (
                                <button
                                  key={reason}
                                  type="button"
                                  onClick={() => {
                                    handleFieldChange(idx, 'keterangan', reason);
                                    setOpenReasonIdx(null);
                                  }}
                                  className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs text-[#16233f] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a243e]"
                                >
                                  <span>{reason}</span>
                                  {s.keterangan === reason && <Check className="h-3.5 w-3.5 text-[#1f8a5b] dark:text-[#4cc38a]" />}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setOpenReasonIdx(null)}
                                className="mt-1 w-full rounded-md bg-slate-100 dark:bg-[#1a243e] py-1.5 text-center text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#223052]"
                              >
                                Tutup pilihan
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Al-Qur'an Extra Inputs */}
                      {jenis === 'Al-Quran' && (
                        <div className="mt-2.5 pl-9 grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={s.tilawah || ''}
                            onChange={(e) => handleFieldChange(idx, 'tilawah', e.target.value)}
                            placeholder="Tilawah"
                            className="h-9 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-[#f8fafc] dark:bg-[#0e1424] px-2.5 text-xs text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:bg-white dark:focus:bg-[#151d33] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={s.murajaah || ''}
                            onChange={(e) => handleFieldChange(idx, 'murajaah', e.target.value)}
                            placeholder="Murajaah"
                            className="h-9 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-[#f8fafc] dark:bg-[#0e1424] px-2.5 text-xs text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:bg-white dark:focus:bg-[#151d33] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={s.setoran || ''}
                            onChange={(e) => handleFieldChange(idx, 'setoran', e.target.value)}
                            placeholder="Setoran"
                            className="h-9 rounded-lg border border-[#d4dce8] dark:border-[#2b395c] bg-[#f8fafc] dark:bg-[#0e1424] px-2.5 text-xs text-[#16233f] dark:text-slate-100 focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:bg-white dark:focus:bg-[#151d33] focus:outline-none"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sticky Bottom Save Bar on Mobile (sits flush above the h-16 mobile tab bar) */}
      {siswaList.length > 0 && (
        <div className="fixed bottom-16 inset-x-0 z-20 lg:hidden border-t border-[#dde3ec] dark:border-[#273454] bg-white/95 dark:bg-[#151d33]/95 backdrop-blur-sm px-4 py-2.5 shadow-lg">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {grupAktif || `Wilayah ${gender}`} · {siswaList.length} santri
              </div>
              <div className="flex items-center gap-2 font-mono-num text-xs font-bold">
                {STATUS_ORDER.map((code) => (
                  <span key={code} className={STATUS_STAMPS[code].text}>
                    {counts[code]}{code}
                  </span>
                ))}
              </div>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 min-h-[44px] text-xs font-semibold text-white dark:text-[#0a0f1d] hover:bg-[#1b2e5b] dark:hover:bg-[#b5c7f8] disabled:opacity-50 shrink-0 transition-colors"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Menyimpan...' : isEditMode ? 'Perbarui' : 'Simpan presensi'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
