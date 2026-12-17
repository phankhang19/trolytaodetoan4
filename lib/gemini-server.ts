import {
  GenerateContentParameters,
  GenerateContentResponse,
  GoogleGenAI,
} from '@google/genai';
import firebaseConfig from '../firebase-applet-config.json';
import { firestoreRest, serverFirestoreBudget, isFirestoreTransientError } from './firestore-budget';
import {
  decryptPersonalApiKeyWithMigration,
  encryptPersonalApiKey,
  getApiKeyLast4,
  maskApiKey
} from './api-key-crypto';
import { CommunityExamItem } from './types';
import type { FirebaseAuthVerificationResult } from './firebase-server-auth';
export type { FirebaseAuthVerificationResult } from './firebase-server-auth';
export { verifyFirebaseAuthHeaderAsync, verifyFirebaseIdTokenSignature } from './firebase-server-auth';

export const GEMINI_MODEL = 'gemini-4-hydrogen';
export const GEMINI_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
];
export const GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-lite-image';
export const GEMINI_IMAGE_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite-image',
  'gemini-3.1-flash-image',
  'gemini-nano-banana-2.1',
];
export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
export const GEMINI_EMBEDDING_FALLBACK_MODELS = [
  'gemini-embedding-2',
  'text-embedding-004',
];
export const GEMINI_LIVE_TRANSCRIBE_MODELS = [
  'gemini-2.5-flash',
  'gemini-3-flash-preview',
];

export type GeminiServiceCapabilityStatus =
  | 'ready'
  | 'invalid_key'
  | 'unsupported_model'
  | 'quota_exceeded'
  | 'billing_required'
  | 'not_tested'
  | 'network_error';

export interface GeminiCapabilityCheckItem {
  service: 'text' | 'vision' | 'image_gen' | 'embedding' | 'live';
  label: string;
  status: GeminiServiceCapabilityStatus;
  model?: string;
  message: string;
  fallbackLabel?: string;
  billableNote?: string;
}

export interface GeminiCapabilityProbeItem {
  status:
    | 'available'
    | 'invalid_key'
    | 'quota_exceeded'
    | 'billing_required'
    | 'model_unsupported'
    | 'not_tested'
    | 'error';
  message: string;
  fallbackNote?: string;
}

export interface GeminiCapabilitiesMatrix {
  text: GeminiCapabilityProbeItem;
  vision: GeminiCapabilityProbeItem;
  imageGen: GeminiCapabilityProbeItem;
  embedding: GeminiCapabilityProbeItem;
  live: GeminiCapabilityProbeItem;
}

export interface GeminiApiKeyCapabilityReport {
  overallValid: boolean;
  code?: 'INVALID_KEY' | 'QUOTA_EXCEEDED' | 'PARTIAL_READY' | 'NETWORK_ERROR';
  summary: string;
  checkedAt: string;
  services: GeminiCapabilityCheckItem[];
  capabilities: GeminiCapabilitiesMatrix;
}

function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
    else break;
  }
}

export function redactSecretsFromText(input: string): string {
  if (!input) return '';
  return input
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/key=[0-9A-Za-z_-]{16,}/gi, 'key=[REDACTED_KEY]');
}

export function stripStudentPiiFromPrompt(input: string): string {
  if (!input) return '';
  return input
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL_ĐÃ_ẨN]')
    .replace(/(?:\+84|0)(?:3|5|7|8|9)\d{8}\b/g, '[SĐT_ĐÃ_ẨN]')
    .replace(
      /\b(?:Mã\s*HS|MSHS|CCCD|CMND)\s*[:#-]?\s*[A-Za-z0-9-]{5,15}\b/gi,
      '[MÃ_ĐỊNH_DANH_ĐÃ_ẨN]'
    );
}

const MAX_PERSONAL_KEY_CACHE_ENTRIES = 120;
const PERSONAL_KEY_FRESH_MS = 5*60_000;
const PERSONAL_KEY_STALE_MS = 24*60*60_000;
const personalKeyCache = new Map<
  string,
  { apiKey: string; last4: string; updatedAt?: string; expiresAt: number; staleUntil: number }
>();

export function invalidatePersonalGeminiKeyCache(uid: string): void {
  if (uid) {
    personalKeyCache.delete(uid);
  }
}

export function createGeminiClientFromKey(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function createGeminiV1BetaClientFromKey(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function runWithConcurrencyLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const safeLimit = Math.max(1, Math.min(limit, items.length || 1));
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function runWorker(): Promise<void> {
    while (nextIdx < items.length) {
      const current = nextIdx++;
      results[current] = await worker(items[current], current);
    }
  }

  await Promise.all(Array.from({ length: safeLimit }, () => runWorker()));
  return results;
}

function classifyGeminiProbeError(err: unknown): {
  status: GeminiServiceCapabilityStatus;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthenticated') ||
    lower.includes('401')
  ) {
    return {
      status: 'invalid_key',
      message: 'API Key không hợp lệ hoặc đã bị thu hồi trên Google AI Studio.',
    };
  }
  if (
    lower.includes('billing') ||
    lower.includes('paid') ||
    lower.includes('not enabled for billing') ||
    lower.includes('limit: 0') ||
    lower.includes('limit:0') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return {
      status: 'billing_required',
      message: 'Tài khoản chưa bật gói trả phí hoặc chưa có quyền dùng dịch vụ này.',
    };
  }
  if (
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('429')
  ) {
    return {
      status: 'quota_exceeded',
      message: 'Dịch vụ này đang hết hạn mức (Quota 429). Hệ thống sẽ tự động dùng phương án dự phòng riêng cho dịch vụ này.',
    };
  }
  if (
    lower.includes('not found') ||
    lower.includes('not_found') ||
    lower.includes('unsupported') ||
    lower.includes('404')
  ) {
    return {
      status: 'unsupported_model',
      message: 'Model chưa được hỗ trợ cho API Key này.',
    };
  }
  return {
    status: 'network_error',
    message: 'Chưa thể kiểm tra do lỗi mạng tạm thời. Thầy/Cô có thể thử lại sau ít giây.',
  };
}

function mapServiceStatusToCapabilityStatus(
  status: GeminiServiceCapabilityStatus
): GeminiCapabilityProbeItem['status'] {
  if (status === 'ready') return 'available';
  if (status === 'unsupported_model') return 'model_unsupported';
  if (status === 'network_error') return 'error';
  return status;
}

