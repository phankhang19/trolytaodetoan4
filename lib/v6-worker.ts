/**
 * Dedicated Web Worker executing all authentic V6 operations off the UI main thread.
 */
import type { ExamConfig, MatrixRow, QuestionItem } from './types';
import { V6_ENGINE_RELEASE } from './v6-periodic-policy.mjs';
import { loadVerifiedV6StaticData } from './v6-static-loader';
import { clearMemoryBankCache } from './v6-indexeddb';
import {
  initBrowserV6Runtime,
  isBrowserV6RuntimeReady,
  resetRuntimeBank,
  getRuntimeBank,
  planForApp,
  generateForApp,
  reviseForApp,
  questionRevisionCandidates
} from './v6-engine/app-bridge.mjs';
import {
  preflightV6Core,
  generateV6DraftCore,
  reviseV6MatrixCore,
  listV6QuestionRevisionOptionsCore,
  previewV6QuestionRevisionCore,
  type V6EngineBridge
} from './v6-core-operations';

export type WorkerAction =
  | 'warmup'
  | 'plan'
  | 'generate'
  | 'revise_matrix'
  | 'revision_options'
  | 'preview_question_revision';

export interface WorkerRequestMessage {
  id: string;
  action: WorkerAction;
  baseOriginUrl?: string;
  forceReload?: boolean;
  payload: Record<string, unknown>;
}

export interface SerializedWorkerError {
  name: string;
  message: string;
  code?: string;
  status?: number;
  retryable?: boolean;
  details?: unknown;
  serverEngineRelease?: string;
}

export type WorkerResponseMessage =
  | { id: string; kind: 'progress'; message: string }
  | { id: string; kind: 'result'; data: unknown }
  | { id: string; kind: 'error'; error: SerializedWorkerError };

function randomUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const bridge: V6EngineBridge = {
  planForApp,
  generateForApp,
  reviseForApp,
  questionRevisionCandidates
};

let lastSource: 'indexeddb' | 'network' = 'network';
let initPromise: Promise<void> | null = null;

async function ensureWorkerRuntime(
  id: string,
  baseOriginUrl?: string,
  forceReload?: boolean
): Promise<void> {
  if (forceReload) {
    initPromise = null;
    resetRuntimeBank();
  }
  if (isBrowserV6RuntimeReady()) return;
  if (!initPromise) {
    initPromise = (async () => {
      let staticData: Awaited<ReturnType<typeof loadVerifiedV6StaticData>> | null =
        await loadVerifiedV6StaticData({
          baseOriginUrl,
          forceReload,
          onProgress: (message) => {
            self.postMessage({ id, kind: 'progress', message } satisfies WorkerResponseMessage);
          }
        });
      lastSource = staticData.source;
      self.postMessage({
        id,
        kind: 'progress',
        message: 'Đang khởi tạo và kiểm tra chỉ mục ngân hàng Toán 4 V6…'
      } satisfies WorkerResponseMessage);
      initBrowserV6Runtime({
        bankText: staticData.bankText,
        bankSha256: staticData.bankSha256,
        preverifiedBankSha256: staticData.preverifiedBankSha256,
        profilesJson: staticData.profilesJson,
        officialSourcesJson: staticData.officialSourcesJson,
        lessonCatalogJson: staticData.lessonCatalogJson
      });
      staticData = null;
      clearMemoryBankCache();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
}

function serializeError(err: unknown): SerializedWorkerError {
  if (err && typeof err === 'object') {
    const anyErr = err as {
      name?: string;
      message?: string;
      code?: string;
      status?: number;
      retryable?: boolean;
      details?: unknown;
      detail?: { code?: string };
      serverEngineRelease?: string;
    };
    return {
      name: anyErr.name || 'Error',
      message: anyErr.message || String(err),
      code: anyErr.code || anyErr.detail?.code,
      status: anyErr.status,
      retryable: anyErr.retryable,
      details: anyErr.details ?? anyErr.detail,
      serverEngineRelease: anyErr.serverEngineRelease
    };
  }
  return { name: 'Error', message: String(err) };
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequestMessage>) => {
  const msg = event.data;
  if (!msg || !msg.id) return;
  const { id, action, baseOriginUrl, forceReload, payload } = msg;

  try {
    await ensureWorkerRuntime(id, baseOriginUrl, forceReload);
    const deps = { bridge, randomUuid };

    let data: unknown;
    if (action === 'warmup') {
      const bank = getRuntimeBank();
      data = {
        ready: true,
        engineRelease: V6_ENGINE_RELEASE,
        questionCount: bank.coreQuestions?.length || 0,
        profileCount: bank.profiles?.length || 0,
        source: lastSource
      };
    } else if (action === 'plan') {
      self.postMessage({
        id,
        kind: 'progress',
        message: 'Đang xác định phạm vi kiến thức và kiểm định ma trận V6…'
      } satisfies WorkerResponseMessage);
      data = preflightV6Core(
        deps,
        payload.config as ExamConfig,
        payload.matrix as MatrixRow[] | undefined,
        payload.solve !== false,
        (payload.historyExams as Array<Record<string, unknown>>) || [],
        (payload.history as QuestionItem[]) || [],
        { repairDraft: payload.repairDraft === true }
      );
    } else if (action === 'generate') {
      self.postMessage({
        id,
        kind: 'progress',
        message: 'Đang tạo câu hỏi, đáp án và kiểm định phép tính V6…'
      } satisfies WorkerResponseMessage);
      data = generateV6DraftCore(deps, payload as Parameters<typeof generateV6DraftCore>[1]);
    } else if (action === 'revise_matrix') {
      self.postMessage({
        id,
        kind: 'progress',
        message: 'Đang cập nhật đề và hướng dẫn chấm theo bảng đặc tả…'
      } satisfies WorkerResponseMessage);
      data = await reviseV6MatrixCore(deps, payload as Parameters<typeof reviseV6MatrixCore>[1]);
    } else if (action === 'revision_options') {
      data = listV6QuestionRevisionOptionsCore(
        deps,
        payload as Parameters<typeof listV6QuestionRevisionOptionsCore>[1]
      );
    } else if (action === 'preview_question_revision') {
      self.postMessage({
        id,
        kind: 'progress',
        message: 'Đang tìm câu thay thế đạt kiểm định V6…'
      } satisfies WorkerResponseMessage);
      data = await previewV6QuestionRevisionCore(
        deps,
        payload as Parameters<typeof previewV6QuestionRevisionCore>[1]
      );
    } else {
      throw new Error(`Thao tác Worker V6 không hỗ trợ: ${String(action)}`);
    }

    self.postMessage({ id, kind: 'result', data } satisfies WorkerResponseMessage);
  } catch (err) {
    self.postMessage({ id, kind: 'error', error: serializeError(err) } satisfies WorkerResponseMessage);
  }
});
