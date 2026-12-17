'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { createApiHandler } = require('../server/http-adapter.ts');
const { apiRoutes } = require('../server/routes.ts');
const { withIdentityFixture } = require('./google-auth-fixture.cjs');
const root=path.resolve(__dirname,'..');
const read = rel => readFileSync(path.join(root,rel),'utf8');
function files(dir) {return readdirSync(dir,{withFileTypes:true}).flatMap(f=>f.isDirectory()?files(path.join(dir,f.name)):[path.join(dir,f.name)]);}
async function withServer(routes, fn, limit) {
  const handler=createApiHandler(routes,limit);
  const server=createServer((req,res)=>void handler(req,res));
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try {await fn(`http://127.0.0.1:${server.address().port}`);}
  finally {server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));}
}
const json = data => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
test('React/Vite config and startup scripts, ES2022, no Next.js dependency',()=>{
 const pkg=JSON.parse(read('package.json')), config=JSON.parse(read('tsconfig.json'));
 assert.ok(pkg.dependencies.react && pkg.dependencies['react-dom']); assert.ok(pkg.devDependencies.vite && pkg.devDependencies['@vitejs/plugin-react']);
 assert.equal(pkg.dependencies.next,undefined); assert.equal(pkg.devDependencies['eslint-config-next'],undefined);
 assert.equal(config.compilerOptions.jsx,'react-jsx');assert.equal(config.compilerOptions.target,'ES2022');assert.equal(config.compilerOptions.module,'ESNext');assert.equal(config.compilerOptions.moduleResolution,'bundler');assert.ok(config.compilerOptions.types.includes('vite/client'));assert.ok(config.exclude.includes('app/applet'));assert.ok(config.exclude.includes('_migration_backup'));assert.ok(!config.compilerOptions.plugins);
 assert.match(read('index.html'),/id="root"/); assert.match(read('index.html'),/src="\/src\/main.tsx"/); assert.match(read('src/main.tsx'),/createRoot\(root\)/);
 assert.match(pkg.scripts.dev,/tsx server\.ts/);assert.match(pkg.scripts.build,/vite build/);assert.match(pkg.scripts.start,/--production/);
});
test('All 12 API paths and 14 method pairs registered; original authenticated routes retained',()=>{
 const source=files(path.join(root,'app/api')).filter(f=>f.endsWith('/route.ts'));assert.equal(source.length,12);assert.equal(apiRoutes.size,source.length);
 let methods=0;
 for(const f of source){const rel=path.relative(root,f).replaceAll('\\','/'), url='/'+path.relative(path.join(root,'app'),path.dirname(f)).replaceAll('\\','/');const code=read(rel);const old=read(`_migration_backup/nextjs/${rel}.original.txt`);const expected=old.replace(/^import \{ NextRequest, NextResponse \} from 'next\/server';\n/m,'').replace(/\bNextRequest\b/g,'Request').replace(/\bNextResponse\b/g,'Response');if(rel==='app/api/gemini/generate-image/route.ts'){assert.match(code,/retired:true/);assert.doesNotMatch(code,/generateImage|imagen/i);}else if(rel==='app/api/v6/plan/route.ts'){assert.match(code,/verifyBankAccess\(req\)/);assert.match(code,/historyComplete/);assert.match(code,/preflightV6/);assert.match(code,/reviseV6Matrix/);assert.match(code,/userId:auth.uid/);}else if(rel==='app/api/gemini/generate-exam/route.ts'){assert.match(code,/verifyBankAccess\(req\)/);assert.match(code,/if \(!useSampleData\)/);assert.match(code,/generateV6Draft/);assert.match(code,/V6_ENGINE_RELEASE/);assert.doesNotMatch(code,/process\.env\.V6_BANK_ENGINE/);assert.match(code,/if \(useSampleData === true\)/);}else if(rel==='app/api/gemini/chat/route.ts'){assert.match(code,/verifyBankAccess\(req\)/);assert.match(code,/authInfo.isGuest \? null/);}else if(rel==='app/api/gemini/parse-file/route.ts'){assert.match(code,/verifyBankAccess\(req\)/);assert.match(code,/authCheck\.isGuest/);assert.match(code,/loginRequired:true/);assert.match(code,/getGeminiClientForUser\(authCheck\)/);assert.match(code,/parseExcelBufferToStructuredData/);assert.match(code,/extractDocxTextWithFallback/);}else if(rel==='app/api/teacher/gemini-key/route.ts'){assert.match(code,/cachedDuringOutage: Boolean\(status.cachedDuringOutage\)/);assert.equal(code.replace(',\n      cachedDuringOutage: Boolean(status.cachedDuringOutage)',''),expected);}else{assert.equal(code,expected,`Unexpected business change ${rel}`);}const matches=[...code.matchAll(/export async function (\w+)\(/g)].map(m=>m[1]);assert.deepEqual([...apiRoutes.get(url).methods],matches);methods+=matches.length;}
 assert.equal(methods,14);
 const shared=read('lib/gemini-server.ts');
 const oldShared=read('_migration_backup/nextjs/lib/gemini-server.ts.original.txt').replace(/^import \{ NextRequest, NextResponse \} from 'next\/server';\n/m,'').replace(/\bNextRequest\b/g,'Request').replace(/\bNextResponse\b/g,'Response').replace('    const dec = decryptPersonalApiKeyWithMigration(encrypted);\n    const plain = dec.plainKey;', '    let dec;\n    try {\n      dec = decryptPersonalApiKeyWithMigration(encrypted);\n    } catch {\n      return { connected: false, last4: null, maskedKey: null };\n    }\n    const plain = dec.plainKey;');
 // Authentication was extracted; preserve the rest of the Gemini service exactly.
 const stripOldAuth = text => text.replace("import crypto from 'crypto';\n",'').replace(/export interface FirebaseAuthVerificationResult \{[\s\S]*?\n\}\n\n/,'').replace(/const MAX_TOKEN_CACHE_ENTRIES = 250;[\s\S]*?(?=function setBoundedCache)/,'').replace(/\/\*\*\n \* Cryptographically verifies[\s\S]*?(?=export function redactSecretsFromText)/,'').replace(/\/\*\*\n \* Verifies the Firebase ID token from[\s\S]*?(?=const MAX_PERSONAL_KEY_CACHE_ENTRIES)/,'');
 const stripNewAuth = text => text.replace(/^(?:import type|export type|export) \{[^\n]*\} from '\.\/firebase-server-auth';\n/gm,'');
 // Compare the unchanged Gemini service outside the deliberately revised history reader.
 const stripHistory=text=>text.replace(/\/\*\* (?:Read all saved exams|Read the current saved exams)[\s\S]*?(?=export async function verifyAdminRoleOnFirestoreServer)/,'');
 const stripBudget=text=>text.replace("import { firestoreRest, serverFirestoreBudget } from './firestore-budget';\n",'').replace(/\bfirestoreRest\(/g,'fetch(');
 const oldExports=[...oldShared.matchAll(/export (?:async )?function (\w+)\(/g)].map(m=>m[1]).filter(n=>!['verifyFirebaseAuthHeader','verifyFirebaseAuthHeaderAsync'].includes(n));
 const newExports=new Set([...shared.matchAll(/export (?:async )?function (\w+)\(/g)].map(m=>m[1]));
 for(const name of oldExports)assert.ok(newExports.has(name)||(name==='verifyFirebaseIdTokenSignature'&&shared.includes('verifyFirebaseIdTokenSignature } from \'./firebase-server-auth\'')&&read('lib/firebase-server-auth.ts').includes('export async function verifyFirebaseIdTokenSignature(')),`Removed Gemini service function ${name}`);
 assert.match(shared,/PERSONAL_KEY_STALE_MS/);assert.match(shared,/cachedDuringOutage/);assert.match(shared,/personalKeyCache\.delete/);
 assert.match(shared,/archiveHistoryComplete/);assert.match(shared,/readWithRetry/);assert.match(shared,/Bản ghi lịch sử không đúng chủ sở hữu/);
});
test('Browser fetch endpoints are registered; no Node or Next modules reachable from React entry',()=>{
 const visited=new Set();const external=new Set();const privatePaths=/^(?:app\/api\/|app\/applet\/|server\/|server-bank\/|runtime-data\/|_migration_backup\/|_original_zip18\/|\.aistudio\/|lib\/(?:firebase-server-auth|gemini-server|api-key-crypto|v6-bank-server|guest-bank-server|exam-fallback-engine|file-parser|visual-generator)\.ts$)/;
 function visit(rel){if(visited.has(rel))return;visited.add(rel);assert.ok(!privatePaths.test(rel),`Private browser dependency ${rel}`);if(!/\.tsx?$/.test(rel))return;const code=read(rel);const ast=ts.createSourceFile(rel,code,ts.ScriptTarget.Latest,true);assert.equal(ast.parseDiagnostics.length,0);
 const imports=[];function walk(node){if(ts.isImportDeclaration(node)||ts.isExportDeclaration(node)){if(node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))imports.push(node.moduleSpecifier.text);}if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword&&ts.isStringLiteral(node.arguments[0]))imports.push(node.arguments[0].text);ts.forEachChild(node,walk);}walk(ast);
 for(const spec of imports){if(spec.startsWith('@/')||spec.startsWith('.')){const target=spec.startsWith('@/')?spec.slice(2):path.posix.normalize(path.posix.join(path.posix.dirname(rel),spec));const candidates=[target,target+'.ts',target+'.tsx',target+'.json',target+'/index.ts',target+'/index.tsx'];const found=candidates.find(f=>{try{return require('node:fs').statSync(path.join(root,f)).isFile()}catch{return false}});assert.ok(found,`Unresolved local import ${spec} in ${rel}`);visit(found);}else {assert.ok(!/^next(?:\/|$)|^node:|^(?:fs|path|crypto|child_process|zlib|sharp|module|@google\/genai)$/.test(spec),`Server import ${spec} in ${rel}`);external.add(spec);}}
 for(const m of code.matchAll(/fetch\(\s*['"](\/api\/[^'"]+)['"]/g)){assert.ok(apiRoutes.has(m[1]),`Missing endpoint ${m[1]}`);}
 assert.ok(!/process\.env\.(?:GEMINI_API_KEY|API_KEY_ENCRYPTION_SECRET)/.test(code));}
 visit('src/main.tsx');assert.ok(visited.size>25); console.log('Browser source graph:',visited.size,'local files,',external.size,'external module specifiers');
});
// The following isolated transport handlers test the new HTTP adapter, not Firebase/Gemini.
const testRoutes=new Map([
 ['/api/echo',{methods:['POST'],load:async()=>({POST:async req=>Response.json({body:await req.json(),auth:req.headers.get('authorization'),url:new URL(req.url).pathname},{status:201})})}],
 ['/api/stream',{methods:['GET'],load:async()=>({GET:()=>{let step=0;return new Response(new ReadableStream({pull(controller){if(step===2){controller.close();return;}controller.enqueue(new TextEncoder().encode(step++===0?'Xin ':'chào'));}}),{headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-cache, no-transform'}});}})}],
 ['/api/bad',{methods:['POST'],load:async()=>({POST:()=>{throw Error('private-test-token');}})}],
]);
test('HTTP adapter preserves JSON, authorization and status',async()=>withServer(testRoutes,async base=>{
 const r=await fetch(base+'/api/echo',{...json({a:'Toán 4'}),headers:{'Content-Type':'application/json','Authorization':'Bearer test-only'}});assert.equal(r.status,201);assert.deepEqual(await r.json(),{body:{a:'Toán 4'},auth:'Bearer test-only',url:'/api/echo'});
}));
test('HTTP adapter streams UTF-8 responses and supports HEAD',async()=>withServer(testRoutes,async base=>{
 const r=await fetch(base+'/api/stream');assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/plain/);assert.equal(await r.text(),'Xin chào');const h=await fetch(base+'/api/stream',{method:'HEAD'});assert.equal(h.status,200);assert.equal(await h.text(),'');
}));
test('HTTP adapter returns 404/405/413 and does not leak thrown error details',async()=>withServer(testRoutes,async base=>{
 let r=await fetch(base+'/api/nonexistent');assert.equal(r.status,404);
 r=await fetch(base+'/api/echo');assert.equal(r.status,405);assert.equal(r.headers.get('allow'),'POST');
 r=await fetch(base+'/api/echo',json({text:'x'.repeat(600)}));assert.equal(r.status,413);
 r=await fetch(base+'/api/bad',json({}));assert.equal(r.status,500);assert.ok(!(await r.text()).includes('private-test-token'));
},512));
test('Explicit access required on all APIs; guest sessions are limited to bank and deterministic file/diagram routes',async()=>withServer(apiRoutes,async base=>{
 for(const [url,route] of apiRoutes) for(const method of route.methods){
  const options = method==='GET' ? {method} : {...json({}),method};
  const r=await fetch(base+url,options);assert.equal(r.status,401,url+' '+method);
 }
 for(const action of ['chat','plan','generate']){const r=await fetch(base+'/api/v6/guest/'+action,json({}));assert.equal(r.status,404);}
 const guestHeader={ 'Content-Type':'application/json', Authorization:'Bearer guest:12345678-1234-4234-9234-123456789abc' };
 const guest=await fetch(base+'/api/v6/plan',{...json({mode:'engine_status'}),headers:guestHeader});assert.equal(guest.status,200);
 for(const [url,route] of apiRoutes) if(!['/api/v6/plan','/api/gemini/chat','/api/gemini/generate-exam','/api/gemini/parse-file','/api/export/svg-to-png'].includes(url))for(const method of route.methods){const r=await fetch(base+url,{method,headers:guestHeader,...(method==='GET'?{}:{body:'{}'})});assert.equal(r.status,401,url);}
 // Guest conversion/parsing may be used for exam editing; personal/account routes stay closed.
 const diagram='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="10" y="10" width="80" height="80" fill="none" stroke="black"/></svg>';
 const goodDiagram=await fetch(base+'/api/export/svg-to-png',{...json({svgMarkup:diagram}),headers:guestHeader});assert.equal(goodDiagram.status,200);
 const converted=await goodDiagram.json();assert.ok(Buffer.from(converted.pngBase64,'base64').length>100);
 const forbiddenUpload=await fetch(base+'/api/gemini/parse-file',{...json({fileName:'tai-lieu.pdf',base64Data:'YQ==',uploadKind:'reference_doc'}),headers:guestHeader});assert.equal(forbiddenUpload.status,403);assert.equal((await forbiddenUpload.json()).loginRequired,true);
 const invalidUpload=await fetch(base+'/api/gemini/parse-file',{...json({fileName:'empty.docx',base64Data:'',uploadKind:'reference_doc'}),headers:guestHeader});assert.equal(invalidUpload.status,422);
 const forged=await fetch(base+'/api/v6/plan',{...json({}),headers:{'Content-Type':'application/json',Authorization:'Bearer fake-google'}});assert.equal(forged.status,401);
}));
test('Google provider enforced and actual SVG endpoint still works after login (real sharp; identity fixture)',async()=>withIdentityFixture(async token=>withServer(apiRoutes,async base=>{
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="10" y="10" width="80" height="80" fill="none" stroke="black"/></svg>';
 const signed = (jwt,body={svgMarkup:svg,questionOrder:1}) => ({...json(body),headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt}});
 for(const provider of ['anonymous','password','custom','github.com']){const r=await fetch(base+'/api/export/svg-to-png',signed(token(provider)));assert.equal(r.status,401,provider);}
 for(const claims of [{exp:Math.floor(Date.now()/1000)-1},{aud:'wrong-project'},{qaDisabled:true}]){const r=await fetch(base+'/api/export/svg-to-png',signed(token('google.com',claims)));assert.equal(r.status,401);}
 const jwt=token();const parts=jwt.split('.');parts[2]=Buffer.alloc(256,0).toString('base64url');
 let r=await fetch(base+'/api/export/svg-to-png',signed(parts.join('.')));assert.equal(r.status,401);
 r=await fetch(base+'/api/export/svg-to-png',signed(jwt));assert.equal(r.status,200,await (r.status===200?Promise.resolve(''):r.text()));const d=await r.json();const png=Buffer.from(d.pngBase64,'base64');assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);assert.ok(d.width>0&&d.height>0);
 r=await fetch(base+'/api/export/svg-to-png',signed(jwt,{svgMarkup:'invalid'}));assert.equal(r.status,400);
})));
