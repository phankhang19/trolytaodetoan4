import type { ExamConfig, MatrixRow, MathExam } from './types';
import {
  V6ApiError,
  type V6ApiErrorCode,
  checkBackendReadiness,
  resetBackendReadinessCache,
  isAbortError
} from './api-url';
import { bankApiPath, bankFetch } from './bank-api-path';
import { V6_ENGINE_RELEASE } from './v6-periodic-policy.mjs';
import { planWithBrowserV6 } from './v6-browser-engine';

export { V6ApiError as V6PlanError, isAbortError };
export type { V6ApiErrorCode as V6PlanErrorCode };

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

export interface RequestV6PlanOptions {
  matrix?: MatrixRow[];
  historyExams?: unknown[];
  repairDraft?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  apiBaseUrl?: string;
  onStatusMessage?: (message: string) => void;
  retryOnNotReady?: boolean;
  checkHealthBeforePlan?: boolean;
  ownerId?: string | null;
  mode?: 'browser' | 'remote';
}

const KNOWN_ERROR_CODES = new Set<V6ApiErrorCode>([
  'NETWORK_ERROR',
  'REQUEST_TIMEOUT',
  'API_BASE_URL_NOT_CONFIGURED',
  'API_ENDPOINT_NOT_FOUND',
  'INVALID_API_RESPONSE',
  'API_CONTRACT_INVALID',
  'BACKEND_NOT_READY',
  'BANK_NOT_READY',
  'AUTH_REQUIRED',
  'ACCESS_DENIED',
  'RATE_LIMITED',
  'ENGINE_VERSION_MISMATCH',
  'MATRIX_INFEASIBLE',
  'MATRIX_VALIDATION_FAILED'
]);

function normalizeServerErrorCode(rawCode: unknown): V6ApiErrorCode | undefined {
  if (typeof rawCode !== 'string') return undefined;
  const trimmed = rawCode.trim();
  if (KNOWN_ERROR_CODES.has(trimmed as V6ApiErrorCode)) {
    return trimmed as V6ApiErrorCode;
  }
  if (trimmed === 'PERIODIC_STRUCTURE_INVALID' || trimmed === 'NO_FEASIBLE_COMBINATION' || trimmed === 'EMPTY_SLOT_POOL' || trimmed === 'SEARCH_LIMIT') {
    return 'MATRIX_INFEASIBLE';
  }
  if (trimmed === 'MATRIX_INVALID' || trimmed === 'MATRIX_NOT_APPROVED' || trimmed === 'MATRIX_HASH_MISMATCH') {
    return 'MATRIX_VALIDATION_FAILED';
  }
  return undefined;
}

function isJsonContentType(contentType: string, rawBody: string): boolean {
  const lower = contentType.toLowerCase();
  if (!lower) {
    return rawBody.trim().startsWith('{');
  }
  if (/\bapplication\/json\b|\+json\b/.test(lower)) {
    return true;
  }
  if (/\btext\/html\b|\bapplication\/xhtml\+xml\b/.test(lower)) {
    return false;
  }
  // Standard Web Response(string) defaults to text/plain when unit tests construct mock JSON strings.
  if (/\btext\/plain\b/.test(lower)) {
    return rawBody.trim().startsWith('{');
  }
  return false;
}

