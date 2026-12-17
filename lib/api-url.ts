import { V6_ENGINE_RELEASE } from './v6-periodic-policy.mjs';

export type V6ApiErrorCode =
  | 'NETWORK_ERROR'
  | 'REQUEST_TIMEOUT'
  | 'API_BASE_URL_NOT_CONFIGURED'
  | 'API_ENDPOINT_NOT_FOUND'
  | 'INVALID_API_RESPONSE'
  | 'API_CONTRACT_INVALID'
  | 'BACKEND_NOT_READY'
  | 'BANK_NOT_READY'
  | 'AUTH_REQUIRED'
  | 'ACCESS_DENIED'
  | 'RATE_LIMITED'
  | 'ENGINE_VERSION_MISMATCH'
  | 'MATRIX_INFEASIBLE'
  | 'MATRIX_VALIDATION_FAILED';

export interface V6ApiErrorOptions {
  status?: number;
  retryable?: boolean;
  serverEngineRelease?: string;
  clientEngineRelease?: string;
  details?: unknown;
  cause?: unknown;
}

export class V6ApiError extends Error {
  readonly code: V6ApiErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  readonly serverEngineRelease?: string;
  readonly clientEngineRelease: string;
  readonly details?: unknown;

  constructor(code: V6ApiErrorCode, message: string, options: V6ApiErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'V6ApiError';
    this.code = code;
    this.status = options.status;
    this.retryable = Boolean(options.retryable);
    this.serverEngineRelease = options.serverEngineRelease;
    this.clientEngineRelease = options.clientEngineRelease || V6_ENGINE_RELEASE;
    this.details = options.details;
  }
}

export interface ApiUrlResolutionOptions {
  apiBaseUrl?: string;
  hostname?: string;
  protocol?: string;
}

export const SAVED_BACKEND_URL_STORAGE_KEY = 'toan4_v6_api_base_url';

export function isBackendConnectionError(error: unknown): boolean {
  if (!(error instanceof V6ApiError)) return false;
  return (
    error.code === 'API_BASE_URL_NOT_CONFIGURED' ||
    error.code === 'API_ENDPOINT_NOT_FOUND' ||
    error.code === 'NETWORK_ERROR' ||
    error.code === 'REQUEST_TIMEOUT' ||
    error.code === 'BACKEND_NOT_READY' ||
    error.code === 'BANK_NOT_READY'
  );
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: string };
  return err.name === 'AbortError' || err.code === 'ABORT_ERR';
}

export function isStaticHostingHostname(hostname: string | undefined | null): boolean {
  if (!hostname) return false;
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  return normalized === 'github.io' || normalized.endsWith('.github.io');
}

function readConfiguredBaseUrl(override?: string): string {
  if (typeof override === 'string') return override.trim();
  try {
    const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
    if (metaEnv && typeof metaEnv.VITE_PUBLIC_API_BASE_URL === 'string' && metaEnv.VITE_PUBLIC_API_BASE_URL.trim()) {
      return metaEnv.VITE_PUBLIC_API_BASE_URL.trim();
    }
  } catch {
    // Ignore when executed in non-Vite CJS/Node test runners
  }
  if (typeof process !== 'undefined' && process.env?.VITE_PUBLIC_API_BASE_URL) {
    return process.env.VITE_PUBLIC_API_BASE_URL.trim();
  }
  return '';
}

function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1' || clean === '[::1]';
}

export function normalizeApiBaseUrl(
  rawBaseUrl: string,
  browserProtocol?: string
): string {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new V6ApiError(
      'API_BASE_URL_NOT_CONFIGURED',
      'Địa chỉ máy chủ tạo đề V6 (VITE_PUBLIC_API_BASE_URL) chưa đúng định dạng URL hợp lệ.',
      { retryable: false }
    );
  }
  if (parsed.username || parsed.password) {
    throw new V6ApiError(
      'API_BASE_URL_NOT_CONFIGURED',
      'Địa chỉ máy chủ tạo đề V6 không được chứa thông tin đăng nhập trong URL.',
      { retryable: false }
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new V6ApiError(
      'API_BASE_URL_NOT_CONFIGURED',
      'Địa chỉ máy chủ tạo đề V6 phải sử dụng giao thức HTTPS hoặc HTTP hợp lệ.',
      { retryable: false }
    );
  }
  if (isStaticHostingHostname(parsed.hostname)) {
    throw new V6ApiError(
      'API_BASE_URL_NOT_CONFIGURED',
      `Không thể dùng địa chỉ GitHub Pages (${parsed.hostname}) làm máy chủ backend V6 vì GitHub Pages chỉ chạy giao diện tĩnh. Hãy cấu hình URL HTTPS của máy chủ Node/Express (Render/Docker).`,
      { retryable: false }
    );
  }
  const effectiveProtocol =
    browserProtocol ??
    (typeof window !== 'undefined' ? window.location?.protocol : undefined);
  if (
    effectiveProtocol === 'https:' &&
    parsed.protocol === 'http:' &&
    !isLoopbackHostname(parsed.hostname)
  ) {
    throw new V6ApiError(
      'API_BASE_URL_NOT_CONFIGURED',
      'Trang đang chạy trên HTTPS nên địa chỉ máy chủ tạo đề V6 bắt buộc phải dùng HTTPS.',
      { retryable: false }
    );
  }
  let cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (/\/api$/i.test(cleanPath)) {
    cleanPath = cleanPath.slice(0, -4).replace(/\/+$/, '');
  }
  return `${parsed.origin}${cleanPath}`;
}

