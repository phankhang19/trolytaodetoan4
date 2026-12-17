'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const fs=require('node:fs'),ts=require('typescript');
require('./register-ts.cjs');const baseTs=require.extensions['.ts'];require.extensions['.ts']=(mod,filename)=>filename.endsWith('/lib/v6-bank-server.ts')?mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{fileName:filename,compilerOptions:{module:ts.ModuleKind.Node16,moduleResolution:ts.ModuleResolutionKind.Node16,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,filename):baseTs(mod,filename);
const {preflightV6,generateV6Draft,listV6QuestionRevisionOptions,previewV6QuestionRevision}=require('../lib/v6-bank-server.ts');
const {expandMatrixToSlots}=require('../lib/curriculum-data.ts');const {computeMatrixIntegrityHash,validateExamForExport}=require('../lib/exam-rules.ts');
const cfg={semester:'HK2',examType:'final_term',durationMinutes:40,totalPoints:10,format:'mcq_and_essay',learningScope:'Bài 1–73',startLessonId:1,endLessonId:73,levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,codeCount:2};
test('Final: replace exactly one question while retaining original YCCD, level and type', {timeout:105000},async()=>{
 const plan=await preflightV6(cfg);assert.equal(plan.status,'feasible');const config={...plan.config,codeCount:2,approvedAt:new Date().toISOString()},matrix=plan.matrix,slots=expandMatrixToSlots(matrix,config),hash=computeMatrixIntegrityHash(matrix,config,1);
 let exam;
 for(let attempt=0;attempt<4;attempt++){
  try{({exam}=await generateV6Draft({config,matrix,slots,userId:'test-final-teacher',examId:'equiv-trial',seed:attempt?'stage4-check:retry:'+attempt:'stage4-check',hash,version:1,codeCount:2,history:[]}));break}
  catch(e){if(attempt===3)throw e;console.log('Generation seed rejected by content audit; retry',attempt+1)}
 }
 let p,chosen,errors=[];
 for(const slot of exam.matrixSpecificationTable){
   const options=await listV6QuestionRevisionOptions({exam,userId:exam.userId,slotId:slot.slotId});
   if(!options.yccds.some(y=>y.id===options.current.yccdId&&y.types[options.current.type]?.includes(options.current.level)))continue;
   try{p=await previewV6QuestionRevision({exam,userId:exam.userId,change:{slotId:slot.slotId,yccdId:options.current.yccdId,type:options.current.type,level:options.current.level,score:slot.score}});chosen=slot;break;}catch(e){errors.push(`C${slot.order}:${e.message}`)}
 }
 assert.ok(p,'At least one equivalent-spec candidate should be available. '+errors.join(' | ').slice(0,1000));
 assert.deepEqual(p.changedOrders,[chosen.order]);assert.equal(p.retainedOrders.length,9);
 for(let c=0;c<2;c++){
  const before=exam.examCodes[c],after=p.exam.examCodes[c];assert.equal(after.code,before.code);
  for(let i=0;i<before.questions.length;i++)if(before.questions[i].order!==chosen.order){assert.deepEqual(after.questions[i],before.questions[i]);assert.deepEqual(after.gradingGuide[i],before.gradingGuide[i])}
  const old=before.questions.find(q=>q.order===chosen.order),next=after.questions.find(q=>q.order===chosen.order);
  assert.notEqual(next.v6BankFingerprint,old.v6BankFingerprint,'selected question genuinely replaced');
  assert.equal(next.score,old.score);assert.equal(next.type,old.type);assert.equal(next.level,old.level);
  assert.equal(validateExamForExport(p.exam,'full_pack',after.code).canExport,true);
 }
 console.log('PASS equivalent replacement changed order',chosen.order,'2 codes, other 9 questions unchanged');
});
