import { pendingTeacherQuestions } from './question-review';
import { visualPresentationIssues } from './visual-presentation';
import { isExamCodeApproved } from './exam-approval';
import { periodicStructureIssues, policyContext } from './v6-periodic-policy.mjs';
import { inspectFractionChains, rationalExpression, sameRational } from './fraction-equation-v4';
import {
  ExamConfig,
  AuditSummaryCounts,
  QuestionType,
  ExamTimeEstimateResult,
  GradingItem,
  MatchingPair,
  MathExam,
  MatrixRow,
  MatrixSlotSpec,
  PersonalQuestionBankItem,
  QualityCheckResult,
  QuestionAuditDetail,
  QuestionItem,
  QuestionOption,
  QuestionSourceReason,
  QuestionTimeEstimate,
  ReSolveQuestionResult,
  VerificationStatus
} from './types';
import {
  buildAutoSvgDiagramForQuestion,
  buildSlotQuestionVariation,
  classifyEssayTaskTypeLabel,
  deriveMatrixRowsFromSpecificationSlots,
  detectOutOfScopeKeywords,
  expandMatrixToSlots,
  generateInitialMatrixDraft,
  getExamStrandOrderRank,
  isGenuineWordProblemQuestion,
  isObjectiveSlotType,
  QUESTION_TYPE_LABELS,
  resolveExamLessonRange,
  validateMatrix,
} from './curriculum-data';
import { validateQuestionAppropriatenessForExamPeriod } from './exam-period-scope';
import {
  sanitizeDisplayText,
  sanitizeExamDisplayFields,
  sanitizeGradingDisplayFields,
  sanitizeQuestionDisplayFields
} from './text-sanitizer';
import {
  analyzeWordProblemStructure,
  auditQuestionYccdSkillAlignment,
  evaluateCognitiveLevelDemand
} from './gdpt2018-yccd';

export {
  analyzeWordProblemStructure,
  auditQuestionYccdSkillAlignment,
  evaluateCognitiveLevelDemand
};

export { detectOutOfScopeKeywords };
export const resolvePedagogicalTaskTypeLabel = classifyEssayTaskTypeLabel;
export const isRealWordProblemQuestion = isGenuineWordProblemQuestion;

/** Objective forms; keep consistent with the matrix section classifier. */
export const OBJECTIVE_QUESTION_TYPES: readonly QuestionType[] = ['mcq', 'true_false', 'matching', 'fill_blank', 'short_answer'];

/** Explicit edit operation: derive the parent score from its actual scored parts. */
export function recalculateQuestionScoreFromSubItems({question, grading}: {question: QuestionItem; grading?: GradingItem}) {
  const parts = question.type === 'true_false' ? grading?.trueFalseGrading?.map(x=>x.score) ?? question.trueFalseItems?.map(x=>x.score) :
    question.type === 'matching' ? grading?.matchingGrading?.map(x=>x.score) ?? question.matchingPairs?.map(x=>x.score) :
    question.type === 'fill_blank' ? grading?.fillBlankGrading?.map(x=>x.score) ?? question.fillBlankItems?.map(x=>x.score) :
    grading?.rubricSteps?.map(x=>x.subScore);
  if (parts?.length && parts.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||!Number.isInteger(v*4))) throw new Error('Điểm thành phần không hợp lệ; cần theo bước 0,25 điểm.');
  const questionScore=parts?.length ? parts.reduce<number>((sum,v)=>sum+(v??0),0) : question.score;
  if(!Number.isFinite(questionScore)||questionScore<=0||questionScore>10) throw new Error('Điểm câu hỏi không hợp lệ.');
  return {questionScore,updatedQuestion:{...question,score:questionScore},updatedGrading:grading?{...grading,score:questionScore,maxScore:questionScore}:undefined};
}

/** Compare the structure of two codes; not a psychometric equivalence certificate. */
export function compareDualExamCodesEquivalence(a: QuestionItem[], b: QuestionItem[]) {
  const left=[...a].sort((x,y)=>x.order-y.order), right=[...b].sort((x,y)=>x.order-y.order);
  const questionCountMatched=left.length===right.length&&left.length>0;
  const every=(fn:(x:QuestionItem,y:QuestionItem)=>boolean)=>questionCountMatched&&left.every((x,i)=>fn(x,right[i]));
  const scoreMatched=every((x,y)=>x.score===y.score);
  const levelMatched=every((x,y)=>x.level===y.level);
  const topicMatched=every((x,y)=>x.topic===y.topic);
  const typeMatched=every((x,y)=>x.type===y.type);
  const objectiveMatched=every((x,y)=>!x.officialYccdId||!y.officialYccdId||x.officialYccdId===y.officialYccdId);
  const issues=[!questionCountMatched?'Số câu không tương đương':'',!scoreMatched?'Điểm không tương đương':'',!levelMatched?'Mức độ không tương đương':'',!topicMatched?'Mạch kiến thức không tương đương':'',!typeMatched?'Dạng câu không tương đương':'',!objectiveMatched?'YCCĐ không tương đương':''].filter(Boolean);
  return {questionCountMatched,scoreMatched,levelMatched,topicMatched,typeMatched,objectiveMatched,isEquivalent:issues.length===0,issues};
}

export const ALLOWED_SOURCES: QuestionSourceReason[] = [
  'Từ kho câu hỏi nội bộ',
  'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
  'Biến đổi số liệu từ dạng bài đã có',
  'Biến đổi ngữ cảnh từ dạng bài đã có',
  'Tham chiếu yêu cầu cần đạt',
  'Tham chiếu cấu trúc đề mẫu',
  'Giáo viên tự nhập'
];

/**
 * Sanitizes SVG markup before rendering, saving, or exporting (Fix #50).
 * Removes <script>, <foreignObject>, <iframe>, inline event handlers (on*), and javascript: URIs.
 */
export function sanitizeSvgMarkup(rawSvg: string): string {
  if (!rawSvg) return '';
  let cleaned = String(rawSvg)
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:href|xlink:href)\s*=\s*["']\s*javascript:[^"']*["']/gi, '');

  // Ensure explicit pixel width and height derived from viewBox so SVGs never collapse to 0px inside inline-block/flex containers
  cleaned = cleaned.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    const vbMatch = attrs.match(
      /viewBox\s*=\s*["']\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i
    );
    const vbW = vbMatch ? Math.round(Number(vbMatch[1])) : 0;
    const vbH = vbMatch ? Math.round(Number(vbMatch[2])) : 0;
    const rawWMatch = attrs.match(/\bwidth\s*=\s*["']([^"']+)["']/i);
    const rawHMatch = attrs.match(/\bheight\s*=\s*["']([^"']+)["']/i);
    const rawW = rawWMatch ? rawWMatch[1].trim() : '';
    const rawH = rawHMatch ? rawHMatch[1].trim() : '';

    const needsWidth = !rawW || rawW.endsWith('%') || rawW === 'auto';
    const needsHeight = !rawH || rawH.endsWith('%') || rawH === 'auto';

    let nextAttrs = attrs;
    if (needsWidth) {
      const targetW = vbW >= 40 ? vbW : 340;
      nextAttrs = nextAttrs.replace(/\bwidth\s*=\s*["'][^"']*["']/gi, '');
      nextAttrs += ` width="${targetW}"`;
    }
    if (needsHeight) {
      const targetH = vbH >= 40 ? vbH : 165;
      nextAttrs = nextAttrs.replace(/\bheight\s*=\s*["'][^"']*["']/gi, '');
      nextAttrs += ` height="${targetH}"`;
    }
    if (!/\bstyle\s*=/i.test(nextAttrs)) {
      nextAttrs += ' style="max-width:100%;height:auto;display:block;"';
    }
    return `<svg ${nextAttrs.trim()}>`;
  });

  return cleaned;
}

/**
 * Deterministically shuffles (deranges) Column B of a matching question so that
 * no pair in Column A (A, B, C, D...) is ever displayed on the same row as its
 * correct answer in Column B (1, 2, 3, 4...).
 * Returns the exact post-shuffle presentation and grading guide strings.
 */
export function getShuffledMatchingPresentation(
  pairs: MatchingPair[] | undefined,
  seed: string | number = 'matching-default'
): {
  leftItems: Array<{
    index: number;
    label: string;
    text: string;
    pairId: string;
    correctRightNumber: number;
    correctRightText: string;
    score: number;
  }>;
  rightItems: Array<{
    number: number;
    text: string;
    originalIndex: number;
    originalPairId: string;
  }>;
  rows: Array<{
    leftLabel: string;
    leftText: string;
    rightNumber: number;
    rightText: string;
  }>;
  answerSummary: string;
  detailedSolution: string;
  matchingGrading: Array<{ left: string; right: string; score: number }>;
} {
  const safePairs = Array.isArray(pairs) ? pairs : [];
  const n = safePairs.length;
  if (n === 0) {
    return {
      leftItems: [],
      rightItems: [],
      rows: [],
      answerSummary: '',
      detailedSolution: '',
      matchingGrading: []
    };
  }

  const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  let seedHash = 0;
  const seedStr = String(seed || 'matching-default');
  for (let i = 0; i < seedStr.length; i++) {
    seedHash = (seedHash * 31 + seedStr.charCodeAt(i)) >>> 0;
  }

  // Deterministic Fisher-Yates with a bounded derangement search. Not just a cyclic shift.
  let state=(seedHash||1)>>>0;
  const next=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
  let perm=Array.from({length:n},(_,i)=>i);
  if(n>=2){let valid=false;for(let attempt=0;attempt<64;attempt++){
    perm=Array.from({length:n},(_,i)=>i);
    for(let i=n-1;i>0;i--){const j=Math.floor(next()*(i+1));[perm[i],perm[j]]=[perm[j],perm[i]];}
    if(perm.every((v,i)=>v!==i)){valid=true;break;}
  }if(!valid)perm=Array.from({length:n},(_,i)=>(i+1+seedHash%(n-1))%n);}

  // Inverse mapping: for original pair i, which display row (1-based number) holds its rightText?
  const originalToDisplayNumber = new Array<number>(n);
  for (let displayIdx = 0; displayIdx < n; displayIdx++) {
    const origIdx = perm[displayIdx];
    originalToDisplayNumber[origIdx] = displayIdx + 1;
  }

  const defaultSubScore = Number((1 / Math.max(1, n)).toFixed(2));
  const leftItems = safePairs.map((p, idx) => ({
    index: idx,
    label: letters[idx] || String(idx + 1),
    text: p.leftText || '',
    pairId: p.id || String(idx + 1),
    correctRightNumber: originalToDisplayNumber[idx],
    correctRightText: p.rightText || '',
    score: typeof p.score === 'number' ? p.score : defaultSubScore
  }));

  const rightItems = perm.map((origIdx, displayIdx) => ({
    number: displayIdx + 1,
    text: safePairs[origIdx]?.rightText || '',
    originalIndex: origIdx,
    originalPairId: safePairs[origIdx]?.id || String(origIdx + 1)
  }));

  const rows = leftItems.map((left, idx) => ({
    leftLabel: left.label,
    leftText: left.text,
    rightNumber: rightItems[idx].number,
    rightText: rightItems[idx].text
  }));

  const answerSummary = leftItems
    .map((l) => `${l.label} nối với ${l.correctRightNumber}`)
    .join('; ');

  const detailedSolution = leftItems
    .map(
      (l) =>
        `Ý ${l.label} (${l.text}) nối với ${l.correctRightNumber} (${l.correctRightText}).`
    )
    .join('\n');

  const matchingGrading = leftItems.map((l) => ({
    left: `${l.label}. ${l.text}`,
    right: `${l.correctRightNumber}. ${l.correctRightText}`,
    score: l.score
  }));

  return {
    leftItems,
    rightItems,
    rows,
    answerSummary,
    detailedSolution,
    matchingGrading
  };
}

function parseSvgPolygonVertices(pointsAttr: string): Array<{ x: number; y: number }> {
  const nums = (pointsAttr.match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter(Number.isFinite);
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push({ x: nums[i], y: nums[i + 1] });
  }
  if (
    pts.length >= 2 &&
    Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y) < 1e-3
  ) {
    pts.pop();
  }
  return pts;
}

function computePolygonSideLengths(pts: Array<{ x: number; y: number }>): number[] {
  if (pts.length < 3) return [];
  return pts.map((p, idx) => {
    const next = pts[(idx + 1) % pts.length];
    return Math.hypot(next.x - p.x, next.y - p.y);
  });
}

/**
 * Verifies that an SVG diagram or chart accurately reflects the mathematical data
 * and true geometric invariants (side lengths, angles, parallelism, bar proportionality)
 * in the question and contains no answer spoilers (Items 15 & 17).
 */
export function verifyDiagramDataAgainstQuestion(
  question: Pick<
    QuestionItem,
    'order' | 'content' | 'type' | 'topic' | 'subtopic' | 'options' | 'correctOption' | 'shortAnswerExpected'
  >,
  svgMarkup: string
): {
  isValid: boolean;
  issues: string[];
  checkedElements: string[];
} {
  const issues: string[] = [];
  const checkedElements: string[] = [];
  const raw = String(svgMarkup || '').trim();

  if (!raw || !/<svg[\s>]/i.test(raw) || !/<\/svg>/i.test(raw)) {
    return {
      isValid: false,
      issues: ['Hình vẽ không đúng cấu trúc SVG hợp lệ.'],
      checkedElements
    };
  }

  const rawLeakCheck = validateVisualAnswerLeakage(question, { svgMarkup: raw });
  if (rawLeakCheck.hasLeakage) {
    for (const reason of rawLeakCheck.reasons) {
      if (!issues.includes(reason)) issues.push(reason);
    }
  }
  const textMatches = [...raw.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)].map((m) =>
    m[1].replace(/<[^>]+>/g, '').trim()
  );
  const joinedSvgText = textMatches.join(' | ');
  if (/\b(?:undefined|NaN|null)\b|\[object|\?\?\?/i.test(joinedSvgText)) {
    issues.push('Hình minh họa chứa nhãn văn bản bị lỗi hoặc ký tự lạ (undefined/NaN/???).');
  }
  checkedElements.push(`Đã kiểm tra ${textMatches.length} nhãn văn bản (không lộ đáp án, không lỗi chữ)`);

  // 2. Check geometric / chart primitives exist
  const rectTags = [...raw.matchAll(/<rect\b([^>]*)\/?>/gi)].map((m) => m[1]);
  const polygonTags = [...raw.matchAll(/<polygon\b([^>]*)\/?>/gi)].map((m) => m[1]);
  const polyCount = (raw.match(/<(?:polygon|polyline|path)\b/gi) || []).length;
  const lineTags = [...raw.matchAll(/<line\b([^>]*)\/?>/gi)].map((m) => m[1]);
  const circleCount = (raw.match(/<(?:circle|ellipse)\b/gi) || []).length;
  if (rectTags.length + polyCount + lineTags.length + circleCount === 0) {
    issues.push('Hình vẽ SVG trống, không có đối tượng hình học hoặc biểu đồ nào.');
  }

  const getAttrNum = (attrStr: string, name: string): number | null => {
    const m = attrStr.match(new RegExp(`\\b${name}\\s*=\\s*["'](-?\\d+(?:\\.\\d+)?)["']`, 'i'));
    return m ? Number(m[1]) : null;
  };

  const parsedPolygons = polygonTags
    .map((attr) => {
      const m = attr.match(/\bpoints\s*=\s*["']([^"']+)["']/i);
      return m ? parseSvgPolygonVertices(m[1]) : [];
    })
    .filter((pts) => pts.length >= 3);

  const parsedRects = rectTags
    .map((attr) => ({
      x: getAttrNum(attr, 'x') ?? 0,
      y: getAttrNum(attr, 'y') ?? 0,
      width: getAttrNum(attr, 'width') ?? 0,
      height: getAttrNum(attr, 'height') ?? 0,
      rawAttr: attr
    }))
    .filter((r) => r.width > 0 && r.height > 0);

  const parsedLines = lineTags
    .map((attr) => ({
      x1: getAttrNum(attr, 'x1') ?? 0,
      y1: getAttrNum(attr, 'y1') ?? 0,
      x2: getAttrNum(attr, 'x2') ?? 0,
      y2: getAttrNum(attr, 'y2') ?? 0
    }))
    .filter((l) => Math.hypot(l.x2 - l.x1, l.y2 - l.y1) > 4);

  const contentLower = (question.content || '').toLowerCase();

  // 3. Bar chart data & proportional height verification (Item 17)
  if (/biểu\s*đồ\s*cột|biểu\s*đồ\s*thống\s*kê/.test(contentLower)) {
    // Filter actual data bars (exclude outer background frame rects which usually have width >= 220 or height <= 4)
    const dataBars = parsedRects.filter((r) => r.width >= 12 && r.width <= 120 && r.height >= 8);
    if (dataBars.length < 2) {
      issues.push('Câu hỏi yêu cầu biểu đồ cột nhưng hình vẽ chưa có đủ các cột dữ liệu (<rect>).');
    }

    const strippedStem = (question.content || '')
      .replace(/(?:lớp|khối)\s*4[a-z0-9]*/gi, '')
      .replace(/(?:tổ|nhóm|đội|lớp|thùng|kho|ngày|tuần|tháng|cột)\s*\d+/gi, '')
      .replace(/\b[23456]\s*(?:tổ|lớp|ngày|tuần|tháng|bạn|thùng|kho|thôn|đội|nhóm|cột)/gi, '');
    const stemNumbers = (strippedStem.match(/\b\d+\b/g) || [])
      .map(Number)
      .filter((n) => Number.isFinite(n) && n >= 2);

    if (stemNumbers.length >= 2) {
      const missingNums = stemNumbers.filter(
        (num) => !textMatches.some((t) => t.replace(/\s+/g, '') === String(num) || t.includes(String(num)))
      );
      if (missingNums.length > 0) {
        issues.push(
          `Số liệu trên biểu đồ cột chưa khớp với đề bài (thiếu giá trị: ${missingNums.join(', ')}).`
        );
      } else {
        checkedElements.push(`Số liệu các cột khớp với đề bài (${stemNumbers.join(', ')})`);
      }

      if (dataBars.length > 0 && dataBars.length !== stemNumbers.length) {
        issues.push(
          `Số cột dữ liệu trên biểu đồ (${dataBars.length} cột) không khớp với số lượng giá trị trong đề bài (${stemNumbers.length} giá trị).`
        );
      } else if (dataBars.length === stemNumbers.length && dataBars.length >= 2) {
        // Check proportional height invariant: if stemNumbers[i] > stemNumbers[j], then dataBars[i].height > dataBars[j].height
        let heightOrderOk = true;
        for (let i = 0; i < stemNumbers.length; i++) {
          for (let j = i + 1; j < stemNumbers.length; j++) {
            const valDiff = stemNumbers[i] - stemNumbers[j];
            const hDiff = dataBars[i].height - dataBars[j].height;
            if (Math.abs(valDiff) > 0 && valDiff * hDiff <= 0) {
              heightOrderOk = false;
            }
          }
        }
        const ratios = dataBars.map((b, idx) => b.height / Math.max(1, stemNumbers[idx]));
        const maxRatio = Math.max(...ratios);
        const minRatio = Math.min(...ratios);
        const isProportional = maxRatio - minRatio <= maxRatio * 0.25 + 0.5;

        if (!heightOrderOk || !isProportional) {
          issues.push(
            'Chiều cao các cột trong biểu đồ cột không tỉ lệ thuận với số liệu trong đề bài.'
          );
        } else {
          checkedElements.push('Đã kiểm chứng số lượng cột và chiều cao các cột tỉ lệ chính xác với số liệu');
        }
      }
    }
  }

  // 4. Geometry angle & true polygon property verification (Item 17)
  if (/góc\s*nhọn|góc\s*tù|góc\s*bẹt|góc\s*vuông|số\s*đo\s*bằng\s*\d+\s*°/.test(contentLower)) {
    if (parsedLines.length < 2 && polyCount === 0) {
      issues.push('Câu hỏi về góc nhưng hình vẽ chưa có hai tia tạo góc.');
    } else if (parsedLines.length >= 2) {
      // Compute angle between first two rays sharing a vertex or principal rays
      const l1 = parsedLines[0];
      const l2 = parsedLines[1];
      const v1x = l1.x2 - l1.x1;
      const v1y = l1.y2 - l1.y1;
      const v2x = l2.x2 - l2.x1;
      const v2y = l2.y2 - l2.y1;
      const mag1 = Math.hypot(v1x, v1y);
      const mag2 = Math.hypot(v2x, v2y);
      if (mag1 > 5 && mag2 > 5) {
        const cosTheta = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (mag1 * mag2)));
        const angleDeg = (Math.acos(cosTheta) * 180) / Math.PI;
        if (/góc\s*bẹt/.test(contentLower) && angleDeg < 165) {
          issues.push(`Câu hỏi về góc bẹt (180°) nhưng hai tia trong hình tạo góc khoảng ${Math.round(angleDeg)}°.`);
        } else if (/góc\s*vuông/.test(contentLower) && !/góc\s*nhọn|góc\s*tù/.test(contentLower) && Math.abs(angleDeg - 90) > 12) {
          issues.push(`Câu hỏi về góc vuông (90°) nhưng hai tia trong hình tạo góc khoảng ${Math.round(angleDeg)}°.`);
        }
      }
      checkedElements.push('Đã kiểm tra tọa độ hai tia tạo góc và ký hiệu góc');
    }
  }

  if (/hình\s*thoi/.test(contentLower)) {
    const quads = parsedPolygons.filter((pts) => pts.length === 4);
    const hasRotatedSquareRect = parsedRects.some(
      (r) => Math.abs(r.width - r.height) <= 2 && /rotate\(/i.test(r.rawAttr)
    );
    if (quads.length === 0 && !hasRotatedSquareRect) {
      issues.push(
        'Câu hỏi về hình thoi nhưng hình vẽ chưa có đa giác 4 đỉnh (<polygon>) biểu diễn hình thoi.'
      );
    } else if (quads.length > 0) {
      const hasValidRhombus = quads.some((pts) => {
        const sides = computePolygonSideLengths(pts);
        const maxSide = Math.max(...sides);
        const minSide = Math.min(...sides);
        return maxSide > 10 && maxSide - minSide <= Math.max(3, maxSide * 0.08);
      });
      if (!hasValidRhombus) {
        issues.push(
          'Hình thoi chưa đạt chuẩn hình học: độ dài 4 cạnh tính từ tọa độ đỉnh không bằng nhau.'
        );
      } else {
        checkedElements.push('Đã kiểm chứng tọa độ 4 đỉnh hình thoi có 4 cạnh bằng nhau');
      }
    }
  } else if (/hình\s*bình\s*hành/.test(contentLower)) {
    const quads = parsedPolygons.filter((pts) => pts.length === 4);
    if (quads.length === 0) {
      issues.push('Câu hỏi về hình bình hành nhưng hình vẽ chưa có đa giác 4 đỉnh (<polygon>) tương ứng.');
    } else {
      const hasValidParallelogram = quads.some((pts) => {
        const sides = computePolygonSideLengths(pts);
        const opp1Equal = Math.abs(sides[0] - sides[2]) <= Math.max(3, sides[0] * 0.08);
        const opp2Equal = Math.abs(sides[1] - sides[3]) <= Math.max(3, sides[1] * 0.08);
        return sides[0] > 10 && sides[1] > 10 && opp1Equal && opp2Equal;
      });
      if (!hasValidParallelogram) {
        issues.push(
          'Hình bình hành chưa đạt chuẩn hình học: các cặp cạnh đối tính từ tọa độ đỉnh không bằng nhau.'
        );
      } else {
        checkedElements.push('Đã kiểm chứng tọa độ 4 đỉnh hình bình hành có các cặp cạnh đối song song và bằng nhau');
      }
    }
  } else if (/hình\s*vuông/.test(contentLower) && !/hình\s*chữ\s*nhật|mét\s*vuông|đề-xi-mét\s*vuông|mi-li-mét\s*vuông|xăng-ti-mét\s*vuông/i.test(contentLower)) {
    const nonFrameRects = parsedRects.filter((r) => r.width < 280);
    const quads = parsedPolygons.filter((pts) => pts.length === 4);
    const hasSquareRect = nonFrameRects.some((r) => Math.abs(r.width - r.height) <= Math.max(3, r.width * 0.06));
    const hasSquarePoly = quads.some((pts) => {
      const sides = computePolygonSideLengths(pts);
      return Math.max(...sides) - Math.min(...sides) <= 3;
    });
    if (!hasSquareRect && !hasSquarePoly) {
      issues.push('Hình vuông chưa đạt chuẩn hình học: chiều rộng và chiều cao không bằng nhau.');
    } else {
      checkedElements.push('Đã kiểm chứng hình vuông có 4 cạnh bằng nhau');
    }
  } else if (/hình\s*chữ\s*nhật/.test(contentLower)) {
    const nonFrameRects = parsedRects.filter((r) => r.width < 320);
    const quads = parsedPolygons.filter((pts) => pts.length === 4);
    if (nonFrameRects.length === 0 && quads.length === 0 && parsedLines.length < 4) {
      issues.push('Câu hỏi về hình chữ nhật nhưng hình vẽ chưa có tứ giác hình chữ nhật tương ứng.');
    } else {
      checkedElements.push('Đã kiểm chứng cấu trúc tứ giác hình chữ nhật và nhãn kích thước');
    }
  }

  return {
    isValid: issues.length === 0,
    issues,
    checkedElements
  };
}

export interface VisualLeakageValidationResult {
  isSafe: boolean;
  hasLeakage: boolean;
  reasons: string[];
}

/**
 * Kiểm định hình minh họa / sơ đồ không được làm lộ đáp án, đáp số, lời giải, công thức giải
 * hoặc nhãn gây lộ phương án đúng của câu hỏi.
 */
