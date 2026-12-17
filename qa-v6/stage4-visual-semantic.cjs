'use strict';
/** Stage 4 supplement: math-verifiable, source-visible image data; negative cases
 * deliberately tamper labels/measurements. Teacher print review remains required. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const exportFile=path.join(__dirname,'local-results','stage4-visual-semantic.json');
let bank,records,audit,verifyGenerated,createGeneratedGroup,TEMPLATE_REGISTRY,validateVisual;
const mutated=[];
function pick(family){const q=records.find(r=>r.familyId===family&&r.variantCode==='A'&&r.question?.diagramSvg);assert.ok(q,`No image family: ${family}`);return q;}
function checkCorrupted(family,mutate){const q=pick(family),before=q.question.diagramSvg,after=mutate(before,q);assert.notEqual(after,before,`Mutation did not change the diagram: ${family}`);const result=audit(q,after);mutated.push({family,id:q.id,status:result.status});assert.equal(result.status,'mismatch',`${family}: ${result.detail}`);}
test('Source bank: all retained SVGs have a separate mathematical audit status', {timeout:100000},async()=>{
 ({loadBank:bank}=await import('../server-bank/v6/bank.mjs'));
 ({auditLegacyFigure:audit}=await import('../server-bank/v6/legacy-visual-audit.mjs'));
 ({verifyGenerated}=await import('../server-bank/v6/validator.mjs'));
 ({createGeneratedGroup,TEMPLATE_REGISTRY}=await import('../server-bank/v6/templates.mjs'));
 ({validateVisual}=await import('../server-bank/v6/visuals.mjs'));
 const b=bank(undefined,{staticOnly:true});records=b.coreQuestions;
 const r=b.legacyVisualAuditReport;
 assert.ok(r.scanned>700,'Do not silently lose source-bank figures');
 assert.equal(r.teacherReviewRequired,0,'Unverified figure families remain');
 assert.equal(r.mismatchBlocked,0,'A mismatched figure was not corrected');
 assert.equal(r.semanticVerified,r.scanned,'Every retained source figure must be checked');
 assert.equal(records.filter(x=>x.question?.diagramSvg).length,r.scanned);
 console.log('LEGACY_SEMANTIC',JSON.stringify({scanned:r.scanned,checked:r.semanticVerified,review:r.teacherReviewRequired,mismatches:r.mismatchBlocked,families:Object.keys(r.families).length}));
});
test('A change in old chart, scale, mass, fraction or geometry drawing is detected',()=>{
 checkCorrupted('doc-can-tinh-tong',svg=>svg.replace(/(x2=")201\.167/, '$1210.167'));
 checkCorrupted('doi-khoi-luong',svg=>svg.replace('2 tạ 15 kg','2 tạ 14 kg'));
 checkCorrupted('doi-va-tru-khoi-luong',svg=>svg.replace('2 tạ 7 kg','2 tạ 8 kg'));
 checkCorrupted('doi-tan-ta',svg=>svg.replace('1 tấn 4 tạ','1 tấn 5 tạ'));
 checkCorrupted('toi-uu-dong-hop',svg=>svg.replace('Tối đa 13 quyển','Tối đa 14 quyển'));
 checkCorrupted('Vẽ đường thẳng qua điểm cho trước vuông góc với đường đã cho và kiểm tra',svg=>svg.replace('cx="145"','cx="125"'));
 checkCorrupted('phan-so-tu-hinh',svg=>svg.replace('data-monochrome-hatch="true"','data-hatch-erased="true"'));
 checkCorrupted('Đọc một giá trị từ biểu đồ cột',svg=>svg.replace('height="77.50"','height="75.50"'));
 checkCorrupted('dien-tich-hcn',svg=>svg.replace('>13 m</text>','>12 m</text>'));
});
test('New real-world drawings: grade 4 routes and fruit-market weights, all sampled groups independently solved',async()=>{
 let count=0;const names=['quality_route_round_trip','quality_market_baskets'];
 for(const name of names){const meta=TEMPLATE_REGISTRY.find(x=>x.id===name);assert.ok(meta&&meta.groupCount>=15);
  for(const n of [0,1,Math.floor(meta.groupCount/2),meta.groupCount-1])for(const r of createGeneratedGroup(name,n)){
   const independentlySolved=verifyGenerated(r);assert.ok(independentlySolved.visual);
   assert.equal(validateVisual(r.visualSpec.kind,r.question.diagramSvg,r.visualSpec.data),true);
   assert.ok(r.grading.answerSummary.endsWith(name==='quality_route_round_trip'?' m':' kg'));
   assert.equal(r.question.svgDiagram.svgMarkup,r.question.diagramSvg);count++;
  }
 }
 assert.equal(count,24);console.log('CONTEXT_DIAGRAMS',count);
});
test('New drawings reject tampering with distance, mass and baseline visual structure',async()=>{
 const route=createGeneratedGroup('quality_route_round_trip',0)[0],market=createGeneratedGroup('quality_market_baskets',0)[0];
 assert.throws(()=>validateVisual('route_stops',route.question.diagramSvg.replace('160 m','180 m'),route.visualSpec.data));
 assert.throws(()=>validateVisual('route_stops',route.question.diagramSvg.replace('data-route="2"','data-route="3"'),route.visualSpec.data));
 assert.throws(()=>validateVisual('market_baskets',market.question.diagramSvg.replace('Sọt A: 9 kg','Sọt A: 8 kg'),market.visualSpec.data));
 assert.throws(()=>validateVisual('market_baskets',market.question.diagramSvg.replace('data-basket="B"','data-basket="A"'),market.visualSpec.data));
 assert.throws(()=>verifyGenerated({...route,question:{...route.question,diagramSvg:route.question.diagramSvg.replace('160 m','180 m')}}));
 assert.throws(()=>verifyGenerated({...market,question:{...market.question,diagramSvg:market.question.diagramSvg.replace('Sọt A: 9 kg','Sọt A: 8 kg')}}));
});
test('Semantic audit report is written separately from the shipped question-bank checksum',()=>{
 const b=bank(undefined,{staticOnly:true});const report={staticVisuals:b.legacyVisualAuditReport.scanned,mathVerified:b.legacyVisualAuditReport.semanticVerified,blocked:b.legacyVisualAuditReport.mismatchBlocked,requiresTeacherReviewForPrint:true,negativeMutations:mutated,newRealLifeFamilies:2};
 fs.mkdirSync(path.dirname(exportFile),{recursive:true});fs.writeFileSync(exportFile,JSON.stringify(report,null,2),'utf8');
 assert.equal(report.negativeMutations.length,9);
});
