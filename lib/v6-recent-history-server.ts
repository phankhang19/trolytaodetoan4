/** Server-only, bounded recent-history cache. Call only with a verified Google UID.
 * Firestore stays authoritative for cloud history; this cache is a recovery aid,
 * not proof that remote history is complete. No token, answer key or disk storage.
 */
import { compactExamHistory, mergeV6UsageHistory } from './v6-history';
import type { MathExam } from './types';

type Entry = ReturnType<typeof compactExamHistory>;
const CACHE_TTL_MS = 30 * 60 * 1000;
const HISTORY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_USERS = 80;
const MAX_EXAMS = 20;
const cache = new Map<string, { touchedAt: number; entries: Entry[] }>();

export function recentKnownV6History(uid: string): Entry[] {
  const hit = cache.get(uid);
  if (!uid || !hit) return [];
  if (Date.now() - hit.touchedAt > CACHE_TTL_MS) {
    cache.delete(uid);
    return [];
  }
  const cutoff=Date.now()-HISTORY_WINDOW_MS;
  return hit.entries.filter(ex=>{const t=Date.parse(String(ex.updatedAt||''));return Number.isFinite(t)&&t>=cutoff;}).slice(0,MAX_EXAMS);
}

export function rememberV6History(uid: string, exams: readonly unknown[]): void {
  if (!uid) return;
  const byId = new Map(recentKnownV6History(uid).map(ex => [ex.id, ex]));
  for (const item of exams) {
    if (!item || typeof item !== 'object') continue;
    const ex = item as MathExam;
    if (!ex.id || (ex.userId && ex.userId !== uid) || !Array.isArray(ex.questions)) continue;
    if (!ex.questions.length && !ex.v6UsageHistory && !Object.values(ex.examCodes || {}).some(v => v.questions?.length)) continue;
    // A malformed legacy record must not break a successful generation.
    try {
      const next = compactExamHistory(ex);
      const prev = byId.get(ex.id);
      if (!prev) byId.set(ex.id, next);
      else {
        if (JSON.stringify(prev)===JSON.stringify(next)) continue;
        const newest = String(next.updatedAt || '') >= String(prev.updatedAt || '') ? next : prev;
        const older = newest === next ? prev : next;
        // Preserve identities from previous versions and codes even if the same
        // saved exam was regenerated or edited before its cloud write completed.
        byId.set(ex.id, {
          ...newest,
          v6UsageHistory: mergeV6UsageHistory(prev.v6UsageHistory, next.v6UsageHistory),
          versionHistory: [...new Map([...newest.versionHistory, ...older.versionHistory,
            { versionId: `recovery-${older.updatedAt || 'unknown'}`, questions: [...older.questions, ...older.examCodes.flatMap(v => v.questions)], matrixSpecificationTable: older.matrixSpecificationTable }].map(v=>[JSON.stringify(v),v])).values()].slice(-40)
        });
      }
    } catch { /* Other usable history records remain available. */ }
  }
  const cutoff=Date.now()-HISTORY_WINDOW_MS;
  const entries = [...byId.values()].filter(ex=>{const t=Date.parse(String(ex.updatedAt||''));return Number.isFinite(t)&&t>=cutoff;}).sort((a,b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0,MAX_EXAMS);
  cache.delete(uid);
  cache.set(uid, { touchedAt: Date.now(), entries });
  for (const [key,value] of cache) if (Date.now()-value.touchedAt>CACHE_TTL_MS) cache.delete(key);
  while (cache.size > MAX_USERS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export const V6_HISTORY_RECOVERY_NOTICE = 'Đã kiểm tra chống trùng theo lịch sử hiện có của tài khoản và các đề vừa tạo. Chưa đối chiếu được toàn bộ kho đề trên đám mây; trạng thái đồng bộ sẽ được cập nhật khi kết nối Firestore khôi phục.';
