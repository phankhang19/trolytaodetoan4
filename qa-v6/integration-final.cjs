// Local integration of production bridge, matrix, audit, and Word export. No cloud-service mocks.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
require('./register-ts.cjs');
const ts=require('typescript');
// Node16 preserves native import(fileURL) used by the real bank bridge.
require.extensions['.ts']=(m,f)=>{const src=fs.readFileSync(f,'utf8');const code=ts.transpileModule(src,{fileName:f,compilerOptions:{module:ts.ModuleKind.Node16,moduleResolution:ts.ModuleResolutionKind.Node16,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});m._compile(code.outputText,f);};
const {preflightV6,generateV6Draft,getV6Bridge}=require('../lib/v6-bank-server.ts');
const {expandMatrixToSlots,validateMatrix}=require('../lib/curriculum-data.ts');
const {computeMatrixIntegrityHash,validateExamForExport,resolveActiveExamCodeData,runComprehensiveExamAudit,verifyQuestionArithmetic}=require('../lib/exam-rules.ts');
const {generateExamDocxBytesAsync}=require('../lib/docx-export.ts');
const {inspectFractionChains,rationalExpression}=require('../lib/fraction-equation-v4.ts');
const out=path.resolve(process.argv[2]||'qa-v6/local-results/integration-final');fs.mkdirSync(out,{recursive:true});
(async()=>{
 assert.equal(inspectFractionChains('Chọn mẫu số chung là 8: 1/4 = 2/8').incorrect.length,0);
 assert.equal(inspectFractionChains('8 : 1/4 = 2/8').incorrect.length,1);
 assert.equal(inspectFractionChains('? + 5/17 = 10/17').incorrect.length,0);
 assert.equal(inspectFractionChains('1/4 + 2/4 = 1/4').incorrect.length,1);
 assert.deepEqual(rationalExpression('8 : 1/4'),[32,1]);
 const q={id:'q1',order:1,type:'essay',content:'Tìm phân số thích hợp:\n? + 5/17 = 10/17'};
 assert.equal(verifyQuestionArithmetic(q,{answerSummary:'5/17'}).status,'passed');
 assert.equal(verifyQuestionArithmetic(q,{answerSummary:'6/17'}).status,'failed');
 const bank=(await getV6Bridge()).getRuntimeBank();assert.ok(bank.coreQuestions.length>=4239, 'Expanded V6 bank must include all earlier question families');
 const fps=new Set(bank.coreQuestions.map(q=>q.contentFingerprint)),results=[];
 const periods=[['HK1','mid_term',17],['HK1','final_term',37],['HK2','mid_term',59],['HK2','final_term',73]];
 const configs=[{label:'10-mixed-3codes',format:'mcq_and_essay',mcqCount:6,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,codeCount:3},{label:'6-mixed',format:'mcq_and_essay',mcqCount:2,essayCount:4,mcqTotalPoints:2,essayTotalPoints:8,codeCount:1},{label:'12-mixed',format:'mcq_and_essay',mcqCount:8,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,codeCount:1}];
 for(const [semester,examType,endLessonId] of periods){const history=[];for(const {label,...shape} of configs){
  const id=`${semester}-${examType}-${label}`,record={id,expectedCodes:shape.codeCount,generatedCodes:0,exportedCodes:0,status:'failed',codes:[]};
  try{
   const config={semester,examType,durationMinutes:45,totalPoints:10,startLessonId:1,endLessonId,selectedLessonIds:Array.from({length:endLessonId},(_,i)=>i+1),learningScope:`Bai 1-${endLessonId}`,levelRatioMode:'question_count',levelDistribution:{level1:40,level2:40,level3:20},...shape};
   if(label==='6-mixed'){const invalid=await preflightV6({...config,mcqCount:4,essayCount:2,mcqTotalPoints:4,essayTotalPoints:6},undefined,true,history,[]);assert.equal(invalid.status,'not_satisfied');assert.equal(invalid.detail?.code,'NO_SCORE_ALLOCATION');assert.equal(invalid.detail?.section,'TL');record.rejectedInvalidScore=true;}
   const pre=await preflightV6(config,undefined,true,history,[]);record.preflight=pre.status;
   assert.equal(pre.status,'feasible',JSON.stringify({message:pre.message,detail:pre.detail?.code}));
   const approved={...config,...pre.config,approvedAt:new Date().toISOString(),approvedByUid:'local-integration',approvedMatrixVersion:1};
   const matrix=pre.matrix,slots=expandMatrixToSlots(matrix,approved),validation=validateMatrix(matrix,approved);assert.equal(validation.isValid,true,JSON.stringify(validation.errors));
   const hash=computeMatrixIntegrityHash(matrix,approved,1);approved.approvedMatrixHash=hash;
   const args={config:approved,matrix,slots,userId:'local-integration',examId:id,seed:id,hash,version:1,codeCount:shape.codeCount,history:[],historyExams:history};
   if(label==='6-mixed'){await assert.rejects(generateV6Draft({...args,hash:'tampered'}),/phê duyệt lại/);const badSlots=slots.map((s,i)=>i===0?{...s,score:s.score+0.25}:s);await assert.rejects(generateV6Draft({...args,slots:badSlots}),/không khớp/);}
   const {exam,result}=await generateV6Draft(args);
   assert.equal(result.versions.length,shape.codeCount);assert.equal(exam.generationSource,'v6_bank');
   const within=new Set();record.generatedCodes=result.versions.length;
   for(const version of result.versions){
    const code=version.code,selected=resolveActiveExamCodeData(exam,code);assert.equal(selected.questions.length,shape.mcqCount+shape.essayCount);assert.equal(selected.gradingGuide.length,selected.questions.length);assert.equal(selected.questions.reduce((sum,q)=>sum+q.score,0),10);
    for(const q of selected.questions){assert.ok(fps.has(q.v6BankFingerprint));assert.ok(!within.has(q.v6BankFingerprint));within.add(q.v6BankFingerprint);assert.ok(q.requiredLessonIds.every(l=>l>=1&&l<=endLessonId));assert.ok(selected.gradingGuide.some(g=>g.questionId===q.id&&g.questionOrder===q.order));}
    assert.deepEqual(selected.questions.map(q=>[q.type,q.level,q.score]),result.versions[0].questions.map(q=>[q.type,q.level,q.score]));
    const view={...exam,activeExamCode:code,questions:selected.questions,gradingGuide:selected.gradingGuide},gate=validateExamForExport(view,'full_pack',code);
    assert.ok(!validateExamForExport(view,'full_pack',code,{exportApprovalMode:'official'}).canExport,'unapproved official export must fail');
    const audit=runComprehensiveExamAudit({...view,examCodes:undefined});
    record.codes.push({code,questions:selected.questions.length,points:10,exportGate:gate.canExport,blockingErrors:gate.blockingErrors,reviewCounts:audit.auditSummaryCounts});
    assert.equal(gate.canExport,true,gate.blockingErrors.join(' | '));
    const bytes=await generateExamDocxBytesAsync(view,'full_pack');assert.ok(bytes.length>1000);assert.equal(Buffer.from(bytes).subarray(0,2).toString(),'PK');
    fs.writeFileSync(path.join(out,id+'-'+code+'.docx'),bytes);record.exportedCodes++;
   }
   assert.equal(resolveActiveExamCodeData(exam,'999').questions.length,0);
   if(label==='10-mixed-3codes'){
    // UI path: append a code to a saved exam, keeping the original positions.
    const original=result.versions[0].questions;
    const saved={...exam,questions:original,gradingGuide:result.versions[0].gradingGuide,examCodes:[result.versions[0]],v6UsageHistory:undefined};
    const appended=await generateV6Draft({...args,seed:id+'-append',codeCount:1,existingCodeQuestions:original,historyExams:[...history,saved]});
    const newQs=appended.exam.questions;
    assert.deepEqual(newQs.map(q=>[q.type,q.level,q.score]),original.map(q=>[q.type,q.level,q.score]));
    const originalFps=new Set(original.map(q=>q.v6BankFingerprint));
    assert.ok(newQs.every(q=>!originalFps.has(q.v6BankFingerprint)));
    record.appendedEquivalentCode=true;
   }

   history.push(exam);record.status='passed';
  }catch(e){record.error=e.message;}
  results.push(record);fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(record));
 }}
 console.log('TOTAL '+JSON.stringify({configs:results.length,passed:results.filter(x=>x.status==='passed').length,generatedCodes:results.reduce((a,x)=>a+x.generatedCodes,0),exportedCodes:results.reduce((a,x)=>a+x.exportedCodes,0)}));
 if(results.some(x=>x.status!=='passed'))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
