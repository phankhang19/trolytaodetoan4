import type {QuestionItem, GradingItem} from './types';

export function verticalWorkExpressions(q: QuestionItem): string[] {
  if (q.type !== 'vertical_calc' && !/đặt\s*tính\s*rồi\s*tính/i.test(q.content)) return [];
  if (q.verticalExpressions?.length) return q.verticalExpressions;
  const matches = [...q.content.matchAll(/(?:^|\s)([a-d])[).]\s*([^\n;]+?)(?=\s+[a-d][).]\s|\n|;|$)/gi)];
  return matches.map(m => m[2].trim());
}
// Only remove sub-item text from the stem when a renderer supplies a dedicated work cell.
export function writtenWorkExpressions(q: QuestionItem): string[] {
  const vertical=verticalWorkExpressions(q); if(vertical.length) return vertical;
  if(q.type!=='essay'||!/^(?:tính|tính bằng cách thuận tiện|tính giá trị của biểu thức)\s*:/iu.test(q.content)) return [];
  const lines=q.content.trim().split('\n').slice(1);
  if(lines.length<2||lines.length>4||!lines.every(line=>/^[a-d][).]\s*[\d(][\d\s/()+−×:.,-]*$/u.test(line.trim())))return [];
  return lines.map(line=>line.trim().replace(/^[a-d][).]\s*/,''));
}
export function workLinesPerExpression(q:QuestionItem):number {return verticalWorkExpressions(q).length||q.type==='vertical_calc'?4:3;}
export function visibleQuestionStem(q: QuestionItem): string {
  const exprs = writtenWorkExpressions(q);
  if (!exprs.length) return q.content;
  // Keep the complete original instruction, including any teacher-specified conditions.
  const split = q.content.search(/(?:^|\s)a[).]\s/i);
  return split > 0 ? q.content.slice(0, split).trim() : q.content;
}
export function isObjectiveQuestion(q: QuestionItem): boolean {
  return q.section ? q.section === 'TN' : ['mcq','true_false','matching','fill_blank','short_answer'].includes(q.type);
}
export function answerWorkspace(q: QuestionItem, g?: GradingItem): {label:string; lines:number} {
  if (q.type === 'fill_blank' || q.type === 'short_answer') return {label:'',lines:1};
  const word = /hỏi|bao nhiêu|giải thích|chứng tỏ|giải bài toán/iu.test(q.content) && !/^(?:tính|đặt tính|tìm [xy]\b)/iu.test(q.content) && (q.type === 'word_problem' || /word_problem/.test(q.responseSubtype || '') || /hỏi|bao nhiêu/iu.test(q.content));
  const calc = /tính\s*(?:giá trị|bằng cách thuận tiện|nhanh|thuận tiện)|tìm\s*[xX]/i.test(q.content);
  const steps=g?.rubricSteps?.length || 2;
  const simple=/^số .+ là số chẵn hay số lẻ\?/iu.test(q.content); if(simple)return {label:'',lines:1};
  const computed=word?Math.min(7,Math.max(4,steps+2+(q.score>=2?1:0))):calc?Math.max(3,steps+1):Math.max(3,steps+1);
  const legacyDefault=q.v6BankFingerprint && q.essayLines===(word?7:5);
  return {label:word?'Bài giải:':'',lines:Math.max(2,Math.min(8,(!legacyDefault&&q.essayLines)||computed))};
}
export function needsBlankLine(q: QuestionItem): boolean {
  return !/\.{3,}|…|_{2,}|\[\s*\]/.test(q.content);
}