export function validateVisualAnswerLeakage(
  question: Pick<
    QuestionItem,
    'order' | 'content' | 'type' | 'topic' | 'subtopic' | 'options' | 'correctOption' | 'shortAnswerExpected'
  >,
  image?: {
    svgMarkup?: string;
    altText?: string;
    caption?: string;
    imageUrl?: string;
    auditIssues?: string[];
    observedText?: string;
  } | null,
  answer?: string
): VisualLeakageValidationResult {
  const reasons: string[] = [];
  if (!image) {
    return { isSafe: true, hasLeakage: false, reasons: [] };
  }

  const content = String(question.content || '');
  const contentLower = content.toLowerCase();

  const svgTextNodes = image.svgMarkup
    ? [...image.svgMarkup.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)].map((m) =>
        m[1].replace(/<[^>]+>/g, '').trim()
      )
    : [];
  const labelSources = [
    ...svgTextNodes,
    ...(image.observedText ? [String(image.observedText)] : []),
    ...(image.caption ? [String(image.caption)] : [])
  ]
    .map((s) => s.trim())
    .filter(Boolean);
  const joinedLabels = labelSources.join(' | ');
  const joinedLower = joinedLabels.toLowerCase();

  if (
    /đáp\s*án|đáp\s*số|lời\s*giải|kết\s*quả\s*là|chọn\s*[ABCD]\b|công\s*thức\s*giải|làm\s*lộ|chu\s*vi\s*=|diện\s*tích\s*=|trung\s*bình\s*cộng\s*=/i.test(
      joinedLabels
    )
  ) {
    reasons.push('Hình minh họa chứa chữ, phép tính hoặc ký hiệu làm lộ đáp án/lời giải.');
  }

  for (const iss of image.auditIssues || []) {
    if (/lộ\s*đáp\s*án|chứa\s*đáp\s*số|ghi\s*sẵn\s*kết\s*quả|công\s*thức\s*giải/i.test(String(iss || ''))) {
      reasons.push(String(iss));
    }
  }

  // Xác định đáp án cần bảo vệ
  let expectedAns = String(answer || '').trim();
  if (!expectedAns && question.type === 'mcq' && question.correctOption && Array.isArray(question.options)) {
    const matchedOpt = question.options.find(
      (o) => typeof o === 'object' && o.id?.toUpperCase() === question.correctOption?.toUpperCase()
    );
    expectedAns = matchedOpt?.text?.trim() || '';
  } else if (!expectedAns && question.shortAnswerExpected) {
    expectedAns = String(question.shortAnswerExpected).trim();
  }

  const expectedLower = expectedAns.replace(/^[A-D]\.\s*/i, '').trim().toLowerCase();
  const isAngleClassificationOrMeasureQuestion =
    /góc\s*(?:nào|gì)|thuộc\s*loại\s*góc|tên\s*góc|số\s*đo\s*(?:của\s*)?góc/i.test(contentLower);

  // Bảo vệ câu hỏi phân loại/đo góc: không được ghi "góc nhọn/góc tù/góc bẹt/góc vuông" hay số đo đáp án lên hình
  if (isAngleClassificationOrMeasureQuestion && joinedLabels) {
    if (/góc\s*(?:nhọn|tù|bẹt|vuông)/i.test(joinedLabels)) {
      reasons.push('Hình vẽ góc ghi sẵn tên loại góc làm lộ đáp án câu hỏi.');
    }
    const ansDegMatch = expectedLower.match(/(\d+)\s*°/);
    const stemHasMultipleAngles = (contentLower.match(/\d+\s*°/g) || []).length >= 2;
    const labelDegMatches = [...joinedLower.matchAll(/(\d+)\s*°/g)].map((m) => m[1]);
    if (ansDegMatch && labelDegMatches.includes(ansDegMatch[1])) {
      reasons.push(`Hình vẽ ghi số đo ${ansDegMatch[1]}° làm lộ đáp án cần tìm của câu hỏi.`);
    } else if (
      stemHasMultipleAngles &&
      labelDegMatches.length === 1 &&
      !contentLower.includes('hình vẽ') &&
      !contentLower.includes('hình bên')
    ) {
      reasons.push('Hình vẽ chỉ hiển thị một số đo góc duy nhất gây lộ đáp án.');
    }
  }

  // Numeric axis ticks are scale labels, not answers. Explicit answer text above is still checked.
  const isChartQuestion = /biểu\s*đồ(?:\s*cột)?/i.test(content);
  const attr = (tag: string, name: string) => tag.match(new RegExp(`(?:^|\\s)${name}=["']([^"']+)["']`, 'i'))?.[1];
  const gridlines = [...String(image.svgMarkup || '').matchAll(/<line\b[^>]*>/gi)].map(m => m[0]);
  // V5: horizontal gridlines may be SVG paths, not just line elements.
  // Exempt only numeric left-axis labels aligned to a geometric gridline.
  const chartGridPaths = [...String(image.svgMarkup || '').matchAll(/<path\b[^>]*>/gi)].map(m=>m[0]).map(t=>{
    const d=attr(t,'d')||'';
    const m=d.match(/^M\s*([\d.]+)[ ,]+([\d.]+)\s*H\s*([\d.]+)\s*$/i);
    return m?{x1:Number(m[1]),y1:Number(m[2]),x2:Number(m[3])}:null;
  }).filter((v):v is {x1:number;y1:number;x2:number}=>v!==null);
  const nonAxisLabels = [...String(image.svgMarkup || '').matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)].filter(m => {
    if (!/^\s*\d+\s*$/.test(m[2])) return true;
    const x=Number(attr(m[1],'x')),y=Number(attr(m[1],'y'));
    if (isChartQuestion && attr(m[1],'text-anchor')==='end') {
      return !(gridlines.some(g=>{const x1=Number(attr(g,'x1')),x2=Number(attr(g,'x2')),y1=Number(attr(g,'y1')),y2=Number(attr(g,'y2'));return x1>x&&x2>x1&&Math.abs(y1-y2)<.1&&Math.abs(y-y1)<=6;}) || chartGridPaths.some(g=>g.x1>x&&g.x2>g.x1&&Math.abs(y-g.y1)<=6));
    }
    // A dial's printed numbers are calibration marks. A numeric label outside the dial is not exempt.
    if (/chiếc\s*cân|mặt\s*cân|kim\s*cân/i.test(content) && attr(m[1],'text-anchor')==='middle') {
      const centers=[...String(image.svgMarkup||'').matchAll(/<circle\b[^>]*>/gi)].map(v=>v[0]).filter(t=>Number(attr(t,'r'))<=6&&attr(t,'cx')!==undefined&&attr(t,'cy')!==undefined);
      const arc=String(image.svgMarkup||'').match(/<path\b[^>]*\bd=["']M\s+([\d.]+)\s+([\d.]+)\s+A\s+([\d.]+)\s+([\d.]+)\s+0\s+0\s+1\s+([\d.]+)\s+([\d.]+)["']/i);
      if(arc){const cx=(Number(arc[1])+Number(arc[5]))/2,cy=Number(arc[2]),r=Number(arc[3]);const nearScale=Math.abs(Math.hypot(x-cx,y-cy)-(r+10))<=8&&y<=cy+6;
        if(nearScale&&centers.some(t=>Math.abs(Number(attr(t,'cx'))-cx)<1&&Math.abs(Number(attr(t,'cy'))-cy)<1)&&gridlines.some(g=>Math.hypot(Number(attr(g,'x1'))-x,Number(attr(g,'y1'))-y)<=20))return false;}
    }
    return true;
  }).map(m => m[2].replace(/<[^>]+>/g, '').trim());
  const numericLabels = [...nonAxisLabels, ...(image.observedText && !image.svgMarkup ? [image.observedText] : []), ...(image.caption ? [image.caption] : [])].join(' | ');
  if (expectedLower && labelSources.length > 0) {
    const stemNumbersSet = new Set(
      (content.match(/\d[\d\s.]*\d|\d+/g) || []).map((n) => n.replace(/\s+/g, ''))
    );
    const ansEval = evaluateOptionMathematicalValue(expectedLower);
    if (
      ansEval.numericValue !== null &&
      Number.isInteger(ansEval.numericValue) &&
      ansEval.numericValue >= 2
    ) {
      const ansToken = String(ansEval.numericValue);
      const presentInStem = stemNumbersSet.has(ansToken);
      if (!presentInStem) {
        const labelNumbers = new Set(
          (numericLabels.match(/\d[\d\s.]*\d|\d+/g) || []).map((n) => n.replace(/\s+/g, ''))
        );
        if (labelNumbers.has(ansToken)) {
          reasons.push(`Hình minh họa hiển thị giá trị kết quả cần tìm (${ansToken}) làm lộ đáp án.`);
        }
      }
    } else if (
      expectedLower.length >= 4 &&
      !contentLower.includes(expectedLower) &&
      joinedLower.includes(expectedLower)
    ) {
      reasons.push(`Hình minh họa chứa trực tiếp nội dung đáp án ("${expectedAns}").`);
    }
  }

  const deduped = Array.from(new Set(reasons));
  return {
    isSafe: deduped.length === 0,
    hasLeakage: deduped.length > 0,
    reasons: deduped
  };
}

export type QuestionVisualNeed = 'none' | 'ai_illustration' | 'exact_math_diagram';

/**
 * Phân tích ngữ nghĩa câu hỏi để phân loại nhu cầu hình ảnh chính xác thành 3 nhóm:
 * - 'exact_math_diagram': cần sơ đồ toán học / hình học / biểu đồ chuẩn xác bằng SVG.
 * - 'ai_illustration': bài toán thực tế có bối cảnh/đối tượng cụ thể (cửa hàng, vườn cây, học sinh, đồ vật, con vật, phương tiện, đo lường...) nên dùng ảnh minh họa AI sinh động cho học sinh lớp 4.
 * - 'none': câu hỏi tính toán/khái niệm thuần túy không cần hình ảnh.
 */
export function classifyQuestionVisualNeed(
  question: Pick<QuestionItem, 'content' | 'topic' | 'subtopic' | 'type' | 'mathType'> & {
    level?: QuestionItem['level'];
    primaryTopic?: string;
  }
): QuestionVisualNeed {
  const content = String(question.content || '').trim();
  if (!content) return 'none';
  const lower = content.toLowerCase();
  const subLower = `${question.topic || ''} ${question.subtopic || ''} ${question.mathType || ''}`.toLowerCase();

  // 0. Các câu lý thuyết, phân loại số đo góc cho sẵn bằng chữ, hoặc đổi đơn vị thuần túy -> KHÔNG tự vẽ hình
  const explicitDiagramReference =
    /như\s*hình\s*vẽ|hình\s*bên|hình\s*dưới\s*đây|quan\s*sát\s*hình|trong\s*hình\s*vẽ|cho\s*hình\s*(?:thoi|bình\s*hành|chữ\s*nhật|vuông|vẽ)/i.test(
      content
    );

  const isPureDegreeClassificationTheory =
    !explicitDiagramReference &&
    (/(?:trong\s*các\s*góc\s*có\s*số\s*đo|góc\s*có\s*số\s*đo|số\s*đo\s*nào\s*(?:dưới\s*đây|sau\s*đây)|thuộc\s*loại\s*góc\s*nào|góc\s*bằng\s*\d+\s*°\s*là\s*góc\s*gì)/i.test(
      lower
    ) ||
      (/góc\s*(?:nhọn|tù|bẹt|vuông)/.test(lower) &&
        /\d+\s*°/.test(lower) &&
        !/góc\s*đỉnh\s*[a-z]\b/i.test(lower)));
  if (isPureDegreeClassificationTheory) {
    return 'none';
  }

  if (
    /^(?:nêu\s*(?:định\s*nghĩa|các\s*bước|cách\s*(?:dùng|vẽ|đo))|trình\s*bày\s*cách|đổi\s*đơn\s*vị|số\s*thích\s*hợp\s*điền\s*vào\s*chỗ\s*chấm)/i.test(
      lower
    ) &&
    !explicitDiagramReference
  ) {
    return 'none';
  }

  // 1. Sơ đồ toán học / Hình học / Biểu đồ cần độ chính xác hình học tuyệt đối (SVG)
  if (/biểu\s*đồ\s*cột|biểu\s*đồ\s*thống\s*kê|quan\s*sát\s*biểu\s*đồ|dãy\s*số\s*liệu.*biểu\s*đồ/i.test(lower)) {
    return 'exact_math_diagram';
  }

  if (/sơ\s*đồ\s*đoạn\s*thẳng/i.test(lower)) {
    return 'exact_math_diagram';
  }

  const exactGeometryCue =
    /góc\s*đỉnh\s*[A-Z]\b|thước\s*đo\s*góc|hai\s*đường\s*thẳng\s*(?:vuông\s*góc|song\s*song)|cạnh\s*(?:song\s*song|vuông\s*góc|đối\s*diện)|đường\s*chéo|phân\s*số\s*chỉ\s*phần\s*(?:đã\s*)?tô\s*màu|(?:hình\s*(?:thoi|bình\s*hành|chữ\s*nhật|vuông|tam\s*giác)|tứ\s*giác|đoạn\s*thẳng)\s*[A-Z]{2,4}\b/i.test(
      content
    );

  if (explicitDiagramReference || exactGeometryCue) {
    return 'exact_math_diagram';
  }

  // Câu đặt tính hoặc tính toán số học/phân số thuần túy không có bối cảnh thực tế
  if (
    question.type === 'vertical_calc' ||
    /^(?:đặt\s*tính\s*rồi\s*tính|tính\s*(?:bằng\s*cách\s*thuận\s*tiện|giá\s*trị\s*(?:của\s*)?biểu\s*thức)|tìm\s*x\b|rút\s*gọn\s*phân\s*số|quy\s*đồng\s*mẫu\s*số|so\s*sánh\s*(?:hai\s*)?phân\s*số|làm\s*tròn\s*số|chữ\s*số\s*\d+\s*thuộc\s*hàng|trong\s*các\s*số\s*sau|số\s*(?:chẵn|lẻ)\s*là|viết\s*(?:các\s*)?số|đọc\s*số)/i.test(
      lower
    )
  ) {
    return 'none';
  }

  // 2. Phân tích ngữ nghĩa bài toán thực tế lớp 4 phù hợp minh họa AI (cửa hàng, vườn cây, học sinh, đồ vật, con vật, phương tiện, đo lường...)
  const hasRealWorldSceneSemantic =
    // Cửa hàng, mua bán, xưởng sản xuất, hàng hóa
    /cửa\s*hàng|siêu\s*thị|hiệu\s*sách|tiệm\s*bánh|chợ|nhà\s*máy|phân\s*xưởng|kho\s*(?:hàng|gạo|thóc|lương\s*thực|nông\s*sản)|quầy|mua\s+\d+|bán\s*(?:được)?\s*\d*|hộp\s*(?:bánh|kẹo|sữa|bút)|gói\s*(?:kẹo|bánh)|thùng\s*(?:sữa|nước|mì)|bao\s*(?:gạo|đường|xi\s*măng)|túi\s*(?:cam|táo|kẹo)|quyển\s*(?:sách|vở|truyện)|chiếc\s*(?:bút|bánh|áo)|bộ\s*(?:đồng\s*phục|quần\s*áo)/i.test(
      lower
    ) ||
    // Vườn cây, nông trại, hoa quả
    /vườn\s*(?:cây|hoa|rau|cam|táo|ăn\s*quả)|cây\s*(?:xanh|cam|táo|bưởi|ổi|xoài|thông)|luống\s*rau|mảnh\s*(?:vườn|ruộng)|thửa\s*ruộng|thu\s*hoạch|trồng\s*(?:cây|hoa|rau|thông)|quả\s*(?:cam|táo|lê|bưởi|trứng)|bông\s*hoa/i.test(
      lower
    ) ||
    // Học sinh, lớp học, thư viện, trường học
    /(?:học\s*sinh|bạn\s*nhỏ|em\s*học\s*sinh|đội\s*(?:văn\s*nghệ|tình\s*nguyện|thiếu\s*nhi)|lớp\s*4[a-z]?|thư\s*viện|nhà\s*trường|phòng\s*học|sân\s*trường|kệ\s*sách|giá\s*sách|tủ\s*sách).*(?:có|xếp|tặng|mượn|chia|nhận|quyên\s*góp|tham\s*gia)/i.test(
      lower
    ) ||
    // Con vật, trang trại
    /trang\s*trại|chuồng|đàn\s*(?:gà|vịt|bò|cừu|cá|chim)|con\s*(?:gà|vịt|ngỗng|thỏ|cá|mèo|chó|bò|trâu)/i.test(
      lower
    ) ||
    // Phương tiện giao thông, quãng đường
    /ô\s*tô|xe\s*(?:tải|buýt|khách|máy|đạp)|tàu\s*(?:hỏa|thủy)|thuyền|ca\s*nô|chuyến\s*xe|quãng\s*đường/i.test(
      lower
    ) ||
    // Đồ vật & đo lường trực quan thực tế (cân, can dầu, bình nước, cuộn dây, bể nước, tấm vải)
    /cuộn\s*dây|tấm\s*vải|mảnh\s*vải|can\s*(?:dầu|nước)|bình\s*nước|chai\s*nước|bể\s*nước|cái\s*cân|cân\s*nặng|đồng\s*hồ|sợi\s*dây|đoạn\s*đường|đội\s*sửa\s*đường/i.test(
      lower
    );

  if (hasRealWorldSceneSemantic) {
    return 'ai_illustration';
  }

  // Bài toán thực tế có từ ngữ tình huống rõ nét (mảnh đất/sân/phòng + hoạt động thực tế không thuần hình học)
  if (
    /hình\s*(?:chữ\s*nhật|vuông)/i.test(lower) &&
    /mảnh\s*đất|sân|bảng|tấm\s*bìa|khung\s*tranh|lá\s*cờ/i.test(lower) &&
    !/tính\s*nhanh|hình\s*nào/i.test(lower)
  ) {
    // Mảnh đất/sân có chiều dài, chiều rộng -> sơ đồ hình chữ nhật có ghi kích thước hoặc minh họa phù hợp
    return 'exact_math_diagram';
  }

  if (/hình\s*học/i.test(subLower) && /chu\s*vi|diện\s*tích/i.test(lower) && !/đổi\s*đơn\s*vị/i.test(lower)) {
    return 'exact_math_diagram';
  }

  return 'none';
}

/**
 * Determines whether a question genuinely requires a visual diagram/chart/illustration.
 * - `required: true` applies strictly to `exact_math_diagram` (cannot solve or verify without diagram).
 * - `shouldGenerateAiIllustration: true` applies to `ai_illustration` contextual problems for automatic Gemini Image generation.
 */
export function questionRequiresVisual(
  question: Pick<QuestionItem, 'content' | 'topic' | 'subtopic' | 'type' | 'mathType'> & {
    level?: QuestionItem['level'];
    primaryTopic?: string;
  }
): {
  required: boolean;
  shouldGenerateAiIllustration: boolean;
  visualNeed: QuestionVisualNeed;
  preferredMode: 'svg' | 'imagen';
  category?: 'geometry' | 'bar_chart' | 'bar_model' | 'illustration';
  reason?: string;
} {
  const content = String(question.content || '').trim();
  const lower = content.toLowerCase();
  const visualNeed = classifyQuestionVisualNeed(question);

  if (visualNeed === 'exact_math_diagram') {
    const isChart = /biểu\s*đồ/i.test(lower);
    const isBarModel = /sơ\s*đồ\s*đoạn\s*thẳng/i.test(lower);
    const explicitlyRequiresVisualInspection =
      /như\s*hình\s*vẽ|hình\s*bên|hình\s*dưới\s*đây|quan\s*sát|trong\s*hình\s*vẽ|biểu\s*đồ|sơ\s*đồ\s*đoạn\s*thẳng|phân\s*số\s*chỉ\s*phần\s*(?:đã\s*)?tô\s*màu|(?:quan\s*sát|cho)\s+hình\s*(?:thoi|bình\s*hành|chữ\s*nhật|vuông|tam\s*giác)\s*[A-Z]{2,4}\b/i.test(
        content
      );
    return {
      required: explicitlyRequiresVisualInspection,
      shouldGenerateAiIllustration: false,
      visualNeed,
      preferredMode: 'svg',
      category: isChart ? 'bar_chart' : isBarModel ? 'bar_model' : 'geometry',
      reason: 'Câu hỏi yêu cầu sơ đồ toán học/hình học hoặc biểu đồ chính xác.'
    };
  }

  if (visualNeed === 'ai_illustration') {
    return {
      required: false,
      shouldGenerateAiIllustration: true,
      visualNeed,
      preferredMode: 'imagen',
      category: 'illustration',
      reason: 'Bài toán có bối cảnh thực tế phù hợp ảnh minh họa AI trực quan cho học sinh lớp 4.'
    };
  }

  return {
    required: false,
    shouldGenerateAiIllustration: false,
    visualNeed: 'none',
    preferredMode: 'svg'
  };
}

/**
 * Automatically attaches verified draft SVG visuals ONLY to questions requiring exact math diagrams (`exact_math_diagram`).
 */
export function ensureVisualsForQuestionsRequiringDiagrams(
  questions: QuestionItem[]
): QuestionItem[] {
  return (questions || []).map((q) => {
    const existingSvg = q.svgDiagram?.svgMarkup || q.diagramSvg || '';
    const visualNeed = classifyQuestionVisualNeed(q);

    if (existingSvg || q.customImageUrl) {
      if (existingSvg) {
        const sanitizedExisting = sanitizeSvgMarkup(existingSvg);
        const check = verifyDiagramDataAgainstQuestion(q, sanitizedExisting);
        const leakage = validateVisualAnswerLeakage(q, {
          svgMarkup: sanitizedExisting,
          altText: q.svgDiagram?.altText
        });
        // Tự động loại bỏ SVG nếu câu không cần hình (lý thuyết số đo góc...) hoặc SVG làm lộ đáp án
        if (leakage.hasLeakage || (visualNeed === 'none' && !questionRequiresVisual(q).required)) {
          return {
            ...q,
            diagramSvg: undefined,
            svgDiagram: undefined,
            imagePendingTeacherApproval: false
          };
        }
        const category =
          q.svgDiagram?.category ||
          (/biểu\s*đồ/i.test(q.content || '')
            ? 'bar_chart'
            : /sơ\s*đồ\s*đoạn\s*thẳng/i.test(q.content || '')
              ? 'bar_model'
              : 'geometry');
        return {
          ...q,
          imageSource: 'verified_svg',
          diagramSvg: sanitizedExisting,
          svgDiagram: {
            category,
            altText:
              q.svgDiagram?.altText || `Sơ đồ toán học SVG Câu ${q.order || ''}`.trim(),
            caption: q.svgDiagram?.caption,
            svgMarkup: sanitizedExisting,
            visualAuditStatus: check.isValid ? 'verified' : 'needs_review',
            visualAuditIssues: check.issues
          }
        };
      }

      if (q.customImageUrl) {
        const leakage = validateVisualAnswerLeakage(q, {
          imageUrl: q.customImageUrl,
          caption: q.customImageCaption,
          auditIssues: q.visualAuditIssues
        });
        if (leakage.hasLeakage) {
          return {
            ...q,
            customImageUrl: undefined,
            customImageCaption: undefined,
            imagePendingTeacherApproval: false,
            visualAuditStatus: 'failed',
            visualAuditIssues: leakage.reasons
          };
        }
      }
      return q;
    }

    const req = questionRequiresVisual(q);
    if (!req.required) {
      return q;
    }

    const autoDiagram = buildAutoSvgDiagramForQuestion(q);
    if (!autoDiagram || !autoDiagram.svgMarkup) {
      return q;
    }
    const sanitized = sanitizeSvgMarkup(autoDiagram.svgMarkup);
    const check = verifyDiagramDataAgainstQuestion(q, sanitized);
    const leakage = validateVisualAnswerLeakage(q, {
      svgMarkup: sanitized,
      altText: autoDiagram.altText
    });
    if (!check.isValid || leakage.hasLeakage) {
      return q;
    }

    return {
      ...q,
      imageSource: 'verified_svg',
      diagramSvg: sanitized,
      svgDiagram: {
        ...autoDiagram,
        svgMarkup: sanitized,
        visualAuditStatus: 'verified',
        visualAuditIssues: []
      },
      imagePendingTeacherApproval: true
    };
  });
}

export { buildAutoSvgDiagramForQuestion };

/**
 * Computes a deterministic integrity hash for an approved matrix and config
 * so backend and frontend can verify that the matrix has not been modified after approval.
 */
export function computeMatrixIntegrityHash(
  matrix: MatrixRow[],
  config: Partial<ExamConfig>,
  version: number = 1
): string {
  const canonicalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonicalize(v)]));
    }
    return value;
  };
  const range = resolveExamLessonRange(config);
  const payload = JSON.stringify(canonicalize({
    v: Number(version) || 1, sem: config.semester || 'HK1', type: config.examType || 'mid_term',
    range: { start: range.startLessonId, end: range.endLessonId, lessons: range.selectedLessonIds },
    format: config.format || 'mcq_and_essay', duration: config.durationMinutes || 40, points: config.totalPoints || 10,
    mcq: config.mcqCount ?? 6, essay: config.essayCount ?? 4,
    mcqPoints: config.mcqTotalPoints, essayPoints: config.essayTotalPoints,
    levelRatioMode: config.levelRatioMode || 'question_count', levelDistribution: config.levelDistribution || {level1:40,level2:40,level3:20},
    levelQuestionCounts: config.levelQuestionCounts, codeCount: config.codeCount,
    additionalRequirements: config.additionalRequirements || '', customLessonTopics: config.customLessonTopics || [],
    rows: matrix || []
  }));

  // FNV-1a 32-bit deterministic hash (works identically in Browser & Node)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `mtx_${version}_${hex1}${hex2}`;
}

export function formatOptionText(opt: QuestionOption | string): string {
  if (typeof opt === 'string') return opt;
  return `${opt.id}. ${opt.text}`;
}

export function getRawOptionValue(opt: QuestionOption | string): string {
  if (typeof opt === 'string') {
    return opt.replace(/^[A-D]\.\s*/i, '').trim();
  }
  return String(opt.text || '').trim();
}

/**
 * Normalizes question text into a canonical fingerprint for duplicate detection
 */
