'use strict';
// Regression gate for phase 1. This is source/runtime QA, not a substitute for React build.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync,existsSync,statSync}=require('node:fs');
const {resolve,join}=require('node:path');
const root=resolve(__dirname,'..');
const read=p=>readFileSync(join(root,p),'utf8');
require('./register-ts.cjs');
const {isPermittedPreviewHost,explicitViteHosts}=require('../server/preview-host-policy.ts');
const {prepareRuntime}=require('../scripts/prepare-runtime.cjs');

test('V6 question bank, matrix library and recovery manifest stay byte-for-byte valid',()=>{
 const manifest=JSON.parse(read('runtime-data/manifest.json'));
 assert.equal(manifest.schema,1);
 assert.equal(manifest.files.length,2);
 for(const asset of ['server-bank/ngan_hang_toan4_v6.txt','server-bank/matrix_library/profiles.json']){
  assert.ok(existsSync(join(root,asset)),asset);
  assert.ok(statSync(join(root,asset)).size>1_000_000,asset);
 }
 const result=prepareRuntime();
 assert.equal(result.length,2);
 assert.ok(result.every(r=>r.status==='verified'));
});

test('Recognized AI Studio preview hosts are allowed; arbitrary hosts are denied',()=>{
 const env={APP_URL:'https://my-school.ai.studio',VITE_ALLOWED_HOSTS:'preview.school.edu.vn,127.0.0.1'};
 for(const h of [
  'localhost:3000','127.0.0.1:3000','[::1]:3000',
  'ais-dev-oa5iigrwyrrvklpqaag7tk-200078015985.asia-northeast1.run.app',
  'ais-dev-hverp5lyd4hckxocf5s2iu-35240898887.europe-west3.run.app',
  'my-school.ai.studio','preview.school.edu.vn:443'
 ]) assert.equal(isPermittedPreviewHost(h,env),true,`Expected allow ${h}`);
 for(const h of [
  '',undefined,'evil.example','other.run.app','ais-dev-foo.run.app',
  'ais-dev-abcd123456.run.app.evil.com','example.com@localhost','evil.example,localhost',
  'school.ai.studio','not-preview.school.edu.vn','my-school.ai.studio.attacker.org',
  'other.aistudio.google.com', '127.0.0.1:999999','evil.example/path'
 ]) assert.equal(isPermittedPreviewHost(h,env),false,`Expected deny ${h}`);
 assert.deepEqual(explicitViteHosts(env).sort(),['my-school.ai.studio','preview.school.edu.vn','127.0.0.1'].sort());
});

test('Original UI path and all runtime-critical API/backend modules are preserved',()=>{
 assert.match(read('src/App.tsx'),/import RootLayout from '@\/app\/layout'/);
 assert.match(read('src/App.tsx'),/import HomePage from '@\/app\/page'/);
 assert.match(read('app/page.tsx'),/import \{ Sidebar \}/);
 assert.match(read('app/page.tsx'),/import \{ TopNav \}/);
 for(const rel of [
  'server.ts','server/routes.ts','server/http-adapter.ts','server/preview-host-policy.ts',
  'lib/guest-bank-server.ts','lib/v6-bank-server.ts','lib/exam-rules.ts',
  'server-bank/v6/visuals.mjs','server-bank/v6/selection.mjs',
  'app/api/gemini/generate-exam/route.ts','app/api/v6/plan/route.ts',
  'components/exam-detail-view.tsx','components/question-structure-editor.tsx',
  'lib/docx-export.ts','lib/auth-context.tsx','firebase-applet-config.json'
 ]) assert.ok(existsSync(join(root,rel)),rel);
});

test('Blank screen recovery is visible even if JS fails to import or a provider throws',()=>{
 assert.match(read('index.html'),/startup-watchdog\.js/);
 assert.match(read('src/main.tsx'),/StartupErrorBoundary/);
 assert.match(read('src/main.tsx'),/createRoot\(root\)/);
 assert.match(read('public/startup-watchdog.js'),/setTimeout\(showFallback, 15000\)/);
 assert.match(read('server.ts'),/startupErrorPage/);
 assert.match(read('server.ts'),/api\/_health/);
});

test('No leftover old visual UI, caches or reference banks in deployment files',()=>{
 for(const rel of ['.aistudio','_original_zip18','public/assets/aistudio','ngan_hang_toan4_v5.txt','xem_ngan_hang_v6.html','PATCH_MANIFEST.json','bun.lock']){
  assert.equal(existsSync(join(root,rel)),false,`Unexpected legacy source: ${rel}`);
 }
 const vite=read('vite.config.ts');
 assert.match(vite,/privateDirs/);
 assert.match(vite,/envPrefix:'VITE_PUBLIC_'/);
 assert.match(vite,/explicitViteHosts/);
 assert.match(read('server.ts'),/isPermittedPreviewHost\(req\.headers\.host\)/);
});
