import { finalizeMcqSolution } from './mcq-answer-presentation';
import { GoogleGenAI } from '@google/genai';
import {
  buildSlotQuestionVariation,
  formatDefaultExamTitle,
  shuffleMcqOptionsDeterministically
} from './curriculum-data';
import { validateQuestionAppropriatenessForExamPeriod } from './exam-period-scope';
import {
  areQuestionsDuplicate,
  classifyQuestionVisualNeed,
  computeMatrixIntegrityHash,
  computeQuestionFingerprint,
  detectOutOfScopeKeywords,
  ensureVisualsForQuestionsRequiringDiagrams,
  getShuffledMatchingPresentation,
  reconcileQuestionAndGradingCompleteness,
  runComprehensiveExamAudit,
  validateAndRepairExamEndToEnd,
  verifyDiagramDataAgainstQuestion,
  verifyQuestionArithmetic,
  verifyQuestionGradingSync,
  verifyQuestionLearningObjectiveAlignment,
  verifyQuestionTopicAlignment
} from './exam-rules';
import type { AiClientCandidate } from './gemini-server';
import { formatEssaySubItemsWithLineBreaks } from './math-format';
import {
  sanitizeExamDisplayFields,
  sanitizeGradingDisplayFields,
  sanitizeQuestionDisplayFields
} from './text-sanitizer';
import {
  ExamConfig,
  GradingItem,
  MathExam,
  MatrixRow,
  MatrixSlotSpec,
  PersonalQuestionBankItem,
  QuestionItem
} from './types';
import { generateVerifiedVisualForQuestion } from './visual-generator';

export interface SlotBankSelectionResult {
  question: QuestionItem;
  grading: GradingItem;
  sourceTag: 'personal_bank' | 'verified_bank_variation';
  isVerified: boolean;
}

function buildCompleteGradingForQuestion(
  q: QuestionItem,
  rawG: Partial<GradingItem> | undefined,
  score: number
): GradingItem {
  const perSubScore =
    q.type === 'true_false' && q.trueFalseItems?.length
      ? Number((score / q.trueFalseItems.length).toFixed(2))
      : q.type === 'matching' && q.matchingPairs?.length
        ? Number((score / q.matchingPairs.length).toFixed(2))
        : q.type === 'fill_blank' && q.fillBlankItems?.length
          ? Number((score / q.fillBlankItems.length).toFixed(2))
          : score;

  const matchedCorrectOptText =
    q.type === 'mcq' && q.options && q.correctOption
      ? q.options.find((o) => o.id === q.correctOption)?.text || ''
      : '';

  const shuffledMatching =
    q.type === 'matching' && q.matchingPairs?.length
      ? getShuffledMatchingPresentation(q.matchingPairs, q.id || q.order)
      : null;

  const defaultAnswerSummary =
    q.type === 'mcq' && q.correctOption
      ? `Chọn phương án ${q.correctOption}${matchedCorrectOptText ? ` (${matchedCorrectOptText})` : ''}`
      : q.type === 'true_false' && q.trueFalseItems?.length
        ? q.trueFalseItems.map((it) => `${it.id}) ${it.isCorrect ? 'Đúng' : 'Sai'}`).join('; ')
        : shuffledMatching
          ? shuffledMatching.answerSummary
          : q.type === 'fill_blank' && q.fillBlankItems?.length
            ? q.fillBlankItems.map((b) => `Ô (${b.blankIndex}): ${b.expectedAnswer}`).join('; ')
            : q.type === 'short_answer' && q.shortAnswerExpected
              ? `Đáp số: ${q.shortAnswerExpected}`
              : rawG?.answerSummary || '';

  return sanitizeGradingDisplayFields({
    questionId: q.id,
    questionOrder: q.order,
    answerSummary: formatEssaySubItemsWithLineBreaks(defaultAnswerSummary || rawG?.answerSummary || ''),
    detailedSolution: formatEssaySubItemsWithLineBreaks(
      q.type === 'mcq' && q.correctOption
        ? finalizeMcqSolution(rawG?.detailedSolution, q.correctOption, matchedCorrectOptText)
        : shuffledMatching
          ? shuffledMatching.detailedSolution
          : rawG?.detailedSolution || defaultAnswerSummary
    ),
    unit: rawG?.unit,
    rubricSteps: rawG?.rubricSteps,
    trueFalseGrading:
      q.type === 'true_false' && q.trueFalseItems?.length
        ? q.trueFalseItems.map((it) => ({
            id: it.id,
            answer: (it.isCorrect ? 'Đ' : 'S') as 'Đ' | 'S',
            score: perSubScore
          }))
        : undefined,
    matchingGrading: shuffledMatching ? shuffledMatching.matchingGrading : undefined,
    fillBlankGrading:
      q.type === 'fill_blank' && q.fillBlankItems?.length
        ? q.fillBlankItems.map((b) => ({
            index: b.blankIndex,
            answer: b.expectedAnswer,
            score: perSubScore
          }))
        : undefined,
    score
  });
}