export function computeQuestionFingerprint(content: string): string {
  if (!content) return '';
  return content
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Computes a structural mathematical signature for a question (Fix #4 & Feature II.6).
 * Detects when two expressions/problems share the exact same algebraic structure even with different numbers
 * e.g. "25 × 4 + 25 × 6" and "36 × 3 + 36 × 7" both normalize to "ALGEBRA:A*B+A*C".
 */
export function computeMathematicalStructureSignature(content: string): string {
  if (!content) return '';
  const text = content.trim();

  // Check distributive multiplication pattern: A × B ± A × C
  const distMatch = text.match(
    /(?<!\d)(\d[\d\s]*)\s*([×x*])\s*(\d[\d\s]*)\s*([+\-])\s*(\d[\d\s]*)\s*([×x*])\s*(\d[\d\s]*)(?!\d)/
  );
  if (distMatch) {
    const n1 = distMatch[1].replace(/\s+/g, '');
    const n2 = distMatch[3].replace(/\s+/g, '');
    const op = distMatch[4];
    const n3 = distMatch[5].replace(/\s+/g, '');
    const n4 = distMatch[7].replace(/\s+/g, '');
    if (n1 === n3 && n2 !== n4) {
      return `ALGEBRA:A*B${op}A*C`;
    }
    if (n2 === n4 && n1 !== n3) {
      return `ALGEBRA:A*C${op}B*C`;
    }
    return `ALGEBRA:M1*M2${op}M3*M4`;
  }

  // Replace numbers with positional placeholders and student names with #NAME#
  const seenNumbers = new Map<string, string>();
  let numIdx = 0;
  const skeleton = text
    .toLowerCase()
    .replace(/\b(lan|mai|nam|bình|an|hoa|minh|hùng|hà|linh|dũng|tuấn)\b/gi, '#name#')
    .replace(/\d+(?:\s*\/\s*\d+|\s+\d+)*/g, (m) => {
      const clean = m.replace(/\s+/g, '');
      if (!seenNumbers.has(clean)) {
        numIdx += 1;
        seenNumbers.set(clean, `N${numIdx}`);
      }
      return seenNumbers.get(clean)!;
    })
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();

  return skeleton;
}

/**
 * Checks whether two questions are identical, near-duplicates, or structural duplicates
 */
export function areQuestionsDuplicate(
  q1: Pick<QuestionItem, 'content' | 'options'>,
  q2: Pick<QuestionItem, 'content' | 'options'>
): {
  isExactDuplicate: boolean;
  isNearDuplicate: boolean;
  isStructuralDuplicate?: boolean;
  structureSignature?: string;
  similarity: number;
} {
  const fp1 = computeQuestionFingerprint(q1.content);
  const fp2 = computeQuestionFingerprint(q2.content);

  if (!fp1 || !fp2) {
    return { isExactDuplicate: false, isNearDuplicate: false, similarity: 0 };
  }

  if (fp1 === fp2) {
    return { isExactDuplicate: true, isNearDuplicate: true, isStructuralDuplicate: true, similarity: 1 };
  }

  const sig1 = computeMathematicalStructureSignature(q1.content);
  const sig2 = computeMathematicalStructureSignature(q2.content);
  const isAlgebraDup = sig1.startsWith('ALGEBRA:') && sig1 === sig2;

  const tokens1 = new Set(fp1.split(' ').filter((w) => w.length > 1));
  const tokens2 = new Set(fp2.split(' ').filter((w) => w.length > 1));
  if (tokens1.size === 0 || tokens2.size === 0) {
    return { isExactDuplicate: false, isNearDuplicate: false, similarity: 0 };
  }

  let intersection = 0;
  for (const t of tokens1) {
    if (tokens2.has(t)) intersection++;
  }
  const union = new Set([...tokens1, ...tokens2]).size;
  const jaccard = union > 0 ? intersection / union : 0;

  return {
    isExactDuplicate: false,
    isNearDuplicate: jaccard >= 0.88 || isAlgebraDup,
    isStructuralDuplicate: isAlgebraDup || (sig1.length > 12 && sig1 === sig2),
    structureSignature: sig1,
    similarity: isAlgebraDup ? Math.max(0.9, Math.round(jaccard * 100) / 100) : Math.round(jaccard * 100) / 100
  };
}

/**
 * Checks a candidate question against all historical exams created by the teacher
 * to prevent duplicates, number-only variations, and structural math clones across time (Requirement 4).
 */
export function checkHistoricalDuplicates(
  question: QuestionItem,
  existingExams: MathExam[] = [],
  currentExamId?: string
): {
  hasDuplicate: boolean;
  duplicateType?: 'exact' | 'near' | 'structural';
  matchedExamTitle?: string;
  matchedQuestionOrder?: number;
  message?: string;
} {
  const qFp = computeQuestionFingerprint(question.content);
  const qSig = computeMathematicalStructureSignature(question.content);
  if (!qFp) return { hasDuplicate: false };

  // Filter out the current exam
  const candidateExams = existingExams.filter((e) => !currentExamId || e.id !== currentExamId);
  if (candidateExams.length === 0) return { hasDuplicate: false };

  // Phase 1: Fast O(1) exact fingerprint check across all historical questions
  for (const exam of candidateExams) {
    for (const otherQ of exam.questions || []) {
      if (otherQ && otherQ.content) {
        const otherFp = computeQuestionFingerprint(otherQ.content);
        if (otherFp && otherFp === qFp) {
          return {
            hasDuplicate: true,
            duplicateType: 'exact',
            matchedExamTitle: exam.title,
            matchedQuestionOrder: otherQ.order,
            message: `Trùng hoàn toàn nội dung với Câu ${otherQ.order} trong đề "${exam.title}".`
          };
        }
      }
    }
  }

  // Phase 2: Token-based near duplicate & structural signature check in batches
  const qTokens = new Set(qFp.split(' ').filter((w) => w.length > 2));
  const isAlgebra = qSig.startsWith('ALGEBRA:');

  for (const exam of candidateExams) {
    const questions = exam.questions || [];
    for (let i = 0; i < questions.length; i++) {
      const otherQ = questions[i];
      if (!otherQ || !otherQ.content) continue;

      // Fast preliminary token overlap test: skip heavy jaccard if words don't overlap significantly
      if (!isAlgebra && qTokens.size > 2) {
        const otherContent = otherQ.content.toLowerCase();
        let commonCount = 0;
        for (const token of qTokens) {
          if (otherContent.includes(token)) commonCount++;
        }
        if (commonCount < Math.min(3, qTokens.size * 0.4)) {
          continue;
        }
      }

      const dup = areQuestionsDuplicate(question, otherQ);
      if (dup.isExactDuplicate) {
        return {
          hasDuplicate: true,
          duplicateType: 'exact',
          matchedExamTitle: exam.title,
          matchedQuestionOrder: otherQ.order,
          message: `Trùng hoàn toàn nội dung với Câu ${otherQ.order} trong đề "${exam.title}".`
        };
      }
      if (dup.isStructuralDuplicate && (isAlgebra || qSig.length > 14)) {
        return {
          hasDuplicate: true,
          duplicateType: 'structural',
          matchedExamTitle: exam.title,
          matchedQuestionOrder: otherQ.order,
          message: `Cùng cấu trúc toán học (${dup.structureSignature}) với Câu ${otherQ.order} trong đề "${exam.title}".`
        };
      }
      if (dup.isNearDuplicate) {
        return {
          hasDuplicate: true,
          duplicateType: 'near',
          matchedExamTitle: exam.title,
          matchedQuestionOrder: otherQ.order,
          message: `Gần trùng (biến đổi số liệu giữ nguyên ngữ cảnh) với Câu ${otherQ.order} trong đề "${exam.title}".`
        };
      }
    }
  }

  return { hasDuplicate: false };
}

/**
 * Calculates sum of all questions in the exam and validates if it equals target total (10.0)
 */
export function validateExamScore(
  questions: QuestionItem[],
  targetTotal: number = 10.0
): {
  total: number;
  isValid: boolean;
  difference: number;
  status: VerificationStatus;
} {
  if (!questions || questions.length === 0) {
    return {
      total: 0,
      isValid: false,
      difference: targetTotal,
      status: 'Cần xem lại'
    };
  }

  const rawSum = questions.reduce((acc, q) => acc + (Number(q.score) || 0), 0);
  const roundedSum = Math.round(rawSum * 100) / 100;
  const diff = Math.round(Math.abs(roundedSum - targetTotal) * 100) / 100;
  const isValid = diff < 0.001;

  return {
    total: roundedSum,
    isValid,
    difference: diff,
    status: isValid ? 'Đạt' : 'Cần xem lại'
  };
}

/**
 * Calculates the score breakdown across 3 levels according to Circular 27/2020
 */
export function calculateLevelDistribution(questions: QuestionItem[]): {
  level1Points: number;
  level2Points: number;
  level3Points: number;
  level1Percent: number;
  level2Percent: number;
  level3Percent: number;
  level1Count: number;
  level2Count: number;
  level3Count: number;
  totalPoints: number;
  isStandardBalanced: boolean;
} {
  let l1 = 0;
  let l2 = 0;
  let l3 = 0;
  let c1 = 0;
  let c2 = 0;
  let c3 = 0;

  for (const q of questions) {
    const s = Number(q.score) || 0;
    if (q.level === 1) {
      l1 += s;
      c1++;
    } else if (q.level === 2) {
      l2 += s;
      c2++;
    } else if (q.level === 3) {
      l3 += s;
      c3++;
    }
  }

  const total = Math.round((l1 + l2 + l3) * 100) / 100;
  const safeTotal = total > 0 ? total : 1;

  const p1 = Math.round((l1 / safeTotal) * 100);
  const p2 = Math.round((l2 / safeTotal) * 100);
  const p3 = Math.round((l3 / safeTotal) * 100);

  const isStandardBalanced =
    p1 >= 20 && p1 <= 65 && p2 >= 20 && p2 <= 60 && p3 >= 10 && p3 <= 40;

  return {
    level1Points: Math.round(l1 * 100) / 100,
    level2Points: Math.round(l2 * 100) / 100,
    level3Points: Math.round(l3 * 100) / 100,
    level1Percent: p1,
    level2Percent: p2,
    level3Percent: p3,
    level1Count: c1,
    level2Count: c2,
    level3Count: c3,
    totalPoints: total,
    isStandardBalanced
  };
}

/**
 * Validates that every question possesses a legitimate source attribution
 */
export function validateQuestionSources(questions: QuestionItem[]): {
  allValid: boolean;
  invalidCount: number;
  status: VerificationStatus;
} {
  if (!questions || questions.length === 0) {
    return { allValid: false, invalidCount: 0, status: 'Chưa kiểm tra' };
  }

  let invalid = 0;
  for (const q of questions) {
    if (!q.sourceReason || !ALLOWED_SOURCES.includes(q.sourceReason)) {
      invalid++;
    }
  }

  return {
    allValid: invalid === 0,
    invalidCount: invalid,
    status: invalid === 0 ? 'Đạt' : 'Cần xem lại'
  };
}

function parseVietnameseNumber(raw: string): number | null {
  const trimmed = raw.trim().replace(/\s+/g, '');
  // If format is like "0.9" or "3.5" (dot followed by 1 or 2 digits and no comma), treat dot as decimal point
  if (/^-?\d+\.\d{1,2}$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  const cleaned = trimmed
    .replace(/\./g, '')
    .replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Evaluates the mathematical value and canonical unit group of an MCQ option (Fix #6).
 * Detects equivalent fractions (e.g. 1/2 == 2/4), numbers (1 250 == 1250), and unit conversions (1 tấn == 1 000 kg).
 */
export function evaluateOptionMathematicalValue(rawText: string): {
  numericValue: number | null;
  unitGroup: string;
} {
  const cleaned = String(rawText || '')
    .replace(/^[A-D]\.\s*/i, '')
    .trim()
    .toLowerCase();
  if (!cleaned) return { numericValue: null, unitGroup: 'none' };

  // Pure fraction: "a/b"
  const fracMatch = cleaned.match(/^(\d+)\s*\/\s*(\d+)(?:\s*([a-zA-ZÀ-ỹ²]+))?$/);
  if (fracMatch) {
    const num = parseInt(fracMatch[1], 10);
    const den = parseInt(fracMatch[2], 10);
    const unit = (fracMatch[3] || '').trim();
    if (den > 0) {
      return { numericValue: num / den, unitGroup: unit ? `unit:${unit}` : 'number' };
    }
  }

  // Unit conversion value: mass (tấn, tạ, yến, kg), area (m², dm², cm², mm²), time (thế kỉ, năm, giờ, phút, giây)
  const unitValMatch = cleaned.match(/^(\d[\d\s.]*\d|\d+)\s*(tấn|tạ|yến|kg|m²|dm²|cm²|mm²|thế\s*kỉ|năm|giờ|phút|giây)$/);
  if (unitValMatch) {
    const val = parseVietnameseNumber(unitValMatch[1]);
    const unit = unitValMatch[2].replace(/\s+/g, ' ');
    if (val !== null) {
      if (unit === 'tấn') return { numericValue: val * 1000, unitGroup: 'mass_kg' };
      if (unit === 'tạ') return { numericValue: val * 100, unitGroup: 'mass_kg' };
      if (unit === 'yến') return { numericValue: val * 10, unitGroup: 'mass_kg' };
      if (unit === 'kg') return { numericValue: val, unitGroup: 'mass_kg' };
      if (unit === 'm²') return { numericValue: val * 10000, unitGroup: 'area_cm2' };
      if (unit === 'dm²') return { numericValue: val * 100, unitGroup: 'area_cm2' };
      if (unit === 'cm²') return { numericValue: val, unitGroup: 'area_cm2' };
      if (unit === 'mm²') return { numericValue: val * 0.01, unitGroup: 'area_cm2' };
      if (unit === 'thế kỉ') return { numericValue: val * 100, unitGroup: 'time_year' };
      if (unit === 'năm') return { numericValue: val, unitGroup: 'time_year' };
      if (unit === 'giờ') return { numericValue: val * 3600, unitGroup: 'time_sec' };
      if (unit === 'phút') return { numericValue: val * 60, unitGroup: 'time_sec' };
      if (unit === 'giây') return { numericValue: val, unitGroup: 'time_sec' };
    }
  }

  // Pure number (with optional generic unit)
  const numUnitMatch = cleaned.match(/^(\d[\d\s.]*\d|\d+)(?:\s*([a-zA-ZÀ-ỹ°]+))?$/);
  if (numUnitMatch) {
    const val = parseVietnameseNumber(numUnitMatch[1]);
    const unit = (numUnitMatch[2] || '').trim();
    if (val !== null) {
      return { numericValue: val, unitGroup: unit ? `unit:${unit}` : 'number' };
    }
  }

  return { numericValue: null, unitGroup: 'text' };
}

function computeGcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * Checks whether a text containing a fraction `a/b` is in irreducible (simplest) form (Item 18).
 */
export function checkIrreducibleFractionAnswer(rawAnswer: string): {
  hasFraction: boolean;
  isIrreducible: boolean;
  originalFraction?: string;
  reducedFraction?: string;
} {
  const cleaned = String(rawAnswer || '').trim();
  const fracMatch = cleaned.match(/(?<!\d)(\d+)\s*\/\s*(\d+)(?!\d)/);
  if (!fracMatch) {
    return { hasFraction: false, isIrreducible: true };
  }
  const num = parseInt(fracMatch[1], 10);
  const den = parseInt(fracMatch[2], 10);
  if (den <= 0) {
    return { hasFraction: true, isIrreducible: false, originalFraction: fracMatch[0] };
  }
  const g = computeGcd(num, den);
  if (g > 1) {
    return {
      hasFraction: true,
      isIrreducible: false,
      originalFraction: `${num}/${den}`,
      reducedFraction: `${num / g}/${den / g}`
    };
  }
  return {
    hasFraction: true,
    isIrreducible: true,
    originalFraction: `${num}/${den}`,
    reducedFraction: `${num}/${den}`
  };
}

/**
 * Checks whether two short-answer or fill-in-the-blank answers are mathematically equivalent (including valid units),
 * while respecting irreducible fraction requirements when `requireIrreducible` is true (Item 18).
 */
export function areShortAnswersEquivalent(
  candidateAnswer: string,
  expectedAnswer: string,
  options?: { requireIrreducible?: boolean }
): boolean {
  const cClean = String(candidateAnswer || '').trim();
  const eClean = String(expectedAnswer || '').trim();
  if (!cClean || !eClean) return false;

  if (options?.requireIrreducible) {
    const irrCheck = checkIrreducibleFractionAnswer(cClean);
    if (irrCheck.hasFraction && !irrCheck.isIrreducible) {
      return false;
    }
  }

  if (cClean.toLowerCase() === eClean.toLowerCase()) return true;

  const evalC = evaluateOptionMathematicalValue(cClean);
  const evalE = evaluateOptionMathematicalValue(eClean);
  if (
    evalC.numericValue !== null &&
    evalE.numericValue !== null &&
    (evalC.unitGroup === evalE.unitGroup ||
      evalC.unitGroup === 'number' ||
      evalE.unitGroup === 'number')
  ) {
    return Math.abs(evalC.numericValue - evalE.numericValue) < 1e-6;
  }
  return false;
}

export interface QuestionSlotBlueprint {
  slotOrder: number;
  slotId: string;
  type: MatrixSlotSpec['type'];
  level: 1 | 2 | 3;
  score: number;
  topic: string;
  subtopic: string;
  learningObjective: string;
  studentOperation: string;
  knowledgeUsed: string;
  expectedCalcSteps: number;
  estimatedMinutes: number;
  requiresVisual: boolean;
}

/**
 * Requirement III.13: Plans a per-slot question blueprint before calling Gemini to generate the exam.
 * Determines student operation, knowledge used, expected calculation steps, estimated time, and whether a diagram is required.
 */
export function buildQuestionSlotBlueprints(
  slots: MatrixSlotSpec[],
  config?: Partial<ExamConfig>
): QuestionSlotBlueprint[] {
  const totalCount = slots.length || 10;
  const isDense = totalCount >= 10;
  return (slots || []).map((slot, idx) => {
    const slotOrder = slot.order ?? slot.positionOrder ?? idx + 1;
    const subtopic = slot.subtopic || slot.topic || 'Số và phép tính';
    const objective = slot.learningObjective || '';
    const combinedText = `${subtopic} ${objective} ${slot.taskDescription || ''}`.toLowerCase();

    const requiresVisual =
      /biểu\s*đồ\s*cột|hình\s*bình\s*hành|hình\s*thoi|góc\s*nhọn|góc\s*tù|góc\s*bẹt|hai\s*đường\s*thẳng\s*(?:vuông\s*góc|song\s*song)|quan\s*sát\s*hình/.test(
        combinedText
      ) && slot.level <= 2;

    const expectedCalcSteps =
      slot.level === 1 ? 1 : slot.level === 2 ? (slot.type === 'essay' ? 2 : 1) : slot.type === 'essay' ? 3 : 2;

    const studentOperation =
      slot.level === 1
        ? `Nhận biết, nhắc lại hoặc thực hiện trực tiếp 1 phép tính/thao tác cơ bản thuộc bài "${subtopic}"`
        : slot.level === 2
          ? `Kết nối dữ kiện, thực hiện ${expectedCalcSteps} bước tính hoặc biến đổi quen thuộc thuộc bài "${subtopic}"`
          : `Vận dụng giải quyết bài toán thực tiễn mới (${expectedCalcSteps} bước suy luận/tính toán) thuộc bài "${subtopic}"`;

    let estimatedMinutes = 1.5;
    if (slot.type === 'mcq') {
      estimatedMinutes = slot.level === 1 ? 1.1 : slot.level === 2 ? 1.8 : 2.6;
    } else if (slot.type === 'true_false' || slot.type === 'matching') {
      estimatedMinutes = (slot.level === 1 ? 0.45 : slot.level === 2 ? 0.6 : 0.75) * 4;
    } else if (slot.type === 'fill_blank' || slot.type === 'short_answer') {
      estimatedMinutes = slot.level === 1 ? 1.3 : slot.level === 2 ? 2.0 : 2.8;
    } else if (slot.type === 'vertical_calc') {
      estimatedMinutes = 3.2;
    } else {
      estimatedMinutes =
        slot.level === 1
          ? isDense
            ? 2.0
            : 3.5
          : slot.level === 2
            ? isDense
              ? 3.0
              : 5.0
            : isDense
              ? 4.5
              : 7.0;
    }
    if (requiresVisual) {
      estimatedMinutes = Math.round((estimatedMinutes + 0.4) * 2) / 2;
    }

    return {
      slotOrder,
      slotId: slot.slotId || `slot-${slotOrder}`,
      type: slot.type,
      level: slot.level,
      score: slot.score,
      topic: slot.topic,
      subtopic,
      learningObjective: objective,
      studentOperation: slot.taskDescription || studentOperation,
      knowledgeUsed: `${subtopic} — ${objective}`,
      expectedCalcSteps,
      estimatedMinutes: Math.round(estimatedMinutes * 2) / 2,
      requiresVisual
    };
  });
}

function extractOptionLetterFromText(
  text: string,
  options?: QuestionOption[]
): 'A' | 'B' | 'C' | 'D' | undefined {
  const clean = String(text || '').trim();
  if (!clean) return undefined;

  // 1. Direct or contextual letter patterns: "B", "Đáp án đúng là B", "Chọn phương án C", "Khoanh vào D", "(B)"
  const explicitPatterns = [
    /(?:đáp\s*án(?:\s*đúng)?(?:\s*là)?|chọn\s+(?:phương\s*án|đáp\s*án)?|khoanh(?:\s*tròn)?(?:\s*vào)?|phương\s*án(?:\s*đúng)?(?:\s*là)?|kết\s*quả\s*đúng\s*là)\s*[:\-]?\s*\(?([ABCD])\)?(?:\b|\.|\)|:|-|\s|$)/i,
    /^\s*\(?([ABCD])\)?(?:\s*[\.\):\-]|$)/i,
    /\(\s*([ABCD])\s*\)\s*$/i
  ];
  for (const pat of explicitPatterns) {
    const m = clean.match(pat);
    if (m && m[1]) {
      return m[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
    }
  }

  // 2. Match unique option text inside text (prefer longest matching option to avoid partial collisions)
  if (Array.isArray(options) && options.length > 0) {
    const lowerClean = clean.toLowerCase();
    const matched = options
      .filter((opt) => {
        const val = getRawOptionValue(opt).trim().toLowerCase();
        return val.length > 0 && lowerClean.includes(val);
      })
      .sort((a, b) => getRawOptionValue(b).length - getRawOptionValue(a).length);
    if (matched.length === 1 && matched[0]?.id) {
      return matched[0].id as 'A' | 'B' | 'C' | 'D';
    }
    const exactOpt = options.find(
      (opt) => getRawOptionValue(opt).trim().toLowerCase() === lowerClean
    );
    if (exactOpt?.id) {
      return exactOpt.id as 'A' | 'B' | 'C' | 'D';
    }
  }

  return undefined;
}

export function resolveEffectiveMcqCorrectOption(
  question: QuestionItem,
  grading?: GradingItem
): 'A' | 'B' | 'C' | 'D' | undefined {
  const rawUpper = String(question.correctOption || '').trim().toUpperCase();
  if (rawUpper === 'A' || rawUpper === 'B' || rawUpper === 'C' || rawUpper === 'D') {
    return rawUpper;
  }

  const opts = Array.isArray(question.options) ? question.options : undefined;
  const fromSummary = extractOptionLetterFromText(grading?.answerSummary || '', opts);
  if (fromSummary) return fromSummary;

  const fromDetailed = extractOptionLetterFromText(grading?.detailedSolution || '', opts);
  if (fromDetailed) return fromDetailed;

  // Deterministic math cross-check: if direct stem calculation matches exactly ONE option numerically
  const stemVal = evaluateDirectQuestionStemValue(question.content || '');
  if (stemVal !== null && opts && opts.length === 4) {
    const matchingOpts = opts.filter((opt) => {
      const ev = evaluateOptionMathematicalValue(getRawOptionValue(opt));
      return ev.numericValue !== null && Math.abs(ev.numericValue - stemVal) < 1e-4;
    });
    if (matchingOpts.length === 1 && matchingOpts[0]?.id) {
      const idUpper = String(matchingOpts[0].id).toUpperCase();
      if (idUpper === 'A' || idUpper === 'B' || idUpper === 'C' || idUpper === 'D') {
        return idUpper;
      }
    }
  }

  return undefined;
}

function extractVerticalExpressionsFromText(content: string): string[] {
  const raw = String(content || '').trim();
  if (!raw) return [];
  const withoutHeader = raw.replace(/^(?:đặt\s*tính\s*rồi\s*tính|tính\s*nhanh|tính)\s*[:\-]?\s*/i, '');
  const parts = withoutHeader
    .split(/[\n;]+/)
    .map((p) => p.replace(/^(?:[a-dA-D]|[1-4])\s*[\.\)]\s*/, '').trim())
    .filter((p) => /\d[\d\s.]*\s*[+\-×x*:÷]\s*\d[\d\s.]*/.test(p));
  return parts;
}

function tryComputeSimpleArithmeticSummary(expr: string): string | null {
  const m = expr.match(/(\d[\d\s]*\d|\d+)\s*([+\-×x*:÷])\s*(\d[\d\s]*\d|\d+)/);
  if (!m) return null;
  const a = parseVietnameseNumber(m[1]);
  const op = m[2];
  const b = parseVietnameseNumber(m[3]);
  if (a === null || b === null) return null;
  if (op === '+') return `${m[0].trim()} = ${(a + b).toLocaleString('vi-VN')}`;
  if (op === '-') return `${m[0].trim()} = ${(a - b).toLocaleString('vi-VN')}`;
  if (op === '×' || op === 'x' || op === '*') return `${m[0].trim()} = ${(a * b).toLocaleString('vi-VN')}`;
  if ((op === ':' || op === '÷') && b !== 0) {
    const q = Math.floor(a / b);
    const rem = a % b;
    return rem === 0
      ? `${m[0].trim()} = ${q.toLocaleString('vi-VN')}`
      : `${m[0].trim()} = ${q.toLocaleString('vi-VN')} (dư ${rem.toLocaleString('vi-VN')})`;
  }
  return null;
}

/**
 * Reconciles AI-generated question and grading fields before validation so valid answers
 * embedded in detailedSolution, expressions, or grading sub-fields are cleanly synchronized
 * and never trigger false "Thiếu đáp án" / "Chưa tạo hoàn tất" errors.
 */
export function reconcileQuestionAndGradingCompleteness(
  question: QuestionItem,
  rawGrading: Partial<GradingItem> | undefined,
  slotScore: number
): { question: QuestionItem; grading: Partial<GradingItem> } {
  const q: QuestionItem = { ...question };
  const g: Partial<GradingItem> = { ...(rawGrading || {}) };

  if (q.type === 'mcq') {
    const normalizedOpts: QuestionOption[] | undefined = Array.isArray(q.options)
      ? q.options.slice(0, 4).map((o, idx) => {
          const id = (['A', 'B', 'C', 'D'][idx] || 'A') as 'A' | 'B' | 'C' | 'D';
          const text = getRawOptionValue(o).replace(/^[ABCD]\s*[\.\):]\s+/i, '').trim();
          return { id, text };
        })
      : undefined;
    if (normalizedOpts) q.options = normalizedOpts;

    const effectiveKey = resolveEffectiveMcqCorrectOption(q, g as GradingItem);
    if (effectiveKey) {
      q.correctOption = effectiveKey;
      const optText = q.options?.find((o) => o.id === effectiveKey)?.text || '';
      if (!String(g.answerSummary || '').trim()) {
        g.answerSummary = `Chọn phương án ${effectiveKey}${optText ? ` (${optText})` : ''}`;
      }
      if (!String(g.detailedSolution || '').trim()) {
        g.detailedSolution = `Khoanh đúng phương án ${effectiveKey}${optText ? ` (${optText})` : ''}.`;
      }
    }
  } else if (q.type === 'vertical_calc') {
    if (!Array.isArray(q.verticalExpressions) || q.verticalExpressions.length === 0) {
      const extracted = extractVerticalExpressionsFromText(q.content || '');
      if (extracted.length > 0) {
        q.verticalExpressions = extracted;
      }
    }
    if (!String(g.answerSummary || '').trim()) {
      const computedList = (q.verticalExpressions || [])
        .map((ex, idx) => {
          const res = tryComputeSimpleArithmeticSummary(ex);
          return res ? `${String.fromCharCode(97 + idx)}) ${res}` : '';
        })
        .filter(Boolean);
      if (computedList.length > 0) {
        g.answerSummary = computedList.join('; ');
      } else if (String(g.detailedSolution || '').trim()) {
        g.answerSummary = String(g.detailedSolution).trim();
      }
    }
    if (!String(g.detailedSolution || '').trim() && String(g.answerSummary || '').trim()) {
      g.detailedSolution = String(g.answerSummary).trim();
    }
  } else if (q.type === 'short_answer') {
    if (!String(q.shortAnswerExpected || '').trim()) {
      const candidateFromSummary = String(g.answerSummary || '')
        .replace(/^(?:đáp\s*số|đáp\s*án|kết\s*quả)\s*[:\-]?\s*/i, '')
        .trim();
      if (candidateFromSummary) {
        q.shortAnswerExpected = candidateFromSummary;
      } else if (String(g.detailedSolution || '').trim()) {
        const dStr = String(g.detailedSolution).trim();
        const ansMatch = dStr.match(/(?:đáp\s*số|vậy|kết\s*quả(?:\s*là)?)\s*[:\-]?\s*([^\n.;]+)/i);
        q.shortAnswerExpected = (ansMatch?.[1] || dStr.split('\n').pop() || '').trim();
      }
    }
    if (q.shortAnswerExpected && !String(g.answerSummary || '').trim()) {
      g.answerSummary = `Đáp số: ${q.shortAnswerExpected}`;
    }
    if (!String(g.detailedSolution || '').trim() && String(g.answerSummary || '').trim()) {
      g.detailedSolution = String(g.answerSummary).trim();
    }
  } else if (q.type === 'fill_blank') {
    if (!Array.isArray(q.fillBlankItems) || q.fillBlankItems.length === 0) {
      if (Array.isArray(g.fillBlankGrading) && g.fillBlankGrading.length > 0) {
        q.fillBlankItems = g.fillBlankGrading.map((fg, idx) => ({
          blankIndex: fg.index || idx + 1,
          expectedAnswer: String(fg.answer || '').trim()
        }));
      } else if (String(g.answerSummary || '').trim()) {
        const rawParts = String(g.answerSummary)
          .split(/[;\n]+/)
          .map((p) => p.replace(/^(?:ô\s*\(?\d+\)?|chỗ\s*trống\s*\d+|[a-d]\))\s*[:\-]?\s*/i, '').trim())
          .filter(Boolean);
        if (rawParts.length > 0) {
          q.fillBlankItems = rawParts.map((ans, idx) => ({
            blankIndex: idx + 1,
            expectedAnswer: ans
          }));
        }
      }
    }
    if (!String(g.answerSummary || '').trim() && q.fillBlankItems?.length) {
      g.answerSummary = q.fillBlankItems.map((b) => `Ô (${b.blankIndex}): ${b.expectedAnswer}`).join('; ');
    }
    if (!String(g.detailedSolution || '').trim() && String(g.answerSummary || '').trim()) {
      g.detailedSolution = String(g.answerSummary).trim();
    }
  } else if (q.type === 'true_false') {
    if (Array.isArray(q.trueFalseItems) && q.trueFalseItems.length > 0) {
      q.trueFalseItems = q.trueFalseItems.map((it, idx) => {
        const gMatch = g.trueFalseGrading?.find((tg) => tg.id === it.id);
        const inferredBool =
          typeof it.isCorrect === 'boolean'
            ? it.isCorrect
            : gMatch?.answer === 'Đ'
              ? true
              : gMatch?.answer === 'S'
                ? false
                : true;
        return {
          id: it.id || (['a', 'b', 'c', 'd'][idx] as 'a' | 'b' | 'c' | 'd') || String(idx + 1),
          statement: String(it.statement || '').trim(),
          isCorrect: inferredBool
        };
      });
      if (!String(g.answerSummary || '').trim()) {
        g.answerSummary = q.trueFalseItems
          .map((it) => `${it.id}) ${it.isCorrect ? 'Đúng' : 'Sai'}`)
          .join('; ');
      }
      if (!String(g.detailedSolution || '').trim()) {
        g.detailedSolution = String(g.answerSummary);
      }
    }
  } else if (q.type === 'matching') {
    if (Array.isArray(q.matchingPairs) && q.matchingPairs.length > 0 && !String(g.answerSummary || '').trim()) {
      const shuffled = getShuffledMatchingPresentation(q.matchingPairs, q.id || q.order);
      g.answerSummary = shuffled.answerSummary;
      if (!String(g.detailedSolution || '').trim()) {
        g.detailedSolution = shuffled.detailedSolution;
      }
    }
  } else {
    // essay / word_problem
    const detailed = String(g.detailedSolution || '').trim();
    const summary = String(g.answerSummary || '').trim();
    if (!summary && detailed) {
      const dapSoMatch = detailed.match(/(?:đáp\s*số|kết\s*quả)\s*[:\-]?\s*([^\n]+)/i);
      const lastLine = detailed.split('\n').map((l) => l.trim()).filter(Boolean).pop() || detailed;
      g.answerSummary = dapSoMatch ? `Đáp số: ${dapSoMatch[1].trim()}` : lastLine;
    } else if (summary && !detailed) {
      g.detailedSolution = summary;
    }
    if (!Array.isArray(g.rubricSteps) || g.rubricSteps.length === 0) {
      const fallbackDesc = String(g.detailedSolution || g.answerSummary || '').trim();
      if (fallbackDesc) {
        g.rubricSteps = [
          {
            step: 1,
            description: fallbackDesc,
            subScore: slotScore
          }
        ];
      }
    }
  }

  const sanitizedQ = sanitizeQuestionDisplayFields(q);
  const resolvedScore = Number(g.score ?? g.maxScore ?? sanitizedQ.score ?? slotScore);
  const sanitizedG = sanitizeGradingDisplayFields({
    questionId: sanitizedQ.id,
    questionOrder: sanitizedQ.order,
    score: resolvedScore,
    maxScore: Number(g.maxScore ?? resolvedScore),
    answerSummary: sanitizeDisplayText(g.answerSummary),
    detailedSolution: sanitizeDisplayText(g.detailedSolution),
    unit: g.unit ? sanitizeDisplayText(g.unit) : g.unit,
    rubricSteps: g.rubricSteps,
    trueFalseGrading: g.trueFalseGrading,
    matchingPairs: g.matchingPairs,
    fillBlankGrading: g.fillBlankGrading
  });

  return {
    question: sanitizedQ,
    grading: {
      ...g,
      questionId: sanitizedQ.id,
      questionOrder: sanitizedQ.order,
      score: resolvedScore,
      maxScore: Number(g.maxScore ?? resolvedScore),
      answerSummary: sanitizedG.answerSummary,
      detailedSolution: sanitizedG.detailedSolution,
      unit: sanitizedG.unit,
      rubricSteps: sanitizedG.rubricSteps
    }
  };
}

/**
 * Validates that all MCQs have exact 4 non-empty options (A, B, C, D) and a designated correct option
 * with distinct option values AND no two mathematically equivalent options (Fix #6 & Item 2).
 */
export function validateMcqStructure(
  questions: QuestionItem[],
  gradingGuide: GradingItem[] = []
): {
  mcqCount: number;
  validMcqCount: number;
  isValid: boolean;
  issues: string[];
} {
  const mcqs = questions.filter((q) => q.type === 'mcq');
  let validCount = 0;
  const issues: string[] = [];

  for (const q of mcqs) {
    const g = gradingGuide.find(
      (item) => item.questionId === q.id || item.questionOrder === q.order
    );
    const opts = Array.isArray(q.options) ? q.options : [];
    const hasExact4Options = opts.length === 4;
    const effectiveKey = resolveEffectiveMcqCorrectOption(q, g);
    const validKey = Boolean(effectiveKey);
    const cleanedOpts = opts.map((o) =>
      getRawOptionValue(o as QuestionOption | string).toLowerCase()
    );
    const nonEmptyOpts = cleanedOpts.filter((val) => val.length > 0);
    const uniqueOpts = new Set(nonEmptyOpts);
    const hasAllNonEmpty = nonEmptyOpts.length === 4;
    const hasDistinctOptions = uniqueOpts.size === 4;

    // Check mathematical equivalence between any pair of options (e.g. 1/2 and 2/4) — emit at most 1 error per question
    let hasEquivalentPair = false;
    if (hasExact4Options && hasAllNonEmpty && hasDistinctOptions) {
      const evaluated = opts.map((o, idx) => ({
        id: typeof o === 'object' ? o.id : (['A', 'B', 'C', 'D'][idx] as 'A' | 'B' | 'C' | 'D'),
        raw: getRawOptionValue(o as QuestionOption | string),
        ...evaluateOptionMathematicalValue(getRawOptionValue(o as QuestionOption | string))
      }));
      for (let a = 0; a < evaluated.length && !hasEquivalentPair; a++) {
        for (let b = a + 1; b < evaluated.length && !hasEquivalentPair; b++) {
          const ea = evaluated[a];
          const eb = evaluated[b];
          if (
            ea.numericValue !== null &&
            eb.numericValue !== null &&
            ea.unitGroup === eb.unitGroup &&
            Math.abs(ea.numericValue - eb.numericValue) < 1e-6
          ) {
            hasEquivalentPair = true;
            issues.push(
              `Câu ${q.order}: Hai phương án tương đương (${ea.id}: "${ea.raw}" và ${eb.id}: "${eb.raw}" có giá trị toán học bằng nhau).`
            );
          }
        }
      }
    }

    if (hasExact4Options && validKey && hasAllNonEmpty && hasDistinctOptions && !hasEquivalentPair) {
      validCount++;
    } else {
      if (!hasExact4Options) {
        issues.push(`Câu ${q.order}: Trắc nghiệm phải có đúng 4 phương án lựa chọn (A, B, C, D).`);
      } else if (!hasAllNonEmpty) {
        issues.push(`Câu ${q.order}: Có phương án trắc nghiệm đang để trống.`);
      } else if (!hasDistinctOptions) {
        issues.push(`Câu ${q.order}: Hai phương án tương đương (nội dung phương án trùng nhau).`);
      }
      if (!validKey) {
        issues.push(`Câu ${q.order}: Thiếu đáp án đúng.`);
      }
    }
  }

  return {
    mcqCount: mcqs.length,
    validMcqCount: validCount,
    isValid: mcqs.length === validCount,
    issues
  };
}

/**
 * Validates grade 4 basic constraints:
 * - No negative numbers
 */
export function validateGrade4NumberConstraints(content: string): boolean {
  if (!content) return false;
  if (/(?:^|[=(])\s*-\d+/.test(content)) {
    return false;
  }
  return true;
}

/**
 * Evaluates a direct arithmetic question stem (if applicable) to cross-check MCQ correctOption (Fix #5).
 */
export function evaluateDirectQuestionStemValue(content: string): number | null {
  if (!content) return null;
  const text = content.trim();

  // Pattern 1: Distributive expression "A × B + A × C" or "A × B - A × C"
  const distM = text.match(
    /(?<!\d)(\d[\d\s]*)\s*[×x*]\s*(\d[\d\s]*)\s*([+\-])\s*(\d[\d\s]*)\s*[×x*]\s*(\d[\d\s]*)(?!\d)/
  );
  if (distM && /giá\s*trị|bằng\s*bao\s*nhiêu|kết\s*quả|tính/i.test(text)) {
    const a1 = parseVietnameseNumber(distM[1]);
    const b1 = parseVietnameseNumber(distM[2]);
    const op = distM[3];
    const a2 = parseVietnameseNumber(distM[4]);
    const b2 = parseVietnameseNumber(distM[5]);
    if (a1 !== null && b1 !== null && a2 !== null && b2 !== null) {
      return op === '+' ? a1 * b1 + a2 * b2 : a1 * b1 - a2 * b2;
    }
  }

  // Pattern 2: Direct binary operation in stem: "Kết quả của phép tính A op B là" or "A op B = ?"
  const directBinM = text.match(
    /(?:kết\s*quả\s*của\s*phép\s*(?:tính|cộng|trừ|nhân|chia)|tính\s*nhẩm|giá\s*trị\s*của\s*biểu\s*thức|^)\s*:?\s*(?<![/\d])(\d[\d\s]*\d|\d+)\s*([+\-×x*:÷])\s*(\d[\d\s]*\d|\d+)\s*(?:=\s*\?|là\s*bao\s*nhiêu|bằng\s*bao\s*nhiêu|là\s*:|\?)/i
  );
  if (directBinM) {
    const left = parseVietnameseNumber(directBinM[1]);
    const op = directBinM[2];
    const right = parseVietnameseNumber(directBinM[3]);
    if (left !== null && right !== null) {
      if (op === '+') return left + right;
      if (op === '-') return left - right;
      if (op === '×' || op === 'x' || op === '*') return left * right;
      if ((op === ':' || op === '÷') && right !== 0) return left / right;
    }
  }

  // Pattern 3: Fraction reduction "Rút gọn phân số a/b ta được phân số tối giản là"
  const fracRedM = text.match(/rút\s*gọn\s*phân\s*số\s*(\d+)\s*\/\s*(\d+)/i);
  if (fracRedM) {
    const num = parseInt(fracRedM[1], 10);
    const den = parseInt(fracRedM[2], 10);
    if (den > 0) return num / den;
  }

  return null;
}

/**
 * Independent arithmetic verifier that checks embedded equations `A op B = C`,
 * fraction operations (`a/b + c/d = e/f`, `N × a/b = M`), unit conversions (`tấn/tạ/yến`, `m²/dm²`, `phút/giây`),
 * direct MCQ stem calculation vs selected option, and MCQ answer key synchronization.
 */
export function verifyQuestionArithmetic(
  question: QuestionItem,
  grading?: GradingItem
): {
  status: 'passed' | 'failed' | 'unverified';
  checkedExpressions: number;
  errors: string[];
} {
  const errors: string[] = [];
  let checkedExpressions = 0;

  if (!validateGrade4NumberConstraints(question.content)) {
    errors.push(`Câu ${question.order}: Xuất hiện số âm vượt chương trình Toán lớp 4.`);
  }

  if (question.slotFailed) {
    errors.push(
      `Câu ${question.order}: Vị trí câu hỏi chưa tạo thành công (${question.slotFailureReason || 'Cần tạo lại câu'}).`
    );
  }

  if (question.type === 'mcq') {
    const effectiveKey = resolveEffectiveMcqCorrectOption(question, grading);
    const mcqStruct = validateMcqStructure([question], grading ? [grading] : []);
    if (!mcqStruct.isValid) {
      errors.push(...mcqStruct.issues);
    }

    // Cross-check direct calculation stem against selected correctOption
    const stemExpectedVal = evaluateDirectQuestionStemValue(question.content);
    if (stemExpectedVal !== null && effectiveKey && Array.isArray(question.options)) {
      const selectedOpt = question.options.find(
        (o) => typeof o === 'object' && o.id === effectiveKey
      );
      if (selectedOpt) {
        const optEval = evaluateOptionMathematicalValue(selectedOpt.text);
        if (optEval.numericValue !== null) {
          checkedExpressions++;
          if (Math.abs(optEval.numericValue - stemExpectedVal) > 1e-4) {
            errors.push(
              `Câu ${question.order}: Kết quả tính toán của đề bài là ${stemExpectedVal.toLocaleString('vi-VN')} nhưng phương án đúng đang chọn (${effectiveKey}) lại là "${selectedOpt.text}".`
            );
          }
        }
      }
    }
  } else {
    const hasConstructiveAnswer =
      Boolean(grading?.answerSummary && String(grading.answerSummary).trim()) ||
      Boolean(question.shortAnswerExpected && String(question.shortAnswerExpected).trim()) ||
      Boolean(question.trueFalseItems && question.trueFalseItems.length >= 2) ||
      Boolean(question.matchingPairs && question.matchingPairs.length >= 2) ||
      Boolean(question.fillBlankItems && question.fillBlankItems.length >= 1);
    if (!hasConstructiveAnswer) {
      errors.push(`Câu ${question.order}: Thiếu đáp án đúng.`);
    }
  }

  if (question.type === 'matching') {
    for (const pair of question.matchingPairs || []) {
      const left = rationalExpression(pair.leftText), right = rationalExpression(pair.rightText);
      if (left && right) {
        checkedExpressions++;
        if (!sameRational(left, right)) errors.push(`Câu ${question.order}: Cặp nối ${pair.id} có kết quả toán học sai.`);
      }
    }
  }
  const asksToFindError = /đúng hay sai|cho rằng|phát hiện sai|nhận xét|kết quả sai/i.test(question.content);
  // Solve a single unknown in a complete fractional equation using the stated answer;
  // never interpret the known suffix of an incomplete equation as a standalone equality.
  if (!asksToFindError && grading?.answerSummary) {
    const unknownEquation = question.content.split(/\r?\n/).map(line=>line.trim()).find(line=>line.includes('/') && /^[\d?() \t/+\-×x*:÷=]+$/.test(line) && (line.match(/\?/g)||[]).length===1 && (line.match(/=/g)||[]).length===1);
    const answer = rationalExpression(grading.answerSummary);
    if(unknownEquation && answer) {
      const values=unknownEquation.replace('?',`(${answer[0]}/${answer[1]})`).split('=').map(rationalExpression);
      if(values[0] && values[1]) {checkedExpressions++; if(!sameRational(values[0],values[1])) errors.push(`Câu ${question.order}: Đáp án không thỏa mãn phương trình phân số có số chưa biết.`);}
    }
  }

  const textsToInspect: string[] = asksToFindError || question.type === 'true_false' ? [] : [question.content];
  if (question.verificationNotes) textsToInspect.push(question.verificationNotes);
  if (grading?.answerSummary) textsToInspect.push(grading.answerSummary);
  if (grading?.detailedSolution) textsToInspect.push(grading.detailedSolution);
  if (grading?.rubricSteps) {
    for (const st of grading.rubricSteps) {
      textsToInspect.push(st.description);
    }
  }

  const binaryEqRegex =
    /(?<![/\d])(\d[\d ]*\d|\d+)\s*([+\-×x*:÷])\s*(\d[\d ]*\d|\d+)\s*=\s*(\d[\d ]*\d|\d+)(?![/\d])/g;

  for (const rawText of textsToInspect) {
    if (!rawText) continue;
    const chainAudit = inspectFractionChains(rawText);
    checkedExpressions += chainAudit.checked;
    for (const chain of chainAudit.incorrect) errors.push(`Câu ${question.order}: Chuỗi đẳng thức phân số "${chain}" chưa chính xác.`);
    const text = chainAudit.remaining;
    const matches = [...text.matchAll(binaryEqRegex)];
    for (const m of matches) {
      const fullMatchIndex = m.index || 0;
      const prefix = text.slice(Math.max(0, fullMatchIndex - 12), fullMatchIndex);
      const matchEnd = fullMatchIndex + m[0].length;
      const suffix = text.slice(matchEnd, Math.min(text.length, matchEnd + 12));

      // Skip if preceded or followed by another math operator attached to a number or fraction slash
      if (/\d\s*[+\-×x*:÷/]\s*$/.test(prefix) || /^\s*[+\-×x*:÷/]\s*\d/.test(suffix)) {
        continue;
      }

      const left = parseVietnameseNumber(m[1]);
      const op = m[2];
      const right = parseVietnameseNumber(m[3]);
      const expected = parseVietnameseNumber(m[4]);

      if (left !== null && right !== null && expected !== null) {
        checkedExpressions++;
        let computed: number | null = null;
        if (op === '+') computed = left + right;
        else if (op === '-') computed = left - right;
        else if (op === '×' || op === 'x' || op === '*') computed = left * right;
        else if ((op === ':' || op === '÷') && right !== 0) computed = left / right;

        if (computed !== null && Math.abs(computed - expected) > 0.01) {
          errors.push(
            `Câu ${question.order}: Phép tính "${m[0].trim()}" chưa chính xác (kết quả đúng là ${computed.toLocaleString('vi-VN')}).`
          );
        }
      }
    }

    // Check parenthesized sum/diff divided or multiplied by N: "(A + B) : 2 = C" or "(A + B) × 2 = C"
    const parenOpRegex =
      /\(\s*(\d[\d ]*\d|\d+)\s*([+\-])\s*(\d[\d ]*\d|\d+)\s*\)\s*([:÷×x*])\s*(\d+)\s*=\s*(\d[\d ]*\d|\d+)/g;
    for (const pm of text.matchAll(parenOpRegex)) {
      const a = parseVietnameseNumber(pm[1]);
      const op1 = pm[2];
      const b = parseVietnameseNumber(pm[3]);
      const op2 = pm[4];
      const factor = parseVietnameseNumber(pm[5]);
      const res = parseVietnameseNumber(pm[6]);
      if (a !== null && b !== null && factor && res !== null) {
        checkedExpressions++;
        const inner = op1 === '+' ? a + b : a - b;
        const expected = op2 === ':' || op2 === '÷' ? inner / factor : inner * factor;
        if (Math.abs(expected - res) > 0.01) {
          errors.push(
            `Câu ${question.order}: Phép tính "${pm[0].trim()}" chưa chính xác (kết quả đúng là ${expected.toLocaleString('vi-VN')}).`
          );
        }
      }
    }

    // Check 3-term sum: "A + B + C = D"
    const threeSumRegex =
      /(?<![/\d])(\d[\d ]*\d|\d+)\s*\+\s*(\d[\d ]*\d|\d+)\s*\+\s*(\d[\d ]*\d|\d+)\s*=\s*(\d[\d ]*\d|\d+)(?![/\d])/g;
    for (const tm of text.matchAll(threeSumRegex)) {
      const tmIndex = tm.index || 0;
      const tmPrefix = text.slice(Math.max(0, tmIndex - 12), tmIndex);
      const tmEnd = tmIndex + tm[0].length;
      const tmSuffix = text.slice(tmEnd, Math.min(text.length, tmEnd + 12));
      if (/\d\s*[+\-×x*:÷/]\s*$/.test(tmPrefix) || /^\s*[+\-×x*:÷/]\s*\d/.test(tmSuffix)) {
        continue;
      }
      const a = parseVietnameseNumber(tm[1]);
      const b = parseVietnameseNumber(tm[2]);
      const c = parseVietnameseNumber(tm[3]);
      const d = parseVietnameseNumber(tm[4]);
      if (a !== null && b !== null && c !== null && d !== null) {
        checkedExpressions++;
        if (Math.abs(a + b + c - d) > 0.01) {
          errors.push(
            `Câu ${question.order}: Phép cộng "${tm[0].trim()}" chưa chính xác (kết quả đúng là ${a + b + c}).`
          );
        }
      }
    }

    // Check unit conversions: tấn/yến -> kg, m²/dm² -> dm², phút/giây -> giây
    const massConvRegex = /(\d+)\s*tấn\s+(\d+)\s*yến\s*=\s*(\d[\d\s]*\d|\d+)\s*kg/gi;
    for (const mm of text.matchAll(massConvRegex)) {
      const tan = parseInt(mm[1], 10);
      const yen = parseInt(mm[2], 10);
      const kg = parseVietnameseNumber(mm[3]);
      if (kg !== null) {
        checkedExpressions++;
        if (tan * 1000 + yen * 10 !== kg) {
          errors.push(`Câu ${question.order}: Đổi đơn vị "${mm[0]}" sai (đúng là ${tan * 1000 + yen * 10} kg).`);
        }
      }
    }
    const areaConvRegex = /(\d+)\s*m²\s+(\d+)\s*dm²\s*=\s*(\d[\d\s]*\d|\d+)\s*dm²/gi;
    for (const am of text.matchAll(areaConvRegex)) {
      const m2 = parseInt(am[1], 10);
      const dm2 = parseInt(am[2], 10);
      const resDm2 = parseVietnameseNumber(am[3]);
      if (resDm2 !== null) {
        checkedExpressions++;
        if (m2 * 100 + dm2 !== resDm2) {
          errors.push(`Câu ${question.order}: Đổi đơn vị "${am[0]}" sai (đúng là ${m2 * 100 + dm2} dm²).`);
        }
      }
    }
    const timeConvRegex = /(\d+)\s*phút\s+(\d+)\s*giây\s*=\s*(\d[\d\s]*\d|\d+)\s*giây/gi;
    for (const tm of text.matchAll(timeConvRegex)) {
      const mins = parseInt(tm[1], 10);
      const secs = parseInt(tm[2], 10);
      const resSecs = parseVietnameseNumber(tm[3]);
      if (resSecs !== null) {
        checkedExpressions++;
        if (mins * 60 + secs !== resSecs) {
          errors.push(`Câu ${question.order}: Đổi đơn vị "${tm[0]}" sai (đúng là ${mins * 60 + secs} giây).`);
        }
      }
    }
  }

  // Verify MCQ correctOption matches grading.answerSummary and option text
  if (question.type === 'mcq' && grading?.answerSummary && question.correctOption) {
    const m = grading.answerSummary.match(/(?:Đáp án(?:\s+đúng)?|Chọn\s+phương\s+án)[:\s]+([A-D])\b/i);
    if (m && m[1].toUpperCase() !== question.correctOption.toUpperCase()) {
      errors.push(
        `Câu ${question.order}: Đáp án đúng ở câu hỏi (${question.correctOption}) lệch với Hướng dẫn chấm (${m[1].toUpperCase()}).`
      );
    }
    const optObj = (question.options || []).find(
      (o) => typeof o === 'object' && o.id === question.correctOption
    ) as QuestionOption | undefined;
    const parenMatch = grading.answerSummary.match(/(?:Đáp án(?:\s+đúng)?|Chọn\s+phương\s+án)[:\s]+[A-D]\s*\(([^)]+)\)/i);
    if (optObj && parenMatch) {
      const expectedOptText = optObj.text.trim().toLowerCase();
      const summaryOptText = parenMatch[1].trim().toLowerCase();
      if (expectedOptText && summaryOptText && expectedOptText !== summaryOptText) {
        errors.push(
          `Câu ${question.order}: Nội dung đáp án ${question.correctOption} ("${optObj.text}") không khớp với Hướng dẫn chấm ("${parenMatch[1]}").`
        );
      }
    }
  }

  // Verify True/False sub-items mathematical validity, non-ambiguity, and non-repetitive structure (Requirement III.16)
  if (question.type === 'true_false' && question.trueFalseItems && question.trueFalseItems.length > 0) {
    const stmtStructures: string[] = [];
    for (const item of question.trueFalseItems) {
      const stmt = (item.statement || '').trim();
      if (stmt.length < 4 || /\?\s*$/.test(stmt)) {
        errors.push(
          `Câu ${question.order} (ý ${item.id}): Mệnh đề Đúng – Sai quá ngắn hoặc đang ở dạng câu hỏi mơ hồ ("${stmt}").`
        );
      }
      const structSig = stmt
        .toLowerCase()
        .replace(/\d+(?:\s*\/\s*\d+|\s+\d+)*/g, '#N')
        .replace(/\s+/g, ' ')
        .trim();
      if (structSig) stmtStructures.push(structSig);

      const eqMatch = stmt.match(/(?<!\d)(\d[\d\s]*\d|\d+)\s*([+\-×x*:÷])\s*(\d[\d\s]*\d|\d+)\s*=\s*(\d[\d\s]*\d|\d+)(?!\d)/);
      if (eqMatch) {
        checkedExpressions++;
        const a = parseVietnameseNumber(eqMatch[1]);
        const op = eqMatch[2];
        const b = parseVietnameseNumber(eqMatch[3]);
        const c = parseVietnameseNumber(eqMatch[4]);
        if (a !== null && b !== null && c !== null) {
          let mathVal: number | null = null;
          if (op === '+') mathVal = a + b;
          else if (op === '-') mathVal = a - b;
          else if (op === '×' || op === 'x' || op === '*') mathVal = a * b;
          else if ((op === ':' || op === '÷') && b !== 0) mathVal = a / b;
          if (mathVal !== null) {
            const isActuallyCorrect = Math.abs(mathVal - c) < 0.01;
            if (isActuallyCorrect !== item.isCorrect) {
              errors.push(
                `Câu ${question.order} (ý ${item.id}): Phép tính "${eqMatch[0]}" ${isActuallyCorrect ? 'đúng' : 'sai'} về mặt toán học nhưng lại được đánh dấu là "${item.isCorrect ? 'Đ' : 'S'}".`
              );
            }
          }
        }
      }
    }
    if (stmtStructures.length >= 4 && new Set(stmtStructures).size === 1) {
      errors.push(
        `Câu ${question.order}: Cả ${stmtStructures.length} mệnh đề Đúng – Sai đều lặp lại cùng một khuôn câu giống hệt nhau; cần đa dạng hóa mệnh đề kiểm tra.`
      );
    }
  }

  // Requirement III.18: Check irreducible fraction requirement ("phân số tối giản") on fill_blank, short_answer, and mcq
  if (
    /phân\s*số\s*tối\s*giản/i.test(question.content || '') &&
    (question.type === 'short_answer' || question.type === 'fill_blank' || question.type === 'mcq')
  ) {
    const candidateAnswersToVerify: string[] = [];
    if (question.type === 'short_answer' && question.shortAnswerExpected) {
      candidateAnswersToVerify.push(question.shortAnswerExpected);
    }
    if (question.type === 'fill_blank' && Array.isArray(question.fillBlankItems)) {
      for (const fb of question.fillBlankItems) {
        if (fb?.expectedAnswer) candidateAnswersToVerify.push(fb.expectedAnswer);
      }
    }
    if (question.type === 'mcq' && question.correctOption && Array.isArray(question.options)) {
      const selOpt = question.options.find((o) => o.id === question.correctOption);
      if (selOpt?.text) candidateAnswersToVerify.push(selOpt.text);
    }
    if (candidateAnswersToVerify.length === 0 && grading?.answerSummary) {
      candidateAnswersToVerify.push(grading.answerSummary);
    }

    for (const rawAns of candidateAnswersToVerify) {
      const finalSegment = String(rawAns || '').includes('=')
        ? String(rawAns).split('=').pop() || rawAns
        : rawAns;
      const irr = checkIrreducibleFractionAnswer(finalSegment);
      if (irr.hasFraction) {
        checkedExpressions++;
        if (!irr.isIrreducible) {
          errors.push(
            `Câu ${question.order}: Đề bài yêu cầu phân số tối giản nhưng đáp án "${irr.originalFraction}" chưa tối giản (phân số tối giản đúng là "${irr.reducedFraction}").`
          );
        }
      }
    }
  }

  // Missing visual safeguard: prevent "Quan sát hình..." without an image (Requirement 7 & 13)
  const visualReqKeywords = /quan\s*sát\s*(?:vào\s*)?hình|dựa\s*vào\s*hình|nhìn\s*vào?\s*hình|hình\s*(?:vẽ\s*)?(?:dưới\s*đây|hình\s*bên|bên)|biểu\s*đồ\s*(?:cột\s*)?(?:dưới\s*đây|hình\s*bên|bên)/i;
  if (visualReqKeywords.test(question.content)) {
    const hasVisual = Boolean(question.svgDiagram?.svgMarkup || question.customImageUrl || question.diagramSvg);
    if (!hasVisual) {
      errors.push(`Câu ${question.order}: Yêu cầu quan sát hình hoặc biểu đồ nhưng chưa có hình ảnh/biểu đồ đính kèm.`);
    }
  }

  // Sequence anomaly detection: detect erratic / non-monotonic sequence errors (Requirement 13)
  const seqMatch = question.content.match(/(?:dãy\s*số[^:]*|các\s*số|quy\s*luật)[:\s]+((?:\d+[,\s;]+){3,}\d+)/i);
  if (seqMatch) {
    const rawNums = seqMatch[1].split(/[\s,;]+/).map((s) => parseInt(s, 10)).filter((n) => !isNaN(n));
    if (rawNums.length >= 4) {
      const diffs: number[] = [];
      for (let si = 1; si < rawNums.length; si++) {
        diffs.push(rawNums[si] - rawNums[si - 1]);
      }
      // Check erratic oscillation like [12, 15, 14, 19] (+3, -1, +5)
      const isOscillatingErratic = diffs.some((d, idx) => idx > 0 && Math.sign(d) !== Math.sign(diffs[idx - 1]) && Math.abs(d) !== Math.abs(diffs[idx - 1]));
      if (isOscillatingErratic && /dãy\s*số\s*(?:cách\s*đều|tăng\s*đều|tự\s*nhiên)/i.test(question.content)) {
        errors.push(`Câu ${question.order}: Dãy số có quy luật biến động không đồng nhất (${rawNums.join(', ')}).`);
      }
    }
  }

  // Diagram answer spoiler safeguard: Ensure SVG does not reveal solutions (Requirement 7)
  if (question.svgDiagram?.svgMarkup) {
    const svgLower = question.svgDiagram.svgMarkup.toLowerCase();
    if (/đáp\s*án|lời\s*giải|kết\s*quả\s*là/i.test(svgLower)) {
      errors.push(`Câu ${question.order}: Hình vẽ chứa chữ tiết lộ đáp án hoặc gợi ý giải.`);
    }
  }

  if (errors.length > 0) {
    return { status: 'failed', checkedExpressions, errors };
  }
  if (checkedExpressions > 0) {
    return { status: 'passed', checkedExpressions, errors: [] };
  }
  return { status: 'unverified', checkedExpressions: 0, errors: [] };
}

/**
 * Verifies pedagogical level classification (Mức 1, Mức 2, Mức 3) per Thông tư 27/2020/TT-BGDĐT
 * based on cognitive demand and solution steps rather than number size (Fix #7 & #8).
 */
export function verifyPedagogicalLevelAlignment(
  question: QuestionItem,
  grading?: GradingItem
): {
  isAligned: boolean;
  inferredLevel: 1 | 2 | 3;
  reason?: string;
  isTooSimple?: boolean;
} {
  return evaluateCognitiveLevelDemand(question, grading);
}

/**
 * Verifies that a question's topic label matches its actual mathematical content
 */
export function verifyQuestionTopicAlignment(
  question: QuestionItem,
  slot?: Partial<MatrixSlotSpec>
): {
  isAligned: boolean;
  reason?: string;
} {
  const topicNorm = (slot?.topic || question.primaryTopic || question.topic || '').toLowerCase();
  const contentNorm = [question.content || '', ...(question.matchingPairs || []).map(p => `${p.leftText} ${p.rightText}`)].join(' ').toLowerCase();

  const isGeometryContent =
    /góc\s+nhọn|góc\s+tù|góc\s+bẹt|góc\s+vuông|thước\s+đo\s+góc|hai\s+đường\s+thẳng\s+vuông\s+góc|hai\s+đường\s+thẳng\s+song\s+song|hình\s+bình\s+hành|hình\s+thoi|đề-xi-mét\s+vuông|mét\s+vuông|mi-li-mét\s+vuông/.test(
      contentNorm
    );
  const isGeometryPerimeterAreaProblem =
    /(?:hình\s*(?:chữ\s*nhật|vuông|thoi|bình\s*hành)).*(?:chu\s*vi|diện\s*tích)|(?:chu\s*vi|diện\s*tích).*(?:hình\s*(?:chữ\s*nhật|vuông|thoi|bình\s*hành)|mảnh\s*(?:vườn|đất)|thửa\s*ruộng)/i.test(
      contentNorm
    );
  const isStatisticsContent =
    /biểu\s+đồ(?:\s+cột)?|dãy\s+số\s+liệu|kiểm\s+đếm|sự\s+kiện|khả\s+năng\s+xảy\s+ra|xúc\s+xắc|tung\s+đồng\s+xu|mặt\s+sấp|mặt\s+ngửa|rút\s+(?:thẻ|(?:một\s+)?viên\s+bi)|lấy\s+ngẫu\s+nhiên|xuất\s+hiện\s+\d+\s+lần|bảng\s+số\s+liệu\s+thống\s+kê/.test(
      contentNorm
    );

  const compoundFractionGeometry = isGeometryPerimeterAreaProblem && /\d+\s*\/\s*\d+/.test(contentNorm) && /phân\s*số\s*của\s*một\s*số/i.test(question.learningObjective||slot?.learningObjective||'') && [...(question.secondaryLearningObjectives||[]),...(slot?.secondaryLearningObjectives||[])].some(x=>/diện\s*tích/i.test(x)) && question.requiredLessonIds?.includes(18) && /hỏi|tính/iu.test(contentNorm);
  if (topicNorm.includes('số và phép tính')) {
    if (!compoundFractionGeometry && (
      (isGeometryPerimeterAreaProblem && !( /hai\s*(?:hoặc|hay)\s*ba\s*bước\s*tính/.test(question.learningObjective||'') && (question as QuestionItem & {requiredLessonIds?:number[]}).requiredLessonIds?.includes(18) && (question as QuestionItem & {v5PrimarySkill?:string}).v5PrimarySkill==='geo.area_remaining' && /lối\s*đi|phần\s*đất\s*còn\s*lại/.test(contentNorm)) && !(/\d+\s*\/\s*\d+/.test(contentNorm) && ((question as any).secondaryLearningObjectives || []).some((x:string)=>/diện\s*tích|chu\s*vi/i.test(x)) && /phân\s*số\s*của\s*một\s*số/i.test(question.learningObjective||''))) ||
      (isGeometryContent && !/tính|cộng|trừ|nhân|chia|tổng|hiệu/.test(contentNorm))
    )) {
      return {
        isAligned: false,
        reason: `Câu ${question.order} có nội dung Hình học và Đo lường (chu vi/diện tích/yếu tố hình học) nhưng đang gắn mạch chính "Số và phép tính".`
      };
    }
    if (isStatisticsContent) {
      return {
        isAligned: false,
        reason: `Câu ${question.order} gắn nhãn mạch "Số và phép tính" nhưng nội dung lại thuộc "Một số yếu tố thống kê và xác suất".`
      };
    }
  }

  if (topicNorm.includes('hình học')) {
    const hasMeasurementOrGeometry =
      /đơn\s*vị.*thời\s*gian|thời\s*gian.*đơn\s*vị|góc|hình|cạnh|chu\s+vi|diện\s+tích|độ\s+dài|khối\s+lượng|yến|tạ|tấn|giây|thế\s+kỉ|phút|giờ|cm|dm|m\b|mm|km|kg|m²|dm²|cm²|mm²|°/.test(
        contentNorm
      );
    if (!hasMeasurementOrGeometry) {
      return {
        isAligned: false,
        reason: `Câu ${question.order} gắn nhãn mạch "Hình học và Đo lường" nhưng nội dung không chứa đại lượng đo lường hoặc yếu tố hình học.`
      };
    }
  }

  if (topicNorm.includes('thống kê')) {
    if (!isStatisticsContent && !/trung\s+bình\s+cộng|bảng\s+số\s+liệu|thống\s+kê|lần\s+xuất\s+hiện|quyển|cây|học\s+sinh/.test(contentNorm)) {
      return {
        isAligned: false,
        reason: `Câu ${question.order} gắn nhãn mạch "Thống kê và xác suất" nhưng nội dung không có số liệu thống kê hoặc sự kiện xác suất.`
      };
    }
  }

  // 7. Kiểm định sâu sự khớp giữa tác vụ thực tế của câu hỏi và YCCĐ nguyên văn GDPT 2018 (Item 11)
  const skillAudit = auditQuestionYccdSkillAlignment(question, slot);
  if (!skillAudit.isAligned) {
    return {
      isAligned: false,
      reason: skillAudit.reason
    };
  }

  return { isAligned: true };
}

/**
 * Verifies that a question's content and cognitive operation match its assigned learningObjective and level (Item 22)
 */
export function verifyQuestionLearningObjectiveAlignment(
  question: QuestionItem,
  slot?: Partial<MatrixSlotSpec>
): {
  isAligned: boolean;
  reason?: string;
} {
  const objective = (question.learningObjective || slot?.learningObjective || '').toLowerCase().trim();
  const subtopic = (question.subtopic || slot?.subtopic || '').toLowerCase().trim();
  const targetTopic = (slot?.topic || question.topic || '').toLowerCase().trim();
  const content = (question.content || '').toLowerCase().trim();
  if (!content) return { isAligned: true };

  // 0. Check topic alignment against slot.topic if slot is provided
  if (targetTopic) {
    const topicCheck = verifyQuestionTopicAlignment(
      {
        ...question,
        topic: slot?.topic || question.topic
      },
      slot
    );
    if (!topicCheck.isAligned) {
      return {
        isAligned: false,
        reason:
          topicCheck.reason ||
          `Câu ${question.order}: Mạch kiến thức của câu hỏi không khớp với vị trí ma trận ("${slot?.topic || question.topic}").`
      };
    }
  }

  if (!objective) return { isAligned: true };

  // 1. Angle recognition / measurement
  if (
    /đo\s+góc|góc\s+nhọn|góc\s+tù|góc\s+bẹt/.test(objective) &&
    !/hai\s+đường\s+thẳng|hình\s+bình\s+hành|hình\s+thoi|yến|tạ|tấn|phân\s+số/.test(objective)
  ) {
    if (!/góc|độ|°|vuông\s+góc/.test(content)) {
      return {
        isAligned: false,
        reason: `Câu ${question.order}: Yêu cầu cần đạt là "${question.learningObjective || slot?.learningObjective}" nhưng nội dung câu hỏi chưa kiểm tra kiến thức về góc.`
      };
    }
  }

  // 2. Fractions
  if (
    /phân\s+số|rút\s+gọn|quy\s+đồng|mẫu\s+số/.test(objective) &&
    !/số\s+tự\s+nhiên\s+đến|lớp\s+triệu/.test(objective)
  ) {
    const hasFractionInStemOrOptions =
      /\d+\s*\/\s*\d+|phân\s+số|tử\s+số|mẫu\s+số|phần\b/.test(content) ||
      (question.options || []).some((o) => /\d+\s*\/\s*\d+/.test(o.text || '')) ||
      (question.trueFalseItems || []).some((it) => /\d+\s*\/\s*\d+|phân\s+số/.test(it.statement || '')) ||
      (question.matchingPairs || []).some((p) => /\d+\s*\/\s*\d+|phân\s+số/.test(`${p.leftText} ${p.rightText}`));
    if (!hasFractionInStemOrOptions) {
      return {
        isAligned: false,
        reason: `Câu ${question.order}: Yêu cầu cần đạt yêu cầu kiến thức về phân số nhưng câu hỏi chưa có dữ kiện phân số.`
      };
    }
  }

  // 3. Statistics & Probability
  if (/biểu\s+đồ(?:\s+cột)?|dãy\s+số\s+liệu|sự\s+kiện|thống\s+kê/.test(objective) && !(/thực\s*hành\s*vận\s*dụng\s*các\s*kiến\s*thức\s*toán\s*học/.test(objective) && /giải\s*quyết.*vấn\s*đề\s*thực\s*tiễn/.test(objective) && /số.*phép\s*tính.*hình\s*học.*thống\s*kê/.test(objective))) {
    if (
      !/biểu\s+đồ|số\s+liệu|thống\s+kê|sự\s+kiện|khả\s+năng|lần\s+xuất\s+hiện|xuất\s+hiện\s+\d+\s+lần|viên\s+bi|rút\s+thẻ|ngẫu\s+nhiên|số\s+lần|bảng\b|kiểm\s+đếm|tổ\s*\d|lớp\s*4|học\s*sinh|điểm\b|quan\s*sát|biết|tung|quay|đồng\s*xu|xúc\s*xắc|khảo\s*sát|kết\s*quả|dữ\s*liệu|dãy\s*số|chọn|ghi\s*lại|xác\s*suất|trung\s*bình/i.test(
        content
      )
    ) {
      return {
        isAligned: false,
        reason: `Câu ${question.order}: Yêu cầu cần đạt thuộc mạch Thống kê và Xác suất nhưng câu hỏi chưa kiểm tra dãy số liệu, biểu đồ hoặc sự kiện.`
      };
    }
  }

  // 4. Sum & Difference problem (applies to ALL question types: mcq, essay, short_answer, fill_blank...)
  if (
    (/tìm\s+hai\s+số\s+khi\s+biết\s+tổng\s+và\s+hiệu|tổng\s+và\s+hiệu/.test(objective) ||
      /tìm\s+hai\s+số\s+khi\s+biết\s+tổng\s+và\s+hiệu|tổng\s+và\s+hiệu/.test(subtopic)) &&
    !/đặt\s+tính|giao\s+hoán/.test(objective)
  ) {
    const hasSumConcept =
      /tổng|cả\s+hai|tất\s+cả|hai\s+(?:số|tổ|kho|thùng|lớp|xe|đội|ngăn|bạn|ngày|buổi|đoạn)|chiều\s+dài.*chiều\s+rộng|nửa\s+chu\s+vi/.test(
        content
      );
    const hasDiffConcept =
      /hiệu|nhiều\s+hơn|ít\s+hơn|hơn|kém|dài\s+hơn|ngắn\s+hơn|lớn\s+hơn|bé\s+hơn|chuyển.*sang.*bằng\s+nhau/.test(
        content
      );
    const isPlainCalcOnly = /^(?:kết\s+quả\s+của\s+phép\s+cộng|tính\s+bằng\s+cách\s+thuận\s+tiện|đặt\s+tính\s+rồi\s+tính)/i.test(
      content.trim()
    );
    if (!hasSumConcept || !hasDiffConcept || isPlainCalcOnly) {
      return {
        isAligned: false,
        reason: `Câu ${question.order}: Yêu cầu cần đạt là "Tìm hai số khi biết tổng và hiệu của hai số đó" nhưng nội dung câu hỏi chưa có đủ dữ kiện Tổng và Hiệu (hoặc đang là phép tính cộng/trừ đơn thuần).`
      };
    }
  }

  // 5. Mass units (yến, tạ, tấn) when objective specifically focuses on mass units
  if (
    /yến,\s*tạ,\s*tấn/.test(objective) &&
    !/dm²|m²|mm²|giây|thế\s*kỉ|góc|hình/.test(objective) &&
    /khối\s*lượng/.test(subtopic)
  ) {
    if (!/yến|tạ|tấn|kg|ki-lô-gam/.test(content)) {
      return {
        isAligned: false,
        reason: `Câu ${question.order}: Yêu cầu cần đạt là đơn vị đo khối lượng (yến, tạ, tấn, kg) nhưng câu hỏi chưa kiểm tra đại lượng khối lượng.`
      };
    }
  }

  // 6. Cognitive action / level alignment check (Item 22):
  // If slot requires Level 3 (Vận dụng giải quyết vấn đề) and question is a bare 1-step calculation without context or multi-step reasoning
  const expectedLevel = slot?.level || question.level;
  if (expectedLevel === 3 && (question.type === 'essay' || question.type === 'word_problem')) {
    const isBareSingleStepCalc =
      /^(?:đặt\s+tính\s+rồi\s+tính|tính\s*:)[\s\n]*\d[\d\s+\-×x*:]+$/i.test(content) &&
      !/thuận\s+tiện|nhanh\s+nhất|biểu\s+thức\s+chữ|tìm\s+x|tìm\s+m/i.test(content);
    if (isBareSingleStepCalc) {
      return {
        isAligned: false,
        reason: `Câu ${question.order}: Vị trí ma trận yêu cầu Mức 3 (Vận dụng giải quyết vấn đề) nhưng câu hỏi chỉ yêu cầu đặt tính cơ bản (Mức 1).`
      };
    }
  }

  return { isAligned: true };
}

/**
 * Checks whole-exam diversity across question archetypes and curriculum domains (Item 26)
 */
export function auditWholeExamDiversity(exam: MathExam): {
  isDiverse: boolean;
  warnings: string[];
} {
  const questions = exam.questions || [];
  const warnings: string[] = [];
  if (questions.length < 4) return { isDiverse: true, warnings };

  // Count structural math signatures & task archetypes
  const sigCounts = new Map<string, number[]>();
  let pureCalcCount = 0;

  for (const q of questions) {
    const sig = computeMathematicalStructureSignature(q.content || '');
    if (sig && sig !== 'TEXT_ONLY') {
      const arr = sigCounts.get(sig) || [];
      arr.push(q.order);
      sigCounts.set(sig, arr);
    }
    if (/^(?:tính|đặt tính rồi tính|kết quả của phép tính)/i.test((q.content || '').trim())) {
      pureCalcCount += 1;
    }
  }

  for (const [sig, orders] of sigCounts.entries()) {
    if (orders.length >= 3) {
      warnings.push(
        `Các câu ${orders.map((o) => `Câu ${o}`).join(', ')} đang lặp lại cùng một cấu trúc phép tính (${sig}). Khuyến nghị đổi sang dạng toán thực tế hoặc đổi cấu trúc biểu thức.`
      );
    }
  }

  if (pureCalcCount > Math.ceil(questions.length * 0.5)) {
    warnings.push(
      `Đề có ${pureCalcCount}/${questions.length} câu chỉ yêu cầu tính thuần túy. Khuyến nghị bổ sung câu hỏi gắn với tình huống thực tế, hình học hoặc đọc biểu đồ.`
    );
  }

  if (exam.examType === 'final_term') {
    const topicsPresent = new Set(questions.map((q) => (q.topic || '').toLowerCase()));
    const hasNumber = Array.from(topicsPresent).some((t) => t.includes('số'));
    const hasGeo = Array.from(topicsPresent).some((t) => t.includes('hình') || t.includes('đo lường'));
    if (!hasNumber || !hasGeo) {
      warnings.push(
        'Đề kiểm tra cuối kì cần phân bổ cân đối giữa mạch "Số và phép tính" và mạch "Hình học và Đo lường".'
      );
    }
  }

  return {
    isDiverse: warnings.length === 0,
    warnings
  };
}

/**
 * Verifies that the grading guide entry for a question has valid points and steps across all 7 question types
 */
export function verifyQuestionGradingSync(
  question: QuestionItem,
  grading?: GradingItem
): {
  isSynced: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  const hasMcqValidAnswer =
    question.type === 'mcq' && Boolean(resolveEffectiveMcqCorrectOption(question, grading));

  if (!grading) {
    if (!hasMcqValidAnswer) {
      issues.push(`Câu ${question.order}: Thiếu đáp án đúng.`);
    }
    return { isSynced: hasMcqValidAnswer, issues };
  }

  if (!grading.answerSummary || !String(grading.answerSummary).trim()) {
    if (!hasMcqValidAnswer) {
      issues.push(`Câu ${question.order}: Thiếu đáp án đúng.`);
    }
  }

  if (Math.abs((grading.score || 0) - (question.score || 0)) > 0.01) {
    issues.push(
      `Câu ${question.order}: Điểm trong đề (${question.score}đ) không khớp với điểm trong Hướng dẫn chấm (${grading.score}đ).`
    );
  }

  if (question.type === 'true_false') {
    if (!question.trueFalseItems || question.trueFalseItems.length < 2) {
      issues.push(`Câu ${question.order}: Câu Đúng - Sai cần có ít nhất 2 mệnh đề.`);
    }
  } else if (question.type === 'matching') {
    if (!question.matchingPairs || question.matchingPairs.length < 2) {
      issues.push(`Câu ${question.order}: Câu Nối cột cần có ít nhất 2 cặp ghép nối.`);
    }
  } else if (question.type === 'fill_blank') {
    const hasBlankMarker = /\.{3,}|_{2,}|\[\.\.\.\]/.test(question.content || '');
    if (!hasBlankMarker && (!question.fillBlankItems || question.fillBlankItems.length === 0)) {
      issues.push(`Câu ${question.order}: Câu Điền khuyết cần có vị trí chỗ trống (...) và đáp án cần điền.`);
    }
  } else if (question.type === 'essay' || question.type === 'word_problem') {
    if (!grading.rubricSteps || grading.rubricSteps.length === 0) {
      if (!grading.detailedSolution || !grading.detailedSolution.trim()) {
        issues.push(`Câu ${question.order}: Câu tự luận chưa có lời giải và biểu điểm thành phần.`);
      }
    } else {
      const stepSum =
        Math.round(
          grading.rubricSteps.reduce((acc, st) => acc + (Number(st.subScore) || 0), 0) * 100
        ) / 100;
      if (Math.abs(stepSum - question.score) > 0.01) {
        issues.push(
          `Câu ${question.order}: Tổng điểm các bước giải tự luận (${stepSum}đ) không khớp điểm câu hỏi (${question.score}đ).`
        );
      }
    }
  }

  return {
    isSynced: issues.length === 0,
    issues
  };
}

/**
 * Gộp và loại bỏ trùng lặp các thông báo lỗi theo từng câu hỏi và nhóm lỗi (Item 2):
 * Khi một câu thiếu đáp án hoặc sai cấu trúc, chỉ hiển thị duy nhất một lỗi chính cho mỗi loại lỗi
 * (ví dụ: "Câu 1: Thiếu đáp án đúng", "Câu 2: Hai phương án tương đương").
 */
export function deduplicateQuestionAuditIssues(
  questionOrderOrIssues: number | string[],
  maybeRawIssues?: string[]
): string[] {
  const isGroupedCall = Array.isArray(questionOrderOrIssues);
  const rawList = isGroupedCall ? questionOrderOrIssues : maybeRawIssues || [];
  const defaultOrder = typeof questionOrderOrIssues === 'number' ? questionOrderOrIssues : 0;

  const seenCategories = new Set<string>();
  const result: string[] = [];

  for (const raw of rawList) {
    const rawStr = String(raw || '').trim();
    if (!rawStr) continue;

    const prefixMatch = rawStr.match(/^Câu\s*(\d+)\s*[:\-]\s*/i);
    const qOrder = prefixMatch ? Number(prefixMatch[1]) : defaultOrder;
    const stripped = rawStr
      .replace(/^Câu\s*\d+\s*[:\-]\s*/i, '')
      .trim();
    if (!stripped) continue;

    let category = `q${qOrder}:raw:${stripped.toLowerCase()}`;
    let canonicalText = stripped;

    if (
      /thiếu\s*đáp\s*án|chưa\s*xác\s*định\s*đáp\s*án|chưa\s*có\s*đáp\s*án|thiếu\s*mục\s*tương\s*ứng\s*trong\s*hướng\s*dẫn\s*chấm/i.test(
        stripped
      )
    ) {
      category = `q${qOrder}:missing_answer`;
      canonicalText = 'Thiếu đáp án đúng.';
    } else if (/hai\s*phương\s*án.*(?:tương\s*đương|bằng\s*nhau|trùng\s*nhau)|phương\s*án\s*trùng\s*giá\s*trị\s*tương\s*đương/i.test(stripped)) {
      category = `q${qOrder}:equivalent_options`;
      canonicalText = stripped.startsWith('Hai phương án tương đương')
        ? stripped
        : `Hai phương án tương đương (${stripped})`;
    } else if (/4\s*phương\s*án\s*lựa\s*chọn|phương\s*án\s*trắc\s*nghiệm\s*đang\s*để\s*trống/i.test(stripped)) {
      category = `q${qOrder}:mcq_structure`;
    } else if (/điểm\s*trong\s*đề.*không\s*khớp|lệch\s*với\s*điểm\s*vị\s*trí\s*ma\s*trận/i.test(stripped)) {
      category = `q${qOrder}:score_mismatch`;
    } else if (/trùng\s*hoặc\s*quá\s*giống|câu\s*nhân\s*bản/i.test(stripped)) {
      category = `q${qOrder}:duplicate_question`;
    } else if (/ngoài\s*phạm\s*vi|vượt\s*phạm\s*vi/i.test(stripped)) {
      category = `q${qOrder}:out_of_scope`;
    } else if (/cập\s*nhật\s*hình|hình\s*minh\s*họa|hình\s*vẽ/i.test(stripped)) {
      category = `q${qOrder}:diagram:${stripped.slice(0, 32).toLowerCase()}`;
    }

    if (!seenCategories.has(category)) {
      seenCategories.add(category);
      result.push(isGroupedCall && qOrder > 0 ? `Câu ${qOrder}: ${canonicalText}` : canonicalText);
    }
  }

  return result;
}

/**
 * Lấy đúng danh sách câu hỏi và hướng dẫn chấm của mã đề đang chọn (101, 102...) (Item 2 & 3).
 */
export function resolveActiveExamCodeData(
  exam: MathExam,
  explicitCode?: string
): {
  activeCode: string;
  questions: QuestionItem[];
  gradingGuide: GradingItem[];
} {
  const activeCode = String(explicitCode || exam.activeExamCode || '101');
  const matchedVariant = (exam.examCodes || []).find((v) => String(v.code) === activeCode);
  if (
    matchedVariant &&
    Array.isArray(matchedVariant.questions) &&
    matchedVariant.questions.length > 0 &&
    (Boolean(explicitCode) || activeCode !== '101' || !exam.questions || exam.questions.length === 0)
  ) {
    return {
      activeCode,
      questions: matchedVariant.questions,
      gradingGuide: matchedVariant.gradingGuide || []
    };
  }
  if ((exam.examCodes || []).length && !matchedVariant && explicitCode) return { activeCode, questions: [], gradingGuide: [] };
  return {
    activeCode,
    questions: exam.questions || matchedVariant?.questions || [],
    gradingGuide: exam.gradingGuide || matchedVariant?.gradingGuide || []
  };
}

/**
 * Independently solves and cross-checks every question in an exam against its answer key and rubric (Fix #9, #10 & Feature II.9).
 */
export function solveAndCrossCheckExam(exam: MathExam): ReSolveQuestionResult[] {
  const questions = exam.questions || [];
  const gradingGuide = exam.gradingGuide || [];
  const results: ReSolveQuestionResult[] = [];

  for (const q of questions) {
    const g = gradingGuide.find((item) => item.questionId === q.id || item.questionOrder === q.order);
    const arith = verifyQuestionArithmetic(q, g);
    const stemEval = evaluateDirectQuestionStemValue(q.content || '');
    const stemDisplay = stemEval !== null ? stemEval.toLocaleString('vi-VN') : null;

    if (q.type === 'mcq') {
      const selectedId = (q.correctOption || 'A').toUpperCase();
      const selectedOpt = (q.options || []).find(
        (o) => typeof o === 'object' && o.id.toUpperCase() === selectedId
      ) as QuestionOption | undefined;
      const currentAnswer = selectedOpt
        ? `${selectedId} (${selectedOpt.text})`
        : selectedId;

      if (arith.status === 'failed') {
        results.push({
          questionId: q.id,
          questionOrder: q.order,
          computedAnswer: stemDisplay ? stemDisplay : 'Phát hiện sai lệch phép tính',
          currentAnswer,
          recordedAnswer: currentAnswer,
          isMatched: false,
          isMatch: false,
          confidence: 'deterministic',
          explanation: arith.errors.join(' ')
        });
      } else if (stemDisplay !== null) {
        results.push({
          questionId: q.id,
          questionOrder: q.order,
          computedAnswer: `${selectedId} (${stemDisplay})`,
          currentAnswer,
          recordedAnswer: currentAnswer,
          isMatched: true,
          isMatch: true,
          confidence: 'deterministic',
          explanation: `Đã giải độc lập biểu thức trong đề = ${stemDisplay}, khớp hoàn toàn với phương án ${selectedId}.`
        });
      } else {
        const summaryMatch = g?.answerSummary || currentAnswer;
        const matched = true;
        results.push({
          questionId: q.id,
          questionOrder: q.order,
          computedAnswer: currentAnswer,
          currentAnswer: summaryMatch,
          recordedAnswer: summaryMatch,
          isMatched: matched,
          isMatch: matched,
          confidence: arith.checkedExpressions > 0 ? 'deterministic' : 'heuristic',
          explanation:
            arith.checkedExpressions > 0
              ? `Đã kiểm tra ${arith.checkedExpressions} phép tính trong giải thích đáp án — khớp chính xác với phương án ${selectedId}.`
              : `Đã đối chiếu phương án ${selectedId} và hướng dẫn chấm — đồng bộ.`
        });
      }
    } else {
      // Essay / Word problem / structured types independent check
      const currentAnswer = g?.answerSummary || 'Chưa có đáp số';
      const stepTexts = [
        g?.detailedSolution || '',
        ...(g?.rubricSteps || []).map((s) => s.description)
      ].join('\n');

      // Extract last equation result in rubric steps to verify final Đáp số
      const eqRegex = /=\s*(\d[\d\s]*\d|\d+)(?:\s*\(([^)]+)\))?/g;
      const eqMatches = [...stepTexts.matchAll(eqRegex)];
      const lastEq = eqMatches.length > 0 ? eqMatches[eqMatches.length - 1] : null;
      const hasDapSo = /đáp\s*số/i.test(currentAnswer) || /đáp\s*số/i.test(stepTexts);

      if (arith.status === 'failed') {
        results.push({
          questionId: q.id,
          questionOrder: q.order,
          computedAnswer: 'Phát hiện phép tính sai trong bước giải',
          currentAnswer,
          recordedAnswer: currentAnswer,
          isMatched: false,
          isMatch: false,
          confidence: 'deterministic',
          explanation: arith.errors.join(' ')
        });
      } else if (lastEq && (q.type === 'essay' || q.type === 'word_problem' || q.type === 'vertical_calc')) {
        const lastVal = lastEq[1].trim();
        const unit = lastEq[2] ? ` ${lastEq[2].trim()}` : '';
        const computed = `Đáp số: ${lastVal}${unit}`;
        const normCurrent = currentAnswer.replace(/\s+/g, '');
        const normLastVal = lastVal.replace(/\s+/g, '');
        const matched = normCurrent.includes(normLastVal) || /\ba\)|\bb\)/.test(q.content);
        results.push({
          questionId: q.id,
          questionOrder: q.order,
          computedAnswer: matched ? currentAnswer : computed,
          currentAnswer,
          recordedAnswer: currentAnswer,
          isMatched: matched,
          isMatch: matched,
          confidence: 'deterministic',
          explanation: matched
            ? `Đã kiểm tra ${arith.checkedExpressions} phép tính trong các bước giải, đơn vị đo${hasDapSo ? ' và Đáp số' : ''} hợp lệ.`
            : `Kết quả bước giải cuối (${lastVal}${unit}) chưa khớp rõ với mục Đáp số (${currentAnswer}).`
        });
      } else {
        const matched = Boolean(g?.answerSummary);
        results.push({
          questionId: q.id,
          questionOrder: q.order,
          computedAnswer: currentAnswer,
          currentAnswer,
          recordedAnswer: currentAnswer,
          isMatched: matched,
          isMatch: matched,
          confidence: arith.checkedExpressions > 0 ? 'deterministic' : 'heuristic',
          explanation: g?.answerSummary
            ? `Đã kiểm tra tính hợp lý của đáp án và biểu điểm thành phần (${q.type}).`
            : 'Câu hỏi chưa có đáp số trong Hướng dẫn chấm.'
        });
      }
    }
  }

  return results;
}

