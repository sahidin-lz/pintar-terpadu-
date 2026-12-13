// Import the functions you need from the SDKs you need
import { initializeApp } from 'firebase/app';
import { getAnalytics, isSupported, type Analytics } from 'firebase/analytics';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Firestore,
  type Timestamp,
} from 'firebase/firestore';
import firebaseAppletConfig from '../firebase-applet-config.json';
import type {
  AttendanceLog,
  AttendanceStatus,
  ExamLog,
  ExamScheduleItem,
  Gender,
  PembinaanKategori,
  PembinaanRecord,
  PresensiType,
  RoomMapping,
  ScheduleItem,
  Student,
  TeacherAbsenceLog,
  TeacherPublic,
  UserRole,
} from './types';

// Your web app's Firebase configuration (synced directly with firebase-applet-config.json)
export const firebaseConfig = {
  ...firebaseAppletConfig,
};

// Initialize Firebase
export const app = initializeApp(firebaseConfig);

function createFirestoreClient(): Firestore {
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
      },
      databaseId
    );
  } catch {
    return getFirestore(app, databaseId);
  }
}

export const db: Firestore = createFirestoreClient();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// Keep Google Auth session persisted automatically across browser refreshes & restarts
if (typeof window !== 'undefined') {
  setPersistence(auth, browserLocalPersistence).catch(() => {
    // Fallback to default persistence in restricted browser modes
  });
}

// Initialize Firebase Analytics safely only when measurementId is configured
export let analytics: Analytics | null = null;
if (typeof window !== 'undefined' && firebaseConfig.measurementId) {
  isSupported()
    .then((supported) => {
      if (supported) {
        analytics = getAnalytics(app);
      }
    })
    .catch(() => {
      analytics = null;
    });
}

// ============================================================================
// Structured Firestore Error Handling (Mandatory per Firebase Integration Skill)
// ============================================================================
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// ============================================================================
// Startup Connection Validation
// ============================================================================
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined' && navigator.onLine !== false) {
  testConnection();
}

// ============================================================================
// Defensive Payload Sanitization (Synchronized with firebase-blueprint.json)
// ============================================================================
const ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export function sanitizeDocId(raw: string, prefix = 'DOC'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 120);
  const candidate = cleaned || `${prefix}_${Date.now()}`;
  return ID_REGEX.test(candidate) ? candidate.slice(0, 128) : `${prefix}_${Date.now()}`;
}

function clampStr(val: unknown, maxLength: number, fallback = ''): string {
  const s = String(val ?? '').trim();
  const res = s.length > 0 ? s : fallback;
  return res.slice(0, maxLength);
}

function getLocalTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeHariLabel(val: unknown): string {
  const s = String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/['`’]/g, '');
  if (!s) return 'SENIN';
  if (s.includes('MINGGU') || s.includes('AHAD')) return 'MINGGU';
  if (s.includes('SENIN') || s.includes('SENEN')) return 'SENIN';
  if (s.includes('SELASA')) return 'SELASA';
  if (s.includes('RABU') || s.includes('RABO')) return 'RABU';
  if (s.includes('KAMIS') || s.includes('KEMIS')) return 'KAMIS';
  if (s.includes('JUMAT')) return 'JUMAT';
  if (s.includes('SABTU') || s.includes('SAPTU')) return 'SABTU';
  return s.length >= 4 ? s.slice(0, 24) : 'SENIN';
}

function clampDateStr(val: unknown): string {
  const today = getLocalTodayDateStr();
  const raw = String(val ?? '').trim();
  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  const slashMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slashMatch) {
    return `${slashMatch[3]}-${slashMatch[2].padStart(2, '0')}-${slashMatch[1].padStart(2, '0')}`;
  }
  if (raw.length >= 10 && raw.length <= 20) return raw;
  return today;
}

export function formatFirebaseAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  const code = (err as { code?: string } | null)?.code || '';
  if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
    return `Domain "${host}" belum didaftarkan di Firebase Console (Authentication → Settings → Authorized domains). Tambahkan "${host}" agar sinkronisasi Cloud Firebase aktif di Vercel.`;
  }
  if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
    return 'Popup login Google diblokir browser. Izinkan popup untuk situs ini lalu klik Hubungkan Firebase lagi.';
  }
  if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
    return 'Jendela login Google ditutup sebelum selesai.';
  }
  return msg || 'Gagal menghubungkan ke Firebase.';
}

const VALID_ROLES = new Set<string>([
  'Guru',
  'Guru Wali',
  'Wali Kelas',
  'Wali Asrama',
  'Musyrif',
  'Musyrifah',
  'Pengampu Al-Quran',
  'Pimpinan',
  'Admin SIM',
  'Admin Super',
]);

const VALID_KATEGORI = new Set<string>([
  'Pemantauan Ibadah',
  'Pembinaan Karakter',
  'Kedisiplinan',
  'Prestasi',
  'Kesehatan',
]);

function clampRoleList(roles: unknown): UserRole[] {
  if (!Array.isArray(roles)) return [];
  const seen = new Set<string>();
  const out: UserRole[] = [];
  for (const r of roles) {
    const clean = clampStr(r, 32);
    if (VALID_ROLES.has(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean as UserRole);
      if (out.length >= 6) break;
    }
  }
  return out;
}

