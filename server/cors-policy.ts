import type { IncomingMessage, ServerResponse } from 'node:http';
import { V6_ENGINE_RELEASE } from '../lib/v6-periodic-policy.mjs';

const STATIC_GITHUB_PAGES_ORIGIN = 'https://phankhang19.github.io';

function normalizeOrigin(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function getAllowedCorsOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const allowed = new Set<string>([STATIC_GITHUB_PAGES_ORIGIN]);

  const appOrigin = normalizeOrigin(env.APP_URL);
  if (appOrigin) allowed.add(appOrigin);

  const rawList = [env.CORS_ALLOWED_ORIGINS, env.ALLOWED_ORIGINS]
    .filter(Boolean)
    .join(',');
  for (const item of rawList.split(',')) {
    const origin = normalizeOrigin(item);
    if (origin) allowed.add(origin);
  }

  return allowed;
}

export function resolvePermittedCorsOrigin(
  originHeader: string | undefined | null,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const origin = normalizeOrigin(originHeader);
  if (!origin) return null;

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    (host === 'localhost' || host === '127.0.0.1' || host === '[::1]')
  ) {
    return parsed.origin;
  }

  if (
    parsed.protocol === 'https:' &&
    /^ais-(?:dev|pre)-[a-z0-9-]{8,100}\.[a-z][a-z0-9-]{2,50}\.run\.app$/.test(host)
  ) {
    return parsed.origin;
  }

  if (getAllowedCorsOrigins(env).has(origin)) {
    return parsed.origin;
  }

  return null;
}

/**
 * Applies strict origin-validated CORS headers before auth checks on /api/* routes.
 * Returns true if the request was fully handled (OPTIONS preflight or rejected origin).
 */
export function handleApiCors(
  req: IncomingMessage,
  res: ServerResponse,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  res.setHeader('Vary', 'Origin');
  res.setHeader('X-V6-Engine-Release', V6_ENGINE_RELEASE);

  const rawOrigin = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
  if (rawOrigin) {
    const permittedOrigin = resolvePermittedCorsOrigin(rawOrigin, env);
    if (!permittedOrigin) {
      if ((req.method || '').toUpperCase() === 'OPTIONS') {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(
          JSON.stringify({
            status: 'error',
            code: 'ACCESS_DENIED',
            message: 'Nguồn truy cập chéo miền không nằm trong danh sách cho phép.',
            error: 'Nguồn truy cập chéo miền không nằm trong danh sách cho phép.',
            engineRelease: V6_ENGINE_RELEASE,
            retryable: false
          })
        );
        return true;
      }
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        JSON.stringify({
          status: 'error',
          code: 'ACCESS_DENIED',
          message: 'Nguồn truy cập chéo miền không nằm trong danh sách cho phép.',
          error: 'Nguồn truy cập chéo miền không nằm trong danh sách cho phép.',
          engineRelease: V6_ENGINE_RELEASE,
          retryable: false
        })
      );
      return true;
    }

    res.setHeader('Access-Control-Allow-Origin', permittedOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-V6-Engine-Release'
    );
    res.setHeader('Access-Control-Expose-Headers', 'X-V6-Engine-Release, Retry-After');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if ((req.method || '').toUpperCase() === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Cache-Control', 'no-store');
    res.end();
    return true;
  }

  return false;
}