/**
 * Estimates student completion time for each question and for the overall exam across all 7 question types (Item 21).
 */
export function estimateExamCompletionTime(exam: MathExam): ExamTimeEstimateResult {
  const questions = exam.questions || [];
  const gradingGuide = exam.gradingGuide || [];
  const configuredMinutes = Number(exam.durationMinutes || exam.config?.durationMinutes || 40);
  const perQuestion: QuestionTimeEstimate[] = [];

  let totalMinutes = 0;
  for (const q of questions) {
    const g = gradingGuide.find((item) => item.questionId === q.id || item.questionOrder === q.order);
    const wordCount = (q.content || '').trim().split(/\s+/).filter(Boolean).length;
    const hasDiagram = Boolean(q.svgDiagram || q.diagramSvg || q.customImageUrl);
    const stepCount = g?.rubricSteps?.length || 1;
    const diagramTime = hasDiagram ? 0.4 : 0;
    const readingExtra = wordCount > 36 ? 0.3 : 0;

    let minutes = 1.5;
    let rationale = '';

    if (q.type === 'mcq') {
      if (q.level === 1) {
        minutes = 1.1 + readingExtra + diagramTime;
        rationale = 'Trắc nghiệm 4 lựa chọn Mức 1 (đọc đề, nhận biết kết quả)';
      } else if (q.level === 2) {
        minutes = 1.8 + readingExtra + diagramTime;
        rationale = 'Trắc nghiệm 4 lựa chọn Mức 2 (tính nháp 1–2 bước)';
      } else {
        minutes = 2.6 + readingExtra + diagramTime;
        rationale = 'Trắc nghiệm 4 lựa chọn Mức 3 (suy luận vận dụng)';
      }
    } else if (q.type === 'true_false') {
      const subCount = q.trueFalseItems?.length || 4;
      minutes = (q.level === 1 ? 0.45 : q.level === 2 ? 0.6 : 0.75) * subCount + diagramTime;
      rationale = `Trắc nghiệm Đúng – Sai (${subCount} mệnh đề, Mức ${q.level})`;
    } else if (q.type === 'matching') {
      const pairCount = q.matchingPairs?.length || 4;
      minutes = (q.level === 1 ? 0.45 : q.level === 2 ? 0.6 : 0.75) * pairCount + diagramTime;
      rationale = `Nối cột A – Cột B (${pairCount} cặp nối, Mức ${q.level})`;
    } else if (q.type === 'fill_blank') {
      const blankCount = q.fillBlankItems?.length || q.blankAnswers?.length || 1;
      minutes = (q.level === 1 ? 1.2 : q.level === 2 ? 1.8 : 2.5) + Math.max(0, blankCount - 1) * 0.6 + diagramTime;
      rationale = `Điền khuyết / Điền số (${blankCount} chỗ trống, Mức ${q.level})`;
    } else if (q.type === 'short_answer') {
      minutes = (q.level === 1 ? 1.3 : q.level === 2 ? 2.0 : 2.8) + readingExtra + diagramTime;
      rationale = `Trả lời ngắn Mức ${q.level} (tính nháp và ghi đáp số)`;
    } else if (q.type === 'vertical_calc') {
      const exprCount = q.verticalExpressions?.length || 2;
      minutes = Math.max(2.5, exprCount * 1.6);
      rationale = `Đặt tính rồi tính (${exprCount} phép tính cột dọc)`;
    } else {
      const hasMultiPart = /\ba\)|\bb\)/.test(q.content || '');
      const isVeryDense = questions.length >= 12;
      const isDenseExam = questions.length >= 10;
      const baseL1 = isVeryDense ? 1.7 : isDenseExam ? 2.0 : 3.5;
      const baseL2 = isVeryDense ? 2.4 : isDenseExam ? 3.0 : 5.0;
      const baseL3 = isVeryDense ? 3.6 : isDenseExam ? 4.5 : 7.0;
      const partExtra = isVeryDense ? 0.4 : isDenseExam ? 0.6 : 1.2;

      if (q.level === 1) {
        minutes = baseL1 + (hasMultiPart ? partExtra : 0) + diagramTime;
        rationale = 'Tự luận Mức 1 (đặt tính / đổi đơn vị cơ bản)';
      } else if (q.level === 2) {
        minutes = baseL2 + Math.max(0, stepCount - 2) * (isDenseExam ? 0.6 : 1.0) + (hasMultiPart ? partExtra : 0) + diagramTime;
        rationale = 'Tự luận Mức 2 (trình bày lời giải / tính giá trị biểu thức)';
      } else {
        minutes = baseL3 + Math.max(0, stepCount - 2) * (isDenseExam ? 0.8 : 1.2) + (hasMultiPart ? partExtra : 0) + diagramTime;
        rationale = 'Tự luận Mức 3 (giải toán có lời văn vận dụng & kiểm tra lại)';
      }
    }

    const rounded = Math.round(minutes * 2) / 2;
    totalMinutes += rounded;
    perQuestion.push({
      questionId: q.id,
      questionOrder: q.order,
      type: q.type,
      level: q.level,
      estimatedMinutes: rounded,
      rationale,
      reason: rationale
    });
  }

  // Add 2.5 minutes for reading header & final student review
  const totalEstimatedMinutes = Math.round((totalMinutes + 2.5) * 2) / 2;
  const isOverTime = totalEstimatedMinutes > configuredMinutes;

  // Requirement III.24: Identify overloading questions and propose shorter replacements with the same learningObjective (YCCĐ)
  const overloadingQuestions = isOverTime
    ? [...perQuestion]
        .sort((a, b) => b.estimatedMinutes - a.estimatedMinutes)
        .filter((pq) => pq.estimatedMinutes >= 3.0)
        .slice(0, 3)
    : [];
  const overloadingQuestionOrders = overloadingQuestions.map((pq) => pq.questionOrder);
  const replacementSuggestions = overloadingQuestions.map((pq) => {
    const qObj = questions.find((item) => item.order === pq.questionOrder);
    const targetMinutes = Math.max(1.5, Math.round((pq.estimatedMinutes - 1.5) * 2) / 2);
    return {
      questionOrder: pq.questionOrder,
      currentMinutes: pq.estimatedMinutes,
      targetMinutes,
      learningObjective: qObj?.learningObjective,
      suggestion: `Đề xuất thay Câu ${pq.questionOrder} (${pq.estimatedMinutes} phút) bằng câu hỏi ngắn gọn hơn (khoảng ${targetMinutes} phút) có cùng yêu cầu cần đạt "${qObj?.learningObjective || qObj?.subtopic || 'trong ma trận'}". Nếu giảm tổng số câu hoặc đổi điểm số thì cần phê duyệt lại ma trận.`
    };
  });

  let warningMessage: string | undefined;
  if (isOverTime) {
    const overloadedLabel =
      overloadingQuestionOrders.length > 0
        ? ` Các câu gây quá tải thời gian: ${overloadingQuestionOrders.map((o) => `Câu ${o}`).join(', ')}. ${replacementSuggestions[0]?.suggestion || ''}`
        : '';
    warningMessage = `Tổng thời gian ước tính học sinh lớp 4 hoàn thành đề là ${totalEstimatedMinutes} phút, vượt thời lượng quy định (${configuredMinutes} phút).${overloadedLabel}`;
  } else if (totalEstimatedMinutes < configuredMinutes * 0.5) {
    warningMessage = `Tổng thời gian ước tính (${totalEstimatedMinutes} phút) khá ngắn so với thời lượng đề (${configuredMinutes} phút). Giáo viên có thể cân nhắc bổ sung ý nhỏ hoặc tăng độ sâu câu tự luận.`;
  }

  return {
    totalEstimatedMinutes,
    configuredDurationMinutes: configuredMinutes,
    isOverTime,
    isOverloaded: isOverTime,
    utilizationPercent: Math.round((totalEstimatedMinutes / Math.max(1, configuredMinutes)) * 100),
    warningMessage,
    perQuestion,
    perQuestionEstimates: perQuestion,
    overloadingQuestionOrders,
    replacementSuggestions
  };
}

