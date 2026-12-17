/** A circuit breaker for optional cloud storage, not for authentication or exam validation.
 * A quota error must not cause repeated billed reads or make local workflows wait.
 */
export function isFirestoreQuotaError(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown; status?: unknown } | undefined;
  return Number(e?.status) === 429 || /resource[-_ ]exhausted|quota|too many requests|\b429\b/i.test(`${e?.code ?? ''} ${e?.message ?? error ?? ''}`);
}
export function isFirestoreTransientError(error: unknown): boolean {
  const e = error as { code?: unknown; name?: unknown; message?: unknown; status?: unknown } | undefined;
  return isFirestoreQuotaError(error) || [408, 500, 502, 503, 504].includes(Number(e?.status)) || /unavailable|deadline.exceeded|offline|network|timeout|aborterror|timeouterror/i.test(`${e?.code ?? ''} ${e?.name ?? ''} ${e?.message ?? error ?? ''}`);
}
export class FirestoreBudget {
  private until = 0;
  constructor(private readonly clock = () => Date.now(), private readonly quotaPause = 5 * 60_000, private readonly transientPause = 10_000) {}
  get blockedUntil(): number { return this.until; }
  get blocked(): boolean { return this.clock() < this.until; }
  recordFailure(error: unknown): void {
    if (!isFirestoreTransientError(error)) return;
    this.until = Math.max(this.until, this.clock() + (isFirestoreQuotaError(error) ? this.quotaPause : this.transientPause));
  }
  assertAvailable(): void {
    if (this.blocked) throw Object.assign(new Error('Firestore đang tạm dừng đồng bộ để bảo vệ hạn mức; dữ liệu cục bộ vẫn dùng được.'), { code: 'firestore-sync-paused' });
  }
  async run<T>(work: () => Promise<T>, timeoutMs = 3500): Promise<T> {
    this.assertAvailable();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([Promise.resolve().then(work), new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('Firestore sync timeout'), { code: 'deadline-exceeded' })), timeoutMs);
      })]);
    } catch (error) { this.recordFailure(error); throw error; }
    finally { if (timer !== undefined) clearTimeout(timer); }
  }
}
export const clientFirestoreBudget = new FirestoreBudget();
export const serverFirestoreBudget = new FirestoreBudget();
export function cloudOperation<T>(work: () => Promise<T>, timeoutMs = 3500): Promise<T> {
  return clientFirestoreBudget.run(work, timeoutMs);
}
/** Server REST requests can actually be aborted. SDK writes may finish after a
 * timeout; callers must keep pending data and use idempotent writes/conflict checks. */
export async function firestoreRest(url: string, init: RequestInit = {}, timeoutMs = 3500): Promise<Response> {
  serverFirestoreBudget.assertAvailable();
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) serverFirestoreBudget.recordFailure({status: response.status, message: `Firestore HTTP ${response.status}`});
    return response;
  } catch (error) { serverFirestoreBudget.recordFailure(error); throw error; }
}
