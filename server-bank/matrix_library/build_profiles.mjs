import {readFileSync,writeFileSync} from 'node:fs';
import {loadBank,createPlan,assembleFromPlan} from '../position-engine.mjs';
import {hash,canonical} from '../v6/common.mjs';
const bank=loadBank(), root=new URL('./',import.meta.url), sources=JSON.parse(readFileSync(new URL('official_sources.json',root),'utf8')).sources, entries=[], seen=new Set(), failed=[], trials={}, target=Number(process.argv[2]||32), rounds=Number(process.argv[3]||12);
const labels={mid_term_hk1:'Giữa học kỳ I',final_term_hk1:'Cuối học kỳ I',mid_term_hk2:'Giữa học kỳ II',final_term_hk2:'Cuối học kỳ II'};
const counters={},familyUses={},methodUses={};
const customShapes=[
 ['8c',35,[[1,1],[1,1],[2,1],[2,1]],[[1,2],[2,1],[2,1],[3,2]]],
 ['11c',45,[[1,.5],[1,.5],[1,.5],[1,.5],[2,.5],[2,.5],[2,1]],[[1,2],[2,1],[2,1],[3,2]]],
 ['14c',50,[[1,.5],[1,.5],[1,.5],[1,.5],[1,.5],[1,.5],[2,.5],[2,.5],[2,.5],[2,.5]],[[1,1],[2,1],[2,1],[3,2]]],
 ['9c',40,[[1,.5],[1,.5],[1,1],[2,1],[2,1]],[[1,2],[2,1],[2,1],[3,2]]],
 ['13c',45,[[1,.5],[1,.5],[1,.5],[1,.5],[1,.5],[1,.5],[2,.5],[2,.5],[2,1]],[[1,2],[2,1],[2,1],[3,1]]]
];
const bases=[...bank.profiles,...Object.keys(labels).flatMap(period=>customShapes.map(([name,durationMinutes,tn,tl])=>({id:period+'-'+name+'-custom',period,durationMinutes,positions:[...tn.map(([level,score])=>({section:'TN',level,score})),...tl.map(([level,score])=>({section:'TL',level,score}))]})))];
for(let round=0;round<rounds;round++){
 for(const base of bases){
 const period=base.period;if((counters[period]||0)>=target)continue;trials[period]=(trials[period]||0)+1;
 const seed='matrix-6.0.2-'+round+'-'+base.id;
 try{
 const first=createPlan(bank,bank.profiles.some(x=>x.id===base.id)?base.id:base,{variants:3,seed,policy:{maxAttempts:1800,recentFamilyUses:familyUses[period]??={},recentMethodUses:methodUses[period]??={}}});
 for(const c of first.contracts){const f=c.signature.group,m=c.signature.method;familyUses[period][f]=(familyUses[period][f]||0)+1;methodUses[period][m]=(methodUses[period][m]||0)+1;}
 const signature=hash([period,first.contracts.map(c=>canonical([c.section,c.level,c.score,c.signature.facet])).sort()]);
 if(seen.has(signature))continue;
 const n=(counters[period]||0)+1,id=`mx-${period}-${String(n).padStart(3,'0')}`;
 const profile={id,period,durationMinutes:first.profile.durationMinutes,scope:first.profile.scope,title:`${labels[period]} – Ma trận mở rộng ${String(n).padStart(3,'0')}`,sourceModel:'Ma trận tổng hợp V6.0.2, tham khảo tài liệu chính thức; không phải ma trận do trường ban hành.',positions:first.contracts.map((c,i)=>({position:i+1,section:c.section,level:c.level,score:c.score,roleId:c.roleId,filters:{...c.filters,facets:[c.signature.facet]}}))};
 const policy=structuredClone(first.selectionPolicy);delete policy.recentFamilyUses;delete policy.recentMethodUses;policy.maxAttempts=3000;
 const plan=createPlan(bank,profile,{variants:3,seed:'matrix-verify-'+id,policy});const result=assembleFromPlan(bank,plan,{approvedHash:plan.planHash,seed:plan.seed});
 const rows=plan.matrixByStrand.map(r=>({topic:r.topic,totalQuestions:r.totalQuestions,totalScore:r.totalScore,cells:Object.fromEntries(Object.entries(r.cells).map(([k,c])=>[k,{count:c.count,score:c.score}]))}));
 entries.push({id,period,origin:'generated_validated',approvalStatus:'pending_teacher_review',derivedFrom:base.id,referenceSourceIds:sources.filter(s=>s.period===period&&s.accessStatus.startsWith('read')).map(s=>s.id),matrixSignature:signature,profile,policy,summary:{questionCount:profile.positions.length,tnCount:plan.profile.tnCount,tlCount:plan.profile.tlCount,tnPoints:plan.profile.tnPoints,tlPoints:plan.profile.tlPoints,levelPoints:plan.profile.pointDistribution,strandScores:plan.coverage.strandScores,fractionScore:plan.coverage.fractionScore},rows,validation:{status:'technical_pass',checkedVersions:result.versions.length,bankHash:plan.bankHash,seed:plan.seed,scoreFitWarningCount:plan.coverage.scoreFitWarnings.length}});seen.add(signature);counters[period]=n;
 }catch(e){failed.push({base:base.id,seed,message:e.message});}
 }
 console.log('round',round+1,JSON.stringify(counters),'failed',failed.length);
 if(Object.keys(labels).every(p=>(counters[p]||0)>=target))break;
 writeFileSync(new URL('profiles.json',root),JSON.stringify({schemaVersion:'math4-matrix-library/1',release:'6.0.2',entries},null,2));
}
writeFileSync(new URL('profiles.json',root),JSON.stringify({schemaVersion:'math4-matrix-library/1',release:'6.0.2',entries},null,2));
writeFileSync(new URL('../reports/matrix_library_build.json',root),JSON.stringify({targetPerPeriod:target,roundsBudget:rounds,counts:counters,attempts:trials,distinctMatrices:entries.length,checkedVersions:entries.reduce((n,x)=>n+x.validation.checkedVersions,0),failed,definition:'Unique period and unordered multiset of section, level, score, facet. Generated references, not official school matrices. Each re-solved with independent seed.',scope:'technical_validation_not_school_approval'},null,2));
console.log('FINAL',entries.length,JSON.stringify(counters));
