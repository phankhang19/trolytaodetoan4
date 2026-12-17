'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('./register-ts.cjs');
const {mergeV6UsageHistory}=require('../lib/v6-history.ts');
const {sanitizeGuestUsage,mergeGuestUsage}=require('../lib/guest-session.ts');
const baseKeys=['questionFingerprints','contentKeys','stemHashes','matrixFingerprints','templateHashes'];
const newKeys=['conceptHashes','objectiveHashes','facetHashes','contextHashes','strategyHashes'];
const get=()=>import('../server-bank/v6/templates.mjs');

test('Ten authored stage-three families independently recompute answers and diagrams',async()=>{
 const {listTemplates,createGeneratedGroup}=await get();
 const {verifyGenerated}=await import('../server-bank/v6/validator.mjs');
 const stage3=listTemplates().filter(t=>t.id.startsWith('stage3_'));
 assert.equal(stage3.length,10);
 const seenContexts=new Set(),seenObjectives=new Set();let checked=0;
 for(const t of stage3){
  assert.ok(t.groupCount>=3,`no meaningful variants: ${t.id}`);
  for(const idx of new Set([0,Math.floor(t.groupCount/2),t.groupCount-1])){
   const group=createGeneratedGroup(t.id,idx);
   assert.equal(group.length,3);
   for(const r of group){verifyGenerated(r);checked++;assert.equal(r.autoSelectionBlocked,false);assert.equal(r.reviewStatus,'pending_teacher_review');seenContexts.add(r.contextKey);seenObjectives.add(r.officialYccdId);}
  }
 }
 assert.equal(checked,90);assert.ok(seenContexts.size>=9);assert.ok(seenObjectives.size>=8);
});

test('Tampering with a visible answer or chart data is rejected',async()=>{
 const {createGeneratedGroup}=await get();
 const {verifyGenerated}=await import('../server-bank/v6/validator.mjs');
 const correct=createGeneratedGroup('stage3_tree_planting_chart',0)[0];
 const bad=structuredClone(correct);bad.grading.answerSummary='999 cây';
 assert.throws(()=>verifyGenerated(bad),/Đáp án sai|khớp/);
 const wrongSvg=structuredClone(correct);wrongSvg.question.diagramSvg=wrongSvg.question.diagramSvg.replace('data-bar="0"','data-bar="9"');
 assert.throws(()=>verifyGenerated(wrongSvg));
});

test('Guest and Google compact history retain hash-only concept, YCCD, context and strategy',async()=>{
 const one='a'.repeat(64),two='b'.repeat(64);
 const u={questionFingerprints:[one],contentKeys:[],stemHashes:[],matrixFingerprints:[],templateHashes:[two],conceptHashes:[one],objectiveHashes:[two],facetHashes:[one],contextHashes:[two],strategyHashes:[one]};
 const parsed=sanitizeGuestUsage({...u,conceptHashes:['invalid',one,one]});
 for(const k of [...baseKeys,...newKeys])assert.ok(Array.isArray(parsed[k]),k);
 assert.deepEqual(parsed.conceptHashes,[one]);
 const now=new Date().toISOString(),guest=mergeGuestUsage([{id:'t1',updatedAt:now,v6UsageHistory:u}]);
 assert.deepEqual(guest[0].v6UsageHistory.objectiveHashes,[two]);
 assert.deepEqual(guest[0].v6UsageHistory.strategyHashes,[one]);
 const google=mergeV6UsageHistory(u,undefined,u);
 assert.deepEqual(google.conceptHashes,[one]);
 assert.ok(!JSON.stringify(guest).includes('mỗi học sinh'));
});

test('Compact hash-only history reaches concept and YCCĐ novelty policy after server cache reset',async()=>{
 const {getRuntimeBank}=await import('../server-bank/v6/app-bridge.mjs');
 const {prepareHistory}=await import('../server-bank/v6/history.mjs');
 const {diversityKeys}=await import('../server-bank/v6/diversity.mjs');
 const bank=getRuntimeBank();
 const r=bank.coreQuestions.find(q=>q.v6?.origin?.templateId==='stage3_science_seeds');assert.ok(r);
 const d=diversityKeys(r);
 const u={questionFingerprints:[],contentKeys:[],stemHashes:[],matrixFingerprints:[],conceptHashes:[d.concept],objectiveHashes:[d.objective],contextHashes:[d.contextHash],facetHashes:[d.facet],strategyHashes:[d.reasoningStrategy],templateHashes:[d.stemPattern]};
 const p=prepareHistory(bank,{usageHistory:u});
 assert.ok(p.recentConceptUses[d.concept]>=1);
 assert.ok(p.recentObjectiveUses[d.objective]>=1);
 assert.ok(p.recentStrategyUses[d.reasoningStrategy]>=1);
 assert.ok(p.recentContextHashUses[d.contextHash]>=1);
 assert.ok(p.recentPatternUses[d.stemPattern]>=1);
 assert.equal(p.history,undefined);
});
