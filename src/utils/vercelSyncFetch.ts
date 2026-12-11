import {
  getLocalMirrorSnapshot,
  getMirrorCounts,
  isServerBehindMirror,
  mergeIntoLocalMirror,
  parseServerCountsHeader,
  patchLocalMirrorCollection,
} from './sessionPersistence';

let installed = false;
let nativeFetchRef: typeof window.fetch | null = null;
let rehydratePromise: Promise<boolean> | null = null;
let lastRehydrateAt = 0;

function extractPathname(input: RequestInfo | URL): string | null {
  try {
    if (typeof input === 'string') {
      if (input.startsWith('/api/')) return input.split('?')[0];
      if (input.startsWith(window.location.origin + '/api/')) {
        return new URL(input).pathname;
      }
      return null;
    }
    if (input instanceof URL) {
      return input.origin === window.location.origin && input.pathname.startsWith('/api/')
        ? input.pathname
        : null;
    }
    if (typeof Request !== 'undefined' && input instanceof Request) {
      const u = new URL(input.url, window.location.origin);
      return u.origin === window.location.origin && u.pathname.startsWith('/api/')
        ? u.pathname
        : null;
    }
  } catch {
    return null;
  }
  return null;
}

function getMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== 'undefined' && input instanceof Request && input.method) {
    return input.method.toUpperCase();
  }
  return 'GET';
}

async function hydrateStaleServerContainer(): Promise<boolean> {
  if (!nativeFetchRef) return false;
  if (rehydratePromise) return rehydratePromise;
  // Throttle bursts so parallel GETs share one hydration call
  const mirrorSnap = getLocalMirrorSnapshot();
  if (!mirrorSnap) return false;

  rehydratePromise = (async () => {
    try {
      const res = await nativeFetchRef!('/api/system/restore-snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: mirrorSnap, mode: 'merge' }),
      });
      lastRehydrateAt = Date.now();
      return res.ok;
    } catch {
      return false;
    } finally {
      rehydratePromise = null;
    }
  })();

  return rehydratePromise;
}

/**
 * Inspects JSON responses from mutating API calls (POST/PUT/DELETE) and atomically
 * updates the local browser mirror right away using the exact post-write data returned
 * by the container that handled the write — preventing Vercel multi-instance loss.
 */
async function captureMutationIntoMirror(pathname: string, method: string, response: Response): Promise<void> {
  if (!response.ok) return;
  if (pathname === '/api/system/reset-empty' || pathname === '/api/system/restore-snapshot') return;
  if (pathname.startsWith('/api/auth/') || pathname.startsWith('/api/guru/verify')) return;

  try {
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return;
    const data = (await response.clone().json()) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return;

    const isDelete = method === 'DELETE';

    if (Array.isArray(data.ruanganUjian)) {
      // Only replace on DELETE or PUT (rename); POST on a cold container must merge non-destructively
      patchLocalMirrorCollection('ruanganUjian', data.ruanganUjian, isDelete || method === 'PUT');
    }
    if (Array.isArray(data.examSchedules)) {
      patchLocalMirrorCollection('examSchedules', data.examSchedules, isDelete);
    }
    if (Array.isArray(data.examLogs)) {
      // NEVER replace on POST /api/ujian/simpan — a cold Vercel container only returns its own rows!
      patchLocalMirrorCollection('examLogs', data.examLogs, isDelete);
    }
    if (Array.isArray(data.teachers)) {
      patchLocalMirrorCollection('teachers', data.teachers, isDelete);
    }
    if (Array.isArray(data.schedules)) {
      patchLocalMirrorCollection('schedules', data.schedules, isDelete);
    }
    if (data.schedule && typeof data.schedule === 'object') {
      mergeIntoLocalMirror({ schedules: [data.schedule] });
    }
    if (Array.isArray(data.attendanceLogs)) {
      mergeIntoLocalMirror({ attendanceLogs: data.attendanceLogs });
    }
    if (Array.isArray(data.teacherAbsences)) {
      mergeIntoLocalMirror({ teacherAbsences: data.teacherAbsences });
    }
    if (Array.isArray(data.pembinaanRecords)) {
      mergeIntoLocalMirror({ pembinaanRecords: data.pembinaanRecords });
    }
    if (pathname.startsWith('/api/pembinaan') && data.record && typeof data.record === 'object') {
      mergeIntoLocalMirror({ pembinaanRecords: [data.record] });
    }
    if (data.state && typeof data.state === 'object') {
      const st = data.state as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      if (Array.isArray(st.bookings)) patch.labkomBookings = st.bookings;
      if (Array.isArray(st.fixedSchedules)) patch.labkomFixedSchedules = st.fixedSchedules;
      if (Array.isArray(st.plotings)) patch.labkomPlotings = st.plotings;
      if (Array.isArray(st.masters)) patch.labkomMasters = st.masters;
      if (Object.keys(patch).length > 0) {
        mergeIntoLocalMirror(patch, {
          replaceCollections: isDelete ? Object.keys(patch) : undefined,
        });
      }
    }
  } catch {
    // Non-blocking
  }
}

