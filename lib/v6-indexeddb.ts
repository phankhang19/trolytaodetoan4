/**
 * Browser IndexedDB persistence for:
 * 1) Verified static V6 bank assets (keyed by manifest `bundleKey`, avoids redundant 27MB downloads)
 * 2) Per-owner V6 question/matrix anti-duplication usage history (30-day TTL, max 12 recent exams)
 * Falls back cleanly to in-memory storage when IndexedDB is unavailable (Node/SSR/private browsing).
 */
import type { V6UsageHistory } from './types';
import { mergeV6UsageHistory } from './v6-history';

const DB_NAME = 'toan4-v6-local-store';
const DB_VERSION = 1;
const BANK_STORE = 'bank_assets';
const USAGE_STORE = 'usage_history';
const ACTIVE_BUNDLE_KEY = 'active_bundle';
const USAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_STORED_EXAMS = 12;

export interface CachedBankBundle {
  key: string;
  bundleKey: string;
  engineRelease: string;
  bankSha256: string;
  bankText: string;
  profilesJson: unknown;
  officialSourcesJson: unknown;
  lessonCatalogJson: unknown;
  cachedAt: number;
}

export interface StoredOwnerUsageRecord {
  ownerId: string;
  updatedAt: string;
  expiresAt: number;
  mergedUsage?: V6UsageHistory;
  recentExams: Array<Record<string, unknown>>;
}

const memoryBankMap = new Map<string, CachedBankBundle>();
const memoryUsageMap = new Map<string, StoredOwnerUsageRecord>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BANK_STORE)) {
          db.createObjectStore(BANK_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(USAGE_STORE)) {
          db.createObjectStore(USAGE_STORE, { keyPath: 'ownerId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedBankBundle(expectedBundleKey: string): Promise<CachedBankBundle | null> {
  const mem = memoryBankMap.get(ACTIVE_BUNDLE_KEY);
  if (mem && mem.bundleKey === expectedBundleKey) {
    return mem;
  }

  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise<CachedBankBundle | null>((resolve) => {
      const tx = db.transaction(BANK_STORE, 'readonly');
      const store = tx.objectStore(BANK_STORE);
      const req = store.get(ACTIVE_BUNDLE_KEY);
      req.onsuccess = () => {
        const rec = req.result as CachedBankBundle | undefined;
        if (rec && rec.bundleKey === expectedBundleKey && typeof rec.bankText === 'string') {
          memoryBankMap.set(ACTIVE_BUNDLE_KEY, rec);
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function writeCachedBankBundle(bundle: Omit<CachedBankBundle, 'key' | 'cachedAt'>): Promise<void> {
  const record: CachedBankBundle = {
    ...bundle,
    key: ACTIVE_BUNDLE_KEY,
    cachedAt: Date.now()
  };
  memoryBankMap.set(ACTIVE_BUNDLE_KEY, record);

  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BANK_STORE, 'readwrite');
      tx.objectStore(BANK_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore storage quota errors cleanly
  } finally {
    db.close();
  }
}

export function clearMemoryBankCache(): void {
  memoryBankMap.clear();
}

export async function readOwnerV6Usage(ownerId: string): Promise<{
  mergedUsage?: V6UsageHistory;
  recentExams: Array<Record<string, unknown>>;
  updatedAt?: string;
}> {
  const safeOwner = ownerId || 'guest:default';
  const now = Date.now();
  const mem = memoryUsageMap.get(safeOwner);
  if (mem && mem.expiresAt > now) {
    return {
      mergedUsage: mem.mergedUsage,
      recentExams: mem.recentExams,
      updatedAt: mem.updatedAt
    };
  }

  const db = await openDb();
  if (!db) {
    return { recentExams: [] };
  }
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(USAGE_STORE, 'readonly');
      const req = tx.objectStore(USAGE_STORE).get(safeOwner);
      req.onsuccess = () => {
        const rec = req.result as StoredOwnerUsageRecord | undefined;
        if (!rec || rec.expiresAt <= now) {
          resolve({ recentExams: [] });
          return;
        }
        memoryUsageMap.set(safeOwner, rec);
        resolve({
          mergedUsage: rec.mergedUsage,
          recentExams: Array.isArray(rec.recentExams) ? rec.recentExams : [],
          updatedAt: rec.updatedAt
        });
      };
      req.onerror = () => resolve({ recentExams: [] });
    });
  } catch {
    return { recentExams: [] };
  } finally {
    db.close();
  }
}

export async function recordOwnerV6Usage(
  ownerId: string,
  compactExam: Record<string, unknown>,
  usage?: V6UsageHistory
): Promise<void> {
  const safeOwner = ownerId || 'guest:default';
  const existing = await readOwnerV6Usage(safeOwner);
  const examId = typeof compactExam.id === 'string' ? compactExam.id : '';
  const deduped = [
    compactExam,
    ...existing.recentExams.filter((x) => (examId ? x.id !== examId : true))
  ].slice(0, MAX_STORED_EXAMS);

  const mergedUsage = mergeV6UsageHistory(existing.mergedUsage, usage);
  const record: StoredOwnerUsageRecord = {
    ownerId: safeOwner,
    updatedAt: new Date().toISOString(),
    expiresAt: Date.now() + USAGE_TTL_MS,
    mergedUsage,
    recentExams: deduped
  };
  memoryUsageMap.set(safeOwner, record);

  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(USAGE_STORE, 'readwrite');
      tx.objectStore(USAGE_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore storage quota errors
  } finally {
    db.close();
  }
}
