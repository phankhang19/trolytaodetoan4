/**
 * Browser-side V6 engine orchestrator:
 * - Runs authentic V6 planning, specification audit, exam generation, multi-code equivalence,
 *   single-question revision, and whole-exam audit inside a dedicated Web Worker.
 * - Falls back cleanly to in-process V6 execution when Web Worker is unavailable (e.g. Node/Vitest).
 * - Merges persistent IndexedDB anti-duplication usage history with session exams.
 */
import type { ExamConfig, MathExam, MatrixRow, MatrixSlotSpec, QuestionItem } from './types';
import { V6ApiError, type V6ApiErrorCode, isAbortError } from './api-url';
import { V6_ENGINE_RELEASE } from './v6-periodic-policy.mjs';
import { compactExamHistory, mergeV6UsageHistory, recentExamHistory } from './v6-history';
import { readOwnerV6Usage, recordOwnerV6Usage, clearMemoryBankCache } from './v6-indexeddb';
import { resolveStaticV6BaseUrl, loadVerifiedV6StaticData } from './v6-static-loader';
import type { WorkerRequestMessage, WorkerResponseMessage, SerializedWorkerError } from './v6-worker';

export type BrowserV6EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface BrowserV6StateSnapshot {
  status: BrowserV6EngineStatus;
  message?: string;
  source?: 'indexeddb' | 'network';
  questionCount?: number;
  profileCount?: number;
  errorMessage?: string;
}

export interface V6PlanResult {
  status: 'feasible';
  config: ExamConfig;
  matrix: MatrixRow[];
  engineRelease: string;
  warnings?: string[];
  matrixFingerprint?: string;
  repairedDraft?: boolean;
  historyPending?: boolean;
}

let stateSnapshot: BrowserV6StateSnapshot = { status: 'idle' };
const stateListeners = new Set<(state: BrowserV6StateSnapshot) => void>();

