'use strict';
// Actual HTTP adapter, bank routes, planner and V6 audits. Only unused Gemini SDK
// imports are stubbed if dependencies are absent; no Google/Firestore calls allowed.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const {createServer}=require('node:http'),{randomUUID}=require('node:crypto');
require('./register-ts.cjs');
const compile=require.extensions['.ts'];
require.extensions['.ts']=(mod,file)=>file.endsWith('/lib/v6-bank-server.ts')?mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.Node16,moduleResolution:ts.ModuleResolutionKind.Node16,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file):compile(mod,file);
try{require.resolve('@google/genai');}catch{const load=Module._load;Module._load=function(name,...args){if(name==='@google/genai')return {Type:new Proxy({},{get:(_,k)=>k}),GoogleGenAI:class{constructor(){throw Error('Unexpected AI SDK call');}}};return load.call(this,name,...args);};}
const {apiRoutes}=require('../server/routes.ts'),{createApiHandler}=require('../server/http-adapter.ts');
const {requestV6Plan}=require('../lib/v6-plan-client.ts'),{bankFetch}=require('../lib/bank-api-path.ts');
const {computeMatrixIntegrityHash,validateExamForExport}=require('../lib/exam-rules.ts');
const {V6_ENGINE_RELEASE}=require('../lib/v6-periodic-policy.mjs');
const {guestHistory,withGuestLock}=require('../lib/guest-bank-server.ts');
const {guestUid,readGuestUsage,mergeGuestUsage,GUEST_HISTORY_LIMIT}=require('../lib/guest-session.ts');
const local=new Map();globalThis.localStorage={getItem:k=>local.get(k)||null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)};
const config={semester:'HK1',examType:'mid_term',durationMinutes:40,totalPoints:10,format:'mcq_and_essay',startLessonId:1,endLessonId:17,selectedLessonIds:Array.from({length:17},(_,i)=>i+1),levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,codeCount:1,additionalRequirements:'Không thêm',className:'4A'};
(async()=>{
 const server=createServer((req,res)=>void createApiHandler(apiRoutes)(req,res));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const nativeFetch=globalThis.fetch;let external=0;globalThis.fetch=(input,init)=>{const u=String(input);if(u.startsWith('/api/'))return nativeFetch(base+u,init);if(u.startsWith(base+'/'))return nativeFetch(input,init);external++;throw Error('Unexpected external request: '+u);};
 const token='guest:'+randomUUID(),other='guest:'+randomUUID();
 const post=(route,body,t=token)=>bankFetch(route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${t}`,'X-V6-Engine-Release':V6_ENGINE_RELEASE},body:JSON.stringify(body)});
 const gen=async(plan,idx,t=token)=>{const cfg={...plan.config,approvedMatrixVersion:1,approvedAt:new Date().toISOString()};const hash=computeMatrixIntegrityHash(plan.matrix,cfg,1);cfg.approvedMatrixHash=hash;const r=await post('/api/gemini/generate-exam',{config:cfg,approvedMatrix:plan.matrix,approvedMatrixVersion:1,approvedMatrixHash:hash,examId:'guest-qa-'+idx,generationSeed:'guest-qa-'+idx},t);const data=await r.json();assert.equal(r.status,200,JSON.stringify(data).slice(0,1500));assert.equal(data.exam.userId,t);assert.equal(data.exam.isGuestTrial,true);assert.equal(validateExamForExport(data.exam,'full_pack').canExport,true);return data;};
 try{
  assert.equal(guestUid('guest:bad'),null);
  assert.equal((await nativeFetch(base+'/api/v6/plan',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
  for(const [url,route] of apiRoutes)if(!['/api/v6/plan','/api/gemini/chat','/api/gemini/generate-exam','/api/gemini/parse-file','/api/export/svg-to-png'].includes(url))for(const method of route.methods){const r=await nativeFetch(base+url,{method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},...(method==='GET'?{}:{body:'{}'})});assert.equal(r.status,401,url);}
  const fileParse=await post('/api/gemini/parse-file',{fileName:'kich-thuoc.pdf',base64Data:'YQ==',uploadKind:'reference_doc'});assert.equal(fileParse.status,403);assert.equal((await fileParse.json()).loginRequired,true);
  const badDiagram=await post('/api/export/svg-to-png',{svgMarkup:'bad'});assert.equal(badDiagram.status,400);
  const chat=await post('/api/gemini/chat',{messages:[{sender:'user',content:'Tạo đề giữa học kì 1'}],currentConfig:config,currentStep:'exam_type'});assert.equal(chat.status,200);console.log('PASS guest chat + protected APIs');
  const fp=new Set(),content=new Set();const count=Number(process.argv[2]||10);
  for(let i=0;i<count;i++){
    const plan=await requestV6Plan(config,token);assert.equal(plan.status,'feasible');
    const data=await gen(plan,i);assert.equal(data.historyPending,false);assert.ok(data.guestUsage.length<=GUEST_HISTORY_LIMIT);
    for(const q of data.exam.questions){assert.ok(!fp.has(q.v6BankFingerprint),'Repeated V6 fingerprint');fp.add(q.v6BankFingerprint);}
    for(const key of data.exam.v6UsageHistory.contentKeys){assert.ok(!content.has(key),'Repeated visible content');content.add(key);}
    assert.ok(readGuestUsage(token).length>0);assert.equal(guestHistory(other).length,0);assert.equal(readGuestUsage(other).length,0);
    assert.equal(data.exam.totalPoints,10);assert.equal(data.exam.questions.length,10);
    console.log(`PASS exam ${i+1}: ${fp.size} unique questions, ${content.size} content keys`);
  }
  // Simulate cache expiration / a fresh worker while browser hashes remain available.
  const oldNow=Date.now;Date.now=()=>oldNow()+25*60*60*1000;
  try{
    assert.equal(guestHistory(token).length,0);const plan=await requestV6Plan(config,token);const data=await gen(plan,'after-cache-expiry');
    for(const q of data.exam.questions){assert.ok(!fp.has(q.v6BankFingerprint));fp.add(q.v6BankFingerprint);}
    for(const k of data.exam.v6UsageHistory.contentKeys){assert.ok(!content.has(k));content.add(k);}
    console.log('PASS history recovered from browser hashes after server cache expiry');
  }finally{Date.now=oldNow;}
  const dualPlan=await requestV6Plan({...config,codeCount:2},other);const dual=await gen(dualPlan,'dual',other);
  assert.equal(dual.exam.examCodes.length,2);const dualFp=dual.exam.examCodes.flatMap(x=>x.questions.map(q=>q.v6BankFingerprint));assert.equal(new Set(dualFp).size,20);assert.equal(dual.exam.v6UsageHistory.contentKeys.length,20);
  console.log('PASS two parallel codes: 20 distinct questions');
  const stored=[...local.values()].join('');assert.ok(!stored.includes('gradingGuide')&&!stored.includes('questions')&&!stored.includes('content":'));assert.equal(external,0);
  const hashes={questionFingerprints:['a'.repeat(64)],contentKeys:[],stemHashes:[],matrixFingerprints:[]};
  assert.equal(mergeGuestUsage(Array.from({length:30},(_,i)=>({id:'x'+i,updatedAt:new Date(Date.now()-i*1000).toISOString(),v6UsageHistory:hashes}))).length,20);
  assert.equal(mergeGuestUsage([{id:'expired',updatedAt:'2000-01-01T00:00:00Z',v6UsageHistory:hashes}]).length,0);
  const order=[];await Promise.all([withGuestLock(token,async()=>{order.push(1);await new Promise(r=>setTimeout(r,10));order.push(2);}),withGuestLock(token,async()=>{order.push(3);})]);assert.deepEqual(order,[1,2,3]);
  console.log(`PASS: ${count+1} audited exams / ${fp.size} fingerprints; hash-only browser data, isolated guest sessions, zero external calls, retention and serialization`);
 }finally{globalThis.fetch=nativeFetch;server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