function buildCapabilitiesMatrix(
  services: GeminiCapabilityCheckItem[],
  defaultStatus: GeminiCapabilityProbeItem['status'] = 'not_tested',
  defaultMessage = 'Chưa kiểm tra.'
): GeminiCapabilitiesMatrix {
  const byService = new Map<GeminiCapabilityCheckItem['service'], GeminiCapabilityCheckItem>();
  for (const item of services) {
    byService.set(item.service, item);
  }
  const toProbe = (service: GeminiCapabilityCheckItem['service']): GeminiCapabilityProbeItem => {
    const item = byService.get(service);
    if (!item) {
      return { status: defaultStatus, message: defaultMessage };
    }
    return {
      status: mapServiceStatusToCapabilityStatus(item.status),
      message: item.message,
      fallbackNote: item.fallbackLabel
        ? `Dự phòng: ${item.fallbackLabel}`
        : item.billableNote,
    };
  };
  return {
    text: toProbe('text'),
    vision: toProbe('vision'),
    imageGen: toProbe('image_gen'),
    embedding: toProbe('embedding'),
    live: toProbe('live'),
  };
}

/**
 * Granular API Key diagnostics (Item 5):
 * Checks Text, Vision, Embedding, Live, and (ONLY when explicitly opted-in via `testImageGen: true`)
 * Image Generation — distinguishing invalid key, unsupported model, quota exceeded, and billing required.
 * Never performs unauthorized billable image generation probes by default.
 */
export async function probeGeminiApiKeyCapabilities(
  plainApiKey: string,
  options?: { testImageGen?: boolean }
): Promise<GeminiApiKeyCapabilityReport> {
  const cleanKey = String(plainApiKey || '').trim();
  const checkedAt = new Date().toISOString();

  if (!cleanKey || cleanKey.length < 20 || !cleanKey.startsWith('AIza')) {
    const invalidServices: GeminiCapabilityCheckItem[] = [
      {
        service: 'text',
        label: 'AI văn bản & tạo đề',
        status: 'invalid_key',
        message: 'API Key sai định dạng.',
        fallbackLabel: 'Kho dữ liệu Toán 4 nội bộ',
      },
    ];
    return {
      overallValid: false,
      code: 'INVALID_KEY',
      summary: 'Định dạng Gemini API Key chưa đúng. Key hợp lệ thường bắt đầu bằng "AIza...".',
      checkedAt,
      services: invalidServices,
      capabilities: buildCapabilitiesMatrix(invalidServices, 'invalid_key', 'API Key sai định dạng.'),
    };
  }

  const client = createGeminiClientFromKey(cleanKey);
  const services: GeminiCapabilityCheckItem[] = [];

  // 1. Text generation probe (lightweight, tries primary then fallbacks)
  let textReadyModel = '';
  let textStatus: GeminiServiceCapabilityStatus = 'network_error';
  let textMessage = '';
  for (const modelName of GEMINI_FALLBACK_MODELS) {
    try {
      await client.models.generateContent({
        model: modelName,
        contents: 'OK',
      });
      textReadyModel = modelName;
      textStatus = 'ready';
      textMessage = `Hoạt động tốt (${modelName}).`;
      break;
    } catch (err) {
      const c = classifyGeminiProbeError(err);
      textStatus = c.status;
      textMessage = c.message;
      if (c.status === 'invalid_key') break;
    }
  }
  services.push({
    service: 'text',
    label: 'AI văn bản & tạo đề',
    status: textStatus,
    model: textReadyModel || GEMINI_MODEL,
    message: textMessage,
    fallbackLabel: 'Kho dữ liệu Toán 4 nội bộ',
  });

  if (textStatus === 'invalid_key') {
    return {
      overallValid: false,
      code: 'INVALID_KEY',
      summary: 'API Key không hợp lệ hoặc đã bị thu hồi trên Google AI Studio.',
      checkedAt,
      services,
      capabilities: buildCapabilitiesMatrix(
        services,
        'invalid_key',
        'API Key không hợp lệ hoặc đã bị thu hồi.'
      ),
    };
  }

  // 2. Vision / Image analysis capability (shares multimodal Gemini Flash models)
  services.push({
    service: 'vision',
    label: 'Phân tích ảnh & đọc tệp',
    status: textStatus === 'ready' ? 'ready' : textStatus,
    model: textReadyModel || 'gemini-2.5-flash',
    message:
      textStatus === 'ready'
        ? `Sẵn sàng đọc ảnh chụp đề, phiếu bài tập và bảng ma trận (${textReadyModel}).`
        : textMessage,
    fallbackLabel: 'Trình phân tích tài liệu nội bộ (DOCX/XLSX)',
  });

  // 3. Embedding capability (low-cost single-word probe)
  let embedStatus: GeminiServiceCapabilityStatus = 'unsupported_model';
  let embedModel = GEMINI_EMBEDDING_MODEL;
  let embedMessage = '';
  for (const m of GEMINI_EMBEDDING_FALLBACK_MODELS) {
    try {
      const embRes = await client.models.embedContent({
        model: m,
        contents: 'Toán lớp 4 phân số',
      });
      const vals = (embRes as { embeddings?: Array<{ values?: number[] }>; embedding?: { values?: number[] } })
        ?.embeddings?.[0]?.values || (embRes as { embedding?: { values?: number[] } })?.embedding?.values;
      if (Array.isArray(vals) && vals.length > 0) {
        embedStatus = 'ready';
        embedModel = m;
        embedMessage = `Sẵn sàng tìm kiếm & chống trùng lặp ngữ nghĩa (${m}).`;
        break;
      }
    } catch (err) {
      const c = classifyGeminiProbeError(err);
      embedStatus = c.status;
      embedMessage = c.message;
      if (c.status === 'invalid_key' || c.status === 'quota_exceeded') break;
    }
  }
  services.push({
    service: 'embedding',
    label: 'Tìm kiếm & chống trùng ngữ nghĩa',
    status: embedStatus,
    model: embedModel,
    message: embedMessage || 'Chưa hỗ trợ model Embedding; hệ thống dùng so khớp cấu trúc nội bộ.',
    fallbackLabel: 'Bộ so khớp từ khóa & cấu trúc nội bộ',
  });

  // 4. Gemini Live / Vietnamese voice transcription capability
  let liveStatus: GeminiServiceCapabilityStatus = 'not_tested';
  let liveModel = GEMINI_LIVE_TRANSCRIBE_MODELS[0];
  let liveMessage = '';
  if (textReadyModel && GEMINI_LIVE_TRANSCRIBE_MODELS.includes(textReadyModel)) {
    liveStatus = 'ready';
    liveModel = textReadyModel;
    liveMessage = `Sẵn sàng nhận diện giọng nói tiếng Việt Toán học (${liveModel}).`;
  } else if (textStatus === 'ready') {
    liveStatus = 'ready';
    liveModel = textReadyModel;
    liveMessage = `Sẵn sàng nhận diện giọng nói tiếng Việt qua ${textReadyModel}.`;
  } else {
    liveStatus = textStatus;
    liveMessage = textMessage;
  }
  services.push({
    service: 'live',
    label: 'Giọng nói tiếng Việt (Gemini Live)',
    status: liveStatus,
    model: liveModel,
    message: liveMessage,
    fallbackLabel: 'Nhận diện giọng nói trình duyệt (vi-VN)',
  });

  // 5. Image generation capability — NEVER run billable probe unless teacher explicitly opts in!
  if (!options?.testImageGen) {
    services.push({
      service: 'image_gen',
      label: 'Tạo tranh minh họa AI',
      status: 'not_tested',
      model: GEMINI_IMAGE_MODEL,
      message:
        'Chưa kiểm tra để tránh phát sinh chi phí ngoài ý muốn. Bấm "Thử tạo ảnh" khi Thầy/Cô muốn xác minh quyền tạo ảnh AI.',
      fallbackLabel: 'Kho ảnh minh họa nội bộ & Sơ đồ SVG nhiều lớp',
      billableNote: 'Tạo ảnh AI có thể yêu cầu hạn mức hoặc gói trả phí trên Google AI Studio.',
    });
  } else {
    let imgStatus: GeminiServiceCapabilityStatus = 'unsupported_model';
    let imgModel = GEMINI_IMAGE_MODEL;
    let imgMessage = '';
    for (const m of GEMINI_IMAGE_FALLBACK_MODELS) {
      try {
        const res = await client.models.generateContent({
          model: m,
          contents: 'A tiny simple flat blue circle icon on white background, no text',
          config: { responseModalities: ['IMAGE'] },
        });
        const parts = res.candidates?.[0]?.content?.parts || [];
        const hasInlineImg = parts.some((p) => Boolean((p as { inlineData?: { data?: string } }).inlineData?.data));
        if (hasInlineImg) {
          imgStatus = 'ready';
          imgModel = m;
          imgMessage = `Sẵn sàng tạo tranh minh họa thực tế (${m}).`;
          break;
        }
        imgStatus = 'unsupported_model';
        imgMessage = `Model ${m} không trả về dữ liệu hình ảnh.`;
      } catch (err) {
        const c = classifyGeminiProbeError(err);
        imgStatus = c.status;
        imgMessage = c.message;
        if (c.status === 'invalid_key' || c.status === 'billing_required' || c.status === 'quota_exceeded') {
          break;
        }
      }
    }
    services.push({
      service: 'image_gen',
      label: 'Tạo tranh minh họa AI',
      status: imgStatus,
      model: imgModel,
      message: imgMessage,
      fallbackLabel: 'Kho ảnh minh họa nội bộ & Sơ đồ SVG nhiều lớp',
      billableNote: 'Nếu dịch vụ tạo ảnh hết hạn mức hoặc chưa bật trả phí, hệ thống tự dùng kho ảnh nội bộ & SVG.',
    });
  }

  const textOk = textStatus === 'ready';
  const allNonOptionalOk = services.every(
    (s) => s.status === 'ready' || s.status === 'not_tested'
  );

  return {
    overallValid: textOk,
    code: textOk
      ? allNonOptionalOk
        ? undefined
        : 'PARTIAL_READY'
      : textStatus === 'quota_exceeded'
      ? 'QUOTA_EXCEEDED'
      : 'NETWORK_ERROR',
    summary: textOk
      ? allNonOptionalOk
        ? 'API Key hợp lệ và sẵn sàng hỗ trợ tạo đề Toán 4.'
        : 'AI văn bản đã sẵn sàng; một số dịch vụ phụ sẽ tự động dùng phương án dự phòng khi cần.'
      : textMessage,
    checkedAt,
    services,
    capabilities: buildCapabilitiesMatrix(services),
  };
}

