import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Database,
  FileJson,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  auth,
  firebaseConfig,
  formatFirebaseAuthError,
  getPresensiKelasAndSiswaCounts,
  getPresensiSesiTotalCount,
  googleProvider,
  importPresensiKelasJsonToFirestore,
  importPresensiSesiJsonToFirestore,
  importPresensiSiswaJsonToFirestore,
  onAuthStateChanged,
  pullSnapshotFromFirestore,
  pushSnapshotToFirestore,
  signInWithPopup,
  signOut,
  type CloudSyncSummary,
  type PresensiSesiImportProgress,
  type User,
} from '../firebase';
import type { QuotaMetrics } from '../types';
import { emitDataMutated, mergeIntoLocalMirror } from '../utils/sessionPersistence';

interface QuotaBridgeModuleProps {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const OPTIMIZED_GAS_SNIPPET = `// POLA ANTI-HABIS KUOTA UNTUK GOOGLE APPS SCRIPT (Code.gs)
// 1. Gunakan CacheService 6 jam (21600 detik) untuk Master Data agar tidak membaca sheet berulang kali
function getMasterDataCached(sheetName) {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(sheetName);
  if (cached) return JSON.parse(cached);
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (data.length < 4500) cache.put(sheetName, JSON.stringify(data), 21600);
  return data;
}

// 2. Gunakan LockService + 1x Batch setValues (JANGAN deleteRow satu per satu dalam loop)
function simpanBatchHematKuota(sheetName, rowsToAppend) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
    if (rowsToAppend.length > 0) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, rowsToAppend[0].length)
           .setValues(rowsToAppend);
    }
    CacheService.getScriptCache().remove(sheetName);
  } finally {
    lock.releaseLock();
  }
}`;

export const QuotaBridgeModule: React.FC<QuotaBridgeModuleProps> = ({ notify }) => {
  const [metrics, setMetrics] = useState<QuotaMetrics | null>(null);
  const [gasUrl, setGasUrl] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Firebase Auth & Cloud Sync state
  const [fbUser, setFbUser] = useState<User | null>(auth.currentUser);
  const [pushingCloud, setPushingCloud] = useState(false);
  const [pullingCloud, setPullingCloud] = useState(false);
  const [lastCloudSummary, setLastCloudSummary] = useState<CloudSyncSummary | null>(null);

  // presensi_sesi / presensi_kelas / presensi_siswa JSON batch importer state
  const [sesiCloudCount, setSesiCloudCount] = useState<number | null>(null);
  const [kelasSiswaCounts, setKelasSiswaCounts] = useState<{ kelasCount: number; siswaCount: number } | null>(null);
  const [importingSesi, setImportingSesi] = useState<'sesi' | 'kelas' | 'siswa' | null>(null);
  const [sesiProgress, setSesiProgress] = useState<PresensiSesiImportProgress | null>(null);
  const sesiFileRef = useRef<HTMLInputElement | null>(null);
  const kelasFileRef = useRef<HTMLInputElement | null>(null);
  const siswaFileRef = useRef<HTMLInputElement | null>(null);
  const sesiAbortRef = useRef<AbortController | null>(null);

  const loadMetrics = () => {
    fetch('/api/quota-metrics')
      .then((r) => r.json())
      .then((data: QuotaMetrics) => {
        setMetrics(data);
        setGasUrl(data.gasBridgeUrl || '');
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadMetrics();
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      if (u) {
        getPresensiSesiTotalCount()
          .then((c) => setSesiCloudCount(c))
          .catch(() => setSesiCloudCount(null));
        getPresensiKelasAndSiswaCounts()
          .then((c) => setKelasSiswaCounts(c))
          .catch(() => setKelasSiswaCounts(null));
      } else {
        setSesiCloudCount(null);
        setKelasSiswaCounts(null);
      }
    });
    return () => unsub();
  }, []);

