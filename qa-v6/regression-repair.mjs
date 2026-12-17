import assert from 'node:assert/strict';
import {listMatrixProfiles, rankMatrixProfilesForRequest} from '../server-bank/v6/matrix-library.mjs';
import {getRuntimeBank,makeBankRequest} from '../server-bank/v6/app-bridge.mjs';
import {normalizeRequest,createFlexiblePlan,assembleFlexible} from '../server-bank/v6/flex.mjs';
const entries=listMatrixProfiles();assert.equal(entries.length,472);assert.equal(new Set(entries.map(x=>x.id)).size,472);
const config={semester:'HK2',examType:'final_term',durationMinutes:40,totalPoints:10,startLessonId:1,endLessonId:73,mcqCount:6,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,levelRatioMode:'question_count',levelDistribution:{level1:40,level2:40,level3:20},codeCount:3,additionalRequirements:'Khong'};
const {req}=makeBankRequest({config,seed:'repair18-three-codes'});assert.equal(req.codeCount,3);
const candidates=rankMatrixProfilesForRequest(normalizeRequest(req));assert.ok(candidates.length>0);assert.ok(candidates.every(x=>x.entry.period==='final_term_hk2'));
const bank=getRuntimeBank();const plan=createFlexiblePlan(bank,req);const exam=assembleFlexible(bank,plan,{approvedHash:plan.approvalHash});assert.equal(exam.versions.length,3);
const all=exam.versions.flatMap(x=>x.questions);assert.equal(all.length,30);assert.equal(new Set(all.map(x=>x.v6BankFingerprint)).size,30);
for(const v of exam.versions){assert.equal(v.questions.length,10);assert.equal(v.questions.reduce((s,q)=>s+q.score,0),10);assert.deepEqual(v.questions.map(q=>[q.level,q.type,q.score]),exam.versions[0].questions.map(q=>[q.level,q.type,q.score]));}
assert.throws(()=>assembleFlexible(bank,{...plan,codeCount:2},{approvedHash:plan.approvalHash}));
assert.throws(()=>normalizeRequest({config:{...config,endLessonId:74}}));
assert.throws(()=>normalizeRequest({config:{...config,mcqTotalPoints:9,essayTotalPoints:6}}));
console.log(JSON.stringify({catalog:entries.length,ranked:candidates.length,threeCodes:exam.versions.map(v=>v.code),uniqueFingerprints:30,reference:plan.matrixReference,negativeCases:3}));