export async function verifyGeminiApiKeyLive(plainApiKey: string): Promise<{
  valid: boolean;
  reason?: string;
  code?: 'INVALID_KEY' | 'QUOTA_EXCEEDED' | 'NETWORK_ERROR';
  capabilities?: GeminiApiKeyCapabilityReport;
}> {
  const report = await probeGeminiApiKeyCapabilities(plainApiKey, { testImageGen: false });
  return {
    valid: report.overallValid,
    reason: report.overallValid ? undefined : report.summary,
    code:
      report.code === 'INVALID_KEY' || report.code === 'QUOTA_EXCEEDED' || report.code === 'NETWORK_ERROR'
        ? report.code
        : undefined,
    capabilities: report,
  };
}

export async function getPersonalGeminiKeyStatusOnServer(
  uid: string,
  idToken: string
): Promise<{
  connected: boolean;
  last4: string | null;
  maskedKey: string | null;
  updatedAt?: string;
  cachedDuringOutage?: boolean;
}> {
  if (!uid || uid === 'guest-local' || !idToken) {
    return { connected: false, last4: null, maskedKey: null };
  }

  const cached = personalKeyCache.get(uid);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      connected: true,
      last4: cached.last4,
      maskedKey: maskApiKey(cached.last4),
      updatedAt: cached.updatedAt
    };
  }

  const unavailableStatus=()=>{
    if(cached&&personalKeyCache.get(uid)===cached&&cached.staleUntil>Date.now())return {connected:true,last4:cached.last4,maskedKey:maskApiKey(cached.last4),updatedAt:cached.updatedAt,cachedDuringOutage:true};
    return {connected:false,last4:null,maskedKey:null};
  };
  if(serverFirestoreBudget.blocked)return unavailableStatus();
  try {
    const url = `${getFirestoreBaseUrl()}/user_ai_keys/${encodeURIComponent(uid)}`;
    const res = await firestoreRest(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (!res.ok) {
      if(isFirestoreTransientError({status:res.status}))return unavailableStatus();
      invalidatePersonalGeminiKeyCache(uid);
      return { connected: false, last4: null, maskedKey: null };
    }
    const docData = await res.json();
    const fields = parseFirestoreDocumentFields(docData);
    const encrypted = String(fields.encryptedApiKey || '');
    const connected = Boolean(fields.connected) && Boolean(encrypted);
    if (!connected) {
      invalidatePersonalGeminiKeyCache(uid);
      return { connected: false, last4: null, maskedKey: null };
    }
    let dec;
    try {
      dec = decryptPersonalApiKeyWithMigration(encrypted);
    } catch {
      invalidatePersonalGeminiKeyCache(uid);
      return { connected: false, last4: null, maskedKey: null };
    }
    const plain = dec.plainKey;
    const last4 = String(fields.keyLast4 || getApiKeyLast4(plain));
    const updatedAt = fields.updatedAt ? String(fields.updatedAt) : undefined;

    // Silent migration of legacy v1 envelopes -> v2 server-secret encryption
    if (dec.needsReencrypt) {
      void savePersonalGeminiKeyOnServer({ uid, idToken, plainApiKey: plain }).catch(() => {});
    }

    setBoundedCache(
      personalKeyCache,
      uid,
      {
        apiKey: plain,
        last4,
        updatedAt,
        expiresAt: Date.now()+PERSONAL_KEY_FRESH_MS, staleUntil: Date.now()+PERSONAL_KEY_STALE_MS
      },
      MAX_PERSONAL_KEY_CACHE_ENTRIES
    );
    return {
      connected: true,
      last4,
      maskedKey: maskApiKey(last4),
      updatedAt
    };
  } catch (err) {
    console.warn(
      '[getPersonalGeminiKeyStatusOnServer] failed:',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return isFirestoreTransientError(err)||serverFirestoreBudget.blocked?unavailableStatus():{connected:false,last4:null,maskedKey:null};
  }
}

export async function savePersonalGeminiKeyOnServer(params: {
  uid: string;
  idToken: string;
  plainApiKey: string;
}): Promise<{
  ok: boolean;
  last4?: string;
  maskedKey?: string;
  updatedAt?: string;
  error?: string;
}> {
  const { uid, idToken, plainApiKey } = params;
  if (!uid || uid === 'guest-local' || !idToken) {
    return { ok: false, error: 'Yêu cầu đăng nhập Google hợp lệ trước khi lưu API Key.' };
  }

  const encryptedApiKey = encryptPersonalApiKey(plainApiKey);
  const last4 = getApiKeyLast4(plainApiKey);
  const nowIso = new Date().toISOString();

  try {
    const url = `${getFirestoreBaseUrl()}/user_ai_keys/${encodeURIComponent(uid)}`;
    const res = await firestoreRest(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        fields: {
          userId: toFirestoreValue(uid),
          encryptedApiKey: toFirestoreValue(encryptedApiKey),
          keyLast4: toFirestoreValue(last4),
          connected: toFirestoreValue(true),
          status: toFirestoreValue('connected'),
          verifiedAt: toFirestoreValue(nowIso),
          updatedAt: toFirestoreValue(nowIso)
        }
      })
    });
    if (!res.ok) {
      const errTxt = redactSecretsFromText(await res.text().catch(() => ''));
      console.warn('[savePersonalGeminiKeyOnServer] Firestore error:', res.status, errTxt);
      return { ok: false, error: 'Không thể lưu khóa mã hóa lên máy chủ.' };
    }
    setBoundedCache(
      personalKeyCache,
      uid,
      {
        apiKey: plainApiKey.trim(),
        last4,
        updatedAt: nowIso,
        expiresAt: Date.now()+PERSONAL_KEY_FRESH_MS, staleUntil: Date.now()+PERSONAL_KEY_STALE_MS
      },
      MAX_PERSONAL_KEY_CACHE_ENTRIES
    );
    return {
      ok: true,
      last4,
      maskedKey: maskApiKey(last4),
      updatedAt: nowIso
    };
  } catch (err) {
    console.warn(
      '[savePersonalGeminiKeyOnServer] exception:',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return { ok: false, error: 'Lỗi kết nối khi lưu API Key.' };
  }
}

