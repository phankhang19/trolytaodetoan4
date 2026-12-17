import {
  ConfigFieldKey,
  ExamConfig,
  ExamStep,
  GradingItem,
  ImportConfidenceLevel,
  ImportNumberingDiagnostics,
  MatrixRow,
  MatrixSlotSpec,
  QuestionItem,
  TeacherProfile
} from './types';
import {
  DEFAULT_LESSON_RANGES,
  GRADE_4_LESSONS,
  SUGGESTED_SCOPES_BY_EXAM_TYPE,
  allocateIntegerCountsByPercentage,
  deriveMatrixRowsFromSpecificationSlots,
  expandMatrixToSlots,
  generateInitialMatrixDraft,
  parseTeacherScopeConstraint,
  rebalanceSpecificationSlotsToTen,
  resolveExamLessonRange
} from './curriculum-data';
import { parseQuestionBankDocument } from './import-parsers';

export function getTeacherTitle(profile?: TeacherProfile | null): string {
  if (!profile) return 'Thầy/Cô';
  const honorific = (profile.honorific || '').trim() || 'Thầy/Cô';
  if (honorific === 'Thầy/Cô') return honorific;
  const name = (profile.displayName || '').trim();
  if (!name) return honorific;
  const parts = name.split(/\s+/).filter(Boolean);
  const givenName = parts[parts.length - 1];
  const lowerHonorific = honorific.toLowerCase();
  if (lowerHonorific.includes('thầy')) {
    return `Thầy ${givenName}`;
  }
  if (lowerHonorific.includes('cô')) {
    return `Cô ${givenName}`;
  }
  return `${honorific} ${givenName}`;
}

export function getLessonTitleById(id: number): string {
  const found = GRADE_4_LESSONS.find((l) => l.id === id);
  return found ? found.title : `Bài ${id}`;
}

/**
 * Pure helper for the Dual Range Lesson Slider (Bài 1 -> Bài 73).
 * Ensures startLessonId and endLessonId never cross and stay within [1, 73].
 */
export function clampDualLessonRange(
  nextStart: number,
  nextEnd: number,
  changedThumb: 'start' | 'end' = 'end'
): {
  startLessonId: number;
  endLessonId: number;
  totalLessons: number;
  startTitle: string;
  endTitle: string;
} {
  const maxLesson = GRADE_4_LESSONS.length || 73;
  let s = Math.max(1, Math.min(maxLesson, Math.round(Number(nextStart) || 1)));
  let e = Math.max(1, Math.min(maxLesson, Math.round(Number(nextEnd) || maxLesson)));

  if (changedThumb === 'start' && s > e) {
    s = e;
  } else if (changedThumb === 'end' && e < s) {
    e = s;
  } else if (s > e) {
    const tmp = s;
    s = e;
    e = tmp;
  }

  return {
    startLessonId: s,
    endLessonId: e,
    totalLessons: e - s + 1,
    startTitle: getLessonTitleById(s),
    endTitle: getLessonTitleById(e)
  };
}

/**
 * Pure helper for the Single Ratio Split Slider (Trắc nghiệm vs Tự luận).
 * Keeps mcqCount + essayCount === totalQuestions (integer step 1, never negative/decimal)
 * and automatically updates format if dragged to 0 TL ('mcq_only') or 0 TN ('essay_only').
 */
export function computeFormatSplitFromMcqCount(
  mcqValue: number,
  totalQuestions: number
): {
  mcqCount: number;
  essayCount: number;
  totalQuestions: number;
  format: 'mcq_and_essay' | 'mcq_only' | 'essay_only';
} {
  const total = Math.max(1, Math.min(40, Math.round(Number(totalQuestions) || 10)));
  const mcqCount = Math.max(0, Math.min(total, Math.round(Number(mcqValue) || 0)));
  const essayCount = total - mcqCount;
  const format: 'mcq_and_essay' | 'mcq_only' | 'essay_only' =
    essayCount === 0 ? 'mcq_only' : mcqCount === 0 ? 'essay_only' : 'mcq_and_essay';

  return {
    mcqCount,
    essayCount,
    totalQuestions: total,
    format
  };
}

export function buildScopeSummaryFromRange(startId: number, endId: number): string {
  const s = Math.max(1, Math.min(73, Math.min(startId, endId)));
  const e = Math.max(1, Math.min(73, Math.max(startId, endId)));
  const lessons = GRADE_4_LESSONS.filter((l) => l.id >= s && l.id <= e && !l.isReview);
  const sampleTitles = lessons.slice(0, 5).map((l) => l.title).join('; ');
  return `Từ Bài ${s} (${getLessonTitleById(s)}) đến Bài ${e} (${getLessonTitleById(e)})${
    sampleTitles ? `: ${sampleTitles}${lessons.length > 5 ? '...' : ''}` : ''
  }`;
}

/**
 * Strips Vietnamese diacritics and normalizes text for accent-insensitive search
 */
export function normalizeVietnameseText(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether an ISO timestamp falls within 'all' | 'today' | 'week' | 'month'
 * using real calendar boundaries in local time.
 */
export function isSocialConversationTurn(text: string): boolean {
  const social = normalizeVietnameseText(text);
  return /^(?:(?:xin )?chao(?: ban| em| tro ly| thay| co| ai| chatbot)?|hello|hi|hey|cam on(?: ban| em| tro ly)?|(?:ban|em|tro ly) (?:khoe khong|ten gi|la ai|co the lam gi|co khoe khong)|tam biet)(?: a| nhe| nha| nhieu| rat nhieu)*$/.test(social);
}

export function matchesCalendarTimeRange(
  isoDate: string,
  range: 'all' | 'today' | 'week' | 'month',
  now: Date = new Date()
): boolean {
  if (range === 'all') return true;
  if (!isoDate) return false;
  const target = new Date(isoDate);
  if (Number.isNaN(target.getTime())) return false;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

  if (range === 'today') {
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return target >= startOfToday && target <= endOfToday;
  }

  if (range === 'week') {
    const dayOfWeek = now.getDay();
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const startOfWeek = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - diffToMonday,
      0,
      0,
      0,
      0
    );
    const endOfWeek = new Date(
      startOfWeek.getFullYear(),
      startOfWeek.getMonth(),
      startOfWeek.getDate() + 6,
      23,
      59,
      59,
      999
    );
    return target >= startOfWeek && target <= endOfWeek;
  }

  if (range === 'month') {
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    return target >= startOfMonth && target <= endOfMonth;
  }

  return true;
}

export const ORDERED_CONFIG_FIELDS: ConfigFieldKey[] = [
  'exam_type',
  'learning_scope',
  'duration',
  'question_count',
  'format',
  'level_distribution',
  'additional_requirements'
];

export type TeacherSetupIntentType =
  | 'start_new_exam'
  | 'major_matrix_change'
  | 'adjust_matrix'
  | 'update_config'
  | 'approve_matrix'
  | 'general_qa';

export interface MatrixMajorChangeProposal {
  instruction: string;
  explanation: string;
  proposedConfig: ExamConfig;
  proposedMatrix: MatrixRow[];
  proposedSlots: MatrixSlotSpec[];
  previousTotalQuestions: number;
  newTotalQuestions: number;
  proposedTotalQuestions?: number;
  proposedMcqCount: number;
  proposedEssayCount: number;
}

export interface ConversationStateResult {
  nextStep: ExamStep;
  updatedConfig: ExamConfig;
  assistantReply: string;
  replyText: string;
  fieldKey?: ConfigFieldKey;
  showConfigSummary?: boolean;
  interactiveMatrix?: MatrixRow[];
  quickReplies?: string[];
  customWidget?:
    | 'lesson_range_picker'
    | 'custom_number_input'
    | 'custom_text_input'
    | 'combined_format_stepper'
    | 'level_distribution_stepper';
  customWidgetTarget?: 'duration' | 'question_count' | 'additional_requirements' | 'learning_scope';
  validationError?: string;
  conflictDetected?: boolean;
  detectedIntent?: TeacherSetupIntentType;
  startNewExamRequested?: boolean;
  matrixMajorChangeProposal?: MatrixMajorChangeProposal;
}

export function ensureFullExamConfig(cfg: Partial<ExamConfig>): ExamConfig {
  const semester = cfg.semester || 'HK1';
  const examType = cfg.examType || 'mid_term';
  const { startLessonId, endLessonId, selectedLessonIds } = resolveExamLessonRange({
    ...cfg,
    semester,
    examType
  });
  return {
    semester,
    examType,
    durationMinutes: Number(cfg.durationMinutes) || 40,
    totalPoints: Number(cfg.totalPoints) || 10,
    format: cfg.format || 'mcq_and_essay',
    learningScope:
      cfg.learningScope ||
      (semester === 'HK1' && examType === 'mid_term'
        ? SUGGESTED_SCOPES_BY_EXAM_TYPE.mid_term_hk1
        : semester === 'HK1' && examType === 'final_term'
        ? SUGGESTED_SCOPES_BY_EXAM_TYPE.final_term_hk1
        : semester === 'HK2' && examType === 'mid_term'
        ? SUGGESTED_SCOPES_BY_EXAM_TYPE.mid_term_hk2
        : SUGGESTED_SCOPES_BY_EXAM_TYPE.final_term_hk2),
    startLessonId,
    endLessonId,
    selectedLessonIds,
    customLessonTopics: cfg.customLessonTopics,
    levelDistribution: cfg.levelDistribution || { level1: 40, level2: 40, level3: 20 },
    levelQuestionCounts: cfg.levelQuestionCounts,
    levelRatioMode: cfg.levelRatioMode,
    mcqTotalPoints: cfg.mcqTotalPoints,
    essayTotalPoints: cfg.essayTotalPoints,
    codeCount: cfg.codeCount,
    mcqCount: typeof cfg.mcqCount === 'number' ? cfg.mcqCount : 6,
    essayCount: typeof cfg.essayCount === 'number' ? cfg.essayCount : 4,
    additionalRequirements: cfg.additionalRequirements || 'Không thêm',
    schoolName: cfg.schoolName,
    className: cfg.className,
    collectedFields: cfg.collectedFields || {},
    approvedMatrixVersion: cfg.approvedMatrixVersion,
    approvedMatrixHash: cfg.approvedMatrixHash,
    approvedAt: cfg.approvedAt
  };
}

/**
 * Determines which fields in Partial<ExamConfig> have been explicitly collected
 */
export function getCollectedConfigFields(config: Partial<ExamConfig>): ConfigFieldKey[] {
  const map = config.collectedFields || {};
  const result: ConfigFieldKey[] = [];

  for (const key of ORDERED_CONFIG_FIELDS) {
    if (map[key]) {
      result.push(key);
    }
  }
  return result;
}

/**
 * Finds the next missing configuration step in strict sequence
 */
export function getNextMissingStep(config: Partial<ExamConfig>): ExamStep {
  const collected = new Set(getCollectedConfigFields(config));
  for (const field of ORDERED_CONFIG_FIELDS) {
    if (!collected.has(field)) {
      return field as ExamStep;
    }
  }
  return 'config_confirmation';
}

/**
 * Extracts configuration fields from a natural language message without fabricating defaults
 */
export interface NaturalLanguageConflict {
  field: ConfigFieldKey;
  code:
    | 'question_count_mismatch'
    | 'level_percent_mismatch'
    | 'level_count_mismatch'
    | 'duration_out_of_range'
    | 'question_count_out_of_range';
  message: string;
  quickReplies?: string[];
}

