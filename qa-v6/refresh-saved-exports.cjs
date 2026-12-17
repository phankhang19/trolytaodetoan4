'use strict';
// Re-render saved exam JSON after presentation changes, without regenerating content.
const fs=require('node:fs'),path=require('node:path');require('./register-ts.cjs');
require('../server/font-environment.ts');
const {buildPrintableExamHtml,generateExamDocxBytesAsync}=require('../lib/docx-export.ts');
(async()=>{
 const dir=path.resolve(process.argv[2]||'qa-v6/local-results/revision16');
 if(!fs.existsSync(dir))throw Error('Run npm run test:16-exams first. Missing directory: '+dir);
 let count=0;
 for(const name of fs.readdirSync(dir).filter(x=>/^(KHACH|GOOGLE_FIXTURE)-.*\.json$/.test(x))){
  const exam=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));const options={examFont:'Be Vietnam Pro',examFontSize:13,exportApprovalMode:'draft'};
  fs.writeFileSync(path.join(dir,name.replace(/\.json$/,'.html')),buildPrintableExamHtml(exam,'student_exam',options));
  fs.writeFileSync(path.join(dir,name.replace(/\.json$/,'.docx')),await generateExamDocxBytesAsync(exam,'student_exam',options));count++;
 }
 const sample=JSON.parse(fs.readFileSync(path.join(dir,'KHACH-CK2-1.json'),'utf8'));const fonts=path.join(dir,'font-samples');fs.mkdirSync(fonts,{recursive:true});
 for(const size of [11,13,16])fs.writeFileSync(path.join(fonts,`exam-${size}pt.html`),buildPrintableExamHtml(sample,'student_exam',{examFont:'Be Vietnam Pro',examFontSize:size,exportApprovalMode:'draft'}));
 console.log('Refreshed '+count+' saved exams and three font samples.');
})().catch(e=>{console.error(e);process.exitCode=1;});
