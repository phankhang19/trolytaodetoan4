import { verifyBankAccess, guestHistory, rememberGuestExam, withGuestLock } from '@/lib/guest-bank-server';
import { finalizeMcqSolution } from '@/lib/mcq-answer-presentation';
import { generateV6Draft } from '@/lib/v6-bank-server';
import { recentKnownV6History, rememberV6History, V6_HISTORY_RECOVERY_NOTICE } from '@/lib/v6-recent-history-server';
import { V6_ENGINE_RELEASE } from '@/lib/v6-periodic-policy.mjs';
import { v6ErrorResponse, v6JsonResponse } from '@/server/v6-response';
import { GoogleGenAI, Type } from '@google/genai';
import {
  getGeminiClientForUser,
  getImageGenerationClientsForUser,
  GEMINI_MODEL,
  generateGeminiContentWithModelFallback,
  isGeminiQuotaExhaustedError,
  redactSecretsFromText,
  fetchApprovedMatrixFromFirestoreServer,
  fetchUserHistoricalQuestionsFromFirestoreServer
} from '@/lib/gemini-server';
import { validateQuestionAppropriatenessForExamPeriod } from '@/lib/exam-period-scope';
import {
  buildVerifiedBankExamFromSlots,
  resolveVisualsInParallelServer,
  selectVerifiedBankQuestionForSlot
} from '@/lib/exam-fallback-engine';
import { sanitizeExamDisplayFields } from '@/lib/text-sanitizer';
import { raceWithTimeout } from '@/lib/visual-generator';
import {
  EXCEL_REFERENCE_ARCHETYPES,
  GRADE_4_LESSONS,
  SYSTEM_PROMPT_MASCOS_AI,
  buildConfiguredFallbackExam,
  expandMatrixToSlots,
  formatDefaultExamTitle,
  resolveExamLessonRange,
  shuffleMcqOptionsDeterministically,
  validateMatrix
} from '@/lib/curriculum-data';
import {
  areQuestionsDuplicate,
  buildQuestionSlotBlueprints,
  classifyQuestionVisualNeed,
  computeMatrixIntegrityHash,
  computeQuestionFingerprint,
  detectOutOfScopeKeywords,
  enforceExamDurationLimit,
  ensureVisualsForQuestionsRequiringDiagrams,
  getRawOptionValue,
  getShuffledMatchingPresentation,
  reconcileQuestionAndGradingCompleteness,
  runComprehensiveExamAudit,
  validateAndRepairExamEndToEnd,
  verifyDiagramDataAgainstQuestion,
  verifyPedagogicalLevelAlignment,
  verifyQuestionArithmetic,
  verifyQuestionGradingSync,
  verifyQuestionLearningObjectiveAlignment,
  verifyQuestionTopicAlignment
} from '@/lib/exam-rules';
import { formatEssaySubItemsWithLineBreaks } from '@/lib/math-format';
import {
  ExamConfig,
  FillBlankItem,
  GradingItem,
  MatchingPair,
  MathExam,
  MatrixRow,
  MatrixSlotSpec,
  PersonalQuestionBankItem,
  QuestionItem,
  QuestionOption,
  QuestionSourceReason,
  QuestionType,
  TrueFalseSubItem
} from '@/lib/types';

// Short-lived in-memory cache to avoid redundant AI calls when teacher retries identical request
const EXAM_CACHE_TTL_MS = 2 * 60 * 1000;
const EXAM_CACHE_MAX_ENTRIES = 20;
const examGenerationCache = new Map<
  string,
  { cachedAt: number; payload: Record<string, unknown> }
>();

function getCachedExamPayload(cacheKey: string): Record<string, unknown> | null {
  const hit = examGenerationCache.get(cacheKey);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > EXAM_CACHE_TTL_MS) {
    examGenerationCache.delete(cacheKey);
    return null;
  }
  return hit.payload;
}

function setCachedExamPayload(cacheKey: string, payload: Record<string, unknown>): void {
  if (examGenerationCache.size >= EXAM_CACHE_MAX_ENTRIES) {
    const oldestKey = examGenerationCache.keys().next().value;
    if (oldestKey) examGenerationCache.delete(oldestKey);
  }
  examGenerationCache.set(cacheKey, { cachedAt: Date.now(), payload });
}

const examResponseSchema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          order: { type: Type.INTEGER },
          lessonId: { type: Type.INTEGER },
          type: {
            type: Type.STRING,
            enum: [
              'mcq',
              'true_false',
              'matching',
              'fill_blank',
              'short_answer',
              'vertical_calc',
              'essay'
            ]
          },
          level: { type: Type.INTEGER },
          topic: { type: Type.STRING },
          subtopic: { type: Type.STRING },
          content: { type: Type.STRING },
          options: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING, enum: ['A', 'B', 'C', 'D'] },
                text: { type: Type.STRING }
              },
              required: ['id', 'text']
            }
          },
          correctOption: { type: Type.STRING, enum: ['A', 'B', 'C', 'D'] },
          trueFalseItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                statement: { type: Type.STRING },
                isCorrect: { type: Type.BOOLEAN }
              },
              required: ['id', 'statement', 'isCorrect']
            }
          },
          matchingPairs: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                leftText: { type: Type.STRING },
                rightText: { type: Type.STRING }
              },
              required: ['id', 'leftText', 'rightText']
            }
          },
          fillBlankItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                blankIndex: { type: Type.INTEGER },
                expectedAnswer: { type: Type.STRING }
              },
              required: ['blankIndex', 'expectedAnswer']
            }
          },
          shortAnswerExpected: { type: Type.STRING },
          verticalExpressions: {
            type: Type.ARRAY,
            items: { type: Type.STRING }
          },
          score: { type: Type.NUMBER },
          sourceReason: { type: Type.STRING },
          verificationNotes: { type: Type.STRING }
        },
        required: ['id', 'order', 'type', 'level', 'topic', 'content', 'score', 'sourceReason']
      }
    },
    gradingGuide: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          questionId: { type: Type.STRING },
          questionOrder: { type: Type.INTEGER },
          answerSummary: { type: Type.STRING },
          detailedSolution: { type: Type.STRING },
          unit: { type: Type.STRING },
          rubricSteps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                step: { type: Type.INTEGER },
                description: { type: Type.STRING },
                subScore: { type: Type.NUMBER }
              },
              required: ['step', 'description', 'subScore']
            }
          },
          score: { type: Type.NUMBER }
        },
        required: ['questionId', 'questionOrder', 'answerSummary', 'detailedSolution', 'score']
      }
    }
  },
  required: ['title', 'questions', 'gradingGuide']
};

const repairResponseSchema = {
  type: Type.OBJECT,
  properties: {
    questions: examResponseSchema.properties.questions,
    gradingGuide: examResponseSchema.properties.gradingGuide
  },
  required: ['questions', 'gradingGuide']
};

function checkMcqOptionsValid(opts?: QuestionOption[], correctOpt?: string): boolean {
  if (!Array.isArray(opts) || opts.length !== 4) return false;
  if (!correctOpt || !['A', 'B', 'C', 'D'].includes(correctOpt)) return false;
  const vals = opts.map((o) => getRawOptionValue(o).toLowerCase()).filter(Boolean);
  return vals.length === 4 && new Set(vals).size === 4;
}

function validateStructuredQuestionTypeFields(q: QuestionItem, expectedType: QuestionType): string[] {
  const reasons: string[] = [];
  if (q.type !== expectedType) {
    reasons.push(`Dạng câu AI sinh (${q.type}) không khớp vị trí ma trận (${expectedType})`);
  }
  if (expectedType === 'mcq') {
    if (!checkMcqOptionsValid(q.options, q.correctOption)) {
      reasons.push('Trắc nghiệm 4 lựa chọn thiếu 4 phương án A, B, C, D phân biệt hoặc thiếu đáp án đúng');
    }
  } else if (expectedType === 'true_false') {
    if (!Array.isArray(q.trueFalseItems) || q.trueFalseItems.length < 2) {
      reasons.push('Câu Đúng - Sai thiếu danh sách phát biểu (trueFalseItems tối thiểu 2 ý)');
    }
  } else if (expectedType === 'matching') {
    if (!Array.isArray(q.matchingPairs) || q.matchingPairs.length < 2) {
      reasons.push('Câu Nối cột thiếu các cặp nối (matchingPairs tối thiểu 2 cặp)');
    }
  } else if (expectedType === 'fill_blank') {
    if (!Array.isArray(q.fillBlankItems) || q.fillBlankItems.length < 1) {
      reasons.push('Câu Điền khuyết thiếu đáp án cần điền (fillBlankItems)');
    }
  } else if (expectedType === 'short_answer') {
    if (!q.shortAnswerExpected || !String(q.shortAnswerExpected).trim()) {
      reasons.push('Câu Trả lời ngắn thiếu đáp án kỳ vọng (shortAnswerExpected)');
    }
  } else if (expectedType === 'vertical_calc') {
    if (!Array.isArray(q.verticalExpressions) || q.verticalExpressions.length < 1) {
      reasons.push('Câu Đặt tính rồi tính thiếu danh sách phép tính (verticalExpressions)');
    }
  }
  return reasons;
}

function buildStructuredGradingItem(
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
            ? q.fillBlankItems
                .map((b) => `Ô (${b.blankIndex}): ${b.expectedAnswer}`)
                .join('; ')
            : q.type === 'short_answer' && q.shortAnswerExpected
              ? `Đáp số: ${q.shortAnswerExpected}`
              : rawG?.answerSummary || '';

  return {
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
  };
}