function updateState(next: BrowserV6StateSnapshot) {
  stateSnapshot = next;
  for (const listener of stateListeners) {
    try {
      listener(stateSnapshot);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getBrowserV6State(): BrowserV6StateSnapshot {
  return stateSnapshot;
}

export function subscribeBrowserV6State(listener: (state: BrowserV6StateSnapshot) => void): () => void {
  stateListeners.add(listener);
  listener(stateSnapshot);
  return () => {
    stateListeners.delete(listener);
  };
}

let workerInstance: Worker | null = null;
let requestCounter = 0;
const pendingRequests = new Map<
  string,
  {
    resolve: (data: unknown) => void;
    reject: (err: unknown) => void;
    onProgress?: (message: string) => void;
  }
>();

function reconstructError(err: SerializedWorkerError | undefined): V6ApiError {
  const rawCode = err?.code || 'MATRIX_VALIDATION_FAILED';
  const mappedCode: V6ApiErrorCode =
    rawCode === 'PERIODIC_STRUCTURE_INVALID' ||
    rawCode === 'NO_FEASIBLE_COMBINATION' ||
    rawCode === 'EMPTY_SLOT_POOL' ||
    rawCode === 'SEARCH_LIMIT' ||
    rawCode === 'MATRIX_INFEASIBLE'
      ? 'MATRIX_INFEASIBLE'
      : rawCode === 'NETWORK_ERROR' ||
          rawCode === 'REQUEST_TIMEOUT' ||
          rawCode === 'API_ENDPOINT_NOT_FOUND' ||
          rawCode === 'INVALID_API_RESPONSE' ||
          rawCode === 'API_CONTRACT_INVALID' ||
          rawCode === 'BANK_NOT_READY' ||
          rawCode === 'ENGINE_VERSION_MISMATCH' ||
          rawCode === 'MATRIX_VALIDATION_FAILED'
        ? (rawCode as V6ApiErrorCode)
        : 'MATRIX_VALIDATION_FAILED';

  return new V6ApiError(mappedCode, err?.message || 'Chưa thực hiện được tác vụ V6 trên trình duyệt.', {
    status: err?.status,
    retryable: Boolean(err?.retryable),
    details: err?.details,
    serverEngineRelease: err?.serverEngineRelease
  });
}

function getWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;

  const w = new Worker(new URL('./v6-worker.ts', import.meta.url), { type: 'module' });
  w.addEventListener('message', (event: MessageEvent<WorkerResponseMessage>) => {
    const msg = event.data;
    if (!msg || !msg.id) return;
    const entry = pendingRequests.get(msg.id);
    if (!entry) return;
    if (msg.kind === 'progress') {
      if (msg.message) {
        updateState({
          ...stateSnapshot,
          status: stateSnapshot.status === 'ready' ? 'ready' : 'loading',
          message: msg.message
        });
        entry.onProgress?.(msg.message);
      }
      return;
    }
    pendingRequests.delete(msg.id);
    if (msg.kind === 'result') {
      entry.resolve(msg.data);
    } else {
      entry.reject(reconstructError(msg.error));
    }
  });
  w.addEventListener('error', (err) => {
    const message = err?.message || 'Web Worker V6 gặp lỗi khởi chạy.';
    for (const [id, entry] of pendingRequests.entries()) {
      pendingRequests.delete(id);
      entry.reject(new V6ApiError('BANK_NOT_READY', message, { retryable: true }));
    }
    workerInstance = null;
    updateState({ status: 'error', errorMessage: message });
  });
  workerInstance = w;
  return workerInstance;
}

let fallbackInitPromise: Promise<void> | null = null;
async function invokeDirectFallback(
  action: WorkerRequestMessage['action'],
  payload: Record<string, unknown>,
  options: { baseOriginUrl?: string; forceReload?: boolean; onProgress?: (msg: string) => void } = {}
): Promise<unknown> {
  const appBridge = await import('./v6-engine/app-bridge.mjs');
  const core = await import('./v6-core-operations');

  if (options.forceReload) {
    fallbackInitPromise = null;
    appBridge.resetRuntimeBank();
  }
  if (!appBridge.isBrowserV6RuntimeReady()) {
    if (!fallbackInitPromise) {
      fallbackInitPromise = (async () => {
        let staticData: Awaited<ReturnType<typeof loadVerifiedV6StaticData>> | null =
          await loadVerifiedV6StaticData({
            baseOriginUrl: options.baseOriginUrl,
            forceReload: options.forceReload,
            onProgress: options.onProgress
          });
        appBridge.initBrowserV6Runtime({
          bankText: staticData.bankText,
          bankSha256: staticData.bankSha256,
          preverifiedBankSha256: staticData.preverifiedBankSha256,
          profilesJson: staticData.profilesJson,
          officialSourcesJson: staticData.officialSourcesJson,
          lessonCatalogJson: staticData.lessonCatalogJson
        });
        staticData = null;
        clearMemoryBankCache();
      })().catch((e) => {
        fallbackInitPromise = null;
        throw e;
      });
    }
    await fallbackInitPromise;
  }

  const randomUuid = () =>
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const deps = { bridge: appBridge, randomUuid };

  if (action === 'warmup') {
    const bank = appBridge.getRuntimeBank();
    return {
      ready: true,
      engineRelease: V6_ENGINE_RELEASE,
      questionCount: bank.coreQuestions?.length || 0,
      profileCount: bank.profiles?.length || 0,
      source: 'network'
    };
  }
  if (action === 'plan') {
    return core.preflightV6Core(
      deps,
      payload.config as ExamConfig,
      payload.matrix as MatrixRow[] | undefined,
      payload.solve !== false,
      (payload.historyExams as Array<Record<string, unknown>>) || [],
      (payload.history as QuestionItem[]) || [],
      { repairDraft: payload.repairDraft === true }
    );
  }
  if (action === 'generate') {
    return core.generateV6DraftCore(deps, payload as Parameters<typeof core.generateV6DraftCore>[1]);
  }
  if (action === 'revise_matrix') {
    return core.reviseV6MatrixCore(deps, payload as Parameters<typeof core.reviseV6MatrixCore>[1]);
  }
  if (action === 'revision_options') {
    return core.listV6QuestionRevisionOptionsCore(
      deps,
      payload as Parameters<typeof core.listV6QuestionRevisionOptionsCore>[1]
    );
  }
  if (action === 'preview_question_revision') {
    return core.previewV6QuestionRevisionCore(
      deps,
      payload as Parameters<typeof core.previewV6QuestionRevisionCore>[1]
    );
  }
  throw new V6ApiError('API_CONTRACT_INVALID', `Thao tác V6 không hỗ trợ: ${String(action)}`, { retryable: false });
}

async function runInWorker<T>(
  action: WorkerRequestMessage['action'],
  payload: Record<string, unknown>,
  options: { signal?: AbortSignal; forceReload?: boolean; onStatusMessage?: (msg: string) => void } = {}
): Promise<T> {
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const baseOriginUrl = resolveStaticV6BaseUrl();
  const worker = getWorker();
  if (!worker) {
    return (await invokeDirectFallback(action, payload, {
      baseOriginUrl,
      forceReload: options.forceReload,
      onProgress: options.onStatusMessage
    })) as T;
  }

  return new Promise<T>((resolve, reject) => {
    const id = `v6-rpc-${++requestCounter}`;
    const onAbort = () => {
      pendingRequests.delete(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    pendingRequests.set(id, {
      resolve: (data) => {
        options.signal?.removeEventListener('abort', onAbort);
        resolve(data as T);
      },
      reject: (err) => {
        options.signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
      onProgress: options.onStatusMessage
    });

    const msg: WorkerRequestMessage = {
      id,
      action,
      baseOriginUrl,
      forceReload: options.forceReload,
      payload
    };
    worker.postMessage(msg);
  });
}

let warmupPromise: Promise<{
  ready: true;
  engineRelease: string;
  questionCount: number;
  profileCount: number;
  source: 'indexeddb' | 'network';
}> | null = null;

/**
 * Returns true only on desktop / higher-memory browsers where eager background V6 warmup is safe.
 * On mobile phones (iPhone/iPad/Android) or <=4GB deviceMemory, V6 initializes lazily only when needed.
 */
export function shouldWarmupBrowserV6OnMount(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isTouchMacIpad =
    /Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
  if (isMobileUa || isTouchMacIpad) return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (typeof mem === 'number' && mem <= 4) return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches) {
    return false;
  }
  return true;
}

export async function warmupBrowserV6(
  options: { forceReload?: boolean; onStatusMessage?: (msg: string) => void } = {}
) {
  if (options.forceReload) warmupPromise = null;
  if (!warmupPromise) {
    updateState({ status: 'loading', message: 'Đang nạp và xác thực ngân hàng Toán 4 V6…' });
    warmupPromise = runInWorker<{
      ready: true;
      engineRelease: string;
      questionCount: number;
      profileCount: number;
      source: 'indexeddb' | 'network';
    }>('warmup', {}, { forceReload: options.forceReload, onStatusMessage: options.onStatusMessage })
      .then((res) => {
        updateState({
          status: 'ready',
          source: res.source,
          questionCount: res.questionCount,
          profileCount: res.profileCount,
          message: 'Ngân hàng V6 trên trình duyệt đã sẵn sàng.'
        });
        return res;
      })
      .catch((err) => {
        warmupPromise = null;
        if (!isAbortError(err)) {
          updateState({
            status: 'error',
            errorMessage: err instanceof Error ? err.message : 'Chưa thể nạp ngân hàng V6 cục bộ.'
          });
        }
        throw err;
      });
  }
  return warmupPromise;
}

async function mergeOwnerHistory(ownerId: string | null | undefined, callerHistoryExams: unknown[] = []) {
  const safeOwner = ownerId || 'guest:default';
  const stored = await readOwnerV6Usage(safeOwner);
  const combined = [...callerHistoryExams];
  if (stored.mergedUsage) {
    combined.push({ id: `idb-usage-${safeOwner}`, updatedAt: stored.updatedAt, v6UsageHistory: stored.mergedUsage });
  }
  for (const ex of stored.recentExams) {
    combined.push(ex);
  }
  return combined;
}

export async function planWithBrowserV6(
  config: ExamConfig,
  options: {
    ownerId?: string | null;
    matrix?: MatrixRow[];
    historyExams?: unknown[];
    repairDraft?: boolean;
    signal?: AbortSignal;
    onStatusMessage?: (msg: string) => void;
  } = {}
): Promise<V6PlanResult> {
  const historyExams = await mergeOwnerHistory(options.ownerId, options.historyExams || []);
  const planned = await runInWorker<Record<string, unknown>>(
    'plan',
    {
      config,
      matrix: options.matrix,
      repairDraft: options.repairDraft === true,
      solve: true,
      historyExams
    },
    { signal: options.signal, onStatusMessage: options.onStatusMessage }
  );

  if (
    planned.status !== 'feasible' ||
    !planned.config ||
    !Array.isArray(planned.matrix) ||
    planned.matrix.length === 0
  ) {
    const msg =
      typeof planned.message === 'string' && planned.message.trim()
        ? planned.message.trim()
        : 'Ngân hàng V6 chưa tìm được tổ hợp câu hỏi thỏa mãn cấu hình ma trận hiện tại.';
    throw new V6ApiError('MATRIX_INFEASIBLE', msg, { retryable: false, details: planned });
  }

  return planned as unknown as V6PlanResult;
}

export async function generateWithBrowserV6(args: {
  config: ExamConfig;
  matrix: MatrixRow[];
  slots: MatrixSlotSpec[];
  userId: string;
  examId?: string;
  sequence?: number;
  seed: string;
  hash: string;
  version: number;
  codeCount?: number;
  history?: QuestionItem[];
  historyExams?: Array<Record<string, unknown>>;
  excludedFingerprints?: string[];
  existingCodeQuestions?: QuestionItem[];
  isGuest?: boolean;
  signal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
}): Promise<{ exam: MathExam; result: Record<string, unknown> }> {
  const historyExams = await mergeOwnerHistory(args.userId, args.historyExams || []);
  const output = await runInWorker<{ exam: MathExam; result: Record<string, unknown> }>(
    'generate',
    {
      config: args.config,
      matrix: args.matrix,
      slots: args.slots,
      userId: args.userId,
      examId: args.examId,
      sequence: args.sequence,
      seed: args.seed,
      hash: args.hash,
      version: args.version,
      codeCount: args.codeCount,
      history: args.history || [],
      historyExams,
      excludedFingerprints: args.excludedFingerprints || [],
      existingCodeQuestions: args.existingCodeQuestions || []
    },
    { signal: args.signal, onStatusMessage: args.onStatusMessage }
  );

  if (args.isGuest) {
    output.exam.isGuestTrial = true;
  }
  await recordOwnerV6Usage(
    args.userId,
    compactExamHistory(output.exam) as Record<string, unknown>,
    output.exam.v6UsageHistory
  );
  return output;
}

export async function reviseMatrixWithBrowserV6(args: {
  exam: MathExam;
  matrix: MatrixRow[];
  userId: string;
  historyExams?: Array<Record<string, unknown>>;
  revisionConfig?: ExamConfig;
  forceReplaceSlotId?: string;
  allExamsForHistory?: MathExam[];
  onStatusMessage?: (msg: string) => void;
}): Promise<{ exam: MathExam; retainedOrders: number[]; warnings: string[] }> {
  const baseHistory =
    args.historyExams ||
    (args.allExamsForHistory
      ? recentExamHistory([...args.allExamsForHistory, args.exam]).map(compactExamHistory)
      : []);
  const historyExams = await mergeOwnerHistory(args.userId, baseHistory);
  const output = await runInWorker<{ exam: MathExam; retainedOrders: number[]; warnings: string[] }>(
    'revise_matrix',
    {
      exam: args.exam,
      matrix: args.matrix,
      userId: args.userId,
      historyExams,
      revisionConfig: args.revisionConfig,
      forceReplaceSlotId: args.forceReplaceSlotId
    },
    { onStatusMessage: args.onStatusMessage }
  );
  if (args.exam.isGuestTrial) {
    output.exam.isGuestTrial = true;
  }
  await recordOwnerV6Usage(
    args.userId,
    compactExamHistory(output.exam) as Record<string, unknown>,
    mergeV6UsageHistory(args.exam.v6UsageHistory, output.exam.v6UsageHistory)
  );
  return output;
}

export async function listRevisionOptionsWithBrowserV6(args: {
  exam: MathExam;
  userId: string;
  slotId: string;
}): Promise<{
  slotId: string;
  score: number;
  current: { yccdId: string; type: MatrixSlotSpec['type']; level: MatrixSlotSpec['level'] };
  yccds: Array<{ id: string; text: string; types: Record<string, number[]> }>;
}> {
  return runInWorker('revision_options', args as unknown as Record<string, unknown>);
}

export async function previewQuestionRevisionWithBrowserV6(args: {
  exam: MathExam;
  userId: string;
  change: {
    slotId: string;
    yccdId: string;
    type: MatrixSlotSpec['type'];
    level: MatrixSlotSpec['level'];
    score?: number;
    variantIndex?: number;
  };
  historyExams?: Array<Record<string, unknown>>;
}): Promise<{
  exam: MathExam;
  retainedOrders: number[];
  warnings: string[];
  baseUpdatedAt: string;
  baseMatrixVersion?: number;
  changedOrders: number[];
  originalOrder: number;
}> {
  const historyExams = await mergeOwnerHistory(args.userId, args.historyExams || []);
  const preview = await runInWorker<{
    exam: MathExam;
    retainedOrders: number[];
    warnings: string[];
    baseUpdatedAt: string;
    baseMatrixVersion?: number;
    changedOrders: number[];
    originalOrder: number;
  }>('preview_question_revision', {
    exam: args.exam,
    userId: args.userId,
    change: args.change,
    historyExams
  });
  if (args.exam.isGuestTrial) {
    preview.exam.isGuestTrial = true;
  }
  return preview;
}
