'use strict';
require('./register-ts.cjs');
const {createSampleExamHK1}=require('../lib/curriculum-data.ts');
const {buildExamDocumentZip}=require('../lib/document-export-package.ts');
(async()=>{
 const {generateForApp}=await import('../server-bank/v6/app-bridge.mjs');
 for(const [sem,examType,end] of [['HK1','mid_term',17],['HK1','final_term',37],['HK2','mid_term',59],['HK2','final_term',73]]){
  const config={semester:sem,examType,durationMinutes:40,totalPoints:10,format:'mcq_and_essay',startLessonId:1,endLessonId:end,selectedLessonIds:Array.from({length:end},(_,i)=>i+1),levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,codeCount:1};
  let engine;
  for(let attempt=0;attempt<6;attempt++){
    try{engine=generateForApp({config,seed:`stage5-v6-export-${sem}-${examType}:${attempt}`});break;}
    catch(e){if(e?.detail?.code!=='SEARCH_LIMIT'||attempt===5)throw e;}
  }
  const version=engine.versions[0];
  const exam={...createSampleExamHK1(`stage5-verify-${sem}-${examType}`),semester:sem,examType,durationMinutes:40,totalPoints:10,totalQuestions:version.questions.length,generationSource:'v6_bank',isSampleData:false,matrixApprovalStatus:'approved',config:engine.config,matrix:engine.matrix,matrixSpecificationTable:engine.matrixSpecificationTable,questions:version.questions,gradingGuide:version.gradingGuide,examCodes:engine.versions,activeExamCode:version.code,title:`Kiem tra ${sem} ${examType}`};
  const res=await buildExamDocumentZip(exam,['student_exam','rubric','matrix'],'docx',{examFont:'Times New Roman',examFontSize:13,exportApprovalMode:'draft'});
  console.log('PASS_REAL_V6_WORD',sem,examType,'questions',exam.questions.length,'bytes',res.bytes.length,'visuals',exam.questions.filter(q=>q.diagramSvg||q.svgDiagram||q.customImageUrl).length);
 }
})().catch(e=>{console.error(e);process.exitCode=1});