export async function deletePersonalGeminiKeyOnServer(
  uid: string,
  idToken: string
): Promise<{ ok: boolean; error?: string }> {
  if (!uid || uid === 'guest-local' || !idToken) {
    return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
  }
  invalidatePersonalGeminiKeyCache(uid);
  try {
    const url = `${getFirestoreBaseUrl()}/user_ai_keys/${encodeURIComponent(uid)}`;
    const res = await firestoreRest(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (!res.ok && res.status !== 404) {
      return { ok: false, error: 'Không thể xóa API Key đã lưu.' };
    }
    return { ok: true };
  } catch (err) {
    console.warn(
      '[deletePersonalGeminiKeyOnServer] exception:',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return { ok: false, error: 'Lỗi kết nối khi xóa API Key.' };
  }
}

export async function getPersonalPlainApiKeyForUser(
  authInfo: FirebaseAuthVerificationResult
): Promise<string | null> {
  if (!authInfo.authenticated || !authInfo.uid || authInfo.uid === 'guest-local' || !authInfo.idToken) {
    return null;
  }
  const cached = personalKeyCache.get(authInfo.uid);
  if (cached && cached.expiresAt > Date.now() && cached.apiKey) {
    return cached.apiKey;
  }
  const status = await getPersonalGeminiKeyStatusOnServer(authInfo.uid, authInfo.idToken);
  if (!status.connected) return null;
  const refreshed = personalKeyCache.get(authInfo.uid);
  return refreshed?.apiKey || null;
}

export async function getGeminiClientForUser(
  authInfo: FirebaseAuthVerificationResult
): Promise<GoogleGenAI | null> {
  const plainKey = await getPersonalPlainApiKeyForUser(authInfo);
  return plainKey ? createGeminiClientFromKey(plainKey) : null;
}

export async function getGeminiV1BetaClientForUser(
  authInfo: FirebaseAuthVerificationResult
): Promise<GoogleGenAI | null> {
  const plainKey = await getPersonalPlainApiKeyForUser(authInfo);
  return plainKey ? createGeminiV1BetaClientFromKey(plainKey) : null;
}

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return createGeminiClientFromKey(apiKey);
}

export interface AiClientCandidate {
  ai: GoogleGenAI;
  client?: GoogleGenAI;
  source: 'user_key' | 'server_key';
  clientId?: string;
}

const imageModelCooldownMap = new Map<string, number>();

export function clearImageModelCooldowns(): void {
  imageModelCooldownMap.clear();
}

export function isImageModelInCooldown(clientId: string, modelName: string): boolean {
  const key = `${clientId}::${modelName}`;
  const expiresAt = imageModelCooldownMap.get(key);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    imageModelCooldownMap.delete(key);
    return false;
  }
  return true;
}

