/**
 * Downloads, reassembles, and SHA-256 verifies the sharded static V6 bank under `/v6-bank/`.
 * Works identically at `/` (localhost / AI Studio / Render) and subpath roots like `/trolytaodetoan4/` (GitHub Pages).
 */
import { V6ApiError } from './api-url';
import { V6_ENGINE_RELEASE } from './v6-periodic-policy.mjs';
import { sha256HexAsync } from './v6-engine/sha256.mjs';
import { readCachedBankBundle, writeCachedBankBundle } from './v6-indexeddb';

export interface StaticChunkSpec {
  file: string;
  byteLength: number;
  sha256: string;
}

export interface StaticV6Manifest {
  schemaVersion: string;
  engineRelease: string;
  repairRelease?: string;
  bundleKey: string;
  bank: {
    totalBytes: number;
    sha256: string;
    chunks: StaticChunkSpec[];
  };
  profiles: {
    totalBytes: number;
    sha256: string;
    chunks: StaticChunkSpec[];
  };
  officialSources: StaticChunkSpec;
  lessonCatalog: StaticChunkSpec;
}

export interface VerifiedV6StaticPayload {
  bundleKey: string;
  engineRelease: string;
  bankSha256: string;
  preverifiedBankSha256: boolean;
  bankText: string;
  profilesJson: unknown;
  officialSourcesJson: unknown;
  lessonCatalogJson: unknown;
  source: 'indexeddb' | 'network';
}

export function resolveStaticV6BaseUrl(explicitBase?: string): string {
  if (explicitBase && explicitBase.trim()) {
    return explicitBase.endsWith('/') ? explicitBase : `${explicitBase}/`;
  }
  const viteBase =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: Record<string, string | undefined> }).env?.BASE_URL) ||
    '/';
  const normalizedBase = viteBase.startsWith('/') ? viteBase : `/${viteBase}`;
  const withTrailing = normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${withTrailing}`;
  }
  return withTrailing;
}

export function resolveStaticV6AssetUrl(fileName: string, baseOriginUrl?: string): string {
  const base = resolveStaticV6BaseUrl(baseOriginUrl);
  const cleanFile = fileName.replace(/^\/+/, '');
  if (/^https?:\/\//i.test(base)) {
    return `${base}v6-bank/${cleanFile}`;
  }
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}v6-bank/${cleanFile}`;
}

async function fetchVerifiedBytes(
  url: string,
  fetchFn: typeof fetch,
  expected?: { sha256?: string; byteLength?: number; label?: string }
): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetchFn(url, { cache: 'no-store' });
  } catch (err) {
    throw new V6ApiError(
      'NETWORK_ERROR',
      `Không thể tải tệp dữ liệu ngân hàng V6 (${expected?.label || url}).`,
      { retryable: true, cause: err }
    );
  }

  if (!response.ok) {
    throw new V6ApiError(
      response.status === 404 ? 'API_ENDPOINT_NOT_FOUND' : 'BANK_NOT_READY',
      `Không tìm thấy tệp dữ liệu ngân hàng V6 (${expected?.label || url}, HTTP ${response.status}).`,
      { status: response.status, retryable: response.status >= 500 }
    );
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const buf = new Uint8Array(await response.arrayBuffer());
  if (
    /\btext\/html\b|\bapplication\/xhtml\+xml\b/.test(contentType) ||
    (buf.length > 0 && buf[0] === 0x3c /* '<' */)
  ) {
    throw new V6ApiError(
      'INVALID_API_RESPONSE',
      `Tệp ngân hàng V6 (${expected?.label || url}) trả về HTML thay vì dữ liệu ngân hàng.`,
      { status: response.status, retryable: false }
    );
  }

  if (expected?.byteLength !== undefined && buf.byteLength !== expected.byteLength) {
    throw new V6ApiError(
      'BANK_NOT_READY',
      `Kích thước tệp ngân hàng V6 (${expected.label || url}) không khớp manifest.`,
      { retryable: true }
    );
  }

  if (expected?.sha256) {
    const actualSha = await sha256HexAsync(buf);
    if (actualSha !== expected.sha256) {
      throw new V6ApiError(
        'BANK_NOT_READY',
        `Tệp ngân hàng V6 (${expected.label || url}) không vượt kiểm tra toàn vẹn SHA-256.`,
        { retryable: true }
      );
    }
  }

  return buf;
}

function concatUint8Arrays(parts: Uint8Array[], totalBytes: number): Uint8Array {
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.byteLength;
  }
  if (offset !== totalBytes) {
    throw new V6ApiError('BANK_NOT_READY', 'Tổng dung lượng các mảnh dữ liệu V6 không khớp manifest.', {
      retryable: true
    });
  }
  return combined;
}

async function fetchShardedUtf8Text(
  specs: StaticChunkSpec[],
  totalBytes: number,
  expectedWholeSha256: string,
  label: string,
  fetchFn: typeof fetch,
  baseOriginUrl?: string
): Promise<string> {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const url = resolveStaticV6AssetUrl(spec.file, baseOriginUrl);
    const chunk = await fetchVerifiedBytes(url, fetchFn, {
      sha256: spec.sha256,
      byteLength: spec.byteLength,
      label: `${label} (${i + 1}/${specs.length})`
    });
    parts.push(chunk);
  }
  const fullBytes = concatUint8Arrays(parts, totalBytes);
  const actualWholeSha = await sha256HexAsync(fullBytes);
  if (actualWholeSha !== expectedWholeSha256) {
    throw new V6ApiError(
      'BANK_NOT_READY',
      `Kiểm tra toàn vẹn SHA-256 toàn phần (${label}) thất bại.`,
      { retryable: true }
    );
  }
  return new TextDecoder('utf-8').decode(fullBytes);
}