async function generateVerifiedQuestionsFromMatrixViaAi(params: {
  ai: GoogleGenAI;
  slots: MatrixSlotSpec[];
  normalizedConfig: ExamConfig;
  range: { startLessonId: number; endLessonId: number };
  uniqueSeed: string;
  variationInstruction: string;
  excludeFingerprints: string[];
  historicalQuestions: QuestionItem[];
  personalQuestionBank: PersonalQuestionBankItem[];
  codeLabel?: string;
}): Promise<{
  title: string;
  questions: QuestionItem[];
  gradingGuide: GradingItem[];
  repairedSlotCount: number;
  narrowScopeWarning: boolean;
  historyDuplicateWarning?: string;
}> {
  const {
    ai,
    slots,
    normalizedConfig,
    range,
    uniqueSeed,
    variationInstruction,
    excludeFingerprints,
    historicalQuestions,
    personalQuestionBank,
    codeLabel = '101'
  } = params;

  const inScopeCatalog =
    normalizedConfig.customLessonTopics && normalizedConfig.customLessonTopics.length > 0
      ? normalizedConfig.customLessonTopics.join('; ')
      : GRADE_4_LESSONS.filter(
          (l) => l.id >= range.startLessonId && l.id <= range.endLessonId && !l.isReview
        )
          .map((l) => `Bài ${l.lessonNumber}: ${l.title}`)
          .join('; ');

  const teacherBankExcerpt =
    personalQuestionBank && personalQuestionBank.length > 0
      ? personalQuestionBank
          .filter((item) => {
            const lid = item.question?.lessonId || 1;
            return lid >= range.startLessonId && lid <= range.endLessonId;
          })
          .slice(0, 12)
          .map(
            (item) =>
              `• [Kho câu hỏi GV - Mức ${item.question.level}] Dạng: "${
                item.solutionStructure || item.question.mathType || ''
              }" | Mẫu tham chiếu: "${item.question.content.slice(0, 120)}"`
          )
          .join('\n')
      : '';

  const inScopeArchetypes = EXCEL_REFERENCE_ARCHETYPES.filter((a) =>
    a.lessonIds.some((id) => id >= range.startLessonId && id <= range.endLessonId)
  )
    .slice(0, 10)
    .map(
      (a) =>
        `• Dạng "${a.mathType}" (Mức ${a.level}): Khuôn mẫu "${a.stemPattern}" | Lưu ý tránh nhiễu: ${a.distractorStrategy}`
    )
    .join('\n');

  // Include compact unique historical stems to reduce prompt latency while avoiding duplicates
  const avoidStemsList = Array.from(
    new Set(
      historicalQuestions
        .map((q) => (q.content || '').trim().slice(0, 100))
        .filter(Boolean)
    )
  ).slice(0, 28);

  // Requirement III.13: Build per-slot question blueprints prior to generation
  const slotBlueprints = buildQuestionSlotBlueprints(slots, normalizedConfig);

  const slotsPromptText = slots
    .map((s, idx) => {
      const bp = slotBlueprints[idx];
      return `- Câu ${idx + 1} (slotId="${s.slotId}"): Mạch="${s.topic}", Đơn vị="${s.subtopic}", Dạng toán="${
        s.mathType || s.subtopic
      }", Thao tác HS="${bp?.studentOperation || s.taskType || 'Vận dụng chuẩn'}", Số bước tính dự kiến=${
        bp?.expectedCalcSteps || 1
      }, Thời gian dự kiến=${bp?.estimatedMinutes || 2} phút, Cần hình minh họa=${
        bp?.requiresVisual ? 'Có' : 'Không'
      }, YCCĐ="${s.learningObjective}", Hình thức BẮT BUỘC="${s.type}", Mức độ BẮT BUỘC=${
        s.level
      }, Điểm=${s.score}`;
    })
    .join('\n');

  const prompt = `
Hãy thiết kế ĐỀ KIỂM TRA MÔN TOÁN LỚP 4 (Mã đề ${codeLabel}, Mã sinh đề: ${uniqueSeed}) bám sát tuyệt đối từng vị trí câu hỏi (Slot) của Ma trận đã duyệt:

1. THÔNG SỐ CẤU HÌNH:
- Kì kiểm tra: ${normalizedConfig.examType === 'mid_term' ? 'Giữa kì' : 'Cuối kì'} - ${normalizedConfig.semester}
- Chương trình: Chương trình Giáo dục phổ thông 2018 môn Toán lớp 4 & Thông tư 27/2020/TT-BGDĐT
- Thời lượng: ${normalizedConfig.durationMinutes} phút (Đảm bảo học sinh lớp 4 hoàn thành vừa sức trong ${normalizedConfig.durationMinutes} phút, không cho đề quá dài)
- Phạm vi kiến thức đã xác nhận: ${normalizedConfig.learningScope} (${inScopeCatalog})
- Yêu cầu bổ sung: ${normalizedConfig.additionalRequirements || 'Không thêm'} (${variationInstruction})
${
  avoidStemsList.length > 0
    ? `- CHỐNG TRÙNG LẶP TOÀN BỘ LỊCH SỬ (BẮT BUỘC): Tuyệt đối KHÔNG lặp lại nguyên văn, không chỉ đổi số hoặc chỉ đổi tên nhân vật/tình huống mà giữ nguyên cấu trúc phép tính của các câu đã dùng sau đây; hãy thay đổi cấu trúc toán học, mối quan hệ dữ kiện và cách đặt câu hỏi:\n  ${avoidStemsList.join('\n  ')}`
    : ''
}

2. THAM CHIẾU CẤU TRÚC CÂU HỎI (Chỉ tham khảo cách đặt câu hỏi, TUYỆT ĐỐI KHÔNG sao chép nguyên văn):
${teacherBankExcerpt ? `Kho câu hỏi Excel do giáo viên tải lên:\n${teacherBankExcerpt}\n` : ''}${inScopeArchetypes}

3. DANH SÁCH ${slots.length} VỊ TRÍ CÂU HỎI (BẮT BUỘC KHỚP TỪNG CÂU 1..${slots.length}):
${slotsPromptText}

4. QUY TẮC BẮT BUỘC CHO TỪNG DẠNG CÂU (type):
- Câu ở vị trí thứ k PHẢI có đúng Hình thức (type), Mức độ (level), Mạch kiến thức (topic), Yêu cầu cần đạt (learningObjective) và Điểm (score) như đã quy định cho Câu thứ k.
- Nếu type = "mcq": Bắt buộc có đúng 4 phương án options A, B, C, D phân biệt và correctOption.
- Nếu type = "true_false": Bắt buộc có mảng trueFalseItems (4 phát biểu a, b, c, d với id, statement, isCorrect).
- Nếu type = "matching": Bắt buộc có mảng matchingPairs (3-4 cặp nối với id, leftText, rightText).
- Nếu type = "fill_blank": Bắt buộc có mảng fillBlankItems (các vị trí ô trống với blankIndex, expectedAnswer).
- Nếu type = "short_answer": Bắt buộc có shortAnswerExpected ghi rõ đáp án ngắn cần điền.
- Nếu type = "vertical_calc": Bắt buộc có mảng verticalExpressions (2-4 phép tính đặt tính rồi tính).
- Nếu type = "essay": Bài toán có lời văn hoặc tự luận vận dụng, có đầy đủ rubricSteps chia điểm từng bước.
- Nếu câu tự luận / trả lời ngắn / đặt tính rồi tính có nhiều ý nhỏ a), b), c)..., BẮT BUỘC xuống dòng (\n) trước mỗi ý a), b), c)...
- Phép tính phải chính xác 100%, không có số âm, phù hợp trình độ học sinh lớp 4.
`;

  const response = await raceWithTimeout(
    generateGeminiContentWithModelFallback(
      ai,
      {
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction: SYSTEM_PROMPT_MASCOS_AI,
          responseMimeType: 'application/json',
          responseSchema: examResponseSchema
        }
      },
      { perAttemptTimeoutMs: 16_000 }
    ),
    42_000,
    'AI_TIMEOUT'
  );

  const parsed = JSON.parse(response.text || '{}');
  if (!Array.isArray(parsed.questions) || parsed.questions.length !== slots.length) {
    throw new Error(
      `MALFORMED_AI_RESPONSE: AI trả về số lượng câu hỏi (${parsed.questions?.length || 0}) chưa khớp với ma trận đã duyệt (${slots.length} câu).`
    );
  }

  const finalQuestions: QuestionItem[] = [];
  const finalGrading: GradingItem[] = [];
  const invalidSlotIndices: Array<{ index: number; reasons: string[] }> = [];
  let narrowScopeWarning = range.endLessonId - range.startLessonId < 3;
  let historyDuplicateWarning: string | undefined;

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const rawQ = parsed.questions[i];
    const rawG =
      (parsed.gradingGuide || []).find(
        (g: GradingItem) => g.questionOrder === i + 1 || g.questionId === rawQ?.id
      ) || parsed.gradingGuide?.[i];

    // Item 4: Do NOT silently relabel type or level if AI generated a mismatched question
    const aiGeneratedType = (rawQ?.type as QuestionType) || slot.type;
    const aiGeneratedLevel =
      typeof rawQ?.level === 'number' && [1, 2, 3].includes(rawQ.level)
        ? (rawQ.level as 1 | 2 | 3)
        : slot.level;

    const baseCandidateQ: QuestionItem = {
      id: `q${i + 1}`,
      order: i + 1,
      slotId: slot.slotId,
      lessonId:
        typeof rawQ?.lessonId === 'number' &&
        rawQ.lessonId >= range.startLessonId &&
        rawQ.lessonId <= range.endLessonId
          ? rawQ.lessonId
          : slot.lessonIds[0] || range.startLessonId,
      type: aiGeneratedType,
      level: aiGeneratedLevel,
      topic: slot.topic,
      subtopic: slot.subtopic,
      mathType: slot.mathType,
      taskType: slot.taskType,
      learningObjective: slot.learningObjective,
      content: ['mcq', 'true_false', 'matching'].includes(aiGeneratedType)
        ? String(rawQ?.content || '').trim()
        : formatEssaySubItemsWithLineBreaks(String(rawQ?.content || '').trim()),
      options: aiGeneratedType === 'mcq' ? rawQ?.options : undefined,
      correctOption: aiGeneratedType === 'mcq' ? rawQ?.correctOption : undefined,
      trueFalseItems: Array.isArray(rawQ?.trueFalseItems)
        ? (rawQ.trueFalseItems as TrueFalseSubItem[])
        : undefined,
      matchingPairs: Array.isArray(rawQ?.matchingPairs)
        ? (rawQ.matchingPairs as MatchingPair[])
        : undefined,
      fillBlankItems: Array.isArray(rawQ?.fillBlankItems)
        ? (rawQ.fillBlankItems as FillBlankItem[])
        : undefined,
      shortAnswerExpected: rawQ?.shortAnswerExpected || undefined,
      verticalExpressions: Array.isArray(rawQ?.verticalExpressions)
        ? rawQ.verticalExpressions
        : undefined,
      score: slot.score,
      sourceReason:
        personalQuestionBank.length > 0
          ? 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu'
          : (rawQ?.sourceReason as QuestionSourceReason) || 'Tham chiếu yêu cầu cần đạt',
      verifiedStatus: 'Cần xem lại',
      verificationNotes: rawQ?.verificationNotes || `${slot.subtopic}`,
      contentFingerprint: computeQuestionFingerprint(rawQ?.content || '')
    };

    // Reconcile AI-returned answer fields BEFORE MCQ shuffling and validation
    const reconciled = reconcileQuestionAndGradingCompleteness(baseCandidateQ, rawG, slot.score);
    const candidateQ: QuestionItem = reconciled.question;
    const reconciledG: Partial<GradingItem> = reconciled.grading;

    if (
      candidateQ.type === 'mcq' &&
      Array.isArray(candidateQ.options) &&
      candidateQ.options.length === 4 &&
      candidateQ.correctOption
    ) {
      const shuffled = shuffleMcqOptionsDeterministically(
        candidateQ.options,
        candidateQ.correctOption,
        `${uniqueSeed}-${codeLabel}-slot-${i + 1}`,
        i + 1
      );
      candidateQ.options = shuffled.options;
      candidateQ.correctOption = shuffled.correctOption;
      const optText = candidateQ.options.find((o) => o.id === candidateQ.correctOption)?.text || '';
      reconciledG.answerSummary = `Chọn phương án ${candidateQ.correctOption}${optText ? ` (${optText})` : ''}`;
    }

    const [candidateQWithVisual] = ensureVisualsForQuestionsRequiringDiagrams([candidateQ]);
    Object.assign(candidateQ, candidateQWithVisual);

    const candidateG = buildStructuredGradingItem(candidateQ, reconciledG, slot.score);

    const slotReasons: string[] = [];
    if (!candidateQ.content || candidateQ.content.length < 8) {
      slotReasons.push('Đề bài trống hoặc quá ngắn');
    }
    if (aiGeneratedLevel !== slot.level) {
      slotReasons.push(`Mức độ AI sinh (Mức ${aiGeneratedLevel}) lệch với vị trí ma trận (Mức ${slot.level})`);
    }

    slotReasons.push(...validateStructuredQuestionTypeFields(candidateQ, slot.type));

    const topicCheck = verifyQuestionTopicAlignment(candidateQ, slot);
    if (!topicCheck.isAligned) {
      slotReasons.push(topicCheck.reason || 'Lệch mạch kiến thức');
    }

    const loCheck = verifyQuestionLearningObjectiveAlignment(candidateQ, slot);
    if (!loCheck.isAligned) {
      slotReasons.push(loCheck.reason || 'Chưa khớp yêu cầu cần đạt của vị trí ma trận');
    }

    const arith = verifyQuestionArithmetic(candidateQ, candidateG);
    if (arith.status === 'failed') {
      slotReasons.push(arith.errors.join('; '));
    } else if (arith.status === 'passed' && arith.checkedExpressions > 0) {
      candidateQ.verifiedStatus = 'Đã kiểm chứng bằng thuật toán';
    } else {
      candidateQ.verifiedStatus = 'Cần xem lại';
    }

    const pedCheck = verifyPedagogicalLevelAlignment(candidateQ, candidateG);
    if (!pedCheck.isAligned && pedCheck.reason) {
      candidateQ.verificationNotes = `${candidateQ.verificationNotes} | ${pedCheck.reason}`;
      candidateQ.verifiedStatus = 'Cần giáo viên xác nhận';
    }

    const gSync = verifyQuestionGradingSync(candidateQ, candidateG);
    if (!gSync.isSynced) {
      slotReasons.push(...gSync.issues);
    }

    const outOfScope = detectOutOfScopeKeywords(candidateQ.content, range.endLessonId);
    if (outOfScope.length > 0) {
      slotReasons.push(`Chứa kiến thức vượt phạm vi Bài ${range.endLessonId}: ${outOfScope[0]}`);
    }

    const periodCheck = validateQuestionAppropriatenessForExamPeriod({
      question: candidateQ,
      config: normalizedConfig,
      slot
    });
    if (!periodCheck.isAppropriate) {
      for (const reason of periodCheck.reasons) {
        if (!slotReasons.includes(reason)) {
          slotReasons.push(reason);
        }
      }
    }

    const rawVisualSvg = candidateQ.svgDiagram?.svgMarkup || candidateQ.diagramSvg || '';
    if (rawVisualSvg) {
      const diagCheck = verifyDiagramDataAgainstQuestion(candidateQ, rawVisualSvg);
      if (!diagCheck.isValid) {
        slotReasons.push(`Hình minh họa chưa khớp dữ liệu: ${diagCheck.issues[0]}`);
      }
    } else if (
      !candidateQ.customImageUrl &&
      classifyQuestionVisualNeed(candidateQ) === 'exact_math_diagram'
    ) {
      slotReasons.push('Đề bài yêu cầu sơ đồ toán học chính xác nhưng chưa tạo được hình minh họa');
    }

    // Intra-exam duplicate check
    for (let j = 0; j < finalQuestions.length; j++) {
      const dup = areQuestionsDuplicate(candidateQ, finalQuestions[j]);
      if (dup.isExactDuplicate || dup.isNearDuplicate || dup.isStructuralDuplicate) {
        slotReasons.push(`Trùng hoặc lặp cấu trúc với Câu ${j + 1} trong cùng đề`);
      }
    }

    // Historical & Cross-Code duplicate check (Item 7: check exact, near, AND structural duplicates)
    for (const histQ of historicalQuestions) {
      const histDup = areQuestionsDuplicate(candidateQ, histQ);
      if (histDup.isExactDuplicate || histDup.isNearDuplicate || histDup.isStructuralDuplicate) {
        slotReasons.push(
          histDup.structureSignature
            ? `Lặp cấu trúc toán học (${histDup.structureSignature}) với câu hỏi trong lịch sử đề`
            : 'Trùng nội dung hoặc chỉ đổi số/nhân vật với câu hỏi trong lịch sử đề'
        );
        break;
      }
    }

    if (slotReasons.length > 0) {
      invalidSlotIndices.push({ index: i, reasons: slotReasons });
      candidateQ.slotFailed = true;
      candidateQ.slotFailureReason = slotReasons.join('; ');
      candidateQ.verifiedStatus = 'Phát hiện lỗi';
      candidateQ.verificationNotes = `Chưa đạt kiểm định: ${slotReasons.join(' | ')}`;
    }

    finalQuestions.push(candidateQ);
    finalGrading.push(candidateG);
  }

  let repairedSlotCount = 0;
  const MAX_SLOT_REGENERATION_ATTEMPTS = 1;

  // Fast 1-pass AI repair for any failing slots, then immediately substitute remaining invalid slots from verified question bank
  for (
    let retryAttempt = 1;
    retryAttempt <= MAX_SLOT_REGENERATION_ATTEMPTS && invalidSlotIndices.length > 0;
    retryAttempt++
  ) {
    const remainingToFix = invalidSlotIndices.filter(({ index }) => finalQuestions[index]?.slotFailed);
    if (remainingToFix.length === 0) break;

    try {
      const repairPrompt = `
Lần thử tạo lại nhanh: Trong đề kiểm tra vừa sinh (Mã đề ${codeLabel}), có ${remainingToFix.length} vị trí câu hỏi chưa vượt qua kiểm định và BẮT BUỘC phải tạo lại hoàn chỉnh:
${remainingToFix
  .map(({ index, reasons }) => {
    const s = slots[index];
    return `- Vị trí Câu ${index + 1}: Mạch="${s.topic}", Đơn vị="${s.subtopic}", Dạng toán="${
      s.mathType || s.subtopic
    }", YCCĐ="${s.learningObjective}", Hình thức BẮT BUỘC="${
      s.type
    }", Mức độ BẮT BUỘC=${s.level}, Điểm=${s.score}. Lỗi cần khắc phục triệt để: ${reasons.join('; ')}`;
  })
  .join('\n')}