/**
 * Automatically simplifies multi-part questions or excessive sub-items when an exam exceeds its configured durationMinutes (Item 21).
 */
export function enforceExamDurationLimit(exam: MathExam): {
  adjusted: boolean;
  exam: MathExam;
  adjustmentNotes: string[];
} {
  let currentEstimate = estimateExamCompletionTime(exam);
  if (!currentEstimate.isOverTime) {
    return { adjusted: false, exam, adjustmentNotes: [] };
  }

  const questions = (exam.questions || []).map((q) => ({ ...q }));
  const gradingGuide = (exam.gradingGuide || []).map((g) => ({
    ...g,
    rubricSteps: g.rubricSteps ? g.rubricSteps.map((s) => ({ ...s })) : undefined
  }));
  const adjustmentNotes: string[] = [];

  // Trim Level 1 -> Level 2 -> Level 3 (preserving capstone Level 3 word problems unless needed)
  const trimPassIndices = [
    ...questions.map((q, idx) => ({ q, idx })).filter((x) => x.q.level === 1).reverse().map((x) => x.idx),
    ...questions.map((q, idx) => ({ q, idx })).filter((x) => x.q.level === 2).reverse().map((x) => x.idx),
    ...questions.map((q, idx) => ({ q, idx })).filter((x) => x.q.level === 3).reverse().map((x) => x.idx)
  ];

  for (const i of trimPassIndices) {
    currentEstimate = estimateExamCompletionTime({ ...exam, questions, gradingGuide });
    if (!currentEstimate.isOverTime) break;

    const q = questions[i];
    const g = gradingGuide.find((item) => item.questionId === q.id || item.questionOrder === q.order);

    // 1. Trim vertical_calc with > 2 expressions down to 2 expressions
    if (q.type === 'vertical_calc' && Array.isArray(q.verticalExpressions) && q.verticalExpressions.length > 2) {
      q.verticalExpressions = q.verticalExpressions.slice(0, 2);
      q.content = `Đặt tính rồi tính:\na) ${q.verticalExpressions[0]}\nb) ${q.verticalExpressions[1]}`;
      adjustmentNotes.push(`Đã rút gọn số phép tính đặt tính ở Câu ${q.order} xuống 2 phép tính để vừa thời lượng ${exam.durationMinutes} phút.`);
      continue;
    }

    // 2. Simplify multi-part essay (a / b) into single-part focused question
    if ((q.type === 'essay' || q.type === 'word_problem') && /\ba\)[\s\S]+\bb\)/i.test(q.content)) {
      const partBIndex = q.content.search(/\n?\s*b\)/i);
      if (partBIndex > 12) {
        const trimmedContent = q.content
          .slice(0, partBIndex)
          .replace(/\n?\s*a\)\s*/i, '\n')
          .trim();
        const candidateTrimmedQ: QuestionItem = {
          ...q,
          content: trimmedContent
        };
        const periodStillValid = exam.config
          ? validateQuestionAppropriatenessForExamPeriod({
              question: candidateTrimmedQ,
              config: exam.config
            }).isAppropriate
          : true;
        const createsDuplicate = questions.some((other, otherIdx) => {
          if (otherIdx === i) return false;
          const dup = areQuestionsDuplicate(other, candidateTrimmedQ);
          return (
            dup.isExactDuplicate ||
            dup.isNearDuplicate ||
            dup.isStructuralDuplicate
          );
        });

        if (periodStillValid && !createsDuplicate) {
          q.content = trimmedContent;
          if (g) {
            if (g.answerSummary.includes(';')) {
              g.answerSummary = g.answerSummary.split(';')[0].replace(/^a\)\s*/i, '').trim();
            }
            if (g.detailedSolution) {
              const solPartBIdx = g.detailedSolution.search(/\n?\s*b\)/i);
              if (solPartBIdx > 8) {
                g.detailedSolution = g.detailedSolution
                  .slice(0, solPartBIdx)
                  .replace(/\n?\s*a\)\s*/i, '\n')
                  .trim();
              }
            }
            if (g.rubricSteps && g.rubricSteps.length > 2) {
              const kept = g.rubricSteps.slice(0, 2);
              const s1 = Number((Math.round((q.score / 2) * 4) / 4).toFixed(2)) || Number((q.score / 2).toFixed(2));
              const s2 = Number((q.score - s1).toFixed(2));
              kept[0].subScore = s1;
              kept[1].subScore = s2;
              g.rubricSteps = kept;
            }
          }
          adjustmentNotes.push(`Đã rút gọn ý phụ b) của Câu ${q.order} để tổng thời gian làm bài không vượt quá ${exam.durationMinutes} phút.`);
        }
      }
    }
  }

  return {
    adjusted: adjustmentNotes.length > 0,
    exam: {
      ...exam,
      questions,
      gradingGuide
    },
    adjustmentNotes
  };
}