export async function loadVerifiedV6StaticData(options: {
  baseOriginUrl?: string;
  fetchFn?: typeof fetch;
  forceReload?: boolean;
  skipIndexedDb?: boolean;
  onProgress?: (message: string) => void;
} = {}): Promise<VerifiedV6StaticPayload> {
  const fetchFn = options.fetchFn || globalThis.fetch.bind(globalThis);
  const manifestUrl = resolveStaticV6AssetUrl('manifest.json', options.baseOriginUrl);

  options.onProgress?.('Đang kiểm tra danh mục ngân hàng câu hỏi Toán 4 V6…');
  const manifestBytes = await fetchVerifiedBytes(manifestUrl, fetchFn, { label: 'manifest.json' });
  let manifest: StaticV6Manifest;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8').decode(manifestBytes)) as StaticV6Manifest;
  } catch (err) {
    throw new V6ApiError('INVALID_API_RESPONSE', 'Không thể đọc manifest ngân hàng V6.', {
      retryable: false,
      cause: err
    });
  }

  if (
    !manifest ||
    manifest.schemaVersion !== 'math4-static-v6-manifest/1' ||
    !manifest.bank?.sha256 ||
    !Array.isArray(manifest.bank?.chunks) ||
    !manifest.profiles?.sha256 ||
    !Array.isArray(manifest.profiles?.chunks)
  ) {
    throw new V6ApiError('API_CONTRACT_INVALID', 'Cấu trúc manifest ngân hàng V6 không hợp lệ.');
  }

  if (manifest.engineRelease !== V6_ENGINE_RELEASE) {
    throw new V6ApiError(
      'ENGINE_VERSION_MISMATCH',
      `Phiên bản ngân hàng tĩnh (${manifest.engineRelease}) chưa khớp giao diện (${V6_ENGINE_RELEASE}). Vui lòng tải lại trang.`,
      { serverEngineRelease: manifest.engineRelease }
    );
  }

  if (!options.forceReload && !options.skipIndexedDb) {
    const cached = await readCachedBankBundle(manifest.bundleKey);
    if (cached && cached.bankSha256 === manifest.bank.sha256) {
      const cachedBankSha = await sha256HexAsync(cached.bankText);
      if (cachedBankSha === manifest.bank.sha256) {
        options.onProgress?.('Đã nạp ngân hàng Toán 4 V6 từ bộ nhớ đệm trình duyệt.');
        return {
          bundleKey: cached.bundleKey,
          engineRelease: cached.engineRelease,
          bankSha256: cached.bankSha256,
          preverifiedBankSha256: true,
          bankText: cached.bankText,
          profilesJson: cached.profilesJson,
          officialSourcesJson: cached.officialSourcesJson,
          lessonCatalogJson: cached.lessonCatalogJson,
          source: 'indexeddb'
        };
      }
    }
  }

  options.onProgress?.('Đang tải và xác thực SHA-256 ngân hàng câu hỏi Toán 4 V6…');
  const [bankText, profilesText, officialSourcesBytes, lessonCatalogBytes] = await Promise.all([
    fetchShardedUtf8Text(
      manifest.bank.chunks,
      manifest.bank.totalBytes,
      manifest.bank.sha256,
      'Ngân hàng V6',
      fetchFn,
      options.baseOriginUrl
    ),
    fetchShardedUtf8Text(
      manifest.profiles.chunks,
      manifest.profiles.totalBytes,
      manifest.profiles.sha256,
      'Kho ma trận chuẩn',
      fetchFn,
      options.baseOriginUrl
    ),
    fetchVerifiedBytes(
      resolveStaticV6AssetUrl(manifest.officialSources.file, options.baseOriginUrl),
      fetchFn,
      {
        sha256: manifest.officialSources.sha256,
        byteLength: manifest.officialSources.byteLength,
        label: 'official_sources.json'
      }
    ),
    fetchVerifiedBytes(
      resolveStaticV6AssetUrl(manifest.lessonCatalog.file, options.baseOriginUrl),
      fetchFn,
      {
        sha256: manifest.lessonCatalog.sha256,
        byteLength: manifest.lessonCatalog.byteLength,
        label: 'danh_muc_bai_hoc_yccd_v5.json'
      }
    )
  ]);

  const decoder = new TextDecoder('utf-8');
  const profilesJson = JSON.parse(profilesText);
  const officialSourcesJson = JSON.parse(decoder.decode(officialSourcesBytes));
  const lessonCatalogJson = JSON.parse(decoder.decode(lessonCatalogBytes));

  if (!options.skipIndexedDb) {
    await writeCachedBankBundle({
      bundleKey: manifest.bundleKey,
      engineRelease: manifest.engineRelease,
      bankSha256: manifest.bank.sha256,
      bankText,
      profilesJson,
      officialSourcesJson,
      lessonCatalogJson
    });
  }

  return {
    bundleKey: manifest.bundleKey,
    engineRelease: manifest.engineRelease,
    bankSha256: manifest.bank.sha256,
    preverifiedBankSha256: true,
    bankText,
    profilesJson,
    officialSourcesJson,
    lessonCatalogJson,
    source: 'network'
  };
}