export function getSavedBackendBaseUrl(browserProtocol?: string): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    const stored = window.localStorage.getItem(SAVED_BACKEND_URL_STORAGE_KEY);
    if (!stored || !stored.trim()) return '';
    return normalizeApiBaseUrl(stored, browserProtocol);
  } catch {
    return '';
  }
}

export function saveBackendBaseUrl(rawUrl: string, browserProtocol?: string): string {
  const normalized = normalizeApiBaseUrl(rawUrl, browserProtocol);
  if (!normalized) {
    throw new V6ApiError(
      'API_BASE_URL_NOT_CONFIGURED',
      'Vui lòng nhập địa chỉ HTTPS của máy chủ backend V6 (ví dụ: https://trolytaodetoan4-v6-api.onrender.com).',
      { retryable: false }
    );
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(SAVED_BACKEND_URL_STORAGE_KEY, normalized);
  }
  resetBackendReadinessCache();
  return normalized;
}

export function clearSavedBackendBaseUrl(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(SAVED_BACKEND_URL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
  resetBackendReadinessCache();
}

export function resolveApiUrl(
  path: string,
  options: ApiUrlResolutionOptions = {}
): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const hostname =
    options.hostname ??
    (typeof window !== 'undefined' ? window.location?.hostname : undefined);
  const staticHost = isStaticHostingHostname(hostname);

  if (typeof options.apiBaseUrl === 'string') {
    const explicit = options.apiBaseUrl.trim();
    if (explicit) {
      const normalizedBase = normalizeApiBaseUrl(explicit, options.protocol);
      return `${normalizedBase}${cleanPath}`;
    }
    if (staticHost) {
      throw new V6ApiError(
        'API_BASE_URL_NOT_CONFIGURED',
        'Trang GitHub Pages hiện tại chưa được kết nối tới máy chủ tạo đề V6 (thiếu cấu hình VITE_PUBLIC_API_BASE_URL). Vui lòng nhập địa chỉ máy chủ backend HTTPS (Render/Docker) hoặc sử dụng bản nháp cục bộ.',
        { retryable: false }
      );
    }
    return cleanPath;
  }

  const savedRuntimeBase = getSavedBackendBaseUrl(options.protocol);
  if (savedRuntimeBase) {
    return `${savedRuntimeBase}${cleanPath}`;
  }

  const rawConfigured = readConfiguredBaseUrl();
  if (rawConfigured) {
    try {
      const normalizedBase = normalizeApiBaseUrl(rawConfigured, options.protocol);
      if (normalizedBase) {
        return `${normalizedBase}${cleanPath}`;
      }
    } catch (error) {
      // If running inside integrated Node server (AI Studio / localhost / Render) and build env
      // mistakenly pointed VITE_PUBLIC_API_BASE_URL at a static github.io URL, fall back to same-origin API.
      if (!staticHost) {
        return cleanPath;
      }
      throw error;
    }
  }

  if (staticHost) {
    throw new V6ApiError(
      'API_BASE_URL_NOT_CONFIGURED',
      'Trang GitHub Pages hiện tại chưa được kết nối tới máy chủ tạo đề V6 (thiếu cấu hình VITE_PUBLIC_API_BASE_URL). Vui lòng nhập địa chỉ máy chủ backend HTTPS (Render/Docker) hoặc sử dụng bản nháp cục bộ.',
      { retryable: false }
    );
  }

  return cleanPath;
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
  apiBaseUrl?: string;
}