function clampBoundedStringList(items: unknown, maxItems = 10, maxLen = 80): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = clampStr(item, maxLen);
    if (clean.length > 0 && !seen.has(clean.toUpperCase())) {
      seen.add(clean.toUpperCase());
      out.push(clean);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function isBootstrappedAdminUser(user: User | null): boolean {
  return Boolean(user?.emailVerified && user.email?.toLowerCase() === 'sahidin30@gmail.com');
}

function formatFirestoreTimestamp(val: unknown, fallbackDate: string): string {
  if (val && typeof (val as Timestamp).toDate === 'function') {
    try {
      return (val as Timestamp).toDate().toISOString().replace('T', ' ').slice(0, 19);
    } catch {
      // fallback
    }
  }
  return `${fallbackDate} 07:00:00`;
}

// ============================================================================
// Auth & Firestore Cloud Sync Helpers for SIM PINTAR
// ============================================================================
export { onAuthStateChanged, signInWithPopup, signOut, type User };

export interface CloudSyncSnapshotPayload {
  students: Student[];
  teachers: TeacherPublic[];
  rooms?: RoomMapping[];
  ruanganUjian?: string[];
  examSchedules?: ExamScheduleItem[];
  examLogs?: ExamLog[];
  teacherAbsences?: TeacherAbsenceLog[];
  schedules: ScheduleItem[];
  attendanceLogs: AttendanceLog[];
  pembinaanRecords: PembinaanRecord[];
}

export interface CloudSyncSummary {
  studentsSynced: number;
  staffSynced: number;
  roomsSynced: number;
  examRoomsSynced: number;
  examSchedulesSynced: number;
  examLogsSynced: number;
  teacherAbsencesSynced: number;
  schedulesSynced: number;
  attendanceSynced: number;
  pembinaanSynced: number;
  syncedAt: string;
}

export interface PulledCloudSnapshot {
  students: Student[];
  teachers: TeacherPublic[];
  rooms: RoomMapping[];
  ruanganUjian: string[];
  examSchedules: ExamScheduleItem[];
  examLogs: ExamLog[];
  teacherAbsences: TeacherAbsenceLog[];
  schedules: ScheduleItem[];
  attendanceLogs: AttendanceLog[];
  pembinaanRecords: PembinaanRecord[];
}

interface ExistingDocMeta {
  createdAt?: Timestamp;
  authorId?: string;
  studentId?: string;
  statusTindakLanjut?: string;
  nama?: string;
}

/**
 * Fetches existing document IDs -> immutable metadata (`createdAt`, `authorId`, `studentId`, etc.)
 * so subsequent updates ALWAYS preserve `createdAt` & `studentId` and never collide with another author's doc.
 */
async function fetchExistingDocMetaMap(
  collectionName: string,
  authorId: string,
  isBootstrappedAdmin = false
): Promise<Map<string, ExistingDocMeta>> {
  const map = new Map<string, ExistingDocMeta>();
  try {
    const q = isBootstrappedAdmin
      ? collection(db, collectionName)
      : query(collection(db, collectionName), where('authorId', '==', authorId));
    const snap = await getDocs(q);
    snap.forEach((d) => {
      const data = d.data();
      if (data) {
        map.set(d.id, {
          createdAt: data.createdAt as Timestamp | undefined,
          authorId: typeof data.authorId === 'string' ? data.authorId : undefined,
          studentId: typeof data.studentId === 'string' ? data.studentId : undefined,
          statusTindakLanjut:
            typeof data.statusTindakLanjut === 'string' ? data.statusTindakLanjut : undefined,
          nama: typeof data.nama === 'string' ? data.nama : undefined,
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionName);
  }
  return map;
}

/**
 * Deletes stale documents from a collection (when replacing authoritative master lists).
 */
async function deleteStaleDocs(
  collectionName: string,
  existingIds: Iterable<string>,
  keepIds: Set<string>
): Promise<void> {
  const toDelete: string[] = [];
  for (const id of existingIds) {
    if (!keepIds.has(id)) {
      toDelete.push(id);
    }
  }
  if (toDelete.length === 0) return;

  const chunkSize = 400;
  for (let i = 0; i < toDelete.length; i += chunkSize) {
    const chunk = toDelete.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const id of chunk) {
      batch.delete(doc(db, collectionName, id));
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, collectionName);
    }
  }
}

/**
 * Ensures the signed-in Bootstrapped Admin (`sahidin30@gmail.com`) is registered in `/admins/{uid}`
 * without violating `createdAt` immutability on repeat syncs.
 */
export async function ensureBootstrappedAdminDoc(user: User): Promise<void> {
  if (!isBootstrappedAdminUser(user)) {
    return;
  }
  const adminUid = sanitizeDocId(user.uid, 'ADM');
  const adminRef = doc(db, 'admins', adminUid);
  const path = `admins/${adminUid}`;
  try {
    const existingSnap = await getDoc(adminRef);
    if (existingSnap.exists()) {
      return;
    }
    await setDoc(adminRef, {
      uid: adminUid,
      email: clampStr(user.email, 120, 'sahidin30@gmail.com'),
      role: 'Admin Super',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Pushes current SIM PINTAR master & operational data into Firestore (`sim-pintar`)
 * strictly adhering to `firebase-blueprint.json` and `firestore.rules`.
 * Preserves `createdAt` for existing documents so repeat syncs succeed reliably.
 */
export async function pushSnapshotToFirestore(
  snapshot: CloudSyncSnapshotPayload,
  options?: { pruneRemoved?: boolean }
): Promise<CloudSyncSummary> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Silakan login dengan Google terlebih dahulu sebelum sinkronisasi ke Firebase.');
  }

  const pruneRemoved = options?.pruneRemoved === true;
  await ensureBootstrappedAdminDoc(currentUser);
  const authorId = sanitizeDocId(currentUser.uid, 'USR');
  const isBootstrappedAdmin = isBootstrappedAdminUser(currentUser);

  // Map student names -> sanitized student IDs & rooms so attendance/pembinaan reference valid student docs
  const studentIdByName = new Map<string, string>();
  const studentRoomByName = new Map<string, string>();
  const confirmedFirestoreStudentIds = new Set<string>();

  // 1. Students (Admin only per security rules)
  let studentsSynced = 0;
  const students = Array.isArray(snapshot.students) ? snapshot.students : [];
  const existingStudents = await fetchExistingDocMetaMap('students', authorId, isBootstrappedAdmin);
  for (const [sid, meta] of existingStudents.entries()) {
    confirmedFirestoreStudentIds.add(sid);
    if (meta.nama) {
      studentIdByName.set(meta.nama.trim().toUpperCase(), sid);
    }
  }

  if (isBootstrappedAdmin && students.length > 0) {
    const activeStudentIds = new Set<string>();
    const seenStudentIds = new Set<string>();
    const uniqueStudents = students.filter((st) => {
      if (!st?.nama) return false;
      const sid = sanitizeDocId(st.id || st.nis || st.nama, 'STU');
      if (seenStudentIds.has(sid)) return false;
      seenStudentIds.add(sid);
      return true;
    });
    const chunkSize = 400;
    for (let i = 0; i < uniqueStudents.length; i += chunkSize) {
      const chunk = uniqueStudents.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const st of chunk) {
        const sid = sanitizeDocId(st.id || st.nis || st.nama, 'STU');
        activeStudentIds.add(sid);
        const upperName = st.nama.trim().toUpperCase();
        studentIdByName.set(upperName, sid);
        studentRoomByName.set(upperName, clampStr(st.kamar, 80, ''));
        const existingMeta = existingStudents.get(sid);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) {
          confirmedFirestoreStudentIds.add(sid);
          continue;
        }
        batch.set(doc(db, 'students', sid), {
          id: sid,
          nis: clampStr(st.nis || sid, 40, '0'),
          nama: clampStr(st.nama, 120, 'SANTRI'),
          gender: st.gender === 'Putri' ? 'Putri' : 'Putra',
          kelas: clampStr(st.kelas, 80, 'UMUM'),
          kamar: clampStr(st.kamar, 80, 'ASRAMA'),
          waliKelas: clampStr(st.waliKelas, 120, ''),
          guruWali: clampStr(st.guruWali, 120, ''),
          musyrif: clampStr(st.musyrif, 120, ''),
          kelompokQuran: clampStr(st.kelompokQuran, 120, ''),
          pengampuQuran: clampStr(st.pengampuQuran, 120, ''),
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        confirmedFirestoreStudentIds.add(sid);
        chunkCount++;
        studentsSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'students');
        }
      }
    }
    if (pruneRemoved) {
      await deleteStaleDocs('students', existingStudents.keys(), activeStudentIds);
    }
  } else {
    for (const st of students) {
      if (!st?.nama) continue;
      const sid = sanitizeDocId(st.id || st.nis || st.nama, 'STU');
      const upperName = st.nama.trim().toUpperCase();
      if (confirmedFirestoreStudentIds.has(sid) && !studentIdByName.has(upperName)) {
        studentIdByName.set(upperName, sid);
      }
      studentRoomByName.set(upperName, clampStr(st.kamar, 80, ''));
    }
  }

  // 2. Staff Profiles + Isolated Private Contact Subcollection
  let staffSynced = 0;
  const teachers = Array.isArray(snapshot.teachers) ? snapshot.teachers : [];
  const allowedTeachers = teachers.filter(
    (t) => isBootstrappedAdmin || (t.peran !== 'Admin Super' && t.peran !== 'Admin SIM')
  );
  if (allowedTeachers.length > 0) {
    const existingStaff = await fetchExistingDocMetaMap('staff_profiles', authorId, isBootstrappedAdmin);
    const activeStaffIds = new Set<string>();
    const seenStaffIds = new Set<string>();
    const uniqueTeachers = allowedTeachers.filter((t) => {
      const staffId = sanitizeDocId(t.id || t.username || t.nama, 'STF');
      if (seenStaffIds.has(staffId)) return false;
      seenStaffIds.add(staffId);
      return true;
    });
    const chunkSize = 200;
    for (let i = 0; i < uniqueTeachers.length; i += chunkSize) {
      const chunk = uniqueTeachers.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      const syncedInChunk: TeacherPublic[] = [];
      for (const t of chunk) {
        const staffId = sanitizeDocId(t.id || t.username || t.nama, 'STF');
        activeStaffIds.add(staffId);
        const existingMeta = existingStaff.get(staffId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        const peran: UserRole = VALID_ROLES.has(t.peran) ? t.peran : 'Guru';
        const genderScope =
          t.genderScope === 'Putra' || t.genderScope === 'Putri' ? t.genderScope : 'Semua';
        batch.set(doc(db, 'staff_profiles', staffId), {
          id: staffId,
          username: clampStr(t.username || staffId.toLowerCase(), 100, 'guru'),
          nama: clampStr(t.nama, 120, 'PEGAWAI'),
          jabatan: clampStr(t.jabatan || peran, 120, peran),
          peran,
          peranTambahan: clampRoleList(t.peranTambahan),
          genderScope,
          waliKelasOf: clampStr(t.waliKelasOf, 80, ''),
          kamarBinaan: clampBoundedStringList(t.kamarBinaan, 10, 80),
          kelompokQuranBinaan: clampBoundedStringList(t.kelompokQuranBinaan, 10, 80),
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        syncedInChunk.push(t);
        chunkCount++;
        staffSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'staff_profiles');
        }
      }

      // Sync isolated PII contact in separate small batches after parent staff_profiles exist (Master Gate).
      // Each doc evaluates exists() + get() on its parent staff_profiles doc in security rules (max 20 calls/batch).
      const withWhatsapp = syncedInChunk.filter((t) => t.whatsapp && t.whatsapp.trim().length > 0);
      const piiChunkSize = 5;
      for (let p = 0; p < withWhatsapp.length; p += piiChunkSize) {
        const piiSlice = withWhatsapp.slice(p, p + piiChunkSize);
        const piiMetaList = await Promise.all(
          piiSlice.map(async (t) => {
            const staffId = sanitizeDocId(t.id || t.username || t.nama, 'STF');
            const piiRef = doc(db, 'staff_profiles', staffId, 'private', 'contact');
            try {
              const piiSnap = await getDoc(piiRef);
              if (piiSnap.exists()) {
                return {
                  t,
                  staffId,
                  piiRef,
                  existingPiiCreatedAt: piiSnap.data().createdAt as Timestamp | undefined,
                  existingOwnerId: piiSnap.data().ownerId as string | undefined,
                };
              }
            } catch {
              // Treat as create if unreadable
            }
            return {
              t,
              staffId,
              piiRef,
              existingPiiCreatedAt: undefined,
              existingOwnerId: undefined,
            };
          }),
        );
        const piiBatch = writeBatch(db);
        let piiCount = 0;
        for (const entry of piiMetaList) {
          if (entry.existingOwnerId && entry.existingOwnerId !== authorId) continue;
          piiBatch.set(entry.piiRef, {
            staffId: entry.staffId,
            whatsapp: clampStr(entry.t.whatsapp, 40, ''),
            ownerId: authorId,
            createdAt: entry.existingPiiCreatedAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          piiCount++;
        }
        if (piiCount > 0) {
          try {
            await piiBatch.commit();
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, 'staff_profiles/private');
          }
        }
      }
    }
    if (isBootstrappedAdmin && pruneRemoved) {
      await deleteStaleDocs('staff_profiles', existingStaff.keys(), activeStaffIds);
    }
  }

  // 3. Dormitory Rooms (Admin only per security rules)
  let roomsSynced = 0;
  const rooms = Array.isArray(snapshot.rooms) ? snapshot.rooms : [];
  if (isBootstrappedAdmin && rooms.length > 0) {
    const existingRooms = await fetchExistingDocMetaMap('rooms', authorId, isBootstrappedAdmin);
    const activeRoomIds = new Set<string>();
    const seenRoomIds = new Set<string>();
    const uniqueRooms = rooms.filter((rm) => {
      if (!rm?.kamar) return false;
      const gender = rm.gender === 'Putri' ? 'Putri' : 'Putra';
      const roomId = sanitizeDocId(`${gender}_${rm.kamar}`, 'RM');
      if (seenRoomIds.has(roomId)) return false;
      seenRoomIds.add(roomId);
      return true;
    });
    const chunkSize = 400;
    for (let i = 0; i < uniqueRooms.length; i += chunkSize) {
      const chunk = uniqueRooms.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const rm of chunk) {
        const gender = rm.gender === 'Putri' ? 'Putri' : 'Putra';
        const roomId = sanitizeDocId(`${gender}_${rm.kamar}`, 'RM');
        activeRoomIds.add(roomId);
        const existingMeta = existingRooms.get(roomId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        batch.set(doc(db, 'rooms', roomId), {
          id: roomId,
          kamar: clampStr(rm.kamar, 80, 'KAMAR'),
          musyrif: clampStr(rm.musyrif, 120, ''),
          gender,
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        roomsSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'rooms');
        }
      }
    }
    if (pruneRemoved) {
      await deleteStaleDocs('rooms', existingRooms.keys(), activeRoomIds);
    }
  }

  // 4. Teaching Schedules (Akademik & Al-Quran)
  let schedulesSynced = 0;
  const schedules = Array.isArray(snapshot.schedules) ? snapshot.schedules : [];
  if (schedules.length > 0) {
    const existingSchedules = await fetchExistingDocMetaMap('schedules', authorId, isBootstrappedAdmin);
    const activeScheduleIds = new Set<string>();
    const seenSchIds = new Set<string>();
    const uniqueSchedules = schedules.filter((sch) => {
      const schId = sanitizeDocId(sch.id, 'SCH');
      if (seenSchIds.has(schId)) return false;
      seenSchIds.add(schId);
      return true;
    });
    const chunkSize = 400;
    for (let i = 0; i < uniqueSchedules.length; i += chunkSize) {
      const chunk = uniqueSchedules.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const sch of chunk) {
        const schId = sanitizeDocId(sch.id, 'SCH');
        activeScheduleIds.add(schId);
        const existingMeta = existingSchedules.get(schId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        const kategori = sch.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik';
        const hari = normalizeHariLabel(sch.hari);
        batch.set(doc(db, 'schedules', schId), {
          id: schId,
          guru: clampStr(sch.guru, 120, 'GURU'),
          hari,
          kelas: clampStr(sch.kelas, 80, 'KELAS'),
          mapel: clampStr(sch.mapel, 120, 'MAPEL'),
          jamKe: clampStr(sch.jamKe, 32, '1-2'),
          gender: sch.gender === 'Putri' ? 'Putri' : 'Putra',
          kategori,
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        schedulesSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'schedules');
        }
      }
    }
    if (isBootstrappedAdmin && pruneRemoved) {
      await deleteStaleDocs('schedules', existingSchedules.keys(), activeScheduleIds);
    }
  }

  // 5. Exam Rooms (ruanganUjian) — prioritized early so exam data is never blocked by downstream collections
  let examRoomsSynced = 0;
  if (Array.isArray(snapshot.ruanganUjian)) {
    const existingExamRooms = await fetchExistingDocMetaMap('exam_rooms', authorId, isBootstrappedAdmin);
    const activeExamRoomIds = new Set<string>();
    const cleanRooms = Array.from(
      new Set(snapshot.ruanganUjian.map((r) => clampStr(r, 100)).filter(Boolean).map((r) => r.toUpperCase())),
    );
    const chunkSize = 400;
    for (let i = 0; i < cleanRooms.length; i += chunkSize) {
      const chunk = cleanRooms.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const namaRuang of chunk) {
        const roomDocId = sanitizeDocId(`EXR_${namaRuang}`, 'EXR');
        activeExamRoomIds.add(roomDocId);
        const existingMeta = existingExamRooms.get(roomDocId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        batch.set(doc(db, 'exam_rooms', roomDocId), {
          id: roomDocId,
          nama: clampStr(namaRuang, 100, 'RUANG'),
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        examRoomsSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'exam_rooms');
        }
      }
    }
    if (pruneRemoved) {
      await deleteStaleDocs('exam_rooms', existingExamRooms.keys(), activeExamRoomIds);
    }
  }

  // 6. Exam Schedules (examSchedules)
  let examSchedulesSynced = 0;
  if (Array.isArray(snapshot.examSchedules)) {
    const existingExamSchedules = await fetchExistingDocMetaMap('exam_schedules', authorId, isBootstrappedAdmin);
    const activeExamScheduleIds = new Set<string>();
    const seenScIds = new Set<string>();
    const uniqueExamSchedules = snapshot.examSchedules.filter((sc) => {
      const scId = sanitizeDocId(sc.id, 'EXSC');
      if (seenScIds.has(scId)) return false;
      seenScIds.add(scId);
      return true;
    });
    const chunkSize = 400;
    for (let i = 0; i < uniqueExamSchedules.length; i += chunkSize) {
      const chunk = uniqueExamSchedules.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const sc of chunk) {
        const scId = sanitizeDocId(sc.id, 'EXSC');
        activeExamScheduleIds.add(scId);
        const existingMeta = existingExamSchedules.get(scId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        batch.set(doc(db, 'exam_schedules', scId), {
          id: scId,
          tanggal: clampDateStr(sc.tanggal),
          jam: clampStr(sc.jam, 40, '07:30 - 09:00'),
          sesi: clampStr(sc.sesi, 40, ''),
          jenisUjian: clampStr(sc.jenisUjian, 60, 'ASTS GANJIL'),
          gender: sc.gender === 'Putra' ? 'Putra' : 'Putri',
          ruangan: clampStr(sc.ruangan, 100, 'RUANG 01'),
          kelas: clampStr(sc.kelas, 120, 'UMUM'),
          mapel: clampStr(sc.mapel, 120, 'MAPEL'),
          pengawas1: clampStr(sc.pengawas1, 120, 'PENGAWAS'),
          pengawas2: clampStr(sc.pengawas2, 120, ''),
          catatan: clampStr(sc.catatan, 250, ''),
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        examSchedulesSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'exam_schedules');
        }
      }
    }
    if (pruneRemoved) {
      await deleteStaleDocs('exam_schedules', existingExamSchedules.keys(), activeExamScheduleIds);
    }
  }

  // 7. Exam Attendance & Berita Acara Logs (examLogs)
  let examLogsSynced = 0;
  const examLogs = Array.isArray(snapshot.examLogs) ? snapshot.examLogs : [];
  if (examLogs.length > 0) {
    const existingExamLogs = await fetchExistingDocMetaMap('exam_logs', authorId, isBootstrappedAdmin);
    const activeExamLogIds = new Set<string>();
    const seenExLogIds = new Set<string>();
    const sortedExamLogs = [...examLogs].sort(
      (a, b) =>
        String(a.tanggal || '').localeCompare(String(b.tanggal || '')) ||
        String(a.timestamp || '').localeCompare(String(b.timestamp || '')),
    );
    const recentExamLogs = sortedExamLogs.slice(-8000).filter((ex) => {
      const exId = sanitizeDocId(ex.id, 'EXLOG');
      if (seenExLogIds.has(exId)) return false;
      seenExLogIds.add(exId);
      return true;
    });
    const chunkSize = 400;
    for (let i = 0; i < recentExamLogs.length; i += chunkSize) {
      const chunk = recentExamLogs.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const ex of chunk) {
        const exId = sanitizeDocId(ex.id, 'EXLOG');
        activeExamLogIds.add(exId);
        const existingMeta = existingExamLogs.get(exId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        const status = ['H', 'S', 'I', 'A', 'T'].includes(ex.status) ? ex.status : 'H';
        batch.set(doc(db, 'exam_logs', exId), {
          id: exId,
          tanggal: clampDateStr(ex.tanggal),
          jam: clampStr(ex.jam, 40, ''),
          sesi: clampStr(ex.sesi, 40, ''),
          jenisUjian: clampStr(ex.jenisUjian, 60, 'ASTS GANJIL'),
          ruangan: clampStr(ex.ruangan, 100, 'RUANG'),
          pengawas1: clampStr(ex.pengawas1, 120, 'PENGAWAS'),
          pengawas2: clampStr(ex.pengawas2, 120, ''),
          kelas: clampStr(ex.kelas, 80, 'UMUM'),
          mapel: clampStr(ex.mapel, 120, 'MAPEL'),
          namaSiswa: clampStr(ex.namaSiswa, 120, 'SANTRI'),
          status,
          keterangan: clampStr(ex.keterangan, 250, ''),
          kondisiUjian: clampStr(ex.kondisiUjian, 80, ''),
          catatanKejadian: clampStr(ex.catatanKejadian, 500, ''),
          gender: ex.gender === 'Putra' ? 'Putra' : 'Putri',
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        examLogsSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'exam_logs');
        }
      }
    }
    if (pruneRemoved) {
      await deleteStaleDocs('exam_logs', existingExamLogs.keys(), activeExamLogIds);
    }
  }

  // 8. Teacher Absences (teacherAbsences)
  let teacherAbsencesSynced = 0;
  const teacherAbsences = Array.isArray(snapshot.teacherAbsences) ? snapshot.teacherAbsences : [];
  if (teacherAbsences.length > 0) {
    const existingTA = await fetchExistingDocMetaMap('teacher_absences', authorId, isBootstrappedAdmin);
    const seenTaIds = new Set<string>();
    const recentTA = teacherAbsences.slice(-1000).filter((ta) => {
      const taId = sanitizeDocId(ta.id, 'TABS');
      if (seenTaIds.has(taId)) return false;
      seenTaIds.add(taId);
      return true;
    });
    const validTAStatus = new Set(['Sakit', 'Izin', 'Dinas Luar', 'Tanpa Keterangan']);
    const chunkSize = 400;
    for (let i = 0; i < recentTA.length; i += chunkSize) {
      const chunk = recentTA.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const ta of chunk) {
        const taId = sanitizeDocId(ta.id, 'TABS');
        const existingMeta = existingTA.get(taId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        const status = validTAStatus.has(ta.status) ? ta.status : 'Izin';
        batch.set(doc(db, 'teacher_absences', taId), {
          id: taId,
          tanggal: clampDateStr(ta.tanggal),
          namaGuru: clampStr(ta.namaGuru, 120, 'GURU'),
          status,
          keterangan: clampStr(ta.keterangan, 250, ''),
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        teacherAbsencesSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'teacher_absences');
        }
      }
    }
  }

  // 9. Attendance Logs (only for students confirmed to exist in Firestore per Global Consistency Invariant)
  let attendanceSynced = 0;
  const attendanceLogs = Array.isArray(snapshot.attendanceLogs) ? snapshot.attendanceLogs : [];
  if (confirmedFirestoreStudentIds.size > 0 && attendanceLogs.length > 0) {
    const existingLogs = await fetchExistingDocMetaMap('attendance_logs', authorId, isBootstrappedAdmin);
    const seenLogIds = new Set<string>();
    const sortedLogs = [...attendanceLogs].sort(
      (a, b) =>
        String(a.tanggal || '').localeCompare(String(b.tanggal || '')) ||
        String(a.timestamp || '').localeCompare(String(b.timestamp || '')),
    );
    const recentLogs = sortedLogs.slice(-4000).filter((log) => {
      const logId = sanitizeDocId(log.id, 'ATT');
      if (seenLogIds.has(logId)) return false;
      seenLogIds.add(logId);
      return true;
    });
    // Security rules evaluate exists(/students/$(studentId)) per created doc.
    // Firestore limits multi-doc writeBatches to 20 exists()/get() calls total, so keep batches <= 9 docs.
    const chunkSize = 9;
    for (let i = 0; i < recentLogs.length; i += chunkSize) {
      const chunk = recentLogs.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const log of chunk) {
        const logId = sanitizeDocId(log.id, 'ATT');
        const existingMeta = existingLogs.get(logId);
        // Never attempt to overwrite a document authored by a different UID
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;

        const upperStudent = (log.namaSiswa || '').trim().toUpperCase();
        // On update, MUST preserve existing immutable studentId; on create, MUST reference a confirmed Firestore student
        const resolvedStudentId = existingMeta?.studentId
          ? sanitizeDocId(existingMeta.studentId, 'STU')
          : studentIdByName.get(upperStudent);
        if (!resolvedStudentId) continue;
        if (!existingMeta && !confirmedFirestoreStudentIds.has(resolvedStudentId)) continue;

        const status = ['H', 'S', 'I', 'A', 'T'].includes(log.status) ? log.status : 'H';
        const rawTipe = clampStr(log.jenisPresensi, 40, 'Belajar');
        const tipe = rawTipe.length >= 3 ? rawTipe : 'Belajar';

        batch.set(doc(db, 'attendance_logs', logId), {
          id: logId,
          tanggal: clampDateStr(log.tanggal),
          tipe,
          gender: log.gender === 'Putri' ? 'Putri' : 'Putra',
          kelas: clampStr(log.kelas, 80, 'UMUM'),
          kamar: clampStr(studentRoomByName.get(upperStudent), 80, ''),
          studentId: resolvedStudentId,
          studentName: clampStr(log.namaSiswa, 120, 'SANTRI'),
          status,
          catatan: clampStr(log.keterangan, 250, ''),
          mapel: clampStr(log.mapel, 120, ''),
          materi: clampStr(log.materi, 250, ''),
          petugas: clampStr(log.guru, 120, 'PETUGAS'),
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        attendanceSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'attendance_logs');
        }
      }
    }
  }

  // 10. Pembinaan Records (only for students confirmed to exist in Firestore per Global Consistency Invariant)
  let pembinaanSynced = 0;
  const pembinaanRecords = Array.isArray(snapshot.pembinaanRecords)
    ? snapshot.pembinaanRecords
    : [];
  if (confirmedFirestoreStudentIds.size > 0 && pembinaanRecords.length > 0) {
    const existingRecords = await fetchExistingDocMetaMap('pembinaan_records', authorId, isBootstrappedAdmin);
    const seenRecIds = new Set<string>();
    const sortedRecords = [...pembinaanRecords].sort(
      (a, b) =>
        String(a.tanggal || '').localeCompare(String(b.tanggal || '')) ||
        String(a.timestamp || '').localeCompare(String(b.timestamp || '')),
    );
    const recentRecords = sortedRecords.slice(-4000).filter((rec) => {
      const recId = sanitizeDocId(rec.id, 'PMB');
      if (seenRecIds.has(recId)) return false;
      seenRecIds.add(recId);
      return true;
    });
    // Security rules evaluate exists(/students/$(studentId)) per created doc.
    // Firestore limits multi-doc writeBatches to 20 exists()/get() calls total, so keep batches <= 9 docs.
    const chunkSize = 9;
    for (let i = 0; i < recentRecords.length; i += chunkSize) {
      const chunk = recentRecords.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const rec of chunk) {
        const recId = sanitizeDocId(rec.id, 'PMB');
        const existingMeta = existingRecords.get(recId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        if (!isBootstrappedAdmin && existingMeta?.statusTindakLanjut === 'Selesai') continue;

        const upperSantri = (rec.namaSantri || '').trim().toUpperCase();
        const resolvedStudentId = existingMeta?.studentId
          ? sanitizeDocId(existingMeta.studentId, 'STU')
          : studentIdByName.get(upperSantri);
        if (!resolvedStudentId) continue;
        if (!existingMeta && !confirmedFirestoreStudentIds.has(resolvedStudentId)) continue;

        const statusTindakLanjut =
          rec.statusTindakLanjut === 'Selesai' ||
          rec.statusTindakLanjut === 'Proses' ||
          rec.statusTindakLanjut === 'Eskalasi'
            ? rec.statusTindakLanjut
            : 'Proses';
        const poinNum = Number.isFinite(rec.poin) ? Math.max(-1000, Math.min(1000, rec.poin)) : 0;
        const rawKat = clampStr(rec.kategori, 60, 'Pembinaan Karakter');
        const kategori = rawKat.length >= 3 ? rawKat : 'Pembinaan Karakter';

        batch.set(doc(db, 'pembinaan_records', recId), {
          id: recId,
          tanggal: clampDateStr(rec.tanggal),
          gender: rec.gender === 'Putri' ? 'Putri' : 'Putra',
          kelas: clampStr(rec.kelas, 80, 'UMUM'),
          kamar: clampStr(rec.kamar, 80, ''),
          waliKelas: clampStr(rec.waliKelas || rec.pembinaNama, 120, 'PEMBINA'),
          studentId: resolvedStudentId,
          studentName: clampStr(rec.namaSantri, 120, 'SANTRI'),
          kategori,
          uraian: clampStr(rec.catatan, 500, 'Catatan pembinaan'),
          tindakLanjut: clampStr(rec.tindakLanjut, 500, '-'),
          statusTindakLanjut,
          poin: poinNum,
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        pembinaanSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'pembinaan_records');
        }
      }
    }
  }

  return {
    studentsSynced,
    staffSynced,
    roomsSynced,
    examRoomsSynced,
    examSchedulesSynced,
    examLogsSynced,
    teacherAbsencesSynced,
    schedulesSynced,
    attendanceSynced,
    pembinaanSynced,
    syncedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
  };
}

/**
 * Lightweight targeted sync for exam rooms, exam schedules, and exam logs.
 * Persists exam changes to Firestore immediately without re-writing all master collections.
 */
export async function syncExamDataToFirestore(
  payload: {
    ruanganUjian?: string[];
    examSchedules?: ExamScheduleItem[];
    examLogs?: ExamLog[];
  },
  options?: { pruneRemoved?: boolean; forceLogIds?: string[] }
): Promise<{ examRoomsSynced: number; examSchedulesSynced: number; examLogsSynced: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { examRoomsSynced: 0, examSchedulesSynced: 0, examLogsSynced: 0 };
  }
  const pruneRemoved = options?.pruneRemoved === true;
  const forceLogIdSet =
    Array.isArray(options?.forceLogIds) && options.forceLogIds.length > 0
      ? new Set(options.forceLogIds.map((id) => sanitizeDocId(id, 'EXLOG')))
      : null;
  await ensureBootstrappedAdminDoc(currentUser);
  const authorId = sanitizeDocId(currentUser.uid, 'USR');
  const isBootstrappedAdmin = isBootstrappedAdminUser(currentUser);

  let examRoomsSynced = 0;
  if (Array.isArray(payload.ruanganUjian)) {
    const existingExamRooms = await fetchExistingDocMetaMap('exam_rooms', authorId, isBootstrappedAdmin);
    const activeExamRoomIds = new Set<string>();
    const cleanRooms = Array.from(
      new Set(payload.ruanganUjian.map((r) => clampStr(r, 100)).filter(Boolean).map((r) => r.toUpperCase())),
    );
    const chunkSize = 400;
    for (let i = 0; i < cleanRooms.length; i += chunkSize) {
      const chunk = cleanRooms.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const namaRuang of chunk) {
        const roomDocId = sanitizeDocId(`EXR_${namaRuang}`, 'EXR');
        activeExamRoomIds.add(roomDocId);
        const existingMeta = existingExamRooms.get(roomDocId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        batch.set(doc(db, 'exam_rooms', roomDocId), {
          id: roomDocId,
          nama: clampStr(namaRuang, 100, 'RUANG'),
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        examRoomsSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'exam_rooms');
        }
      }
    }
    if (pruneRemoved) {
      await deleteStaleDocs('exam_rooms', existingExamRooms.keys(), activeExamRoomIds);
    }
  }

  let examSchedulesSynced = 0;
  if (Array.isArray(payload.examSchedules)) {
    const existingExamSchedules = await fetchExistingDocMetaMap('exam_schedules', authorId, isBootstrappedAdmin);
    const activeExamScheduleIds = new Set<string>();
    const seenScIds = new Set<string>();
    const uniqueExamSchedules = payload.examSchedules.filter((sc) => {
      const scId = sanitizeDocId(sc.id, 'EXSC');
      if (seenScIds.has(scId)) return false;
      seenScIds.add(scId);
      return true;
    });
    const chunkSize = 400;
    for (let i = 0; i < uniqueExamSchedules.length; i += chunkSize) {
      const chunk = uniqueExamSchedules.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const sc of chunk) {
        const scId = sanitizeDocId(sc.id, 'EXSC');
        activeExamScheduleIds.add(scId);
        const existingMeta = existingExamSchedules.get(scId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        batch.set(doc(db, 'exam_schedules', scId), {
          id: scId,
          tanggal: clampDateStr(sc.tanggal),
          jam: clampStr(sc.jam, 40, '07:30 - 09:00'),
          sesi: clampStr(sc.sesi, 40, ''),
          jenisUjian: clampStr(sc.jenisUjian, 60, 'ASTS GANJIL'),
          gender: sc.gender === 'Putra' ? 'Putra' : 'Putri',
          ruangan: clampStr(sc.ruangan, 100, 'RUANG 01'),
          kelas: clampStr(sc.kelas, 120, 'UMUM'),
          mapel: clampStr(sc.mapel, 120, 'MAPEL'),
          pengawas1: clampStr(sc.pengawas1, 120, 'PENGAWAS'),
          pengawas2: clampStr(sc.pengawas2, 120, ''),
          catatan: clampStr(sc.catatan, 250, ''),
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        examSchedulesSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'exam_schedules');
        }
      }
    }
    if (pruneRemoved) {
      await deleteStaleDocs('exam_schedules', existingExamSchedules.keys(), activeExamScheduleIds);
    }
  }

  let examLogsSynced = 0;
  if (Array.isArray(payload.examLogs)) {
    const existingExamLogs = await fetchExistingDocMetaMap('exam_logs', authorId, isBootstrappedAdmin);
    const activeExamLogIds = new Set<string>();
    const seenExLogIds = new Set<string>();
    const sortedExamLogs = [...payload.examLogs].sort(
      (a, b) =>
        String(a.tanggal || '').localeCompare(String(b.tanggal || '')) ||
        String(a.timestamp || '').localeCompare(String(b.timestamp || '')),
    );
    const recentExamLogs = sortedExamLogs.slice(-8000).filter((ex) => {
      const exId = sanitizeDocId(ex.id, 'EXLOG');
      if (seenExLogIds.has(exId)) return false;
      seenExLogIds.add(exId);
      return true;
    });
    const chunkSize = 400;
    for (let i = 0; i < recentExamLogs.length; i += chunkSize) {
      const chunk = recentExamLogs.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      let chunkCount = 0;
      for (const ex of chunk) {
        const exId = sanitizeDocId(ex.id, 'EXLOG');
        activeExamLogIds.add(exId);
        const existingMeta = existingExamLogs.get(exId);
        if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;
        // When saving a specific Berita Acara (forceLogIdSet provided), always write the newly saved rows
        // plus any local rows not yet present in Firestore (self-healing), while skipping unchanged older docs.
        if (forceLogIdSet && !pruneRemoved && existingMeta && !forceLogIdSet.has(exId)) {
          continue;
        }
        const status = ['H', 'S', 'I', 'A', 'T'].includes(ex.status) ? ex.status : 'H';
        batch.set(doc(db, 'exam_logs', exId), {
          id: exId,
          tanggal: clampDateStr(ex.tanggal),
          jam: clampStr(ex.jam, 40, ''),
          sesi: clampStr(ex.sesi, 40, ''),
          jenisUjian: clampStr(ex.jenisUjian, 60, 'ASTS GANJIL'),
          ruangan: clampStr(ex.ruangan, 100, 'RUANG'),
          pengawas1: clampStr(ex.pengawas1, 120, 'PENGAWAS'),
          pengawas2: clampStr(ex.pengawas2, 120, ''),
          kelas: clampStr(ex.kelas, 80, 'UMUM'),
          mapel: clampStr(ex.mapel, 120, 'MAPEL'),
          namaSiswa: clampStr(ex.namaSiswa, 120, 'SANTRI'),
          status,
          keterangan: clampStr(ex.keterangan, 250, ''),
          kondisiUjian: clampStr(ex.kondisiUjian, 80, ''),
          catatanKejadian: clampStr(ex.catatanKejadian, 500, ''),
          gender: ex.gender === 'Putra' ? 'Putra' : 'Putri',
          authorId,
          createdAt: existingMeta?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCount++;
        examLogsSynced++;
      }
      if (chunkCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'exam_logs');
        }
      }
    }
    if (pruneRemoved) {
      await deleteStaleDocs('exam_logs', existingExamLogs.keys(), activeExamLogIds);
    }
  }

  return { examRoomsSynced, examSchedulesSynced, examLogsSynced };
}

/**
 * Deletes a single exam schedule document from Firestore without pruning other schedules
 * (safe against cold serverless containers that might hold partial schedules).
 */
export async function deleteExamScheduleFromFirestore(scheduleId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !scheduleId) return;
  try {
    await ensureBootstrappedAdminDoc(currentUser);
    const scId = sanitizeDocId(scheduleId, 'EXSC');
    await deleteDoc(doc(db, 'exam_schedules', scId));
  } catch (error) {
    console.warn('Gagal menghapus jadwal ujian di Firestore:', error);
  }
}

/**
 * Deletes a single exam room document from Firestore without pruning other rooms.
 */
export async function deleteExamRoomFromFirestore(namaRuang: string): Promise<void> {
  const currentUser = auth.currentUser;
  const clean = String(namaRuang || '').trim().toUpperCase();
  if (!currentUser || !clean) return;
  try {
    await ensureBootstrappedAdminDoc(currentUser);
    const roomDocId = sanitizeDocId(`EXR_${clean}`, 'EXR');
    await deleteDoc(doc(db, 'exam_rooms', roomDocId));
  } catch (error) {
    console.warn('Gagal menghapus ruangan ujian di Firestore:', error);
  }
}

/**
 * Fast targeted sync for newly submitted attendance logs (Asrama / Al-Quran / Belajar)
 * so pengisian presensi reaches Firestore immediately without waiting for a full 10-collection sync.
 */
export async function syncAttendanceLogsToFirestore(
  logs: AttendanceLog[],
  studentsFallback?: Student[],
): Promise<{ attendanceSynced: number; skippedMissingStudents: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser || !Array.isArray(logs) || logs.length === 0) {
    return { attendanceSynced: 0, skippedMissingStudents: 0 };
  }
  await ensureBootstrappedAdminDoc(currentUser);
  const authorId = sanitizeDocId(currentUser.uid, 'USR');
  const isBootstrappedAdmin = isBootstrappedAdminUser(currentUser);

  const existingStudents = await fetchExistingDocMetaMap('students', authorId, isBootstrappedAdmin);
  const confirmedStudentIds = new Set<string>();
  const studentIdByName = new Map<string, string>();
  const studentRoomByName = new Map<string, string>();
  for (const [sid, meta] of existingStudents.entries()) {
    confirmedStudentIds.add(sid);
    if (meta.nama) {
      studentIdByName.set(meta.nama.trim().toUpperCase(), sid);
    }
  }
  if (Array.isArray(studentsFallback)) {
    for (const st of studentsFallback) {
      if (!st?.nama) continue;
      const upper = st.nama.trim().toUpperCase();
      studentRoomByName.set(upper, clampStr(st.kamar, 80, ''));
      if (!studentIdByName.has(upper)) {
        const sid = sanitizeDocId(st.id || st.nis || st.nama, 'STU');
        if (confirmedStudentIds.has(sid)) {
          studentIdByName.set(upper, sid);
        }
      }
    }
  }

  // If bootstrapped admin has logs for students not yet created in Firestore, create those student docs first
  if (isBootstrappedAdmin && Array.isArray(studentsFallback) && studentsFallback.length > 0) {
    const neededNames = new Set(logs.map((l) => String(l.namaSiswa || '').trim().toUpperCase()).filter(Boolean));
    const missingStudents = studentsFallback.filter((st) => {
      if (!st?.nama) return false;
      const upper = st.nama.trim().toUpperCase();
      if (!neededNames.has(upper)) return false;
      return !studentIdByName.has(upper);
    });
    if (missingStudents.length > 0) {
      const batch = writeBatch(db);
      let stCount = 0;
      for (const st of missingStudents.slice(0, 300)) {
        const sid = sanitizeDocId(st.id || st.nis || st.nama, 'STU');
        const upper = st.nama.trim().toUpperCase();
        studentIdByName.set(upper, sid);
        confirmedStudentIds.add(sid);
        batch.set(doc(db, 'students', sid), {
          id: sid,
          nis: clampStr(st.nis || sid, 40, '0'),
          nama: clampStr(st.nama, 120, 'SANTRI'),
          gender: st.gender === 'Putri' ? 'Putri' : 'Putra',
          kelas: clampStr(st.kelas, 80, 'UMUM'),
          kamar: clampStr(st.kamar, 80, 'ASRAMA'),
          waliKelas: clampStr(st.waliKelas, 120, ''),
          guruWali: clampStr(st.guruWali, 120, ''),
          musyrif: clampStr(st.musyrif, 120, ''),
          kelompokQuran: clampStr(st.kelompokQuran, 120, ''),
          pengampuQuran: clampStr(st.pengampuQuran, 120, ''),
          authorId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        stCount++;
      }
      if (stCount > 0) {
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'students');
        }
      }
    }
  }

  if (confirmedStudentIds.size === 0) {
    return { attendanceSynced: 0, skippedMissingStudents: logs.length };
  }

  const existingLogs = await fetchExistingDocMetaMap('attendance_logs', authorId, isBootstrappedAdmin);
  const seenIds = new Set<string>();
  const uniqueLogs = logs.filter((l) => {
    const id = sanitizeDocId(l.id, 'ATT');
    if (seenIds.has(id)) return false;
    seenIds.add(id);
    return true;
  });

  let attendanceSynced = 0;
  let skippedMissingStudents = 0;
  // Security rules evaluate exists(/students/$(studentId)) per created doc (max 20 per writeBatch).
  const chunkSize = 9;
  for (let i = 0; i < uniqueLogs.length; i += chunkSize) {
    const chunk = uniqueLogs.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    let chunkCount = 0;
    for (const log of chunk) {
      const logId = sanitizeDocId(log.id, 'ATT');
      const existingMeta = existingLogs.get(logId);
      if (existingMeta?.authorId && existingMeta.authorId !== authorId) continue;

      const upperStudent = (log.namaSiswa || '').trim().toUpperCase();
      const resolvedStudentId = existingMeta?.studentId
        ? sanitizeDocId(existingMeta.studentId, 'STU')
        : studentIdByName.get(upperStudent);
      if (!resolvedStudentId) {
        skippedMissingStudents++;
        continue;
      }
      if (!existingMeta && !confirmedStudentIds.has(resolvedStudentId)) {
        skippedMissingStudents++;
        continue;
      }

      const status = ['H', 'S', 'I', 'A', 'T'].includes(log.status) ? log.status : 'H';
      const rawTipe = clampStr(log.jenisPresensi, 40, 'Belajar');
      const tipe = rawTipe.length >= 3 ? rawTipe : 'Belajar';

      batch.set(doc(db, 'attendance_logs', logId), {
        id: logId,
        tanggal: clampDateStr(log.tanggal),
        tipe,
        gender: log.gender === 'Putri' ? 'Putri' : 'Putra',
        kelas: clampStr(log.kelas, 80, 'UMUM'),
        kamar: clampStr(studentRoomByName.get(upperStudent), 80, ''),
        studentId: resolvedStudentId,
        studentName: clampStr(log.namaSiswa, 120, 'SANTRI'),
        status,
        catatan: clampStr(log.keterangan, 250, ''),
        mapel: clampStr(log.mapel, 120, ''),
        materi: clampStr(log.materi, 250, ''),
        petugas: clampStr(log.guru, 120, 'PETUGAS'),
        authorId,
        createdAt: existingMeta?.createdAt ?? serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      chunkCount++;
      attendanceSynced++;
    }
    if (chunkCount > 0) {
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'attendance_logs');
      }
    }
  }

  return { attendanceSynced, skippedMissingStudents };
}

/**
 * Pulls ALL synced SIM PINTAR records from Firestore (`sim-pintar`) using secure queries.
 * Restores students, teachers (with all roles & binaan), rooms, schedules, attendance logs, and pembinaan records.
 */
export async function pullSnapshotFromFirestore(): Promise<PulledCloudSnapshot> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Silakan login dengan Google terlebih dahulu sebelum menarik data dari Firebase.');
  }

  const authorId = sanitizeDocId(currentUser.uid, 'USR');
  const isBootstrappedAdmin = isBootstrappedAdminUser(currentUser);

  const buildCollectionQuery = (colName: string) =>
    isBootstrappedAdmin
      ? collection(db, colName)
      : query(collection(db, colName), where('authorId', '==', authorId));

  const students: Student[] = [];
  try {
    const stSnap = await getDocs(buildCollectionQuery('students'));
    stSnap.forEach((d) => {
      const data = d.data();
      students.push({
        id: String(data.id || d.id),
        nis: String(data.nis || ''),
        nama: String(data.nama || ''),
        kelas: String(data.kelas || ''),
        kamar: String(data.kamar || ''),
        waliKelas: String(data.waliKelas || ''),
        guruWali: String(data.guruWali || ''),
        musyrif: String(data.musyrif || ''),
        kelompokQuran: String(data.kelompokQuran || ''),
        pengampuQuran: String(data.pengampuQuran || ''),
        gender: data.gender === 'Putri' ? 'Putri' : 'Putra',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'students');
  }

  const teachers: TeacherPublic[] = [];
  try {
    const tfSnap = await getDocs(buildCollectionQuery('staff_profiles'));
    tfSnap.forEach((d) => {
      const data = d.data();
      const rawPeran = String(data.peran || 'Guru');
      const peran: UserRole = VALID_ROLES.has(rawPeran) ? (rawPeran as UserRole) : 'Guru';
      teachers.push({
        id: String(data.id || d.id),
        nama: String(data.nama || ''),
        username: String(data.username || ''),
        jabatan: String(data.jabatan || peran),
        peran,
        peranTambahan: Array.isArray(data.peranTambahan)
          ? (data.peranTambahan.filter((r: unknown) => VALID_ROLES.has(String(r))) as UserRole[])
          : [],
        genderScope:
          data.genderScope === 'Putra' || data.genderScope === 'Putri' ? data.genderScope : 'Semua',
        waliKelasOf: data.waliKelasOf ? String(data.waliKelasOf) : undefined,
        kamarBinaan: Array.isArray(data.kamarBinaan) ? data.kamarBinaan.map(String) : [],
        kelompokQuranBinaan: Array.isArray(data.kelompokQuranBinaan)
          ? data.kelompokQuranBinaan.map(String)
          : [],
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'staff_profiles');
  }

  const rooms: RoomMapping[] = [];
  try {
    const rmSnap = await getDocs(buildCollectionQuery('rooms'));
    rmSnap.forEach((d) => {
      const data = d.data();
      rooms.push({
        kamar: String(data.kamar || ''),
        musyrif: String(data.musyrif || ''),
        gender: data.gender === 'Putri' ? 'Putri' : 'Putra',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rooms');
  }

  const schedules: ScheduleItem[] = [];
  try {
    const schSnap = await getDocs(buildCollectionQuery('schedules'));
    schSnap.forEach((d) => {
      const data = d.data();
      schedules.push({
        id: String(data.id || d.id),
        guru: String(data.guru || ''),
        hari: normalizeHariLabel(data.hari),
        kelas: String(data.kelas || ''),
        mapel: String(data.mapel || ''),
        jamKe: String(data.jamKe || '1-2'),
        gender: data.gender === 'Putri' ? 'Putri' : 'Putra',
        kategori: data.kategori === 'Al-Quran' ? 'Al-Quran' : 'Akademik',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'schedules');
  }

  const attendanceLogs: AttendanceLog[] = [];
  try {
    const attSnap = await getDocs(buildCollectionQuery('attendance_logs'));
    attSnap.forEach((d) => {
      const data = d.data();
      const tanggal = clampDateStr(data.tanggal || getLocalTodayDateStr());
      const rawTipe = String(data.tipe || 'Belajar');
      const jenisPresensi: PresensiType =
        rawTipe === 'Asrama' || rawTipe === 'Al-Quran' ? rawTipe : 'Belajar';
      const rawStatus = String(data.status || 'H');
      const status: AttendanceStatus = ['H', 'T', 'S', 'I', 'A'].includes(rawStatus)
        ? (rawStatus as AttendanceStatus)
        : 'H';
      attendanceLogs.push({
        id: String(data.id || d.id),
        timestamp: formatFirestoreTimestamp(data.updatedAt || data.createdAt, tanggal),
        tanggal,
        guru: String(data.petugas || ''),
        mapel: String(data.mapel || (jenisPresensi === 'Asrama' ? 'Kegiatan Asrama' : jenisPresensi)),
        kelas: String(data.kelas || ''),
        namaSiswa: String(data.studentName || ''),
        status,
        keterangan: String(data.catatan || ''),
        materi: data.materi ? String(data.materi) : undefined,
        jenisPresensi,
        gender: data.gender === 'Putri' ? 'Putri' : 'Putra',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attendance_logs');
  }

  const pembinaanRecords: PembinaanRecord[] = [];
  try {
    const pmbSnap = await getDocs(buildCollectionQuery('pembinaan_records'));
    pmbSnap.forEach((d) => {
      const data = d.data();
      const tanggal = clampDateStr(data.tanggal || getLocalTodayDateStr());
      const dayNum = Number(tanggal.slice(8, 10)) || 1;
      const pekanKe = Math.min(5, Math.max(1, Math.ceil(dayNum / 7)));
      const rawKat = String(data.kategori || 'Pembinaan Karakter');
      const kategori: PembinaanKategori = VALID_KATEGORI.has(rawKat)
        ? (rawKat as PembinaanKategori)
        : 'Pembinaan Karakter';
      const rawStatus = String(data.statusTindakLanjut || 'Proses');
      const statusTindakLanjut =
        rawStatus === 'Selesai' || rawStatus === 'Proses' || rawStatus === 'Eskalasi'
          ? rawStatus
          : 'Proses';
      pembinaanRecords.push({
        id: String(data.id || d.id),
        timestamp: formatFirestoreTimestamp(data.updatedAt || data.createdAt, tanggal),
        tanggal,
        bulan: tanggal.slice(0, 7),
        pekanKe,
        namaSantri: String(data.studentName || ''),
        kelas: String(data.kelas || ''),
        kamar: String(data.kamar || ''),
        gender: data.gender === 'Putri' ? 'Putri' : 'Putra',
        pembinaNama: String(data.waliKelas || ''),
        pembinaPeran: 'Wali Kelas',
        waliKelas: String(data.waliKelas || ''),
        lingkup: 'Individu',
        lokasi: 'Kelas',
        pihakKoordinasi: 'Wali Kelas',
        statusTindakLanjut,
        kategori,
        catatan: String(data.uraian || ''),
        tindakLanjut: String(data.tindakLanjut || '-'),
        poin: Number.isFinite(Number(data.poin)) ? Number(data.poin) : 0,
        ibadah: {
          subuh: true,
          dzuhur: true,
          ashar: true,
          maghrib: true,
          isya: true,
          tahajud: false,
          dhuha: false,
          tilawah: true,
        },
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'pembinaan_records');
  }

  const ruanganUjianSet = new Set<string>();
  try {
    const exrSnap = await getDocs(buildCollectionQuery('exam_rooms'));
    exrSnap.forEach((d) => {
      const data = d.data();
      const nama = String(data.nama || '').trim().toUpperCase();
      if (nama) ruanganUjianSet.add(nama);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'exam_rooms');
  }
  const ruanganUjian = Array.from(ruanganUjianSet).sort((a, b) =>
    a.localeCompare(b, 'id', { numeric: true }),
  );

  const examSchedules: ExamScheduleItem[] = [];
  try {
    const exscSnap = await getDocs(buildCollectionQuery('exam_schedules'));
    exscSnap.forEach((d) => {
      const data = d.data();
      examSchedules.push({
        id: String(data.id || d.id),
        tanggal: String(data.tanggal || ''),
        jam: String(data.jam || '07:30 - 09:00'),
        sesi: data.sesi ? String(data.sesi) : undefined,
        jenisUjian: String(data.jenisUjian || 'ASTS GANJIL'),
        gender: data.gender === 'Putra' ? 'Putra' : 'Putri',
        ruangan: String(data.ruangan || ''),
        kelas: String(data.kelas || ''),
        mapel: String(data.mapel || ''),
        pengawas1: String(data.pengawas1 || ''),
        pengawas2: data.pengawas2 ? String(data.pengawas2) : '',
        catatan: data.catatan ? String(data.catatan) : '',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'exam_schedules');
  }

  const examLogs: ExamLog[] = [];
  try {
    const exlSnap = await getDocs(buildCollectionQuery('exam_logs'));
    exlSnap.forEach((d) => {
      const data = d.data();
      const tanggal = clampDateStr(data.tanggal || getLocalTodayDateStr());
      const rawStatus = String(data.status || 'H');
      const status: AttendanceStatus = ['H', 'T', 'S', 'I', 'A'].includes(rawStatus)
        ? (rawStatus as AttendanceStatus)
        : 'H';
      examLogs.push({
        id: String(data.id || d.id),
        timestamp: formatFirestoreTimestamp(data.updatedAt || data.createdAt, tanggal),
        tanggal,
        jam: data.jam ? String(data.jam) : undefined,
        sesi: data.sesi ? String(data.sesi) : undefined,
        jenisUjian: String(data.jenisUjian || 'ASTS GANJIL'),
        ruangan: String(data.ruangan || ''),
        pengawas1: String(data.pengawas1 || ''),
        pengawas2: String(data.pengawas2 || '-'),
        kelas: String(data.kelas || ''),
        mapel: String(data.mapel || ''),
        namaSiswa: String(data.namaSiswa || ''),
        status,
        keterangan: String(data.keterangan || ''),
        kondisiUjian: data.kondisiUjian ? String(data.kondisiUjian) : undefined,
        catatanKejadian: data.catatanKejadian ? String(data.catatanKejadian) : undefined,
        gender: data.gender === 'Putra' ? 'Putra' : 'Putri',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'exam_logs');
  }

  const teacherAbsences: TeacherAbsenceLog[] = [];
  try {
    const taSnap = await getDocs(buildCollectionQuery('teacher_absences'));
    const validTAStatus = new Set(['Sakit', 'Izin', 'Dinas Luar', 'Tanpa Keterangan']);
    taSnap.forEach((d) => {
      const data = d.data();
      const tanggal = clampDateStr(data.tanggal || getLocalTodayDateStr());
      const rawStatus = String(data.status || 'Izin');
      const status = (validTAStatus.has(rawStatus) ? rawStatus : 'Izin') as TeacherAbsenceLog['status'];
      teacherAbsences.push({
        id: String(data.id || d.id),
        timestamp: formatFirestoreTimestamp(data.updatedAt || data.createdAt, tanggal),
        tanggal,
        namaGuru: String(data.namaGuru || ''),
        status,
        keterangan: String(data.keterangan || ''),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'teacher_absences');
  }

  return {
    students,
    teachers,
    rooms,
    ruanganUjian,
    examSchedules,
    examLogs,
    teacherAbsences,
    schedules,
    attendanceLogs,
    pembinaanRecords,
  };
}
