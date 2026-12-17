import type { GradingItem, MathExam, QuestionItem } from './types';
import { isObjectiveQuestion } from './exam-layout';
import { getShuffledMatchingPresentation } from './exam-rules';
import { formatVietnameseDecimal, formatEssaySubItemsWithLineBreaks } from './math-format';

/** The approved exam remains the source of truth. These functions only arrange its display. */
export function examDocumentHeader(exam: Pick<MathExam, 'semester' | 'examType' | 'durationMinutes' | 'schoolName' | 'className' | 'activeExamCode'>, schoolYear?: string) {
  const period = exam.examType === 'mid_term'
    ? `GIỮA HỌC KÌ ${exam.semester === 'HK2' ? 'II' : 'I'}`
    : exam.semester === 'HK2' ? 'CUỐI NĂM HỌC' : 'CUỐI HỌC KÌ I';
  return {
    period,
    school: exam.schoolName?.trim() || 'TRƯỜNG TIỂU HỌC: ................................',
    title: `ĐỀ KIỂM TRA ĐỊNH KÌ ${period}`,
    rubricTitle: 'ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM',
    year: `Năm học: ${schoolYear?.trim() || '................ – ................'}`,
    subject: 'Môn: Toán – Lớp 4',
    time: `Thời gian làm bài: ${exam.durationMinutes} phút (không kể thời gian phát đề)`,
    code: `Mã đề: ${exam.activeExamCode || '101'}`,
    student: 'Họ và tên: ................................................................',
    className: `Lớp: ${exam.className?.trim() || '4......'}`
  };
}

export const gradingPolicyNote = 'Lưu ý: Chấm đúng biểu điểm của từng ý, từng bước; không tính điểm hai lần cho cùng một nội dung. Học sinh có cách giải khác đúng và đáp ứng yêu cầu của đề được hưởng điểm tương ứng. Điểm ghi nhận cuối cùng theo quy định đánh giá học sinh tiểu học hiện hành.';

export interface GradingDisplayRow {
  /** Question number or sub-item label, without inventing a different order. */
  label: string;
  text: string;
  points: number | null;
}
export interface GradingDisplayQuestion {
  question: QuestionItem;
  total: number;
  objective: boolean;
  rows: GradingDisplayRow[];
  /** Only shown if the supplied worked solution adds information beyond the marked rows. */
  solution?: string;
  issue?: string;
}