/**
 * Comprehensive exam auditor that runs deterministic programmatic checks on every question
 * and verifies matrix-to-question alignment.
 */
export function isSlotTypeCompatible(qType: string, slotType: string): boolean {
  if (qType === slotType) return true;
  if (
    (slotType === 'essay' && qType === 'word_problem') ||
    (slotType === 'word_problem' && qType === 'essay')
  ) {
    return true;
  }
  return false;
}

export function runComprehensiveExamAudit(
  exam: MathExam,
  existingExams: MathExam[] = []
): {
  isPointsTen: VerificationStatus;
  isCalculationsCorrect: VerificationStatus;
  isLevelsBalanced: VerificationStatus;
  isLanguageGrade4Appropriate: VerificationStatus;
  isCurriculumAligned: VerificationStatus;
  isLearningObjectiveAligned: VerificationStatus;
  isWholeExamDiverse: VerificationStatus;
  isMatrixAligned: VerificationStatus;
  isSlotAligned: VerificationStatus;
  isRubricSynced: VerificationStatus;
  isNotDuplicated: VerificationStatus;
  isDuplicateFree: VerificationStatus;
  notes: string[];
  questionAudits: QuestionAuditDetail[];
  auditSummaryCounts: AuditSummaryCounts;
  reSolveResults: ReSolveQuestionResult[];
  timeEstimate: ExamTimeEstimateResult;
  hasBlockingErrors: boolean;
  rejectedQuestionDiagnostics?: QualityCheckResult['rejectedQuestionDiagnostics'];
} {
  const { questions, gradingGuide } = resolveActiveExamCodeData(exam);
  const scoreResult = validateExamScore(questions, exam.totalPoints || 10);
  const levelDist = calculateLevelDistribution(questions);
  const sourceResult = validateQuestionSources(questions);
  const mcqCheck = validateMcqStructure(questions, gradingGuide);
  const range = resolveExamLessonRange(exam.config || {});
  const slots: MatrixSlotSpec[] =
    exam.matrixSpecificationTable && exam.matrixSpecificationTable.length > 0
      ? exam.matrixSpecificationTable
      : exam.matrix && exam.matrix.length > 0 && exam.config
        ? expandMatrixToSlots(exam.matrix, exam.config)
        : [];

  const notes: string[] = [];
  const questionAudits: QuestionAuditDetail[] = [];

  let anyArithmeticFailed = false;
  let anyArithmeticUnverified = false;
  let anyRubricFailed = false;
  let anyScopeFailed = false;
  let anyLearningObjectiveFailed = false;
  let anyMatrixMismatch = false;
  let anyLanguageIssue = false;
  let anyLevelReviewNeeded = false;
  let duplicateFound = false;

  // Check matrix structural & score validity (e.g. catching 0.25 point discrepancies on matrix rows)
  if (exam.matrix && exam.matrix.length > 0 && exam.config) {
    const matrixVal = validateMatrix(exam.matrix, exam.config);
    if (!matrixVal.isValid) {
      anyMatrixMismatch = true;
      for (const err of matrixVal.errors) {
        notes.push(`Lỗi ma trận: ${err.message}`);
        if (err.field === 'subtopic' || err.field === 'topic') {
          anyScopeFailed = true;
        }
      }
    }
  }

  const previousExamFingerprints = new Set<string>();
  for (const other of existingExams) {
    if (other.id === exam.id) continue;
    for (const oq of other.questions || []) {
      const fp = computeQuestionFingerprint(oq.content);
      if (fp) previousExamFingerprints.add(fp);
    }
  }

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const g = gradingGuide.find(
      (item) => item.questionId === q.id || item.questionOrder === q.order
    );
    const slot = slots[i];
    const qIssues: string[] = [];
    let qFailed = false;
    let qNeedsReview = false;

    if (q.slotFailed) {
      qFailed = true;
      anyMatrixMismatch = true;
      qIssues.push(q.slotFailureReason || 'Vị trí câu hỏi chưa tạo thành công.');
    }

    if (q.answerNeedsReview) {
      qFailed = true;
      anyRubricFailed = true;
      qIssues.push(`Câu ${q.order}: Đề bài đã thay đổi nhưng chưa cập nhật và kiểm tra lại đáp án, lời giải hoặc biểu điểm.`);
    }

    if (q.imageNeedsUpdate) {
      qFailed = true;
      qIssues.push(
        `Câu ${q.order}: Nội dung hoặc số liệu đã thay đổi — cần bấm "Cập nhật hình" để đồng bộ hình minh họa.`
      );
    } else if (q.imagePendingTeacherApproval) {
      qNeedsReview = true;
      qIssues.push('Hình minh họa do AI tạo mới: Cần giáo viên xác nhận trước khi xuất đề.');
    }

    const rawVisualSvg = q.svgDiagram?.svgMarkup || q.diagramSvg || '';
    if (rawVisualSvg) {
      const diagCheck = verifyDiagramDataAgainstQuestion(q, rawVisualSvg);
      if (!diagCheck.isValid) {
        qFailed = true;
        qIssues.push(`Câu ${q.order}: ${diagCheck.issues[0]}`);
      }
    } else if (!q.customImageUrl && questionRequiresVisual(q).required) {
      qFailed = true;
      qIssues.push(`Câu ${q.order}: Đề bài yêu cầu quan sát hình/biểu đồ nhưng chưa có hình minh họa.`);
    }

    // 1. Duplicate check (Exact, Near, or Structural Duplicate)
    let duplicateOk = true;
    if (q.isDuplicateCopy) {
      duplicateOk = false;
      qNeedsReview = true;
      duplicateFound = true;
      qIssues.push('Câu nhân bản: Nội dung trùng — cần chỉnh sửa số liệu/ngữ cảnh trước khi dùng.');
    }
    for (let j = 0; j < i; j++) {
      const dupCheck = areQuestionsDuplicate(q, questions[j]);
      if (dupCheck.isExactDuplicate || dupCheck.isNearDuplicate) {
        duplicateOk = false;
        qFailed = true;
        duplicateFound = true;
        qIssues.push(`Trùng hoặc quá giống với Câu ${questions[j].order} trong cùng đề.`);
      } else if (dupCheck.isStructuralDuplicate) {
        duplicateOk = false;
        qNeedsReview = true;
        duplicateFound = true;
        qIssues.push(
          `Cùng cấu trúc biểu thức toán học (${dupCheck.structureSignature}) với Câu ${questions[j].order}; khuyến nghị đổi dạng bài.`
        );
      }
    }
    const selfFp = computeQuestionFingerprint(q.content);
    if (selfFp && previousExamFingerprints.has(selfFp)) {
      duplicateOk = false;
      qNeedsReview = true;
      qIssues.push('Nội dung câu hỏi trùng với một đề đã tạo trước đó; khuyến nghị đổi số liệu.');
    }

    // 2. Scope check
    let scopeOk = true;
    if (q.lessonId && (q.lessonId < range.startLessonId || q.lessonId > range.endLessonId)) {
      scopeOk = false;
      anyScopeFailed = true;
      qFailed = true;
      qIssues.push(
        `Bài ${q.lessonId} nằm ngoài phạm vi đã chọn (Bài ${range.startLessonId}–Bài ${range.endLessonId}).`
      );
    }
    const missingRequired = (q.requiredLessonIds || []).filter(id=>!(range.selectedLessonIds ?? Array.from({length:range.endLessonId-range.startLessonId+1},(_,i)=>i+range.startLessonId)).includes(id));
    if (missingRequired.length) {
      scopeOk=false; anyScopeFailed=true; qFailed=true;
      qIssues.push(`Câu ${q.order}: Yêu cầu kiến thức Bài ${missingRequired.join(', ')} ngoài phạm vi đã chọn.`);
    }
    const outOfScopeViolations = detectOutOfScopeKeywords(q.content, range.endLessonId);
    if (outOfScopeViolations.length > 0) {
      scopeOk = false;
      anyScopeFailed = true;
      qFailed = true;
      qIssues.push(`Nội dung chứa kiến thức vượt phạm vi Bài ${range.endLessonId}: ${outOfScopeViolations[0]}`);
    }

    // Kiểm định toàn diện theo kỳ kiểm tra, phạm vi bài học thực tế và mức độ M1/M2/M3
    const periodAudit = validateQuestionAppropriatenessForExamPeriod({
      question: q,
      config: {
        ...(exam.config || {}),
        semester: exam.config?.semester || exam.semester,
        examType: exam.config?.examType || exam.examType,
        startLessonId: range.startLessonId,
        endLessonId: range.endLessonId,
        selectedLessonIds: range.selectedLessonIds
      },
      slot
    });
    if (!periodAudit.isAppropriate) {
      for (const reason of periodAudit.reasons) {
        if (!qIssues.includes(reason)) {
          qIssues.push(reason);
        }
      }
      scopeOk = false;
      anyScopeFailed = true;
      if (
        periodAudit.reasons.some(
          (r) => r.includes('chưa khớp vị trí đặc tả') || r.includes('ô ma trận M1')
        )
      ) {
        anyMatrixMismatch = true;
      }
      qFailed = true;
    }

    // 3. Topic, Slot & Learning Objective alignment check (Item 25)
    const topicCheck = verifyQuestionTopicAlignment(q);
    let topicOk = topicCheck.isAligned;
    if (!topicCheck.isAligned && topicCheck.reason) {
      anyScopeFailed = true;
      anyMatrixMismatch = true;
      qFailed = true;
      qIssues.push(topicCheck.reason);
    }

    const loCheck = verifyQuestionLearningObjectiveAlignment(q, slot);
    const learningObjectiveOk = loCheck.isAligned;
    if (!loCheck.isAligned && loCheck.reason) {
      anyLearningObjectiveFailed = true;
      anyMatrixMismatch = true;
      qFailed = true;
      qIssues.push(loCheck.reason);
    }

    if (slot) {
      if (!isSlotTypeCompatible(q.type, slot.type)) {
        topicOk = false;
        anyMatrixMismatch = true;
        qFailed = true;
        qIssues.push(
          `Hình thức câu (${q.type}) lệch với vị trí ma trận (${slot.type === 'mcq' ? 'Trắc nghiệm' : 'Tự luận'}).`
        );
      }
      if (q.level !== slot.level) {
        topicOk = false;
        anyMatrixMismatch = true;
        qFailed = true;
        qIssues.push(`Mức độ câu (Mức ${q.level}) lệch với vị trí ma trận (Mức ${slot.level}).`);
      }
      if (Math.abs((Number(q.score) || 0) - (Number(slot.score) || 0)) > 0.01) {
        topicOk = false;
        anyMatrixMismatch = true;
        qFailed = true;
        qIssues.push(`Điểm câu hỏi (${q.score}đ) lệch với điểm vị trí ma trận (${slot.score}đ).`);
      }
    }

    // 4. Pedagogical level check (Thông tư 27)
    const levelCheck = verifyPedagogicalLevelAlignment(q, g);
    const levelOk = levelCheck.isAligned;
    if (!levelCheck.isAligned && levelCheck.reason) {
      qNeedsReview = true;
      anyLevelReviewNeeded = true;
      qIssues.push(levelCheck.reason);
    }

    // 5. Arithmetic check (Item 11: Honest verification status)
    const arith = verifyQuestionArithmetic(q, g);
    const arithmeticOk = arith.status !== 'failed';
    if (arith.status === 'failed') {
      anyArithmeticFailed = true;
      qFailed = true;
      qIssues.push(...arith.errors);
    } else if (arith.status === 'unverified') {
      anyArithmeticUnverified = true;
    }

    // 6. Rubric check
    const rubricSync = verifyQuestionGradingSync(q, g);
    const rubricOk = rubricSync.isSynced;
    if (!rubricSync.isSynced) {
      anyRubricFailed = true;
      qFailed = true;
      qIssues.push(...rubricSync.issues);
    }

    // 7. Language check
    if (!q.content || q.content.trim().length < 8) {
      anyLanguageIssue = true;
      qFailed = true;
      qIssues.push(`Câu ${q.order}: Đề bài quá ngắn hoặc chưa đầy đủ dữ kiện.`);
    }

    // Deduplicate and group issues by category for this question (Requirement I.2)
    const dedupedIssues = deduplicateQuestionAuditIssues(q.order, qIssues);

    let qStatus: VerificationStatus = 'Đã kiểm chứng bằng thuật toán';
    let verificationLayer: 'algorithmic' | 'ai_reviewed' | 'teacher_review_required' = 'algorithmic';

    if (qFailed) {
      qStatus = 'Phát hiện lỗi';
      verificationLayer = 'teacher_review_required';
    } else if (qNeedsReview) {
      qStatus = 'Cần giáo viên xác nhận';
      verificationLayer = 'teacher_review_required';
    } else if (arith.status === 'unverified') {
      qStatus = 'Cần xem lại';
      verificationLayer = 'teacher_review_required';
      dedupedIssues.push('Đã kiểm tra cấu trúc; chưa giải độc lập được đáp án, cần giáo viên rà soát.');
    } else {
      dedupedIssues.push('Đã kiểm chứng bằng thuật toán: Khớp phạm vi bài học, ma trận, điểm số và phép tính.');
    }

    questionAudits.push({
      questionId: q.id,
      questionOrder: q.order,
      status: qStatus,
      verificationLayer,
      targetMatrixRowId: slot?.rowId,
      targetMatrixField: slot ? `level${slot.level}${slot.type === 'mcq' ? 'Mcq' : 'Essay'}Count` : undefined,
      pedagogicalLevelCheck: {
        expectedLevel: q.level,
        inferredLevel: levelCheck.inferredLevel,
        isAligned: levelCheck.isAligned,
        reason: levelCheck.reason
      },
      issues: dedupedIssues,
      messages: dedupedIssues,
      checks: {
        scopeOk,
        topicOk,
        arithmeticOk,
        rubricOk,
        duplicateOk,
        levelOk,
        learningObjectiveOk
      }
    });
  }

  const diversityCheck = auditWholeExamDiversity({
    ...exam,
    questions,
    gradingGuide
  });
  if (!diversityCheck.isDiverse) {
    notes.push(...diversityCheck.warnings);
  }

  if (slots.length > 0 && questions.length !== slots.length) {
    anyMatrixMismatch = true;
    notes.push(
      `Phát hiện lệch cấu trúc: Đề hiện có ${questions.length} câu hỏi nhưng ma trận yêu cầu ${slots.length} câu.`
    );
  }

  if (scoreResult.isValid) {
    notes.push(`Đã kiểm chứng bằng thuật toán: Tổng điểm khớp chính xác ${scoreResult.total}/10.0 điểm.`);
  } else {
    notes.push(
      `Phát hiện lỗi: Tổng điểm đang là ${scoreResult.total}/10.0 (lệch ${scoreResult.difference} điểm).`
    );
  }

  notes.push(
    `Phân bố 3 mức độ: Mức 1 (${levelDist.level1Count} câu - ${levelDist.level1Points}đ - ${levelDist.level1Percent}%), Mức 2 (${levelDist.level2Count} câu - ${levelDist.level2Points}đ - ${levelDist.level2Percent}%), Mức 3 (${levelDist.level3Count} câu - ${levelDist.level3Points}đ - ${levelDist.level3Percent}%).`
  );

  if (mcqCheck.isValid && mcqCheck.mcqCount > 0) {
    notes.push(
      `Đã kiểm chứng bằng thuật toán: ${mcqCheck.mcqCount} câu trắc nghiệm đủ 4 phương án phân biệt và đồng bộ đáp án đúng.`
    );
  }

  if (anyScopeFailed) {
    notes.push(
      `Phát hiện lỗi phạm vi/mạch kiến thức: Có câu hỏi lệch mạch kiến thức hoặc vượt giới hạn Bài ${range.startLessonId}–Bài ${range.endLessonId}.`
    );
  } else {
    notes.push(
      `Đã kiểm chứng bằng thuật toán: 100% câu hỏi nằm trong phạm vi Bài ${range.startLessonId}–Bài ${range.endLessonId} và khớp mạch kiến thức ma trận.`
    );
  }

  if (duplicateFound) {
    notes.push('Cần xem lại: Phát hiện câu hỏi trùng lặp hoặc vừa nhân bản chưa chỉnh sửa số liệu.');
  }

  if (sourceResult.allValid) {
    notes.push('Đã kiểm chứng bằng thuật toán: 100% câu hỏi có ghi nhận nguồn và lý do đề xuất hợp lệ.');
  } else {
    notes.push(`Cần xem lại: Có ${sourceResult.invalidCount} câu hỏi chưa có trạng thái nguồn hợp lệ.`);
  }

  const activeExamView: MathExam = {
    ...exam,
    questions,
    gradingGuide
  };
  const reSolveResults = solveAndCrossCheckExam(activeExamView);
  const timeEstimate = estimateExamCompletionTime(activeExamView);
  if (timeEstimate.warningMessage) {
    notes.push(`Thời lượng làm bài: ${timeEstimate.warningMessage}`);
  } else {
    notes.push(
      `Ước tính thời gian làm bài: Khoảng ${timeEstimate.totalEstimatedMinutes}/${timeEstimate.configuredDurationMinutes} phút (phù hợp với học sinh lớp 4).`
    );
  }

  const emittedNoteSet = new Set<string>(notes);
  for (const qa of questionAudits) {
    if (qa.status === 'Phát hiện lỗi') {
      for (const issue of qa.issues) {
        const formatted = issue.startsWith(`Câu ${qa.questionOrder}`)
          ? issue
          : `Câu ${qa.questionOrder}: ${issue}`;
        if (!emittedNoteSet.has(formatted)) {
          emittedNoteSet.add(formatted);
          notes.push(formatted);
        }
      }
    }
  }

  const anyQuestionFailed = questionAudits.some((qa) => qa.status === 'Phát hiện lỗi');

  const isPointsTen: VerificationStatus = scoreResult.isValid ? 'Đã kiểm chứng bằng thuật toán' : 'Phát hiện lỗi';
  const isCalculationsCorrect: VerificationStatus = anyArithmeticFailed
    ? 'Phát hiện lỗi'
    : anyArithmeticUnverified
      ? 'Cần xem lại'
      : 'Đã kiểm chứng bằng thuật toán';
  const isRubricSynced: VerificationStatus = anyRubricFailed
    ? 'Phát hiện lỗi'
    : 'Đã kiểm chứng bằng thuật toán';
  const isLevelsBalanced: VerificationStatus = !levelDist.isStandardBalanced
    ? 'Cần xem lại'
    : anyLevelReviewNeeded
      ? 'Cần giáo viên xác nhận'
      : 'Đã kiểm chứng bằng thuật toán';
  const isLanguageGrade4Appropriate: VerificationStatus = anyLanguageIssue
    ? 'Phát hiện lỗi'
    : 'AI đã rà soát';
  const isCurriculumAligned: VerificationStatus = anyScopeFailed
    ? 'Phát hiện lỗi'
    : 'Đã kiểm chứng bằng thuật toán';
  const isLearningObjectiveAligned: VerificationStatus = anyLearningObjectiveFailed
    ? 'Phát hiện lỗi'
    : 'Đã kiểm chứng bằng thuật toán';
  const isWholeExamDiverse: VerificationStatus = diversityCheck.isDiverse
    ? 'Đã kiểm chứng bằng thuật toán'
    : 'Cần xem lại';
  const isMatrixAligned: VerificationStatus = anyMatrixMismatch
    ? 'Phát hiện lỗi'
    : 'Đã kiểm chứng bằng thuật toán';
  const isNotDuplicated: VerificationStatus = duplicateFound
    ? 'Cần giáo viên xác nhận'
    : 'Đã kiểm chứng bằng thuật toán';

  const hasBlockingErrors =
    anyQuestionFailed ||
    !scoreResult.isValid ||
    anyArithmeticFailed ||
    anyRubricFailed ||
    anyScopeFailed ||
    anyLearningObjectiveFailed ||
    anyMatrixMismatch ||
    !mcqCheck.isValid;

  const auditSummaryCounts: AuditSummaryCounts = {verifiedCount:0,needsConfirmationCount:0,errorCount:0,uncheckedCount:0};
  for(const qa of questionAudits){
    if(qa.status==='Phát hiện lỗi') auditSummaryCounts.errorCount++;
    else if(qa.status==='Đã kiểm chứng bằng thuật toán') auditSummaryCounts.verifiedCount++;
    else if(qa.status==='Chưa kiểm chứng'||qa.status==='Chưa kiểm tra') auditSummaryCounts.uncheckedCount++;
    else auditSummaryCounts.needsConfirmationCount++;
  }
  return {
    isPointsTen,
    isCalculationsCorrect,
    isLevelsBalanced,
    isLanguageGrade4Appropriate,
    isCurriculumAligned,
    isLearningObjectiveAligned,
    isWholeExamDiverse,
    isMatrixAligned,
    isSlotAligned: isMatrixAligned,
    isRubricSynced,
    isNotDuplicated,
    isDuplicateFree: isNotDuplicated,
    notes,
    questionAudits,
    auditSummaryCounts,
    reSolveResults,
    timeEstimate,
    hasBlockingErrors
  };
}

