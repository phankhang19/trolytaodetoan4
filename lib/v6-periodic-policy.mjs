/** Shared professional rules for periodic exams. These are project design rules,
 * not fixed quotas prescribed by Circular 27. Scope, level and explicit teacher
 * constraints remain authoritative; an incompatible matrix is never silently changed. */
export const V6_ENGINE_RELEASE = 'v6.1.1-unified-20261216.7-visual-review';
export const PERIOD_ENDS = Object.freeze({mid_term_hk1:17,final_term_hk1:37,mid_term_hk2:59,final_term_hk2:73});
const coreEnd = Object.freeze({mid_term_hk1:17,final_term_hk1:32,mid_term_hk2:59,final_term_hk2:66});
export const isObjectiveType = type => ['mcq','true_false','matching','fill_blank','short_answer'].includes(type);
export const configPeriod = config => config.period || `${config.examType==='mid_term'?'mid_term':'final_term'}_${config.semester==='HK2'?'hk2':'hk1'}`;
/** Omission of review-only lessons does not make a normal periodic exam a narrow topic. */
export function coreScopeComplete(period, scope) {
  const end=coreEnd[period];
  if (!end || !Array.isArray(scope)) return false;
  const ids=new Set(scope);
  for(let lesson=1;lesson<=end;lesson++){
    if(lesson>=33&&lesson<=37) continue;
    if(!ids.has(lesson)) return false;
  }
  return true;
}
export function policyScope(config) {
  const end=config.endLessonId??PERIOD_ENDS[configPeriod(config)],start=config.startLessonId??1;
  return Array.isArray(config.selectedLessonIds)&&config.selectedLessonIds.length ? config.selectedLessonIds : Array.from({length:Math.max(0,end-start+1)},(_,i)=>start+i);
}
export function policyContext(config, scope=policyScope(config), period=configPeriod(config), purpose=undefined) {
  const periodic=purpose?purpose==='periodic':config.examType==='mid_term'||config.examType==='final_term';
  const full=periodic&&coreScopeComplete(period,scope);
  const tn=Number(config.mcqCount??0),tl=Number(config.essayCount??0);
  const tnPoints=config.mcqTotalPoints??(config.essayTotalPoints!==undefined?10-config.essayTotalPoints:tn===6&&tl===4?4:undefined);
  const dist=config.levelDistribution??{level1:40,level2:40,level3:20};
  const counts=config.levelQuestionCounts??{level1:dist.level1/10,level2:dist.level2/10,level3:dist.level3/10};
  const standard=full&&tn===6&&tl===4&&tnPoints===4&&(config.levelRatioMode??'question_count')==='question_count'&&counts.level1===4&&counts.level2===4&&counts.level3===2;
  const minMcq=periodic&&tn>=4?(tn===6?4:Math.ceil(tn/2)):0;
  return {periodic,full,period,tn,tl,tnPoints,standard,minMcq,broadMixed:full&&tn>=4&&tl>=3};
}
/** Rules shared by selection, preflight and final audit. Metadata is not a bypass. */
export function objectiveMixRules(ctx) {
  if(!ctx.periodic||ctx.tn<4)return [];
  return [{id:'tn_matching_limit',select:{types:['matching']},maxCount:1},{id:'tn_tf_limit',select:{types:['true_false']},maxCount:1},{id:'tn_mcq_min',select:{types:['mcq']},minCount:ctx.minMcq}];
}
export function broadCoverageRules(ctx) {
  if(!ctx.broadMixed)return [];
  const rules=[
    {id:'geometry_tn',select:{section:'TN',actualGeometry:true},minCount:1},
    {id:'measurement_tn',select:{section:'TN',facets:['measurement']},minCount:1},
    {id:'geometry_measure_tl',select:{section:'TL',levels:[1,2],facets:['geometry','measurement']},minCount:1}
  ];
  if(ctx.period.endsWith('hk2'))rules.push({id:'data_tn',select:{section:'TN',facets:['data']},minCount:1});
  if(ctx.period==='mid_term_hk1')rules.push({id:'hk1_mid_natural_balance',select:{facetPrefixes:['natural.']},minScore:6},{id:'hk1_mid_number_structure',select:{facets:['natural.structure']},minScore:1.5});
  if(ctx.period==='final_term_hk1')rules.push({id:'hk1_final_natural_balance',select:{facetPrefixes:['natural.']},minScore:5});
  if(ctx.period==='mid_term_hk2')rules.push({id:'hk2_mid_fraction_balance',select:{facetPrefixes:['fraction.']},minScore:1.5,maxScore:4.5});
  if(ctx.period==='final_term_hk2')rules.push({id:'fraction_focus_range',select:{facetPrefixes:['fraction.']},minScore:3.5,maxScore:6.5});
  return rules;
}
/** Safe structural checks before reserving questions. Each finding is actionable. */
export function periodicStructureIssues(items, ctx) {
  if(!ctx.periodic)return [];
  const tn=items.filter(q=>isObjectiveType(q.type)),tl=items.filter(q=>!isObjectiveType(q.type));
  const issues=[];
  if(ctx.tn>=4){
    if(tn.filter(q=>q.type==='matching').length>1)issues.push('Phần trắc nghiệm chỉ bố trí tối đa một câu nối cột.');
    if(tn.filter(q=>q.type==='true_false').length>1)issues.push('Phần trắc nghiệm chỉ bố trí tối đa một câu đúng – sai.');
    if(tn.filter(q=>q.type==='mcq').length<ctx.minMcq)issues.push(`Phần trắc nghiệm cần ít nhất ${ctx.minMcq} câu có 4 phương án lựa chọn.`);
  }
  if(ctx.tnPoints!==undefined&&Math.abs(tn.reduce((n,q)=>n+q.score,0)-ctx.tnPoints)>1e-8)issues.push(`Tổng điểm trắc nghiệm không khớp ${ctx.tnPoints} điểm theo cấu hình. Hãy lập lại ma trận từ cấu hình hoặc xác nhận một cơ cấu điểm khác.`);
  if(ctx.standard){
    if(tn.some(q=>q.score!==.5&&q.type==='mcq'))issues.push('Với khung 6 TN/4 TL, 4/6 điểm, mỗi câu lựa chọn có 0,5 điểm.');
    if(ctx.period==='final_term_hk2'){
      if(tl[0]?.type!=='essay')issues.push('Đầu phần tự luận cuối năm cần bài thực hiện phép tính phân số nhiều ý.');
    }else if(tl[0]?.type!=='vertical_calc')issues.push('Đầu phần tự luận cần bài đặt tính rồi tính nhiều ý.');
    if(tl.at(-1)?.level!==3)issues.push('Câu tự luận vận dụng (mức 3) cần đặt cuối đề.');
  }
  if(items.some((q,i)=>i>0&&isObjectiveType(q.type)&&!isObjectiveType(items[i-1].type)))issues.push('Phải đặt toàn bộ trắc nghiệm trước phần tự luận.');
  return issues;
}