  const handleFirebaseLogin = async () => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      setFbUser(res.user);
      notify(`Terhubung ke Firebase (${firebaseConfig.projectId}) sebagai ${res.user.email}.`, 'success');
    } catch (err) {
      notify(formatFirebaseAuthError(err), 'error');
    }
  };

  const handleFirebaseLogout = async () => {
    await signOut(auth);
    setFbUser(null);
    notify('Sesi Google Firebase diputus.', 'info');
  };

  const handlePushToFirebase = async () => {
    if (!fbUser) {
      notify('Silakan masuk dengan Google terlebih dahulu untuk sinkronisasi ke Firestore.', 'error');
      return;
    }
    setPushingCloud(true);
    try {
      const snapRes = await fetch('/api/firebase/snapshot');
      if (!snapRes.ok) throw new Error('Gagal mengambil snapshot lokal.');
      const snapshot = await snapRes.json();
      const summary = await pushSnapshotToFirestore(snapshot, { pruneRemoved: false });
      setLastCloudSummary(summary);
      const markRes = await fetch('/api/firebase/mark-synced', { method: 'POST' });
      if (markRes.ok) {
        const nextMetrics = await markRes.json();
        setMetrics(nextMetrics);
      }
      notify(
        `Berhasil sinkron ke Firebase (${firebaseConfig.projectId}): ${summary.studentsSynced} santri, ${summary.staffSynced} pegawai, ${summary.roomsSynced} kamar, ${summary.schedulesSynced} jadwal, ${summary.examRoomsSynced} ruang ujian, ${summary.examSchedulesSynced} jadwal ujian, ${summary.examLogsSynced} BA ujian, ${summary.attendanceSynced} presensi.`,
        'success'
      );
    } catch (err) {
      notify(`Gagal sinkronisasi ke Firebase: ${(err as Error).message}`, 'error');
    } finally {
      setPushingCloud(false);
    }
  };

  const handlePullFromFirebase = async () => {
    if (!fbUser) {
      notify('Silakan masuk dengan Google terlebih dahulu untuk menarik data dari Firestore.', 'error');
      return;
    }
    setPullingCloud(true);
    try {
      const cloudData = await pullSnapshotFromFirestore();
      const totalPulled =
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
      if (totalPulled === 0) {
        notify('Belum ada dokumen data di Firestore untuk akun ini.', 'info');
        return;
      }
      mergeIntoLocalMirror(cloudData as unknown as Record<string, unknown>);
      const restoreRes = await fetch('/api/system/restore-snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          snapshot: cloudData,
          mode: 'merge',
        }),
      });
      if (!restoreRes.ok) {
        const errData = await restoreRes.json().catch(() => ({}));
        throw new Error(errData.error || 'Gagal memulihkan data dari Firebase ke server.');
      }
      loadMetrics();
      window.dispatchEvent(new CustomEvent('pintar:data-restored'));
      notify(
        `Berhasil memulihkan dari Firebase: ${cloudData.students.length} santri, ${cloudData.teachers.length} pegawai, ${cloudData.schedules.length} jadwal, ${cloudData.ruanganUjian.length} ruang ujian, ${cloudData.examSchedules.length} jadwal ujian, ${cloudData.examLogs.length} BA ujian, ${cloudData.attendanceLogs.length} presensi.`,
        'success'
      );
    } catch (err) {
      notify(`Gagal menarik data dari Firebase: ${(err as Error).message}`, 'error');
    } finally {
      setPullingCloud(false);
    }
  };

  const handleImportPresensiJson = async (
    target: 'sesi' | 'kelas' | 'siswa',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!fbUser) {
      notify('Silakan login dengan Google terlebih dahulu sebelum mengimpor JSON ke Firestore.', 'error');
      return;
    }
    setImportingSesi(target);
    setSesiProgress(null);
    const controller = new AbortController();
    sesiAbortRef.current = controller;
    const colLabel =
      target === 'kelas' ? 'presensi_kelas' : target === 'siswa' ? 'presensi_siswa' : 'presensi_sesi';

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        throw new Error(`File JSON harus berupa array dokumen untuk koleksi ${colLabel}.`);
      }
      notify(`Memulai upload ${parsed.length.toLocaleString('id-ID')} dokumen ke koleksi ${colLabel}...`, 'info');
      const res =
        target === 'kelas'
          ? await importPresensiKelasJsonToFirestore(parsed, (prog) => setSesiProgress(prog), controller.signal)
          : target === 'siswa'
            ? await importPresensiSiswaJsonToFirestore(parsed, (prog) => setSesiProgress(prog), controller.signal)
            : await importPresensiSesiJsonToFirestore(parsed, (prog) => setSesiProgress(prog), controller.signal);

      if (target === 'sesi') {
        const nextCount = await getPresensiSesiTotalCount().catch(() => null);
        if (nextCount !== null) setSesiCloudCount(nextCount);
      } else {
        const nextCounts = await getPresensiKelasAndSiswaCounts().catch(() => null);
        if (nextCounts) setKelasSiswaCounts(nextCounts);
      }
      notify(
        `Selesai! ${res.imported.toLocaleString('id-ID')} dokumen berhasil masuk ke koleksi Firestore "${colLabel}".`,
        'success'
      );
    } catch (err) {
      notify(`Gagal import JSON ${colLabel}: ${(err as Error).message}`, 'error');
    } finally {
      setImportingSesi(null);
      sesiAbortRef.current = null;
      if (sesiFileRef.current) sesiFileRef.current.value = '';
      if (kelasFileRef.current) kelasFileRef.current.value = '';
      if (siswaFileRef.current) siswaFileRef.current.value = '';
    }
  };

  const handleSaveBridge = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/settings/gas-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gasBridgeUrl: gasUrl }),
      });
      const data = await res.json();
      setMetrics(data);
      emitDataMutated();
      notify('Konfigurasi Bridge Google Apps Script disimpan.', 'success');
    } catch {
      notify('Gagal menyimpan URL bridge.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/settings/gas-sync-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gasBridgeUrl: gasUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'Gagal menyinkronkan ke GAS.', 'error');
      } else {
        setMetrics(data.metrics);
        notify(data.message || 'Sinkronisasi berhasil.', 'success');
      }
    } catch {
      notify('Gagal menghubungi endpoint sinkronisasi.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6 min-w-0">
      {/* Live Quota Health */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b] dark:text-[#98a6c4]">
            Kuota Eksternal Terpakai
          </div>
          <div className="mt-2 font-mono-num text-3xl font-bold text-[#176944] dark:text-[#6ee7b7]">
            {metrics?.externalQuotaUsedToday ?? 0}
          </div>
          <div className="mt-1 text-xs text-[#64748b] dark:text-[#98a6c4]">Hemat kuota dengan batch &amp; cache</div>
        </div>
        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b] dark:text-[#98a6c4]">
            RAM Cache Hits
          </div>
          <div className="mt-2 font-mono-num text-3xl font-bold text-[#16233f] dark:text-[#e8edf6]">
            {metrics?.cacheHitCount ?? 0}
          </div>
          <div className="mt-1 text-xs text-[#64748b] dark:text-[#98a6c4]">Permintaan dilayani dari memori</div>
        </div>
        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b] dark:text-[#98a6c4]">
            Operasi Batch Save
          </div>
          <div className="mt-2 font-mono-num text-3xl font-bold text-[#243b73] dark:text-[#9bb4f5]">
            {metrics?.batchedWritesCount ?? 0}
          </div>
          <div className="mt-1 text-xs text-[#64748b] dark:text-[#98a6c4]">1 penulisan per kelas / sesi</div>
        </div>
        <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b] dark:text-[#98a6c4]">
            Total Rekaman Lokal
          </div>
          <div className="mt-2 font-mono-num text-3xl font-bold text-[#16233f] dark:text-[#e8edf6]">
            {metrics?.totalRecordsStored ?? 0}
          </div>
          <div className="mt-1 text-xs text-[#64748b] dark:text-[#98a6c4]">Tersimpan persisten di server</div>
        </div>
      </div>

      {/* Active Firebase Project Card (sim-pintar) */}
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-5 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between min-w-0">
          <div className="flex items-start gap-3 min-w-0">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eef2fa] dark:bg-[#1d2b4d] text-[#243b73] dark:text-[#9bb4f5]">
              <Cloud className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-[#16233f] dark:text-[#e8edf6]">
                  Integrasi Firebase Cloud &amp; Firestore ({firebaseConfig.projectId})
                </h3>
                <span className="rounded-md bg-[#f2fbf7] dark:bg-[#10291e] px-2 py-0.5 text-[11px] font-semibold text-[#176944] dark:text-[#6ee7b7] border border-[#bde5d3] dark:border-[#215940]">
                  Terhubung · Firestore Cloud
                </span>
              </div>
              <p className="mt-1 text-xs text-[#64748b] dark:text-[#98a6c4] break-words">
                Auth Domain: <span className="font-mono-num font-semibold text-[#16233f] dark:text-[#e8edf6]">{firebaseConfig.authDomain}</span> · Storage:{' '}
                <span className="font-mono-num font-semibold text-[#16233f] dark:text-[#e8edf6]">{firebaseConfig.storageBucket}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {fbUser ? (
              <>
                <span className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0f1629] px-3 py-1.5 text-xs font-semibold text-[#16233f] dark:text-[#e8edf6]">
                  {fbUser.email}
                </span>
                <button
                  type="button"
                  onClick={handleFirebaseLogout}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-3 text-xs font-semibold text-[#4a5a75] dark:text-[#c7d3ea] hover:bg-[#f1f4f9] dark:hover:bg-[#19233d] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Keluar Google
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleFirebaseLogin}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 text-xs font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogIn className="h-3.5 w-3.5" />
                Login Google (Firebase Auth)
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-2">
          <button
            type="button"
            disabled={pushingCloud || !fbUser}
            onClick={handlePushToFirebase}
            className="flex items-center justify-center gap-2 rounded-lg bg-[#16233f] dark:bg-[#9bb4f5] px-4 py-3 text-xs font-semibold text-white dark:text-[#0d1526] hover:bg-[#1f3159] dark:hover:bg-[#b5c9f8] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <CloudUpload className="h-4 w-4 text-[#f0c24b] dark:text-[#0d1526]" />
            {pushingCloud
              ? 'Menyinkronkan ke Firestore...'
              : 'Sinkronkan Database ke Firebase (Batch Write)'}
          </button>

          <button
            type="button"
            disabled={pullingCloud || !fbUser}
            onClick={handlePullFromFirebase}
            className="flex items-center justify-center gap-2 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-4 py-3 text-xs font-semibold text-[#16233f] dark:text-[#e8edf6] hover:bg-[#f1f4f9] dark:hover:bg-[#19233d] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <CloudDownload className="h-4 w-4 text-[#243b73] dark:text-[#9bb4f5]" />
            {pullingCloud
              ? 'Menarik dari Firestore...'
              : 'Tarik Data dari Firebase ke Aplikasi'}
          </button>
        </div>

        {lastCloudSummary && (
          <div className="rounded-lg border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] p-3 text-xs text-[#176944] dark:text-[#6ee7b7] flex flex-wrap items-center justify-between gap-2">
            <span>
              Tersinkron ke Firestore (<strong>{firebaseConfig.projectId}</strong>):{' '}
              <strong className="font-mono-num">{lastCloudSummary.studentsSynced}</strong> santri,{' '}
              <strong className="font-mono-num">{lastCloudSummary.staffSynced}</strong> pegawai,{' '}
              <strong className="font-mono-num">{lastCloudSummary.roomsSynced}</strong> kamar,{' '}
              <strong className="font-mono-num">{lastCloudSummary.schedulesSynced}</strong> jadwal,{' '}
              <strong className="font-mono-num">{lastCloudSummary.attendanceSynced}</strong> log presensi,{' '}
              <strong className="font-mono-num">{lastCloudSummary.pembinaanSynced}</strong> pembinaan.
            </span>
            <span className="font-mono-num text-[11px] font-semibold">
              {lastCloudSummary.syncedAt}
            </span>
          </div>
        )}

        {/* Direct Importers for presensi_kelas, presensi_siswa & presensi_sesi JSON */}
        <div className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0f1629] p-4 space-y-3 min-w-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <FileJson className="h-4 w-4 mt-0.5 text-[#243b73] dark:text-[#9bb4f5] shrink-0" />
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[#16233f] dark:text-[#e8edf6]">
                  Import Arsip Presensi Firestore (JSON → {firebaseConfig.projectId})
                </span>
                {kelasSiswaCounts && (
                  <>
                    <span className="rounded border border-[#c7d6f2] dark:border-[#2d406d] bg-[#eef2fa] dark:bg-[#192647] px-2 py-0.5 font-mono-num text-[10px] font-bold text-[#243b73] dark:text-[#9bb4f5]">
                      presensi_kelas: {kelasSiswaCounts.kelasCount.toLocaleString('id-ID')}
                    </span>
                    <span className="rounded border border-[#bde5d3] dark:border-[#215940] bg-[#f2fbf7] dark:bg-[#10291e] px-2 py-0.5 font-mono-num text-[10px] font-bold text-[#176944] dark:text-[#6ee7b7]">
                      presensi_siswa: {kelasSiswaCounts.siswaCount.toLocaleString('id-ID')}
                    </span>
                  </>
                )}
                {sesiCloudCount !== null && (
                  <span className="rounded border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#151d33] px-2 py-0.5 font-mono-num text-[10px] font-bold text-[#4a5a75] dark:text-[#c7d3ea]">
                    presensi_sesi: {sesiCloudCount.toLocaleString('id-ID')}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#64748b] dark:text-[#98a6c4]">
                Unggah file JSON hasil ekspor langsung ke koleksi Firestore aplikasi ini — otomatis tampil di{' '}
                <strong>Monitoring &amp; Laporan → Rapor Kelas &amp; Siswa</strong> dan <strong>Riwayat Sesi Cloud</strong>.
              </p>
            </div>
          </div>

          <input
            ref={kelasFileRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => handleImportPresensiJson('kelas', e)}
            className="hidden"
          />
          <input
            ref={siswaFileRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => handleImportPresensiJson('siswa', e)}
            className="hidden"
          />
          <input
            ref={sesiFileRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => handleImportPresensiJson('sesi', e)}
            className="hidden"
          />

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              disabled={!fbUser || importingSesi !== null}
              onClick={() => kelasFileRef.current?.click()}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-3 text-xs font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <CloudUpload className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Import presensi_kelas (22)</span>
            </button>

            <button
              type="button"
              disabled={!fbUser || importingSesi !== null}
              onClick={() => siswaFileRef.current?.click()}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#16233f] dark:bg-[#1c2b4f] border border-transparent dark:border-[#9bb4f5]/50 px-3 text-xs font-semibold text-white dark:text-[#9bb4f5] hover:bg-[#243b73] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <CloudUpload className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Import presensi_siswa (642)</span>
            </button>

            <button
              type="button"
              disabled={!fbUser || importingSesi !== null}
              onClick={() => sesiFileRef.current?.click()}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#151d33] px-3 text-xs font-semibold text-[#16233f] dark:text-[#e8edf6] hover:bg-[#eef1f6] dark:hover:bg-[#1c2742] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <CloudUpload className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Import presensi_sesi (10.9k)</span>
            </button>
          </div>

          {importingSesi && sesiProgress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono-num text-[#16233f] dark:text-[#e8edf6]">
                <span>
                  Import presensi_{importingSesi} · Batch {sesiProgress.batchIndex}/{sesiProgress.totalBatches} · Terkirim{' '}
                  <strong>{sesiProgress.imported.toLocaleString('id-ID')}</strong> /{' '}
                  {sesiProgress.total.toLocaleString('id-ID')}
                </span>
                <button
                  type="button"
                  onClick={() => sesiAbortRef.current?.abort()}
                  className="font-sans font-semibold text-[#a72424] dark:text-[#f59090] hover:underline cursor-pointer"
                >
                  Batalkan
                </button>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#dde3ec] dark:bg-[#273454]">
                <div
                  className="h-full bg-[#243b73] dark:bg-[#9bb4f5] transition-all duration-200"
                  style={{
                    width: `${Math.min(100, Math.round((sesiProgress.processed / Math.max(1, sesiProgress.total)) * 100))}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Why quota never runs out */}
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-6 space-y-4">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#eef2fa] dark:bg-[#1d2b4d] text-[#243b73] dark:text-[#9bb4f5]">
            <Database className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-base font-semibold text-[#16233f] dark:text-[#e8edf6]">
              Mengapa Sistem Ini Tidak Menghabiskan Kuota Gratis dalam Sehari
            </h3>
            <p className="mt-1 text-xs text-[#64748b] dark:text-[#98a6c4] leading-relaxed">
              Pada arsitektur lama berbasis Google Apps Script langsung + 32 sheet mingguan, setiap guru membuka form atau dasbor monitoring memicu pembacaan ulang ribuan baris Google Sheets dan penulisan baris satu per satu. Aplikasi ini memutus bottleneck tersebut dengan 4 lapisan efisiensi:
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 pt-1">
          {[
            {
              title: '1. Server-Side Store & RAM Cache (0 Read Quota)',
              desc: 'Master Siswa, Guru, Jadwal, dan Log Presensi dibaca dari memori server dalam <5ms tanpa memanggil Google Sheets atau Firestore per klik.',
            },
            {
              title: '2. Single-Batch Write ke Firestore & Kelas',
              desc: 'Menyimpan presensi 30 santri atau sinkronisasi ke Firebase Firestore dilakukan secara batch terkompresi, bukan request terpisah per klik.',
            },
            {
              title: '3. Sentralisasi DB_Klasikal_Tahunan',
              desc: 'Menghapus 32 sheet Pekan_01–32 menjadi 1 tabel log terpusat memangkas 90% beban kalkulasi ulang dan waktu muat.',
            },
            {
              title: '4. Tanpa Auto-Polling Latar Belakang',
              desc: 'Monitoring dan Statistik dimuat sesuai permintaan (on-demand) + tombol refresh manual, sehingga tidak membakar kuota saat tab dibiarkan terbuka.',
            },
          ].map((item) => (
            <div key={item.title} className="rounded-lg border border-[#dde3ec] dark:border-[#273454] bg-[#f8fafc] dark:bg-[#0f1629] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#16233f] dark:text-[#e8edf6]">
                <CheckCircle2 className="h-4 w-4 text-[#176944] dark:text-[#6ee7b7] shrink-0" />
                {item.title}
              </div>
              <p className="mt-1.5 text-xs text-[#64748b] dark:text-[#98a6c4] leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Optional GAS Bridge */}
      <div className="rounded-xl border border-[#dde3ec] dark:border-[#273454] bg-white dark:bg-[#131b2e] p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-[#16233f] dark:text-[#e8edf6]">
            Bridge Opsional ke Google Apps Script (Manual Batch Sync)
          </h3>
          <p className="mt-1 text-xs text-[#64748b] dark:text-[#98a6c4]">
            Jika sekolah tetap ingin mencerminkan data ke Google Sheets lama, tempel URL Web App `Code.gs` di bawah ini dan lakukan sinkronisasi manual kapan pun dibutuhkan.
          </p>
        </div>

        <form onSubmit={handleSaveBridge} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="url"
            value={gasUrl}
            onChange={(e) => setGasUrl(e.target.value)}
            placeholder="https://script.google.com/macros/s/.../exec"
            className="h-10 flex-1 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-3 text-xs font-mono-num text-[#16233f] dark:text-[#e8edf6] placeholder:text-[#94a3b8] focus:border-[#243b73] dark:focus:border-[#9bb4f5] focus:outline-none"
          />
          <button
            type="submit"
            disabled={saving}
            className="h-10 rounded-lg bg-[#243b73] dark:bg-[#9bb4f5] px-4 text-xs font-semibold text-white dark:text-[#0d1526] hover:bg-[#1b2e5a] dark:hover:bg-[#b5c9f8] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
          >
            {saving ? 'Menyimpan...' : 'Simpan URL Bridge'}
          </button>
          <button
            type="button"
            onClick={handleManualSync}
            disabled={syncing}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-4 text-xs font-semibold text-[#16233f] dark:text-[#e8edf6] hover:bg-[#f1f4f9] dark:hover:bg-[#19233d] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            Uji Sinkronisasi
          </button>
        </form>

        {metrics?.lastSyncedAt && (
          <div className="text-xs text-[#176944] dark:text-[#6ee7b7] font-medium font-mono-num">
            Terakhir tersinkronisasi: {metrics.lastSyncedAt}
          </div>
        )}

        <div className="border-t border-[#dde3ec] dark:border-[#273454] pt-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between mb-2 gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#16233f] dark:text-[#e8edf6]">
              <ShieldAlert className="h-4 w-4 shrink-0 text-[#b45309] dark:text-[#fcd34d]" />
              Snippet Optimasi Code.gs (CacheService 6 Jam + LockService)
            </span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(OPTIMIZED_GAS_SNIPPET);
                notify('Snippet optimasi Code.gs disalin.', 'success');
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#cfd8e6] dark:border-[#2d3b5c] bg-white dark:bg-[#0f1629] px-2.5 py-1 text-[11px] font-semibold text-[#16233f] dark:text-[#e8edf6] hover:bg-[#f1f4f9] dark:hover:bg-[#19233d] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Copy className="h-3 w-3" />
              Salin Kode
            </button>
          </div>
          <pre className="w-full max-w-full overflow-x-auto rounded-lg bg-[#0d1526] border border-[#273454] p-3.5 text-[11px] font-mono-num text-[#6ee7b7] leading-relaxed">
            {OPTIMIZED_GAS_SNIPPET}
          </pre>
        </div>
      </div>
    </div>
  );
};