YÊU CẦU BẮT BUỘC KHI TẠO LẠI:
- Tạo lại chính xác ${remainingToFix.length} câu hỏi mới (đổi cấu trúc biểu thức, nhiệm vụ và mối quan hệ dữ kiện) cùng hướng dẫn chấm tương ứng theo đúng thứ tự trên.
- Giữ nguyên đầy đủ trường dữ liệu đặc thù theo đúng Hình thức (type) của từng câu:
  + Nếu type="mcq": đủ 4 phương án options (A, B, C, D) phân biệt hoàn toàn và correctOption chính xác.
  + Nếu type="true_false": đủ mảng trueFalseItems (4 ý a, b, c, d với id, statement, isCorrect).
  + Nếu type="matching": đủ mảng matchingPairs (các cặp id, leftText, rightText).
  + Nếu type="fill_blank": đủ mảng fillBlankItems (blankIndex, expectedAnswer).
  + Nếu type="short_answer": đủ shortAnswerExpected.
  + Nếu type="vertical_calc": đủ mảng verticalExpressions.
  + Nếu type="essay": đủ lời giải chi tiết và rubricSteps có tổng điểm bằng đúng điểm câu hỏi.
- Nếu câu tự luận / trả lời ngắn / đặt tính rồi tính có nhiều ý a), b), c)..., BẮT BUỘC mỗi ý xuống một dòng (\n).
- Phép tính phải chính xác tuyệt đối 100%.
`;
      const repairRes = await raceWithTimeout(
        generateGeminiContentWithModelFallback(ai, {
          model: GEMINI_MODEL,
          contents: repairPrompt,
          config: {
            systemInstruction: SYSTEM_PROMPT_MASCOS_AI,
            responseMimeType: 'application/json',
            responseSchema: repairResponseSchema
          }
        }),
        20_000,
        'AI_REPAIR_TIMEOUT'
      );
      const repairParsed = JSON.parse(repairRes.text || '{}');
      if (Array.isArray(repairParsed.questions) && repairParsed.questions.length > 0) {
        remainingToFix.forEach((slotEntry, rIdx) => {
          const { index } = slotEntry;
          const slot = slots[index];
          const rq =
            repairParsed.questions.find(
              (item: { order?: number; id?: string }) =>
                item?.order === index + 1 || item?.id === `q${index + 1}`
            ) || repairParsed.questions[rIdx];
          const rg =
            (repairParsed.gradingGuide || []).find(
              (item: Partial<GradingItem>) =>
                item?.questionOrder === index + 1 || item?.questionId === `q${index + 1}`
            ) || repairParsed.gradingGuide?.[rIdx];
          if (rq && rq.content) {
            const effType: QuestionType = (rq.type as QuestionType) || slot.type;
            const effLevel: 1 | 2 | 3 =
              typeof rq.level === 'number' && [1, 2, 3].includes(rq.level)
                ? (rq.level as 1 | 2 | 3)
                : slot.level;

            const baseRepairedQ: QuestionItem = {
              id: `q${index + 1}`,
              order: index + 1,
              slotId: slot.slotId,
              lessonId: slot.lessonIds[0] || range.startLessonId,
              type: effType,
              level: effLevel,
              topic: slot.topic,
              subtopic: slot.subtopic,
              mathType: slot.mathType,
              taskType: slot.taskType,
              learningObjective: slot.learningObjective,
              content: ['mcq', 'true_false', 'matching'].includes(effType)
                ? String(rq.content).trim()
                : formatEssaySubItemsWithLineBreaks(String(rq.content).trim()),
              options: effType === 'mcq' ? rq.options : undefined,
              correctOption: effType === 'mcq' ? rq.correctOption : undefined,
              trueFalseItems: Array.isArray(rq.trueFalseItems)
                ? (rq.trueFalseItems as TrueFalseSubItem[])
                : undefined,
              matchingPairs: Array.isArray(rq.matchingPairs)
                ? (rq.matchingPairs as MatchingPair[])
                : undefined,
              fillBlankItems: Array.isArray(rq.fillBlankItems)
                ? (rq.fillBlankItems as FillBlankItem[])
                : undefined,
              shortAnswerExpected: rq.shortAnswerExpected || undefined,
              verticalExpressions: Array.isArray(rq.verticalExpressions)
                ? rq.verticalExpressions
                : undefined,
              score: slot.score,
              sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
              verifiedStatus: 'Cần xem lại',
              verificationNotes: rq.verificationNotes || slot.subtopic,
              contentFingerprint: computeQuestionFingerprint(rq.content),
              slotFailed: false,
              slotFailureReason: undefined
            };

            const repReconciled = reconcileQuestionAndGradingCompleteness(baseRepairedQ, rg, slot.score);
            const repairedQ: QuestionItem = repReconciled.question;
            const repGradingInput: Partial<GradingItem> = repReconciled.grading;

            if (
              repairedQ.type === 'mcq' &&
              Array.isArray(repairedQ.options) &&
              repairedQ.options.length === 4 &&
              repairedQ.correctOption
            ) {
              const shuffled = shuffleMcqOptionsDeterministically(
                repairedQ.options,
                repairedQ.correctOption,
                `${uniqueSeed}-${codeLabel}-repair-${retryAttempt}-${index + 1}`,
                index + 1
              );
              repairedQ.options = shuffled.options;
              repairedQ.correctOption = shuffled.correctOption;
              const optText = repairedQ.options.find((o) => o.id === repairedQ.correctOption)?.text || '';
              repGradingInput.answerSummary = `Chọn phương án ${repairedQ.correctOption}${optText ? ` (${optText})` : ''}`;
            }

            const [repairedQWithVisual] = ensureVisualsForQuestionsRequiringDiagrams([repairedQ]);
            Object.assign(repairedQ, repairedQWithVisual);

            const repairedG = buildStructuredGradingItem(repairedQ, repGradingInput, slot.score);
            const recheckReasons: string[] = [];
            if (effType !== slot.type) {
              recheckReasons.push(`Hình thức câu (${effType}) lệch với vị trí đặc tả (${slot.type})`);
            }
            if (effLevel !== slot.level) {
              recheckReasons.push(`Mức độ câu (Mức ${effLevel}) lệch với vị trí đặc tả (Mức ${slot.level})`);
            }
            recheckReasons.push(...validateStructuredQuestionTypeFields(repairedQ, slot.type));
            const recheckTopic = verifyQuestionTopicAlignment(repairedQ, slot);
            if (!recheckTopic.isAligned && recheckTopic.reason) {
              recheckReasons.push(recheckTopic.reason);
            }
            const recheckLo = verifyQuestionLearningObjectiveAlignment(repairedQ, slot);
            if (!recheckLo.isAligned && recheckLo.reason) {
              recheckReasons.push(recheckLo.reason);
            }
            const recheckArith = verifyQuestionArithmetic(repairedQ, repairedG);
            if (recheckArith.status === 'failed') {
              recheckReasons.push(...recheckArith.errors);
            }
            const recheckGSync = verifyQuestionGradingSync(repairedQ, repairedG);
            if (!recheckGSync.isSynced) {
              recheckReasons.push(...recheckGSync.issues);
            }
            const recheckOutOfScope = detectOutOfScopeKeywords(repairedQ.content, range.endLessonId);
            if (recheckOutOfScope.length > 0) {
              recheckReasons.push(`Chứa kiến thức vượt phạm vi Bài ${range.endLessonId}`);
            }
            const repPeriodCheck = validateQuestionAppropriatenessForExamPeriod({
              question: repairedQ,
              config: normalizedConfig,
              slot
            });
            if (!repPeriodCheck.isAppropriate) {
              for (const reason of repPeriodCheck.reasons) {
                if (!recheckReasons.includes(reason)) {
                  recheckReasons.push(reason);
                }
              }
            }
            const repVisualSvg = repairedQ.svgDiagram?.svgMarkup || repairedQ.diagramSvg || '';
            if (repVisualSvg) {
              const diagCheck = verifyDiagramDataAgainstQuestion(repairedQ, repVisualSvg);
              if (!diagCheck.isValid) {
                recheckReasons.push(`Hình minh họa chưa khớp dữ liệu: ${diagCheck.issues[0]}`);
              }
            } else if (
              !repairedQ.customImageUrl &&
              classifyQuestionVisualNeed(repairedQ) === 'exact_math_diagram'
            ) {
              recheckReasons.push('Đề bài yêu cầu sơ đồ toán học chính xác nhưng chưa tạo được hình minh họa');
            }
            for (let j = 0; j < finalQuestions.length; j++) {
              if (j === index) continue;
              const dup = areQuestionsDuplicate(repairedQ, finalQuestions[j]);
              if (dup.isExactDuplicate || dup.isNearDuplicate || dup.isStructuralDuplicate) {
                recheckReasons.push(`Trùng với Câu ${j + 1} trong cùng đề`);
              }
            }
            for (const histQ of historicalQuestions) {
              const histDup = areQuestionsDuplicate(repairedQ, histQ);
              if (histDup.isExactDuplicate || histDup.isNearDuplicate || histDup.isStructuralDuplicate) {
                recheckReasons.push('Trùng nội dung hoặc cấu trúc phép tính với câu hỏi trong lịch sử đề');
                break;
              }
            }

            if (recheckReasons.length === 0) {
              repairedQ.verifiedStatus =
                recheckArith.status === 'passed' && recheckArith.checkedExpressions > 0
                  ? 'Đã kiểm chứng bằng thuật toán'
                  : 'Cần xem lại';
              repairedQ.slotFailed = false;
              repairedQ.slotFailureReason = undefined;
              finalQuestions[index] = repairedQ;
              finalGrading[index] = repairedG;
              repairedSlotCount++;
            } else {
              slotEntry.reasons = recheckReasons;
              narrowScopeWarning = true;
            }
          }
        });
      }
    } catch (repairErr) {
      if (isGeminiQuotaExhaustedError(repairErr)) {
        // All fallback models reached quota limit; stop retrying immediately instead of spamming 429s
        break;
      }
    }
  }

  // Auto-substitute any slot still failing verification with a verified question from the teacher's bank or deterministic variation bank
  for (const { index } of invalidSlotIndices) {
    if (finalQuestions[index]?.slotFailed) {
      const bankReplacement = selectVerifiedBankQuestionForSlot({
        slot: slots[index],
        slotIndex: index,
        startLessonId: range.startLessonId,
        endLessonId: range.endLessonId,
        existingQuestions: finalQuestions,
        historicalQuestions,
        personalQuestionBank,
        seedOffset: Date.now() % 10000 + index * 17,
        config: normalizedConfig
      });
      finalQuestions[index] = bankReplacement.question;
      finalGrading[index] = bankReplacement.grading;
      repairedSlotCount++;
    }
  }

  return {
    title: parsed.title || '',
    questions: finalQuestions,
    gradingGuide: finalGrading,
    repairedSlotCount,
    narrowScopeWarning,
    historyDuplicateWarning
  };
}

export async function POST(req: Request) {
  const access=await verifyBankAccess(req);
  return access.isGuest?withGuestLock(access.uid,()=>generate(req,access)):generate(req,access);
}
async function generate(req: Request, authInfo: Awaited<ReturnType<typeof verifyBankAccess>>) {
  let fallbackCtx: {
    userId: string;
    examId?: string;
    examSequenceNumber?: number;
    normalizedConfig: ExamConfig;
    approvedMatrix: MatrixRow[];
    slots: MatrixSlotSpec[];
    range: { startLessonId: number; endLessonId: number };
    uniqueSeed: string;
    versionNum: number;
    computedHash: string;
    historicalQuestions: QuestionItem[];
    personalQuestionBank: PersonalQuestionBankItem[];
    imageClients: Awaited<ReturnType<typeof getImageGenerationClientsForUser>>;
  } | null = null;

  try {
    if (!authInfo.authenticated) {
      return v6ErrorResponse(
        'AUTH_REQUIRED',
        'Vui lòng xác nhận chế độ khách hoặc đăng nhập Google để tạo đề kiểm tra.',
        401,
        { retryable: false }
      );
    }
    const clientRelease = req.headers.get('X-V6-Engine-Release');
    if (clientRelease && clientRelease !== V6_ENGINE_RELEASE) {
      return v6ErrorResponse(
        'ENGINE_VERSION_MISMATCH',
        'Phiên bản giao diện và máy chủ không khớp. Vui lòng tải lại ứng dụng.',
        409,
        { retryable: false }
      );
    }
    const body = await req.json();
    const {
      config,
      approvedMatrix,
      approvedMatrixVersion,
      approvedMatrixHash,
      approvedAt,
      generationSeed,
      variationSeed,
      variationMode,
      excludeFingerprints = [],
      avoidQuestionFingerprints = [],
      historicalQuestions: clientHistoricalQuestions = [],
      personalQuestionBank: clientPersonalQuestionBank = [],
      generateCode102Only = false,
      code101Questions = [],
      useSampleData = false
    }: {
      config: Partial<ExamConfig>;
      approvedMatrix?: MatrixRow[];
      approvedMatrixVersion?: number;
      approvedMatrixHash?: string;
      approvedAt?: string;
      generationSeed?: string;
      variationSeed?: string;
      variationMode?: 'keep_matrix' | 'change_context' | 'diverse_tasks' | 'alternative_matrix';
      excludeFingerprints?: string[];
      avoidQuestionFingerprints?: string[];
      historicalQuestions?: QuestionItem[];
      personalQuestionBank?: PersonalQuestionBankItem[];
      generateCode102Only?: boolean;
      code101Questions?: QuestionItem[];
      useSampleData?: boolean;
    } = body;

    if (authInfo.isGuest && useSampleData) {
      return v6ErrorResponse('MATRIX_VALIDATION_FAILED', 'Chế độ khách chỉ tạo đề đã kiểm định từ V6.', 400, { retryable: false });
    }
    if (typeof useSampleData !== 'boolean') {
      return v6ErrorResponse('MATRIX_VALIDATION_FAILED', 'Tham số useSampleData không hợp lệ.', 400, { retryable: false });
    }

    const userId = authInfo.uid;
    const range = resolveExamLessonRange(config);
    const format = config?.format || 'mcq_and_essay';
    let mcqCount = typeof config?.mcqCount === 'number' ? config.mcqCount : 6;
    let essayCount = typeof config?.essayCount === 'number' ? config.essayCount : 4;

    if (format === 'mcq_only') {
      mcqCount = mcqCount + essayCount || 10;
      essayCount = 0;
    } else if (format === 'essay_only') {
      essayCount = mcqCount + essayCount || 10;
      mcqCount = 0;
    }

    const defaultLearningScope = `Từ Bài ${range.startLessonId} đến Bài ${range.endLessonId} (Chương trình Toán 4 - GDPT 2018)`;

    const normalizedConfig: ExamConfig = {
      semester: config?.semester || 'HK1',
      examType: config?.examType || 'mid_term',
      durationMinutes: config?.durationMinutes || 40,
      totalPoints: 10,
      format,
      aiTone: config?.aiTone || 'friendly',
      startLessonId: range.startLessonId,
      endLessonId: range.endLessonId,
      selectedLessonIds: range.selectedLessonIds,
      customLessonTopics: config?.customLessonTopics,
      learningScope: config?.learningScope || defaultLearningScope,
      levelDistribution: config?.levelDistribution || { level1: 40, level2: 40, level3: 20 },
      levelQuestionCounts: config?.levelQuestionCounts,
      levelRatioMode: config?.levelRatioMode,
      codeCount: config?.codeCount,
      mcqCount,
      essayCount,
      mcqTotalPoints: config?.mcqTotalPoints,
      essayTotalPoints: config?.essayTotalPoints,
      schoolName: body.schoolName || config?.schoolName || '',
      className: body.className || config?.className || '4A',
      additionalRequirements: config?.additionalRequirements,
      collectedFields: config?.collectedFields,
      approvedMatrixVersion: approvedMatrixVersion || config?.approvedMatrixVersion || 1,
      approvedAt: approvedAt || config?.approvedAt || new Date().toISOString()
    };

    // Strict Matrix Approval Gate on Backend (Requirement I.1: applies to ALL exam generations including 102, 103...)
    if (!approvedMatrix || !Array.isArray(approvedMatrix) || approvedMatrix.length === 0) {
      return v6ErrorResponse(
        'MATRIX_NOT_APPROVED',
        'Ma trận đề chưa được phê duyệt. Thầy/Cô cần nhấn "Phê duyệt ma trận & Tạo đề" trước khi sinh đề kiểm tra.',
        400,
        { retryable: false }
      );
    }

    const matrixValidation = validateMatrix(approvedMatrix, normalizedConfig);
    if (!matrixValidation.isValid) {
      return v6ErrorResponse(
        'MATRIX_INVALID',
        `Ma trận chưa hợp lệ nên chưa thể sinh đề: ${matrixValidation.errors
          .map((e) => e.message)
          .join('; ')}`,
        400,
        { retryable: false, extra: { validation: matrixValidation } }
      );
    }

    const versionNum = approvedMatrixVersion || config?.approvedMatrixVersion || 1;
    const computedHash = computeMatrixIntegrityHash(approvedMatrix, normalizedConfig, versionNum);
    const effectiveApprovedHash = approvedMatrixHash || config?.approvedMatrixHash || '';

    // Never skip hash verification when generating an official exam (including subsequent codes 102, 103...)
    if (!useSampleData && (!effectiveApprovedHash || effectiveApprovedHash !== computedHash)) {
      return v6ErrorResponse(
        'MATRIX_HASH_MISMATCH',
        'Thiếu mã xác nhận toàn vẹn ma trận hoặc ma trận đã thay đổi sau khi phê duyệt. Thầy/Cô vui lòng nhấn "Phê duyệt ma trận" lại trước khi tạo đề.',
        400,
        { retryable: false }
      );
    }

    // Verify Firestore approved matrix record when present (allow valid signed-matrix race gracefully)
    const targetExamId = typeof body.examId === 'string' ? body.examId.trim() : '';
    if (!useSampleData && targetExamId && authInfo.idToken) {
      const firestoreMatrixCheck = await fetchApprovedMatrixFromFirestoreServer(
        targetExamId,
        authInfo.idToken
      );
      if (firestoreMatrixCheck.found && firestoreMatrixCheck.data) {
        if (firestoreMatrixCheck.data.userId && firestoreMatrixCheck.data.userId !== userId) {
          return v6ErrorResponse(
            'ACCESS_DENIED',
            'Tài khoản hiện tại không khớp với tài khoản đã phê duyệt ma trận đề này.',
            403,
            { retryable: false, extra: { originalCode: 'FIRESTORE_MATRIX_USER_MISMATCH' } }
          );
        }

        if (
          firestoreMatrixCheck.data.approvedMatrixHash &&
          firestoreMatrixCheck.data.approvedMatrixHash !== computedHash &&
          Number(firestoreMatrixCheck.data.approvedMatrixVersion || 1) >= Number(versionNum)
        ) {
          return v6ErrorResponse(
            'FIRESTORE_MATRIX_HASH_MISMATCH',
            'Nội dung hoặc phiên bản ma trận gửi lên không khớp với bản ma trận đã phê duyệt trên máy chủ. Vui lòng phê duyệt lại ma trận.',
            400,
            { retryable: false }
          );
        }
      }
    }

    normalizedConfig.approvedMatrixHash = computedHash;

    // Item 7: Query the teacher's real historical questions and question bank from Firestore on the server
    let historicalQuestions: QuestionItem[] = Array.isArray(clientHistoricalQuestions)
      ? [...clientHistoricalQuestions]
      : [];
    let personalQuestionBank: PersonalQuestionBankItem[] = Array.isArray(clientPersonalQuestionBank)
      ? [...clientPersonalQuestionBank]
      : [];

    const useV6History=!useSampleData;
    const historyArchiveWarnings: string[] = [];
    let historyPending=false;
    let historyExams: Array<Record<string,unknown>> = Array.isArray(body.historyExams)?body.historyExams:[];
    if(useV6History&&!authInfo.isGuest&&!authInfo.idToken)return v6ErrorResponse('V6_HISTORY_UNAVAILABLE','Thiếu xác thực để kiểm tra lịch sử đề.',503,{retryable:true});
    if(authInfo.isGuest) { historyExams=guestHistory(userId,body.guestUsage).map(e=>({...e})); historicalQuestions=[];personalQuestionBank=[]; }
    if (authInfo.idToken) {
      const serverHistory = await fetchUserHistoricalQuestionsFromFirestoreServer(
        userId,
        authInfo.idToken,
        useV6History?undefined:targetExamId||undefined,
        {includePersonalBank:!useV6History,includeArchivedVersions:!useV6History}
      );
      if(useV6History){
        historyPending=!serverHistory.historyComplete;
        historyArchiveWarnings.push(...serverHistory.archiveWarnings);
        if(historyPending)historyArchiveWarnings.push(V6_HISTORY_RECOVERY_NOTICE);
        const known=recentKnownV6History(userId);
        historyExams=[...serverHistory.historicalExams,...historyExams,...known];
        rememberV6History(userId,serverHistory.historicalExams);
      }else historyExams=[...serverHistory.historicalExams,...historyExams];
      const seenContents = new Set(
        historicalQuestions.map((q) => (q.content || '').trim().toLowerCase())
      );
      for (const rawQ of serverHistory.historicalQuestions) {
        const contentStr = String(rawQ.content || '').trim();
        if (contentStr && !seenContents.has(contentStr.toLowerCase())) {
          seenContents.add(contentStr.toLowerCase());
          historicalQuestions.push(rawQ as unknown as QuestionItem);
        }
      }

      const seenBankIds = new Set(personalQuestionBank.map((b) => b.id));
      for (const rawB of serverHistory.personalQuestionBank) {
        const bId = String(rawB.id || '');
        if (bId && !seenBankIds.has(bId)) {
          seenBankIds.add(bId);
          personalQuestionBank.push(rawB as unknown as PersonalQuestionBankItem);
        }
      }
    }

    const uniqueSeed =
      generationSeed ||
      variationSeed ||
      `gen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const combinedExcludeFingerprints = Array.from(
      new Set([
        ...(excludeFingerprints || []),
        ...(avoidQuestionFingerprints || []),
        ...historicalQuestions.map((q) => q.contentFingerprint || computeQuestionFingerprint(q.content || ''))
      ])
    ).filter(Boolean);

    const wantsDualCodes =
      Boolean(body.wantsDualCodes) ||
      /hai\s*mã\s*đề|101\s*&\s*102|2\s*mã\s*đề/i.test(normalizedConfig.additionalRequirements || '');

    // Explicit Sample Data Mode (ONLY when teacher explicitly clicks "Dùng dữ liệu mẫu")
    if (useSampleData === true) {
      const sampleSlots = expandMatrixToSlots(approvedMatrix, normalizedConfig);
      const rawSampleExam = buildConfiguredFallbackExam(
        userId,
        normalizedConfig,
        approvedMatrix,
        {
          generationSeed: uniqueSeed,
          isSampleData: true,
          excludeFingerprints: combinedExcludeFingerprints
        }
      );
      const validatedSample = validateAndRepairExamEndToEnd({
        exam: rawSampleExam,
        slots: sampleSlots,
        config: normalizedConfig,
        seedOffset: (Date.now() % 10000) + 17
      });
      let sampleExam = validatedSample.exam;
      sampleExam.isSampleData = true;
      sampleExam.approvedMatrixVersion = versionNum;
      sampleExam.approvedMatrixHash = computedHash;
      sampleExam.approvedAt = normalizedConfig.approvedAt;
      sampleExam.approvedByUid = userId;
      sampleExam.workflowStatus = 'Dữ liệu mẫu';

      if (wantsDualCodes || generateCode102Only) {
        const rawSampleExam102 = buildConfiguredFallbackExam(
          userId,
          normalizedConfig,
          approvedMatrix,
          {
            generationSeed: `${uniqueSeed}-code102`,
            isSampleData: true,
            excludeFingerprints: sampleExam.questions.map((q) =>
              computeQuestionFingerprint(q.content)
            )
          }
        );
        const validatedSample102 = validateAndRepairExamEndToEnd({
          exam: rawSampleExam102,
          slots: sampleSlots,
          config: normalizedConfig,
          seedOffset: (Date.now() % 10000) + 102
        });
        const sampleExam102 = validatedSample102.exam;
        sampleExam.examCodes = [
          {
            code: '101',
            label: 'Mã đề 101 (Dữ liệu mẫu)',
            isSampleData: true,
            questions: code101Questions.length > 0 ? code101Questions : sampleExam.questions,
            gradingGuide: sampleExam.gradingGuide,
            qualityAudit: sampleExam.qualityAudit
          },
          {
            code: '102',
            label: 'Mã đề 102 (Dữ liệu mẫu)',
            isSampleData: true,
            questions: sampleExam102.questions,
            gradingGuide: sampleExam102.gradingGuide,
            qualityAudit: sampleExam102.qualityAudit
          }
        ];
        sampleExam.activeExamCode = generateCode102Only ? '102' : '101';
      }

      const audit = sampleExam.qualityAudit || runComprehensiveExamAudit(sampleExam);
      sampleExam.qualityAudit = audit;
      sampleExam.qualityCheck = {
        ...audit,
        lastCheckedAt: new Date().toISOString(),
        disclaimer:
          'Đây là Dữ liệu mẫu minh họa theo ma trận đã duyệt. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'
      };

      sampleExam.versionHistory = [
        {
          versionId: 'v1',
          savedAt: sampleExam.createdAt,
          createdAt: sampleExam.createdAt,
          label: 'Phiên bản v1 (Dữ liệu mẫu)',
          reason: 'Khởi tạo từ dữ liệu mẫu theo ma trận đã duyệt',
          workflowStatus: 'Dữ liệu mẫu',
          config: normalizedConfig,
          matrix: approvedMatrix,
          questions: sampleExam.questions,
          gradingGuide: sampleExam.gradingGuide,
          questionsCount: sampleExam.questions.length,
          totalQuestions: sampleExam.questions.length,
          totalPoints: 10
        }
      ];

      return Response.json({
        exam: sampleExam,
        code102Questions:
          sampleExam.examCodes?.find((c) => c.code === '102')?.questions || sampleExam.questions,
        code102GradingGuide:
          sampleExam.examCodes?.find((c) => c.code === '102')?.gradingGuide ||
          sampleExam.gradingGuide,
        isFallback: true,
        isSampleData: true
      });
    }

    // V6 is the authoritative bank path after the existing authorization/approval gates.
    // All ordinary exam requests use V6. Legacy code remains for source preservation,
    // but a server environment variable cannot switch a real teacher to another engine.
    if (!useSampleData) {
      try {
        const slots = expandMatrixToSlots(approvedMatrix, normalizedConfig);
        const {exam,result}=await generateV6Draft({config:normalizedConfig,matrix:approvedMatrix,slots,userId,examId:body.examId,sequence:body.examSequenceNumber,seed:uniqueSeed,hash:computedHash,version:versionNum,codeCount:generateCode102Only?1:normalizedConfig.codeCount??(wantsDualCodes?2:undefined),history:Array.isArray(body.historyExams)?[]:historicalQuestions,historyExams,excludedFingerprints:[...new Set([...(excludeFingerprints||[]),...(avoidQuestionFingerprints||[])])],existingCodeQuestions:generateCode102Only?code101Questions:[]});
        if(historyArchiveWarnings.length){
          result.warnings=[...new Set([...result.warnings,...historyArchiveWarnings])];
          if(exam.qualityCheck)exam.qualityCheck.notes=[...new Set([...(exam.qualityCheck.notes||[]),...historyArchiveWarnings])];
        }
        let guestUsage;
        if(authInfo.isGuest){exam.isGuestTrial=true;guestUsage=rememberGuestExam(userId,exam,body.guestUsage);}
        else rememberV6History(userId,[exam]);
        const historyNotice=historyPending?{historyPending:true,historyDuplicateWarning:V6_HISTORY_RECOVERY_NOTICE}:{historyPending:false};
        if(generateCode102Only)return v6JsonResponse({...historyNotice,guestUsage,exam,code102Questions:exam.questions,code102GradingGuide:exam.gradingGuide,isFallback:false,isSampleData:false,isComplete:true,bankVersion:result.bankVersion,matrixFingerprint:result.matrixFingerprint,v6Warnings:result.warnings});
        return v6JsonResponse({...historyNotice,guestUsage,exam,isFallback:false,isSampleData:false,isComplete:true,bankVersion:result.bankVersion,matrixFingerprint:result.matrixFingerprint,v6Warnings:result.warnings,v6Coverage:result.coverage});
      }catch(error){const e=error as {message?:string;detail?:unknown};return v6ErrorResponse('MATRIX_INFEASIBLE', e.message||'Ngân hàng V6 chưa đáp ứng đặc tả.', 422, { retryable: false, extra: { originalCode: 'V6_CONSTRAINT_UNSATISFIED', detail: e.detail } });}
    }

    const [ai, imageClients] = await Promise.all([
      getGeminiClientForUser(authInfo),
      getImageGenerationClientsForUser(authInfo)
    ]);
    const slots = expandMatrixToSlots(approvedMatrix, normalizedConfig);
    fallbackCtx = {
      userId,
      examId: body.examId,
      examSequenceNumber:
        typeof body.examSequenceNumber === 'number' && body.examSequenceNumber > 0
          ? Math.round(body.examSequenceNumber)
          : undefined,
      normalizedConfig,
      approvedMatrix,
      slots,
      range,
      uniqueSeed,
      versionNum,
      computedHash,
      historicalQuestions,
      personalQuestionBank,
      imageClients
    };
    const variationInstruction =
      variationMode === 'change_context'
        ? 'Giữ nguyên ma trận và dạng toán nhưng ĐỔI TOÀN BỘ số liệu, tên nhân vật và bối cảnh thực tế.'
        : variationMode === 'diverse_tasks'
          ? 'Giữ nguyên ma trận nhưng ĐA DẠNG HÓA kiểu nhiệm vụ hỏi (ví dụ: điền số, so sánh, tìm lỗi sai, tình huống thực tiễn).'
          : 'Đổi mới cấu trúc số liệu, tên nhân vật và ngữ cảnh thực tế tiểu học Việt Nam.';

    const requestCacheKey =
      generationSeed || variationSeed
        ? `${userId}:${computedHash}:${generateCode102Only ? '102' : wantsDualCodes ? 'dual' : '101'}:${variationMode || 'default'}:${generationSeed || variationSeed}`
        : '';

    if (requestCacheKey) {
      const cached = getCachedExamPayload(requestCacheKey);
      if (cached) {
        return Response.json(cached);
      }
    }

    // Generate Code 102 only for an existing Code 101 exam
    if (generateCode102Only && code101Questions.length > 0) {
      let code102QuestionsOut: QuestionItem[] = [];
      let code102GradingOut: GradingItem[] = [];
      let code102Title = 'Mã đề 102';
      let repaired102 = 0;
      let dupWarning102: string | undefined;
      let usedBankFallback102 = false;

      if (ai) {
        try {
          const code102AiResult = await generateVerifiedQuestionsFromMatrixViaAi({
            ai,
            slots,
            normalizedConfig,
            range,
            uniqueSeed: `${uniqueSeed}-code102`,
            variationInstruction:
              'Tạo Mã đề 102 tương đương độ khó và cùng ma trận với Mã đề 101 nhưng thay đổi cấu trúc biểu thức, số liệu và bối cảnh.',
            excludeFingerprints: [
              ...combinedExcludeFingerprints,
              ...code101Questions.map((q) => computeQuestionFingerprint(q.content))
            ],
            historicalQuestions: [...historicalQuestions, ...code101Questions],
            personalQuestionBank,
            codeLabel: '102'
          });
          code102QuestionsOut = code102AiResult.questions;
          code102GradingOut = code102AiResult.gradingGuide;
          code102Title = code102AiResult.title || code102Title;
          repaired102 = code102AiResult.repairedSlotCount;
          dupWarning102 = code102AiResult.historyDuplicateWarning;
        } catch (err102) {
          console.info(
            '[generate-exam] Code 102 using verified bank fallback:',
            redactSecretsFromText(err102 instanceof Error ? err102.message : String(err102))
          );
          usedBankFallback102 = true;
        }
      } else {
        usedBankFallback102 = true;
      }

      if (usedBankFallback102 || code102QuestionsOut.length !== slots.length) {
        const bank102 = buildVerifiedBankExamFromSlots({
          userId,
          examId: `exam-102-${Date.now()}`,
          normalizedConfig,
          approvedMatrix,
          slots,
          startLessonId: range.startLessonId,
          endLessonId: range.endLessonId,
          historicalQuestions: [...historicalQuestions, ...code101Questions],
          personalQuestionBank,
          seedOffset: (Date.now() % 100000) + 202,
          generationId: `${uniqueSeed}-code102`,
          approvedMatrixVersion: versionNum
        });
        code102QuestionsOut = bank102.questions;
        code102GradingOut = bank102.gradingGuide;
      }

      code102QuestionsOut = await resolveVisualsInParallelServer(imageClients, code102QuestionsOut);

      let tempExam102: MathExam = sanitizeExamDisplayFields({
        id: `exam-102-${Date.now()}`,
        userId,
        title: code102Title,
        semester: normalizedConfig.semester,
        examType: normalizedConfig.examType,
        durationMinutes: normalizedConfig.durationMinutes,
        totalPoints: 10,
        totalQuestions: code102QuestionsOut.length,
        isPinned: false,
        isSampleData: false,
        generationSource: usedBankFallback102 ? 'bank_fallback' : 'ai_verified',
        workflowStatus: 'Đã tạo đề – Chờ giáo viên phê duyệt',
        learningScope: normalizedConfig.learningScope,
        config: normalizedConfig,
        matrix: approvedMatrix,
        questions: code102QuestionsOut,
        gradingGuide: code102GradingOut,
        qualityCheck: {
          isPointsTen: 'Đã kiểm chứng bằng thuật toán',
          isCalculationsCorrect: 'Đã kiểm chứng bằng thuật toán',
          isLevelsBalanced: 'Đã kiểm chứng bằng thuật toán',
          isLanguageGrade4Appropriate: 'AI đã rà soát',
          isCurriculumAligned: 'Đã kiểm chứng bằng thuật toán',
          notes: []
        },
        conversationHistory: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        disclaimer:
          'Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'
      });

      const validated102 = validateAndRepairExamEndToEnd({
        exam: tempExam102,
        slots,
        config: normalizedConfig,
        historicalQuestions: [...historicalQuestions, ...code101Questions],
        personalQuestionBank,
        seedOffset: (Date.now() % 10000) + 202,
        replacementBuilder: ({ slot, slotIndex, existingQuestions, attempt }) =>
          selectVerifiedBankQuestionForSlot({
            slot,
            slotIndex,
            startLessonId: range.startLessonId,
            endLessonId: range.endLessonId,
            existingQuestions,
            historicalQuestions: [...historicalQuestions, ...code101Questions],
            personalQuestionBank,
            seedOffset: (Date.now() % 10000) + 202 + slotIndex * 53 + attempt * 37,
            config: normalizedConfig
          })
      });
      tempExam102 = validated102.exam;
      if (validated102.repairedSlotCount > 0) {
        const repairedVisuals102 = await resolveVisualsInParallelServer(
          imageClients,
          tempExam102.questions
        );
        tempExam102 = sanitizeExamDisplayFields({
          ...tempExam102,
          questions: repairedVisuals102
        });
        const reAudit102 = runComprehensiveExamAudit(tempExam102);
        if (validated102.rejectedQuestionDiagnostics.length > 0) {
          reAudit102.rejectedQuestionDiagnostics = validated102.rejectedQuestionDiagnostics;
        }
        tempExam102.qualityAudit = reAudit102;
        tempExam102.qualityCheck = {
          ...reAudit102,
          lastCheckedAt: new Date().toISOString(),
          disclaimer: tempExam102.disclaimer
        };
      }

      const payload102 = {
        exam: tempExam102,
        code102Questions: tempExam102.questions,
        code102GradingGuide: tempExam102.gradingGuide,
        isFallback: usedBankFallback102,
        isSampleData: false,
        repairedSlotCount: repaired102 + validated102.repairedSlotCount,
        historyDuplicateWarning: dupWarning102
      };
      if (requestCacheKey) setCachedExamPayload(requestCacheKey, payload102);
      return Response.json(payload102);
    }

    // Generate primary Code 101 via AI (with silent automatic fallback to verified bank on error/timeout/quota/missing key)
    let code101Result: {
      title: string;
      questions: QuestionItem[];
      gradingGuide: GradingItem[];
      repairedSlotCount: number;
      narrowScopeWarning: boolean;
      historyDuplicateWarning?: string;
    } | null = null;
    let usedBankFallback = false;

    if (ai) {
      try {
        code101Result = await generateVerifiedQuestionsFromMatrixViaAi({
          ai,
          slots,
          normalizedConfig,
          range,
          uniqueSeed,
          variationInstruction,
          excludeFingerprints: combinedExcludeFingerprints,
          historicalQuestions,
          personalQuestionBank,
          codeLabel: '101'
        });
      } catch (aiGenErr) {
        console.info(
          '[generate-exam] Using verified bank fallback seamlessly:',
          redactSecretsFromText(aiGenErr instanceof Error ? aiGenErr.message : String(aiGenErr))
        );
        usedBankFallback = true;
      }
    } else {
      console.info('[generate-exam] Personal Gemini client unavailable; using verified bank.');
      usedBankFallback = true;
    }

    if (!code101Result || code101Result.questions.length !== slots.length) {
      usedBankFallback = true;
      const bankExam = buildVerifiedBankExamFromSlots({
        userId,
        examId: body.examId,
        examSequenceNumber:
          typeof body.examSequenceNumber === 'number' && body.examSequenceNumber > 0
            ? Math.round(body.examSequenceNumber)
            : undefined,
        normalizedConfig,
        approvedMatrix,
        slots,
        startLessonId: range.startLessonId,
        endLessonId: range.endLessonId,
        historicalQuestions,
        personalQuestionBank,
        seedOffset: Date.now() % 100000,
        generationId: uniqueSeed,
        approvedMatrixVersion: versionNum
      });
      code101Result = {
        title: bankExam.title,
        questions: bankExam.questions,
        gradingGuide: bankExam.gradingGuide,
        repairedSlotCount: 0,
        narrowScopeWarning: range.endLessonId - range.startLessonId < 3
      };
    }

    const requestedSeqNum =
      typeof body.examSequenceNumber === 'number' && body.examSequenceNumber > 0
        ? Math.round(body.examSequenceNumber)
        : undefined;
    const defaultTitle = formatDefaultExamTitle(requestedSeqNum, normalizedConfig);

    // Automatically generate & verify illustrations in parallel for questions requiring visuals
    const questionsWithVisuals = await resolveVisualsInParallelServer(
      imageClients,
      code101Result.questions
    );

    let examResult: MathExam = sanitizeExamDisplayFields({
      id: body.examId || `exam-${Date.now()}`,
      userId,
      examSequenceNumber: requestedSeqNum,
      title: requestedSeqNum ? defaultTitle : code101Result.title || defaultTitle,
      semester: normalizedConfig.semester,
      examType: normalizedConfig.examType,
      durationMinutes: normalizedConfig.durationMinutes,
      totalPoints: 10,
      totalQuestions: questionsWithVisuals.length,
      isPinned: false,
      isSampleData: false,
      generationSource: usedBankFallback ? 'bank_fallback' : 'ai_verified',
      workflowStatus: 'Đã tạo đề – Chờ giáo viên phê duyệt',
      approvedMatrixVersion: versionNum,
      approvedMatrixHash: computedHash,
      approvedAt: normalizedConfig.approvedAt,
      approvedByUid: userId,
      generationId: uniqueSeed,
      learningScope: normalizedConfig.learningScope,
      schoolName: normalizedConfig.schoolName,
      className: normalizedConfig.className,
      config: normalizedConfig,
      matrix: approvedMatrix,
      matrixSpecificationTable: slots,
      questions: questionsWithVisuals,
      gradingGuide: code101Result.gradingGuide,
      qualityCheck: {
        isPointsTen: 'Đã kiểm chứng bằng thuật toán',
        isCalculationsCorrect: 'Cần xem lại',
        isLevelsBalanced: 'Đã kiểm chứng bằng thuật toán',
        isLanguageGrade4Appropriate: 'AI đã rà soát',
        isCurriculumAligned: 'Đã kiểm chứng bằng thuật toán',
        notes: []
      },
      conversationHistory: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      disclaimer:
        'Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'
    });

    // Enforce duration limit if estimated time exceeds durationMinutes
    const durationEnforcement = enforceExamDurationLimit(examResult);
    if (durationEnforcement.adjusted) {
      examResult = durationEnforcement.exam;
    }

    // Unified End-to-End Validation & Auto-Repair Gate across the full specification chain
    const e2eValidation = validateAndRepairExamEndToEnd({
      exam: examResult,
      slots,
      config: normalizedConfig,
      historicalQuestions,
      personalQuestionBank,
      seedOffset: (Date.now() % 10000) + 53,
      replacementBuilder: ({ slot, slotIndex, existingQuestions, attempt }) =>
        selectVerifiedBankQuestionForSlot({
          slot,
          slotIndex,
          startLessonId: range.startLessonId,
          endLessonId: range.endLessonId,
          existingQuestions,
          historicalQuestions,
          personalQuestionBank,
          seedOffset: (Date.now() % 10000) + slotIndex * 53 + attempt * 37,
          config: normalizedConfig
        })
    });

    examResult = e2eValidation.exam;
    if (e2eValidation.repairedSlotCount > 0) {
      examResult = sanitizeExamDisplayFields({
        ...examResult,
        questions: await resolveVisualsInParallelServer(imageClients, examResult.questions)
      });
    }
    let audit = runComprehensiveExamAudit(examResult);
    if (e2eValidation.rejectedQuestionDiagnostics.length > 0) {
      audit.rejectedQuestionDiagnostics = e2eValidation.rejectedQuestionDiagnostics;
    }

    if (audit.hasBlockingErrors || audit.questionAudits.some((qa) => qa.status === 'Phát hiện lỗi')) {
      usedBankFallback = true;
      const fullBankExam = buildVerifiedBankExamFromSlots({
        userId,
        examId: examResult.id,
        examSequenceNumber: requestedSeqNum,
        normalizedConfig,
        approvedMatrix,
        slots,
        startLessonId: range.startLessonId,
        endLessonId: range.endLessonId,
        historicalQuestions,
        personalQuestionBank,
        seedOffset: (Date.now() % 100000) + 509,
        generationId: uniqueSeed,
        approvedMatrixVersion: versionNum
      });
      const bankQuestionsVisual = await resolveVisualsInParallelServer(
        imageClients,
        fullBankExam.questions
      );
      examResult = sanitizeExamDisplayFields({
        ...examResult,
        generationSource: 'bank_fallback',
        questions: bankQuestionsVisual,
        gradingGuide: fullBankExam.gradingGuide
      });
      audit = runComprehensiveExamAudit(examResult);
      if (e2eValidation.rejectedQuestionDiagnostics.length > 0) {
        audit.rejectedQuestionDiagnostics = e2eValidation.rejectedQuestionDiagnostics;
      }
    }

    // Dual Exam Codes (101 & 102)
    if (wantsDualCodes) {
      let code102QuestionsOut: QuestionItem[] = [];
      let code102GradingOut: GradingItem[] = [];
      let used102Bank = false;

      if (ai && !usedBankFallback) {
        try {
          const code102Res = await generateVerifiedQuestionsFromMatrixViaAi({
            ai,
            slots,
            normalizedConfig,
            range,
            uniqueSeed: `${uniqueSeed}-code102`,
            variationInstruction:
              'Tạo Mã đề 102 tương đương độ khó và cùng ma trận với Mã đề 101 nhưng thay đổi cấu trúc biểu thức, số liệu và bối cảnh.',
            excludeFingerprints: [
              ...combinedExcludeFingerprints,
              ...examResult.questions.map((q) => computeQuestionFingerprint(q.content))
            ],
            historicalQuestions: [...historicalQuestions, ...examResult.questions],
            personalQuestionBank,
            codeLabel: '102'
          });
          code102QuestionsOut = code102Res.questions;
          code102GradingOut = code102Res.gradingGuide;
        } catch (errDual) {
          console.info(
            '[generate-exam] Dual Code 102 using verified bank fallback:',
            redactSecretsFromText(errDual instanceof Error ? errDual.message : String(errDual))
          );
          used102Bank = true;
        }
      } else {
        used102Bank = true;
      }

      if (used102Bank || code102QuestionsOut.length !== slots.length) {
        const bank102 = buildVerifiedBankExamFromSlots({
          userId,
          normalizedConfig,
          approvedMatrix,
          slots,
          startLessonId: range.startLessonId,
          endLessonId: range.endLessonId,
          historicalQuestions: [...historicalQuestions, ...examResult.questions],
          personalQuestionBank,
          seedOffset: (Date.now() % 100000) + 307,
          generationId: `${uniqueSeed}-code102`,
          approvedMatrixVersion: versionNum
        });
        code102QuestionsOut = bank102.questions;
        code102GradingOut = bank102.gradingGuide;
      }

      const validatedDual102 = validateAndRepairExamEndToEnd({
        exam: {
          ...examResult,
          questions: code102QuestionsOut,
          gradingGuide: code102GradingOut
        },
        slots,
        config: normalizedConfig,
        historicalQuestions: [...historicalQuestions, ...examResult.questions],
        personalQuestionBank,
        seedOffset: (Date.now() % 10000) + 307,
        replacementBuilder: ({ slot, slotIndex, existingQuestions, attempt }) =>
          selectVerifiedBankQuestionForSlot({
            slot,
            slotIndex,
            startLessonId: range.startLessonId,
            endLessonId: range.endLessonId,
            existingQuestions,
            historicalQuestions: [...historicalQuestions, ...examResult.questions],
            personalQuestionBank,
            seedOffset: (Date.now() % 10000) + 307 + slotIndex * 53 + attempt * 37,
            config: normalizedConfig
          })
      });

      code102QuestionsOut = await resolveVisualsInParallelServer(
        imageClients,
        validatedDual102.exam.questions
      );
      code102GradingOut = validatedDual102.exam.gradingGuide;

      const audit102 = runComprehensiveExamAudit({
        ...examResult,
        questions: code102QuestionsOut,
        gradingGuide: code102GradingOut
      });
      if (validatedDual102.rejectedQuestionDiagnostics.length > 0) {
        audit102.rejectedQuestionDiagnostics = validatedDual102.rejectedQuestionDiagnostics;
      }

      examResult.examCodes = [
        {
          code: '101',
          label: 'Mã đề 101',
          isSampleData: false,
          isApproved: false,
          questions: examResult.questions,
          gradingGuide: examResult.gradingGuide,
          qualityAudit: audit
        },
        {
          code: '102',
          label: 'Mã đề 102',
          isSampleData: false,
          isApproved: false,
          questions: code102QuestionsOut,
          gradingGuide: code102GradingOut,
          qualityAudit: audit102
        }
      ];
      examResult.activeExamCode = '101';
    }

    if (code101Result.narrowScopeWarning) {
      audit.notes.push(
        `Lưu ý: Phạm vi kiến thức đã chọn khá hẹp so với số lượng câu hỏi; giáo viên nên rà soát để đảm bảo độ phong phú của các dạng bài.`
      );
    }

    examResult.workflowStatus = 'Đã tạo đề – Chờ giáo viên phê duyệt';
    examResult.incompleteSlotOrders = undefined;
    examResult.incompleteReason = undefined;

    examResult.qualityAudit = audit;
    examResult.qualityCheck = {
      ...audit,
      lastCheckedAt: new Date().toISOString(),
      disclaimer: examResult.disclaimer
    };

    examResult.versionHistory = [
      {
        versionId: 'v1',
        savedAt: examResult.createdAt,
        createdAt: examResult.createdAt,
        label: 'Phiên bản v1 (Đã tạo đề)',
        reason: 'Sinh đề lần đầu từ ma trận đã phê duyệt',
        workflowStatus: examResult.workflowStatus,
        config: normalizedConfig,
        matrix: approvedMatrix,
        questions: examResult.questions,
        gradingGuide: examResult.gradingGuide,
        questionsCount: examResult.questions.length,
        totalQuestions: examResult.questions.length,
        totalPoints: 10
      }
    ];

    examResult = sanitizeExamDisplayFields(examResult);

    const finalPayload = {
      exam: examResult,
      isFallback: usedBankFallback,
      isSampleData: false,
      isComplete: true,
      repairedSlotCount: code101Result.repairedSlotCount,
      historyDuplicateWarning: code101Result.historyDuplicateWarning
    };
    if (requestCacheKey) {
      setCachedExamPayload(requestCacheKey, finalPayload);
    }

    return v6JsonResponse(finalPayload);
  } catch (error: unknown) {
    console.info(
      '[generate-exam] Seamless verified bank fallback after error:',
      redactSecretsFromText(error instanceof Error ? error.message : String(error))
    );
    if (fallbackCtx) {
      const bankExam = buildVerifiedBankExamFromSlots({
        userId: fallbackCtx.userId,
        examId: fallbackCtx.examId,
        examSequenceNumber: fallbackCtx.examSequenceNumber,
        normalizedConfig: fallbackCtx.normalizedConfig,
        approvedMatrix: fallbackCtx.approvedMatrix,
        slots: fallbackCtx.slots,
        startLessonId: fallbackCtx.range.startLessonId,
        endLessonId: fallbackCtx.range.endLessonId,
        historicalQuestions: fallbackCtx.historicalQuestions,
        personalQuestionBank: fallbackCtx.personalQuestionBank,
        seedOffset: (Date.now() % 100000) + 701,
        generationId: fallbackCtx.uniqueSeed,
        approvedMatrixVersion: fallbackCtx.versionNum
      });
      const visualQuestions = await resolveVisualsInParallelServer(
        fallbackCtx.imageClients,
        bankExam.questions
      );
      const completedExam = sanitizeExamDisplayFields({
        ...bankExam,
        questions: visualQuestions,
        workflowStatus: 'Đã tạo đề – Chờ giáo viên phê duyệt',
        approvedMatrixVersion: fallbackCtx.versionNum,
        approvedMatrixHash: fallbackCtx.computedHash,
        approvedByUid: fallbackCtx.userId
      });
      const bankAudit = runComprehensiveExamAudit(completedExam);
      completedExam.qualityAudit = bankAudit;
      completedExam.qualityCheck = {
        ...bankAudit,
        lastCheckedAt: new Date().toISOString(),
        disclaimer: completedExam.disclaimer
      };
      return v6JsonResponse({
        exam: completedExam,
        isFallback: true,
        isSampleData: false,
        isComplete: true
      });
    }
    return v6ErrorResponse(
      'MATRIX_VALIDATION_FAILED',
      'Không thể khởi tạo cấu hình ma trận. Thầy/Cô vui lòng kiểm tra lại dữ liệu ma trận.',
      400,
      { retryable: false }
    );
  }
}

