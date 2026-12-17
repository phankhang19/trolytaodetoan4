// Native ESM smoke test of the business logic and the real SVG endpoint after migration.
// Run with Node >=22.15 and the offline TS hook; not an assertion that Vite or tsx is installed.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { getV6Bridge, preflightV6, generateV6Draft } from '../lib/v6-bank-server.ts';
import { expandMatrixToSlots, validateMatrix } from '../lib/curriculum-data.ts';
import { computeMatrixIntegrityHash, validateExamForExport } from '../lib/exam-rules.ts';
import { generateExamDocxBytesAsync } from '../lib/docx-export.ts';
import { createApiHandler } from '../server/http-adapter.ts';
import { apiRoutes } from '../server/routes.ts';
import identityFixture from './google-auth-fixture.cjs';
const bridge=await getV6Bridge();const bankRecords=bridge.getRuntimeBank().coreQuestions.length;assert.ok(bankRecords>=4239);
const config={semester:'HK2',examType:'final_term',durationMinutes:40,totalPoints:10,format:'mcq_and_essay',learningScope:'Bai 1-73',startLessonId:1,endLessonId:73,selectedLessonIds:Array.from({length:73},(_,i)=>i+1),levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,codeCount:1,additionalRequirements:'Khong'};
const pre=await preflightV6(config,undefined,true,[],[]);assert.equal(pre.status,'feasible');
const approved={...config,...pre.config,approvedAt:new Date().toISOString(),approvedByUid:'esm-qa',approvedMatrixVersion:1};
const matrix=pre.matrix;const slots=expandMatrixToSlots(matrix,approved);assert.equal(validateMatrix(matrix,approved).isValid,true);
const hash=computeMatrixIntegrityHash(matrix,approved,1);approved.approvedMatrixHash=hash;
const {exam}=await generateV6Draft({config:approved,matrix,slots,userId:'esm-qa',examId:'esm-qa',seed:'react-native-esm',hash,version:1,codeCount:1,history:[],historyExams:[]});assert.equal(exam.generationSource,'v6_bank');assert.equal(exam.questions.length,10);assert.equal(exam.questions.reduce((s,q)=>s+q.score,0),10);assert.equal(validateExamForExport(exam,'full_pack',exam.activeExamCode).canExport,true);
const bytes=await generateExamDocxBytesAsync(exam,'full_pack');assert.equal(Buffer.from(bytes).subarray(0,2).toString(),'PK');
if(process.argv[2])writeFileSync(process.argv[2],bytes);
const handler=createApiHandler(apiRoutes),server=createServer((req,res)=>void handler(req,res));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
 await identityFixture.withIdentityFixture(async token => {
 const resp=await fetch(`http://127.0.0.1:${server.address().port}/api/export/svg-to-png`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token()},body:JSON.stringify({svgMarkup:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="10" y="10" width="80" height="80" fill="none" stroke="black"/></svg>'})});
 assert.equal(resp.status,200);const d=await resp.json();assert.deepEqual([...Buffer.from(d.pngBase64,'base64').subarray(0,8)],[137,80,78,71,13,10,26,10]);
 });
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
console.log(JSON.stringify({nativeEsm:true,bankRecords,source:exam.generationSource,questions:exam.questions.length,points:10,wordBytes:bytes.length,svgEndpoint:'passed'}));
