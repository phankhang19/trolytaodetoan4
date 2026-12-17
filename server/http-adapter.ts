import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { V6_ENGINE_RELEASE } from '../lib/v6-periodic-policy.mjs';
import { v6ErrorResponse } from './v6-response';

export type ApiHandler = (request: Request) => Response | Promise<Response>;
export type ApiModule = Record<string, unknown>;
export interface ApiRoute {
  methods: readonly string[];
  load: () => Promise<ApiModule>;
}
export type ApiRoutes = ReadonlyMap<string, ApiRoute>;

// Existing uploads support 10 MB files encoded in base64; allow sufficient JSON overhead.
export const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
class HttpError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}
export function pathnameOf(req: IncomingMessage): string {
  // Use a fixed origin; never trust an arbitrary Host header to build a URL.
  return new URL(req.url || '/', 'http://localhost').pathname;
}
export function isApiRequest(req: IncomingMessage): boolean {
  try { const path = pathnameOf(req); return path === '/api' || path.startsWith('/api/'); }
  catch { return false; }
}
function readBody(req: IncomingMessage, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const declared = req.headers['content-length'];
    if (declared && Number(declared) > limit) {
      req.resume(); reject(new HttpError(413, 'Dữ liệu yêu cầu vượt giới hạn cho phép.')); return;
    }
    let size = 0; const chunks: Buffer[] = [];
    let settled = false;
    function cleanup() {
      req.off('data', onData); req.off('end', onEnd); req.off('aborted', onAborted); req.off('error', onError);
    }
    function fail(error: Error) {
      if (settled) return;
      settled = true; cleanup(); reject(error);
    }
    function onData(chunk: Buffer | string) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > limit) { fail(new HttpError(413, 'Dữ liệu yêu cầu vượt giới hạn cho phép.')); req.resume(); return; }
      chunks.push(bytes);
    }
    function onEnd() {
      if (settled) return; settled = true; cleanup();
      resolve(new Uint8Array(Buffer.concat(chunks, size)));
    }
    function onAborted() { fail(new HttpError(400, 'Yêu cầu đã bị ngắt.')); }
    function onError(error: Error) { fail(error); }
    if (req.aborted || req.destroyed) { onAborted(); return; }
    if (req.readableEnded) { onEnd(); return; }
    req.on('data', onData); req.once('end', onEnd); req.once('aborted', onAborted); req.once('error', onError);
  });
}
export async function toWebRequest(req: IncomingMessage, signal?: AbortSignal, limit = MAX_REQUEST_BYTES): Promise<Request> {
  const method = (req.method || 'GET').toUpperCase();
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(key, v);
    else if (value !== undefined) headers.set(key, value);
  }
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.origin !== 'http://localhost') throw new HttpError(400, 'Đường dẫn yêu cầu không hợp lệ.');
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req, limit);
  return new Request(url, { method, headers, body, signal });
}
export async function sendWebResponse(res: ServerResponse, response: Response, head = false): Promise<void> {
  res.statusCode = response.status;
  if (response.statusText) res.statusMessage = response.statusText;
  response.headers.forEach((value, key) => {
    if (!['connection','transfer-encoding','keep-alive','set-cookie','content-length'].includes(key.toLowerCase())) res.setHeader(key, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('set-cookie', cookies);
  if (!res.hasHeader('cache-control')) res.setHeader('cache-control', 'no-store');
  if (!res.hasHeader('x-v6-engine-release')) res.setHeader('x-v6-engine-release', V6_ENGINE_RELEASE);
  if (head || !response.body) { if (response.body) await response.body.cancel(); res.end(); return; }
  // Preserve streaming Gemini responses, instead of buffering or converting them to JSON.
  res.flushHeaders();
  await pipeline(Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>), res);
}
export function createApiHandler(routes: ApiRoutes, limit = MAX_REQUEST_BYTES) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const controller = new AbortController();
    const onClose = () => { if (!res.writableFinished) controller.abort(); };
    res.once('close', onClose);
    try {
      const path = pathnameOf(req).replace(/\/$/, '') || '/';
      const route = routes.get(path);
      if (!route) { req.resume(); await sendWebResponse(res, v6ErrorResponse('API_ENDPOINT_NOT_FOUND', 'Không tìm thấy API.', 404, { retryable: false })); return; }
      const method = (req.method || 'GET').toUpperCase();
      const effective = method === 'HEAD' && route.methods.includes('GET') ? 'GET' : method;
      if (!route.methods.includes(effective)) {
        req.resume(); const allow = [...route.methods, ...(route.methods.includes('GET') ? ['HEAD'] : [])].join(', ');
        await sendWebResponse(res, v6ErrorResponse('API_ENDPOINT_NOT_FOUND', 'Phương thức không được hỗ trợ.', 405, { retryable: false, headers: { Allow: allow } }), method === 'HEAD'); return;
      }
      const request = await toWebRequest(req, controller.signal, limit);
      const module = await route.load();
      const handler = module[effective];
      if (typeof handler !== 'function') throw new Error('API route handler is missing');
      const response = await (handler as ApiHandler)(request);
      if (!(response instanceof Response)) throw new Error('API route did not return Response');
      await sendWebResponse(res, response, method === 'HEAD');
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) { res.destroy(); return; }
      const status = error instanceof HttpError ? error.status : 500;
      // Do not expose request bodies, tokens, API keys, or raw exception stacks.
      if (status === 500) console.error('[api] Handler failed:', error instanceof Error ? error.name : 'UnknownError');
      const message = error instanceof HttpError ? error.message : 'Máy chủ gặp lỗi khi xử lý yêu cầu.';
      const code = status === 413 ? 'MATRIX_VALIDATION_FAILED' : status >= 500 ? 'BACKEND_NOT_READY' : 'INVALID_API_RESPONSE';
      await sendWebResponse(res, v6ErrorResponse(code, message, status, { retryable: status >= 500 }), req.method === 'HEAD');
    } finally { res.off('close', onClose); }
  };
}