export async function parseV6PlanResponse(response: Response): Promise<V6PlanResult> {
  const status = response.status;
  const contentType = response.headers.get('content-type') || '';
  const headerRelease = response.headers.get('x-v6-engine-release')?.trim() || undefined;
  const rawText = await response.text();
  const trimmed = rawText.trim();

  // Check Content-Type & HTML error pages BEFORE touching JSON or engineRelease.
  if (/\btext\/html\b|\bapplication\/xhtml\+xml\b/i.test(contentType) || trimmed.startsWith('<')) {
    if (status === 404 || status === 405) {
      throw new V6ApiError(
        'API_ENDPOINT_NOT_FOUND',
        `Không tìm thấy điểm kết nối lập ma trận V6 (HTTP ${status}). Có thể trang web chưa nối tới máy chủ backend V6.`,
        { status, retryable: false, serverEngineRelease: headerRelease }
      );
    }
    throw new V6ApiError(
      'INVALID_API_RESPONSE',
      `Máy chủ trả về trang HTML thay vì dữ liệu JSON của bộ máy V6 (HTTP ${status}).`,
      { status, retryable: false, serverEngineRelease: headerRelease }
    );
  }

  if (!isJsonContentType(contentType, rawText)) {
    if (status === 404 || status === 405) {
      throw new V6ApiError(
        'API_ENDPOINT_NOT_FOUND',
        `Không tìm thấy điểm kết nối lập ma trận V6 (HTTP ${status}).`,
        { status, retryable: false, serverEngineRelease: headerRelease }
      );
    }
    throw new V6ApiError(
      'INVALID_API_RESPONSE',
      `Phản hồi từ máy chủ không đúng định dạng JSON (${contentType || 'không rõ định dạng'}).`,
      { status, retryable: false, serverEngineRelease: headerRelease }
    );
  }

  if (!trimmed) {
    if (status === 404 || status === 405) {
      throw new V6ApiError(
        'API_ENDPOINT_NOT_FOUND',
        `Không tìm thấy điểm kết nối lập ma trận V6 (HTTP ${status}).`,
        { status, retryable: false, serverEngineRelease: headerRelease }
      );
    }
    throw new V6ApiError(
      'INVALID_API_RESPONSE',
      `Máy chủ trả về phản hồi rỗng (HTTP ${status}).`,
      { status, retryable: status >= 500, serverEngineRelease: headerRelease }
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new V6ApiError(
      'INVALID_API_RESPONSE',
      `Không thể đọc dữ liệu JSON từ máy chủ tạo đề (HTTP ${status}).`,
      { status, retryable: false, serverEngineRelease: headerRelease, cause: err }
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new V6ApiError(
      'API_CONTRACT_INVALID',
      'Cấu trúc dữ liệu phản hồi từ máy chủ tạo đề V6 không đúng định dạng đối tượng JSON.',
      { status, retryable: false, serverEngineRelease: headerRelease }
    );
  }

  const data = parsed as Record<string, unknown>;
  const serverRelease =
    typeof data.engineRelease === 'string' && data.engineRelease.trim()
      ? data.engineRelease.trim()
      : headerRelease;
  const serverCode = normalizeServerErrorCode(data.code || (data.detail as { code?: unknown } | undefined)?.code);
  const serverMessage =
    typeof data.message === 'string' && data.message.trim()
      ? data.message.trim()
      : typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : '';

  // Classify HTTP statuses accurately before touching engine version checks.
  if (status === 401) {
    throw new V6ApiError(
      'AUTH_REQUIRED',
      serverMessage || 'Phiên truy cập không hợp lệ. Vui lòng xác nhận lại chế độ khách hoặc đăng nhập Google.',
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 403) {
    throw new V6ApiError(
      'ACCESS_DENIED',
      serverMessage || 'Tài khoản không có quyền truy cập dịch vụ lập ma trận V6.',
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 404 || status === 405) {
    throw new V6ApiError(
      'API_ENDPOINT_NOT_FOUND',
      serverMessage || `Không tìm thấy API lập ma trận V6 (HTTP ${status}).`,
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 429) {
    throw new V6ApiError(
      'RATE_LIMITED',
      serverMessage || 'Hệ thống đang nhận quá nhiều yêu cầu. Thầy/Cô vui lòng thử lại sau ít giây.',
      { status, retryable: true, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (
    status === 503 ||
    serverCode === 'BANK_NOT_READY' ||
    data.status === 'data_unavailable'
  ) {
    throw new V6ApiError(
      'BANK_NOT_READY',
      serverMessage || 'Ngân hàng câu hỏi Toán 4 trên máy chủ đang khởi tạo hoặc chưa sẵn sàng.',
      { status, retryable: true, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 409 || serverCode === 'ENGINE_VERSION_MISMATCH') {
    if (serverRelease && serverRelease !== V6_ENGINE_RELEASE) {
      throw new V6ApiError(
        'ENGINE_VERSION_MISMATCH',
        serverMessage ||
          `Phiên bản máy chủ (${serverRelease}) và giao diện (${V6_ENGINE_RELEASE}) không khớp. Hãy khởi động lại ứng dụng và tải lại trang.`,
        { status, retryable: false, serverEngineRelease: serverRelease, details: data }
      );
    }
    throw new V6ApiError(
      serverCode || 'API_CONTRACT_INVALID',
      serverMessage || 'Yêu cầu lập ma trận không tương thích với trạng thái hiện tại của máy chủ.',
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }

  const planStatus = typeof data.status === 'string' ? data.status : '';
  const isInfeasibleStatus =
    planStatus === 'infeasible' ||
    planStatus === 'not_satisfied' ||
    planStatus === 'missing_candidates' ||
    planStatus === 'candidate_check_only' ||
    serverCode === 'MATRIX_INFEASIBLE';

  if (isInfeasibleStatus) {
    throw new V6ApiError(
      'MATRIX_INFEASIBLE',
      serverMessage || 'Ngân hàng V6 chưa tìm được tổ hợp câu hỏi thỏa mãn cấu hình ma trận này.',
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }

  if (!response.ok || planStatus === 'error') {
    if (status >= 500) {
      throw new V6ApiError(
        serverCode || 'BACKEND_NOT_READY',
        serverMessage || `Máy chủ gặp sự cố tạm thời khi lập ma trận (HTTP ${status}).`,
        { status, retryable: true, serverEngineRelease: serverRelease, details: data }
      );
    }
    throw new V6ApiError(
      serverCode || 'MATRIX_VALIDATION_FAILED',
      serverMessage || `Cấu hình hoặc bảng đặc tả ma trận chưa hợp lệ (HTTP ${status}).`,
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }

  // Only valid 2xx JSON responses reach contract & engine version verification.
  const bodyEngineRelease =
    typeof data.engineRelease === 'string' && data.engineRelease.trim()
      ? data.engineRelease.trim()
      : undefined;
  if (!bodyEngineRelease) {
    throw new V6ApiError(
      'API_CONTRACT_INVALID',
      'Phản hồi JSON từ máy chủ thiếu thông tin phiên bản V6 (engineRelease).',
      { status, retryable: false, details: data }
    );
  }
  if (bodyEngineRelease !== V6_ENGINE_RELEASE) {
    throw new V6ApiError(
      'ENGINE_VERSION_MISMATCH',
      `Phiên bản máy chủ (${bodyEngineRelease}) và giao diện (${V6_ENGINE_RELEASE}) không khớp. Hãy khởi động lại ứng dụng và tải lại trang.`,
      { status, retryable: false, serverEngineRelease: bodyEngineRelease, details: data }
    );
  }

  if (
    planStatus !== 'feasible' ||
    !data.config ||
    typeof data.config !== 'object' ||
    Array.isArray(data.config) ||
    !Array.isArray(data.matrix) ||
    data.matrix.length === 0
  ) {
    throw new V6ApiError(
      'API_CONTRACT_INVALID',
      'Máy chủ V6 chưa trả về bảng ma trận khả thi đầy đủ (thiếu dữ liệu ma trận).',
      { status, retryable: false, serverEngineRelease: bodyEngineRelease, details: data }
    );
  }

  return parsed as unknown as V6PlanResult;
}

/** Executes V6 matrix preflight against a remote HTTP V6 API endpoint. */
export async function requestRemoteV6Plan(
  config: ExamConfig,
  token: string | null | undefined,
  options: RequestV6PlanOptions = {}
): Promise<V6PlanResult> {
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (!token) {
    throw new V6ApiError(
      'AUTH_REQUIRED',
      'Vui lòng xác nhận chế độ khách hoặc đăng nhập Google.',
      { status: 401, retryable: false }
    );
  }

  if (options.checkHealthBeforePlan !== false) {
    await checkBackendReadiness({
      signal: options.signal,
      apiBaseUrl: options.apiBaseUrl,
      onStatusMessage: options.onStatusMessage
    });
  }

  const executePlanRequest = async (): Promise<V6PlanResult> => {
    options.onStatusMessage?.('Đang lập và kiểm tra bảng ma trận, bảng đặc tả V6…');
    const response = await bankFetch(bankApiPath(undefined, 'plan'), {
      method: 'POST',
      cache: 'no-store',
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 25_000,
      apiBaseUrl: options.apiBaseUrl,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-V6-Engine-Release': V6_ENGINE_RELEASE
      },
      body: JSON.stringify({
        config,
        matrix: options.matrix,
        repairDraft: options.repairDraft === true,
        solve: true,
        historyExams: options.historyExams || []
      })
    });
    return parseV6PlanResponse(response);
  };

  try {
    return await executePlanRequest();
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (
      options.retryOnNotReady !== false &&
      error instanceof V6ApiError &&
      error.code === 'BANK_NOT_READY'
    ) {
      resetBackendReadinessCache();
      options.onStatusMessage?.('Đang kết nối và khởi tạo ngân hàng câu hỏi Toán 4…');
      await checkBackendReadiness({
        signal: options.signal,
        apiBaseUrl: options.apiBaseUrl,
        force: true,
        onStatusMessage: options.onStatusMessage
      });
      return executePlanRequest();
    }
    throw error;
  }
}

/**
 * Runs V6 matrix planning & specification verification.
 * Uses the in-browser Worker V6 engine in all browser environments (including static hosting)
 * unless explicitly directed to a remote server in `remote` mode.
 */
export async function requestV6Plan(
  config: ExamConfig,
  token: string | null | undefined,
  options: RequestV6PlanOptions = {}
): Promise<V6PlanResult> {
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const useBrowserEngine =
    options.mode === 'browser' ||
    (options.mode !== 'remote' && typeof window !== 'undefined' && !options.apiBaseUrl);

  if (useBrowserEngine) {
    return planWithBrowserV6(config, {
      ownerId: options.ownerId || token || 'guest:default',
      matrix: options.matrix,
      historyExams: options.historyExams,
      repairDraft: options.repairDraft,
      signal: options.signal,
      onStatusMessage: options.onStatusMessage
    });
  }

  return requestRemoteV6Plan(config, token, options);
}

export async function parseV6JsonResponse<T = Record<string, unknown>>(response: Response): Promise<T> {
  const status = response.status;
  const contentType = response.headers.get('content-type') || '';
  const headerRelease = response.headers.get('x-v6-engine-release')?.trim() || undefined;
  const rawText = await response.text();
  const trimmed = rawText.trim();

  if (/\btext\/html\b|\bapplication\/xhtml\+xml\b/i.test(contentType) || trimmed.startsWith('<')) {
    if (status === 404 || status === 405) {
      throw new V6ApiError(
        'API_ENDPOINT_NOT_FOUND',
        `Không tìm thấy điểm kết nối máy chủ V6 (HTTP ${status}).`,
        { status, retryable: false, serverEngineRelease: headerRelease }
      );
    }
    throw new V6ApiError(
      'INVALID_API_RESPONSE',
      `Máy chủ trả về HTML thay vì JSON (HTTP ${status}).`,
      { status, retryable: false, serverEngineRelease: headerRelease }
    );
  }

  if (!trimmed || !isJsonContentType(contentType, rawText)) {
    throw new V6ApiError(
      status === 404 || status === 405 ? 'API_ENDPOINT_NOT_FOUND' : 'INVALID_API_RESPONSE',
      `Phản hồi từ máy chủ không hợp lệ (HTTP ${status}).`,
      { status, retryable: status >= 500, serverEngineRelease: headerRelease }
    );
  }

  let data: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Non-object JSON');
    }
    data = parsed as Record<string, unknown>;
  } catch (err) {
    throw new V6ApiError(
      'INVALID_API_RESPONSE',
      `Không thể đọc dữ liệu JSON từ máy chủ (HTTP ${status}).`,
      { status, retryable: false, serverEngineRelease: headerRelease, cause: err }
    );
  }

  const serverRelease =
    typeof data.engineRelease === 'string' && data.engineRelease.trim()
      ? data.engineRelease.trim()
      : headerRelease;
  const serverCode = normalizeServerErrorCode(data.code);
  const serverMessage =
    typeof data.message === 'string' && data.message.trim()
      ? data.message.trim()
      : typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : '';

  if (status === 401) {
    throw new V6ApiError(
      'AUTH_REQUIRED',
      serverMessage || 'Phiên truy cập không hợp lệ. Vui lòng xác nhận lại chế độ khách hoặc đăng nhập Google.',
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 403) {
    throw new V6ApiError(
      'ACCESS_DENIED',
      serverMessage || 'Không có quyền thực hiện thao tác này.',
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 404 || status === 405) {
    throw new V6ApiError(
      'API_ENDPOINT_NOT_FOUND',
      serverMessage || `Không tìm thấy API máy chủ (HTTP ${status}).`,
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 429) {
    throw new V6ApiError(
      'RATE_LIMITED',
      serverMessage || 'Hệ thống đang nhận quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.',
      { status, retryable: true, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 503 || serverCode === 'BANK_NOT_READY') {
    throw new V6ApiError(
      'BANK_NOT_READY',
      serverMessage || 'Ngân hàng V6 chưa sẵn sàng.',
      { status, retryable: true, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (status === 409 || serverCode === 'ENGINE_VERSION_MISMATCH') {
    if (serverRelease && serverRelease !== V6_ENGINE_RELEASE) {
      throw new V6ApiError(
        'ENGINE_VERSION_MISMATCH',
        serverMessage ||
          `Phiên bản máy chủ (${serverRelease}) và giao diện (${V6_ENGINE_RELEASE}) không khớp. Hãy khởi động lại ứng dụng và tải lại trang.`,
        { status, retryable: false, serverEngineRelease: serverRelease, details: data }
      );
    }
    throw new V6ApiError(
      serverCode || 'API_CONTRACT_INVALID',
      serverMessage || 'Xung đột trạng thái máy chủ.',
      { status, retryable: false, serverEngineRelease: serverRelease, details: data }
    );
  }
  if (!response.ok || data.status === 'error') {
    throw new V6ApiError(
      serverCode || (status >= 500 ? 'BACKEND_NOT_READY' : 'MATRIX_VALIDATION_FAILED'),
      serverMessage || `Yêu cầu thất bại (HTTP ${status}).`,
      { status, retryable: status >= 500, serverEngineRelease: serverRelease, details: data }
    );
  }

  return data as T;
}

export function isCurrentV6Exam(exam: Partial<MathExam> | null | undefined): exam is MathExam {
  return Boolean(exam && exam.generationSource === 'v6_bank' && exam.v6EngineRelease === V6_ENGINE_RELEASE);
}
