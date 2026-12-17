'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const fs=require('node:fs');
const path=require('node:path');
require('./register-ts.cjs');
const {createSampleExamHK1}=require('../lib/curriculum-data.ts');
const {planExamDocumentZip,buildExamDocumentZip}=require('../lib/document-export-package.ts');
const {buildPrintableExamHtml,generateExamDocxBytes,isPdfFontUnavailableError}=require('../lib/docx-export.ts');
const {validateExamForExport}=require('../lib/exam-rules.ts');
const outputDir=path.resolve(__dirname,'../../stage5-qa');
function sample(){const exam=createSampleExamHK1('stage5-fixture');exam.activeExamCode='101';return exam;}
function storedEntries(bytes){const data=Buffer.from(bytes);const result=new Map();for(let p=0;p+30<data.length&&data.readUInt32LE(p)===0x04034b50;){const filenameSize=data.readUInt16LE(p+26),extraSize=data.readUInt16LE(p+28),size=data.readUInt32LE(p+18);const filename=data.subarray(p+30,p+30+filenameSize).toString();const start=p+30+filenameSize+extraSize;result.set(filename,data.subarray(start,start+size));p=start+size;}return result;}
test('Stage 5: default font is Times New Roman at 13pt; A4 uses shared title and code',()=>{
 const ex=sample(),html=buildPrintableExamHtml(ex,'student_exam');
 assert.match(html,/font-size: 13pt/);assert.match(html,/Times New Roman/);
 assert.match(html,/@page \{ size: A4;/);assert.match(html,/Ma\u0303|M\u00e3 \u0111\u1ec1: 101/i);
 const doc=storedEntries(generateExamDocxBytes(ex,'student_exam'));
 const xml=doc.get('word/document.xml').toString();
 assert.match(xml,/w:ascii="Times New Roman"/);assert.match(xml,/w:sz w:val="26"/);
 assert.match(xml,/w:pgSz w:w="11906" w:h="16838"/);
 assert.doesNotMatch(xml,/\u0110\u00c1P \u00c1N V\u00c0 H\u01af\u1edaNG D\u1eaaN CH\u1ea4M/);
});
test('Stage 5: ZIP validates every selected mode; no other code or source exam is mutated',async()=>{
 const ex=sample(),original=JSON.stringify(ex);
 const plan=planExamDocumentZip(ex,['rubric','student_exam','matrix','rubric'],'docx');
 assert.deepEqual(plan.entries.map(e=>e.mode),['student_exam','rubric','matrix']);
 assert.throws(()=>planExamDocumentZip(ex,[],'docx'));
 assert.throws(()=>planExamDocumentZip(ex,['unknown'],'docx'));
 const invalid=structuredClone(ex);invalid.questions=[];
 assert.throws(()=>planExamDocumentZip(invalid,['student_exam','matrix'],'docx'));
 const bundle=await buildExamDocumentZip(ex,['matrix','student_exam','rubric'],'docx',{examFont:'Times New Roman',examFontSize:13,exportApprovalMode:'draft'});
 const files=storedEntries(bundle.bytes);
 for(const entry of plan.entries){assert.ok(files.has(entry.fileName));assert.equal(files.get(entry.fileName)[0],0x50);assert.equal(files.get(entry.fileName)[1],0x4b);}
 const metadata=JSON.parse(files.get('DANH_MUC_TAI_LIEU.json').toString());
 assert.equal(metadata.documentFontRequested,'Times New Roman');assert.equal(metadata.documentFontSizePt,13);
 assert.equal(metadata.examCode,'101');assert.equal(metadata.documentModes.length,3);
 assert.match(files.get('01_De_hoc_sinh.docx').toString(),/word\/document\.xml/);
 assert.equal(JSON.stringify(ex),original);
 fs.mkdirSync(outputDir,{recursive:true});fs.writeFileSync(path.join(outputDir,'stage5-document-bundle.docx.zip'),bundle.bytes);
 console.log('STAGE5_DOCUMENT_ZIP',JSON.stringify({bytes:bundle.bytes.length,files:[...files.keys()]}));
});
test('Stage 5: long-answer PDF text can flow between pages while the question stem stays with the diagram',()=>{
 const source=fs.readFileSync('lib/docx-export.ts','utf8');
 assert.doesNotMatch(source,/stack:content\.splice\(questionStart\),unbreakable:true/);
 assert.match(source,/The stem and diagram remain together/);
 const css=fs.readFileSync('src/presentation.css','utf8');
 assert.match(css,/\.q-block:not\(\.objective\)\{break-inside:auto/);
 assert.doesNotMatch(source,/paragraphs\.slice\(questionBlockStart\), true\)\);/);
 assert.match(source,/\.last-question-block\{break-inside:auto/);
});
test('Stage 5: detailed specification shows real approved YCCD, never a blank label or mismatched old slot',()=>{
 const {specificationDisplayRows}=require('../lib/exam-document-presentation.ts');
 const ex=sample(),q=ex.questions[0];
 const detached={...q,learningObjective:'',subtopic:'',matrixSlotId:'stage5-slot'};
 const spec={slotId:'stage5-slot',type:q.type,level:q.level,score:q.score,learningObjective:'Thuc hien phep tinh theo yeu cau'};
 const row=specificationDisplayRows([detached],[spec])[0];
 assert.match(row.objective,/Thuc hien phep tinh theo yeu cau/);
 assert.ok(!row.objective.endsWith(': '));
 const mismatch=specificationDisplayRows([detached],[{...spec,score:q.score+1}])[0];
 assert.doesNotMatch(mismatch.objective,/Thuc hien phep tinh theo yeu cau/);
 const docs=storedEntries(generateExamDocxBytes(ex,'matrix'));
 const xml=docs.get('word/document.xml').toString();
 assert.match(xml,/Yêu cầu cần đạt:/);
 const html=buildPrintableExamHtml(ex,'matrix');
 assert.match(html,/Yêu cầu cần đạt:/);
});
test('Stage 5: missing licensed PDF fonts require explicit fallback consent; bundle uses one code and one font',async()=>{
 const ex=sample();const oldLoad=Module._load;let captured=[];
 const fake={addVirtualFileSystem(){},addFonts(){},createPdf(def){captured.push(def);return{getBuffer:async()=>Buffer.from('%PDF-1.4\n'+'X'.repeat(300))};}};
 Module._load=function(name,...args){if(name==='pdfmake/build/pdfmake')return fake;if(name==='pdfmake/build/vfs_fonts')return {};return oldLoad.call(this,name,...args);};
 try{
   await assert.rejects(()=>buildExamDocumentZip(ex,['rubric'],'pdf',{examFont:'Times New Roman'}),isPdfFontUnavailableError);
   const exported=await buildExamDocumentZip(ex,['rubric','matrix'],'pdf',{examFont:'Times New Roman',examFontSize:13,allowPdfFontFallback:true});
   const files=storedEntries(exported.bytes);
   assert.equal(files.get('02_Dap_an_Huong_dan_cham.pdf').subarray(0,4).toString(),'%PDF');
   assert.equal(files.get('03_Ma_tran.pdf').subarray(0,4).toString(),'%PDF');
   assert.ok(captured.length>=2);assert.ok(captured.every(def=>def.defaultStyle.font==='Roboto'));
   assert.ok(captured.every(def=>def.defaultStyle.fontSize===13&&def.pageSize==='A4'));
   assert.match(JSON.stringify(captured[0].footer(1)),/Roboto/);
   const manifest=JSON.parse(files.get('DANH_MUC_TAI_LIEU.json').toString());assert.equal(manifest.pdfFontFallbackConfirmed,true);
 }finally{Module._load=oldLoad;}
});
test('Stage 5: user is informed of pedagogical warnings without bypassing corrupt-file blockers',()=>{
 const original=sample();const long=structuredClone(original);long.durationMinutes=1;
 const result=validateExamForExport(long,'student_exam','101',{exportApprovalMode:'draft'});
 assert.equal(result.canExport,true);
 assert.ok(result.warnings.length>=1&&result.warnings.some(w=>w.includes('ph\u00fat')));
 const source=fs.readFileSync('components/exam-detail-view.tsx','utf8');
 assert.match(source,/download-document-zip/);assert.match(source,/selectedBundleModes/);assert.match(source,/isPdfFontUnavailableError/);
 assert.match(source,/gateCheck\.warnings\.length && !window\.confirm/);
});
