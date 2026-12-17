import type { ApiRoute } from './http-adapter';
import { verifyFirebaseAuthHeaderAsync } from '../lib/firebase-server-auth';
import { verifyBankAccess, allowGuestRequest } from '../lib/guest-bank-server';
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
    if (!auth.authenticated) return Response.json({ error: auth.authError || 'Vui lòng đăng nhập Google.' }, { status: 401 });
    if(access.isGuest&&!allowGuestRequest(access.uid,path))return Response.json({error:'Đã vượt giới hạn yêu cầu tạm thời của chế độ khách. Vui lòng thử lại sau một phút.'},{status:429,headers:{'Retry-After':'60'}});
    // Fail fast on guest-only unsupported content before loading optional Gemini/Sharp modules.
    if (access.isGuest && path==='/api/gemini/parse-file') {
      const body = await req.clone().json().catch(()=>null) as {fileName?:string;uploadKind?:string;base64Data?:string}|null;
      if (!body || typeof body.fileName !== 'string') return Response.json({error:'Thiếu tên tệp.'},{status:400});
      if (/\.(?:pdf|png|jpe?g|webp)$/i.test(body.fileName)) return Response.json({error:'Phân tích PDF/ảnh bằng AI cần tài khoản Google.',loginRequired:true},{status:403});
      if (typeof body.base64Data !== 'string' || !body.base64Data.trim()) return Response.json({error:'Tệp đính kèm bị rỗng.'},{status:422});
      if (body.base64Data.length > 14_500_000) return Response.json({error:'Tệp đính kèm vượt 10 MB.'},{status:413});
    }
    if (access.isGuest && path==='/api/export/svg-to-png') {
      const body=await req.clone().json().catch(()=>null) as {svgMarkup?:string}|null;
      if (!body?.svgMarkup?.includes('<svg') || !body.svgMarkup.includes('</svg>')) return Response.json({error:'Hình SVG không hợp lệ.'},{status:400});
    }
    const handler = (await route.load())[method];
    if (typeof handler !== 'function') throw new Error('API route handler is missing');
    return handler(req);
  }]))
}]));
