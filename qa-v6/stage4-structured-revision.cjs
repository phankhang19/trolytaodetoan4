'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require('./register-ts.cjs');
const baseTs=require.extensions['.ts'];require.extensions['.ts']=(mod,filename)=>filename.endsWith('/lib/v6-bank-server.ts')?mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{fileName:filename,compilerOptions:{module:ts.ModuleKind.Node16,moduleResolution:ts.ModuleResolutionKind.Node16,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,filename):baseTs(mod,filename);
const {preflightV6,generateV6Draft,listV6QuestionRevisionOptions,previewV6QuestionRevision}=require('../lib/v6-bank-server.ts');
const {expandMatrixToSlots}=require('../lib/curriculum-data.ts');
const {computeMatrixIntegrityHash,validateExamForExport}=require('../lib/exam-rules.ts');
const cfg={semester:'HK2',examType:'final_term',durationMinutes:40,totalPoints:10,format:'mcq_and_essay',learningScope:'Bài 1–73',startLessonId:1,endLessonId:73,levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,codeCount:2};
let exam;
test('Stage4: create two valid V6 codes as regression baseline', {timeout:110000}, async()=>{
 const plan=await preflightV6(cfg);assert.equal(plan.status,'feasible');const config={...plan.config,codeCount:2,approvedAt:new Date().toISOString()},matrix=plan.matrix,slots=expandMatrixToSlots(matrix,config),hash=computeMatrixIntegrityHash(matrix,config,1);
 ({exam}=await generateV6Draft({config,matrix,slots,userId:'stage4-teacher',examId:'stage4-trial',seed:'stage4-check',hash,version:1,codeCount:2,history:[]}));
 assert.equal(exam.examCodes.length,2);assert.equal(exam.questions.reduce((s,q)=>s+q.score,0),10);
});
test('Stage4: options restrict subject, level, type and keep original score', {timeout:110000},async()=>{
 const owner=exam.userId;
 await assert.rejects(()=>listV6QuestionRevisionOptions({exam,userId:'intruder',slotId:exam.matrixSpecificationTable[0].slotId}));
 const original=JSON.stringify(exam);let options,chosen,edit,preview;
 const slots=exam.matrixSpecificationTable;
 for(const slot of slots){
  options=await listV6QuestionRevisionOptions({exam,userId:owner,slotId:slot.slotId});
  for(const y of options.yccds){for(const [type,levels] of Object.entries(y.types))for(const level of levels){
   if(y.id===options.current.yccdId&&type===options.current.type&&level===options.current.level)continue;
   try{const p=await previewV6QuestionRevision({exam,userId:owner,change:{slotId:slot.slotId,yccdId:y.id,type,level,score:slot.score}});preview=p;chosen=slot;edit={yccdId:y.id,type,level};break;}catch(e){if(String(e.message).includes('Một câu khác'))throw e;}
   }if(preview)break;}if(preview)break;
 }
 assert.ok(preview,'At least one valid, explicitly changed teacher matrix proposal must exist');
 assert.equal(JSON.stringify(exam),original,'preview must not mutate the source exam');
 assert.deepEqual(preview.changedOrders,[chosen.order]);assert.equal(preview.retainedOrders.length,slots.length-1);
 for(let c=0;c<exam.examCodes.length;c++){
  const before=exam.examCodes[c],after=preview.exam.examCodes[c];assert.equal(after.code,before.code);assert.equal(after.questions.reduce((s,q)=>s+q.score,0),10);
  for(let i=0;i<before.questions.length;i++)if(before.questions[i].order!==chosen.order){assert.deepEqual(after.questions[i],before.questions[i]);assert.deepEqual(after.gradingGuide[i],before.gradingGuide[i]);}
  assert.equal(validateExamForExport(preview.exam,'full_pack',after.code).canExport,true);
 }
 await assert.rejects(()=>previewV6QuestionRevision({exam,userId:owner,change:{slotId:chosen.slotId,...edit,score:chosen.score+0.5}}),/giữ điểm gốc/);
 console.log('STAGE4',JSON.stringify({changedOrder:chosen.order,options:options.yccds.length,edit,codeCount:exam.examCodes.length}));
});
test('Stage4: retired AI image route returns 410 without rendering image',async()=>{
 const {POST}=require('../app/api/gemini/generate-image/route.ts');const r=await POST(new Request('http://localhost/api/gemini/generate-image',{method:'POST',body:'{}'}));assert.equal(r.status,410);assert.equal((await r.json()).retired,true);
});
test('Stage4: interface uses controlled subject/level/type editing without AI editor',()=>{
 const panel=fs.readFileSync(require('node:path').join(__dirname,'../components/question-structure-editor.tsx'),'utf8');
 assert.match(panel,/Yêu cầu cần đạt/);assert.match(panel,/Mức độ/);assert.match(panel,/Dạng câu/);assert.match(panel,/Xác nhận cập nhật/);assert.doesNotMatch(panel,/Câu bù điểm|Sửa bằng AI|Tạo ảnh AI/);
});
test('Stage4: fence has a real two-metre opening and rejects missing/mismatched dimensions',async()=>{
 const {assessmentExtensions,solveAssessmentExtension}=await import('../server-bank/v6/assessment-extensions.mjs');
 const {validateVisual}=await import('../server-bank/v6/visuals.mjs');
 const pattern=assessmentExtensions.find(x=>x.id==='quality_garden_fence');
 const built=pattern.build([16,7]);const q={content:built.stem,diagramSvg:built.visual.svg};
 assert.equal(built.visual.kind,'garden_fence');assert.match(q.diagramSvg,/data-label="gate"/);
 assert.match(q.diagramSvg,/data-fence="bottom-left"/);assert.match(q.diagramSvg,/data-fence="bottom-right"/);
 assert.equal(validateVisual('garden_fence',q.diagramSvg,built.visual.data),true);
 assert.equal(solveAssessmentExtension(pattern.id,q).answer,'44 m');
 assert.throws(()=>validateVisual('garden_fence',q.diagramSvg.replace('Lối vào 2 m','Lối vào 3 m'),built.visual.data));
 assert.throws(()=>validateVisual('garden_fence',q.diagramSvg.replace(/data-fence="bottom-left" x1="([^\"]+)" y1="([^\"]+)" x2="[^\"]+"/, 'data-fence="bottom-left" x1="$1" y1="$2" x2="110"'),built.visual.data));
});