export function markImageModelExhausted(
  clientId: string,
  modelName: string,
  isZeroLimit: boolean = false
): void {
  const key = `${clientId}::${modelName}`;
  const ttlMs = isZeroLimit ? 15 * 60_000 : 2 * 60_000;
  imageModelCooldownMap.set(key, Date.now() + ttlMs);
}

/**
 * Returns ordered Gemini clients for image generation/auditing:
 * 1) Teacher's valid personal encrypted key (preferred)
 * 2) Server-side configured GEMINI_API_KEY (transparent fallback if personal key is absent or lacks image model quota/permission)
 */
export async function getImageGenerationClientsForUser(
  authInfo: FirebaseAuthVerificationResult
): Promise<AiClientCandidate[]> {
  const clients: AiClientCandidate[] = [];
  const userClient = await getGeminiClientForUser(authInfo);
  if (userClient) {
    clients.push({
      ai: userClient,
      client: userClient,
      source: 'user_key',
      clientId: `user_key:${authInfo.uid || 'user'}`
    });
  }
  const serverClient = getGeminiClient();
  if (serverClient) {
    clients.push({
      ai: serverClient,
      client: serverClient,
      source: 'server_key',
      clientId: 'server_key:env'
    });
  }
  return clients;
}

function sanitizeParamsPii(
  params: GenerateContentParameters
): GenerateContentParameters {
  if (typeof params.contents === 'string') {
    return {
      ...params,
      contents: stripStudentPiiFromPrompt(params.contents),
    };
  }
  return params;
}

export function isGeminiZeroQuotaError(err: unknown): boolean {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err || '');
  const lower = rawMessage.toLowerCase();
  return (
    /limit\s*[:=]\s*0\b/.test(lower) ||
    /quota_limit.*0\b/.test(lower) ||
    lower.includes('"quota_value":"0"') ||
    lower.includes('free_tier_requests') && lower.includes('limit: 0')
  );
}

export function isGeminiQuotaExhaustedError(err: unknown): boolean {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err || '');
  const lower = rawMessage.toLowerCase();
  return (
    lower.includes('resource_exhausted') ||
    lower.includes('quota exceeded') ||
    lower.includes('quota_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('429') ||
    isGeminiZeroQuotaError(err)
  );
}

function isRetryableGeminiError(err: unknown): boolean {
  if (isGeminiQuotaExhaustedError(err)) return false;
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err || '');
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('401') ||
    lower.includes('403')
  ) {
    return false;
  }
  return true;
}

export function formatFriendlyGeminiErrorMessage(err: unknown): string {
  if (isGeminiQuotaExhaustedError(err)) {
    return 'Hệ thống tạo ảnh hoặc xử lý AI tạm thời hết hạn mức phục vụ. Thầy/Cô có thể thử lại sau hoặc tiếp tục hoàn thiện đề với sơ đồ chuẩn.';
  }
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Kết nối tới dịch vụ AI bị gián đoạn tạm thời.';
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('malformed') ||
    lower.includes('unexpected token') ||
    lower.includes('json')
  ) {
    return 'Phản hồi từ Trợ lý AI chưa đúng định dạng chuẩn. Dữ liệu đang làm việc vẫn được giữ nguyên, Thầy/Cô vui lòng bấm "Thử lại".';
  }
  // Never expose raw API JSON payloads or technical status blobs to teachers
  if (
    rawMessage.trim().startsWith('{') ||
    rawMessage.includes('"error"') ||
    lower.includes('generativelanguage.googleapis.com') ||
    lower.includes('quota') ||
    lower.includes('status":')
  ) {
    return 'Dịch vụ AI tạm thời quá tải hoặc chưa khả dụng với khóa kết nối hiện tại. Thầy/Cô vui lòng thử lại sau.';
  }
  const safeMsg = redactSecretsFromText(rawMessage);
  return safeMsg || 'Kết nối tới dịch vụ AI tạm thời gián đoạn. Thầy/Cô vui lòng bấm "Thử lại".';
}

export function buildGeminiErrorResponse(
  err: unknown,
  extraPayload?: Record<string, unknown>
): Response {
  const isQuota = isGeminiQuotaExhaustedError(err);
  const status = isQuota ? 429 : 503;
  const message = formatFriendlyGeminiErrorMessage(err);
  const safeDetail = isQuota
    ? 'AI_QUOTA_EXCEEDED'
    : err instanceof Error && !err.message.trim().startsWith('{')
      ? redactSecretsFromText(err.message).slice(0, 160)
      : '';

  return Response.json(
    {
      error: message,
      code: isQuota ? 'AI_QUOTA_EXCEEDED' : 'AI_SERVICE_ERROR',
      canRetry: true,
      retryable: isRetryableGeminiError(err),
      detail: safeDetail,
      ...(extraPayload || {}),
    },
    { status }
  );
}

export async function generateGeminiContentWithModelFallback(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  opts?: { perAttemptTimeoutMs?: number }
): Promise<GenerateContentResponse> {
  const sanitizedParams = sanitizeParamsPii(params);
  const modelsToTry = Array.from(
    new Set([params.model || GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS])
  );

  let lastError: unknown = null;
  const maxRetries = Math.max(2, modelsToTry.length - 1);
  const perAttemptMs = opts?.perAttemptTimeoutMs;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const modelName =
      modelsToTry[Math.min(attempt, modelsToTry.length - 1)] || GEMINI_MODEL;
    try {
      const genPromise = ai.models.generateContent({
        ...sanitizedParams,
        model: modelName,
      });
      if (perAttemptMs && perAttemptMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const response = await Promise.race([
            genPromise,
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new Error(`MODEL_ATTEMPT_TIMEOUT:${modelName}`)),
                perAttemptMs
              );
            }),
          ]);
          return response;
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      const response = await genPromise;
      return response;
    } catch (err) {
      lastError = err;
      const lower = (err instanceof Error ? err.message : String(err)).toLowerCase();
      const isModelNotFound =
        lower.includes('not found') ||
        lower.includes('not supported') ||
        lower.includes('404');
      const isAttemptTimeout = lower.includes('model_attempt_timeout');

      if (!isModelNotFound && !isAttemptTimeout && !isRetryableGeminiError(err)) {
        throw err;
      }
      if (attempt >= maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }

  throw lastError || new Error('Không thể kết nối tới dịch vụ AI.');
}

