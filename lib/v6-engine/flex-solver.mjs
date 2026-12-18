/** Structural compression is a search heuristic, never a proof of infeasibility. */
import {rank,canonical,fail} from './common.mjs';
import {solveSelection,matches} from './selection.mjs';
import {diversityKeys} from './diversity.mjs';
export function solveFlexible(bank,p,scope,opts){
 const repeated=new Set(opts.policy.intentionalRepeatSkills??[]);
 const bucketsByPool=opts.pools.map(pool=>{const buckets=new Map();for(const g of pool){const q=g[0],v=q.v6;const key=canonical([v.primarySkill,v.assessedSkills,v.solutionSteps,v.methodFamily,v.taskFamily,v.facet,v.estimatedMinutes,q.contextKey,q.officialYccdId,q.lessonId,q.requiredLessonIds,q.type,q.responseSubtype,q.requiresVisual,q.chartTask,q.geometryTask,q.v6.scorePolicy.preferred,opts.policy.rules.map(r=>matches(q,r.select))]);let bucket=buckets.get(key);if(!bucket){bucket=[];buckets.set(key,bucket);}bucket.push(g);}return [...buckets.values()];});
 const deadlineMs=Date.now()+4500;let lastError;const recoverable=e=>['SEARCH_LIMIT','NO_FEASIBLE_COMBINATION'].includes(e?.detail?.code);
 for(const [limit,budget] of [[2,400],[6,650],[12,1000]]){
  if(Date.now()>deadlineMs)break;
  const pools=bucketsByPool.map((buckets,i)=>buckets.flatMap(bucket=>rank(bucket,opts.seed+':compress:'+i+(limit===2?'':':'+limit),g=>g[0].variantGroupId).sort((a,b)=>{
    const novelty=g=>{const q=g[0];const d=diversityKeys(q);return (opts.policy.recentPatternUses?.[d.stemPattern]??0)*16+(opts.policy.recentIdeaUses?.[d.idea]??0)*12+(opts.policy.recentFamilyUses?.[q.variantGroupId]??0)*8+(opts.policy.recentConceptUses?.[d.concept]??0)*3;};
    return novelty(a)-novelty(b);
   }).slice(0,repeated.has(bucket[0][0].v6.primarySkill)?Math.max(limit,p.positions.length+1):limit)));
  try{return solveSelection(bank,p,scope,{...opts,policy:{...opts.policy,maxAttempts:Math.min(opts.policy.maxAttempts,budget)},deadlineMs,pools});}catch(e){if(!recoverable(e))throw e;lastError=e;}
 }
 const count=opts.pools.reduce((n,pool)=>n+pool.length,0);
 if(count<=2500&&Date.now()<=deadlineMs)return solveSelection(bank,p,scope,{...opts,deadlineMs,policy:{...opts.policy,maxAttempts:Math.min(opts.policy.maxAttempts,1000)}});
 fail('Đã mở rộng tìm kiếm nhiều lần, chưa chứng minh vô nghiệm',{code:'SEARCH_LIMIT',candidateCount:count,lastError:lastError?.detail});
}
