'use strict';
// Runs the actual authenticated HTTP routes, browser plan client, V6 engine and
// grading/export gate. Only external identity, Firestore and (when unavailable)
// unused Gemini SDK imports are isolated. Any attempted Gemini generation fails.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { createServer } = require('node:http');
require('./register-ts.cjs');
const compile = require.extensions['.ts'];
require.extensions['.ts'] = (mod,file) => file.endsWith('/lib/v6-bank-server.ts') ? mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.Node16,moduleResolution:ts.ModuleResolutionKind.Node16,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file) : compile(mod,file);
let sdkFixture=false;
try { require.resolve('@google/genai'); } catch {
  sdkFixture=true;
  const load=Module._load;
  Module._load=function(name,...args){
    if(name==='@google/genai')return {Type:new Proxy({}, {get:(_,key)=>key}),GoogleGenAI:class{constructor(){throw new Error('Unexpected Gemini client construction in V6-only test');}}};
    return load.call(this,name,...args);
  };
}
const {apiRoutes}=require('../server/routes.ts');
const {createApiHandler}=require('../server/http-adapter.ts');
const {withIdentityFixture}=require('./google-auth-fixture.cjs');
const {requestV6Plan,isCurrentV6Exam}=require('../lib/v6-plan-client.ts');
const {advanceConversationStep}=require('../lib/conversation-machine.ts');
const {expandMatrixToSlots,deriveMatrixRowsFromSpecificationSlots}=require('../lib/curriculum-data.ts');
const {computeMatrixIntegrityHash,validateExamForExport}=require('../lib/exam-rules.ts');
const {auditV6Specification}=require('../lib/professional-exam-audit.ts');
const {generateExamDocxBytesAsync}=require('../lib/docx-export.ts');
const {V6_ENGINE_RELEASE}=require('../lib/v6-periodic-policy.mjs');
const {compactExamHistory}=require('../lib/v6-history.ts');
const configFor=(semester,examType,endLessonId,extra={})=>({semester,examType,durationMinutes:35,totalPoints:10,format:'mcq_and_essay',learningScope:`Bài 1 đến bài ${endLessonId}`,startLessonId:1,endLessonId,selectedLessonIds:Array.from({length:endLessonId},(_,i)=>i+1),levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,additionalRequirements:'Không thêm',className:'4A',schoolName:'Trường Tiểu học',...extra});
const out=process.argv[2]&&path.resolve(process.argv[2]);
(async()=>{
 const handler=createApiHandler(apiRoutes),server=createServer((req,res)=>void handler(req,res));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 const saved=[],summary=[];
 try { await withIdentityFixture(async makeToken=>{
  const token=makeToken(),identityFetch=globalThis.fetch;
  let historyAvailable=true,historyFailureStatus=503,oldServer=false,failNextHistory=0,historyDocs=[],archiveReads=0,historyReads=0,cloudCalls=0;
  const originalNow=Date.now;let clockOffset=0;Date.now=()=>originalNow()+clockOffset;
  const advanceClock=()=>{clockOffset+=6*60_000;};
  const firestoreValue=x=>x===null?{nullValue:null}:typeof x==='string'?{stringValue:x}:typeof x==='boolean'?{booleanValue:x}:typeof x==='number'?{doubleValue:x}:Array.isArray(x)?{arrayValue:{values:x.map(firestoreValue)}}:{mapValue:{fields:Object.fromEntries(Object.entries(x||{}).filter(([,v])=>v!==undefined).map(([k,v])=>[k,firestoreValue(v)]))}};
  const historyDoc=(id,ex)=>({document:{name:'projects/fixture/databases/(default)/documents/exams/'+id,fields:firestoreValue(ex).mapValue.fields}});
  globalThis.fetch=async(input,init)=>{
   const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
   if(url.startsWith('https://firestore.googleapis.com/')){
     cloudCalls++;
     if(url.endsWith(':runQuery')){historyReads++;const query=JSON.parse(init.body).structuredQuery;assert.equal(query.limit,20);assert.equal(query.from[0].collectionId,'exams');if(failNextHistory>0){failNextHistory--;return Response.json({}, {status:503});}return historyAvailable?Response.json(historyDocs):Response.json({}, {status:historyFailureStatus});}
     if(url.includes('/versions/'))archiveReads++;
     return Response.json({}, {status:404});
   }
   if(url==='/api/v6/plan'&&oldServer)return Response.json({status:'feasible',config:{},matrix:[{}]});
   if(url.startsWith('/api/'))return identityFetch(base+url,init);
   return identityFetch(input,init);
  };
  const post=async(route,body,release=V6_ENGINE_RELEASE)=>{
   const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'X-V6-Engine-Release':release},body:JSON.stringify(body)});
   return {status:r.status,data:await r.json()};
  };
  const gen=async(plan,id,history,codeCount=1)=>{
   const cfg={...plan.config,codeCount,approvedMatrixVersion:1,approvedAt:new Date().toISOString()};
   const hash=computeMatrixIntegrityHash(plan.matrix,cfg,1);cfg.approvedMatrixHash=hash;
   return post('/api/gemini/generate-exam',{config:cfg,approvedMatrix:plan.matrix,approvedMatrixVersion:1,approvedMatrixHash:hash,examId:id,generationSeed:id,historyExams:history});
  };
  try {
   const version=await post('/api/v6/plan',{mode:'engine_status'});assert.equal(version.status,200);assert.equal(version.data.engineRelease,V6_ENGINE_RELEASE);
   assert.equal((await post('/api/v6/plan',{},'old-build')).status,409);
   oldServer=true;await assert.rejects(()=>requestV6Plan(configFor('HK2','final_term',73),token),/không khớp/);oldServer=false;
   historyAvailable=false;
   const offlineSeen=new Set();
   for(const status of [403,404,503,429]){
     if(status!==403)advanceClock();
     historyFailureStatus=status;const before=historyReads;
     const offlinePlan=await requestV6Plan(configFor('HK2','final_term',73),token);assert.equal(offlinePlan.historyPending,true);
     const offlineGen=await gen(offlinePlan,`offline-generation-${status}`,[]);assert.equal(offlineGen.status,200,JSON.stringify(offlineGen.data).slice(0,1600));assert.equal(offlineGen.data.historyPending,true);assert.match(offlineGen.data.historyDuplicateWarning,/Chưa đối chiếu/);
     const ex=offlineGen.data.exam;assert.ok(isCurrentV6Exam(ex));assert.equal(validateExamForExport(ex,'full_pack').canExport,true);assert.equal(ex.questions.length,10);
     for(const q of ex.questions){assert.ok(!offlineSeen.has(q.v6BankFingerprint),'History recovery repeated a question');offlineSeen.add(q.v6BankFingerprint);}
     assert.equal(historyReads,before+1,'Planning and generation must share one bounded history lookup');
     console.log(`PASS: HTTP ${status} history outage: plan and audited generation recover; recent generated history excludes duplicates`);
   }
   const cache=require('../lib/v6-recent-history-server.ts');assert.equal(cache.recentKnownV6History('other-google-teacher').length,0);
   const beforeQuota=cloudCalls;const quotaExams=[];
   const periods=[['HK1','mid_term',17],['HK1','final_term',37],['HK2','mid_term',59],['HK2','final_term',73]];
   for(let i=0;i<12;i++){
     const [sem,kind,end]=periods[i%4];const plan=await requestV6Plan(configFor(sem,kind,end),token,{historyExams:quotaExams.map(compactExamHistory)});
     const result=await gen(plan,`quota-window-${i}`,quotaExams.map(compactExamHistory));assert.equal(result.status,200,JSON.stringify(result.data).slice(0,1500));
     const exam=result.data.exam;assert.equal(exam.questions.length,10);assert.equal(exam.questions.reduce((n,q)=>n+q.score,0),10);assert.equal(validateExamForExport(exam,'full_pack').canExport,true);
     const prior=new Set(quotaExams.slice(-10).flatMap(e=>e.questions.map(q=>q.v6BankFingerprint)));assert.ok(exam.questions.every(q=>!prior.has(q.v6BankFingerprint)));
     assert.equal(exam.questions.at(-1).level,3);assert.ok(exam.questions.at(-1).requiresVisual&&exam.questions.at(-1).diagramSvg);
     quotaExams.push(exam);
     if(i<4&&out){fs.mkdirSync(out,{recursive:true});const word=await generateExamDocxBytesAsync(exam,'full_pack');assert.equal(Buffer.from(word).subarray(0,2).toString(),'PK');fs.writeFileSync(path.join(out,`quota-${sem}-${kind}.docx`),word);}
   }
   assert.equal(cloudCalls,beforeQuota,'No Firestore traffic during open quota circuit');
   const finalSkills=quotaExams.map(e=>e.questions.at(-1).v5PrimarySkill);console.log('Final-question skills:',JSON.stringify(finalSkills),'distinct:',new Set(finalSkills).size);assert.ok(new Set(finalSkills).size>=3,'Expected diverse final reasoning skills');
   console.log('PASS: 12 consecutive periodic exams, four periods, zero further Firestore requests during quota pause, no duplicate fingerprint in last 10 exams');
   historyAvailable=true;advanceClock();const retried=await requestV6Plan(configFor('HK2','final_term',73),token);assert.equal(retried.historyPending,false);
   console.log('PASS: account-isolated recovery cache; healthy service resumes after bounded cooldown');
   for(const [semester,examType,endLessonId] of [['HK1','mid_term',17],['HK1','final_term',37],['HK2','mid_term',59],['HK2','final_term',73]]){
     const cfg=configFor(semester,examType,endLessonId);
     const turn=advanceConversationStep(cfg,'config_confirmation','Lập ma trận');
     assert.equal(turn.nextStep,'matrix_draft');
     const plan=await requestV6Plan(turn.updatedConfig,token,{historyExams:saved.map(compactExamHistory)});
     // Check the actual explicit approval path, including older matrices without a profile label.
     const matrix=structuredClone(plan.matrix);for(const row of matrix)for(const slot of row.slotSpecs||[])delete slot.professionalProfile;
     const checked=await requestV6Plan(plan.config,token,{matrix,historyExams:saved.map(compactExamHistory)});
     assert.equal(checked.status,'feasible');
     const result=await gen({...plan,matrix},`unified-${semester}-${examType}`,saved.map(compactExamHistory));
     assert.equal(result.status,200,JSON.stringify(result.data).slice(0,2000));const exam=result.data.exam;
     assert.ok(isCurrentV6Exam(exam));const tn=exam.questions.filter(q=>q.section==='TN'),tl=exam.questions.filter(q=>q.section==='TL');
     assert.equal(tn.length,6);assert.equal(tl.length,4);assert.equal(tn.reduce((a,q)=>a+q.score,0),4);assert.equal(tl.reduce((a,q)=>a+q.score,0),6);assert.ok(tn.filter(q=>q.type==='mcq').length>=4);assert.ok(tn.filter(q=>q.type==='matching').length<=1);assert.ok(tn.filter(q=>q.type==='true_false').length<=1);assert.ok(tl.some(q=>['geometry','measurement'].includes(q.v6KnowledgeFacet)));assert.equal(tl.at(-1).level,3);
     if(semester==='HK2')assert.ok(tn.some(q=>q.v6KnowledgeFacet==='data'));
     if(semester==='HK2'&&examType==='final_term')assert.ok(tl[0].content.includes('d)'));else assert.equal(tl[0].type,'vertical_calc');
     const prior=new Set(saved.flatMap(e=>e.questions.map(q=>q.v6BankFingerprint)));assert.ok(exam.questions.every(q=>!prior.has(q.v6BankFingerprint)));
     assert.equal(validateExamForExport(exam,'full_pack').canExport,true);
     const word=await generateExamDocxBytesAsync(exam,'full_pack');assert.equal(Buffer.from(word).subarray(0,2).toString(),'PK');
     if(out){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,`${semester}-${examType}.docx`),word);fs.writeFileSync(path.join(out,`${semester}-${examType}.json`),JSON.stringify(exam,null,2));}
     saved.push(exam);summary.push({period:`${semester}-${examType}`,duration:exam.durationMinutes,points:[4,6],mcq:tn.filter(q=>q.type==='mcq').length,wordBytes:word.length});console.log('PASS: HTTP planning, explicit preflight, generation, export',JSON.stringify(summary.at(-1)));
   }
   const last=saved.at(-1),cfg={...last.config,mcqTotalPoints:4.25,essayTotalPoints:5.75},slots=expandMatrixToSlots(last.matrix,last.config).map((s,i)=>({...s,professionalProfile:undefined,...(i<6?{type:['matching','matching','true_false','short_answer','true_false','matching'][i],score:[1,1,.5,.25,.5,1][i]}:{type:'essay',score:[1.25,1.5,1.5,1.5][i-6]})}));
   // Exact objective types and score distribution of the user's exam 14.
   assert.ok(auditV6Specification(slots,cfg).some(e=>e.includes('nối cột')));
   const invalid=deriveMatrixRowsFromSpecificationSlots(slots,last.matrix);
   const rejected=await post('/api/v6/plan',{config:cfg,matrix:invalid});assert.equal(rejected.status,422);assert.match(JSON.stringify(rejected.data),/nối cột|đúng|ma trận|đặc tả/i);
   const generateRejected=await gen({config:cfg,matrix:invalid},'reproduce-exam-14',[]);assert.ok(generateRejected.status>=400);assert.ok(!generateRejected.data.exam);
   console.log('PASS: reproduced exam 14 structure rejected by both actual API routes');
   const desired=configFor('HK2','final_term',73,{mcqTotalPoints:4,essayTotalPoints:6});
   const recovered=await requestV6Plan(desired,token,{matrix:invalid,repairDraft:true,historyExams:saved.map(compactExamHistory)});
   assert.equal(recovered.repairedDraft,true);assert.equal(recovered.config.mcqTotalPoints,4);assert.equal(recovered.config.essayTotalPoints,6);assert.equal(recovered.config.durationMinutes,35);assert.deepEqual(recovered.config.selectedLessonIds,desired.selectedLessonIds);assert.equal(auditV6Specification(expandMatrixToSlots(recovered.matrix,recovered.config),recovered.config).length,0);
   const locked=structuredClone(invalid);locked[0].isLocked=true;
   await assert.rejects(()=>requestV6Plan(desired,token,{matrix:locked,repairDraft:true}),/đặc tả|ma trận|điểm/i);
   advanceClock();historyDocs=[historyDoc('actual-document-id',{...compactExamHistory(last),id:'legacy-metadata-id',userId:'qa-google-teacher',updatedAt:new Date().toISOString(),versionHistory:[{versionId:'missing-old-version',storedInSubcollection:true}]})];
   const recoveredResult=await gen(recovered,'archive-recovery',[]);assert.equal(recoveredResult.status,200,JSON.stringify(recoveredResult.data).slice(0,2000));assert.equal(archiveReads,0,'Normal periodic generation must not load archived subcollections');
   const oldQuestions=new Set(last.questions.map(q=>q.v6BankFingerprint));assert.ok(recoveredResult.data.exam.questions.every(q=>!oldQuestions.has(q.v6BankFingerprint)));assert.equal(validateExamForExport(recoveredResult.data.exam,'full_pack').canExport,true);
   historyDocs=[];
   console.log('PASS: invalid automatic draft repaired without changing config; locked draft preserved; archived version scan skipped while current-history exclusions retained');

   const noReview=configFor('HK2','final_term',66,{selectedLessonIds:Array.from({length:66},(_,i)=>i+1).filter(x=>x<33||x>37)});
   const corePlan=await requestV6Plan(noReview,token,{historyExams:saved.map(compactExamHistory)});assert.equal(corePlan.config.mcqTotalPoints,4);assert.ok(corePlan.matrix.length);console.log('PASS: full taught scope excluding review-only lessons');
   // An explicit nonstandard but compatible allocation is kept rather than normalized to 6+4.
   const other=configFor('HK2','final_term',66,{mcqCount:8,essayCount:2,mcqTotalPoints:6,essayTotalPoints:4,levelDistribution:{level1:50,level2:30,level3:20}});
   const custom=await post('/api/v6/plan',{config:other,historyExams:[]});
   if(custom.status===200&&custom.data.status==='feasible'){assert.equal(custom.data.config.mcqCount,8);assert.equal(custom.data.config.mcqTotalPoints,6);console.log('PASS: custom 8+2 preserved');}else console.log('CUSTOM LIMIT:',custom.data.message||custom.data.error);
   console.log('DONE',JSON.stringify({httpExams:summary.length,version:V6_ENGINE_RELEASE,identityAndFirestoreFixtures:true,sdkFixture,summary}));
  }finally{globalThis.fetch=identityFetch;Date.now=originalNow;}
 });}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
