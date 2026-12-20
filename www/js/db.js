/**
 * Lightweight IndexedDB wrapper with zero external libraries.
 *
 * Stores:
 * - progress: key = word id -> { id, seen, correct, wrong, weight, lastSeen }
 * - stats:    single record (id = 'main') -> { id, totals, currentStreak, bestStreak, playedDays }
 * - reports:  key = word id -> { id, note, date }
 * - learn:    single record (id = 'main') -> { id, currentWordId, filter, hideTranslation, learnedIds }
 *
 * Every function catches storage errors and falls back to an in-memory store
 * so the game continues running even if IndexedDB is blocked or fails.
 */

const DB_NAME = 'oxford5000_game';
const DB_VERSION = 2;
const STATS_ID = 'main';

export const STORES = {
  PROGRESS: 'progress',
  STATS: 'stats',
  REPORTS: 'reports',
  LEARN: 'learn',
};

/**
 * Creates a fresh default stats object.
 * @returns {{ id: string, totals: { seen: number, correct: number, wrong: number }, currentStreak: number, bestStreak: number, playedDays: string[] }}
 */
export function createDefaultStats() {
  return {
    id: STATS_ID,
    totals: {
      seen: 0,
      correct: 0,
      wrong: 0,
    },
    currentStreak: 0,
    bestStreak: 0,
    playedDays: [],
  };
}

/**
 * Creates a fresh default learning-progress object.
 * @returns {{ id: string, currentWordId: string|null, filter: string, hideTranslation: boolean, learnedIds: string[] }}
 */
export function createDefaultLearnState() {
  return {
    id: STATS_ID,
    currentWordId: null,
    filter: 'all',
    hideTranslation: false,
    learnedIds: [],
  };
}

// In-memory fallback used automatically whenever IndexedDB is unavailable or fails.
const memoryFallback = {
  progress: new Map(),
  stats: createDefaultStats(),
  reports: new Map(),
  learn: createDefaultLearnState(),
};

let dbPromise = null;
let warnedUnavailable = false;

/**
 * Opens (or reuses) the IndexedDB connection.
 * Resolves to null instead of rejecting if IndexedDB is unavailable.
 * @returns {Promise<IDBDatabase|null>}
 */
function openDB() {
  if (dbPromise) {
    return dbPromise;
  }

  if (typeof indexedDB === 'undefined') {
    if (!warnedUnavailable) {
      console.warn('IndexedDB is not available; using in-memory fallback.');
      warnedUnavailable = true;
    }
    return Promise.resolve(null);
  }

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORES.PROGRESS)) {
          db.createObjectStore(STORES.PROGRESS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.STATS)) {
          db.createObjectStore(STORES.STATS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.REPORTS)) {
          db.createObjectStore(STORES.REPORTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.LEARN)) {
          db.createObjectStore(STORES.LEARN, { keyPath: 'id' });
        }
      };

      request.onsuccess = (event) => {
        const db = event.target.result;
        // Reset cached connection if the browser closes or upgrades the DB.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        console.warn('Failed to open IndexedDB:', request.error);
        dbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        console.warn('IndexedDB open request was blocked.');
        dbPromise = null;
        resolve(null);
      };
    } catch (err) {
      console.warn('IndexedDB open threw an error:', err);
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

/**
 * Runs a single-store IndexedDB request safely.
 * Returns `{ ok: true, value }` on success, or `{ ok: false, value: null }` on failure.
 *
 * @template T
 * @param {string} storeName
 * @param {'readonly'|'readwrite'} mode
 * @param {(store: IDBObjectStore) => IDBRequest<T>} makeRequest
 * @returns {Promise<{ ok: boolean, value: T|null }>}
 */
async function runRequest(storeName, mode, makeRequest) {
  try {
    const db = await openDB();
    if (!db) {
      return { ok: false, value: null };
    }

    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = makeRequest(store);

        let result = null;
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => {
          console.warn(`IndexedDB request error on "${storeName}":`, req.error);
        };

        tx.oncomplete = () => resolve({ ok: true, value: result });
        tx.onerror = () => {
          console.warn(`IndexedDB transaction error on "${storeName}":`, tx.error);
          resolve({ ok: false, value: null });
        };
        tx.onabort = () => {
          console.warn(`IndexedDB transaction aborted on "${storeName}":`, tx.error);
          resolve({ ok: false, value: null });
        };
      } catch (err) {
        console.warn(`IndexedDB transaction threw on "${storeName}":`, err);
        resolve({ ok: false, value: null });
      }
    });
  } catch (err) {
    console.warn(`Unexpected storage error on "${storeName}":`, err);
    return { ok: false, value: null };
  }
}