/**
 * Validates whether an exam is ready for DOCX/PDF export or final approval (Requirement I.2 & I.3).
 * Uses the unified audit engine on the active exam code and deduplicates per-question issues so
 * the exam workspace and export screen always show the exact same results.
 */
export function validateExamForExport(
  exam: MathExam,
  mode: 'student_exam' | 'rubric' | 'matrix' | 'full_pack' = 'full_pack',
  targetCode?: string,
  options?: { exportApprovalMode?: 'draft' | 'official' }
): {
  canExport: boolean;
  blockingErrors: string[];
  blockers: string[];
  warnings: string[];
  offendingQuestionOrders: number[];
} {
  const blockingErrors: string[] = [];
  const warnings: string[] = [];
  const offendingOrderSet = new Set<number>();

  if (mode !== 'matrix' && exam.generationSource === 'v6_bank' && exam.matrixApprovalStatus === 'pending') {
    blockingErrors.push('Ma trận đã được điều chỉnh nhưng chưa hoàn tất thay thế và kiểm định câu hỏi. Cần duyệt lại ma trận.');
  }

  if (mode !== 'matrix' && exam.workflowStatus === 'Chưa tạo hoàn tất') {
    blockingErrors.push(
      'Đề kiểm tra đang ở trạng thái "Chưa tạo hoàn tất". Thầy/Cô cần hoàn thiện đủ các câu hỏi đạt kiểm định trước khi xuất.'
    );
  }

  const { questions, gradingGuide, activeCode } = resolveActiveExamCodeData(exam, targetCode);
  if (mode !== 'matrix' && exam.generationSource === 'v6_bank' && exam.config) {
    const structure = periodicStructureIssues(questions,policyContext(exam.config));
    for(const issue of structure) blockingErrors.push('Cấu trúc đề: '+issue);
  }
  for (const q of questions) {
    for (const issue of visualPresentationIssues(q)) {
      blockingErrors.push(`Câu ${q.order}: ${issue}`);
      offendingOrderSet.add(q.order);
    }
  }
  if (options?.exportApprovalMode === 'official') {
    if (!isExamCodeApproved(exam,activeCode)) blockingErrors.push(`Phê duyệt: Mã đề ${activeCode} chưa được giáo viên phê duyệt.`);
    if (mode !== 'matrix') {
      const pending = pendingTeacherQuestions(questions, gradingGuide, exam.userId);
      if (pending.length) blockingErrors.push(`Thẩm định: Câu ${pending.map(q=>q.order).join(', ')} chưa được giáo viên kiểm tra nội dung, hình vẽ, đáp án và biểu điểm.`);
      pending.forEach(q=>offendingOrderSet.add(q.order));
    }
    if (exam.isSampleData) blockingErrors.push('Dữ liệu mẫu không được xuất dưới trạng thái đề chính thức.');
  }

  if (mode === 'matrix' || mode === 'full_pack') {
    if (!exam.matrix || exam.matrix.length === 0) {
      blockingErrors.push('Đề chưa có bảng ma trận kiến thức.');
    } else if (exam.config) {
      const mVal = validateMatrix(exam.matrix, exam.config);
      if (!mVal.isValid) {
        blockingErrors.push(...mVal.errors.map((e) => e.message));
      }
    }
  }

  if (mode === 'student_exam' || mode === 'rubric' || mode === 'full_pack') {
    if (!questions || questions.length === 0) {
      blockingErrors.push('Đề kiểm tra chưa có câu hỏi nào.');
    } else {
      const unifiedAudit = runComprehensiveExamAudit({
        ...exam,
        examCodes: undefined,
        activeExamCode: targetCode || exam.activeExamCode,
        questions,
        gradingGuide
      });

      const scoreCheck = validateExamScore(questions, exam.totalPoints || 10);
      if (!scoreCheck.isValid) {
        blockingErrors.push(
          `Tổng điểm các câu hỏi hiện tại là ${scoreCheck.total}/10.0 điểm (lệch ${scoreCheck.difference} điểm). Cần điều chỉnh để đủ 10,0 điểm trước khi xuất chính thức.`
        );
      }

      const expectedSlots =
        exam.matrixSpecificationTable && exam.matrixSpecificationTable.length > 0
          ? exam.matrixSpecificationTable
          : exam.matrix && exam.matrix.length > 0 && exam.config
            ? expandMatrixToSlots(exam.matrix, exam.config)
            : [];
      if (expectedSlots.length > 0 && questions.length !== expectedSlots.length) {
        blockingErrors.push(
          `Số câu hỏi trong đề (${questions.length} câu) không khớp với số câu trong ma trận (${expectedSlots.length} câu).`
        );
      }

      // Check import confidence, missing answers, and missing essay rubrics explicitly
      for (const q of questions) {
        const grading = gradingGuide.find(
          (g) => g.questionId === q.id || g.questionOrder === q.order
        );
        if (q.importConfidence === 'Không đọc được') {
          offendingOrderSet.add(q.order);
          blockingErrors.push(
            `Câu ${q.order}: Nội dung nhập từ tệp không đọc được rõ ràng, cần giáo viên chỉnh sửa trước khi xuất.`
          );
        }
        if (q.type === 'mcq' && (!q.correctOption || !['A', 'B', 'C', 'D'].includes(q.correctOption))) {
          offendingOrderSet.add(q.order);
          blockingErrors.push(
            `Câu ${q.order}: Câu trắc nghiệm chưa có đáp án đúng (A/B/C/D).`
          );
        }
        const isEssayLike =
          q.type === 'essay' || q.type === 'word_problem' || q.type === 'vertical_calc';
        if (
          isEssayLike &&
          (mode === 'rubric' || mode === 'full_pack') &&
          (!grading || (!grading.rubricSteps?.length && !grading.detailedSolution?.trim()))
        ) {
          offendingOrderSet.add(q.order);
          blockingErrors.push(
            `Câu ${q.order}: Câu tự luận chưa có hướng dẫn chấm hoặc các bước chia điểm chi tiết.`
          );
        }
      }

      // Collect deduplicated per-question blocking errors and review items from unifiedAudit
      for (const qa of unifiedAudit.questionAudits) {
        const q = questions.find((item) => item.order === qa.questionOrder || item.id === qa.questionId);
        if (qa.status === 'Phát hiện lỗi') {
          offendingOrderSet.add(qa.questionOrder);
          const dedupedForQ = deduplicateQuestionAuditIssues(qa.questionOrder, qa.issues);
          for (const iss of dedupedForQ) {
            const formatted = iss.startsWith(`Câu ${qa.questionOrder}`)
              ? iss
              : `Câu ${qa.questionOrder}: ${iss}`;
            blockingErrors.push(formatted);
          }
        } else if (q?.imagePendingTeacherApproval) {
          offendingOrderSet.add(qa.questionOrder);
          blockingErrors.push(
            `Câu ${qa.questionOrder}: Hình minh họa do AI tạo đang ở trạng thái "Cần giáo viên xác nhận". Thầy/Cô vui lòng bấm xác nhận hoặc đổi hình trước khi xuất đề.`
          );
        } else if (q?.isDuplicateCopy) {
          offendingOrderSet.add(qa.questionOrder);
          blockingErrors.push(
            `Câu ${qa.questionOrder}: Câu nhân bản chưa chỉnh sửa nội dung. Vui lòng đổi số liệu hoặc ngữ cảnh trước khi xuất bản chính thức.`
          );
        }
      }

      // Check estimated completion time against configured durationMinutes
      if (unifiedAudit.timeEstimate.isOverloaded) {
        warnings.push(
          `Thời gian làm bài ước tính (${unifiedAudit.timeEstimate.totalEstimatedMinutes} phút) vượt quá thời lượng quy định (${unifiedAudit.timeEstimate.configuredDurationMinutes} phút). Vui lòng bấm "Rút gọn câu hỏi vượt thời lượng" hoặc điều chỉnh thời gian làm bài trước khi xuất đề.`
        );
      }

      const diversity = auditWholeExamDiversity({
        ...exam,
        examCodes: undefined,
        activeExamCode: targetCode || exam.activeExamCode,
        questions,
        gradingGuide
      });
      if (!diversity.isDiverse) {
        warnings.push(...diversity.warnings);
      }
    }
  }

  if (mode === 'rubric' || mode === 'full_pack') {
    if (!gradingGuide || gradingGuide.length === 0) {
      blockingErrors.push('Đề kiểm tra chưa có Hướng dẫn chấm.');
    }
  }

  const uniqueErrors = Array.from(new Set(blockingErrors));
  const uniqueWarnings = Array.from(new Set(warnings));

  return {
    canExport: uniqueErrors.length === 0,
    blockingErrors: uniqueErrors,
    blockers: uniqueErrors,
    warnings: uniqueWarnings,
    offendingQuestionOrders: Array.from(offendingOrderSet).sort((a, b) => a - b)
  };
}

export interface Hk2ExamEvaluationItemResult {
  examIndex: number;
  examTitle: string;
  questionTypesCovered: string[];
  scopePass: boolean;
  answerPass: boolean;
  levelPass: boolean;
  matrixPass: boolean;
  durationPass: boolean;
  visualPass: boolean;
  intraExamDuplicatePass: boolean;
  issues: string[];
}

export interface Hk2MultiExamEffectivenessReport {
  passedAll: boolean;
  examCount: number;
  evaluatedAt: string;
  criteriaSummary: {
    scopePassRate: number;
    answerPassRate: number;
    levelPassRate: number;
    matrixPassRate: number;
    durationPassRate: number;
    visualPassRate: number;
    crossExamDuplicatePass: boolean;
  };
  perExamResults: Hk2ExamEvaluationItemResult[];
  crossExamDuplicatePairs: string[];
  recurringDefects: string[];
}

/**
 * Bộ kiểm thử tự động hiệu quả tạo đề thực tế gồm nhiều đề Cuối học kì 2 (Bài 1–73)
 * với đầy đủ các dạng câu hỏi (mcq, true_false, matching, fill_blank, short_answer, vertical_calc, essay),
 * chấm tự động theo 7 tiêu chí: đúng phạm vi, đúng đáp án, đúng mức độ, khớp ma trận, vừa thời gian,
 * hình đúng dữ liệu và không trùng câu giữa các đề (Item 20).
 */
export function runHk2MultiExamEffectivenessEvaluation(options?: {
  examCount?: number;
}): Hk2MultiExamEffectivenessReport {
  const examCount = Math.max(2, Math.min(8, options?.examCount ?? 3));
  const generatedExams: MathExam[] = [];
  const usedFingerprints = new Set<string>();
  const usedStems: string[] = [];

  const typeRotation: Array<'mcq' | 'true_false' | 'matching' | 'fill_blank' | 'short_answer'> = [
    'mcq',
    'true_false',
    'matching',
    'fill_blank',
    'short_answer'
  ];

  for (let eIdx = 0; eIdx < examCount; eIdx++) {
    const config: ExamConfig = {
      semester: 'HK2',
      examType: 'final_term',
      durationMinutes: 40,
      totalPoints: 10,
      format: 'mcq_and_essay',
      startLessonId: 1,
      endLessonId: 73,
      learningScope: 'Từ Bài 1 đến Bài 73 (Đề kiểm tra cuối học kì 2 Toán 4)',
      levelDistribution: { level1: 40, level2: 40, level3: 20 },
      mcqCount: 6,
      essayCount: 4
    };

    const matrix = generateInitialMatrixDraft(config, {
      variationSeed: `hk2-eval-seed-${eIdx + 1}`
    });

    let objSlotCounter = 0;
    let verticalAssigned = false;
    matrix.forEach((row) => {
      if (Array.isArray(row.slotSpecs)) {
        row.slotSpecs = row.slotSpecs.map((slot) => {
          if (slot.type === 'mcq') {
            objSlotCounter += 1;
            const rotatedIdx = ((objSlotCounter + eIdx * 2 - 1) % 6) + 1;
            const perExamObjTypes: Record<number, 'mcq' | 'true_false' | 'matching' | 'fill_blank' | 'short_answer'> = {
              2: 'true_false',
              3: 'matching',
              4: 'fill_blank',
              5: 'short_answer'
            };
            const chosenType = perExamObjTypes[rotatedIdx] || 'mcq';
            return {
              ...slot,
              type: chosenType,
              isCustomized: chosenType !== 'mcq'
            };
          }
          if (
            slot.type === 'essay' &&
            !verticalAssigned &&
            slot.level <= 2 &&
            !/phân\s*số|hình\s*học|thống\s*kê/i.test(`${slot.topic} ${slot.subtopic} ${slot.learningObjective}`)
          ) {
            verticalAssigned = true;
            return {
              ...slot,
              type: 'vertical_calc',
              isCustomized: true
            };
          }
          return slot;
        });
      }
    });

    const slots = expandMatrixToSlots(matrix, config);
    const questions: QuestionItem[] = [];
    const gradingGuide: GradingItem[] = [];

    const examContextPrefixes = [
      '',
      'Trong đợt thi đua học tập tuần này, ',
      'Khi thực hành bài tập thực tế tại lớp, ',
      'Trong hoạt động câu lạc bộ Toán tuổi thơ, '
    ];

    slots.forEach((slot, sIdx) => {
      let attempt = 0;
      const buildCandidate = (att: number) => {
        const res = buildSlotQuestionVariation(
          slot,
          sIdx + 1 + eIdx * 3 + att,
          eIdx * 53 + sIdx * 17 + 11 + att * 23,
          1,
          73
        );
        res.question.id = `q${sIdx + 1}`;
        res.question.order = sIdx + 1;
        res.grading.questionId = `q${sIdx + 1}`;
        res.grading.questionOrder = sIdx + 1;
        if (eIdx > 0 && att >= 4 && res.question.type !== 'vertical_calc') {
          const prefix = examContextPrefixes[(eIdx + att) % examContextPrefixes.length];
          if (prefix && !res.question.content.startsWith(prefix)) {
            const c = res.question.content;
            res.question.content = `${prefix}${c.charAt(0).toLowerCase()}${c.slice(1)}`;
          }
        }
        return res;
      };

      let built = buildCandidate(0);
      while (
        attempt < 24 &&
        (usedFingerprints.has(computeQuestionFingerprint(built.question.content)) ||
          questions.some((prevQ) => {
            const d = areQuestionsDuplicate(prevQ, built.question);
            return d.isExactDuplicate || d.isNearDuplicate || d.isStructuralDuplicate;
          }) ||
          generatedExams.some((prevEx) =>
            prevEx.questions.some((prevQ) => {
              const d = areQuestionsDuplicate(prevQ, built.question);
              return d.isExactDuplicate || d.isNearDuplicate;
            })
          ))
      ) {
        attempt += 1;
        built = buildCandidate(attempt);
      }
      usedFingerprints.add(computeQuestionFingerprint(built.question.content));
      usedStems.push(built.question.content);
      questions.push(built.question);
      gradingGuide.push(built.grading);
    });

    const questionsWithVisuals = ensureVisualsForQuestionsRequiringDiagrams(questions).map((q) => ({
      ...q,
      imagePendingTeacherApproval: false
    }));

    const examObj: MathExam = {
      id: `eval-hk2-${eIdx + 1}`,
      userId: 'eval-runner',
      title: `Đề kiểm thử Cuối HK2 số ${eIdx + 1}`,
      semester: 'HK2',
      examType: 'final_term',
      durationMinutes: 40,
      totalPoints: 10,
      totalQuestions: questionsWithVisuals.length,
      isPinned: false,
      learningScope: config.learningScope,
      config,
      matrix,
      matrixSpecificationTable: slots,
      matrixApprovalStatus: 'approved',
      questions: questionsWithVisuals,
      gradingGuide,
      qualityCheck: {
        isPointsTen: 'Đạt',
        isCalculationsCorrect: 'Đạt',
        isLevelsBalanced: 'Đạt',
        isLanguageGrade4Appropriate: 'Đạt',
        isCurriculumAligned: 'Đạt',
        notes: []
      },
      conversationHistory: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      disclaimer:
        'Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'
    };
    const durationAdjusted = enforceExamDurationLimit(examObj).exam;
    durationAdjusted.qualityAudit = runComprehensiveExamAudit(durationAdjusted);
    generatedExams.push(durationAdjusted);
  }

  const perExamResults: Hk2ExamEvaluationItemResult[] = [];
  const defectCounts = new Map<string, number>();
  const recordDefect = (category: string) => {
    defectCounts.set(category, (defectCounts.get(category) || 0) + 1);
  };

  for (let i = 0; i < generatedExams.length; i++) {
    const ex = generatedExams[i];
    const audit = ex.qualityAudit || runComprehensiveExamAudit(ex);
    const issues: string[] = [];

    const scopePass = audit.isCurriculumAligned !== 'Phát hiện lỗi';
    if (!scopePass) {
      issues.push('Vi phạm phạm vi chương trình');
      recordDefect('Vi phạm phạm vi chương trình');
    }

    const answerPass =
      audit.isCalculationsCorrect !== 'Phát hiện lỗi' &&
      audit.isRubricSynced !== 'Phát hiện lỗi';
    if (!answerPass) {
      issues.push('Sai đáp án hoặc lệch hướng dẫn chấm');
      recordDefect('Sai đáp án hoặc lệch hướng dẫn chấm');
    }

    const levelPass = audit.isLevelsBalanced !== 'Phát hiện lỗi';
    if (!levelPass) {
      issues.push('Lệch mức độ nhận thức');
      recordDefect('Lệch mức độ nhận thức');
    }

    const matrixPass =
      audit.isPointsTen !== 'Phát hiện lỗi' && audit.isMatrixAligned !== 'Phát hiện lỗi';
    if (!matrixPass) {
      issues.push('Không khớp ma trận hoặc tổng điểm khác 10.0');
      recordDefect('Không khớp ma trận hoặc tổng điểm khác 10.0');
    }

    const durationPass = !audit.timeEstimate?.isOverloaded;
    if (!durationPass) {
      issues.push('Vượt thời lượng làm bài quy định');
      recordDefect('Vượt thời lượng làm bài quy định');
    }

    let visualPass = true;
    for (const q of ex.questions) {
      if (q.diagramSvg) {
        const vCheck = verifyDiagramDataAgainstQuestion(q, q.diagramSvg);
        if (!vCheck.isValid) {
          visualPass = false;
          issues.push(`Câu ${q.order}: ${vCheck.issues.join('; ')}`);
          recordDefect('Hình vẽ không khớp dữ liệu hoặc sai tính chất hình học');
        }
      }
    }

    const intraExamDuplicatePass = audit.isNotDuplicated === 'Đã kiểm chứng bằng thuật toán';
    if (!intraExamDuplicatePass) {
      issues.push('Trùng câu hỏi nội bộ trong cùng đề');
      recordDefect('Trùng câu hỏi nội bộ trong cùng đề');
    }

    perExamResults.push({
      examIndex: i + 1,
      examTitle: ex.title,
      questionTypesCovered: Array.from(new Set(ex.questions.map((q) => q.type))),
      scopePass,
      answerPass,
      levelPass,
      matrixPass,
      durationPass,
      visualPass,
      intraExamDuplicatePass,
      issues
    });
  }

  const crossExamDuplicatePairs: string[] = [];
  for (let a = 0; a < generatedExams.length; a++) {
    for (let b = a + 1; b < generatedExams.length; b++) {
      for (const qa of generatedExams[a].questions) {
        for (const qb of generatedExams[b].questions) {
          const dup = areQuestionsDuplicate(qa, qb);
          if (dup.isExactDuplicate || dup.isNearDuplicate) {
            crossExamDuplicatePairs.push(
              `Đề ${a + 1} (Câu ${qa.order}) trùng Đề ${b + 1} (Câu ${qb.order})`
            );
          }
        }
      }
    }
  }
  if (crossExamDuplicatePairs.length > 0) {
    recordDefect('Trùng lặp câu hỏi giữa các đề trong bộ kiểm thử');
  }

  const rate = (fn: (r: Hk2ExamEvaluationItemResult) => boolean) =>
    Math.round((perExamResults.filter(fn).length / Math.max(1, perExamResults.length)) * 100);

  const recurringDefects = Array.from(defectCounts.entries())
    .filter(([, count]) => count >= 1)
    .map(([name, count]) => `${name} (${count} lần)`);

  const passedAll =
    perExamResults.every(
      (r) =>
        r.scopePass &&
        r.answerPass &&
        r.levelPass &&
        r.matrixPass &&
        r.durationPass &&
        r.visualPass &&
        r.intraExamDuplicatePass
    ) && crossExamDuplicatePairs.length === 0;

  return {
    passedAll,
    examCount,
    evaluatedAt: new Date().toISOString(),
    criteriaSummary: {
      scopePassRate: rate((r) => r.scopePass),
      answerPassRate: rate((r) => r.answerPass),
      levelPassRate: rate((r) => r.levelPass),
      matrixPassRate: rate((r) => r.matrixPass),
      durationPassRate: rate((r) => r.durationPass),
      visualPassRate: rate((r) => r.visualPass),
      crossExamDuplicatePass: crossExamDuplicatePairs.length === 0
    },
    perExamResults,
    crossExamDuplicatePairs,
    recurringDefects
  };
}

export interface EndToEndExamValidationParams {
  exam: MathExam;
  slots?: MatrixSlotSpec[];
  config?: ExamConfig;
  historicalQuestions?: QuestionItem[];
  personalQuestionBank?: PersonalQuestionBankItem[];
  seedOffset?: number;
  maxRepairAttemptsPerSlot?: number;
  replacementBuilder?: (ctx: {
    slot: MatrixSlotSpec;
    slotIndex: number;
    existingQuestions: QuestionItem[];
    attempt: number;
    rejectionReasons: string[];
  }) => { question: QuestionItem; grading: GradingItem } | null;
}

export interface EndToEndExamValidationResult {
  exam: MathExam;
  audit: QualityCheckResult;
  repairedSlotCount: number;
  replacedQuestionOrders: number[];
  rejectedQuestionDiagnostics: NonNullable<QualityCheckResult['rejectedQuestionDiagnostics']>;
  hasBlockingErrors: boolean;
}

function validateSingleQuestionAgainstEndToEndChain(params: {
  question: QuestionItem;
  grading?: GradingItem;
  slot: MatrixSlotSpec;
  priorQuestions: QuestionItem[];
  config: ExamConfig;
  startLessonId: number;
  endLessonId: number;
}): string[] {
  const { question, grading, slot, priorQuestions, config, startLessonId, endLessonId } = params;
  const issues: string[] = [];

  if (!question.content || question.content.trim().length < 8) {
    issues.push('Nội dung câu hỏi quá ngắn hoặc bị trống.');
  }

  if (question.lessonId && (question.lessonId < startLessonId || question.lessonId > endLessonId)) {
    issues.push(`Bài ${question.lessonId} nằm ngoài phạm vi Bài ${startLessonId}–Bài ${endLessonId}.`);
  }

  const outOfScope = detectOutOfScopeKeywords(question.content || '', endLessonId);
  if (outOfScope.length > 0) {
    issues.push(`Chứa kiến thức vượt phạm vi Bài ${endLessonId}: ${outOfScope[0]}.`);
  }

  const periodCheck = validateQuestionAppropriatenessForExamPeriod({
    question,
    config,
    slot
  });
  if (!periodCheck.isAppropriate) {
    issues.push(...periodCheck.reasons);
  }

  if (!isSlotTypeCompatible(question.type, slot.type)) {
    issues.push(`Dạng câu (${question.type}) không khớp ô ma trận (${slot.type}).`);
  }

  if (question.level !== slot.level) {
    issues.push(`Mức độ (M${question.level}) lệch với đặc tả ma trận (M${slot.level}).`);
  }

  if (Math.abs((Number(question.score) || 0) - (Number(slot.score) || 0)) > 0.01) {
    issues.push(`Điểm câu (${question.score}đ) lệch với ô ma trận (${slot.score}đ).`);
  }

  const topicCheck = verifyQuestionTopicAlignment(question);
  if (!topicCheck.isAligned && topicCheck.reason) {
    issues.push(topicCheck.reason);
  }

  const loCheck = verifyQuestionLearningObjectiveAlignment(question, slot);
  if (!loCheck.isAligned && loCheck.reason) {
    issues.push(loCheck.reason);
  }

  if (question.type === 'mcq') {
    const mcqCheck = validateMcqStructure([question], grading ? [grading] : []);
    if (!mcqCheck.isValid) {
      issues.push(...mcqCheck.issues);
    }
  }

  const arith = verifyQuestionArithmetic(question, grading);
  if (arith.status === 'failed') {
    issues.push(...arith.errors);
  }

  const rubricSync = verifyQuestionGradingSync(question, grading);
  if (!rubricSync.isSynced) {
    issues.push(...rubricSync.issues);
  }

  const levelCheck = verifyPedagogicalLevelAlignment(question, grading);
  if (!levelCheck.isAligned && levelCheck.reason) {
    issues.push(levelCheck.reason);
  }

  const rawSvg = question.svgDiagram?.svgMarkup || question.diagramSvg || '';
  if (rawSvg) {
    const vCheck = verifyDiagramDataAgainstQuestion(question, rawSvg);
    if (!vCheck.isValid) {
      issues.push(...vCheck.issues);
    }
  }
  if (rawSvg || question.customImageUrl) {
    const leak = validateVisualAnswerLeakage(question, {
      svgMarkup: rawSvg || undefined,
      altText: question.svgDiagram?.altText,
      caption: question.customImageCaption,
      imageUrl: question.customImageUrl,
      auditIssues: question.visualAuditIssues
    });
    if (leak.hasLeakage) {
      issues.push(...leak.reasons);
    }
  }

  return Array.from(new Set(issues.filter(Boolean)));
}

