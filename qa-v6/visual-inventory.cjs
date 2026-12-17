'use strict';
const fs=require('node:fs'),path=require('node:path');require('./register-ts.cjs');
const {presentQuestionSvg,questionDataTable,dataTableHtml}=require('../lib/visual-presentation.ts');
const out=path.resolve(process.argv[2]||'qa-v6/local-results/visual-inventory');fs.mkdirSync(out,{recursive:true});
(async()=>{
 const {loadBank}=await import('../server-bank/v6/bank.mjs');
 const {TEMPLATE_REGISTRY,createGeneratedGroup}=await import('../server-bank/v6/templates.mjs');
 const {finalDataSvg}=await import('../server-bank/v6/visual-final-patterns.mjs');
 const staticBank=loadBank(undefined,{staticOnly:true}),records=staticBank.coreQuestions.slice(),samples=new Map();
 let dynamicRecords=0;
 for(const t of TEMPLATE_REGISTRY)for(const index of [...new Set([0,Math.max(0,t.groupCount-1)])]){const group=createGeneratedGroup(t.id,index);records.push(...group);dynamicRecords+=group.length;}
 const visuals=[];
 for(const r of records){const q=r.question,svg=q?.diagramSvg||q?.svgDiagram?.svgMarkup;if(!svg)continue;const table=questionDataTable(q),key=r.v6?.origin?.templateId||r.familyId||r.id;
  const item={id:r.id,family:key,origin:r.origin,stem:q.content,table:!!table,markup:table?dataTableHtml(table):presentQuestionSvg(svg,'Be Vietnam Pro',13)};
  visuals.push(item);if(!samples.has(key))samples.set(key,item);
 }
 fs.writeFileSync(path.join(out,'all-visuals.json'),JSON.stringify(visuals,null,2));fs.writeFileSync(path.join(out,'samples.json'),JSON.stringify([...samples.values()],null,2));
 const report={...staticBank.visualRepairReport,staticRecords:staticBank.coreQuestions.length,dynamicRecords,templates:TEMPLATE_REGISTRY.length,remainingVisualRecords:visuals.length,representativeFamilies:samples.size};
 fs.writeFileSync(path.join(out,'inventory.json'),JSON.stringify(report,null,2));
 fs.writeFileSync(path.join(out,'garden.svg'),presentQuestionSvg(finalDataSvg({title:'K\u00edch th\u01b0\u1edbc khu v\u01b0\u1eddn',labels:['Chi\u1ec1u d\u00e0i (m)','Chi\u1ec1u r\u1ed9ng (m)','Di\u1ec7n t\u00edch \u0111\u00e3 tr\u1ed3ng (m\u00b2)'],values:[18,10,105]}),'Be Vietnam Pro',13));
 console.log(report);
})().catch(e=>{console.error(e);process.exitCode=1;});