function clean(text: string | undefined): string {
  return formatEssaySubItemsWithLineBreaks(String(text || '').trim());
}
function normalize(text: string): string {
  return text.replace(/\s+/g, '').replace(/[.;:]+$/g, '').toLowerCase();
}
function hasNewSolution(solution: string, rows: GradingDisplayRow[]): boolean {
  const combined = normalize(rows.map(r => r.text).join('\n'));
  return solution.split('\n').filter(s => s.trim()).some(s => !combined.includes(normalize(s)));
}
function mark(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
function itemLabel(n: number): string { return n >= 1 && n <= 26 ? String.fromCharCode(96 + n) + ')' : `Ý ${n}`; }

export function buildGradingDisplay(questions: QuestionItem[], guide: GradingItem[]): GradingDisplayQuestion[] {
  return [...questions].sort((a,b) => a.order-b.order).map(q => {
    const g = guide.find(item => item.questionId === q.id) || guide.find(item => item.questionOrder === q.order);
    const objective = isObjectiveQuestion(q);
    const rows: GradingDisplayRow[] = [];
    const add = (label: string, text: string, points: number | undefined) => rows.push({ label, text: clean(text), points: mark(points) });
    if (!g) return {question:q,total:q.score,objective,rows:[{label:'',text:'Chưa có hướng dẫn chấm.',points:null}],issue:'Chưa có dữ liệu đáp án.'};
    if (q.type === 'mcq') {
      const option = q.options?.find(x => x.id === q.correctOption);
      add('', option ? `${option.id}. ${option.text}` : g.answerSummary, g.score);
    } else if (q.type === 'true_false' && q.trueFalseItems?.length) {
      for (const item of q.trueFalseItems) {
        const part = g.trueFalseGrading?.find(x => x.id === item.id);
        add(`${item.id.replace(/[).]+$/, '')})`, `${item.isCorrect ? 'Đ' : 'S'}${part?.rationale ? ' – ' + part.rationale : ''}`, part?.score ?? item.score);
      }
    } else if (q.type === 'matching' && q.matchingPairs?.length) {
      const presentation = getShuffledMatchingPresentation(q.matchingPairs, q.id || q.order);
      presentation.leftItems.forEach((item, index) => {
        add(`${item.label}`, `Nối với ${item.correctRightNumber} (${item.correctRightText})`, q.matchingPairs?.[index].score ?? g.matchingGrading?.[index]?.score);
      });
    } else if (q.type === 'fill_blank' && (q.fillBlankItems?.length || g.fillBlankGrading?.length)) {
      if (q.fillBlankItems?.length) {
        for (const item of q.fillBlankItems) {
          const part = g.fillBlankGrading?.find(x => x.index === item.blankIndex);
          const alternate = item.acceptableAnswers?.filter(a => a !== item.expectedAnswer) || [];
          add(itemLabel(item.blankIndex), `${item.expectedAnswer}${alternate.length ? ' (chấp nhận: ' + alternate.join('; ') + ')' : ''}`, part?.score ?? item.score);
        }
      } else for (const part of g.fillBlankGrading || []) add(itemLabel(part.index), part.answer, part.score);
    } else if (g.rubricSteps?.length) {
      // Preserve the approved partial credits, including any explicitly specified sub-criteria.
      for (const step of g.rubricSteps) add('', step.description, step.subScore);
    } else {
      add('', g.answerSummary || g.detailedSolution, g.score);
    }
    const solutionText = clean(g.detailedSolution);
    const solution = !objective && solutionText && hasNewSolution(solutionText, rows) ? solutionText : undefined;
    const sum = rows.reduce((s,r) => s + (r.points ?? 0),0);
    const issue = rows.some(r => r.points === null || !r.text) || Math.abs(sum-q.score)>1e-8 || Math.abs(g.score-q.score)>1e-8
      ? 'Biểu điểm chưa khớp với điểm câu hỏi hoặc còn thiếu dữ liệu. Cần rà soát trước khi sử dụng.' : undefined;
    return {question:q,total:q.score,objective,rows,solution,issue};
  });
}

export function gradingSections(questions: QuestionItem[], guide: GradingItem[]) {
  const all = buildGradingDisplay(questions,guide);
  const groups = [all.filter(x => x.objective), all.filter(x => !x.objective)];
  return groups.map((items,index) => ({
    title: `${index === 0 ? 'I. PHẦN TRẮC NGHIỆM' : 'II. PHẦN TỰ LUẬN'} (${formatVietnameseDecimal(items.reduce((s,x)=>s+x.total,0))} điểm)`,
    objective: index===0,
    items,
    total: items.reduce((s,x)=>s+x.total,0)
  })).filter(x=>x.items.length);
}

/** Identical matrix values and specification rows for all document renderers. */
export function matrixDisplayRows(rows: MathExam['matrix']): string[][] {
  const counts = (r: MathExam['matrix'][number], l: 1|2|3) => [Number(r[`level${l}McqCount`]||0), Number(r[`level${l}EssayCount`]||0)];
  const levelText = (a: number[]) => `${a[0]} TN / ${a[1]} TL`;
  const totals = [1,2,3].map(l=>rows.reduce((acc,r)=>{const pair=counts(r,l as 1|2|3);return [acc[0]+pair[0],acc[1]+pair[1]];},[0,0]));
  return [...rows.map((r,i)=>{const levels=([1,2,3] as const).map(l=>counts(r,l));return [String(i+1),r.topic||'',`${r.subtopic||''}${r.learningObjective?' — YCCĐ: '+r.learningObjective:''}`,...levels.map(levelText),String(levels.flat().reduce((s,n)=>s+n,0)),formatVietnameseDecimal(r.totalScore)];}),['','TỔNG','',...totals.map(levelText),String(totals.flat().reduce((s,n)=>s+n,0)),formatVietnameseDecimal(rows.reduce((s,r)=>s+Number(r.totalScore||0),0))]];
}
export const matrixDisplayHeaders = ['TT','Mạch kiến thức','Đơn vị kiến thức & Yêu cầu cần đạt','Mức 1\nTN/TL','Mức 2\nTN/TL','Mức 3\nTN/TL','Số câu','Điểm'];
export function specificationDisplayRows(questions: QuestionItem[], slots: readonly import('./types').MatrixSlotSpec[] = []) {
  const slotById = new Map(slots.map(s=>[s.slotId,s]));
  return [...questions].sort((a,b)=>a.order-b.order).map(q=>{
    const linked = slotById.get(q.matrixSlotId || q.slotId || '');
    const verifiedSlot = linked && q.type === linked.type && q.level === linked.level && Math.abs(q.score-linked.score)<1e-8 ? linked : undefined;
    const typeLabel = q.type==='mcq'?'Trắc nghiệm 4 lựa chọn':q.type==='true_false'?'Đúng – Sai':q.type==='matching'?'Nối cột':q.type==='fill_blank'?'Điền khuyết':q.type==='vertical_calc'?'Đặt tính rồi tính':q.type==='short_answer'?'Trả lời ngắn':q.type==='word_problem'||q.responseSubtype==='word_problem'?'Tự luận có lời văn':'Tự luận tính toán';
    const objectives = [...new Set([q.learningObjective||verifiedSlot?.learningObjective||q.subtopic,...(q.secondaryLearningObjectives?.length?q.secondaryLearningObjectives:(verifiedSlot?.secondaryLearningObjectives||[]))].filter(Boolean).map(x=>String(x).trim().replace(/[.;]+$/,'')))];
    const value = objectives.length ? objectives.join('; ')+'.' : '(ch\u01b0a c\u00f3 YCC\u0110 li\u00ean k\u1ebft - c\u1ea7n gi\u00e1o vi\u00ean r\u00e0 so\u00e1t).';
    return {title:`Câu ${q.order}: ${q.topic} — Mức ${q.level} — Dạng: ${typeLabel} — ${formatVietnameseDecimal(q.score)} điểm`, objective:`Yêu cầu cần đạt: ${value}`};
  });
}