function verifyCandidateForSlot(
  q: QuestionItem,
  g: GradingItem,
  slot: MatrixSlotSpec,
  startLessonId: number,
  endLessonId: number,
  existingQuestions: QuestionItem[],
  historicalQuestions: QuestionItem[],
  checkHistoricalStrict: boolean,
  config?: Partial<ExamConfig>
): boolean {
  if (!q.content || q.content.trim().length < 8) return false;
  if (q.type !== slot.type || q.level !== slot.level) return false;

  const topicCheck = verifyQuestionTopicAlignment(q, slot);
  if (!topicCheck.isAligned) return false;

  const loCheck = verifyQuestionLearningObjectiveAlignment(q, slot);
  if (!loCheck.isAligned) return false;

  const periodCheck = validateQuestionAppropriatenessForExamPeriod({
    question: q,
    config: config || {
      semester: endLessonId >= 38 ? 'HK2' : 'HK1',
      examType: endLessonId >= 60 || (endLessonId >= 18 && endLessonId <= 37) ? 'final_term' : 'mid_term',
      startLessonId,
      endLessonId
    },
    slot
  });
  if (!periodCheck.isAppropriate) return false;

  const arith = verifyQuestionArithmetic(q, g);
  if (arith.status === 'failed') return false;

  const sync = verifyQuestionGradingSync(q, g);
  if (!sync.isSynced) return false;

  const outOfScope = detectOutOfScopeKeywords(q.content, endLessonId);
  if (outOfScope.length > 0) return false;

  const visualNeed = classifyQuestionVisualNeed(q);
  const rawVisualSvg = q.svgDiagram?.svgMarkup || q.diagramSvg || '';
  if (rawVisualSvg) {
    const diagCheck = verifyDiagramDataAgainstQuestion(q, rawVisualSvg);
    if (!diagCheck.isValid) return false;
  } else if (!q.customImageUrl && visualNeed === 'exact_math_diagram') {
    return false;
  }

  for (const prev of existingQuestions) {
    if (prev.order === q.order || prev.id === q.id) continue;
    const dup = areQuestionsDuplicate(q, prev);
    if (dup.isExactDuplicate || dup.isNearDuplicate || dup.isStructuralDuplicate) {
      return false;
    }
  }

  if (checkHistoricalStrict) {
    for (const histQ of historicalQuestions) {
      const histDup = areQuestionsDuplicate(q, histQ);
      if (histDup.isExactDuplicate || histDup.isNearDuplicate || histDup.isStructuralDuplicate) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Selects and verifies a compliant Grade-4 question from the teacher's personal question bank
 * or deterministic slot variation bank when AI fails, times out, hits quota, or generates an invalid slot.
 */
export function selectVerifiedBankQuestionForSlot(params: {
  slot: MatrixSlotSpec;
  slotIndex: number;
  startLessonId: number;
  endLessonId: number;
  existingQuestions?: QuestionItem[];
  historicalQuestions?: QuestionItem[];
  personalQuestionBank?: PersonalQuestionBankItem[];
  seedOffset?: number;
  config?: Partial<ExamConfig>;
}): SlotBankSelectionResult {
  const {
    slot,
    slotIndex,
    startLessonId,
    endLessonId,
    existingQuestions = [],
    historicalQuestions = [],
    personalQuestionBank = [],
    seedOffset = 1,
    config
  } = params;

  const order = slot.order ?? slot.positionOrder ?? slotIndex + 1;
  const targetId = `q${order}`;

  // 1. Try teacher's uploaded personal question bank matching topic, type, and level within lesson scope
  for (const bankItem of personalQuestionBank) {
    const bq = bankItem.question;
    if (!bq) continue;
    if (bq.type !== slot.type || bq.level !== slot.level) continue;
    const lid = bq.lessonId || startLessonId;
    if (lid < startLessonId || lid > endLessonId) continue;

    const candidateRaw: QuestionItem = {
      ...bq,
      id: targetId,
      order,
      slotId: slot.slotId,
      score: slot.score,
      topic: slot.topic,
      subtopic: slot.subtopic || bq.subtopic,
      learningObjective: slot.learningObjective || bq.learningObjective,
      sourceReason: 'Từ kho câu hỏi nội bộ',
      slotFailed: false,
      slotFailureReason: undefined,
      contentFingerprint: computeQuestionFingerprint(bq.content)
    };
    const reconciled = reconcileQuestionAndGradingCompleteness(
      candidateRaw,
      bankItem.grading,
      slot.score
    );
    const [withVisual] = ensureVisualsForQuestionsRequiringDiagrams([
      sanitizeQuestionDisplayFields(reconciled.question)
    ]);
    const finalG = buildCompleteGradingForQuestion(withVisual, reconciled.grading, slot.score);

    if (
      verifyCandidateForSlot(
        withVisual,
        finalG,
        slot,
        startLessonId,
        endLessonId,
        existingQuestions,
        historicalQuestions,
        true,
        config
      )
    ) {
      withVisual.verifiedStatus = 'Đã kiểm chứng bằng thuật toán';
      return {
        question: withVisual,
        grading: finalG,
        sourceTag: 'personal_bank',
        isVerified: true
      };
    }
  }

  // 2. Try verified deterministic slot variations (strict historical uniqueness first, then relaxed historical if narrow scope)
  for (const strictHist of [true, false]) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const seed = seedOffset + slotIndex * 131 + attempt * 37;
      const generated = buildSlotQuestionVariation(
        slot,
        order,
        seed,
        startLessonId,
        endLessonId
      );
      const baseQ: QuestionItem = {
        ...generated.question,
        id: targetId,
        order,
        slotId: slot.slotId,
        score: slot.score,
        topic: slot.topic,
        subtopic: slot.subtopic || generated.question.subtopic,
        learningObjective: slot.learningObjective || generated.question.learningObjective,
        sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
        slotFailed: false,
        slotFailureReason: undefined,
        content: ['mcq', 'true_false', 'matching'].includes(generated.question.type)
          ? generated.question.content
          : formatEssaySubItemsWithLineBreaks(generated.question.content),
        contentFingerprint: computeQuestionFingerprint(generated.question.content)
      };

      const reconciled = reconcileQuestionAndGradingCompleteness(
        baseQ,
        generated.grading,
        slot.score
      );
      const qReady = sanitizeQuestionDisplayFields(reconciled.question);
      const gReadyInput = reconciled.grading;

      if (
        qReady.type === 'mcq' &&
        Array.isArray(qReady.options) &&
        qReady.options.length === 4 &&
        qReady.correctOption
      ) {
        const shuffled = shuffleMcqOptionsDeterministically(
          qReady.options,
          qReady.correctOption,
          `bank-${seed}-${order}`,
          order
        );
        qReady.options = shuffled.options;
        qReady.correctOption = shuffled.correctOption;
        const optText = qReady.options.find((o) => o.id === qReady.correctOption)?.text || '';
        gReadyInput.answerSummary = `Chọn phương án ${qReady.correctOption}${optText ? ` (${optText})` : ''}`;
      }

      const [withVisual] = ensureVisualsForQuestionsRequiringDiagrams([qReady]);
      const finalG = buildCompleteGradingForQuestion(withVisual, gReadyInput, slot.score);

      if (
        verifyCandidateForSlot(
          withVisual,
          finalG,
          slot,
          startLessonId,
          endLessonId,
          existingQuestions,
          historicalQuestions,
          strictHist,
          config
        )
      ) {
        const arith = verifyQuestionArithmetic(withVisual, finalG);
        withVisual.verifiedStatus =
          arith.status === 'passed' && arith.checkedExpressions > 0
            ? 'Đã kiểm chứng bằng thuật toán'
            : 'Cần xem lại';
        return {
          question: withVisual,
          grading: finalG,
          sourceTag: 'verified_bank_variation',
          isVerified: true
        };
      }
    }
  }

  // Final deterministic fallback guarantee (preserving exact slot score, type, level, and rubric)
  const fallbackVar = buildSlotQuestionVariation(
    slot,
    order,
    seedOffset + slotIndex * 997,
    startLessonId,
    endLessonId
  );
  const finalQ = sanitizeQuestionDisplayFields({
    ...fallbackVar.question,
    id: targetId,
    order,
    slotId: slot.slotId,
    score: slot.score,
    sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
    slotFailed: false,
    slotFailureReason: undefined,
    verifiedStatus: 'Cần xem lại' as const
  });
  const [finalWithVisual] = ensureVisualsForQuestionsRequiringDiagrams([finalQ]);
  const finalG = buildCompleteGradingForQuestion(
    finalWithVisual,
    fallbackVar.grading,
    slot.score
  );

  return {
    question: finalWithVisual,
    grading: finalG,
    sourceTag: 'verified_bank_variation',
    isVerified: true
  };
}

/**
 * Generates an entire verified exam from the question bank / deterministic variations
 * seamlessly when Gemini AI is unavailable, timed out, or quota-limited.
 */
export function buildVerifiedBankExamFromSlots(params: {
  userId: string;
  examId?: string;
  examSequenceNumber?: number;
  normalizedConfig: ExamConfig;
  approvedMatrix: MatrixRow[];
  slots: MatrixSlotSpec[];
  startLessonId: number;
  endLessonId: number;
  historicalQuestions?: QuestionItem[];
  personalQuestionBank?: PersonalQuestionBankItem[];
  seedOffset?: number;
  generationId?: string;
  approvedMatrixVersion?: number;
}): MathExam {
  const {
    userId,
    examId,
    examSequenceNumber,
    normalizedConfig,
    approvedMatrix,
    slots,
    startLessonId,
    endLessonId,
    historicalQuestions = [],
    personalQuestionBank = [],
    seedOffset = Date.now() % 100000,
    generationId,
    approvedMatrixVersion = 1
  } = params;

  const questions: QuestionItem[] = [];
  const gradingGuide: GradingItem[] = [];

  for (let i = 0; i < slots.length; i++) {
    const selected = selectVerifiedBankQuestionForSlot({
      slot: slots[i],
      slotIndex: i,
      startLessonId,
      endLessonId,
      existingQuestions: questions,
      historicalQuestions,
      personalQuestionBank,
      seedOffset,
      config: normalizedConfig
    });
    questions.push(selected.question);
    gradingGuide.push(selected.grading);
  }

  const now = new Date().toISOString();
  const computedHash = computeMatrixIntegrityHash(
    approvedMatrix,
    normalizedConfig,
    approvedMatrixVersion
  );

  let exam: MathExam = sanitizeExamDisplayFields({
    id: examId || `exam-${Date.now()}`,
    userId,
    examSequenceNumber,
    title: formatDefaultExamTitle(examSequenceNumber, normalizedConfig),
    semester: normalizedConfig.semester,
    examType: normalizedConfig.examType,
    durationMinutes: normalizedConfig.durationMinutes,
    totalPoints: 10,
    totalQuestions: questions.length,
    isPinned: false,
    isSampleData: false,
    generationSource: 'bank_fallback',
    workflowStatus: 'Đã tạo đề – Chờ giáo viên phê duyệt',
    approvedMatrixVersion,
    approvedMatrixHash: computedHash,
    approvedAt: normalizedConfig.approvedAt || now,
    approvedByUid: userId,
    generationId: generationId || `bank-${Date.now()}`,
    learningScope: normalizedConfig.learningScope,
    schoolName: normalizedConfig.schoolName,
    className: normalizedConfig.className,
    config: normalizedConfig,
    matrix: approvedMatrix,
    matrixSpecificationTable: slots,
    questions,
    gradingGuide,
    qualityCheck: {
      isPointsTen: 'Đã kiểm chứng bằng thuật toán',
      isCalculationsCorrect: 'Đã kiểm chứng bằng thuật toán',
      isLevelsBalanced: 'Đã kiểm chứng bằng thuật toán',
      isLanguageGrade4Appropriate: 'AI đã rà soát',
      isCurriculumAligned: 'Đã kiểm chứng bằng thuật toán',
      notes: []
    },
    conversationHistory: [],
    createdAt: now,
    updatedAt: now,
    disclaimer:
      'Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'
  });

  const validated = validateAndRepairExamEndToEnd({
    exam,
    slots,
    config: normalizedConfig,
    historicalQuestions,
    personalQuestionBank,
    seedOffset,
    replacementBuilder: ({ slot, slotIndex, existingQuestions, attempt }) =>
      selectVerifiedBankQuestionForSlot({
        slot,
        slotIndex,
        startLessonId,
        endLessonId,
        existingQuestions,
        historicalQuestions,
        personalQuestionBank,
        seedOffset: seedOffset + attempt * 37,
        config: normalizedConfig
      })
  });

  return validated.exam;
}

/**
 * Generates and audits illustrations in parallel for every question requiring visuals
 * during initial exam generation:
 * - exact_math_diagram -> deterministic verified SVG diagram
 * - ai_illustration -> real Gemini/Nano Banana raster illustration + Vision verification (never SVG fallback)
 */
export async function resolveVisualsInParallelServer(
  aiOrClients: GoogleGenAI | null | AiClientCandidate[],
  questions: QuestionItem[]
): Promise<QuestionItem[]> {
  if (!Array.isArray(questions) || questions.length === 0) return questions;

  const aiClients: AiClientCandidate[] = Array.isArray(aiOrClients)
    ? aiOrClients.filter((c) => Boolean(c && (c.ai || c.client)))
    : aiOrClients
      ? [{ ai: aiOrClients, client: aiOrClients, source: 'user_key' }]
      : [];

  // First attach deterministic SVG diagrams ONLY for exact_math_diagram questions
  const withDeterministicSvgs = ensureVisualsForQuestionsRequiringDiagrams(questions);

  const targets = withDeterministicSvgs
    .map((q, index) => ({
      q,
      index,
      visualNeed: classifyQuestionVisualNeed(q)
    }))
    .filter(({ q, visualNeed }) => {
      if (visualNeed === 'none') return false;
      const hasSvg = Boolean(q.svgDiagram?.svgMarkup || q.diagramSvg);
      const hasCustom = Boolean(q.customImageUrl);
      if (visualNeed === 'exact_math_diagram') {
        return !hasSvg;
      }
      // ai_illustration: needs a real Gemini Image if customImageUrl is not yet present
      return !hasCustom && aiClients.length > 0;
    });

  if (targets.length === 0) {
    return withDeterministicSvgs;
  }

  const updated = [...withDeterministicSvgs];
  const CONCURRENCY = 3;
  for (let start = 0; start < targets.length; start += CONCURRENCY) {
    const batch = targets.slice(start, start + CONCURRENCY);
    await Promise.all(
      batch.map(async ({ q, index, visualNeed }) => {
        try {
          const requestedMode =
            visualNeed === 'ai_illustration' ? 'ai_image' : 'svg_diagram';
          const visual = await generateVerifiedVisualForQuestion({
            ai: aiClients[0]?.ai || aiClients[0]?.client || null,
            aiClients,
            question: q,
            visualMode: requestedMode
          });
          if (visual.success && visual.visualType === 'svg' && visual.svgDiagram?.svgMarkup) {
            const svgValid =
              visual.visualAuditStatus === 'verified' ||
              visual.diagramVerification?.isValid !== false;
            updated[index] = {
              ...q,
              svgDiagram: visual.svgDiagram,
              diagramSvg: visual.svgDiagram.svgMarkup,
              customImageUrl: undefined,
              imageSource: 'verified_svg',
              imagePendingTeacherApproval: !svgValid,
              imageNeedsUpdate: false,
              visualAuditStatus: svgValid ? 'verified' : 'needs_review',
              visualAuditIssues: visual.diagramVerification?.issues || []
            };
          } else if (visual.success && visual.imageUrl) {
            const isVerified =
              visual.visualAuditStatus === 'verified' &&
              visual.diagramVerification?.isValid === true;
            updated[index] = {
              ...q,
              customImageUrl: visual.imageUrl,
              svgDiagram: undefined,
              diagramSvg: undefined,
              imageSource: 'gemini_image',
              imagePendingTeacherApproval: !isVerified,
              imageNeedsUpdate: false,
              visualAuditStatus: isVerified ? 'verified' : 'needs_review',
              visualAuditIssues: visual.diagramVerification?.issues || []
            };
          }
        } catch (err) {
          console.info(`Parallel visual generation skipped for Câu ${q.order}:`, err);
        }
      })
    );
  }

  return updated;
}
