/** Compact history payloads. Do not transmit answer keys or large uploaded images. */
import type { MathExam, V6UsageHistory, QuestionItem, MatrixSlotSpec } from './types';
export function mergeV6UsageHistory(...items: Array<V6UsageHistory | undefined>): V6UsageHistory | undefined {
  if (!items.some(Boolean)) return undefined;
  const unique = (key: keyof V6UsageHistory) => [...new Set(items.flatMap(x => Array.isArray(x?.[key]) ? x![key].filter(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) : []))].sort();
  return { questionFingerprints: unique('questionFingerprints'), contentKeys: unique('contentKeys'), stemHashes: unique('stemHashes'), matrixFingerprints: unique('matrixFingerprints'), templateHashes: unique('templateHashes'), conceptHashes: unique('conceptHashes'), objectiveHashes: unique('objectiveHashes'), facetHashes: unique('facetHashes'), contextHashes: unique('contextHashes'), strategyHashes: unique('strategyHashes'), ideaHashes: unique('ideaHashes') };
}
function compactQuestion(q: QuestionItem) {
  const identity = { id:q.id, content:q.content, contentFingerprint:q.contentFingerprint, v6BankFingerprint:q.v6BankFingerprint };
  if (q.v6BankFingerprint) return identity;
  // Old questions may need their visible options/data to disambiguate a generic stem.
  return { ...identity, options:q.options, trueFalseItems:q.trueFalseItems, matchingPairs:q.matchingPairs, fillBlankItems:q.fillBlankItems, verticalExpressions:q.verticalExpressions, subItems:q.subItems, diagramSvg:q.diagramSvg || q.svgDiagram?.svgMarkup };
}
function compactSlots(slots?: MatrixSlotSpec[]) { return (slots || []).map(s => ({ topic:s.topic, officialYccdId:s.officialYccdId, learningObjective:s.learningObjective, level:s.level, score:s.score, type:s.type })); }
export function compactExamHistory(ex: MathExam) {
  return { id:ex.id, updatedAt:ex.updatedAt, v6UsageHistory:ex.v6UsageHistory, questions:(ex.questions||[]).map(compactQuestion), examCodes:Object.values(ex.examCodes||{}).map(v=>({code:v.code,questions:(v.questions||[]).map(compactQuestion)})), matrixSpecificationTable:compactSlots(ex.matrixSpecificationTable?.length?ex.matrixSpecificationTable:ex.matrix?.flatMap(r=>r.slotSpecs||[])), versionHistory:(ex.versionHistory||[]).filter(v=>v.questions?.length).map(v=>({versionId:v.versionId,questions:(v.questions||[]).map(compactQuestion),matrixSpecificationTable:compactSlots(v.matrix?.flatMap(r=>r.slotSpecs||[]))})) };
}

/** Select latest distinct saved exams, preserving all variants within each selected exam. */
export function recentExamHistory(exams: MathExam[], limit=20): MathExam[] {
  const byId=new Map<string,MathExam>();
  for(const ex of exams){if(!ex?.id||!ex.questions?.length)continue;const old=byId.get(ex.id);if(!old||String(ex.updatedAt||ex.createdAt||'')>=String(old.updatedAt||old.createdAt||''))byId.set(ex.id,ex);}
  const cutoff=Date.now()-30*24*60*60*1000;
  return [...byId.values()].filter(ex=>{const t=Date.parse(String(ex.updatedAt||ex.createdAt||''));return Number.isFinite(t)&&t>=cutoff&&t<=Date.now()+60_000;}).sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''))).slice(0,Math.max(1,Math.min(20,limit)));
}