export function extractConfigFromNaturalLanguage(
  rawText: string,
  currentConfig: Partial<ExamConfig> = {}
): {
  configPatch: Partial<ExamConfig>;
  newlyDetectedFields: ConfigFieldKey[];
  conflicts: NaturalLanguageConflict[];
} {
  const lower = String(rawText || '').toLowerCase().trim();
  const norm = normalizeVietnameseText(rawText);
  // Diacritics stripped but punctuation (% , . : - /) preserved so "M1 30%, M2 50%, M3 20%" and "40-40-20" match cleanly
  const normPunct = String(rawText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();

  const patch: Partial<ExamConfig> = {};
  const detected: ConfigFieldKey[] = [];
  const conflicts: NaturalLanguageConflict[] = [];
  const hasConfirmedScope = Boolean(
    currentConfig.collectedFields?.learning_scope &&
      currentConfig.startLessonId &&
      currentConfig.endLessonId
  );

  // 1. Detect exam_type + semester (KHỚP HỌC KÌ II TRƯỚC HỌC KÌ I; chặn 'ii' khớp nhầm 'i')
  const hasMidHk2 =
    lower.includes('set_type_mid_hk2') ||
    /(?:^|[^a-z0-9])(?:giua\s*(?:hoc\s*)?(?:ki|ky|hk)\s*(?:2|ii)|gk\s*2|ghk\s*2|gkii\b)(?![0-9i])/i.test(
      normPunct
    );
  const hasFinalHk2 =
    lower.includes('set_type_final_hk2') ||
    /(?:^|[^a-z0-9])(?:cuoi\s*(?:hoc\s*)?(?:ki|ky|hk)\s*(?:2|ii)|cuoi\s*nam|ck\s*2|chk\s*2|ckii\b)(?![0-9i])/i.test(
      normPunct
    );
  const hasGenericHk2 =
    !hasMidHk2 &&
    !hasFinalHk2 &&
    /(?:^|[^a-z0-9])(?:hoc\s*(?:ki|ky)\s*(?:2|ii)|hk\s*(?:2|ii))(?![0-9i])/i.test(normPunct);

  const hasMidHk1 =
    lower.includes('set_type_mid_hk1') ||
    /(?:^|[^a-z0-9])(?:giua\s*(?:hoc\s*)?(?:ki|ky|hk)\s*(?:1|i)|gk\s*1|ghk\s*1|gki\b)(?![0-9i])/i.test(
      normPunct
    );
  const hasFinalHk1 =
    lower.includes('set_type_final_hk1') ||
    /(?:^|[^a-z0-9])(?:cuoi\s*(?:hoc\s*)?(?:ki|ky|hk)\s*(?:1|i)|ck\s*1|chk\s*1|cki\b)(?![0-9i])/i.test(
      normPunct
    );
  const hasGenericHk1 =
    !hasMidHk1 &&
    !hasFinalHk1 &&
    /(?:^|[^a-z0-9])(?:hoc\s*(?:ki|ky)\s*(?:1|i)|hk\s*(?:1|i))(?![0-9i])/i.test(normPunct);

  const applyExamTypeDefaultRange = (
    semester: 'HK1' | 'HK2',
    examType: 'mid_term' | 'final_term',
    range: { startLessonId: number; endLessonId: number }
  ) => {
    patch.semester = semester;
    patch.examType = examType;
    // KHÔNG tự ghi đè phạm vi bài học nếu giáo viên đã xác nhận phạm vi riêng từ trước cho cùng kỳ kiểm tra
    const isSamePeriod =
      currentConfig.semester === semester && currentConfig.examType === examType;
    if (!hasConfirmedScope || !isSamePeriod) {
      patch.startLessonId = range.startLessonId;
      patch.endLessonId = range.endLessonId;
      patch.learningScope = buildScopeSummaryFromRange(range.startLessonId, range.endLessonId);
    }
    detected.push('exam_type');
  };

  if (hasMidHk2) {
    applyExamTypeDefaultRange('HK2', 'mid_term', DEFAULT_LESSON_RANGES.mid_term_hk2);
  } else if (hasFinalHk2 || hasGenericHk2) {
    applyExamTypeDefaultRange('HK2', 'final_term', DEFAULT_LESSON_RANGES.final_term_hk2);
  } else if (hasMidHk1) {
    applyExamTypeDefaultRange('HK1', 'mid_term', DEFAULT_LESSON_RANGES.mid_term_hk1);
  } else if (hasFinalHk1 || hasGenericHk1) {
    applyExamTypeDefaultRange('HK1', 'final_term', DEFAULT_LESSON_RANGES.final_term_hk1);
  }

  // 2. Detect explicit lesson range or scope confirmation
  const effectiveSemester = patch.semester || currentConfig.semester || 'HK1';
  const effectiveExamType = patch.examType || currentConfig.examType || 'mid_term';
  const defaultRange =
    effectiveSemester === 'HK1' && effectiveExamType === 'mid_term'
      ? DEFAULT_LESSON_RANGES.mid_term_hk1
      : effectiveSemester === 'HK1' && effectiveExamType === 'final_term'
        ? DEFAULT_LESSON_RANGES.final_term_hk1
        : effectiveSemester === 'HK2' && effectiveExamType === 'mid_term'
          ? DEFAULT_LESSON_RANGES.mid_term_hk2
          : DEFAULT_LESSON_RANGES.final_term_hk2;

  if (
    lower.includes('scope_default') ||
    lower.includes('theo phạm vi gợi ý') ||
    lower.includes('đồng ý phạm vi gợi ý') ||
    lower.includes('theo chủ đề gợi ý ct gdpt 2018') ||
    /\btheo pham vi goi y\b/.test(norm)
  ) {
    patch.startLessonId = defaultRange.startLessonId;
    patch.endLessonId = defaultRange.endLessonId;
    patch.learningScope = buildScopeSummaryFromRange(defaultRange.startLessonId, defaultRange.endLessonId);
    detected.push('learning_scope');
  } else if (!lower.includes('scope_custom') && !lower.includes('tùy chỉnh phạm vi')) {
    const hasExplicitScopeWords =
      /\b(?:bai|tuan|chu\s*de)\s*\d+|den\s*(?:het\s*)?bai\s*\d+|tu\s*bai\s*\d+/i.test(normPunct);
    if (hasExplicitScopeWords) {
      const parsedScope = parseTeacherScopeConstraint(rawText, {
        ...currentConfig,
        semester: effectiveSemester,
        examType: effectiveExamType,
        startLessonId: defaultRange.startLessonId,
        endLessonId: defaultRange.endLessonId
      });
      if (parsedScope.wasConstrained) {
        patch.startLessonId = parsedScope.startLessonId;
        patch.endLessonId = parsedScope.endLessonId;
        patch.learningScope = parsedScope.learningScopeText;
        detected.push('learning_scope');
      } else {
        const directRange = normPunct.match(
          /(?:tu\s*)?bai\s*(\d{1,2})\s*(?:den|-|–|->|toi)\s*(?:bai\s*)?(\d{1,2})/i
        );
        const upToLesson = normPunct.match(/(?:den|toi|het)\s*bai\s*(\d{1,2})/i);
        if (directRange) {
          const clamped = clampDualLessonRange(
            parseInt(directRange[1], 10),
            parseInt(directRange[2], 10)
          );
          patch.startLessonId = clamped.startLessonId;
          patch.endLessonId = clamped.endLessonId;
          patch.learningScope = buildScopeSummaryFromRange(clamped.startLessonId, clamped.endLessonId);
          detected.push('learning_scope');
        } else if (upToLesson) {
          const clamped = clampDualLessonRange(1, parseInt(upToLesson[1], 10));
          patch.startLessonId = clamped.startLessonId;
          patch.endLessonId = clamped.endLessonId;
          patch.learningScope = buildScopeSummaryFromRange(clamped.startLessonId, clamped.endLessonId);
          detected.push('learning_scope');
        }
      }
    }
  }

  // 3. Detect explicit duration in minutes (supports "40 phút", "40 phut", "40p", "40'")
  if (lower.includes('duration_35')) {
    patch.durationMinutes = 35;
    detected.push('duration');
  } else if (lower.includes('duration_40')) {
    patch.durationMinutes = 40;
    detected.push('duration');
  } else if (!lower.includes('duration_custom') && !lower.includes('tùy chỉnh')) {
    const durMatch = normPunct.match(/(\d{1,3})\s*(?:phut|ph(?=\s|$|[.,])|p(?=\s|$|[.,])|')/i);
    if (durMatch) {
      const mins = parseInt(durMatch[1], 10);
      if (mins >= 15 && mins <= 120) {
        patch.durationMinutes = mins;
        detected.push('duration');
      } else {
        conflicts.push({
          field: 'duration',
          code: 'duration_out_of_range',
          message: `Thời lượng **${mins} phút** chưa phù hợp với bài kiểm tra Toán lớp 4 (cần từ **15 đến 120 phút**, thường là 35–40 phút). Thầy/Cô vui lòng xác nhận lại thời lượng làm bài ạ.`
        });
      }
    }
  }

  // 4. Detect explicit question count & TN/TL split (distinguishing score vs question counts!)
  let totalQuestions =
    (currentConfig.mcqCount || 0) + (currentConfig.essayCount || 0) || 0;
  let explicitPromptTotal: number | null = null;
  let explicitSplitMc: number | null = null;
  let explicitSplitTl: number | null = null;

  // Detect explicit TN/TL score points first (e.g., "TN 4 điểm, TL 6 điểm" or "4 điểm TN 6 điểm TL")
  const tnScoreMatch =
    normPunct.match(/(?:trac\s*nghiem|\btn\b)\s*[:=-]?\s*(\d+(?:[.,]\d+)?)\s*(?:diem|\bd\b)/i) ||
    normPunct.match(/(\d+(?:[.,]\d+)?)\s*(?:diem|\bd\b)\s*(?:trac\s*nghiem|\btn\b)/i);
  const tlScoreMatch =
    normPunct.match(/(?:tu\s*luan|\btl\b)\s*[:=-]?\s*(\d+(?:[.,]\d+)?)\s*(?:diem|\bd\b)/i) ||
    normPunct.match(/(\d+(?:[.,]\d+)?)\s*(?:diem|\bd\b)\s*(?:tu\s*luan|\btl\b)/i);
  if (tnScoreMatch) {
    const val = parseFloat(tnScoreMatch[1].replace(',', '.'));
    if (val >= 0 && val <= 10) patch.mcqTotalPoints = val;
  }
  if (tlScoreMatch) {
    const val = parseFloat(tlScoreMatch[1].replace(',', '.'));
    if (val >= 0 && val <= 10) patch.essayTotalPoints = val;
  }

  if (lower.includes('qcount_8')) {
    totalQuestions = 8;
    explicitPromptTotal = 8;
    detected.push('question_count');
  } else if (lower.includes('qcount_10')) {
    totalQuestions = 10;
    explicitPromptTotal = 10;
    detected.push('question_count');
  } else if (lower.includes('qcount_12')) {
    totalQuestions = 12;
    explicitPromptTotal = 12;
    detected.push('question_count');
  } else if (!lower.includes('qcount_custom') && !lower.includes('tùy chỉnh')) {
    // Strip score expressions before matching TN/TL question counts so "4 điểm TN" isn't read as "4 câu TN"
    const countSearchText = normPunct.replace(
      /\d+(?:[.,]\d+)?\s*(?:diem|\bd\b)\s*(?:trac\s*nghiem|tu\s*luan|\btn\b|\btl\b)?/gi,
      ' '
    );
    const mcMatch =
      countSearchText.match(/(\d{1,2})\s*(?:cau\s*)?(?:trac\s*nghiem|\btn\b)/i) ||
      countSearchText.match(/(?:trac\s*nghiem|\btn\b)\s*[:=-]?\s*(\d{1,2})\s*cau\b/i);
    const tlMatch =
      countSearchText.match(/(\d{1,2})\s*(?:cau\s*)?(?:tu\s*luan|\btl\b)/i) ||
      countSearchText.match(/(?:tu\s*luan|\btl\b)\s*[:=-]?\s*(\d{1,2})\s*cau\b/i);

    // Also detect overall total count like "10 câu" even when M1/M2/M3 percentages appear later in the same sentence
    const explicitTotalMatch =
      countSearchText.match(/(?:tong\s*(?:so\s*)?|gom\s*|de\s*[^,.;]*?|cho\s*|^|,\s*)(\d{1,2})\s*cau\b(?!\s*(?:trac\s*nghiem|tu\s*luan|\btn\b|\btl\b|muc\s*[123]|m[123]\b))/i);
    if (explicitTotalMatch) {
      const qCount = parseInt(explicitTotalMatch[1], 10);
      if (qCount >= 4 && qCount <= 30) {
        totalQuestions = qCount;
        explicitPromptTotal = qCount;
        detected.push('question_count');
      } else if (qCount > 0) {
        conflicts.push({
          field: 'question_count',
          code: 'question_count_out_of_range',
          message: `Tổng số câu **${qCount} câu** nằm ngoài khoảng phù hợp (**4 đến 30 câu**). Thầy/Cô vui lòng điều chỉnh lại số lượng câu hỏi ạ.`
        });
      }
    }

    if (mcMatch && tlMatch) {
      const mc = parseInt(mcMatch[1], 10);
      const tl = parseInt(tlMatch[1], 10);
      explicitSplitMc = mc;
      explicitSplitTl = tl;
      if (explicitPromptTotal !== null && mc + tl !== explicitPromptTotal) {
        conflicts.push({
          field: 'format',
          code: 'question_count_mismatch',
          message: `Số lượng câu hỏi chưa khớp: Thầy/Cô nêu tổng **${explicitPromptTotal} câu**, nhưng phần chi tiết lại ghi **${mc} TN + ${tl} TL = ${mc + tl} câu**. Thầy/Cô xác nhận giúp em muốn dùng **${mc + tl} câu (${mc} TN + ${tl} TL)** hay giữ tổng **${explicitPromptTotal} câu** ạ?`,
          quickReplies: [
            `Dùng ${mc + tl} câu (${mc} TN + ${tl} TL)`,
            `Giữ tổng ${explicitPromptTotal} câu`
          ]
        });
      } else if (mc >= 0 && tl >= 0 && mc + tl >= 4 && mc + tl <= 30) {
        const split = computeFormatSplitFromMcqCount(mc, mc + tl);
        patch.mcqCount = split.mcqCount;
        patch.essayCount = split.essayCount;
        patch.format = split.format;
        totalQuestions = split.totalQuestions;
        if (!detected.includes('question_count')) detected.push('question_count');
        detected.push('format');
      } else {
        conflicts.push({
          field: 'format',
          code: 'question_count_out_of_range',
          message: `Tổng số câu **${mc} TN + ${tl} TL = ${mc + tl} câu** cần nằm trong khoảng **4 đến 30 câu**. Thầy/Cô vui lòng kiểm tra lại số câu ạ.`
        });
      }
    } else if (mcMatch && !/100%|chi\s*trac\s*nghiem/i.test(normPunct)) {
      const mc = parseInt(mcMatch[1], 10);
      const baseTotal = totalQuestions >= 4 ? totalQuestions : 10;
      if (explicitPromptTotal !== null && mc > explicitPromptTotal) {
        conflicts.push({
          field: 'format',
          code: 'question_count_mismatch',
          message: `Số câu Trắc nghiệm (**${mc} câu**) lớn hơn tổng số câu (**${explicitPromptTotal} câu**). Thầy/Cô vui lòng kiểm tra lại ạ.`
        });
      } else if (mc >= 0 && mc <= baseTotal) {
        const split = computeFormatSplitFromMcqCount(mc, baseTotal);
        patch.mcqCount = split.mcqCount;
        patch.essayCount = split.essayCount;
        patch.format = split.format;
        totalQuestions = split.totalQuestions;
        detected.push('format');
      }
    } else if (tlMatch && !/100%|chi\s*tu\s*luan/i.test(normPunct)) {
      const tl = parseInt(tlMatch[1], 10);
      const baseTotal = totalQuestions >= 4 ? totalQuestions : 10;
      if (explicitPromptTotal !== null && tl > explicitPromptTotal) {
        conflicts.push({
          field: 'format',
          code: 'question_count_mismatch',
          message: `Số câu Tự luận (**${tl} câu**) lớn hơn tổng số câu (**${explicitPromptTotal} câu**). Thầy/Cô vui lòng kiểm tra lại ạ.`
        });
      } else if (tl >= 0 && tl <= baseTotal) {
        const split = computeFormatSplitFromMcqCount(baseTotal - tl, baseTotal);
        patch.mcqCount = split.mcqCount;
        patch.essayCount = split.essayCount;
        patch.format = split.format;
        totalQuestions = split.totalQuestions;
        detected.push('format');
      }
    } else if (!detected.includes('question_count')) {
      const isOnlyLevelCounts = /(?:muc\s*[123]|m[123])\s*[:=-]?\s*\d+\s*cau/i.test(normPunct);
      if (!isOnlyLevelCounts) {
        const qMatch = countSearchText.match(/(\d{1,2})\s*cau\b/i);
        if (qMatch) {
          const qCount = parseInt(qMatch[1], 10);
          if (qCount >= 4 && qCount <= 30) {
            totalQuestions = qCount;
            explicitPromptTotal = qCount;
            detected.push('question_count');
          }
        }
      }
    }
  }

  const hasQuestionCountConflict = conflicts.some((c) => c.code === 'question_count_mismatch');
  if (detected.includes('question_count') && patch.mcqCount === undefined && !hasQuestionCountConflict) {
    const fmt = patch.format || currentConfig.format || 'mcq_and_essay';
    if (fmt === 'mcq_only') {
      patch.mcqCount = totalQuestions;
      patch.essayCount = 0;
    } else if (fmt === 'essay_only') {
      patch.mcqCount = 0;
      patch.essayCount = totalQuestions;
    } else {
      const mc = Math.round(totalQuestions * 0.6);
      patch.mcqCount = mc;
      patch.essayCount = totalQuestions - mc;
    }
  }

  // 5. Detect format (full & unaccented)
  if (!hasQuestionCountConflict) {
    if (lower.includes('format_mcq') || /100%\s*trac\s*nghiem|chi\s*trac\s*nghiem/i.test(normPunct)) {
      const t = totalQuestions || 10;
      patch.format = 'mcq_only';
      patch.mcqCount = t;
      patch.essayCount = 0;
      if (!detected.includes('format')) detected.push('format');
    } else if (lower.includes('format_essay') || /100%\s*tu\s*luan|chi\s*tu\s*luan/i.test(normPunct)) {
      const t = totalQuestions || 10;
      patch.format = 'essay_only';
      patch.mcqCount = 0;
      patch.essayCount = t;
      if (!detected.includes('format')) detected.push('format');
    } else if (/ket\s*hop\s*(?:trac\s*nghiem|tn).*(?:tu\s*luan|tl)/i.test(normPunct) && !detected.includes('format')) {
      patch.format = 'mcq_and_essay';
      if (!detected.includes('format')) detected.push('format');
    }
  }

  // 6. Detect level_distribution (M1 30%, M2 50%, M3 20%; Mức 1: 4 câu...; 40-40-20; phát hiện tổng != 100% hoặc != tổng câu)
  const effectiveTotalQ =
    (patch.mcqCount ?? currentConfig.mcqCount ?? (totalQuestions || 6)) +
    (patch.essayCount ?? currentConfig.essayCount ?? (totalQuestions ? 0 : 4));

  const isScoreRatioMode =
    /(?:ty\s*le|ti\s*le|theo|phan\s*bo)\s*diem|(?:m1|muc\s*1)\s*[:=-]?\s*\d+(?:[.,]\d+)?\s*diem/i.test(
      normPunct
    );

  // 6a. Named percentages: "M1 30%, M2 50%, M3 20%" or "Mức 1: 30% - Mức 2: 50% - Mức 3: 20%"
  const m1PctMatch = normPunct.match(/(?:muc\s*1|\bm1\b)\s*[:=-]?\s*(\d{1,3})\s*%/i);
  const m2PctMatch = normPunct.match(/(?:muc\s*2|\bm2\b)\s*[:=-]?\s*(\d{1,3})\s*%/i);
  const m3PctMatch = normPunct.match(/(?:muc\s*3|\bm3\b)\s*[:=-]?\s*(\d{1,3})\s*%/i);

  // 6b. Named question counts: "M1 4 câu, M2 4 câu, M3 2 câu" or "4 câu Mức 1"
  const l1CountMatch =
    normPunct.match(/(?:muc\s*1|\bm1\b)\s*[:=-]?\s*(\d{1,2})\s*cau\b/i) ||
    normPunct.match(/(\d{1,2})\s*cau\s*(?:muc\s*1|\bm1\b)/i);
  const l2CountMatch =
    normPunct.match(/(?:muc\s*2|\bm2\b)\s*[:=-]?\s*(\d{1,2})\s*cau\b/i) ||
    normPunct.match(/(\d{1,2})\s*cau\s*(?:muc\s*2|\bm2\b)/i);
  const l3CountMatch =
    normPunct.match(/(?:muc\s*3|\bm3\b)\s*[:=-]?\s*(\d{1,2})\s*cau\b/i) ||
    normPunct.match(/(\d{1,2})\s*cau\s*(?:muc\s*3|\bm3\b)/i);

  if (m1PctMatch && m2PctMatch && m3PctMatch) {
    const p1 = parseInt(m1PctMatch[1], 10);
    const p2 = parseInt(m2PctMatch[1], 10);
    const p3 = parseInt(m3PctMatch[1], 10);
    if (p1 + p2 + p3 === 100) {
      const [l1, l2, l3] = allocateIntegerCountsByPercentage(effectiveTotalQ, [p1, p2, p3]);
      patch.levelDistribution = { level1: p1, level2: p2, level3: p3 };
      patch.levelQuestionCounts = { level1: l1, level2: l2, level3: l3 };
      patch.levelRatioMode = isScoreRatioMode ? 'score_points' : 'question_count';
      detected.push('level_distribution');
    } else {
      conflicts.push({
        field: 'level_distribution',
        code: 'level_percent_mismatch',
        message: `Tổng tỷ lệ 3 mức độ nhận thức Thầy/Cô nhập là **${p1}% + ${p2}% + ${p3}% = ${p1 + p2 + p3}%** (khác **100%**). Thầy/Cô vui lòng chỉnh lại cho đủ 100% nhé!`,
        quickReplies: [
          'Chuẩn 40% - 40% - 20%',
          'Cơ bản 50% - 35% - 15%',
          'Tự điều chỉnh mức độ'
        ]
      });
    }
  } else if (m1PctMatch && m2PctMatch && !m3PctMatch) {
    const p1 = parseInt(m1PctMatch[1], 10);
    const p2 = parseInt(m2PctMatch[1], 10);
    if (p1 + p2 > 100) {
      conflicts.push({
        field: 'level_distribution',
        code: 'level_percent_mismatch',
        message: `Tổng tỷ lệ Mức 1 (${p1}%) + Mức 2 (${p2}%) = **${p1 + p2}%** đã vượt quá **100%**. Thầy/Cô vui lòng điều chỉnh lại giúp em ạ.`,
        quickReplies: ['Chuẩn 40% - 40% - 20%', 'Tự điều chỉnh mức độ']
      });
    }
  } else if (l1CountMatch && l2CountMatch && l3CountMatch) {
    const c1 = parseInt(l1CountMatch[1], 10);
    const c2 = parseInt(l2CountMatch[1], 10);
    const c3 = parseInt(l3CountMatch[1], 10);
    const sumL = c1 + c2 + c3;
    const expectedFromPromptOrSplit =
      explicitSplitMc !== null && explicitSplitTl !== null
        ? explicitSplitMc + explicitSplitTl
        : explicitPromptTotal;
    if (expectedFromPromptOrSplit !== null && sumL !== expectedFromPromptOrSplit) {
      conflicts.push({
        field: 'level_distribution',
        code: 'level_count_mismatch',
        message: `Số câu theo 3 mức độ (**${c1} + ${c2} + ${c3} = ${sumL} câu**) chưa khớp với tổng số câu (**${expectedFromPromptOrSplit} câu**). Thầy/Cô xác nhận lại số câu từng mức độ giúp em nhé!`,
        quickReplies: [`Dùng ${sumL} câu (M1 ${c1} câu, M2 ${c2} câu, M3 ${c3} câu)`, 'Tự điều chỉnh mức độ']
      });
    } else if (sumL >= 4 && sumL <= 30) {
      if (sumL !== effectiveTotalQ && patch.mcqCount === undefined) {
        const split = computeFormatSplitFromMcqCount(Math.round(sumL * 0.6), sumL);
        patch.mcqCount = split.mcqCount;
        patch.essayCount = split.essayCount;
        if (!detected.includes('question_count')) detected.push('question_count');
      }
      const p1 = Math.round((c1 / sumL) * 100);
      const p2 = Math.round((c2 / sumL) * 100);
      const p3 = Math.max(0, 100 - p1 - p2);
      patch.levelDistribution = { level1: p1, level2: p2, level3: p3 };
      patch.levelQuestionCounts = { level1: c1, level2: c2, level3: c3 };
      patch.levelRatioMode = 'question_count';
      detected.push('level_distribution');
    }
  } else if (lower.includes('levels_standard') || /40%?\s*[-–/]\s*40%?\s*[-–/]\s*20%?/i.test(normPunct)) {
    const [l1, l2, l3] = allocateIntegerCountsByPercentage(effectiveTotalQ, [40, 40, 20]);
    patch.levelDistribution = { level1: 40, level2: 40, level3: 20 };
    patch.levelQuestionCounts = { level1: l1, level2: l2, level3: l3 };
    patch.levelRatioMode = isScoreRatioMode ? 'score_points' : 'question_count';
    detected.push('level_distribution');
  } else if (lower.includes('levels_basic') || /50%?\s*[-–/]\s*35%?\s*[-–/]\s*15%?/i.test(normPunct)) {
    const [l1, l2, l3] = allocateIntegerCountsByPercentage(effectiveTotalQ, [50, 35, 15]);
    patch.levelDistribution = { level1: 50, level2: 35, level3: 15 };
    patch.levelQuestionCounts = { level1: l1, level2: l2, level3: l3 };
    patch.levelRatioMode = isScoreRatioMode ? 'score_points' : 'question_count';
    detected.push('level_distribution');
  } else if (lower.includes('levels_advanced') || /30%?\s*[-–/]\s*45%?\s*[-–/]\s*25%?/i.test(normPunct)) {
    const [l1, l2, l3] = allocateIntegerCountsByPercentage(effectiveTotalQ, [30, 45, 25]);
    patch.levelDistribution = { level1: 30, level2: 45, level3: 25 };
    patch.levelQuestionCounts = { level1: l1, level2: l2, level3: l3 };
    patch.levelRatioMode = isScoreRatioMode ? 'score_points' : 'question_count';
    detected.push('level_distribution');
  } else {
    const pctTriple =
      normPunct.match(/(\d{1,3})\s*%\s*[-–/,\s]+\s*(\d{1,3})\s*%\s*[-–/,\s]+\s*(\d{1,3})\s*%/) ||
      normPunct.match(/(?:ty\s*le|ti\s*le|muc\s*do|phan\s*bo)\s*[:=-]?\s*(\d{1,3})\s*[-–/]\s*(\d{1,3})\s*[-–/]\s*(\d{1,3})/);
    if (pctTriple) {
      const p1 = parseInt(pctTriple[1], 10);
      const p2 = parseInt(pctTriple[2], 10);
      const p3 = parseInt(pctTriple[3], 10);
      if (p1 + p2 + p3 === 100) {
        const [l1, l2, l3] = allocateIntegerCountsByPercentage(effectiveTotalQ, [p1, p2, p3]);
        patch.levelDistribution = { level1: p1, level2: p2, level3: p3 };
        patch.levelQuestionCounts = { level1: l1, level2: l2, level3: l3 };
        patch.levelRatioMode = isScoreRatioMode ? 'score_points' : 'question_count';
        detected.push('level_distribution');
      } else {
        conflicts.push({
          field: 'level_distribution',
          code: 'level_percent_mismatch',
          message: `Tổng tỷ lệ 3 mức độ nhận thức (**${p1}% + ${p2}% + ${p3}% = ${p1 + p2 + p3}%**) chưa bằng **100%**. Thầy/Cô vui lòng điều chỉnh lại cho đủ 100% nhé!`,
          quickReplies: [
            'Chuẩn 40% - 40% - 20%',
            'Cơ bản 50% - 35% - 15%',
            'Tự điều chỉnh mức độ'
          ]
        });
      }
    }
  }

  // Preserve explicit counts, negation and multiple requirements verbatim.
  const normalizedRequirements = normalizeVietnameseText(rawText);
  if (lower === 'không thêm' || lower === 'không có yêu cầu thêm' || lower.includes('req_none')) {
    patch.additionalRequirements = 'Không thêm';
    detected.push('additional_requirements');
  } else if (lower.includes('req_practical') || lower === 'toán thực tế') {
    patch.additionalRequirements = 'Ưu tiên bài toán gắn với tình huống thực tế cuộc sống lớp 4';
    detected.push('additional_requirements');
  } else if (lower.includes('req_visual') || lower === 'hình minh họa') {
    patch.additionalRequirements = 'Bổ sung hình vẽ minh họa / sơ đồ đoạn thẳng cho câu hình học hoặc toán đố';
    detected.push('additional_requirements');
  } else if (lower.includes('req_dual_code') || lower.includes('101 & 102')) {
    patch.additionalRequirements = 'Tạo song song Hai mã đề (101 & 102) tương đương ma trận';
    detected.push('additional_requirements');
  } else if (/thuc te|thuc tien|hinh (?:anh|ve|minh hoa)|so do|\bma de\b/.test(normalizedRequirements) && /them|uu tien|tang|bo sung|can|muon|co |khong|(?:\d+|hai|ba|bon) ma de|(?:\d+|hai|ba|bon) cau/.test(normalizedRequirements)) {
    patch.additionalRequirements = rawText.trim();
    detected.push('additional_requirements');
  }

  return {
    configPatch: patch,
    newlyDetectedFields: Array.from(new Set(detected)),
    conflicts
  };
}

/**
 * Builds the assistant prompt and quick reply options for a given step
 */
export function buildStepPromptAndOptions(
  step: ExamStep,
  config: Partial<ExamConfig>,
  prefixAck: string = '',
  teacherProfile?: TeacherProfile | null
): {
  assistantReply: string;
  quickReplies?: string[];
  customWidget?: ConversationStateResult['customWidget'];
  customWidgetTarget?: ConversationStateResult['customWidgetTarget'];
} {
  const title = getTeacherTitle(teacherProfile);
  const ack = prefixAck ? `${prefixAck}\n\n` : '';
  const totalQ = (config.mcqCount || 0) + (config.essayCount || 0) || 10;

  if (step === 'exam_type') {
    return {
      assistantReply: `${ack}Dạ ${title}, ${title} muốn xây dựng đề cho **kì kiểm tra** nào ạ?`,
      quickReplies: [
        'Đề kiểm tra Giữa kì 1',
        'Đề kiểm tra Cuối kì 1',
        'Đề kiểm tra Giữa kì 2',
        'Đề kiểm tra Cuối kì 2'
      ]
    };
  }

  if (step === 'learning_scope') {
    const sem = config.semester || 'HK1';
    const type = config.examType || 'mid_term';

    const defRange =
      sem === 'HK1' && type === 'mid_term'
        ? DEFAULT_LESSON_RANGES.mid_term_hk1
        : sem === 'HK1' && type === 'final_term'
          ? DEFAULT_LESSON_RANGES.final_term_hk1
          : sem === 'HK2' && type === 'mid_term'
            ? DEFAULT_LESSON_RANGES.mid_term_hk2
            : DEFAULT_LESSON_RANGES.final_term_hk2;

    return {
      assistantReply: `${ack}Dạ ${title}, phạm vi đề xuất là từ **Bài ${defRange.startLessonId}** đến **Bài ${defRange.endLessonId}** (${getLessonTitleById(defRange.endLessonId)}). ${title} xem thanh kéo bên dưới để xác nhận hoặc kéo chọn bài học theo tiến độ lớp nhé!`,
      quickReplies: [
        `Theo phạm vi gợi ý (Bài ${defRange.startLessonId}–Bài ${defRange.endLessonId})`,
        'Tùy chỉnh phạm vi'
      ],
      customWidget: 'lesson_range_picker'
    };
  }

  if (step === 'duration') {
    return {
      assistantReply: `${ack}Dạ ${title}, ${title} chọn **thời lượng làm bài** bao nhiêu phút ạ? (Đề xuất: 35 hoặc 40 phút)`,
      quickReplies: ['35 phút (Thời gian đề xuất)', '40 phút (Thời gian đề xuất)', '45 phút', 'Tùy chỉnh thời gian']
    };
  }

  if (step === 'question_count') {
    return {
      assistantReply: `${ack}Dạ ${title}, đề kiểm tra gồm **tổng cộng bao nhiêu câu hỏi** ạ? (Khuyến nghị: 10 câu – thang điểm 10)`,
      quickReplies: ['8 câu', '10 câu (Chuẩn khuyến nghị)', '12 câu', 'Tùy chỉnh số câu']
    };
  }

  if (step === 'format') {
    const defMcq = Math.round(totalQ * 0.6);
    const defEssay = totalQ - defMcq;
    return {
      assistantReply: `${ack}Với tổng số **${totalQ} câu**, ${title} muốn chọn **hình thức câu hỏi** như thế nào ạ?`,
      quickReplies: [
        `Kết hợp Trắc nghiệm & Tự luận (${defMcq} TN + ${defEssay} TL)`,
        'Kết hợp (Tự chia số câu TN & TL)',
        `Chỉ Trắc nghiệm (${totalQ} câu TN)`,
        `Chỉ Tự luận (${totalQ} câu TL)`
      ],
      customWidget: 'combined_format_stepper'
    };
  }

  if (step === 'level_distribution') {
    const [std1, std2, std3] = allocateIntegerCountsByPercentage(totalQ, [40, 40, 20]);
    const [bas1, bas2, bas3] = allocateIntegerCountsByPercentage(totalQ, [50, 35, 15]);
    const [adv1, adv2, adv3] = allocateIntegerCountsByPercentage(totalQ, [30, 45, 25]);
    return {
      assistantReply: `${ack}Dạ ${title}, ${title} chọn **tỷ lệ 3 mức độ nhận thức** theo Thông tư 27/2020/TT-BGDĐT:`,
      quickReplies: [
        `Chuẩn 40% - 40% - 20% (${std1} - ${std2} - ${std3} câu)`,
        `Cơ bản 50% - 35% - 15% (${bas1} - ${bas2} - ${bas3} câu)`,
        `Nâng cao 30% - 45% - 25% (${adv1} - ${adv2} - ${adv3} câu)`,
        'Tự điều chỉnh mức độ'
      ],
      customWidget: 'level_distribution_stepper'
    };
  }

  if (step === 'additional_requirements') {
    return {
      assistantReply: `${ack}Dạ ${title}, ${title} có **yêu cầu bổ sung** nào cho đề kiểm tra không ạ (bài toán thực tế, hình minh họa, hay tạo 2 mã đề)?`,
      quickReplies: [
        'Không thêm',
        'Toán thực tế',
        'Hình minh họa',
        'Hai mã đề (101 & 102)',
        'Tùy chỉnh yêu cầu'
      ]
    };
  }

  // config_confirmation step
  const periodLabel =
    config.examType === 'mid_term'
      ? `Giữa học kì ${config.semester === 'HK2' ? 'II' : 'I'}`
      : `Cuối ${config.semester === 'HK2' ? 'năm học (HK II)' : 'học kì I'}`;
  const startId = config.startLessonId ?? 1;
  const endId = config.endLessonId ?? 17;
  const mcq = config.mcqCount ?? 6;
  const essay = config.essayCount ?? 4;
  const total = mcq + essay;
  const scopeDisplay = `Bài ${startId}–${endId}`;

  return {
    assistantReply:
      `${ack}Dạ ${title}, em đã tổng hợp cấu hình đề (${periodLabel}, ${scopeDisplay}, ${total} câu, ${config.durationMinutes || 40} phút). ` +
      `${title} kiểm tra lại hoặc bấm **Xác nhận cấu hình & Lập ma trận đề** để tiếp tục nhé!`
  };
}

/**
 * Rewinds the conversation to a specific step when the teacher clicks "Đổi lựa chọn",
 * keeping independent fields and invalidating only downstream dependent fields.
 */
export function rewindConfigStep(
  arg1: ConfigFieldKey | Partial<ExamConfig>,
  arg2: Partial<ExamConfig> | ConfigFieldKey,
  teacherProfile?: TeacherProfile | null
): ConversationStateResult {
  const targetStep: ConfigFieldKey =
    typeof arg1 === 'string' ? arg1 : (arg2 as ConfigFieldKey);
  const currentConfig: Partial<ExamConfig> =
    typeof arg1 === 'string' ? (arg2 as Partial<ExamConfig>) : arg1;
  const title = getTeacherTitle(teacherProfile);

  const collectedMap: Partial<Record<ConfigFieldKey, boolean>> = {
    ...(currentConfig.collectedFields || {})
  };
  const nextConfig: Partial<ExamConfig> = { ...currentConfig };

  delete collectedMap[targetStep];
  delete nextConfig.approvedMatrixVersion;
  delete nextConfig.approvedMatrixHash;
  delete nextConfig.approvedAt;

  if (targetStep === 'exam_type') {
    delete collectedMap.learning_scope;
  } else if (targetStep === 'question_count') {
    delete collectedMap.format;
    delete collectedMap.format_detail;
    delete collectedMap.level_distribution;
    delete nextConfig.levelQuestionCounts;
  }

  nextConfig.collectedFields = collectedMap;

  const currentValDescription = (() => {
    if (targetStep === 'exam_type') {
      return currentConfig.examType
        ? `Hiện tại: ${currentConfig.examType === 'mid_term' ? 'Giữa' : 'Cuối'} ${currentConfig.semester || 'HK1'}`
        : '';
    }
    if (targetStep === 'learning_scope') {
      return currentConfig.startLessonId && currentConfig.endLessonId
        ? `Hiện tại: Bài ${currentConfig.startLessonId}–Bài ${currentConfig.endLessonId}`
        : '';
    }
    if (targetStep === 'duration') {
      return currentConfig.durationMinutes ? `Hiện tại: ${currentConfig.durationMinutes} phút` : '';
    }
    if (targetStep === 'question_count') {
      const t = (currentConfig.mcqCount || 0) + (currentConfig.essayCount || 0);
      return t > 0 ? `Hiện tại: ${t} câu` : '';
    }
    if (targetStep === 'format') {
      return currentConfig.format
        ? `Hiện tại: ${currentConfig.mcqCount || 0} TN + ${currentConfig.essayCount || 0} TL`
        : '';
    }
    if (targetStep === 'level_distribution' && currentConfig.levelDistribution) {
      const d = currentConfig.levelDistribution;
      return `Hiện tại: ${d.level1}% - ${d.level2}% - ${d.level3}%`;
    }
    if (targetStep === 'additional_requirements' && currentConfig.additionalRequirements) {
      return `Hiện tại: ${currentConfig.additionalRequirements}`;
    }
    return '';
  })();

  const built = buildStepPromptAndOptions(
    targetStep as ExamStep,
    nextConfig,
    currentValDescription
      ? `Dạ ${title}, ${title} đang đổi lựa chọn (${currentValDescription}).`
      : `Dạ ${title}, ${title} chọn lại thông số bên dưới:`,
    teacherProfile
  );

  const fullCfg = ensureFullExamConfig(nextConfig);

  return {
    nextStep: targetStep as ExamStep,
    updatedConfig: fullCfg,
    assistantReply: built.assistantReply,
    replyText: built.assistantReply,
    fieldKey: targetStep,
    quickReplies: built.quickReplies,
    customWidget: built.customWidget,
    customWidgetTarget: built.customWidgetTarget
  };
}

/**
 * Analyzes teacher natural language intent at ANY stage (configuring, reviewing matrix, approving, or completed exam)
 * (Requirement II.4).
 */
export function analyzeTeacherSetupIntent(
  rawText: string,
  currentStep: ExamStep,
  currentConfig: Partial<ExamConfig>,
  currentMatrix?: MatrixRow[]
): {
  intent: TeacherSetupIntentType;
  questionDelta?: {
    totalDelta?: number;
    mcqDelta?: number;
    essayDelta?: number;
    explicitTotal?: number;
    targetLevel?: 1 | 2 | 3;
  };
} {
  const trimmed = (rawText || '').trim();
  const lower = trimmed.toLowerCase();
  const norm = normalizeVietnameseText(trimmed);

  // 1. Detect "Tôi muốn tạo đề khác" / "Tạo đề mới" / "Làm đề khác" / "Soạn đề mới"
  if (
    /tạo\s*đề\s*(khác|mới)|làm\s*(một\s*)?đề\s*(khác|mới)|soạn\s*đề\s*(khác|mới)|muốn\s*tạo\s*đề\s*khác|bắt\s*đầu\s*đề\s*mới|đề\s*kiểm\s*tra\s*mới/i.test(
      lower
    ) ||
    /\b(tao|lam|soan)\s*(mot\s*)?de\s*(khac|moi)\b/i.test(norm)
  ) {
    return { intent: 'start_new_exam' };
  }

  // A count of illustrated/real-world tasks is a quota inside the existing exam,
  // not a request to increase the total. A separate explicit total can still be parsed.
  const quotaRequest = /(?:them|tang|bo sung|uu tien|can|muon|it nhat)\s*(?:\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s*(?:cau(?: hoi)?|bai(?: toan)?)\s*(?:co |kem |ve |gan voi |mang tinh |dang )?(?:hinh (?:anh|ve|minh hoa)|so do|bieu do|thuc te|thuc tien|tinh huong thuc te|doi song)/i.test(norm);
  // 2. Detect "Thêm N câu nữa" / "Tăng thêm N câu" / "Bớt N câu" / "Giảm N câu"
  const addMatch =
    lower.match(/(?:thêm|tăng(?:\s*thêm)?)\s*(\d{1,2})\s*câu\s*(trắc\s*nghiệm|tn|tự\s*luận|tl)?(?:\s*mức\s*([123]))?/i) ||
    lower.match(/(?:thêm|tăng(?:\s*thêm)?)\s*(\d{1,2})\s*câu\s*nữa/i);
  const removeMatch =
    lower.match(/(?:bớt|giảm|xóa\s*bớt)\s*(\d{1,2})\s*câu\s*(trắc\s*nghiệm|tn|tự\s*luận|tl)?(?:\s*mức\s*([123]))?/i);

  if (addMatch && !quotaRequest) {
    const count = parseInt(addMatch[1], 10);
    const kind = (addMatch[2] || '').toLowerCase();
    const lvl = addMatch[3] ? (parseInt(addMatch[3], 10) as 1 | 2 | 3) : undefined;
    if (count >= 1 && count <= 20) {
      const isMcq = /trắc\s*nghiệm|^tn$/i.test(kind);
      const isEssay = /tự\s*luận|^tl$/i.test(kind);
      return {
        intent: 'major_matrix_change',
        questionDelta: {
          totalDelta: count,
          mcqDelta: isMcq ? count : isEssay ? 0 : undefined,
          essayDelta: isEssay ? count : isMcq ? 0 : undefined,
          targetLevel: lvl
        }
      };
    }
  }

  if (removeMatch && !quotaRequest) {
    const count = parseInt(removeMatch[1], 10);
    const kind = (removeMatch[2] || '').toLowerCase();
    const lvl = removeMatch[3] ? (parseInt(removeMatch[3], 10) as 1 | 2 | 3) : undefined;
    if (count >= 1 && count <= 15) {
      const isMcq = /trắc\s*nghiệm|^tn$/i.test(kind);
      const isEssay = /tự\s*luận|^tl$/i.test(kind);
      return {
        intent: 'major_matrix_change',
        questionDelta: {
          totalDelta: -count,
          mcqDelta: isMcq ? -count : isEssay ? 0 : undefined,
          essayDelta: isEssay ? -count : isMcq ? 0 : undefined,
          targetLevel: lvl
        }
      };
    }
  }

  // Also detect changing total questions while already in matrix_draft or completed
  if (currentStep === 'matrix_draft' || currentStep === 'exam_completed' || (currentMatrix && currentMatrix.length > 0)) {
    const explicitTotalMatch = lower.match(/(?:đổi\s*thành|tăng\s*lên|giảm\s*xuống|nâng\s*lên|chuyển\s*thành)\s*(\d{1,2})\s*câu\b/i);
    if (explicitTotalMatch) {
      const newTot = parseInt(explicitTotalMatch[1], 10);
      if (newTot >= 4 && newTot <= 30) {
        return {
          intent: 'major_matrix_change',
          questionDelta: { explicitTotal: newTot }
        };
      }
    }
  }

  // 3. Detect approve matrix intent
  if (
    /phê\s*duyệt\s*ma\s*trận|duyệt\s*ma\s*trận|đồng\s*ý\s*ma\s*trận|chốt\s*ma\s*trận/i.test(lower)
  ) {
    return { intent: 'approve_matrix' };
  }

  // 4. Detect general matrix adjustment while viewing matrix
  if (quotaRequest) return {intent:'update_config'};
  if (
    currentStep === 'matrix_draft' &&
    /ma\s*trận|đặc\s*tả|mạch|phân\s*số|hình\s*học|thống\s*kê|đo\s*lường|cân\s*bằng\s*điểm|đổi\s*câu/i.test(lower)
  ) {
    return { intent: 'adjust_matrix' };
  }

  const { newlyDetectedFields } = extractConfigFromNaturalLanguage(rawText, currentConfig);
  if (newlyDetectedFields.length > 0) {
    return { intent: 'update_config' };
  }

  return { intent: 'general_qa' };
}

/**
 * Builds a complete recalculated configuration, specification table, and 4-strand matrix
 * when a teacher requests a major question count change such as "Thêm 5 câu nữa" (Requirement II.4).
 */
export function buildMajorMatrixChangeProposal(
  rawInstruction: string,
  currentConfig: Partial<ExamConfig>,
  currentMatrix: MatrixRow[] | undefined,
  questionDelta: NonNullable<ReturnType<typeof analyzeTeacherSetupIntent>['questionDelta']>
): MatrixMajorChangeProposal {
  const baseCfg = ensureFullExamConfig(currentConfig);
  const prevMcq = baseCfg.mcqCount || 6;
  const prevEssay = baseCfg.essayCount || 4;
  const prevTotal = prevMcq + prevEssay;

  let nextMcq = prevMcq;
  let nextEssay = prevEssay;

  if (typeof questionDelta.explicitTotal === 'number') {
    const targetTotal = Math.max(1, Math.min(40, questionDelta.explicitTotal));
    if (baseCfg.format === 'mcq_only') {
      nextMcq = targetTotal;
      nextEssay = 0;
    } else if (baseCfg.format === 'essay_only') {
      nextMcq = 0;
      nextEssay = targetTotal;
    } else {
      nextMcq = Math.round(targetTotal * (prevMcq / Math.max(1, prevTotal)));
      nextEssay = targetTotal - nextMcq;
    }
  } else if (typeof questionDelta.totalDelta === 'number') {
    const delta = questionDelta.totalDelta;
    if (typeof questionDelta.mcqDelta === 'number' || typeof questionDelta.essayDelta === 'number') {
      nextMcq = Math.max(0, prevMcq + (questionDelta.mcqDelta || 0));
      nextEssay = Math.max(0, prevEssay + (questionDelta.essayDelta || 0));
    } else if (baseCfg.format === 'mcq_only') {
      nextMcq = Math.max(0, prevMcq + delta);
      nextEssay = 0;
    } else if (baseCfg.format === 'essay_only') {
      nextMcq = 0;
      nextEssay = Math.max(0, prevEssay + delta);
    } else {
      const addMcq = delta >= 0 ? Math.ceil(delta * 0.6) : Math.floor(delta * 0.6);
      const addEssay = delta - addMcq;
      nextMcq = Math.max(1, prevMcq + addMcq);
      nextEssay = Math.max(1, prevEssay + addEssay);
    }
  }

  const nextTotal = Math.max(1, Math.min(40, nextMcq + nextEssay));
  const dist = baseCfg.levelDistribution || { level1: 40, level2: 40, level3: 20 };
  const [l1, l2, l3] = allocateIntegerCountsByPercentage(nextTotal, [
    dist.level1,
    dist.level2,
    dist.level3
  ]);

  // Recalculate suggested duration proportionally when question counts change (Item 1)
  const prevDuration = baseCfg.durationMinutes || 40;
  const deltaMcqCount = nextMcq - prevMcq;
  const deltaEssayCount = nextEssay - prevEssay;
  const rawSuggestedMinutes = prevDuration + deltaMcqCount * 2 + deltaEssayCount * 4;
  const nextDurationMinutes =
    nextTotal !== prevTotal
      ? Math.max(25, Math.min(90, Math.round(rawSuggestedMinutes / 5) * 5))
      : prevDuration;

  const proposedConfig: ExamConfig = {
    ...baseCfg,
    mcqCount: nextMcq,
    essayCount: nextEssay,
    durationMinutes: nextDurationMinutes,
    format: nextEssay === 0 ? 'mcq_only' : nextMcq === 0 ? 'essay_only' : 'mcq_and_essay',
    levelDistribution: {
      level1: Math.round((l1 / nextTotal) * 100),
      level2: Math.round((l2 / nextTotal) * 100),
      level3: Math.max(0, 100 - Math.round((l1 / nextTotal) * 100) - Math.round((l2 / nextTotal) * 100))
    },
    levelQuestionCounts: { level1: l1, level2: l2, level3: l3 },
    approvedMatrixVersion: undefined,
    approvedMatrixHash: undefined,
    approvedAt: undefined
  };

  // Preserve existing slots if available and append/remove only the delta positions
  const existingSlots =
    currentMatrix && currentMatrix.length > 0
      ? expandMatrixToSlots(currentMatrix, baseCfg)
      : [];

  let nextSlots: MatrixSlotSpec[];
  if (existingSlots.length > 0 && nextTotal > existingSlots.length) {
    const freshTemplateMatrix = generateInitialMatrixDraft(proposedConfig, {
      variationSeed: `major-delta-${Date.now()}`
    });
    const freshTemplateSlots = expandMatrixToSlots(freshTemplateMatrix, proposedConfig);
    const addedCount = nextTotal - existingSlots.length;
    const isExplicitEssayAdd =
      typeof questionDelta.essayDelta === 'number' &&
      questionDelta.essayDelta > 0 &&
      (!questionDelta.mcqDelta || questionDelta.mcqDelta === 0);
    const isExplicitMcqAdd =
      typeof questionDelta.mcqDelta === 'number' &&
      questionDelta.mcqDelta > 0 &&
      (!questionDelta.essayDelta || questionDelta.essayDelta === 0);

    const candidatePool = isExplicitEssayAdd
      ? freshTemplateSlots.filter((s) => s.type === 'essay' || s.type === 'vertical_calc' || s.type === 'word_problem')
      : isExplicitMcqAdd
      ? freshTemplateSlots.filter((s) => s.type === 'mcq' || s.type === 'true_false' || s.type === 'matching' || s.type === 'fill_blank')
      : freshTemplateSlots;

    const extraSlots = Array.from({ length: addedCount }, (_, idx) => {
      const baseSlot =
        candidatePool[candidatePool.length - addedCount + idx] ||
        candidatePool[idx % Math.max(1, candidatePool.length)] ||
        freshTemplateSlots[freshTemplateSlots.length - 1] ||
        existingSlots[existingSlots.length - 1];
      const forcedType = isExplicitEssayAdd
        ? 'essay'
        : isExplicitMcqAdd
        ? 'mcq'
        : baseSlot.type;
      const forcedTypeName = isExplicitEssayAdd
        ? 'Tự luận có lời văn'
        : isExplicitMcqAdd
        ? 'Trắc nghiệm 4 đáp án'
        : baseSlot.questionTypeName;
      return {
        ...baseSlot,
        slotId: `slot-added-${existingSlots.length + idx + 1}-${Date.now().toString(36)}`,
        positionOrder: existingSlots.length + idx + 1,
        type: forcedType,
        questionTypeName: forcedTypeName,
        level: questionDelta.targetLevel || baseSlot.level
      };
    });
    nextSlots = rebalanceSpecificationSlotsToTen([...existingSlots, ...extraSlots], 10);
  } else if (existingSlots.length > 0 && nextTotal < existingSlots.length) {
    const kept = existingSlots.slice(0, nextTotal);
    nextSlots = rebalanceSpecificationSlotsToTen(kept, 10);
  } else {
    const freshMatrix = generateInitialMatrixDraft(proposedConfig, {
      variationSeed: `major-fresh-${Date.now()}`
    });
    nextSlots = expandMatrixToSlots(freshMatrix, proposedConfig);
  }

  const proposedMatrix = deriveMatrixRowsFromSpecificationSlots(nextSlots, currentMatrix || []);
  const durationNotice =
    nextDurationMinutes !== prevDuration
      ? `, điều chỉnh thời lượng dự kiến từ **${prevDuration} phút** lên **${nextDurationMinutes} phút**`
      : ` (thời lượng **${nextDurationMinutes} phút**)`;
  const explanation =
    `Đã tính lại cấu trúc ma trận và bảng đặc tả theo yêu cầu "${rawInstruction}": Tổng số câu chuyển từ **${prevTotal} câu** sang **${nextTotal} câu** (${nextMcq} câu Khách quan + ${nextEssay} câu Tự luận), phân bổ lại điểm số đạt chuẩn **10,0 điểm**${durationNotice} và cập nhật 3 mức độ nhận thức (Mức 1: ${l1} câu, Mức 2: ${l2} câu, Mức 3: ${l3} câu).`;

  return {
    instruction: rawInstruction,
    explanation,
    proposedConfig,
    proposedMatrix,
    proposedSlots: nextSlots,
    previousTotalQuestions: prevTotal,
    newTotalQuestions: nextTotal,
    proposedTotalQuestions: nextTotal,
    proposedMcqCount: nextMcq,
    proposedEssayCount: nextEssay
  };
}

/**
 * Unified state machine transition for both card/chip clicks and natural language messages
 */
export function advanceConversationStep(
  arg1: string | Partial<ExamConfig>,
  currentStep: ExamStep,
  arg3: Partial<ExamConfig> | string,
  teacherProfileOrMatrix?: TeacherProfile | MatrixRow[] | null,
  currentMatrixArg?: MatrixRow[]
): ConversationStateResult {
  const rawInput: string = typeof arg1 === 'string' ? arg1 : (arg3 as string);
  const currentConfig: Partial<ExamConfig> =
    typeof arg1 === 'string' ? (arg3 as Partial<ExamConfig>) : arg1;
  const teacherProfile: TeacherProfile | null | undefined = Array.isArray(teacherProfileOrMatrix)
    ? undefined
    : teacherProfileOrMatrix;
  const currentMatrix: MatrixRow[] | undefined = Array.isArray(teacherProfileOrMatrix)
    ? teacherProfileOrMatrix
    : currentMatrixArg;
  const title = getTeacherTitle(teacherProfile);

  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();

  // Social turns are not exam configuration. Preserve the current workflow and controls.
  const social = normalizeVietnameseText(trimmed);
  if (isSocialConversationTurn(trimmed)) {
    const ack = /cam on/.test(social) ? `Dạ, em rất vui được hỗ trợ ${title}.` : /khoe khong/.test(social) ? `Dạ em vẫn sẵn sàng hỗ trợ ${title}.` : /ten gi|la ai|lam gi/.test(social) ? 'Em là trợ lý hỗ trợ lập ma trận, tạo và rà soát đề Toán lớp 4.' : /tam biet/.test(social) ? `Chào ${title}. Khi quay lại, ${title} có thể tiếp tục bước đang làm.` : `Em chào ${title}!`;
    const cfg = ensureFullExamConfig(currentConfig);
    if (currentStep === 'matrix_draft' && currentMatrix?.length) {
      const reply = `${ack} Thầy/Cô có thể xem lại, điều chỉnh hoặc phê duyệt ma trận đang có.`;
      return {nextStep:currentStep, updatedConfig:cfg, assistantReply:reply, replyText:reply, interactiveMatrix:currentMatrix, detectedIntent:'general_qa'};
    }
    if (currentStep === 'exam_completed') {
      const reply = `${ack} Thầy/Cô có thể xem, chỉnh sửa đề hiện tại hoặc tạo đề mới.`;
      return {nextStep:currentStep,updatedConfig:cfg,assistantReply:reply,replyText:reply,quickReplies:['Tạo đề khác'],detectedIntent:'general_qa'};
    }
    const next = getNextMissingStep(currentConfig);
    const built = buildStepPromptAndOptions(next, cfg, ack, teacherProfile);
    return {nextStep:next, updatedConfig:cfg, assistantReply:built.assistantReply, replyText:built.assistantReply, quickReplies:built.quickReplies, customWidget:built.customWidget, customWidgetTarget:built.customWidgetTarget, showConfigSummary:next==='config_confirmation', detectedIntent:'general_qa'};
  }

  // Requirement II.4: Multi-stage intent detection
  const intentCheck = analyzeTeacherSetupIntent(rawInput, currentStep, currentConfig, currentMatrix);
  if (intentCheck.intent === 'start_new_exam') {
    const freshConfig: ExamConfig = ensureFullExamConfig({
      aiTone: teacherProfile?.preferredAiTone || currentConfig.aiTone,
      schoolName: teacherProfile?.schoolName || currentConfig.schoolName,
      className: teacherProfile?.defaultClassName || currentConfig.className,
      collectedFields: {}
    });
    const parsed = extractConfigFromNaturalLanguage(rawInput, freshConfig);
    const collected = Object.fromEntries(parsed.newlyDetectedFields.map(f=>[f,true]));
    // A new session cannot inherit stale approval, scope selection or level counts.
    const nextConfig = ensureFullExamConfig({...freshConfig,...parsed.configPatch,collectedFields:collected,approvedMatrixHash:undefined,approvedMatrixVersion:undefined,approvedAt:undefined});
    const nextStep = parsed.conflicts[0]?.field || getNextMissingStep(nextConfig);
    const ack = `Dạ ${title}, em mở phiên tạo đề mới. Các thông tin đã nêu trong yêu cầu được giữ lại để tiếp tục.`;
    const built = buildStepPromptAndOptions(nextStep as ExamStep,nextConfig,ack,teacherProfile);
    const conflictText=parsed.conflicts.map(c=>c.message).join('\n');
    return {nextStep:nextStep as ExamStep,updatedConfig:nextConfig,assistantReply:conflictText||built.assistantReply,replyText:conflictText||built.assistantReply,fieldKey:nextStep==='config_confirmation'?undefined:nextStep as ConfigFieldKey,quickReplies:parsed.conflicts[0]?.quickReplies||built.quickReplies,customWidget:built.customWidget,customWidgetTarget:built.customWidgetTarget,showConfigSummary:nextStep==='config_confirmation',conflictDetected:!!conflictText,detectedIntent:'start_new_exam',startNewExamRequested:true};
  }

  if (intentCheck.intent === 'major_matrix_change' && intentCheck.questionDelta) {
    const proposal = buildMajorMatrixChangeProposal(
      rawInput,
      currentConfig,
      currentMatrix,
      intentCheck.questionDelta
    );
    const msg =
      `Dạ ${title}, ${proposal.explanation}\n\n` +
      `${title} kiểm tra bản xem trước ma trận bên dưới và bấm **Áp dụng thay đổi ma trận** hoặc **Phê duyệt ma trận** để xác nhận nhé!`;
    return {
      nextStep: 'matrix_draft',
      updatedConfig: proposal.proposedConfig,
      assistantReply: msg,
      replyText: msg,
      interactiveMatrix: proposal.proposedMatrix,
      detectedIntent: 'major_matrix_change',
      matrixMajorChangeProposal: proposal
    };
  }

  // Check if user triggered a rewind action
  if (
    lower.startsWith('rewind_') ||
    lower === 'đổi phạm vi bài học' ||
    lower === 'đổi số câu / hình thức' ||
    lower === 'chỉnh sửa thông tin cấu hình' ||
    lower === 'chỉnh sửa'
  ) {
    if (
      lower === 'đổi phạm vi bài học' ||
      lower === 'chỉnh sửa thông tin cấu hình' ||
      lower === 'chỉnh sửa'
    ) {
      return rewindConfigStep('learning_scope', currentConfig, teacherProfile);
    }
    if (lower === 'đổi số câu / hình thức') {
      return rewindConfigStep('question_count', currentConfig, teacherProfile);
    }
    const field = lower.replace('rewind_', '') as ConfigFieldKey;
    if (ORDERED_CONFIG_FIELDS.includes(field)) {
      return rewindConfigStep(field, currentConfig, teacherProfile);
    }
  }

  // Handle matrix confirmation trigger
  if (
    lower === 'xác nhận & tạo ma trận' ||
    lower === 'xác nhận cấu hình & lập ma trận đề' ||
    lower === 'tạo bảng ma trận đề' ||
    lower === 'lập ma trận' ||
    lower === 'tạo ma trận'
  ) {
    const fullCfg = ensureFullExamConfig({
      ...currentConfig,
      approvedMatrixVersion: undefined,
      approvedMatrixHash: undefined,
      approvedAt: undefined
    });
    const matrix = generateInitialMatrixDraft(fullCfg, {
      variationSeed: `fresh-${Date.now()}-${Math.random()}`
    });
    const scopeLabel = `Bài ${fullCfg.startLessonId}–${fullCfg.endLessonId}`;
    const msg =
      `Dạ ${title}, em đang chuẩn bị **bảng ma trận và bảng đặc tả đề kiểm tra mới** (${scopeLabel}, ${fullCfg.mcqCount + fullCfg.essayCount} câu, 10,0 điểm) theo Thông tư 27/2020/TT-BGDĐT.\n\n` +
      `${title} xem hoặc điều chỉnh ma trận, sau đó bấm **Phê duyệt ma trận** để sinh đề nhé!`;
    return {
      nextStep: 'matrix_draft',
      updatedConfig: fullCfg,
      assistantReply: msg,
      replyText: msg,
      interactiveMatrix: matrix
    };
  }

  // Handle explicit custom widget triggers — NEVER silently default!
  if (lower === 'scope_custom' || lower === 'tùy chỉnh phạm vi' || lower === 'tùy chỉnh phạm vi bài học') {
    const fullCfg = ensureFullExamConfig(currentConfig);
    const msg = `Dạ ${title}, ${title} kéo chọn **Bài bắt đầu – Bài kết thúc** ở khung bên dưới hoặc nhập số bài (VD: *"Từ Bài 1 đến Bài 15"* hoặc *"Chỉ lấy đến Bài 20"*):`;
    return {
      nextStep: 'learning_scope',
      updatedConfig: fullCfg,
      assistantReply: msg,
      replyText: msg,
      fieldKey: 'learning_scope',
      customWidget: 'lesson_range_picker'
    };
  }

  if (lower === 'duration_custom' || lower === 'tùy chỉnh thời gian' || lower === 'tùy chỉnh số phút') {
    const fullCfg = ensureFullExamConfig(currentConfig);
    const msg =
      `Dạ ${title}, ${title} vui lòng nhập **số phút làm bài** (từ 15 đến 120 phút, ví dụ: 35, 40, 45):`;
    return {
      nextStep: 'duration',
      updatedConfig: fullCfg,
      assistantReply: msg,
      replyText: msg,
      fieldKey: 'duration',
      customWidget: 'custom_number_input',
      customWidgetTarget: 'duration'
    };
  }

  if (lower === 'qcount_custom' || lower === 'tùy chỉnh số câu') {
    const fullCfg = ensureFullExamConfig(currentConfig);
    const msg =
      `Dạ ${title}, ${title} vui lòng nhập **tổng số câu hỏi** của đề (từ 4 đến 30 câu, ví dụ: 8, 10, 12):`;
    return {
      nextStep: 'question_count',
      updatedConfig: fullCfg,
      assistantReply: msg,
      replyText: msg,
      fieldKey: 'question_count',
      customWidget: 'custom_number_input',
      customWidgetTarget: 'question_count'
    };
  }

  if (
    lower === 'format_combined_custom' ||
    lower === 'kết hợp (tự chia số câu tn & tl)' ||
    lower === 'kết hợp trắc nghiệm & tự luận'
  ) {
    const totalQ = (currentConfig.mcqCount || 0) + (currentConfig.essayCount || 0) || 10;
    const defMcq = Math.round(totalQ * 0.6);
    const defEssay = totalQ - defMcq;
    const fullCfg = ensureFullExamConfig({
      ...currentConfig,
      format: 'mcq_and_essay',
      mcqCount: defMcq,
      essayCount: defEssay
    });
    const msg = `Với hình thức **Kết hợp Trắc nghiệm & Tự luận** (tổng **${totalQ} câu**), Thầy/Cô muốn bao nhiêu câu Trắc nghiệm và bao nhiêu câu Tự luận?`;
    return {
      nextStep: 'format',
      updatedConfig: fullCfg,
      assistantReply: msg,
      replyText: msg,
      fieldKey: 'format',
      customWidget: 'combined_format_stepper'
    };
  }

  if (
    lower === 'levels_custom' ||
    lower === 'tự điều chỉnh mức độ' ||
    lower === 'tự điều chỉnh số câu mức 1 – 2 – 3'
  ) {
    const totalQ = (currentConfig.mcqCount || 0) + (currentConfig.essayCount || 0) || 10;
    const fullCfg = ensureFullExamConfig(currentConfig);
    const msg = `Thầy/Cô hãy điều chỉnh **số câu hỏi cho từng mức độ (Mức 1 – Mức 2 – Mức 3)** sao cho tổng bằng đúng **${totalQ} câu**:`;
    return {
      nextStep: 'level_distribution',
      updatedConfig: fullCfg,
      assistantReply: msg,
      replyText: msg,
      fieldKey: 'level_distribution',
      customWidget: 'level_distribution_stepper'
    };
  }

  if (
    lower === 'req_custom' ||
    lower === 'tùy chỉnh yêu cầu' ||
    lower === 'nhập yêu cầu khác'
  ) {
    const fullCfg = ensureFullExamConfig(currentConfig);
    const msg =
      'Thầy/Cô hãy nhập **yêu cầu bổ sung** cho đề kiểm tra vào ô hội thoại bên dưới (ví dụ: *"Câu vận dụng liên quan đến thu hoạch nông sản, số liệu tròn chục dễ tính"*):';
    return {
      nextStep: 'additional_requirements',
      updatedConfig: fullCfg,
      assistantReply: msg,
      replyText: msg,
      fieldKey: 'additional_requirements',
      customWidget: 'custom_text_input',
      customWidgetTarget: 'additional_requirements'
    };
  }

  const collectedMap: Partial<Record<ConfigFieldKey, boolean>> = {
    ...(currentConfig.collectedFields || {})
  };
  let mergedConfig: Partial<ExamConfig> = { ...currentConfig };

  // Bare numeric inputs when user is on duration or question_count
  if (currentStep === 'duration' && /^\d+$/.test(trimmed)) {
    const mins = parseInt(trimmed, 10);
    if (mins < 15 || mins > 120) {
      const msg =
        'Số phút chưa hợp lệ. Với học sinh lớp 4, thời lượng kiểm tra định kì cần nằm trong khoảng **15 đến 120 phút** (thường là 35–45 phút). Thầy/Cô vui lòng nhập lại:';
      return {
        nextStep: 'duration',
        updatedConfig: ensureFullExamConfig(currentConfig),
        assistantReply: msg,
        replyText: msg,
        fieldKey: 'duration',
        customWidget: 'custom_number_input',
        customWidgetTarget: 'duration',
        validationError: 'Thời lượng phải từ 15 đến 120 phút.'
      };
    }
    mergedConfig.durationMinutes = mins;
    collectedMap.duration = true;
  } else if (currentStep === 'question_count' && /^\d+$/.test(trimmed)) {
    const count = parseInt(trimmed, 10);
    if (count < 4 || count > 30) {
      const msg =
        'Giao diện hỗ trợ tổng số câu hỏi từ **4 đến 30 câu** để thuận tiện thiết lập đề. Thầy/Cô vui lòng nhập lại:';
      return {
        nextStep: 'question_count',
        updatedConfig: ensureFullExamConfig(currentConfig),
        assistantReply: msg,
        replyText: msg,
        fieldKey: 'question_count',
        customWidget: 'custom_number_input',
        customWidgetTarget: 'question_count',
        validationError: 'Số câu hỏi phải từ 4 đến 30 câu.'
      };
    }
    const fmt = mergedConfig.format || 'mcq_and_essay';
    const mc =
      fmt === 'mcq_only' ? count : fmt === 'essay_only' ? 0 : Math.round(count * 0.6);
    mergedConfig.mcqCount = mc;
    mergedConfig.essayCount = count - mc;
    collectedMap.question_count = true;
  } else if (currentStep === 'learning_scope' && /^\d+\s*[-–tođến]+\s*\d+$/i.test(trimmed)) {
    const nums = trimmed.match(/\d+/g)?.map(Number) || [];
    if (nums.length >= 2) {
      const s = Math.min(nums[0], nums[1]);
      const e = Math.max(nums[0], nums[1]);
      if (s < 1 || e > GRADE_4_LESSONS.length) {
        const msg = `Danh mục theo dõi tiến độ Toán 4 gồm **73 bài học** (từ Bài 1 đến Bài 73). Phạm vi Bài ${s}–Bài ${e} nằm ngoài phạm vi 1–73. Thầy/Cô vui lòng chọn lại:`;
        return {
          nextStep: 'learning_scope',
          updatedConfig: ensureFullExamConfig(currentConfig),
          assistantReply: msg,
          replyText: msg,
          fieldKey: 'learning_scope',
          customWidget: 'lesson_range_picker',
          validationError: 'Chỉ số bài học phải từ 1 đến 73.'
        };
      }
      if(s!==mergedConfig.startLessonId||e!==mergedConfig.endLessonId)delete mergedConfig.selectedLessonIds;
      mergedConfig.startLessonId = s;
      mergedConfig.endLessonId = e;
      mergedConfig.learningScope = buildScopeSummaryFromRange(s, e);
      collectedMap.learning_scope = true;
    }
  }

  // Handle combined format quick reply with default split e.g. "Kết hợp Trắc nghiệm & Tự luận (6 TN + 4 TL)"
  if (lower.includes('format_combined') || /kết\s*hợp.*\d+\s*tn\s*\+\s*\d+\s*tl/i.test(lower)) {
    const totalQ = (mergedConfig.mcqCount || 0) + (mergedConfig.essayCount || 0) || 10;
    const m = lower.match(/(\d+)\s*tn\s*\+\s*(\d+)\s*tl/i);
    const mc = m ? parseInt(m[1], 10) : Math.round(totalQ * 0.6);
    const tl = m ? parseInt(m[2], 10) : totalQ - mc;
    mergedConfig.format = 'mcq_and_essay';
    mergedConfig.mcqCount = mc;
    mergedConfig.essayCount = tl;
    collectedMap.format = true;
  }

  // Extract any fields from natural language or structured codes
  const { configPatch, newlyDetectedFields, conflicts } = extractConfigFromNaturalLanguage(
    rawInput,
    mergedConfig
  );

  // If currently on additional_requirements and user typed custom free text
  if (
    currentStep === 'additional_requirements' &&
    !newlyDetectedFields.includes('additional_requirements') &&
    trimmed.length >= 2
  ) {
    configPatch.additionalRequirements = trimmed;
    newlyDetectedFields.push('additional_requirements');
  }

  if (newlyDetectedFields.includes('exam_type') && !newlyDetectedFields.includes('learning_scope') && (!mergedConfig.collectedFields?.learning_scope || (configPatch.semester||mergedConfig.semester)!==mergedConfig.semester || (configPatch.examType||mergedConfig.examType)!==mergedConfig.examType)) {
    const sem = configPatch.semester || mergedConfig.semester || 'HK1';
    const type = configPatch.examType || mergedConfig.examType || 'mid_term';
    const defRange = resolveExamLessonRange({ semester: sem, examType: type });
    configPatch.startLessonId = defRange.startLessonId;
    configPatch.endLessonId = defRange.endLessonId;
    configPatch.learningScope =
      sem === 'HK1' && type === 'mid_term'
        ? SUGGESTED_SCOPES_BY_EXAM_TYPE.mid_term_hk1
        : sem === 'HK1' && type === 'final_term'
        ? SUGGESTED_SCOPES_BY_EXAM_TYPE.final_term_hk1
        : sem === 'HK2' && type === 'mid_term'
        ? SUGGESTED_SCOPES_BY_EXAM_TYPE.mid_term_hk2
        : SUGGESTED_SCOPES_BY_EXAM_TYPE.final_term_hk2;
  }

  const changedRange = (configPatch.startLessonId !== undefined && configPatch.startLessonId !== mergedConfig.startLessonId) || (configPatch.endLessonId !== undefined && configPatch.endLessonId !== mergedConfig.endLessonId) || (configPatch.semester !== undefined && configPatch.semester !== mergedConfig.semester) || (configPatch.examType !== undefined && configPatch.examType !== mergedConfig.examType);
  if (changedRange && !configPatch.selectedLessonIds) delete mergedConfig.selectedLessonIds;
  mergedConfig = {
    ...mergedConfig,
    ...configPatch
  };

  // Item 3: Any mid-way config change (including duration, learning_scope, etc.) invalidates prior matrix approval
  if (
    newlyDetectedFields.length > 0 ||
    (currentStep === 'duration' && collectedMap.duration) ||
    (currentStep === 'learning_scope' && collectedMap.learning_scope) ||
    (currentStep === 'question_count' && collectedMap.question_count)
  ) {
    delete mergedConfig.approvedMatrixVersion;
    delete mergedConfig.approvedMatrixHash;
    delete mergedConfig.approvedAt;
  }

  if (
    newlyDetectedFields.includes('question_count') &&
    !newlyDetectedFields.includes('level_distribution') &&
    mergedConfig.levelDistribution
  ) {
    const newTotal = (mergedConfig.mcqCount || 0) + (mergedConfig.essayCount || 0);
    if (newTotal >= 4) {
      const [l1, l2, l3] = allocateIntegerCountsByPercentage(newTotal, [
        mergedConfig.levelDistribution.level1,
        mergedConfig.levelDistribution.level2,
        mergedConfig.levelDistribution.level3
      ]);
      mergedConfig.levelQuestionCounts = { level1: l1, level2: l2, level3: l3 };
    }
  }

  for (const f of newlyDetectedFields) {
    collectedMap[f] = true;
  }

  // When teacher enters all 6 core parameters in one complete prompt without conflicts,
  // automatically satisfy optional additional_requirements and go straight to config_confirmation!
  const coreFields: ConfigFieldKey[] = [
    'exam_type',
    'learning_scope',
    'duration',
    'question_count',
    'format',
    'level_distribution'
  ];
  if (
    conflicts.length === 0 &&
    newlyDetectedFields.length >= 5 &&
    coreFields.every((f) => Boolean(collectedMap[f])) &&
    !collectedMap.additional_requirements
  ) {
    collectedMap.additional_requirements = true;
    mergedConfig.additionalRequirements = mergedConfig.additionalRequirements || 'Không thêm';
  }

  mergedConfig.collectedFields = collectedMap;

  // Build concise acknowledgement of newly detected fields
  const ackParts: string[] = [];
  if (newlyDetectedFields.includes('exam_type')) {
    const pLabel =
      mergedConfig.examType === 'mid_term'
        ? `Giữa học kì ${mergedConfig.semester === 'HK2' ? 'II' : 'I'}`
        : `Cuối ${mergedConfig.semester === 'HK2' ? 'năm học' : 'học kì I'}`;
    ackParts.push(`Kì kiểm tra: **${pLabel}**`);
  }
  if (
    newlyDetectedFields.includes('learning_scope') ||
    (currentStep === 'learning_scope' && collectedMap.learning_scope)
  ) {
    ackParts.push(
      `Phạm vi: **Bài ${mergedConfig.startLessonId} → Bài ${mergedConfig.endLessonId}** (${getLessonTitleById(
        mergedConfig.endLessonId || 17
      )})`
    );
  }
  if (
    newlyDetectedFields.includes('duration') ||
    (currentStep === 'duration' && collectedMap.duration)
  ) {
    ackParts.push(`Thời lượng: **${mergedConfig.durationMinutes} phút**`);
  }
  if (
    newlyDetectedFields.includes('question_count') ||
    (currentStep === 'question_count' && collectedMap.question_count)
  ) {
    const total = (mergedConfig.mcqCount || 0) + (mergedConfig.essayCount || 0);
    ackParts.push(`Số lượng: **${total} câu**`);
  }
  if (
    newlyDetectedFields.includes('format') ||
    (currentStep === 'format' && collectedMap.format)
  ) {
    const fmtText =
      mergedConfig.format === 'mcq_only'
        ? `100% Trắc nghiệm (${mergedConfig.mcqCount} câu)`
        : mergedConfig.format === 'essay_only'
        ? `100% Tự luận (${mergedConfig.essayCount} câu)`
        : `Kết hợp (${mergedConfig.mcqCount} TN + ${mergedConfig.essayCount} TL)`;
    ackParts.push(`Hình thức: **${fmtText}**`);
  }
  if (newlyDetectedFields.includes('level_distribution') && mergedConfig.levelDistribution) {
    const d = mergedConfig.levelDistribution;
    const c = mergedConfig.levelQuestionCounts;
    ackParts.push(
      `Tỷ lệ nhận thức: **${d.level1}% - ${d.level2}% - ${d.level3}%**${
        c ? ` (${c.level1} - ${c.level2} - ${c.level3} câu)` : ''
      }`
    );
  }
  if (newlyDetectedFields.includes('additional_requirements') && mergedConfig.additionalRequirements) {
    ackParts.push(`Yêu cầu thêm: **${mergedConfig.additionalRequirements}**`);
  }

  // Stop & ask teacher to confirm whenever conflicts exist (NEVER silently overwrite teacher numbers!)
  if (conflicts.length > 0) {
    const primaryConflict = conflicts[0];
    const ackPrefix = ackParts.length > 0 ? `Dạ em đã ghi nhận: ${ackParts.join(' · ')}.\n\n` : '';
    const conflictBody = conflicts.map((c) => `⚠️ ${c.message}`).join('\n\n');
    const fullConfigConflict = ensureFullExamConfig(mergedConfig);
    return {
      nextStep: primaryConflict.field as ExamStep,
      updatedConfig: fullConfigConflict,
      assistantReply: `${ackPrefix}${conflictBody}`,
      replyText: `${ackPrefix}${conflictBody}`,
      fieldKey: primaryConflict.field,
      showConfigSummary: false,
      quickReplies: primaryConflict.quickReplies,
      validationError: primaryConflict.message,
      conflictDetected: true
    };
  }

  const nextStep = getNextMissingStep(mergedConfig);
  const ackLine = ackParts.length > 0 ? `Dạ em đã ghi nhận: ${ackParts.join(' · ')}.` : '';
  const fullConfig = ensureFullExamConfig(mergedConfig);

  // Item 3: If the teacher was already reviewing the matrix (`matrix_draft`) and changed config mid-way
  // (e.g., changing duration from 35 to 45 mins or changing lesson range), preserve unrelated fields,
  // update affected matrix rows if scope/counts changed, mark old matrix approval invalid, and stay on matrix_draft!
  if (
    currentStep === 'matrix_draft' &&
    currentMatrix &&
    currentMatrix.length > 0 &&
    newlyDetectedFields.length > 0 &&
    nextStep === 'config_confirmation'
  ) {
    const needsMatrixRebuild =
      newlyDetectedFields.includes('exam_type') ||
      newlyDetectedFields.includes('learning_scope') ||
      newlyDetectedFields.includes('question_count') ||
      newlyDetectedFields.includes('format') ||
      newlyDetectedFields.includes('level_distribution');
    const updatedMatrix = needsMatrixRebuild
      ? generateInitialMatrixDraft(fullConfig, {
          variationSeed: `midway-update-${Date.now()}`
        })
      : currentMatrix;
    const reapprovalMsg =
      `${ackLine}\n\n` +
      `Dạ ${title}, em đã giữ nguyên các thông tin không liên quan, cập nhật cấu hình mới và **đánh dấu ma trận cần phê duyệt lại** (không sinh đề bằng cấu hình cũ). ${title} kiểm tra lại ma trận bên dưới rồi bấm **Phê duyệt ma trận** nhé!`;
    return {
      nextStep: 'matrix_draft',
      updatedConfig: fullConfig,
      assistantReply: reapprovalMsg,
      replyText: reapprovalMsg,
      interactiveMatrix: updatedMatrix,
      detectedIntent: 'update_config'
    };
  }

  const built = buildStepPromptAndOptions(nextStep, mergedConfig, ackLine, teacherProfile);

  const stepToFieldKey: Partial<Record<ExamStep, ConfigFieldKey>> = {
    exam_type: 'exam_type',
    learning_scope: 'learning_scope',
    duration: 'duration',
    question_count: 'question_count',
    format: 'format',
    format_detail: 'format_detail',
    level_distribution: 'level_distribution',
    additional_requirements: 'additional_requirements'
  };

  return {
    nextStep,
    updatedConfig: fullConfig,
    assistantReply: built.assistantReply,
    replyText: built.assistantReply,
    fieldKey: stepToFieldKey[nextStep],
    showConfigSummary: nextStep === 'config_confirmation',
    quickReplies: built.quickReplies,
    customWidget: built.customWidget,
    customWidgetTarget: built.customWidgetTarget
  };
}

/**
 * Parses a school teaching plan (Kế hoạch dạy học / Phân phối chương trình)
 * to identify taught Grade 4 lessons and propose an exam lesson scope for teacher confirmation.
 */
export function parseTeachingPlanToLessonRange(rawPlanText: string): {
  startLessonId: number;
  endLessonId: number;
  matchedLessons: Array<{ id: number; title: string; weekSuggested: number }>;
  summary: string;
} {
  const norm = normalizeVietnameseText(rawPlanText);
  const matchedIds = new Set<number>();

  // 1. Match explicit "Bài X" mentions
  const baiRegex = /\bbai\s*(\d{1,2})\b/g;
  for (const m of norm.matchAll(baiRegex)) {
    const id = parseInt(m[1], 10);
    if (id >= 1 && id <= 73) {
      matchedIds.add(id);
    }
  }

  // 2. Match explicit "Tuần X" mentions
  const tuanRegex = /\btuan\s*(\d{1,2})\b/g;
  let maxWeek = 0;
  for (const m of norm.matchAll(tuanRegex)) {
    const w = parseInt(m[1], 10);
    if (w >= 1 && w <= 35 && w > maxWeek) {
      maxWeek = w;
    }
  }

  // 3. Match lesson titles by normalized substring
  for (const lesson of GRADE_4_LESSONS) {
    const normTitle = normalizeVietnameseText(lesson.title);
    if (normTitle.length >= 10 && norm.includes(normTitle)) {
      matchedIds.add(lesson.id);
    }
  }

  if (matchedIds.size === 0 && maxWeek > 0) {
    for (const lesson of GRADE_4_LESSONS) {
      const approxWeek = Math.ceil((lesson.id / 73) * 35);
      if (approxWeek <= maxWeek) {
        matchedIds.add(lesson.id);
      }
    }
  }

  const sortedIds = Array.from(matchedIds).sort((a, b) => a - b);
  const startLessonId = sortedIds.length > 0 ? Math.min(1, sortedIds[0]) : 1;
  const endLessonId = sortedIds.length > 0 ? sortedIds[sortedIds.length - 1] : 17;

  const matchedLessons = GRADE_4_LESSONS.filter(
    (l) => l.id >= startLessonId && l.id <= endLessonId
  ).map((l) => ({
    id: l.id,
    title: l.title,
    weekSuggested: Math.ceil((l.id / 73) * 35)
  }));

  const summary = `Đã nhận diện ${matchedLessons.length} bài học từ Kế hoạch dạy học: từ Bài ${startLessonId} (${getLessonTitleById(
    startLessonId
  )}) đến Bài ${endLessonId} (${getLessonTitleById(endLessonId)}).`;

  return {
    startLessonId,
    endLessonId,
    matchedLessons,
    summary
  };
}

/**
 * Feature II.12: Parses an imported exam text (from Word/PDF/text paste) into structured editable
 * QuestionItem[] and GradingItem[] so teachers can edit, audit, and export on the A4 workspace.
 */
export function parseImportedExamText(rawText: string): {
  questions: QuestionItem[];
  gradingGuide: GradingItem[];
  numberingDiagnostics: ImportNumberingDiagnostics;
  confidenceSummary: Record<ImportConfidenceLevel, number>;
  detectedSummary: string;
  unreadableWarning?: string;
} {
  const parsed = parseQuestionBankDocument(rawText, 'de-nhap-van-ban.txt');
  return {
    questions: parsed.questions,
    gradingGuide: parsed.gradingGuide,
    numberingDiagnostics: parsed.numberingDiagnostics,
    confidenceSummary: parsed.confidenceSummary,
    detectedSummary: parsed.detectedSummary,
    unreadableWarning: parsed.unreadableWarning
  };
}