export async function apiFetch(
  input: string,
  init: ApiFetchOptions = {}
): Promise<Response> {
  const { timeoutMs = 25_000, apiBaseUrl, signal: callerSignal, ...fetchInit } = init;
  const targetUrl =
    /^https?:\/\//i.test(input)
      ? input
      : resolveApiUrl(input, { apiBaseUrl });

  if (callerSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  try {
    return await fetch(targetUrl, {
      ...fetchInit,
      signal: controller.signal
    });
  } catch (error) {
    if (callerSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (timedOut || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new V6ApiError(
        'REQUEST_TIMEOUT',
        'Yêu cầu tới máy chủ tạo đề Toán 4 vượt quá thời gian chờ. Thầy/Cô vui lòng thử lại.',
        { retryable: true, cause: error }
      );
    }
    if (error instanceof V6ApiError) {
      throw error;
    }
    throw new V6ApiError(
      'NETWORK_ERROR',
      'Không thể kết nối tới máy chủ tạo đề Toán 4 (lỗi mạng hoặc bị chặn truy cập chéo nguồn). Vui lòng kiểm tra kết nối và thử lại.',
      { retryable: true, cause: error }
    );
  } finally {
    if (timer) clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface BackendReadinessOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxAttempts?: number;
  totalBudgetMs?: number;
  apiBaseUrl?: string;
  force?: boolean;
  onStatusMessage?: (message: string) => void;
}

const BACKEND_READINESS_CACHE_MS = 5_000;
const readinessCache = new Map<string, { checkedAt: number; engineRelease: string }>();

export function resetBackendReadinessCache(): void {
  readinessCache.clear();
}

export async function checkBackendReadiness(
  options: BackendReadinessOptions = {}
): Promise<{ ready: true; engineRelease: string }> {
  const {
    signal,
    timeoutMs = 8_000,
    maxAttempts = 4,
    totalBudgetMs = 15_000,
    apiBaseUrl,
    force = false,
    onStatusMessage
  } = options;

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const healthUrl = resolveApiUrl('/api/_health', { apiBaseUrl });
  if (!force) {
    const cached = readinessCache.get(healthUrl);
    if (
      cached &&
      cached.engineRelease === V6_ENGINE_RELEASE &&
      Date.now() - cached.checkedAt < BACKEND_READINESS_CACHE_MS
    ) {
      return { ready: true, engineRelease: cached.engineRelease };
    }
  } else {
    readinessCache.delete(healthUrl);
  }

  onStatusMessage?.('Đang kết nối và kiểm tra trạng thái máy chủ V6…');

  const startedAt = Date.now();
  let delayMs = 700;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    let response: Response;
    try {
      response = await apiFetch(healthUrl, {
        method: 'GET',
        cache: 'no-store',
        signal,
        timeoutMs,
        apiBaseUrl
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (error instanceof V6ApiError && !error.retryable) throw error;
      const elapsed = Date.now() - startedAt;
      if (attempt < maxAttempts && elapsed + delayMs < totalBudgetMs) {
        onStatusMessage?.('Đang kết nối và khởi tạo ngân hàng câu hỏi Toán 4…');
        await sleepWithAbort(delayMs, signal);
        delayMs = Math.min(delayMs * 2, 4000);
        continue;
      }
      throw error;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const rawText = await response.text();
    const trimmed = rawText.trim();
    const isJsonPayload =
      (!contentType && trimmed.startsWith('{')) ||
      /\bapplication\/json\b|\+json\b/.test(contentType) ||
      (/\btext\/plain\b/.test(contentType) && trimmed.startsWith('{'));

    if (!isJsonPayload || trimmed.startsWith('<')) {
      readinessCache.delete(healthUrl);
      if (response.status === 404 || response.status === 405) {
        throw new V6ApiError(
          'API_ENDPOINT_NOT_FOUND',
          `Không tìm thấy điểm kiểm tra máy chủ V6 (HTTP ${response.status}). Có thể trang web chưa kết nối đúng máy chủ backend.`,
          { status: response.status, retryable: false }
        );
      }
      throw new V6ApiError(
        'INVALID_API_RESPONSE',
        `Máy chủ trả về nội dung không phải JSON khi kiểm tra trạng thái sẵn sàng (HTTP ${response.status}).`,
        { status: response.status, retryable: false }
      );
    }

    let parsed: Record<string, unknown>;
    try {
      const json = JSON.parse(rawText);
      if (!json || typeof json !== 'object' || Array.isArray(json)) {
        throw new Error('Non-object JSON');
      }
      parsed = json as Record<string, unknown>;
    } catch {
      readinessCache.delete(healthUrl);
      throw new V6ApiError(
        'INVALID_API_RESPONSE',
        'Phản hồi kiểm tra trạng thái máy chủ không phải JSON hợp lệ.',
        { status: response.status, retryable: false }
      );
    }

    const serverRelease =
      typeof parsed.engineRelease === 'string' && parsed.engineRelease.trim()
        ? parsed.engineRelease.trim()
        : response.headers.get('x-v6-engine-release')?.trim() || undefined;

    if (response.status === 401) {
      throw new V6ApiError(
        'AUTH_REQUIRED',
        'Phiên truy cập không hợp lệ. Vui lòng xác nhận lại chế độ khách hoặc đăng nhập Google.',
        { status: 401, retryable: false, serverEngineRelease: serverRelease }
      );
    }
    if (response.status === 403) {
      throw new V6ApiError(
        'ACCESS_DENIED',
        'Không có quyền truy cập máy chủ tạo đề.',
        { status: 403, retryable: false, serverEngineRelease: serverRelease }
      );
    }
    if (response.status === 404 || response.status === 405) {
      throw new V6ApiError(
        'API_ENDPOINT_NOT_FOUND',
        `Không tìm thấy điểm kết nối kiểm tra máy chủ (HTTP ${response.status}).`,
        { status: response.status, retryable: false, serverEngineRelease: serverRelease }
      );
    }

    const serverStatus = typeof parsed.status === 'string' ? parsed.status : '';
    const serverCode = typeof parsed.code === 'string' ? parsed.code : '';
    const isStartupUnavailable =
      response.status === 503 ||
      (response.status === 500 && serverStatus === 'data_unavailable') ||
      serverStatus === 'data_unavailable' ||
      serverCode === 'BANK_NOT_READY' ||
      serverCode === 'BACKEND_NOT_READY';

    if (isStartupUnavailable) {
      readinessCache.delete(healthUrl);
      const elapsed = Date.now() - startedAt;
      if (attempt < maxAttempts && elapsed + delayMs < totalBudgetMs) {
        onStatusMessage?.('Đang kết nối và khởi tạo ngân hàng câu hỏi Toán 4…');
        await sleepWithAbort(delayMs, signal);
        delayMs = Math.min(delayMs * 2, 4000);
        continue;
      }
      throw new V6ApiError(
        'BANK_NOT_READY',
        typeof parsed.message === 'string' && parsed.message
          ? parsed.message
          : 'Ngân hàng câu hỏi Toán 4 trên máy chủ đang khởi tạo hoặc chưa sẵn sàng. Thầy/Cô vui lòng thử lại sau ít giây.',
        { status: response.status, retryable: true, serverEngineRelease: serverRelease }
      );
    }

    if (!response.ok) {
      throw new V6ApiError(
        'BACKEND_NOT_READY',
        typeof parsed.message === 'string' && parsed.message
          ? parsed.message
          : typeof parsed.error === 'string' && parsed.error
            ? parsed.error
            : `Máy chủ tạo đề chưa sẵn sàng (HTTP ${response.status}).`,
        { status: response.status, retryable: response.status >= 500, serverEngineRelease: serverRelease }
      );
    }

    if (!serverRelease) {
      throw new V6ApiError(
        'API_CONTRACT_INVALID',
        'Phản hồi trạng thái máy chủ thiếu thông tin phiên bản V6 (engineRelease).',
        { status: response.status, retryable: false }
      );
    }
    if (serverRelease !== V6_ENGINE_RELEASE) {
      throw new V6ApiError(
        'ENGINE_VERSION_MISMATCH',
        `Phiên bản máy chủ (${serverRelease}) và giao diện (${V6_ENGINE_RELEASE}) không khớp. Hãy khởi động lại ứng dụng và tải lại trang.`,
        { status: response.status, retryable: false, serverEngineRelease: serverRelease }
      );
    }
    if (serverStatus !== 'ready') {
      throw new V6ApiError(
        'BACKEND_NOT_READY',
        'Máy chủ V6 chưa chuyển sang trạng thái sẵn sàng.',
        { status: response.status, retryable: true, serverEngineRelease: serverRelease }
      );
    }

    readinessCache.set(healthUrl, { checkedAt: Date.now(), engineRelease: serverRelease });
    return { ready: true, engineRelease: serverRelease };
  }

  throw new V6ApiError(
    'BACKEND_NOT_READY',
    'Máy chủ tạo đề Toán 4 chưa phản hồi trạng thái sẵn sàng.',
    { retryable: true }
  );
}