export async function generateGeminiContentStreamWithModelFallback(
  ai: GoogleGenAI,
  params: GenerateContentParameters
): Promise<AsyncGenerator<GenerateContentResponse, void, unknown>> {
  const sanitizedParams = sanitizeParamsPii(params);
  const modelsToTry = Array.from(
    new Set([params.model || GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS])
  );

  let lastError: unknown = null;
  const maxRetries = Math.max(2, modelsToTry.length - 1);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const modelName =
      modelsToTry[Math.min(attempt, modelsToTry.length - 1)] || GEMINI_MODEL;
    try {
      const stream = await ai.models.generateContentStream({
        ...sanitizedParams,
        model: modelName,
      });
      return stream;
    } catch (err) {
      lastError = err;
      const lower = (err instanceof Error ? err.message : String(err)).toLowerCase();
      const isModelNotFound =
        lower.includes('not found') ||
        lower.includes('not supported') ||
        lower.includes('404');

      if (!isModelNotFound && !isRetryableGeminiError(err)) {
        throw err;
      }
      if (attempt >= maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }

  throw lastError || new Error('Không thể khởi tạo luồng phản hồi từ dịch vụ AI.');
}

// ============================================================================
// SERVER-SIDE FIRESTORE REST HELPERS
// ============================================================================

function parseFirestoreValue(val: Record<string, unknown> | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Array<Record<string, unknown>> })
      ?.values;
    return Array.isArray(arr) ? arr.map((item) => parseFirestoreValue(item)) : [];
  }
  if ('mapValue' in val) {
    const fields = (
      val.mapValue as { fields?: Record<string, Record<string, unknown>> }
    )?.fields;
    if (!fields) return {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = parseFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function parseFirestoreDocumentFields(
  docObj: { fields?: Record<string, Record<string, unknown>> } | undefined
): Record<string, unknown> {
  if (!docObj?.fields) return {};
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docObj.fields)) {
    result[k] = parseFirestoreValue(v);
  }
  return result;
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val
          .filter((item) => item !== undefined)
          .map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function getFirestoreBaseUrl(): string {
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${encodeURIComponent(
    databaseId
  )}/documents`;
}

export async function fetchApprovedMatrixFromFirestoreServer(
  examId: string,
  idToken: string
): Promise<{
  found: boolean;
  data?: {
    examId: string;
    userId: string;
    approvedMatrixVersion: number;
    approvedMatrixHash: string;
    approvedAt?: string;
  };
  error?: string;
}> {
  try {
    const url = `${getFirestoreBaseUrl()}/approved_matrices/${encodeURIComponent(
      examId
    )}`;
    const res = await firestoreRest(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) {
      return {
        found: false,
        error:
          'Không tìm thấy bản ma trận đã phê duyệt trên Firestore. Vui lòng nhấn "Phê duyệt ma trận" trước khi tạo đề.',
      };
    }
    const rawDoc = await res.json();
    const parsed = parseFirestoreDocumentFields(rawDoc);
    return {
      found: true,
      data: {
        examId: String(parsed.examId || examId),
        userId: String(parsed.userId || parsed.approvedByUid || ''),
        approvedMatrixVersion: Number(parsed.approvedMatrixVersion || 1),
        approvedMatrixHash: String(parsed.approvedMatrixHash || ''),
        approvedAt: parsed.approvedAt ? String(parsed.approvedAt) : undefined,
      },
    };
  } catch (err) {
    return {
      found: false,
      error:
        err instanceof Error
          ? err.message
          : 'Lỗi truy vấn bản ma trận đã phê duyệt.',
    };
  }
}

/** Read the current saved exams of the authenticated teacher first. Historical
 * version snapshots enrich the exclusion set but cannot invalidate an otherwise
 * complete query of current exams. Never modify/delete old Firestore records here. */
async function readRecentFirestoreHistory(
  userId: string,
  idToken: string,
  excludeExamId?: string,
  options: { includePersonalBank?: boolean; includeArchivedVersions?: boolean } = {}
): Promise<{
  historicalQuestions: Array<Record<string, unknown>>;
  personalQuestionBank: Array<Record<string, unknown>>;
  historicalExams: Array<Record<string, unknown>>;
  historyComplete: boolean;
  historyError?: string;
  archiveHistoryComplete: boolean;
  archiveWarnings: string[];
}> {
  const historicalQuestions: Array<Record<string, unknown>> = [];
  const personalQuestionBank: Array<Record<string, unknown>> = [];
  const historicalExams: Array<Record<string, unknown>> = [];
  const archiveWarnings: string[] = [];
  const result = { historicalQuestions, personalQuestionBank, historicalExams, archiveWarnings };
  if (!userId || !idToken) return { ...result, historyComplete:false, archiveHistoryComplete:false, historyError:'Thiếu xác thực để đọc lịch sử đề.' };
  const headers = { Authorization: `Bearer ${idToken}` };
  // A quota failure trips the shared REST circuit immediately; no retry storm.
  const readWithRetry = (url: string, init: RequestInit = {}, timeout=1500) => firestoreRest(url,init,timeout);
  const getQuestions = (value: unknown) => Array.isArray(value)?value.filter(q=>q&&typeof q==='object') as Array<Record<string,unknown>>:[];
  const codesFor = (value: unknown) => Array.isArray(value)?value.filter(v=>v&&typeof v==='object') as Array<Record<string,unknown>>:value&&typeof value==='object'?Object.values(value).filter(v=>v&&typeof v==='object') as Array<Record<string,unknown>>:[];
  const archiveJobs: Array<{docId:string; versions:Array<Record<string,unknown>>; index:number}> = [];
  // Independent current-document read: no archived version can abort pagination.
  try {
    const pageSize=20;
    {
      const queryRes=await readWithRetry(`${getFirestoreBaseUrl()}:runQuery`,{
        method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify({structuredQuery:{from:[{collectionId:'exams'}],where:{fieldFilter:{field:{fieldPath:'userId'},op:'EQUAL',value:{stringValue:userId}}},orderBy:[{field:{fieldPath:'updatedAt'},direction:'DESCENDING'},{field:{fieldPath:'__name__'},direction:'DESCENDING'}],limit:pageSize}})
      });
      if(!queryRes.ok){
        // Log only the HTTP status; never expose ID tokens or private documents.
        console.warn('[v6-history] Firestore exams query HTTP',queryRes.status);
        throw new Error(`Không đọc được lịch sử đề từ Firestore (HTTP ${queryRes.status}).`);
      }
      const rows=await queryRes.json() as Array<{error?:unknown;document?:{name?:string;fields?:Record<string,Record<string,unknown>>}}>
      if(!Array.isArray(rows)||rows.some(row=>row.error))throw new Error('Phản hồi lịch sử không hợp lệ.');
      const docs=rows.flatMap(row=>row.document?[row.document]:[]);

      for(const doc of docs){
        const ex=parseFirestoreDocumentFields(doc);
        // The actual Firestore document path is authoritative for subcollections.
        const docId=String(doc.name?.split('/').pop()||ex.id||'');
        if(ex.userId!==userId)throw new Error('Bản ghi lịch sử không đúng chủ sở hữu.');
        if(excludeExamId&&(docId===excludeExamId||ex.id===excludeExamId))continue;
        const versions=Array.isArray(ex.versionHistory)?ex.versionHistory.filter(v=>v&&typeof v==='object') as Array<Record<string,unknown>>:[];
        const codes=codesFor(ex.examCodes), questions=getQuestions(ex.questions);
        historicalQuestions.push(...questions,...codes.flatMap(v=>getQuestions(v.questions)));
        historicalExams.push({id:docId,updatedAt:ex.updatedAt,createdAt:ex.createdAt,questions,examCodes:codes,versionHistory:versions,matrix:ex.matrix,matrixSpecificationTable:ex.matrixSpecificationTable,v6UsageHistory:ex.v6UsageHistory});
        for(let i=0;i<versions.length;i++) {
          const v=versions[i];
          historicalQuestions.push(...getQuestions(v.questions),...codesFor(v.examCodes).flatMap(code=>getQuestions(code.questions)));
          if(options.includeArchivedVersions!==false&&v.storedInSubcollection&&!getQuestions(v.questions).length)archiveJobs.push({docId,versions,index:i});
        }
      }
    }
  }catch(e){return {...result,historyComplete:false,archiveHistoryComplete:false,historyError:e instanceof Error&&e.message.includes('lịch sử')?e.message:'Không thể xác minh đầy đủ lịch sử đề. Kiểm tra kết nối và thử lại.'};}
  // Only fetch archives of the recent 20 saved exams, the V6 exclusion window.
  // An undated document remains in the window conservatively. Current questions,
  // all current codes, inline snapshots and persisted usage hashes are retained.
  const hasDate=(ex:Record<string,unknown>)=>Number.isFinite(Date.parse(String(ex.updatedAt??ex.createdAt??'')));
  const recentIds=new Set([...historicalExams.filter(hasDate).sort((a,b)=>Date.parse(String(b.updatedAt??b.createdAt))-Date.parse(String(a.updatedAt??a.createdAt))).slice(0,20),...historicalExams.filter(ex=>!hasDate(ex))].map(ex=>ex.id));
  const recentJobs=archiveJobs.filter(job=>recentIds.has(job.docId)).slice(0, 12);
  let missing=Math.max(0,archiveJobs.filter(job=>recentIds.has(job.docId)).length-recentJobs.length), cursor=0;
  const archiveWorker=async()=>{
    for(;;){
      const job=recentJobs[cursor++];if(!job)return;
      const v=job.versions[job.index],versionId=String(v.versionId||'').replace(/[^a-zA-Z0-9_-]/g,'_');
      if(!versionId){missing++;continue;}
      try{
        const versionRes=await readWithRetry(`${getFirestoreBaseUrl()}/exams/${encodeURIComponent(job.docId)}/versions/${encodeURIComponent(versionId)}`,{headers},3500);
        if(!versionRes.ok){missing++;continue;}
        const snapshot=parseFirestoreDocumentFields(await versionRes.json());
        if(snapshot.userId&&snapshot.userId!==userId){missing++;continue;}
        if(!getQuestions(snapshot.questions).length){missing++;continue;}
        job.versions[job.index]={...v,...snapshot};
        historicalQuestions.push(...getQuestions(snapshot.questions),...codesFor(snapshot.examCodes).flatMap(code=>getQuestions(code.questions)));
      }catch{missing++;}
    }
  };
  await Promise.all(Array.from({length:Math.min(2,recentJobs.length)},()=>archiveWorker()));
  if(missing)archiveWarnings.push(`Không truy xuất được ${missing} bản sao phiên bản cũ. Hệ thống vẫn kiểm tra chống trùng trên đề hiện hành, các mã đề và dấu vết đã lưu; chưa thể đối chiếu đầy đủ nội dung của các bản sao thiếu.`);
  if(options.includePersonalBank!==false){
    try{
      const userRes=await firestoreRest(`${getFirestoreBaseUrl()}/users/${encodeURIComponent(userId)}`,{headers},1500);
      if(userRes.ok){const parsedUser=parseFirestoreDocumentFields(await userRes.json());if(Array.isArray(parsedUser.personalQuestionBank))for(const item of parsedUser.personalQuestionBank)if(item&&typeof item==='object')personalQuestionBank.push(item as Record<string,unknown>);}
    }catch{ /* Personal bank remains optional. */ }
  }
  return {...result,historyComplete:true,archiveHistoryComplete:options.includeArchivedVersions!==false&&missing===0};
}

/** Bounded, optional cloud history. The V6 engine uses device and in-process
 * history even when this cache cannot refresh. Never read question_bank here.
 * Cache entries are isolated by verified UID and never shared across accounts. */
type RecentCloudHistory = Awaited<ReturnType<typeof readRecentFirestoreHistory>>;
const recentCloudHistoryCache = new Map<string,{value:RecentCloudHistory; expiresAt:number}>();
const recentCloudHistoryInFlight = new Map<string,Promise<RecentCloudHistory>>();
const emptyCloudHistory = (message:string):RecentCloudHistory => ({historicalQuestions:[],personalQuestionBank:[],historicalExams:[],historyComplete:false,archiveHistoryComplete:false,archiveWarnings:[],historyError:message});
export async function fetchUserHistoricalQuestionsFromFirestoreServer(
  userId:string,idToken:string,excludeExamId?:string,
  options:{includePersonalBank?:boolean;includeArchivedVersions?:boolean}={}
):Promise<RecentCloudHistory>{
  if(!userId||!idToken)return emptyCloudHistory('Thiếu xác thực để đọc lịch sử đề.');
  const key=JSON.stringify([userId,excludeExamId||'',options.includePersonalBank!==false,options.includeArchivedVersions!==false]);
  const hit=recentCloudHistoryCache.get(key);
  if(serverFirestoreBudget.blocked)return hit?{...hit.value,historyComplete:false,archiveHistoryComplete:false,historyError:'Tạm dừng truy vấn Firestore vì hạn mức hoặc kết nối.'}:emptyCloudHistory('Tạm dừng truy vấn Firestore vì hạn mức hoặc kết nối.');
  if(hit&&hit.expiresAt>Date.now())return hit.value;
  const running=recentCloudHistoryInFlight.get(key);if(running)return running;
  const task=(async()=>{
    let result:RecentCloudHistory;
    try{result=await readRecentFirestoreHistory(userId,idToken,excludeExamId,options);}catch{result=emptyCloudHistory('Chưa đọc được lịch sử đám mây.');}
    if(!result.historyComplete&&hit?.value.historicalExams.length){
      const known=hit.value;result={...result,historicalExams:[...known.historicalExams,...result.historicalExams],historicalQuestions:[...known.historicalQuestions,...result.historicalQuestions]};
    }
    setBoundedCache(recentCloudHistoryCache,key,{value:result,expiresAt:Date.now()+(result.historyComplete?5*60_000:30_000)},100);
    return result;
  })();
  recentCloudHistoryInFlight.set(key,task);
  try{return await task;}finally{recentCloudHistoryInFlight.delete(key);}
}

export async function verifyAdminRoleOnFirestoreServer(
  uid: string,
  idToken: string
): Promise<boolean> {
  if (!uid || !idToken) return false;
  try {
    const res = await firestoreRest(
      `${getFirestoreBaseUrl()}/admins/${encodeURIComponent(uid)}`,
      {
        headers: { Authorization: `Bearer ${idToken}` },
      }
    );
    if (!res.ok) return false;
    const raw = await res.json();
    const parsed = parseFirestoreDocumentFields(raw);
    return parsed.role === 'admin';
  } catch {
    return false;
  }
}

export async function moderateCommunityExamOnFirestoreServer(params: {
  examId: string;
  status: 'approved' | 'rejected';
  moderationNote?: string;
  adminUid: string;
  adminEmail: string;
  idToken: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const docUrl = `${getFirestoreBaseUrl()}/community_exams/${encodeURIComponent(
      params.examId
    )}?updateMask.fieldPaths=moderationStatus&updateMask.fieldPaths=moderationNote&updateMask.fieldPaths=moderatedByUid&updateMask.fieldPaths=moderatedByEmail&updateMask.fieldPaths=updatedAt`;
    const nowIso = new Date().toISOString();
    const res = await firestoreRest(docUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${params.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          moderationStatus: { stringValue: params.status },
          moderationNote: { stringValue: params.moderationNote || '' },
          moderatedByUid: { stringValue: params.adminUid },
          moderatedByEmail: { stringValue: params.adminEmail },
          updatedAt: { stringValue: nowIso },
        },
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: `Firestore trả mã lỗi ${res.status} khi cập nhật trạng thái kiểm duyệt.`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi kết nối Firestore.',
    };
  }
}

export async function interactWithCommunityExamOnFirestoreServer(params: {
  examId: string;
  action: 'like' | 'comment' | 'save' | 'report';
  userId: string;
  authorName?: string;
  commentText?: string;
  commentId?: string;
  idToken: string;
}): Promise<{
  ok: boolean;
  updatedExam?: CommunityExamItem;
  error?: string;
}> {
  try {
    const docUrl = `${getFirestoreBaseUrl()}/community_exams/${encodeURIComponent(
      params.examId
    )}`;
    const getRes = await firestoreRest(docUrl, {
      headers: { Authorization: `Bearer ${params.idToken}` },
    });
    if (!getRes.ok) {
      return { ok: false, error: 'Không tìm thấy đề cộng đồng trên máy chủ.' };
    }
    const rawDoc = await getRes.json();
    const current = parseFirestoreDocumentFields(
      rawDoc
    ) as unknown as CommunityExamItem;

    const likedBy = Array.isArray(current.likedByUids)
      ? [...current.likedByUids]
      : [];
    const comments = Array.isArray(current.comments) ? [...current.comments] : [];
    let likesCount = Number(current.likesCount || 0);
    let savesCount = Number(current.savesCount || 0);
    let reportsCount = Number(current.reportsCount || 0);

    if (params.action === 'like') {
      const idx = likedBy.indexOf(params.userId);
      if (idx >= 0) {
        likedBy.splice(idx, 1);
        likesCount = Math.max(0, likesCount - 1);
      } else {
        likedBy.push(params.userId);
        likesCount += 1;
      }
    } else if (params.action === 'save') {
      savesCount += 1;
    } else if (params.action === 'report') {
      reportsCount += 1;
    } else if (params.action === 'comment') {
      const text = (params.commentText || '').trim();
      if (!text) {
        return { ok: false, error: 'Nội dung bình luận không được để trống.' };
      }
      comments.push({
        id: params.commentId || `cmt-${Date.now()}`,
        userId: params.userId,
        authorName: params.authorName || 'Giáo viên',
        text,
        createdAt: new Date().toISOString(),
      });
    }

    const nowIso = new Date().toISOString();
    const patchUrl = `${docUrl}?updateMask.fieldPaths=likedByUids&updateMask.fieldPaths=likesCount&updateMask.fieldPaths=savesCount&updateMask.fieldPaths=reportsCount&updateMask.fieldPaths=comments&updateMask.fieldPaths=updatedAt`;
    const patchRes = await firestoreRest(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${params.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          likedByUids: toFirestoreValue(likedBy),
          likesCount: toFirestoreValue(likesCount),
          savesCount: toFirestoreValue(savesCount),
          reportsCount: toFirestoreValue(reportsCount),
          comments: toFirestoreValue(comments),
          updatedAt: toFirestoreValue(nowIso),
        },
      }),
    });

    if (!patchRes.ok) {
      return {
        ok: false,
        error: 'Không thể lưu tương tác lên Firestore.',
      };
    }

    return {
      ok: true,
      updatedExam: {
        ...current,
        id: current.id || params.examId,
        likedByUids: likedBy,
        likesCount,
        savesCount,
        reportsCount,
        comments,
        updatedAt: nowIso,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi tương tác cộng đồng.',
    };
  }
}
