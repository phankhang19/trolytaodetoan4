import type { ApiRoute } from './http-adapter';
import { verifyFirebaseAuthHeaderAsync } from '../lib/firebase-server-auth';
import { verifyBankAccess, allowGuestRequest } from '../lib/guest-bank-server';
import { v6ErrorResponse } from './v6-response';
const guestRoutes = new Set(['/api/v6/plan','/api/gemini/generate-exam','/api/gemini/chat','/api/gemini/parse-file','/api/export/svg-to-png']);

// Explicit allowlist. Each original route is loaded only when requested.
const authenticatedRoutes = new Map<string, ApiRoute>([
  ['/api/community/interact', { methods: ['POST'], load: () => import('../app/api/community/interact/route') }],
  ['/api/community/moderate', { methods: ['POST'], load: () => import('../app/api/community/moderate/route') }],
  ['/api/export/svg-to-png', { methods: ['POST'], load: () => import('../app/api/export/svg-to-png/route') }],
  ['/api/gemini/analyze-image', { methods: ['POST'], load: () => import('../app/api/gemini/analyze-image/route') }],
  ['/api/gemini/chat', { methods: ['POST'], load: () => import('../app/api/gemini/chat/route') }],
  ['/api/gemini/embed-search', { methods: ['POST'], load: () => import('../app/api/gemini/embed-search/route') }],
  ['/api/gemini/generate-exam', { methods: ['POST'], load: () => import('../app/api/gemini/generate-exam/route') }],
  ['/api/gemini/generate-image', { methods: ['POST'], load: () => import('../app/api/gemini/generate-image/route') }],
  ['/api/gemini/live', { methods: ['POST'], load: () => import('../app/api/gemini/live/route') }],
  ['/api/gemini/parse-file', { methods: ['POST'], load: () => import('../app/api/gemini/parse-file/route') }],
  ['/api/teacher/gemini-key', { methods: ['GET', 'POST', 'DELETE'], load: () => import('../app/api/teacher/gemini-key/route') }],
  ['/api/v6/plan', { methods: ['POST'], load: () => import('../app/api/v6/plan/route') }],
]);

// Guest sessions may use the bank, deterministic document parsing and sanitized SVG rendering.
// Personal, community, AI image generation and other account routes remain Google-only.
export const apiRoutes = new Map<string, ApiRoute>(Array.from(authenticatedRoutes, ([path, route]): [string, ApiRoute] => [path, {
  methods: route.methods,
  load: async () => Object.fromEntries(route.methods.map(method => [method, async (req: Request) => {
    const access = guestRoutes.has(path) ? await verifyBankAccess(req) : {...await verifyFirebaseAuthHeaderAsync(req),isGuest:false};
    const auth = access;
    if (!auth.authenticated) return v6ErrorResponse('AUTH_REQUIRED', auth.authError || 'Vui lòng đăng nhập Google.', 401, { retryable: false });
    if(access.isGuest&&!allowGuestRequest(access.uid,path))return v6ErrorResponse('RATE_LIMITED', 'Đã vượt giới hạn yêu cầu tạm thời của chế độ khách. Vui lòng thử lại sau một phút.', 429, { retryable: true, headers: { 'Retry-After': '60' } });
    // Fail fast on guest-only unsupported content before loading optional Gemini/Sharp modules.
    if (access.isGuest && path==='/api/gemini/parse-file') {
      const body = await req.clone().json().catch(()=>null) as {fileName?:string;uploadKind?:string;base64Data?:string}|null;
      if (!body || typeof body.fileName !== 'string') return v6ErrorResponse('MATRIX_VALIDATION_FAILED', 'Thiếu tên tệp.', 400, { retryable: false });
      if (/\.(?:pdf|png|jpe?g|webp)$/i.test(body.fileName)) return v6ErrorResponse('ACCESS_DENIED', 'Phân tích PDF/ảnh bằng AI cần tài khoản Google.', 403, { retryable: false, extra: { loginRequired: true } });
      if (typeof body.base64Data !== 'string' || !body.base64Data.trim()) return v6ErrorResponse('MATRIX_VALIDATION_FAILED', 'Tệp đính kèm bị rỗng.', 422, { retryable: false });
      if (body.base64Data.length > 14_500_000) return v6ErrorResponse('MATRIX_VALIDATION_FAILED', 'Tệp đính kèm vượt 10 MB.', 413, { retryable: false });
    }
    if (access.isGuest && path==='/api/export/svg-to-png') {
      const body=await req.clone().json().catch(()=>null) as {svgMarkup?:string}|null;
      if (!body?.svgMarkup?.includes('<svg') || !body.svgMarkup.includes('</svg>')) return v6ErrorResponse('MATRIX_VALIDATION_FAILED', 'Hình SVG không hợp lệ.', 400, { retryable: false });
    }
    const handler = (await route.load())[method];
    if (typeof handler !== 'function') throw new Error('API route handler is missing');
    return handler(req);
  }]))
}]));
