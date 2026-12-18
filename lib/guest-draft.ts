/**
 * Only the active guest document is retained locally for crash recovery.
 * This is NOT a saved-exam library and is never sent to Firestore.
 * IndexedDB is origin/device scoped and is not encrypted; do not use with sensitive student data.
 */
import type { MathExam } from './types';
import { guestUid } from './guest-session';

export const GUEST_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const GUEST_DRAFT_MAX_BYTES = 3_500_000;
const DB_NAME = 'toan4_guest_working_draft_v1';
const STORE = 'working_draft';
const queuedActions = new Map<string, Promise<void>>();

/** Run draft mutations in caller order, even when IndexedDB opens at different speeds. */
function enqueueDraftMutation(owner: string, action: () => Promise<void>): Promise<void> {
  const previous = queuedActions.get(owner) || Promise.resolve();
  const current = previous.catch(() => {}).then(action);
  queuedActions.set(owner, current);
  void current.finally(() => { if (queuedActions.get(owner) === current) queuedActions.delete(owner); }).catch(() => {});
  return current;
}


export interface GuestDraftRecord {
  owner: string;
  updatedAt: string;
  exam: MathExam;
}

function openGuestDraftDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Trình duyệt không hỗ trợ IndexedDB.'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onerror = () => reject(req.error || new Error('Không mở được nơi lưu bản nháp.'));
    req.onsuccess = () => resolve(req.result);
  });
}

async function operate<T>(owner: string, mode: IDBTransactionMode, action: (store: IDBObjectStore, resolve: (value: T) => void, reject: (error: unknown) => void) => void): Promise<T> {
  if (!guestUid(owner)) throw new Error('Phiên khách không hợp lệ.');
  const db = await openGuestDraftDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    let result: T;
    let prepared = false;
    tx.oncomplete = () => { db.close(); if (prepared) resolve(result); else reject(new Error('Chưa hoàn thành lưu bản nháp.')); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error('Không truy cập được bản nháp.')); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error('Thao tác lưu bị hủy.')); };
    action(tx.objectStore(STORE), value => { result = value; prepared = true; }, reject);
  });
}

function hasGuestDraftContent(exam: MathExam | undefined): boolean {
  if (!exam) return false;
  return Boolean(
    exam.questions?.length ||
      exam.matrix?.length ||
      (exam.conversationHistory && exam.conversationHistory.length > 1) ||
      exam.config?.learningScope
  );
}

export async function readGuestDraft(owner: string): Promise<GuestDraftRecord | null> {
  const record = await operate<GuestDraftRecord | null>(owner, 'readonly', (store, done, fail) => {
    const req = store.get(owner);
    req.onsuccess = () => done(req.result || null);
    req.onerror = () => fail(req.error);
  });
  if (!record) return null;
  const time = Date.parse(record.updatedAt || '');
  if (record.owner !== owner || record.exam?.userId !== owner ||
      !Number.isFinite(time) || time < Date.now() - GUEST_DRAFT_TTL_MS || time > Date.now() + 60_000 ||
      !Array.isArray(record.exam.questions) || !hasGuestDraftContent(record.exam)) {
    await clearGuestDraft(owner);
    return null;
  }
  return record;
}

export async function writeGuestDraft(owner: string, exam: MathExam): Promise<void> {
  if (exam.userId !== owner || !guestUid(owner)) throw new Error('Không thể lưu đề của phiên khác.');
  if (!hasGuestDraftContent(exam)) return;
  // Keep one document only. No archives, personal account or provider credentials.
  const workingExam: MathExam = {
    ...exam,
    userId: owner,
    isGuestTrial: true,
    syncPending: false,
    versionHistory: [],
    conversationHistory: exam.conversationHistory?.slice(-50)
  };
  const record: GuestDraftRecord = { owner, updatedAt: new Date().toISOString(), exam: workingExam };
  const text = JSON.stringify(record);
  if (new Blob([text]).size > GUEST_DRAFT_MAX_BYTES) {
    throw new Error('Đề đang làm vượt giới hạn lưu tạm trên thiết bị. Thầy/Cô hãy xuất Word/PDF.');
  }
  await enqueueDraftMutation(owner, () => operate<void>(owner, 'readwrite', (store, done, fail) => {
    const req = store.put(record, owner);
    req.onsuccess = () => done(undefined);
    req.onerror = () => fail(req.error);
  }));
}

export async function clearGuestDraft(owner: string): Promise<void> {
  await enqueueDraftMutation(owner, () => operate<void>(owner, 'readwrite', (store, done, fail) => {
    const req = store.delete(owner);
    req.onsuccess = () => done(undefined);
    req.onerror = () => fail(req.error);
  }));
}
