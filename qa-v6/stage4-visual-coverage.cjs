'use strict';
// Survey every static bank SVG and two representative generated records per template.
// A structural survey does NOT constitute proof of mathematical data correctness.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createRequire}=require('node:module');
const output=path.join(__dirname,'local-results','stage4-visual-coverage.json');
const dangerous=/<(?:script|foreignObject|iframe)\b|\son\w+\s*=|(?:href|xlink:href)\s*=/i;
const numerics=/\b\d+(?:[.,]\d+)?\b/g;
const seen=[];
test('All static and representative generated visual records have structurally safe SVG', {timeout:100000},async()=>{
 const {loadBank}=await import('../server-bank/v6/bank.mjs');
 const {TEMPLATE_REGISTRY,createGeneratedGroup}=await import('../server-bank/v6/templates.mjs');
 const b=loadBank(undefined,{staticOnly:true});
 const items=b.coreQuestions.map(r=>({r,origin:'static'}));
 for(const t of TEMPLATE_REGISTRY)for(const i of [...new Set([0,Math.max(0,t.groupCount-1)])])for(const r of createGeneratedGroup(t.id,i))items.push({r,origin:'generated'});
 const problems=[],families=new Set();let imgs=0,staticImgs=0,generatedImgs=0;
 for(const {r,origin} of items){
  const q=r.question??{},svg=q.diagramSvg||q.svgDiagram?.svgMarkup;
  if(!svg)continue;
  imgs++;if(origin==='static')staticImgs++;else generatedImgs++;
  families.add(r.v6?.origin?.templateId||r.familyId||r.id);
  if(typeof svg!=='string'||!/^<svg\b/.test(svg)||!/<\/svg>\s*$/.test(svg)||!(/\bviewBox=/.test(svg))||dangerous.test(svg))problems.push({id:r.id,reason:'unsafe_or_incomplete_svg'});
  if(q.diagramSvg&&q.svgDiagram?.svgMarkup&&q.diagramSvg!==q.svgDiagram.svgMarkup)problems.push({id:r.id,reason:'svg_representations_disagree'});
  if(/\blối vào\b/iu.test(q.content||'')&&/\b(?:hàng rào|rào)\b/iu.test(q.content||'')&&!/data-fence=/.test(svg))problems.push({id:r.id,reason:'gate_not_drawn'});
 }
 const staticAudit=b.legacyVisualAuditReport||{};
 const report={source:'stage4 visual audit',recordsInspected:items.length,visualRecords:imgs,staticVisualRecords:staticImgs,generatedVisualRecords:generatedImgs,representativeFamilies:families.size,semanticVerifiedStatic:staticAudit.semanticVerified||0,semanticReviewStatic:staticAudit.teacherReviewRequired||0,semanticBlockedStatic:staticAudit.mismatchBlocked||0,structuralProblems:problems.length,problems,warning:'Automatic mathematical checks confirm only the supported rules; teacher visual/print review is still required. Generated figures are checked independently during template verification.'};
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2));
 console.log(JSON.stringify({...report,problems:problems.slice(0,10)}));
 assert.equal(problems.length,0,'Visual structure or fence discrepancy found');
 assert.equal(report.semanticVerifiedStatic,staticImgs,'All retained static diagrams require a mathematical-data check');
 assert.equal(report.semanticReviewStatic,0);
 assert.equal(report.semanticBlockedStatic,0);
});
test('Hatched fractional diagram is independently legible without colour',async()=>{
 const {stripSvg,validateVisual}=await import('../server-bank/v6/visuals.mjs');
 const svg=stripSvg({denominator:7,shaded:3});
 assert.equal((svg.match(/data-shaded-part=/g)||[]).length,3);
 assert.equal(validateVisual('strip',svg,{denominator:7,shaded:3}),true);
 assert.throws(()=>validateVisual('strip',svg.replace('data-shaded-part="2"','data-missing-part="2"'),{denominator:7,shaded:3}));
});
