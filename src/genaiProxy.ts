import { apiFetch } from '../lib/api-url';
import { parseV6JsonResponse } from '../lib/v6-plan-client';

/**
 * Client-side proxy helper for server-side Gemini endpoints.
 * Keeps API credentials strictly on the server while supporting optional auth tokens.
 */
export interface GenAIProxyOptions {
  endpoint?: string;
  model?: string;
  token?: string | null;
  payload?: Record<string, unknown>;
  signal?: AbortSignal;
}

export async function callGenAIProxy<T = unknown>(
  prompt: string,
  options: GenAIProxyOptions = {}
): Promise<T> {
  const {
    endpoint = '/api/gemini/generate-exam',
    model,
    token,
    payload = {},
    signal
  } = options;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await apiFetch(endpoint, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      prompt,
      ...(model ? { model } : {}),
      ...payload
    })
  });

  return parseV6JsonResponse<T>(res);
}
