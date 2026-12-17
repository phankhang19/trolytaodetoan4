/** Host gate for the integrated Vite/Express app.
 * AI Studio preview hosts are ais-dev-<id>.<region>.run.app.
 * Never broadly trust all *.run.app or arbitrary user-supplied forwarded hosts.
 */
function hostnameFromHeader(value: string | undefined | null): string | null {
  if (!value || value.length > 253 || /[\s,@\\/]/.test(value)) return null;
  const h = value.trim().toLowerCase();
  if (/^\[::1\](?::\d{1,5})?$/.test(h)) return '::1';
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(h)) return null;
  const hostname = h.replace(/:\d{1,5}$/, '').replace(/\.$/, '');
  if (hostname.startsWith('.') || hostname.includes('..') || hostname.endsWith('-')) return null;
  return hostname;
}

function additionalAllowedHosts(env: NodeJS.ProcessEnv): Set<string> {
  const hosts = new Set<string>();
  if (env.APP_URL) {
    try {
      const url = new URL(env.APP_URL);
      if (url.protocol === 'https:' || url.protocol === 'http:') hosts.add(url.hostname.toLowerCase());
    } catch { /* APP_URL is optional; reject malformed values rather than guessing */ }
  }
  for (const platformHost of [env.RENDER_EXTERNAL_HOSTNAME, env.RAILWAY_PUBLIC_DOMAIN]) {
    const parsed = hostnameFromHeader(platformHost);
    if (parsed) hosts.add(parsed);
  }
  // Explicit, exact hostnames, never wildcard patterns.
  for (const raw of `${env.VITE_ALLOWED_HOSTS || ''},${env.BACKEND_ALLOWED_HOSTS || ''}`.split(',')) {
    const host = hostnameFromHeader(raw.trim());
    if (host) hosts.add(host);
  }
  return hosts;
}

export function isPermittedPreviewHost(value: string | undefined | null, env: NodeJS.ProcessEnv = process.env): boolean {
  const host = hostnameFromHeader(value);
  if (!host) return false;
  if (['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(host)) return true;
  // Restrict the Cloud Run exception to AI Studio's documented preview naming convention.
  if (/^ais-(?:dev|pre)-[a-z0-9-]{8,100}\.[a-z][a-z0-9-]{2,50}\.run\.app$/.test(host)) return true;
  return additionalAllowedHosts(env).has(host);
}

export function explicitViteHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...additionalAllowedHosts(env)];
}
