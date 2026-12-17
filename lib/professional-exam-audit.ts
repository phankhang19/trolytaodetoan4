/** Whole-exam checks independent of the V6 combination solver.
 * Default shape is a local design recommendation, not a mandatory Ministry quota.
 * Custom approved matrices are never silently rewritten. */
import {policyContext,periodicStructureIssues,isObjectiveType} from './v6-periodic-policy.mjs';
import type {ExamConfig, MatrixSlotSpec, QuestionItem, GradingItem} from './types';
export interface WholeExamFinding {message:string; orders:number[]; blocking:boolean}
export function auditV6WholeExam(questions:QuestionItem[], grading:GradingItem[], slots:MatrixSlotSpec[], config:ExamConfig):WholeExamFinding[]{
  const issues:WholeExamFinding[]=[], add=(message:string,orders:number[]=[],blocking=true)=>issues.push({message,orders,blocking});
  const tn=questions.filter(q=>q.section==='TN'),tl=questions.filter(q=>q.section==='TL');
  const sum=(a:number[])=>a.reduce((s,x)=>s+x,0), eq=(a:number,b:number)=>Math.abs(a-b)<1e-8;
  const ctx=policyContext(config);
  const strict=ctx.standard;
  for(const message of periodicStructureIssues(questions,ctx))add(message);
  if(!eq(sum(questions.map(q=>q.score)),10)||questions.length!==slots.length||grading.length!==questions.length)add('Đề, đặc tả và biểu điểm phải đủ số câu và đúng 10 điểm.');
  if(tn.length!==config.mcqCount||tl.length!==config.essayCount)add('Số câu TN/TL lệch cấu hình đã duyệt.');
  if(config.mcqTotalPoints!==undefined&&!eq(sum(tn.map(q=>q.score)),config.mcqTotalPoints))add('Điểm TN lệch cấu hình đã duyệt.');
  if(config.essayTotalPoints!==undefined&&!eq(sum(tl.map(q=>q.score)),config.essayTotalPoints))add('Điểm TL lệch cấu hình đã duyệt.');
  const units:number[]=[]; const fps=new Set<string>();
  for(let i=0;i<questions.length;i++){
    const q=questions[i],g=grading[i],slot=slots[i];
    if(!g||!slot||q.order!==i+1||g.questionOrder!==q.order||g.questionId!==q.id||q.matrixSlotId!==slot.slotId||!eq(q.score,slot.score)||!eq(q.score,g.score)||q.level!==slot.level)add(`Câu ${q.order}: đề, đặc tả, đáp án chưa đồng bộ.`,[q.order]);
    const fp=q.v6BankFingerprint;if(!fp||fps.has(fp))add(`Câu ${q.order}: thiếu định danh hoặc lặp câu trong đề.`,[q.order]);if(fp)fps.add(fp);
    if(config.selectedLessonIds?.length&&q.requiredLessonIds?.some(l=>!config.selectedLessonIds!.includes(l)))add(`Câu ${q.order}: vượt phạm vi đã học.`,[q.order]);
    if(q.section==='TN'){
      const subs=q.type==='matching'?q.matchingPairs:q.type==='true_false'?q.trueFalseItems:q.type==='fill_blank'?q.fillBlankItems:undefined;
      const scores=subs?.length?subs.map(s=>s.score??q.score/subs.length):[q.score];units.push(...scores);
      if(!eq(sum(scores),q.score))add(`Câu ${q.order}: tổng điểm các ý không đúng.`,[q.order]);
    }
    if(g){const steps=g.rubricSteps?.map(s=>s.subScore);if(steps?.length&&!eq(sum(steps),q.score))add(`Câu ${q.order}: tổng điểm các bước không đúng.`,[q.order]);}
  }
  if(units.some(u=>!eq(u,units[0])))add('Các câu/ý trắc nghiệm phải có cùng đơn vị điểm.',tn.map(q=>q.order));
  const rank=(q:QuestionItem)=>q.v6KnowledgeFacet==='data'?3:q.v6KnowledgeFacet==='measurement'?2:q.v6KnowledgeFacet==='geometry'?1:0;
  if(ctx.periodic&&tn.some((q,i)=>i>0&&rank(tn[i-1])>rank(q)))add('Thứ tự mạch kiến thức trong phần trắc nghiệm chưa tối ưu.',tn.map(q=>q.order));
  for(const q of questions){
    const hasImage=!!(q.diagramSvg||q.svgDiagram?.svgMarkup||q.customImageUrl);
    const needsImage=/quan sát|trong hình|hình (?:bên|dưới|vẽ|sau|trên)|biểu đồ|bảng số liệu|sơ đồ|băng giấy|trên hình/iu.test(q.content);
    const visualMeta=q as QuestionItem & {chartTask?:boolean;geometryTask?:boolean};
    if(hasImage&&!needsImage&&!visualMeta.chartTask&&!visualMeta.geometryTask)add(`Câu ${q.order}: hình minh họa không cung cấp dữ kiện cần thiết.`,[q.order]);
    if(q.type==='mcq'&&(!q.options||q.options.length!==4||!q.correctOption))add(`Câu ${q.order}: thiếu bốn phương án hoặc đáp án.`,[q.order]);
  }
  if(strict){
    if(tn.filter(q=>q.type==='mcq').length<4||units.some(u=>!eq(u,.5)))add('Khung cân đối 6+4 cần 4 câu lựa chọn trở lên và 0,5 điểm mỗi ý.');
  }
  if(ctx.broadMixed){
    if(!tn.some(q=>q.v6KnowledgeFacet==='geometry')||!tn.some(q=>q.v6KnowledgeFacet==='measurement'))add('Đề kiểm tra đủ phạm vi cần có hình học và đo lường ở phần trắc nghiệm.');
    if(!tl.some(q=>q.level<=2&&['geometry','measurement'].includes(q.v6KnowledgeFacet||'')))add('Đề kiểm tra đủ phạm vi cần bài tự luận hình học hoặc đo lường ở mức 1–2.');
    const pointsBy=(prefix:string)=>sum(questions.filter(q=>q.v6KnowledgeFacet?.startsWith(prefix)).map(q=>q.score));
    const isMid=config.examType==='mid_term';
    if(config.semester==='HK1'&&pointsBy('natural.')<(isMid?6:5))add('Đề HKI chưa đủ trọng tâm số và phép tính.');
    if(config.semester==='HK1'&&isMid&&pointsBy('natural.structure')<1.5)add('Đề giữa HKI chưa đủ nội dung cấu tạo, so sánh số tự nhiên.');
    if(config.semester==='HK2'){
      const points=pointsBy('fraction.');
      if(points<(isMid?1.5:3.5)||points>(isMid?4.5:6.5))add('Đề HKII chưa cân đối điểm phân số theo kỳ.');
      if(!tn.some(q=>q.v6KnowledgeFacet==='data'))add('Đề HKII thiếu đọc dữ liệu/thống kê.');
    }
  }
  if(strict){
    const first=tl[0];const final=config.semester==='HK2'&&config.examType==='final_term';
    if(final?!(first?.v6KnowledgeFacet==='fraction.operations'&&/a\)[\s\S]*d\)/.test(first.content)):first?.type!=='vertical_calc')add('Phần tự luận thiếu bài tính nhiều ý ở đầu.',first?[first.order]:[]);
    if(tl.at(-1)?.level!==3)add('Bài vận dụng phải ở cuối phần tự luận.');
  }
  return issues;
}

/** Preflight: inspect the actual reserved bank metadata, not a client-supplied label. */
export function auditV6Specification(slots:MatrixSlotSpec[],config:ExamConfig,{resolved=false}={}):string[]{
  const ctx=policyContext(config), issues=periodicStructureIssues(slots,ctx);
  if(!resolved)return issues;
  const tn=slots.filter(s=>isObjectiveType(s.type)),tl=slots.filter(s=>!isObjectiveType(s.type));
  if(ctx.standard){
    if(tn.some(s=>s.objectiveUnit!==.5))issues.push('Khung 6 TN/4 TL, 4/6 điểm cần đơn vị điểm trắc nghiệm 0,5.');
    if(ctx.period==='final_term_hk2'&&!(tl[0]?.assessmentSkill==='frac.operations'&&(tl[0]?.subItemSpecs?.length??0)===4))issues.push('Đầu tự luận cuối năm cần đủ bốn phép tính phân số trong một bài nhiều ý.');
  }
  return issues;
}
