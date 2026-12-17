import {hash} from './common.mjs';
const cache=new WeakMap();
export function diversityKeys(r){
 if(cache.has(r))return cache.get(r);
 const q=r.question||r;const v=r.v6||{};
 const shape=String(q.content||'').normalize('NFC').toLowerCase().replace(/\d+(?:[.,/]\d+)?/g,'#').replace(/\s+/g,' ').trim();
 const steps=v.solutionSteps||q.v5SolutionSteps||[v.methodFamily||q.mathType||q.type];
 const context=r.contextKey||q.contextKey||'abstract';
 const result={stemPattern:hash(shape),templateFamily:v.taskFamily||q.taskType||q.type||'unknown',reasoningStrategy:hash(steps),context,dataShape:hash([q.type,shape,q.options?.length||0,q.trueFalseItems?.length||0,q.verticalExpressions?.length||0,r.visualSpec?.kind||null]),
  // Concept signature deliberately omits numeric values and situational names.
  concept:hash([v.primarySkill||q.mathType||'unknown',steps]),
  // Task family + solution operation sequence identifies the same kind of
  // reasoning even when the context and numeric quantities are different.
  idea:hash([v.primarySkill||q.mathType||'unknown',v.taskFamily||q.taskType||'unknown',steps,q.type,v.methodFamily||'unknown',q.verticalExpressions?.length||0,q.subItems?.length||0]),
  objective:hash([r.officialYccdId||q.officialYccdId||q.learningObjective||'unknown',r.level||q.level||0,q.type]),
  facet:hash(v.facet||q.topic||'unknown'),
  contextHash:hash(context)};
 if(Object.isFrozen(r))cache.set(r,result);return result;
}
export function describeDiversity(records){
 const keys=records.map(diversityKeys);const distinct=k=>new Set(keys.map(x=>x[k])).size;
 return {total:keys.length,distinctTemplates:distinct('templateFamily'),distinctStrategies:distinct('reasoningStrategy'),distinctContexts:distinct('context'),distinctDataShapes:distinct('dataShape'),distinctConcepts:distinct('concept'),distinctObjectives:distinct('objective'),distinctFacets:distinct('facet'),policy:'Exact content excluded; family, strategy, context and data shape balanced under the approved matrix. Repeating a required skill is not a new question defect.'};
}