/**
 * Returns true if IndexedDB is usable in this environment.
 * @returns {Promise<boolean>}
 */
export async function isStorageAvailable() {
  const db = await openDB();
  return db !== null;
}

/**
 * Fetches one word's progress record by ID, or null if unseen.
 * @param {string} id
 * @returns {Promise<{ id: string, seen: number, correct: number, wrong: number, weight: number, lastSeen: string }|null>}
 */
export async function getProgress(id) {
  if (!id) return null;
  const { ok, value } = await runRequest(STORES.PROGRESS, 'readonly', (store) => store.get(id));
  if (ok) {
    return value || null;
  }
  return memoryFallback.progress.get(id) || null;
}

/**
 * Fetches all word progress records as a plain dictionary `{ [wordId]: record }`.
 * @returns {Promise<Record<string, object>>}
 */
export async function getAllProgress() {
  const { ok, value } = await runRequest(STORES.PROGRESS, 'readonly', (store) => store.getAll());
  if (ok && Array.isArray(value)) {
    const map = {};
    for (const record of value) {
      if (record && record.id) {
        map[record.id] = record;
      }
    }
    return map;
  }
  return Object.fromEntries(memoryFallback.progress.entries());
}

/**
 * Saves or updates a word's progress record.
 * Always updates the in-memory fallback too if IndexedDB fails.
 * @param {{ id: string, seen: number, correct: number, wrong: number, weight: number, lastSeen: string }} record
 * @returns {Promise<boolean>} true if saved to IndexedDB, false if only saved in memory
 */
export async function saveProgress(record) {
  if (!record || !record.id) return false;
  memoryFallback.progress.set(record.id, { ...record });
  const { ok } = await runRequest(STORES.PROGRESS, 'readwrite', (store) => store.put(record));
  return ok;
}

/**
 * Fetches the single stats record, returning defaults if none exists yet.
 * @returns {Promise<ReturnType<createDefaultStats>>}
 */
export async function getStats() {
  const { ok, value } = await runRequest(STORES.STATS, 'readonly', (store) => store.get(STATS_ID));
  if (ok) {
    if (!value) {
      return createDefaultStats();
    }
    // Merge with defaults so missing fields never break callers.
    const defaults = createDefaultStats();
    return {
      ...defaults,
      ...value,
      totals: {
        ...defaults.totals,
        ...(value.totals || {}),
      },
      playedDays: Array.isArray(value.playedDays) ? value.playedDays : [],
    };
  }
  return structuredClone(memoryFallback.stats);
}

/**
 * Saves the single stats record.
 * @param {object} stats
 * @returns {Promise<boolean>}
 */
export async function saveStats(stats) {
  if (!stats || typeof stats !== 'object') return false;
  const record = {
    ...createDefaultStats(),
    ...stats,
    id: STATS_ID,
  };
  memoryFallback.stats = structuredClone(record);
  const { ok } = await runRequest(STORES.STATS, 'readwrite', (store) => store.put(record));
  return ok;
}

/**
 * Saves a flagged-word report `{ id, note, date }`.
 * @param {string} id Word ID
 * @param {string} [note=''] Optional note from user
 * @returns {Promise<boolean>}
 */
export async function addReport(id, note = '') {
  if (!id) return false;
  const record = {
    id,
    note: String(note || ''),
    date: new Date().toISOString().slice(0, 10),
  };
  memoryFallback.reports.set(id, { ...record });
  const { ok } = await runRequest(STORES.REPORTS, 'readwrite', (store) => store.put(record));
  return ok;
}

/**
 * Fetches all word reports as an array.
 * @returns {Promise<Array<{ id: string, note: string, date: string }>>}
 */
export async function getAllReports() {
  const { ok, value } = await runRequest(STORES.REPORTS, 'readonly', (store) => store.getAll());
  if (ok && Array.isArray(value)) {
    return value;
  }
  return Array.from(memoryFallback.reports.values());
}

