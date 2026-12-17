/** Reference matrix catalog, independent of question storage and solver. */
import {readFileSync} from 'node:fs';
import {fail} from './common.mjs';
let catalog,sources;
function readCatalog(){if(!catalog){const parsed=JSON.parse(readFileSync(new URL('../matrix_library/profiles.json',import.meta.url),'utf8'));if(parsed.schemaVersion!=='math4-matrix-library/1'||!Array.isArray(parsed.entries)||parsed.entries.length!==472)fail('Sai phiên bản kho ma trận');if(new Set(parsed.entries.map(e=>e.id)).size!==parsed.entries.length)fail('Trùng mã ma trận');catalog=parsed;}return catalog.entries;}
export function listMatrixProfiles({period,origin,questionCount,tnPoints,levelPoints,startLessonId,endLessonId,focusSkill,includePositions=false}={}){
 return readCatalog().filter(e=>(!period||e.period===period)&&(!origin||e.origin===origin)&&(!questionCount||e.summary.questionCount===questionCount)&&(tnPoints===undefined||e.summary.tnPoints===tnPoints)&&(!levelPoints||Object.entries(levelPoints).every(([k,v])=>e.summary.levelPoints[k]===v))&&(startLessonId===undefined||e.profile.scope.startLessonId===startLessonId)&&(endLessonId===undefined||e.profile.scope.endLessonId===endLessonId)&&(!focusSkill||e.focusSkills?.some(x=>x.skill===focusSkill))).map(e=>structuredClone(includePositions?e:{id:e.id,period:e.period,title:e.profile.title,origin:e.origin,approvalStatus:e.approvalStatus,scope:e.profile.scope,durationMinutes:e.profile.durationMinutes,summary:e.summary,focusSkills:e.focusSkills??[],validation:e.validation,referenceSourceIds:e.referenceSourceIds}));
}
export function getMatrixProfile(id){const e=readCatalog().find(x=>x.id===id);if(!e)fail('Không tìm thấy ma trận trong kho',{id});return structuredClone(e);}
export function listOfficialMatrixSources({period,accessStatus}={}){if(!sources)sources=JSON.parse(readFileSync(new URL('../matrix_library/official_sources.json',import.meta.url),'utf8')).sources;return structuredClone(sources.filter(x=>(!period||x.period===period)&&(!accessStatus||x.accessStatus===accessStatus)));}

/** Rank only same-period and same contiguous scope profiles. No scope is widened. */
export function rankMatrixProfilesForRequest(norm) {
  if(norm.slots||norm.purpose!=='periodic'||norm.scope.some((id,i)=>id!==norm.scope[0]+i))return [];
  const entries=listMatrixProfiles({period:norm.period,startLessonId:norm.scope[0],endLessonId:norm.scope.at(-1),includePositions:true});
  return entries.map(e=>{
    const p=e.profile.positions;
    const counts=[1,2,3].map(l=>p.filter(x=>x.level===l).length);
    const points=[1,2,3].map(l=>p.filter(x=>x.level===l).reduce((s,x)=>s+x.score*4,0));
    const actual=norm.mode==='score_points'?points:counts, target=norm.mode==='score_points'?norm.pointTargets:norm.countTargets;
    const levelDiff=actual.reduce((s,x,i)=>s+Math.abs(x-target[i]),0);
    const countDiff=Math.abs(e.summary.tnCount-norm.mcq)+Math.abs(e.summary.tlCount-norm.essay);
    const scoreDiff=Math.abs(e.summary.tnPoints*4-norm.tnUnits);
    const durationDiff=Math.abs(e.profile.durationMinutes-norm.duration);
    const exact=countDiff===0&&scoreDiff===0&&levelDiff===0;
    return {entry:e,exact,distance:countDiff*40+scoreDiff*4+levelDiff*8+durationDiff/10+(e.validation.status==='technical_pass'?0:0.2),difference:{countDiff,scoreDiff:scoreDiff/4,levelDiff,durationDiff}};
  }).sort((a,b)=>Number(b.exact)-Number(a.exact)||a.distance-b.distance||a.entry.id.localeCompare(b.entry.id));
}
