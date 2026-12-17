import './server/font-environment';
import { createServer as createHttpServer } from 'node:http';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { createApiHandler, isApiRequest } from './server/http-adapter';
import { handleApiCors } from './server/cors-policy';
import { apiRoutes } from './server/routes';
import { isPermittedPreviewHost } from './server/preview-host-policy';
import { V6_ENGINE_RELEASE } from './lib/v6-periodic-policy.mjs';

function startupErrorPage(): string {
  // Deliberately do not interpolate exception messages (paths, secrets, etc.).
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Không thể khởi tạo hệ thống Toán 4</title><style>body{font:16px/1.6 system-ui,sans-serif;background:#f7f9ff;color:#0f172a;margin:0;display:grid;min-height:100vh;place-items:center;padding:20px;box-sizing:border-box}main{background:white;max-width:610px;border:1px solid #cbd5e1;border-radius:16px;padding:25px;box-shadow:0 8px 26px #0f172a0c}h1{font-size:22px;margin:0 0 10px}code{background:#f1f5f9;padding:2px 6px;border-radius:4px}a{color:#4338ca}</style></head><body><main role="alert"><h1>Hệ thống chưa thể khởi tạo</h1><p>Ngân hàng Toán 4 hoặc dữ liệu chạy chưa sẵn sàng. Chưa có đề nào được tạo trong trạng thái này.</p><p>Kiểm tra đủ thư mục <code>server-bank/</code> và <code>runtime-data/</code>, sau đó chạy <code>npm run prepare:runtime</code> và khởi động lại.</p><p>Thông tin kỹ thuật có tại nhật ký máy chủ. Mã kiểm tra: <strong>STARTUP_DATA</strong>.</p><button onclick="location.reload()" style="cursor:pointer;border:0;border-radius:8px;padding:10px 16px;background:#4338ca;color:#fff">Tải lại</button></main></body></html>`;
}

async function main() {
  const root = process.cwd();
  const production = process.argv.includes('--production') || (!process.argv.includes('--dev') && process.env.NODE_ENV === 'production');
  const mode = production ? 'production' : 'development';
  process.env.NODE_ENV = mode;
  // Real environment variables, including AI Studio Secrets, take precedence.
  for (const name of [`.env.${mode}.local`, '.env.local', `.env.${mode}`, '.env']) {
    const file = resolve(root, name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
  const portIndex = process.argv.indexOf('--port');
  const inlinePort = process.argv.find(arg => arg.startsWith('--port='))?.slice('--port='.length);
  const rawPort = process.env.PORT || inlinePort || (portIndex >= 0 ? process.argv[portIndex + 1] : undefined) || '3000';
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');

  // A corrupted/missing bank must not become a silent blank-screen failure.
  let runtimeReady = false;
  try {
    const require = createRequire(resolve(root, 'package.json'));
    require('./scripts/prepare-runtime.cjs').prepareRuntime();
    // Check the complete V6 import chain at startup, not only the large data files.
    // An incomplete AI Studio upload used to pass health-check and fail only when
    // teachers approved a matrix. Fail closed before accepting requests instead.
    const bankBridge = await import('./server-bank/v6/app-bridge.mjs');
    if (typeof bankBridge.getRuntimeBank !== 'function' ||
        typeof bankBridge.planForApp !== 'function' ||
        typeof bankBridge.generateForApp !== 'function') {
      throw new Error('Incomplete server-bank/v6/app-bridge.mjs: required exports are missing');
    }
    const bank = bankBridge.getRuntimeBank();
    if (!Array.isArray(bank?.coreQuestions) || bank.coreQuestions.length < 1000 ||
        !Array.isArray(bank?.profiles) || bank.profiles.length === 0) {
      throw new Error('V6 bank or verified matrix profiles are empty/incomplete');
    }
    runtimeReady = true;
  } catch (error) {
    console.error('[startup:bank] V6 data unavailable:', error instanceof Error ? error.message : 'Unknown error');
  }

  const app = express();
  app.disable('x-powered-by');
  const http = createHttpServer(app);
  // Host checking is performed here before Vite and before APIs; only the
  // dynamic AI Studio preview shape and explicitly configured hosts are accepted.
  app.use((req, res, next) => {
    if (!isPermittedPreviewHost(req.headers.host)) {
      res.status(403).set('Cache-Control', 'no-store').send('Host không được phép.');
      return;
    }
    next();
  });
  if (!production) {
    http.prependListener('upgrade', (req, socket) => {
      if (!isPermittedPreviewHost(req.headers.host)) socket.destroy();
    });
  }

  app.use((req, res, next) => {
    res.setHeader('X-V6-Engine-Release', V6_ENGINE_RELEASE);
    if (isApiRequest(req) || req.path === '/' || req.headers.accept?.includes('text/html')) res.setHeader('Cache-Control', 'no-store');
    if (isApiRequest(req) && handleApiCors(req, res)) return;
    next();
  });

  // Safe diagnostics are available even when the V6 runtime is unavailable.
  app.get('/api/_health', (_req, res) => {
    res.status(runtimeReady ? 200 : 503).set('Cache-Control', 'no-store').json({
      status: runtimeReady ? 'ready' : 'data_unavailable',
      code: runtimeReady ? 'OK' : 'BANK_NOT_READY',
      message: runtimeReady ? 'Hệ thống V6 đã sẵn sàng.' : 'Ngân hàng V6 đang khởi tạo hoặc chưa sẵn sàng.',
      engineRelease: V6_ENGINE_RELEASE,
      mode,
      retryable: !runtimeReady
    });
  });

  if (!runtimeReady) {
    app.use((req, res) => {
      if ((req.method === 'GET' || req.method === 'HEAD') && !isApiRequest(req) && (req.path === '/' || req.headers.accept?.includes('text/html'))) {
        res.status(500).type('html').send(startupErrorPage());
      } else {
        const msg = 'Ngân hàng V6 chưa sẵn sàng. Kiểm tra dữ liệu nguồn và nhật ký khởi chạy.';
        res.status(503).json({
          status: 'error',
          code: 'BANK_NOT_READY',
          message: msg,
          error: msg,
          engineRelease: V6_ENGINE_RELEASE,
          retryable: true
        });
      }
    });
  } else {
    const handleApi = createApiHandler(apiRoutes);
    // The Web Request adapter reads the original request stream; no express.json().
    app.use((req, res, next) => { if (isApiRequest(req)) void handleApi(req, res); else next(); });

    if (!production) {
      // Vite is ONLY exposed through the Express Host gate above. Direct
      // `vite` invocation still uses the separate Vite exact-host check.
      process.env.TOAN4_INTEGRATED_VITE = '1';
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        root,
        configFile: resolve(root, 'vite.config.ts'),
        server: { middlewareMode: true, hmr: process.env.DISABLE_HMR === 'true' ? false : { server: http } },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      http.on('close', () => void vite.close());
    } else {
      const dist = resolve(root, 'dist');
      const index = resolve(dist, 'index.html');
      if (!existsSync(index)) {
        console.error('[startup:build] Missing dist/index.html; run npm run build first.');
        app.use((req, res) => {
          if ((req.method === 'GET' || req.method === 'HEAD') && (req.path === '/' || req.headers.accept?.includes('text/html'))) res.status(500).type('html').send(startupErrorPage());
          else res.status(404).json({ error: 'Không tìm thấy tài nguyên.' });
        });
      } else {
        // Never serve project root, personal data, reference HTML or question banks.
        app.use(express.static(dist, { index: false, dotfiles: 'deny' }));
        app.use((req, res, next) => {
          if (['GET', 'HEAD'].includes(req.method || '') && (req.path === '/' || req.headers.accept?.includes('text/html'))) res.sendFile(index);
          else next();
        });
      }
    }
  }

  app.use((req, res) => {
    if (isApiRequest(req)) {
      const msg = 'Không tìm thấy API.';
      res.status(404).json({
        status: 'error',
        code: 'API_ENDPOINT_NOT_FOUND',
        message: msg,
        error: msg,
        engineRelease: V6_ENGINE_RELEASE,
        retryable: false
      });
      return;
    }
    res.status(404).json({ error: 'Không tìm thấy tài nguyên.' });
  });
  const server = http.listen(port, '0.0.0.0', () => {
    console.log(`[React/Vite + V6 Node API ${V6_ENGINE_RELEASE}] ${mode} http://0.0.0.0:${port}${runtimeReady ? '' : ' (DATA NOT READY)'}`);
  });
  server.on('error', error => { console.error('[server]', error.message); process.exitCode = 1; });
  // Cloud Run / AI Studio can terminate idle previews; close connections cleanly.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      server.close(() => { process.exitCode = 0; });
    });
  }
}
main().catch(error => { console.error('[startup]', error instanceof Error ? error.message : 'Unknown error'); process.exitCode = 1; });