/**
 * Installs a transparent fetch guard for `/api/*` calls that defeats Vercel serverless
 * cold-start and multi-container split-brain:
 * 1. Whenever any GET /api/* hits a cold/stale container whose X-Pintar-Counts header
 *    shows fewer records than the browser's authoritative mirror, it auto-hydrates that
 *    container via /api/system/restore-snapshot and retries the GET once seamlessly.
 * 2. Whenever any POST/PUT/DELETE succeeds, it immediately captures returned collections
 *    into the local mirror non-destructively and hydrates the container if it was cold.
 */
export function installVercelSyncFetch(): void {
  if (typeof window === 'undefined' || installed) return;
  installed = true;
  if (typeof window.fetch !== 'function') return;

  nativeFetchRef = window.fetch.bind(window);
  const origFetch = nativeFetchRef;

  const wrappedFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const pathname = extractPathname(input);
    if (!pathname) {
      return origFetch(input, init);
    }

    const method = getMethod(input, init);

    // Never intercept restore-snapshot or reset-empty itself
    if (pathname === '/api/system/restore-snapshot' || pathname === '/api/system/reset-empty') {
      return origFetch(input, init);
    }

    const response = await origFetch(input, init);

    // After any write, capture exact authoritative arrays from this same container
    if (method !== 'GET' && method !== 'HEAD') {
      await captureMutationIntoMirror(pathname, method, response);
      // If the container that handled this POST was cold/behind our mirror, push the full merged mirror back
      if (response.ok && method === 'POST') {
        const postServerCounts = parseServerCountsHeader(response.headers.get('X-Pintar-Counts'));
        const updatedMirrorCounts = getMirrorCounts();
        if (postServerCounts && updatedMirrorCounts && isServerBehindMirror(postServerCounts, updatedMirrorCounts)) {
          hydrateStaleServerContainer().catch(() => {});
        }
      }
      return response;
    }

    // For GET requests: check if the serverless container that answered is behind our authoritative mirror
    const serverCounts = parseServerCountsHeader(response.headers.get('X-Pintar-Counts'));
    const mirrorCounts = getMirrorCounts();
    if (serverCounts && mirrorCounts && isServerBehindMirror(serverCounts, mirrorCounts)) {
      const recentlyHydrated = Date.now() - lastRehydrateAt < 400;
      if (!recentlyHydrated || rehydratePromise) {
        const hydrated = await hydrateStaleServerContainer();
        if (hydrated) {
          // Retry the GET once now that the container has been hydrated
          return origFetch(input, init);
        }
      }
    }

    return response;
  }) as typeof window.fetch;

  // Safely override window.fetch even when defined via a getter-only descriptor
  try {
    const desc =
      Object.getOwnPropertyDescriptor(window, 'fetch') ||
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(window), 'fetch');
    if (!desc || desc.configurable !== false) {
      Object.defineProperty(window, 'fetch', {
        value: wrappedFetch,
        writable: true,
        configurable: true,
      });
      return;
    }
    if (desc.writable || typeof desc.set === 'function') {
      window.fetch = wrappedFetch;
    }
  } catch {
    // Environment locks window.fetch (non-configurable getter-only); App-level mirror & Firebase sync still operate normally.
  }
}
