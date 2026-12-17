/** Server-only Firebase authentication. The application accepts Google sign-in exclusively. */
import crypto from 'crypto';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

export interface FirebaseAuthVerificationResult {
  authenticated: boolean;
  uid: string;
  email?: string;
  idToken?: string;
  authError?: string;
}

type GoogleClaims = { uid: string; email: string; exp: number; kid: string; parts: string[] };
type ClaimsResult = { claims: GoogleClaims } | { error: string };
const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const MAX_TOKEN_CACHE_ENTRIES = 250;
const tokenCache = new Map<string, { uid: string; email: string; expiresAt: number }>();
let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

/** Unverified claims are used only to reject invalid tokens, never to authenticate. */
function parseGoogleClaims(token: string): ClaimsResult {
  try {
    const parts = token.split('.');
    if (token.length > 16384 || parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) {
      return { error: 'Định dạng token đăng nhập không hợp lệ.' };
    }
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
      return { error: 'Thuật toán chữ ký token không hợp lệ.' };
    }
    if (!Number.isFinite(payload?.exp) || payload.exp <= now || !Number.isFinite(payload.iat) || payload.iat > now + 300) {
      return { error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' };
    }
    if (!firebaseConfig.projectId || payload.aud !== firebaseConfig.projectId || payload.iss !== `https://securetoken.google.com/${firebaseConfig.projectId}`) {
      return { error: 'Token không thuộc dự án hiện tại.' };
    }
    if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128 || (payload.user_id !== undefined && payload.user_id !== payload.sub)) {
      return { error: 'Mã định danh người dùng không hợp lệ.' };
    }
    if (payload.firebase?.sign_in_provider !== 'google.com') {
      return { error: 'Chỉ chấp nhận tài khoản đăng nhập bằng Google.' };
    }
    return { claims: { uid: payload.sub, email: typeof payload.email === 'string' ? payload.email : '', exp: payload.exp, kid: header.kid, parts } };
  } catch {
    return { error: 'Không thể giải mã cấu trúc token đăng nhập.' };
  }
}

async function getGoogleFirebasePublicCerts(): Promise<Record<string, string> | null> {
  if (certCache && certCache.expiresAt > Date.now()) return certCache.certs;
  try {
    const res = await fetch(CERT_URL, { method: 'GET' });
    if (!res.ok) return null;
    const certs = await res.json() as Record<string, string>;
    const maxAge = (res.headers.get('cache-control') || '').match(/max-age=(\d+)/i);
    certCache = { certs, expiresAt: Date.now() + Math.min(21600, maxAge ? Number(maxAge[1]) : 3600) * 1000 };
    return certs;
  } catch { return null; }
}

/** Verify RS256 signature and all required claims, including the Google sign-in provider. */
export async function verifyFirebaseIdTokenSignature(idToken: string): Promise<{ valid: boolean; uid?: string; email?: string; error?: string }> {
  const parsed = parseGoogleClaims(idToken);
  if ('error' in parsed) return { valid: false, error: parsed.error };
  const c = parsed.claims;
  const certs = await getGoogleFirebasePublicCerts();
  const cert = certs && Object.hasOwn(certs, c.kid) ? certs[c.kid] : undefined;
  if (typeof cert !== 'string') return { valid: false, error: 'Không tìm thấy khóa công khai hợp lệ.' };
  try {
    const valid = crypto.verify('RSA-SHA256', Buffer.from(`${c.parts[0]}.${c.parts[1]}`), cert, Buffer.from(c.parts[2], 'base64url'));
    if (!valid) return { valid: false, error: 'Chữ ký xác thực phiên đăng nhập không hợp lệ.' };
    return { valid: true, uid: c.uid, email: c.email };
  } catch { return { valid: false, error: 'Không thể kiểm tra chữ ký xác thực phiên đăng nhập.' }; }
}

const denied = (authError: string): FirebaseAuthVerificationResult => ({ authenticated: false, uid: '', authError });

/** Authoritative identity lookup also validates the complete ID token. If that service is
 * temporarily unreachable, retain the previous signed-token fallback only for verified Google tokens. */
export async function verifyFirebaseAuthHeaderAsync(req: Request): Promise<FirebaseAuthVerificationResult> {
  const token = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
  if (!token) return denied('Vui lòng đăng nhập bằng tài khoản Google để sử dụng tính năng này.');
  const parsed = parseGoogleClaims(token);
  if ('error' in parsed) return denied(parsed.error);
  const c = parsed.claims;
  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > Date.now()) return { authenticated: true, uid: cached.uid, email: cached.email, idToken: token };
  const remember = (email: string, ttl: number): FirebaseAuthVerificationResult => {
    if (c.exp * 1000 <= Date.now()) return denied('Phiên đăng nhập đã hết hạn.');
    tokenCache.delete(token);
    tokenCache.set(token, { uid: c.uid, email, expiresAt: Math.min(c.exp * 1000, Date.now() + ttl) });
    while (tokenCache.size > MAX_TOKEN_CACHE_ENTRIES) {
      const first = tokenCache.keys().next().value;
      if (first === undefined) break;
      tokenCache.delete(first);
    }
    return { authenticated: true, uid: c.uid, email, idToken: token };
  };
  const sigCheck = await verifyFirebaseIdTokenSignature(token);
  // A verified certificate with a bad signature is a hard rejection.
  if (sigCheck.error === 'Chữ ký xác thực phiên đăng nhập không hợp lệ.') return denied(sigCheck.error);
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token })
    });
    if (res.ok) {
      const data = await res.json() as { users?: Array<{ localId?: string; email?: string; disabled?: boolean }> };
      const user = data.users?.[0];
      // The lookup validates this exact JWT, not just a caller-supplied UID or email.
      if (!user || user.disabled || user.localId !== c.uid) return denied('Tài khoản Google không hợp lệ hoặc đã bị vô hiệu hóa.');
      return remember(user.email || c.email, 60000);
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) return denied('Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  } catch {
    if (sigCheck.valid && sigCheck.uid === c.uid) return remember(c.email, 30000);
  }
  return denied(sigCheck.error || 'Không thể xác thực tài khoản Google. Vui lòng đăng nhập lại.');
}
