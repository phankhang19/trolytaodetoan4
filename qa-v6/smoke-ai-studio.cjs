/* Smoke test of the actual V6 application bridge and export gate, no Firebase or Gemini mocks. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const ts=require('typescript');
require.extensions['.ts']=(m,f)=>{const src=fs.readFileSync(f,'utf8');const out=ts.transpileModule(src,{fileName:f,compilerOptions:{module:ts.ModuleKind.Node16,moduleResolution:ts.ModuleResolutionKind.Node16,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});m._compile(out.outputText,f);};
const root=process.cwd();const outDir=path.resolve(process.argv[2]||'qa-v6/local-results');fs.mkdirSync(outDir,{recursive:true});
const {preflightV6,generateV6Draft,getV6Bridge}=require(path.join(root,'lib/v6-bank-server.ts'));
const {expandMatrixToSlots,validateMatrix}=require(path.join(root,'lib/curriculum-data.ts'));
const {computeMatrixIntegrityHash,validateExamForExport}=require(path.join(root,'lib/exam-rules.ts'));
const {generateExamDocxBytesAsync}=require(path.join(root,'lib/docx-export.ts'));
(async()=>{
 const hist=[],allFp=new Set(),results=[];
 const bridge=await getV6Bridge(); const bank=bridge.getRuntimeBank();const byFp=new Map(bank.coreQuestions.map(q=>[q.contentFingerprint,q]));
 console.log('Loaded actual V6 runtime: '+bank.coreQuestions.length+' records');
 for(const [i,[semester,examType,endLessonId,name]] of [['HK1','mid_term',17,'01_Giua_HKI'],['HK1','final_term',37,'02_Cuoi_HKI'],['HK2','mid_term',59,'03_Giua_HKII'],['HK2','final_term',73,'04_Cuoi_HKII']].entries()){
  const config={semester,examType,durationMinutes:40,totalPoints:10,format:'mcq_and_essay',learningScope:`Bài 1 đến bài ${endLessonId}`,startLessonId:1,endLessonId,selectedLessonIds:Array.from({length:endLessonId},(_,i)=>i+1),levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,codeCount:1,additionalRequirements:'Không thêm',className:'4'};
  const pre=await preflightV6(config,undefined,true,hist,[]);assert.equal(pre.status,'feasible',JSON.stringify(pre));
  const matrix=pre.matrix;const approved={...config,...pre.config,approvedAt:new Date().toISOString(),approvedByUid:'qa-local-teacher',approvedMatrixVersion:1};
  const slots=expandMatrixToSlots(matrix,approved); const matrixCheck=validateMatrix(matrix,approved);assert.equal(matrixCheck.isValid,true,JSON.stringify(matrixCheck.errors));
  const hash=computeMatrixIntegrityHash(matrix,approved,1);approved.approvedMatrixHash=hash;
  const {exam,result}=await generateV6Draft({config:approved,matrix,slots,userId:'qa-local-teacher',examId:'qa-'+name,sequence:i+1,seed:'repack-v6-'+name,hash,version:1,codeCount:1,history:[],historyExams:hist});
  assert.equal(exam.generationSource,'v6_bank');assert.equal(result.bankVersion,'6.1.1');assert.equal(exam.questions.length,10);assert.equal(exam.questions.reduce((a,q)=>a+q.score,0),10);assert.equal(exam.gradingGuide.length,10);
  const levelCounts=[1,2,3].map(l=>exam.questions.filter(q=>q.level===l).length);assert.deepEqual(levelCounts,[4,4,2]);
  const scopeOK=exam.questions.every(q=>q.requiredLessonIds.every(l=>l<=endLessonId));assert.ok(scopeOK);
  for(const q of exam.questions){assert.ok(q.v6BankFingerprint);assert.ok(byFp.has(q.v6BankFingerprint));assert.ok(!allFp.has(q.v6BankFingerprint));allFp.add(q.v6BankFingerprint);}
  const gate=validateExamForExport(exam,'full_pack',exam.activeExamCode);assert.equal(gate.canExport,true,JSON.stringify(gate));
  const summary={period:name,bankVersion:result.bankVersion,generationSource:exam.generationSource,questionCount:exam.questions.length,points:exam.totalPoints,levelCounts,mcqCount:exam.questions.filter(q=>q.section==='TN').length,essayCount:exam.questions.filter(q=>q.section==='TL').length,mcqPoints:exam.questions.filter(q=>q.section==='TN').reduce((s,q)=>s+q.score,0),essayPoints:exam.questions.filter(q=>q.section==='TL').reduce((s,q)=>s+q.score,0),preflight:pre.status,matrixReference:pre.matrixReference??null,matrixValid:matrixCheck.isValid,scopeOK,bankFingerprints:exam.questions.length,uniqueSoFar:allFp.size,visualCount:exam.questions.filter(q=>q.diagramSvg||q.svgDiagram?.svgMarkup||q.customImageUrl).length,exportPass:gate.canExport,exportWarnings:gate.warnings,engineWarnings:result.warnings,matrixFingerprint:result.matrixFingerprint};
  fs.writeFileSync(path.join(outDir,name+'.json'),JSON.stringify({exam,summary},null,2));
  let text=`${exam.title}\n40 phút | 10 điểm | Mã ${exam.activeExamCode}\nBẢN NHÁP - cần giáo viên duyệt\n\n`;
  for(const q of exam.questions){text+=`Câu ${q.order} (${q.score} điểm, M${q.level}, ${q.section})\n${q.content}\n`;if(q.options)text+=q.options.map(o=>`${o.id}. ${o.text}`).join('\n')+'\n';if(q.trueFalseItems)text+=JSON.stringify(q.trueFalseItems)+'\n';if(q.matchingPairs)text+=JSON.stringify(q.matchingPairs)+'\n';if(q.fillBlankItems)text+=JSON.stringify(q.fillBlankItems)+'\n';if(q.diagramSvg||q.svgDiagram?.svgMarkup)text+='[Có hình minh họa trong tệp JSON/Word]\n';text+='\n';}
  text+='HƯỚNG DẪN CHẤM\n';for(const g of exam.gradingGuide)text+=`Câu ${g.questionOrder}: ${g.answerSummary}\n${g.detailedSolution}\n\n`;
  fs.writeFileSync(path.join(outDir,name+'.txt'),text);
  try{const bytes=await generateExamDocxBytesAsync(exam,'full_pack');fs.writeFileSync(path.join(outDir,name+'.docx'),bytes);summary.wordGenerated=true;}catch(e){summary.wordGenerated=false;summary.wordError=e.message;}
  hist.push(exam);results.push(summary);fs.writeFileSync(path.join(outDir,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(summary));assert.equal(summary.wordGenerated,true,summary.wordError);
 }
 console.log('PASS: '+allFp.size+' unique V6 fingerprints across four exams');
})().catch(e=>{console.error(e);process.exitCode=1;});