/**
 * Fetches the learning-progress record (resume word, filter, and studied IDs).
 * @returns {Promise<ReturnType<createDefaultLearnState>>}
 */
export async function getLearnState() {
  const { ok, value } = await runRequest(STORES.LEARN, 'readonly', (store) => store.get(STATS_ID));
  if (ok) {
    if (!value) {
      return createDefaultLearnState();
    }
    const defaults = createDefaultLearnState();
    return {
      ...defaults,
      ...value,
      learnedIds: Array.isArray(value.learnedIds) ? value.learnedIds : [],
    };
  }
  return structuredClone(memoryFallback.learn);
}

/**
 * Saves the learning-progress record.
 * @param {object} learnState
 * @returns {Promise<boolean>}
 */
export async function saveLearnState(learnState) {
  if (!learnState || typeof learnState !== 'object') return false;
  const record = {
    ...createDefaultLearnState(),
    ...learnState,
    id: STATS_ID,
    learnedIds: Array.isArray(learnState.learnedIds) ? [...learnState.learnedIds] : [],
  };
  memoryFallback.learn = structuredClone(record);
  const { ok } = await runRequest(STORES.LEARN, 'readwrite', (store) => store.put(record));
  return ok;
}

/**
 * Exports all stored data in a single JSON-friendly object (for backup).
 * @returns {Promise<{ version: number, exportedAt: string, progress: object[], stats: object, reports: object[], learn: object }>}
 */
export async function exportAllData() {
  const [progressMap, stats, reports, learn] = await Promise.all([
    getAllProgress(),
    getStats(),
    getAllReports(),
    getLearnState(),
  ]);

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    progress: Object.values(progressMap),
    stats,
    reports,
    learn,
  };
}

/**
 * Replaces all stores with validated backup data in a single transaction.
 * @param {{ progress: object[], stats: object, reports: object[], learn?: object }} data
 * @returns {Promise<boolean>}
 */
export async function importAllData(data) {
  if (!data || typeof data !== 'object') return false;

  const progressList = Array.isArray(data.progress) ? data.progress : [];
  const reportsList = Array.isArray(data.reports) ? data.reports : [];
  const statsRecord = {
    ...createDefaultStats(),
    ...(data.stats || {}),
    id: STATS_ID,
  };
  const learnRecord = {
    ...createDefaultLearnState(),
    ...(data.learn || {}),
    id: STATS_ID,
    learnedIds: Array.isArray(data.learn?.learnedIds) ? [...data.learn.learnedIds] : [],
  };

  // Update in-memory fallback first so even if IndexedDB fails, session state stays consistent.
  memoryFallback.progress.clear();
  for (const item of progressList) {
    if (item && item.id) memoryFallback.progress.set(item.id, { ...item });
  }
  memoryFallback.stats = structuredClone(statsRecord);
  memoryFallback.reports.clear();
  for (const item of reportsList) {
    if (item && item.id) memoryFallback.reports.set(item.id, { ...item });
  }
  memoryFallback.learn = structuredClone(learnRecord);

  try {
    const db = await openDB();
    if (!db) return false;

    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(
          [STORES.PROGRESS, STORES.STATS, STORES.REPORTS, STORES.LEARN],
          'readwrite'
        );
        const progressStore = tx.objectStore(STORES.PROGRESS);
        const statsStore = tx.objectStore(STORES.STATS);
        const reportsStore = tx.objectStore(STORES.REPORTS);
        const learnStore = tx.objectStore(STORES.LEARN);

        progressStore.clear();
        for (const item of progressList) {
          if (item && item.id) progressStore.put(item);
        }

        statsStore.clear();
        statsStore.put(statsRecord);

        reportsStore.clear();
        for (const item of reportsList) {
          if (item && item.id) reportsStore.put(item);
        }

        learnStore.clear();
        learnStore.put(learnRecord);

        tx.oncomplete = () => resolve(true);
        tx.onerror = () => {
          console.warn('IndexedDB import failed:', tx.error);
          resolve(false);
        };
        tx.onabort = () => {
          console.warn('IndexedDB import aborted:', tx.error);
          resolve(false);
        };
      } catch (err) {
        console.warn('IndexedDB import threw an error:', err);
        resolve(false);
      }
    });
  } catch (err) {
    console.warn('Unexpected error during importAllData:', err);
    return false;
  }
}