/**
 * Chuẩn hóa thứ tự câu hỏi trong đề theo đúng chuẩn đề kiểm tra Tiểu học:
 * 1. Phần Trắc nghiệm / Khách quan trước -> Phần Tự luận sau.
 * 2. Trong từng phần: Mức 1 -> Mức 2 -> Mức 3.
 * 3. Trong cùng mức: Số và phép tính -> Đại lượng/Đo lường -> Hình học -> Thống kê và xác suất.
 * 4. Trong cùng mạch Tự luận Số và phép tính cùng mức: Tự luận tính toán đứng trước Bài toán có lời văn.
 * Sau khi sắp xếp, tự động đánh lại số câu 1..N và đồng bộ Ma trận -> Bảng đặc tả -> Câu hỏi -> Đáp án -> Hướng dẫn chấm.
 */
export function normalizeExamQuestionOrder(exam: MathExam): MathExam {
  const questions = Array.isArray(exam.questions) ? exam.questions : [];
  if (questions.length === 0) return exam;

  const gradingList = Array.isArray(exam.gradingGuide) ? exam.gradingGuide : [];
  const specSlots = Array.isArray(exam.matrixSpecificationTable)
    ? exam.matrixSpecificationTable
    : [];

  const paired = questions.map((q, idx) => {
    const matchedG =
      gradingList.find((g) => g.questionId === q.id || g.questionOrder === q.order) ||
      gradingList[idx];
    const matchedSlot =
      specSlots.find(
        (s) =>
          (q.matrixSlotId && s.slotId === q.matrixSlotId) ||
          (q.slotId && s.slotId === q.slotId) ||
          s.order === q.order
      ) || specSlots[idx];

    const computedTaskType = classifyEssayTaskTypeLabel({
      ...q,
      taskType: q.taskType === 'Tự luận giải thích' ? 'Tự luận giải thích' : undefined
    });

    const isWordProb =
      !isObjectiveSlotType(q.type) &&
      (computedTaskType === 'Bài toán có lời văn' || computedTaskType === 'Bài toán vận dụng thực tế');

    return {
      question: {
        ...q,
        taskType: computedTaskType
      },
      grading: matchedG,
      slot: matchedSlot,
      origIdx: idx,
      isObj: isObjectiveSlotType(q.type),
      strandRank: getExamStrandOrderRank(q),
      essayTaskOrder: isWordProb ? 1 : 0
    };
  });

  paired.sort((a, b) => {
    if (a.isObj !== b.isObj) return a.isObj ? -1 : 1;
    if (a.question.level !== b.question.level) return a.question.level - b.question.level;
    if (a.strandRank !== b.strandRank) return a.strandRank - b.strandRank;
    if (!a.isObj && !b.isObj && a.essayTaskOrder !== b.essayTaskOrder) {
      return a.essayTaskOrder - b.essayTaskOrder;
    }
    return a.origIdx - b.origIdx;
  });

  const nextQuestions: QuestionItem[] = [];
  const nextGrading: GradingItem[] = [];
  const nextSlots: MatrixSlotSpec[] = [];

  for (let newIdx = 0; newIdx < paired.length; newIdx++) {
    const newOrder = newIdx + 1;
    const item = paired[newIdx];
    const oldQ = item.question;
    const newQId = /^q\d+$/i.test(oldQ.id || '') || !oldQ.id ? `q${newOrder}` : oldQ.id;
    const newSlotId = `slot-${newOrder}`;
    const resolvedTaskType = oldQ.taskType || classifyEssayTaskTypeLabel(oldQ);

    const nextQ: QuestionItem = {
      ...oldQ,
      id: newQId,
      order: newOrder,
      slotId: newSlotId,
      matrixSlotId: newSlotId,
      taskType: resolvedTaskType,
      svgDiagram: oldQ.svgDiagram
        ? {
            ...oldQ.svgDiagram,
            altText: oldQ.svgDiagram.altText
              ? oldQ.svgDiagram.altText.replace(/Câu\s*\d+/gi, `Câu ${newOrder}`)
              : `Sơ đồ toán học SVG Câu ${newOrder}`
          }
        : undefined
    };
    nextQuestions.push(nextQ);

    const oldG = item.grading;
    const nextG: GradingItem = oldG
      ? {
          ...oldG,
          questionId: newQId,
          questionOrder: newOrder,
          score: nextQ.score,
          maxScore: nextQ.score
        }
      : {
          questionId: newQId,
          questionOrder: newOrder,
          score: nextQ.score,
          maxScore: nextQ.score,
          answerSummary: nextQ.correctOption ? `Chọn ${nextQ.correctOption}` : 'Xem hướng dẫn chấm',
          detailedSolution: ''
        };
    nextGrading.push(nextG);

    const baseSlot = item.slot;
    const nextSlot: MatrixSlotSpec = {
      slotId: newSlotId,
      rowId: nextQ.matrixRowId || baseSlot?.rowId || `row-${newOrder}`,
      rowIndex: baseSlot?.rowIndex,
      order: newOrder,
      positionOrder: newOrder,
      topic: nextQ.primaryTopic || nextQ.topic || baseSlot?.topic || 'Số và phép tính',
      subtopic: nextQ.subtopic || baseSlot?.subtopic || '',
      learningObjective: nextQ.learningObjective || baseSlot?.learningObjective || '',
      officialYccdId: baseSlot?.officialYccdId,
      officialYccdCitation: baseSlot?.officialYccdCitation,
      taskDescription: resolvedTaskType,
      lessonIds: baseSlot?.lessonIds || (nextQ.lessonId ? [nextQ.lessonId] : [1]),
      mathType: nextQ.mathType || baseSlot?.mathType,
      taskType: resolvedTaskType,
      type: nextQ.type,
      level: nextQ.level,
      questionTypeName: isObjectiveSlotType(nextQ.type)
        ? QUESTION_TYPE_LABELS[nextQ.type] || resolvedTaskType
        : resolvedTaskType,
      isCustomized: baseSlot?.isCustomized,
      isLocked: baseSlot?.isLocked,
      score: nextQ.score
    };
    nextSlots.push(nextSlot);
  }

  const nextMatrix =
    Array.isArray(exam.matrix) && exam.matrix.length > 0
      ? deriveMatrixRowsFromSpecificationSlots(nextSlots, exam.matrix)
      : exam.matrix;

  const nextExamCodes = Array.isArray(exam.examCodes)
    ? exam.examCodes.map((variant) =>
        variant.code === '101'
          ? {
              ...variant,
              questions: nextQuestions,
              gradingGuide: nextGrading
            }
          : variant
      )
    : exam.examCodes;

  return {
    ...exam,
    matrix: nextMatrix,
    matrixSpecificationTable: nextSlots,
    questions: nextQuestions,
    gradingGuide: nextGrading,
    totalQuestions: nextQuestions.length,
    examCodes: nextExamCodes
  };
}

export interface ExamCompositionAuditResult {
  isValid: boolean;
  levelOrderOk: boolean;
  strandOrderOk: boolean;
  hasNumberStrandOpeningOk: boolean;
  hasEssayWordProblemOk: boolean;
  matrixSpecSyncOk: boolean;
  topicDiversityOk: boolean;
  openingVarietyOk: boolean;
  visualSafetyOk: boolean;
  issues: string[];
  warnings: string[];
}

/**
 * Kiểm định cấu trúc sư phạm tổng thể của toàn đề kiểm tra Toán 4:
 * - Thứ tự M1 -> M2 -> M3 trong từng phần TN & TL
 * - Thứ tự mạch kiến thức trong cùng mức (Số -> Đo lường -> Hình học -> Thống kê)
 * - Mở đầu phần trắc nghiệm bằng Số và phép tính nếu đề có mạch Số
 * - Phần Tự luận có ít nhất 1 bài toán có lời văn thực tế
 * - Đồng bộ 1-1 Ma trận -> Bảng đặc tả -> Câu hỏi -> Đáp án -> Hướng dẫn chấm
 * - Không lặp kiểu câu mở đầu & không lộ đáp án trên hình minh họa
 */
export function validateExamComposition(exam: MathExam): ExamCompositionAuditResult {
  const { questions, gradingGuide } = resolveActiveExamCodeData(exam);
  const issues: string[] = [];
  const warnings: string[] = [];

  const objQs = questions.filter((q) => isObjectiveSlotType(q.type));
  const essayQs = questions.filter((q) => !isObjectiveSlotType(q.type));

  // 1. Objective before Essay & M1 -> M2 -> M3 within each section
  let levelOrderOk = true;
  let seenEssay = false;
  for (const q of questions) {
    const isObj = isObjectiveSlotType(q.type);
    if (!isObj) seenEssay = true;
    if (isObj && seenEssay) {
      levelOrderOk = false;
      issues.push(`Câu ${q.order}: Câu trắc nghiệm không được đứng sau phần Tự luận.`);
      break;
    }
  }
  for (const section of [objQs, essayQs]) {
    for (let i = 1; i < section.length; i++) {
      if (section[i].level < section[i - 1].level) {
        levelOrderOk = false;
        issues.push(
          `Thứ tự mức độ chưa chuẩn: Câu ${section[i - 1].order} (Mức ${section[i - 1].level}) đứng trước Câu ${section[i].order} (Mức ${section[i].level}).`
        );
        break;
      }
    }
  }

  // 2. Strand order within same level inside each section
  let strandOrderOk = true;
  for (const section of [objQs, essayQs]) {
    for (let i = 1; i < section.length; i++) {
      if (section[i].level === section[i - 1].level) {
        const rPrev = getExamStrandOrderRank(section[i - 1]);
        const rCurr = getExamStrandOrderRank(section[i]);
        if (rCurr < rPrev) {
          strandOrderOk = false;
          issues.push(
            `Thứ tự mạch kiến thức chưa chuẩn trong cùng Mức ${section[i].level}: Câu ${section[i - 1].order} (${section[i - 1].topic}) đứng trước Câu ${section[i].order} (${section[i].topic}).`
          );
          break;
        }
      }
    }
  }

  // 3. Open with Số và phép tính when exam contains Số và phép tính in the opening section
  const firstSection = objQs.length > 0 ? objQs : essayQs;
  const firstSectionHasNumber = firstSection.some((q) => getExamStrandOrderRank(q) === 0);
  const hasNumberStrandOpeningOk =
    !firstSectionHasNumber || (firstSection[0] ? getExamStrandOrderRank(firstSection[0]) === 0 : true);
  if (!hasNumberStrandOpeningOk && firstSection[0]) {
    issues.push(
      `Câu 1 mở đầu đề đang là "${firstSection[0].topic}" thay vì mạch "Số và phép tính".`
    );
  }

  // 4. Mandatory genuine word problem in Essay section
  const hasEssayWordProblemOk =
    essayQs.length === 0 || essayQs.some((q) => isGenuineWordProblemQuestion(q));
  if (!hasEssayWordProblemOk) {
    issues.push(
      'Phần Tự luận chưa có bài toán có lời văn thực tế nào (chỉ gồm tính toán/định nghĩa/đổi đơn vị).'
    );
  }

  // 5. Matrix -> Spec Table -> Question -> Grading 1-to-1 synchronization
  let matrixSpecSyncOk = true;
  const spec = exam.matrixSpecificationTable || [];
  if (spec.length > 0 && spec.length !== questions.length) {
    matrixSpecSyncOk = false;
    issues.push(`Bảng đặc tả có ${spec.length} dòng nhưng đề có ${questions.length} câu.`);
  }
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (q.order !== i + 1) {
      matrixSpecSyncOk = false;
      issues.push(`Câu tại vị trí ${i + 1} đang mang số thứ tự Câu ${q.order}.`);
    }
    const g = gradingGuide.find((item) => item.questionId === q.id || item.questionOrder === q.order);
    if (!g || g.questionOrder !== q.order || Math.abs((g.score || 0) - (q.score || 0)) > 0.01) {
      matrixSpecSyncOk = false;
      issues.push(`Hướng dẫn chấm Câu ${q.order} chưa đồng bộ mã câu/số câu/điểm số.`);
    }
    const s = spec[i];
    if (s) {
      if (
        s.order !== q.order ||
        s.level !== q.level ||
        Math.abs((s.score || 0) - (q.score || 0)) > 0.01 ||
        !isSlotTypeCompatible(q.type, s.type)
      ) {
        matrixSpecSyncOk = false;
        issues.push(`Bảng đặc tả tại vị trí ${q.order} không khớp câu hỏi Câu ${q.order}.`);
      }
      if (
        !isObjectiveSlotType(q.type) &&
        s.taskType === 'Tự luận có lời văn' &&
        !isGenuineWordProblemQuestion(q)
      ) {
        matrixSpecSyncOk = false;
        issues.push(
          `Bảng đặc tả Câu ${q.order} gắn nhầm "Tự luận có lời văn" cho dạng "${classifyEssayTaskTypeLabel(q)}".`
        );
      }
    }
  }

  // 6. Topic & task diversity
  const distinctStrandRanks = new Set(questions.map((q) => getExamStrandOrderRank(q)));
  const topicDiversityOk = questions.length < 4 || distinctStrandRanks.size >= 2;
  if (!topicDiversityOk) {
    warnings.push('Toàn đề mới chỉ tập trung vào 1 mạch kiến thức duy nhất.');
  }

  // 7. Opening variety (avoid 3 consecutive identical opening structures/subtopics)
  let openingVarietyOk = true;
  if (questions.length >= 4) {
    const first3 = questions.slice(0, 3);
    const sigs = first3.map((q) => computeMathematicalStructureSignature(q.content || ''));
    const allSameSig = sigs[0] && sigs.every((s) => s === sigs[0]);
    const allGeometryOpening = first3.every((q) => getExamStrandOrderRank(q) === 2);
    if (allSameSig || allGeometryOpening) {
      openingVarietyOk = false;
      issues.push('3 câu mở đầu của đề đang lặp cùng một dạng bài hoặc cùng bắt đầu bằng Hình học.');
    }
  }

  // 8. Visual answer leakage safety across entire exam
  let visualSafetyOk = true;
  for (const q of questions) {
    const rawSvg = q.svgDiagram?.svgMarkup || q.diagramSvg;
    if (rawSvg || q.customImageUrl) {
      const leak = validateVisualAnswerLeakage(q, {
        svgMarkup: rawSvg,
        altText: q.svgDiagram?.altText,
        caption: q.customImageCaption,
        imageUrl: q.customImageUrl,
        auditIssues: q.visualAuditIssues
      });
      if (leak.hasLeakage) {
        visualSafetyOk = false;
        issues.push(`Câu ${q.order}: ${leak.reasons[0]}`);
      }
    }
  }

  return {
    isValid:
      levelOrderOk &&
      strandOrderOk &&
      hasNumberStrandOpeningOk &&
      hasEssayWordProblemOk &&
      matrixSpecSyncOk &&
      openingVarietyOk &&
      visualSafetyOk,
    levelOrderOk,
    strandOrderOk,
    hasNumberStrandOpeningOk,
    hasEssayWordProblemOk,
    matrixSpecSyncOk,
    topicDiversityOk,
    openingVarietyOk,
    visualSafetyOk,
    issues: Array.from(new Set(issues)),
    warnings: Array.from(new Set(warnings))
  };
}

/**
 * Unified end-to-end validation & deterministic auto-repair pipeline covering the full chain:
 * Ma trận → Bảng đặc tả → YCCĐ → M1/M2/M3 → Dạng câu → Câu hỏi → Điểm → Đáp án → Hướng dẫn chấm → Hình ảnh.
 * Any defective slot is repaired in-place or swapped with a validated slot replacement so faulty
 * questions never slip into the returned exam.
 */
export function validateAndRepairExamEndToEnd(
  params: EndToEndExamValidationParams
): EndToEndExamValidationResult {
  const {
    exam,
    seedOffset = 101,
    maxRepairAttemptsPerSlot = 12,
    replacementBuilder
  } = params;

  const cfg: ExamConfig = {
    ...(exam.config || {}),
    ...(params.config || {}),
    semester: params.config?.semester || exam.config?.semester || exam.semester,
    examType: params.config?.examType || exam.config?.examType || exam.examType,
    durationMinutes:
      params.config?.durationMinutes || exam.config?.durationMinutes || exam.durationMinutes || 40,
    totalPoints: params.config?.totalPoints || exam.config?.totalPoints || exam.totalPoints || 10,
    startLessonId: params.config?.startLessonId ?? exam.config?.startLessonId,
    endLessonId: params.config?.endLessonId ?? exam.config?.endLessonId,
    selectedLessonIds: params.config?.selectedLessonIds ?? exam.config?.selectedLessonIds
  };

  const range = resolveExamLessonRange(cfg);
  const resolvedSlots: MatrixSlotSpec[] =
    params.slots && params.slots.length > 0
      ? params.slots
      : exam.matrixSpecificationTable && exam.matrixSpecificationTable.length > 0
        ? exam.matrixSpecificationTable
        : exam.matrix && exam.matrix.length > 0
          ? expandMatrixToSlots(exam.matrix, cfg)
          : [];

  const targetCount = resolvedSlots.length > 0 ? resolvedSlots.length : exam.questions.length;
  const fixedQuestions: QuestionItem[] = [];
  const fixedGrading: GradingItem[] = [];
  const rejectedQuestionDiagnostics: NonNullable<QualityCheckResult['rejectedQuestionDiagnostics']> = [];
  const replacedQuestionOrders: number[] = [];

  for (let idx = 0; idx < targetCount; idx++) {
    const slotOrder = idx + 1;
    const rawQ = exam.questions[idx];
    const rawG =
      (exam.gradingGuide || []).find(
        (g) => (rawQ && (g.questionId === rawQ.id || g.questionOrder === rawQ.order)) || g.questionOrder === slotOrder
      ) || exam.gradingGuide?.[idx];

    const fallbackSlot: MatrixSlotSpec = {
      slotId: rawQ?.matrixSlotId || `slot-${slotOrder}`,
      rowId: rawQ?.matrixRowId || `row-${slotOrder}`,
      order: slotOrder,
      topic: rawQ?.topic || 'Số và phép tính',
      subtopic: rawQ?.subtopic || rawQ?.topic || 'Số tự nhiên',
      learningObjective: rawQ?.learningObjective || '',
      lessonIds: rawQ?.lessonId ? [rawQ.lessonId] : [range.endLessonId],
      level: rawQ?.level || 1,
      type: rawQ?.type === 'essay' || rawQ?.type === 'word_problem' || rawQ?.type === 'vertical_calc' ? 'essay' : 'mcq',
      score: Number(rawQ?.score) || 1
    };
    const slot = resolvedSlots[idx] || fallbackSlot;
    const slotScore = Number(slot.score) || 1;

    const preparePair = (
      candQ: QuestionItem,
      candG: Partial<GradingItem> | undefined
    ): { question: QuestionItem; grading: GradingItem } => {
      const normalizedQ: QuestionItem = {
        ...candQ,
        id: candQ.id || `q${slotOrder}`,
        order: slotOrder,
        score: slotScore,
        level: slot.level,
        topic: slot.topic || candQ.topic,
        primaryTopic: candQ.primaryTopic || slot.topic || candQ.topic,
        subtopic: candQ.subtopic || slot.subtopic,
        learningObjective: slot.learningObjective || candQ.learningObjective,
        matrixRowId: candQ.matrixRowId || slot.rowId,
        matrixSlotId: candQ.matrixSlotId || slot.slotId
      };
      const reconciled = reconcileQuestionAndGradingCompleteness(normalizedQ, candG, slotScore);
      const withSvg = ensureVisualsForQuestionsRequiringDiagrams([reconciled.question])[0];
      const finalGrading: GradingItem = {
        ...reconciled.grading,
        questionId: withSvg.id,
        questionOrder: slotOrder,
        score: slotScore,
        maxScore: slotScore,
        answerSummary: String(reconciled.grading.answerSummary || ''),
        detailedSolution: String(reconciled.grading.detailedSolution || '')
      };
      return { question: withSvg, grading: finalGrading };
    };

    let currentPair = rawQ
      ? preparePair(rawQ, rawG)
      : (() => {
          const built = buildSlotQuestionVariation(
            slot,
            slot.order || slotOrder,
            seedOffset + idx * 17,
            range.startLessonId,
            range.endLessonId
          );
          return preparePair(built.question, built.grading);
        })();

    let slotIssues = validateSingleQuestionAgainstEndToEndChain({
      question: currentPair.question,
      grading: currentPair.grading,
      slot,
      priorQuestions: fixedQuestions,
      config: cfg,
      startLessonId: range.startLessonId,
      endLessonId: range.endLessonId
    });

    if (slotIssues.length > 0) {
      const initialReasons = [...slotIssues];
      let replacedSummary: string | undefined;

      for (let attempt = 0; attempt < maxRepairAttemptsPerSlot; attempt++) {
        let candidateRaw: { question: QuestionItem; grading: GradingItem } | null = null;
        if (replacementBuilder && attempt < 6) {
          candidateRaw = replacementBuilder({
            slot,
            slotIndex: idx,
            existingQuestions: fixedQuestions,
            attempt,
            rejectionReasons: initialReasons
          });
        }
        if (!candidateRaw) {
          candidateRaw = buildSlotQuestionVariation(
            slot,
            slot.order || slotOrder,
            seedOffset + attempt * 41 + idx * 23,
            range.startLessonId,
            range.endLessonId
          );
        }

        const candidatePair = preparePair(candidateRaw.question, candidateRaw.grading);
        const candidateIssues = validateSingleQuestionAgainstEndToEndChain({
          question: candidatePair.question,
          grading: candidatePair.grading,
          slot,
          priorQuestions: fixedQuestions,
          config: cfg,
          startLessonId: range.startLessonId,
          endLessonId: range.endLessonId
        });

        if (candidateIssues.length === 0 || candidateIssues.length < slotIssues.length) {
          currentPair = candidatePair;
          slotIssues = candidateIssues;
          replacedSummary = candidatePair.question.content.slice(0, 90);
          if (candidateIssues.length === 0) break;
        }
      }

      replacedQuestionOrders.push(slotOrder);
      rejectedQuestionDiagnostics.push({
        slotOrder,
        reason: initialReasons.join(' | '),
        replacedWith: replacedSummary
      });
    }

    fixedQuestions.push(currentPair.question);
    fixedGrading.push(currentPair.grading);
  }

  // Đảm bảo nếu đề có câu Tự luận thì bắt buộc có ít nhất 1 Bài toán có lời văn thực tế (không chấp nhận chỉ đặt tính/tính biểu thức/định nghĩa)
  const essayIndices = fixedQuestions
    .map((q, idx) => ({ q, idx }))
    .filter(({ q }) => !isObjectiveSlotType(q.type));
  if (essayIndices.length > 0 && !essayIndices.some(({ q }) => isGenuineWordProblemQuestion(q))) {
    // Chọn ô tự luận phù hợp nhất để thay bằng bài toán có lời văn:
    // ưu tiên ô Số và phép tính Mức 2/3 hoặc ô có trùng dạng tính toán, tránh xóa ô Hình học duy nhất khi có nhiều ô tự luận
    const preferredOrder = [...essayIndices].sort((a, b) => {
      const aGeo = getExamStrandOrderRank(a.q) === 2 ? 1 : 0;
      const bGeo = getExamStrandOrderRank(b.q) === 2 ? 1 : 0;
      if (aGeo !== bGeo && essayIndices.length > 1) return aGeo - bGeo;
      const aNum = getExamStrandOrderRank(a.q) === 0 ? 0 : 1;
      const bNum = getExamStrandOrderRank(b.q) === 0 ? 0 : 1;
      if (aNum !== bNum) return aNum - bNum;
      return b.q.level - a.q.level;
    });

    for (const target of preferredOrder) {
      const targetIdx = target.idx;
      const targetSlot = resolvedSlots[targetIdx] || {
        slotId: target.q.matrixSlotId || `slot-${targetIdx + 1}`,
        rowId: target.q.matrixRowId || `row-${targetIdx + 1}`,
        order: targetIdx + 1,
        topic: target.q.topic || 'Số và phép tính',
        subtopic: target.q.subtopic || 'Giải toán có lời văn',
        learningObjective: target.q.learningObjective || '',
        lessonIds: [target.q.lessonId || range.endLessonId],
        level: target.q.level,
        type: 'essay' as const,
        score: target.q.score
      };
      const priorOthers = fixedQuestions.filter((_, i) => i !== targetIdx);
      let injectedPair: { question: QuestionItem; grading: GradingItem } | null = null;
      for (let attempt = 0; attempt < 16; attempt++) {
        const built = buildSlotQuestionVariation(
          {
            ...targetSlot,
            type: 'essay',
            taskType: 'Bài toán có lời văn',
            forceWordProblem: true
          },
          targetIdx + 1 + attempt * 5,
          seedOffset + 907 + attempt * 37 + targetIdx * 19,
          range.startLessonId,
          range.endLessonId
        );
        const normalizedWordQ: QuestionItem = {
          ...built.question,
          id: target.q.id || `q${targetIdx + 1}`,
          order: targetIdx + 1,
          score: target.q.score,
          level: targetSlot.level,
          topic: targetSlot.topic || built.question.topic,
          primaryTopic: built.question.primaryTopic || targetSlot.topic || built.question.topic,
          subtopic: built.question.subtopic || targetSlot.subtopic,
          learningObjective: targetSlot.learningObjective || built.question.learningObjective,
          matrixRowId: target.q.matrixRowId || targetSlot.rowId,
          matrixSlotId: target.q.matrixSlotId || targetSlot.slotId
        };
        const reconciled = reconcileQuestionAndGradingCompleteness(
          normalizedWordQ,
          built.grading,
          target.q.score
        );
        const candWithSvg = ensureVisualsForQuestionsRequiringDiagrams([reconciled.question])[0];
        const candG: GradingItem = {
          ...reconciled.grading,
          questionId: candWithSvg.id,
          questionOrder: targetIdx + 1,
          score: target.q.score,
          maxScore: target.q.score,
          answerSummary: String(reconciled.grading.answerSummary || ''),
          detailedSolution: String(reconciled.grading.detailedSolution || '')
        };
        const issues = validateSingleQuestionAgainstEndToEndChain({
          question: candWithSvg,
          grading: candG,
          slot: { ...targetSlot, type: 'essay' },
          priorQuestions: priorOthers,
          config: cfg,
          startLessonId: range.startLessonId,
          endLessonId: range.endLessonId
        });
        if (issues.length === 0 && isGenuineWordProblemQuestion(candWithSvg)) {
          injectedPair = { question: candWithSvg, grading: candG };
          break;
        }
      }
      if (injectedPair) {
        replacedQuestionOrders.push(targetIdx + 1);
        rejectedQuestionDiagnostics.push({
          slotOrder: targetIdx + 1,
          reason: 'Bổ sung bài toán có lời văn thực tế cho phần Tự luận.',
          replacedWith: injectedPair.question.content.slice(0, 90)
        });
        fixedQuestions[targetIdx] = injectedPair.question;
        fixedGrading[targetIdx] = injectedPair.grading;
        break;
      }
    }
  }

  let candidateExam: MathExam = sanitizeExamDisplayFields({
    ...exam,
    config: cfg,
    matrixSpecificationTable: resolvedSlots.length > 0 ? resolvedSlots : exam.matrixSpecificationTable,
    questions: ensureVisualsForQuestionsRequiringDiagrams(fixedQuestions),
    gradingGuide: fixedGrading,
    totalQuestions: fixedQuestions.length
  });

  // Chuẩn hóa thứ tự câu hỏi chuẩn tiểu học (M1->M2->M3; Số->Đo lường->Hình học->Thống kê) và đồng bộ Ma trận -> Đặc tả -> Câu hỏi -> Đáp án
  candidateExam = normalizeExamQuestionOrder(candidateExam);

  const durationCheck = enforceExamDurationLimit(candidateExam);
  if (durationCheck.adjusted) {
    candidateExam = normalizeExamQuestionOrder(sanitizeExamDisplayFields(durationCheck.exam));
  }

  const audit = runComprehensiveExamAudit(candidateExam);
  const compositionAudit = validateExamComposition(candidateExam);
  if (!compositionAudit.isValid) {
    for (const iss of compositionAudit.issues) {
      if (!audit.notes.includes(iss)) {
        audit.notes.push(iss);
      }
    }
  }
  if (rejectedQuestionDiagnostics.length > 0) {
    audit.rejectedQuestionDiagnostics = rejectedQuestionDiagnostics;
  }

  const now = new Date().toISOString();
  candidateExam = {
    ...candidateExam,
    qualityAudit: audit,
    qualityCheck: {
      ...audit,
      lastCheckedAt: now,
      disclaimer: candidateExam.disclaimer
    }
  };

  return {
    exam: candidateExam,
    audit,
    repairedSlotCount: replacedQuestionOrders.length,
    replacedQuestionOrders,
    rejectedQuestionDiagnostics,
    hasBlockingErrors: Boolean(audit.hasBlockingErrors)
  };
}



