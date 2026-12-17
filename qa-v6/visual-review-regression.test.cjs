'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
require('./register-ts.cjs');
const {questionReviewSignature,isQuestionTeacherReviewed}=require('../lib/question-review.ts');
const {presentQuestionSvg,questionDataTable,dataTableHtml,visualDimensions}=require('../lib/visual-presentation.ts');
const {createSampleExamHK1,buildAutoSvgDiagramForQuestion}=require('../lib/curriculum-data.ts');
const {validateExamForExport}=require('../lib/exam-rules.ts');
test('Review is explicit, owner scoped and invalidated by content, figure or marking changes',()=>{
 const ex=createSampleExamHK1('review-owner'),q=structuredClone(ex.questions[0]),g=structuredClone(ex.gradingGuide[0]);
 assert.equal(isQuestionTeacherReviewed(q,g,ex.userId),false);
 q.teacherReview={signature:questionReviewSignature(q,g),reviewedBy:ex.userId,reviewedAt:new Date().toISOString()};
 assert.equal(isQuestionTeacherReviewed(q,g,ex.userId),true);assert.equal(isQuestionTeacherReviewed(q,g,'another'),false);
 assert.equal(isQuestionTeacherReviewed({...q,content:q.content+' changed'},g,ex.userId),false);
 assert.equal(isQuestionTeacherReviewed(q,{...g,score:g.score+.5},ex.userId),false);
 assert.equal(isQuestionTeacherReviewed({...q,diagramSvg:'<svg></svg>'},g,ex.userId),false);
 assert.equal(isQuestionTeacherReviewed({...q,updatedAt:new Date().toISOString()},g,ex.userId),true);
});
test('Unreviewed samples remain draft-exportable but cannot become official through a status string',()=>{
 const ex=createSampleExamHK1('review-owner');ex.isSampleData=false;ex.workflowStatus='\u0110\u00e3 duy\u1ec7t';ex.approvalStatusByCode={'101':{isApproved:true,approvedAt:new Date().toISOString(),approvedByUid:ex.userId}};
 assert.equal(validateExamForExport(ex,'student_exam','101',{exportApprovalMode:'draft'}).canExport,true);
 assert.equal(validateExamForExport(ex,'student_exam','101',{exportApprovalMode:'official'}).canExport,false);
});
test('Static bank repair is an overlay; source checksum remains unchanged',async()=>{
 const {loadBank}=await import('../server-bank/v6/bank.mjs');const bank=loadBank(undefined,{staticOnly:true});
 assert.equal(bank.visualRepairReport.scanned,856);assert.equal(bank.visualRepairReport.decorativeRemoved,130);assert.equal(bank.visualRepairReport.nativeTables,6);assert.equal(bank.visualRepairReport.rectangleAssumptions,132);
 assert.equal(bank.coreQuestions.length,2364);assert.ok(Object.isFrozen(bank));
});
test('Garden has a true rectangle, proportional planted region and independently readable data',async()=>{
 const {plantedGardenSvg,readFinalData}=await import('../server-bank/v6/visual-final-patterns.mjs');
 const svg=plantedGardenSvg([18,10,105]);assert.deepEqual(readFinalData(svg),[18,10,105]);assert.match(svg,/data-garden="true"/);assert.match(svg,/data-planted="true"/);assert.equal(questionDataTable({diagramSvg:svg}),null);
 const rects=[...svg.matchAll(/<rect data-(garden|planted)="true"[^>]*width="([\d.]+)" height="([\d.]+)"/g)];
 assert.equal(rects.length,2);assert.ok(Math.abs(+rects[0][2]/+rects[0][3]-1.8)<1e-9);assert.ok(Math.abs(+rects[1][2]/+rects[0][2]-105/180)<1e-9);
 assert.throws(()=>plantedGardenSvg([18,10,190]));
});
test('Tagged data becomes editable native table; malformed and untagged images do not',async()=>{
 const {finalDataSvg}=await import('../server-bank/v6/visual-final-patterns.mjs');
 const svg=finalDataSvg({title:'Inputs',labels:['A','B'],values:[12,19]});const table=questionDataTable({diagramSvg:svg});assert.deepEqual(table.rows,[['A','12'],['B','19']]);assert.match(dataTableHtml(table),/<table/);assert.doesNotMatch(dataTableHtml(table),/<svg|<img/);
 assert.equal(questionDataTable({diagramSvg:svg.replace('data-visual-kind="data-table"','')}),null);
});
test('Visual presentation preserves mathematical coordinates and values while fixing face, tiny text and padding',()=>{
 const svg='<svg class="w-full" width="480" height="240" viewBox="0 0 480 240"><text x="24" y="16" font-family="Arial" font-size="10">105</text><rect x="20" y="40" width="180" height="100"/></svg>';
 const rendered=presentQuestionSvg(svg,'Times New Roman',16);assert.match(rendered,/Times New Roman/);assert.doesNotMatch(rendered,/font-family="Arial"|class="w-full"/);assert.match(rendered,/>105<\/text>/);assert.match(rendered,/<rect x="20" y="40" width="180" height="100"/);assert.match(rendered,/viewBox="-10 -10 500 260"/);assert.ok(visualDimensions(rendered).width<=650);
});
test('Unknown chart data and generic bar-model requests never invent numbers or a diagram',()=>{
 const base=createSampleExamHK1('u').questions[0];
 assert.equal(buildAutoSvgDiagramForQuestion({...base,content:'Quan s\u00e1t bi\u1ec3u \u0111\u1ed3 d\u01b0\u1edbi \u0111\u00e2y.'},true),undefined);
 assert.equal(buildAutoSvgDiagramForQuestion({...base,content:'Quan s\u00e1t s\u01a1 \u0111\u1ed3 \u0111o\u1ea1n th\u1eb3ng d\u01b0\u1edbi \u0111\u00e2y.'},true),undefined);
});
