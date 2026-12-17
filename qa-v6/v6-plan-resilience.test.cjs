'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const {
  V6ApiError,
  isAbortError,
  isBackendConnectionError,
  normalizeApiBaseUrl,
  resolveApiUrl,
  checkBackendReadiness,
  resetBackendReadinessCache
} = require('../lib/api-url.ts');
const {
  parseV6PlanResponse,
  requestV6Plan
} = require('../lib/v6-plan-client.ts');
const { handleApiCors } = require('../server/cors-policy.ts');
const { POST: planRoutePost } = require('../app/api/v6/plan/route.ts');
const { V6_ENGINE_RELEASE } = require('../lib/v6-periodic-policy.mjs');

const SAMPLE_CONFIG = {
  semester: 'HK2',
  examType: 'final_term',
  durationMinutes: 40,
  totalPoints: 10,
  format: 'mcq_and_essay',
  learningScope: 'Từ Bài 1 đến Bài 73 (Cuối năm HK2)',
  startLessonId: 1,
  endLessonId: 73,
  selectedLessonIds: Array.from({ length: 73 }, (_, i) => i + 1),
  levelDistribution: { level1: 40, level2: 40, level3: 20 },
  mcqCount: 6,
  essayCount: 4
};

const SAMPLE_MATRIX_ROW = {
  id: 'm-1',
  topic: 'Số và phép tính',
  subtopic: 'Phép tính với phân số',
  learningObjective: 'Thực hiện phép cộng, trừ phân số',
  lessonIds: [63],
  level1McqCount: 2,
  level1EssayCount: 1,
  level2McqCount: 2,
  level2EssayCount: 2,
  level3McqCount: 2,
  level3EssayCount: 1,
  totalScore: 10
};

test('resolveApiUrl & normalizeApiBaseUrl handle same-origin, GitHub Pages, trailing slashes, and HTTPS enforcement', () => {
  assert.equal(resolveApiUrl('/api/v6/plan', { apiBaseUrl: '', hostname: 'localhost' }), '/api/v6/plan');
  assert.equal(resolveApiUrl('api/_health', { apiBaseUrl: '', hostname: 'ais-dev-demo.us-west1.run.app' }), '/api/_health');

  assert.equal(
    normalizeApiBaseUrl('https://trolytaodetoan4-v6-api.onrender.com///api/'),
    'https://trolytaodetoan4-v6-api.onrender.com'
  );
  assert.equal(
    resolveApiUrl('/api/v6/plan', {
      apiBaseUrl: 'https://trolytaodetoan4-v6-api.onrender.com/',
      hostname: 'phankhang19.github.io',
      protocol: 'https:'
    }),
    'https://trolytaodetoan4-v6-api.onrender.com/api/v6/plan'
  );

  assert.throws(
    () => resolveApiUrl('/api/v6/plan', { apiBaseUrl: '', hostname: 'phankhang19.github.io', protocol: 'https:' }),
    (err) => err instanceof V6ApiError && err.code === 'API_BASE_URL_NOT_CONFIGURED'
  );

  assert.throws(
    () => normalizeApiBaseUrl('http://insecure.example.com', 'https:'),
    (err) => err instanceof V6ApiError && err.code === 'API_BASE_URL_NOT_CONFIGURED'
  );

  assert.equal(
    normalizeApiBaseUrl('http://127.0.0.1:3000/', 'https:'),
    'http://127.0.0.1:3000'
  );

  // GitHub Pages static URL must never be accepted as a backend server URL
  assert.throws(
    () => normalizeApiBaseUrl('https://phankhang19.github.io/trolytaodetoan4/', 'https:'),
    (err) => err instanceof V6ApiError && err.code === 'API_BASE_URL_NOT_CONFIGURED'
  );

  const prevEnv = process.env.VITE_PUBLIC_API_BASE_URL;
  try {
    process.env.VITE_PUBLIC_API_BASE_URL = 'https://phankhang19.github.io/trolytaodetoan4/';
    // On integrated Node hosts (localhost / AI Studio), ignore misconfigured github.io env URL
    assert.equal(
      resolveApiUrl('/api/v6/plan', { hostname: 'localhost', protocol: 'http:' }),
      '/api/v6/plan'
    );
    assert.equal(
      resolveApiUrl('/api/v6/plan', { hostname: 'ais-dev-demo.us-west1.run.app', protocol: 'https:' }),
      '/api/v6/plan'
    );
    // On GitHub Pages itself, fail fast with API_BASE_URL_NOT_CONFIGURED instead of 404 loop
    assert.throws(
      () => resolveApiUrl('/api/v6/plan', { hostname: 'phankhang19.github.io', protocol: 'https:' }),
      (err) => err instanceof V6ApiError && err.code === 'API_BASE_URL_NOT_CONFIGURED'
    );
  } finally {
    if (prevEnv === undefined) delete process.env.VITE_PUBLIC_API_BASE_URL;
    else process.env.VITE_PUBLIC_API_BASE_URL = prevEnv;
  }

  // Connectivity errors allow local draft fallback; version/auth/infeasible rejections do not
  assert.equal(isBackendConnectionError(new V6ApiError('API_BASE_URL_NOT_CONFIGURED', 'missing')), true);
  assert.equal(isBackendConnectionError(new V6ApiError('API_ENDPOINT_NOT_FOUND', '404')), true);
  assert.equal(isBackendConnectionError(new V6ApiError('NETWORK_ERROR', 'offline')), true);
  assert.equal(isBackendConnectionError(new V6ApiError('ENGINE_VERSION_MISMATCH', 'mismatch')), false);
  assert.equal(isBackendConnectionError(new V6ApiError('AUTH_REQUIRED', '401')), false);
  assert.equal(isBackendConnectionError(new V6ApiError('MATRIX_INFEASIBLE', 'infeasible')), false);
});

