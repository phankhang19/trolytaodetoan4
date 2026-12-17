import { apiFetch, resolveApiUrl } from './api-url';
import { guestUid, readGuestUsage, recordGuestUsage } from './guest-session';

/** V6 operations are available through scoped bank API routes. */
export function bankApiPath(_uid: string | null | undefined, action: 'plan' | 'generate' | 'chat'): string {
  return action === 'plan' ? '/api/v6/plan' : action === 'generate' ? '/api/gemini/generate-exam' : '/api/gemini/chat';
}

export interface BankFetchInit extends RequestInit {
  timeoutMs?: number;
  apiBaseUrl?: string;
}

/** Attach only compact usage hashes for guest requests; never save exam text. */
export async function bankFetch(input: string, init: BankFetchInit = {}): Promise<Response> {
  const { apiBaseUrl, ...restInit } = init;
  const targetUrl = resolveApiUrl(input, { apiBaseUrl });
  const token = new Headers(restInit.headers).get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];

  if (!guestUid(token) || !token) {
    return apiFetch(targetUrl, { ...restInit, apiBaseUrl });
  }

  let bodyObj: Record<string, unknown> = {};
  if (typeof restInit.body === 'string' && restInit.body.trim()) {
    try {
      const parsed = JSON.parse(restInit.body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        bodyObj = parsed as Record<string, unknown>;
      }
    } catch {
      bodyObj = {};
    }
  }
  // Keep the current draft/explicit revision data; replace the history collection with hashes.
  bodyObj.historyExams = [];
  bodyObj.guestUsage = readGuestUsage(token);

  const response = await apiFetch(targetUrl, {
    ...restInit,
    apiBaseUrl,
    body: JSON.stringify(bodyObj),
    cache: 'no-store'
  });

  if (response.ok && !targetUrl.endsWith('/chat')) {
    try {
      const contentType = response.headers.get('content-type') || '';
      if (!contentType || /\bjson\b/i.test(contentType)) {
        const data = await response.clone().json();
        if (data?.guestUsage) recordGuestUsage(token, data.guestUsage);
      }
    } catch {
      // Ignore non-JSON body when cloning for guest usage tracking
    }
  }
  return response;
}
