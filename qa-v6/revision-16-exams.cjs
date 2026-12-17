'use strict';
// Actual local HTTP routes and engine; ONLY Google identity/Firestore use fixtures.
// This is not a live OAuth or deployed Firebase test.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module'),ts=require('typescript');
const {createServer}=require('node:http'),{randomUUID,createHash}=require('node:crypto');
require('./register-ts.cjs');
require('../server/font-environment.ts');
const compile=require.extensions['.ts'];require.extensions['.ts']=(m,f)=>f.endsWith('/lib/v6-bank-server.ts')?m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{fileName:f,compilerOptions:{module:ts.ModuleKind.Node16,moduleResolution:ts.ModuleResolutionKind.Node16,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f):compile(m,f);
try{require.resolve('@google/genai');}catch{const load=Module._load;Module._load=function(n,...a){if(n==='@google/genai')return {Type:new Proxy({},{get:(_,k)=>k}),GoogleGenAI:class{constructor(){throw Error('Unexpected Gemini generation');}}};return load.call(this,n,...a);};}
const {apiRoutes}=require('../server/routes.ts'),{createApiHandler}=require('../server/http-adapter.ts');
const {withIdentityFixture}=require('./google-auth-fixture.cjs');
const {requestV6Plan}=require('../lib/v6-plan-client.ts'),{bankFetch}=require('../lib/bank-api-path.ts');
const {computeMatrixIntegrityHash,validateExamForExport}=require('../lib/exam-rules.ts');
const {buildPrintableExamHtml,generateExamDocxBytesAsync}=require('../lib/docx-export.ts');
const {V6_ENGINE_RELEASE}=require('../lib/v6-periodic-policy.mjs');
const {compactExamHistory}=require('../lib/v6-history.ts');
const {questionDataTable}=require('../lib/visual-presentation.ts');
const out=path.resolve(process.argv[2]||'qa-v6/local-results/revision16');fs.mkdirSync(out,{recursive:true});
const local=new Map();globalThis.localStorage={getItem:k=>local.get(k)||null,setItem:(k,v)=>local.set(k,String(v)),removeItem:k=>local.delete(k)};
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const norm=s=>String(s||'').normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim();
const visibleKey=q=>digest([norm(q.content),q.type,(q.options||[]).map(x=>norm(x.text)).sort(),(q.trueFalseItems||[]).map(x=>norm(x.statement)).sort(),(q.matchingPairs||[]).map(x=>[norm(x.left),norm(x.right)]).sort(),q.verticalExpressions||[],(q.diagramSvg||q.svgDiagram?.svgMarkup||'').replace(/\s(?:font-family|font-size|fill|stroke|stroke-width|class|id|data-[\w-]+)="[^"]*"/g,'').replace(/\s+/g,' ').trim()]);
(async()=>{
 const server=createServer((req,res)=>void createApiHandler(apiRoutes)(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const summary=[],all=[];
 try{await withIdentityFixture(async makeToken=>{
  const native=globalThis.fetch;let mockedCloud=0;
  globalThis.fetch=async(input,init)=>{const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
   if(url.startsWith('https://firestore.googleapis.com/')){mockedCloud++;return url.endsWith(':runQuery')?Response.json([]):Response.json({}, {status:404});}
   if(url.startsWith('/api/'))return native(base+url,init);
   if(url.startsWith(base)||url.startsWith('https://www.googleapis.com/robot/')||url.startsWith('https://identitytoolkit.googleapis.com/'))return native(input,init);
   throw Error('Unexpected external request: '+url);
  };
  try{
   for(const role of ['KHACH','GOOGLE_FIXTURE']){
    const token=role==='KHACH'?'guest:'+randomUUID():makeToken(),history=[],seen=new Set(),stems=new Set(),keys=new Set();
    for(const [period,semester,examType,endLessonId] of [['GK1','HK1','mid_term',17],['CK1','HK1','final_term',37],['GK2','HK2','mid_term',59],['CK2','HK2','final_term',73]])for(let i=1;i<=2;i++){
     const id=`${role}-${period}-${i}`,config={semester,examType,durationMinutes:40,totalPoints:10,format:'mcq_and_essay',startLessonId:1,endLessonId,selectedLessonIds:Array.from({length:endLessonId},(_,j)=>j+1),levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,codeCount:1,additionalRequirements:'',className:'4A'};
     const plan=await requestV6Plan(config,token,{historyExams:history});assert.equal(plan.status,'feasible');
     const cfg={...plan.config,approvedMatrixVersion:1,approvedAt:new Date().toISOString()};const hash=computeMatrixIntegrityHash(plan.matrix,cfg,1);cfg.approvedMatrixHash=hash;
     const response=await bankFetch('/api/gemini/generate-exam',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'X-V6-Engine-Release':V6_ENGINE_RELEASE},body:JSON.stringify({config:cfg,approvedMatrix:plan.matrix,approvedMatrixVersion:1,approvedMatrixHash:hash,examId:id,generationSeed:'revision-audit-'+id,historyExams:history})});
     const payload=await response.json();assert.equal(response.status,200,JSON.stringify(payload).slice(0,2000));const ex=payload.exam;assert.equal(ex.questions.length,10);assert.equal(ex.questions.reduce((s,q)=>s+q.score,0),10);
     const row={id,role,period,questions:ex.questions.length,points:ex.totalPoints,images:0,nativeTables:0,repeatedExact:0,repeatedStems:0,repeatedEngineKeys:0,draftExport:validateExamForExport(ex,'student_exam',undefined,{exportApprovalMode:'draft'}).canExport,officialBlocked:!validateExamForExport(ex,'student_exam',undefined,{exportApprovalMode:'official'}).canExport};
     for(const q of ex.questions){if(questionDataTable(q))row.nativeTables++;else if(q.diagramSvg||q.svgDiagram)row.images++;const k=visibleKey(q),st=norm(q.content);if(seen.has(k))row.repeatedExact++;if(stems.has(st))row.repeatedStems++;seen.add(k);stems.add(st);all.push({role,id,order:q.order,key:k});}
     for(const k of ex.v6UsageHistory.contentKeys){if(keys.has(k))row.repeatedEngineKeys++;keys.add(k);}
     assert.equal(row.repeatedExact,0,id+' repeated visible question');assert.equal(row.repeatedEngineKeys,0,id+' repeated engine content key');assert.ok(row.draftExport&&row.officialBlocked);
     fs.writeFileSync(path.join(out,id+'.json'),JSON.stringify(ex,null,2));
     const opt={examFont:'Be Vietnam Pro',examFontSize:13,exportApprovalMode:'draft'};
     fs.writeFileSync(path.join(out,id+'.html'),buildPrintableExamHtml(ex,'student_exam',opt));
     fs.writeFileSync(path.join(out,id+'.docx'),await generateExamDocxBytesAsync(ex,'student_exam',opt));
     history.push(compactExamHistory(ex));summary.push(row);console.log('PASS '+JSON.stringify(row));
    }
   }
   const crossPairs=[];for(let i=0;i<all.length;i++)for(let j=0;j<i;j++)if(all[i].role!==all[j].role&&all[i].key===all[j].key)crossPairs.push([all[j],all[i]]);
   fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({scope:'Actual local HTTP and V6 engine; Google identity and Firestore fixture; no real login.',summary,crossRoleExactPairs:crossPairs,mockedCloudRequests:mockedCloud},null,2));
  }finally{globalThis.fetch=native;}
 });}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
 console.log('PASS 16 generated exams, HTML and DOCX exports');
})().catch(e=>{console.error(e);process.exitCode=1;});