test('parseV6PlanResponse strictly classifies HTML, JSON errors, missing/mismatched engineRelease, empty matrix, and feasible plans', async () => {
  // 1. Valid 200 feasible plan
  const validRes = new Response(
    JSON.stringify({
      status: 'feasible',
      engineRelease: V6_ENGINE_RELEASE,
      config: SAMPLE_CONFIG,
      matrix: [SAMPLE_MATRIX_ROW]
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
  const parsed = await parseV6PlanResponse(validRes);
  assert.equal(parsed.status, 'feasible');
  assert.equal(parsed.matrix.length, 1);
  assert.equal(parsed.engineRelease, V6_ENGINE_RELEASE);

  // 2. HTML 404/405 -> API_ENDPOINT_NOT_FOUND (never ENGINE_VERSION_MISMATCH)
  for (const status of [404, 405]) {
    await assert.rejects(
      () =>
        parseV6PlanResponse(
          new Response('<!doctype html><html><body>Not Found</body></html>', {
            status,
            headers: { 'content-type': 'text/html' }
          })
        ),
      (err) => err instanceof V6ApiError && err.code === 'API_ENDPOINT_NOT_FOUND'
    );
  }

  // 3. HTML 200/500 -> INVALID_API_RESPONSE (never ENGINE_VERSION_MISMATCH)
  for (const status of [200, 500]) {
    await assert.rejects(
      () =>
        parseV6PlanResponse(
          new Response('<html><body>SPA Fallback</body></html>', {
            status,
            headers: { 'content-type': 'text/html; charset=utf-8' }
          })
        ),
      (err) => err instanceof V6ApiError && err.code === 'INVALID_API_RESPONSE'
    );
  }

  // 4. Malformed or empty JSON -> INVALID_API_RESPONSE
  await assert.rejects(
    () =>
      parseV6PlanResponse(
        new Response('{bad-json', { status: 200, headers: { 'content-type': 'application/json' } })
      ),
    (err) => err instanceof V6ApiError && err.code === 'INVALID_API_RESPONSE'
  );
  await assert.rejects(
    () =>
      parseV6PlanResponse(
        new Response('', { status: 200, headers: { 'content-type': 'application/json' } })
      ),
    (err) => err instanceof V6ApiError && err.code === 'INVALID_API_RESPONSE'
  );

  // 5. Missing engineRelease on 200 JSON -> API_CONTRACT_INVALID (never ENGINE_VERSION_MISMATCH)
  await assert.rejects(
    () =>
      parseV6PlanResponse(
        new Response(
          JSON.stringify({ status: 'feasible', config: SAMPLE_CONFIG, matrix: [SAMPLE_MATRIX_ROW] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      ),
    (err) => err instanceof V6ApiError && err.code === 'API_CONTRACT_INVALID'
  );

  // 6. Real mismatched engineRelease -> ENGINE_VERSION_MISMATCH
  await assert.rejects(
    () =>
      parseV6PlanResponse(
        new Response(
          JSON.stringify({
            status: 'feasible',
            engineRelease: 'v5.0.0-old',
            config: SAMPLE_CONFIG,
            matrix: [SAMPLE_MATRIX_ROW]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      ),
    (err) =>
      err instanceof V6ApiError &&
      err.code === 'ENGINE_VERSION_MISMATCH' &&
      err.serverEngineRelease === 'v5.0.0-old'
  );

  // 7. Empty matrix on feasible 200 -> API_CONTRACT_INVALID
  await assert.rejects(
    () =>
      parseV6PlanResponse(
        new Response(
          JSON.stringify({
            status: 'feasible',
            engineRelease: V6_ENGINE_RELEASE,
            config: SAMPLE_CONFIG,
            matrix: []
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      ),
    (err) => err instanceof V6ApiError && err.code === 'API_CONTRACT_INVALID'
  );

  // 8. Infeasible status -> MATRIX_INFEASIBLE
  await assert.rejects(
    () =>
      parseV6PlanResponse(
        new Response(
          JSON.stringify({
            status: 'infeasible',
            message: 'Không đủ câu hỏi phù hợp.',
            engineRelease: V6_ENGINE_RELEASE
          }),
          { status: 422, headers: { 'content-type': 'application/json' } }
        )
      ),
    (err) => err instanceof V6ApiError && err.code === 'MATRIX_INFEASIBLE'
  );

  // 9. HTTP 401 -> AUTH_REQUIRED
  await assert.rejects(
    () =>
      parseV6PlanResponse(
        new Response(JSON.stringify({ error: 'Phiên hết hạn' }), {
          status: 401,
          headers: { 'content-type': 'application/json' }
        })
      ),
    (err) => err instanceof V6ApiError && err.code === 'AUTH_REQUIRED'
  );
});

test('requestV6Plan checks /api/_health proactively before planning, recovers from 503 BANK_NOT_READY, and classifies network/timeout/abort errors', async () => {
  const originalFetch = global.fetch;
  try {
    // Case A: Proactive /api/_health cold start (503 -> 200) BEFORE /api/v6/plan, plus warm cache reuse
    resetBackendReadinessCache();
    const calls = [];
    let healthCount = 0;
    let planCount = 0;
    const statuses = [];
    global.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/api/_health')) {
        healthCount++;
        if (healthCount === 1) {
          return new Response(
            JSON.stringify({ status: 'data_unavailable', code: 'BANK_NOT_READY', engineRelease: V6_ENGINE_RELEASE }),
            { status: 503, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ status: 'ready', engineRelease: V6_ENGINE_RELEASE }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      planCount++;
      return new Response(
        JSON.stringify({
          status: 'feasible',
          engineRelease: V6_ENGINE_RELEASE,
          config: SAMPLE_CONFIG,
          matrix: [SAMPLE_MATRIX_ROW]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const plan = await requestV6Plan(SAMPLE_CONFIG, 'guest:11111111-1111-4111-8111-111111111111', {
      apiBaseUrl: 'https://api.example.com',
      onStatusMessage: (m) => statuses.push(m)
    });
    assert.equal(plan.status, 'feasible');
    assert.equal(healthCount, 2);
    assert.equal(planCount, 1);
    assert.ok(calls[0].endsWith('/api/_health'));
    assert.ok(calls[1].endsWith('/api/_health'));
    assert.ok(calls[2].endsWith('/api/v6/plan'));
    assert.ok(statuses.length >= 2);

    // Case B: Warm health cache lets subsequent rapid request proceed, and 503 BANK_NOT_READY from /api/v6/plan forces health re-check & retries
    healthCount = 0;
    planCount = 0;
    global.fetch = async (url) => {
      if (String(url).includes('/api/_health')) {
        healthCount++;
        return new Response(
          JSON.stringify({ status: 'ready', engineRelease: V6_ENGINE_RELEASE }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      planCount++;
      if (planCount === 1) {
        return new Response(
          JSON.stringify({ status: 'error', code: 'BANK_NOT_READY', error: 'Đang khởi tạo', engineRelease: V6_ENGINE_RELEASE }),
          { status: 503, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          status: 'feasible',
          engineRelease: V6_ENGINE_RELEASE,
          config: SAMPLE_CONFIG,
          matrix: [SAMPLE_MATRIX_ROW]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };
    const retriedPlan = await requestV6Plan(SAMPLE_CONFIG, 'guest:11111111-1111-4111-8111-111111111111', {
      apiBaseUrl: 'https://api.example.com'
    });
    assert.equal(retriedPlan.status, 'feasible');
    assert.equal(healthCount, 1);
    assert.equal(planCount, 2);

    // Case C: Fail fast before POST /api/v6/plan when /api/_health returns HTML 404 or mismatched engineRelease
    resetBackendReadinessCache();
    planCount = 0;
    global.fetch = async (url) => {
      if (String(url).includes('/api/_health')) {
        return new Response('<html><body>404</body></html>', { status: 404, headers: { 'content-type': 'text/html' } });
      }
      planCount++;
      throw new Error('Should not reach /api/v6/plan');
    };
    await assert.rejects(
      () =>
        requestV6Plan(SAMPLE_CONFIG, 'guest:11111111-1111-4111-8111-111111111111', {
          apiBaseUrl: 'https://api.example.com'
        }),
      (err) => err instanceof V6ApiError && err.code === 'API_ENDPOINT_NOT_FOUND'
    );
    assert.equal(planCount, 0);

    resetBackendReadinessCache();
    global.fetch = async (url) => {
      if (String(url).includes('/api/_health')) {
        return new Response(
          JSON.stringify({ status: 'ready', engineRelease: 'v5.0.0-old' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      planCount++;
      throw new Error('Should not reach /api/v6/plan');
    };
    await assert.rejects(
      () =>
        requestV6Plan(SAMPLE_CONFIG, 'guest:11111111-1111-4111-8111-111111111111', {
          apiBaseUrl: 'https://api.example.com'
        }),
      (err) => err instanceof V6ApiError && err.code === 'ENGINE_VERSION_MISMATCH'
    );
    assert.equal(planCount, 0);

    // Case D: Network failure -> NETWORK_ERROR
    resetBackendReadinessCache();
    global.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(
      () =>
        requestV6Plan(SAMPLE_CONFIG, 'guest:11111111-1111-4111-8111-111111111111', {
          apiBaseUrl: 'https://api.example.com'
        }),
      (err) => err instanceof V6ApiError && err.code === 'NETWORK_ERROR'
    );

    // Case E: Request timeout -> REQUEST_TIMEOUT
    resetBackendReadinessCache();
    global.fetch = async (url, init) => {
      if (String(url).includes('/api/_health')) {
        return new Response(
          JSON.stringify({ status: 'ready', engineRelease: V6_ENGINE_RELEASE }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    };
    await assert.rejects(
      () =>
        requestV6Plan(SAMPLE_CONFIG, 'guest:11111111-1111-4111-8111-111111111111', {
          apiBaseUrl: 'https://api.example.com',
          timeoutMs: 25
        }),
      (err) => err instanceof V6ApiError && err.code === 'REQUEST_TIMEOUT'
    );

    // Case F: Caller AbortSignal -> AbortError
    resetBackendReadinessCache();
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        requestV6Plan(SAMPLE_CONFIG, 'guest:11111111-1111-4111-8111-111111111111', {
          apiBaseUrl: 'https://api.example.com',
          signal: ac.signal
        }),
      (err) => isAbortError(err)
    );
  } finally {
    resetBackendReadinessCache();
    global.fetch = originalFetch;
  }
});

test('CORS policy allows GitHub Pages origin without wildcard and rejects untrusted origins with 403 ACCESS_DENIED', () => {
  function mockReq(method, origin) {
    return { method, headers: origin ? { origin } : {} };
  }
  function mockRes() {
    const headers = {};
    let body = '';
    const emitter = new EventEmitter();
    emitter.statusCode = 200;
    emitter.setHeader = (k, v) => { headers[k.toLowerCase()] = v; };
    emitter.getHeader = (k) => headers[k.toLowerCase()];
    emitter.end = (chunk) => { if (chunk) body += String(chunk); };
    emitter._headers = headers;
    emitter._body = () => body;
    return emitter;
  }

  // Allowed GitHub Pages preflight
  const preRes = mockRes();
  const handledPre = handleApiCors(mockReq('OPTIONS', 'https://phankhang19.github.io'), preRes);
  assert.equal(handledPre, true);
  assert.equal(preRes.statusCode, 204);
  assert.equal(preRes._headers['access-control-allow-origin'], 'https://phankhang19.github.io');
  assert.equal(preRes._headers['vary'], 'Origin');
  assert.notEqual(preRes._headers['access-control-allow-origin'], '*');

  // Allowed GitHub Pages POST
  const okRes = mockRes();
  const handledOk = handleApiCors(mockReq('POST', 'https://phankhang19.github.io'), okRes);
  assert.equal(handledOk, false);
  assert.equal(okRes._headers['access-control-allow-origin'], 'https://phankhang19.github.io');

  // Disallowed origin rejected with 403 JSON
  const badRes = mockRes();
  const handledBad = handleApiCors(mockReq('POST', 'https://evil.example.com'), badRes);
  assert.equal(handledBad, true);
  assert.equal(badRes.statusCode, 403);
  const payload = JSON.parse(badRes._body());
  assert.equal(payload.code, 'ACCESS_DENIED');
  assert.equal(badRes._headers['access-control-allow-origin'], undefined);
});

test('real /api/v6/plan route returns non-empty feasible matrix for Grade 4 Cuoi HK2 (Bai 1-73) with matching engineRelease', async () => {
  const req = new Request('http://127.0.0.1:3000/api/v6/plan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer guest:11111111-1111-4111-8111-111111111111',
      'X-V6-Engine-Release': V6_ENGINE_RELEASE
    },
    body: JSON.stringify({
      config: SAMPLE_CONFIG,
      solve: true,
      historyExams: []
    })
  });

  const res = await planRoutePost(req);
  assert.equal(res.status, 200);
  const result = await parseV6PlanResponse(res);
  assert.equal(result.status, 'feasible');
  assert.equal(result.engineRelease, V6_ENGINE_RELEASE);
  assert.ok(Array.isArray(result.matrix) && result.matrix.length > 0);
});
