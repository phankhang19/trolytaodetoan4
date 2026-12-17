import { V6_ENGINE_RELEASE } from '../lib/v6-periodic-policy.mjs';

export function v6ErrorResponse(
  code: string,
  message: string,
  status: number,
  options: {
    retryable?: boolean;
    extra?: Record<string, unknown>;
    headers?: Record<string, string>;
  } = {}
): Response {
  const retryable = options.retryable ?? (status === 429 || status === 503 || status >= 500);
  return Response.json(
    {
      status: 'error',
      code,
      message,
      error: message,
      engineRelease: V6_ENGINE_RELEASE,
      retryable,
      ...(options.extra || {})
    },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'X-V6-Engine-Release': V6_ENGINE_RELEASE,
        ...(options.headers || {})
      }
    }
  );
}

export function v6JsonResponse(
  data: Record<string, unknown>,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return Response.json(
    {
      ...data,
      engineRelease: V6_ENGINE_RELEASE
    },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'X-V6-Engine-Release': V6_ENGINE_RELEASE,
        ...headers
      }
    }
  );
}
