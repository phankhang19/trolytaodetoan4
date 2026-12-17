export type ExamSemester = 'HK1' | 'HK2';

export type ExamType = '15_min' | 'mid_term' | 'final_term' | 'review' | 'custom';

export type TeacherGender = 'Nam' | 'Nữ' | 'Không chia sẻ';
export type TeacherHonorific = 'Thầy' | 'Cô' | 'Thầy/Cô';

export function normalizeTeacherGender(raw?: string | null): TeacherGender {
  const clean = String(raw || '').trim();
  if (clean === 'Nam') return 'Nam';
  if (clean === 'Nữ') return 'Nữ';
  return 'Không chia sẻ';
}

export function resolveTeacherTitle(gender?: string | null): TeacherHonorific {
  const norm = normalizeTeacherGender(gender);
  if (norm === 'Nam') return 'Thầy';
  if (norm === 'Nữ') return 'Cô';
  return 'Thầy/Cô';
}

export function formatTeacherSalutation(text: string, honorific?: string | null): string {
  if (!text) return text;
  const h = (honorific || '').trim();
  if (!h || h === 'Thầy/Cô') return text;
  return text
    .replace(/Thầy\/Cô/g, h)
    .replace(/thầy\/cô/g, h === 'Thầy' ? 'thầy' : 'cô');
}

export function resolveOnboardingResumeStep(profile?: {
  isOnboarded?: boolean;
  onboardingStep?: number;
  displayName?: string;
  schoolName?: string;
  schoolYear?: string;
  defaultDuration?: number;
} | null): number {
  if (!profile) return 1;
  if (profile.isOnboarded) return 5;
  const savedStep = Number(profile.onboardingStep) || 1;
  if (!profile.displayName || !profile.displayName.trim() || savedStep <= 1) return 1;
  if (savedStep <= 2) return 2;
  if (!profile.schoolName || !profile.schoolName.trim() || savedStep <= 3) return 3;
  if (!profile.schoolYear || !profile.defaultDuration || savedStep <= 4) return 4;
  return 5;
}

export type AttachmentUploadKind = 'matrix' | 'specification' | 'question_bank' | 'reference_doc';

export type ImportConfidenceLevel = 'Chắc chắn' | 'Cần kiểm tra' | 'Không đọc được';

export interface ImportCellValidationError {
  rowIndex: number;
  columnName: string;
  rawValue: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ImportNumberingDiagnostics {
  observedNumbers: number[];
  detectedNumbers?: number[];
  missingNumbers: number[];
  duplicateNumbers: number[];
  warnings: string[];
  warningMessage?: string;
}

export type QuestionType =
  | 'mcq'
  | 'true_false'
  | 'matching'
  | 'fill_blank'
  | 'short_answer'
  | 'vertical_calc'
  | 'essay'
  | 'word_problem';

export interface TrueFalseSubItem {
  id: string; // 'a' | 'b' | 'c' | 'd'
  statement: string;
  isCorrect: boolean;
  score?: number;
}

export interface MatchingPair {
  id: string; // '1' | '2' | '3' | '4'
  leftText: string;
  rightText: string;
  matchedRightId?: string;
  score?: number;
}

export interface FillBlankItem {
  blankIndex: number;
  expectedAnswer: string;
  acceptableAnswers?: string[];
  unit?: string;
  score?: number;
}

export type QuestionLevel = 1 | 2 | 3;

export type QuestionSourceReason =
  | 'Từ kho câu hỏi nội bộ'
  | 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu'
  | 'Biến đổi số liệu từ dạng bài đã có'
  | 'Biến đổi ngữ cảnh từ dạng bài đã có'
  | 'Tham chiếu yêu cầu cần đạt'
  | 'Tham chiếu cấu trúc đề mẫu'
  | 'Giáo viên tự nhập';

export type VerificationStatus =
  | 'Đã kiểm chứng bằng thuật toán'
  | 'AI đã rà soát'
  | 'Đã kiểm tra tự động'
  | 'Phát hiện lỗi'
  | 'Chưa kiểm chứng'
  | 'Cần giáo viên thẩm định'
  | 'Đạt'
  | 'Chưa kiểm tra'
  | 'Cần xem lại'
  | 'Cần giáo viên xác nhận'
  | 'Không đủ dữ liệu để kết luận';

export type ExamWorkflowStatus =
  | 'Đang thu thập yêu cầu'
  | 'Chờ xác nhận cấu hình'
  | 'Đang chỉnh ma trận'
  | 'Ma trận đã duyệt'
  | 'Đang tạo đề'
  | 'Chưa tạo hoàn tất'
  | 'Đã tạo đề – Chờ giáo viên phê duyệt'
  | 'Đề nháp'
  | 'Chờ rà soát'
  | 'Đã rà soát'
  | 'Sẵn sàng xuất đề'
  | 'Dữ liệu mẫu'
  | 'Cần điều chỉnh ma trận'
  | 'Đã được giáo viên phê duyệt'
  | 'Đã duyệt';

export interface OfficialYccdItem {
  id: string;
  code: string;
  topic:
    | 'Số và phép tính'
    | 'Hình học và Đo lường'
    | 'Một số yếu tố Thống kê và Xác suất'
    | 'Hoạt động thực hành và trải nghiệm';
  subtopic: string;
  verbatimText: string;
  sourceDocument: string;
  section: string;
  citation?: string;
  strand?: string;
  sampleTaskDescription?: string;
}

export interface ExamConflictDiffItem {
  section: 'title' | 'config' | 'matrix' | 'question' | 'grading';
  questionOrder?: number;
  field?: string;
  label: string;
  localValue?: string;
  remoteValue?: string;
  localSummary?: string;
  remoteSummary?: string;
}

export type CloudSyncStatus = 'synced' | 'syncing' | 'unsynced' | 'local_only';

export type ExamDetailTab = 'student_exam' | 'matrix' | 'rubric' | 'audit';

export type ExportDocumentMode = 'student_exam' | 'rubric' | 'matrix' | 'full_pack';

export interface QuestionAuditDetail {
  questionId: string;
  questionOrder: number;
  status: VerificationStatus;
  verificationLayer?: 'algorithmic' | 'ai_reviewed' | 'teacher_required' | 'teacher_review_required';
  issues: string[];
  messages: string[];
  suggestedFix?: string;
  targetElement?: string;
  targetMatrixRowId?: string;
  targetMatrixField?: string;
  pedagogicalLevelCheck?: {
    expectedLevel: QuestionLevel;
    inferredLevel: QuestionLevel;
    isAligned: boolean;
    reason?: string;
  };
  checks: {
    scopeOk: boolean;
    topicOk: boolean;
    learningObjectiveOk?: boolean;
    arithmeticOk: boolean;
    rubricOk: boolean;
    duplicateOk: boolean;
    levelOk?: boolean;
  };
}

export interface ReSolveQuestionResult {
  questionId: string;
  questionOrder: number;
  computedAnswer: string;
  currentAnswer: string;
  recordedAnswer?: string;
  isMatched: boolean;
  isMatch?: boolean;
  status?: 'verified' | 'mismatch' | 'unverified';
  confidence?: 'deterministic' | 'heuristic';
  suggestedFix?: string;
  explanation: string;
}

export interface QuestionTimeEstimate {
  questionId: string;
  questionOrder: number;
  type?: QuestionType;
  level?: QuestionLevel;
  estimatedMinutes: number;
  rationale: string;
  reason?: string;
}

export interface ExamTimeEstimateResult {
  totalEstimatedMinutes: number;
  configuredDurationMinutes: number;
  isOverTime: boolean;
  isOverloaded?: boolean;
  isTooShort?: boolean;
  isTooLong?: boolean;
  utilizationPercent?: number;
  warningMessage?: string;
  perQuestion: QuestionTimeEstimate[];
  perQuestionEstimates?: QuestionTimeEstimate[];
  overloadingQuestionOrders?: number[];
  replacementSuggestions?: Array<{
    questionOrder: number;
    currentMinutes: number;
    targetMinutes: number;
    learningObjective?: string;
    suggestion: string;
  }>;
}

export interface AuditSummaryCounts {
  verifiedCount: number;
  needsConfirmationCount: number;
  errorCount: number;
  uncheckedCount: number;
}

export interface QualityCheckResult {
  isPointsTen: VerificationStatus;
  isCalculationsCorrect: VerificationStatus;
  isLevelsBalanced: VerificationStatus;
  isLanguageGrade4Appropriate: VerificationStatus;
  isCurriculumAligned: VerificationStatus;
  isLearningObjectiveAligned?: VerificationStatus;
  isWholeExamDiverse?: VerificationStatus;
  isMatrixAligned?: VerificationStatus;
  isSlotAligned?: VerificationStatus;
  isRubricSynced?: VerificationStatus;
  isNotDuplicated?: VerificationStatus;
  isDuplicateFree?: VerificationStatus;
  auditSummaryCounts?: AuditSummaryCounts;
  questionAudits?: QuestionAuditDetail[];
  reSolveResults?: ReSolveQuestionResult[];
  timeEstimate?: ExamTimeEstimateResult;
  hasBlockingErrors?: boolean;
  lastCheckedAt?: string;
  notes: string[];
  disclaimer?: string;
  rejectedQuestionDiagnostics?: Array<{
    slotOrder: number;
    reason: string;
    replacedWith?: string;
  }>;
}

export interface QuestionOption {
  id: 'A' | 'B' | 'C' | 'D';
  text: string;
}

export interface RubricStep {
  step: number;
  description: string;
  subScore: number;
}

export type QuestionDiagramCategory =
  | 'geometry'
  | 'bar_model'
  | 'bar_chart'
  | 'column_chart'
  | 'illustration'
  | 'diagram'
  | 'chart';

export interface QuestionSvgDiagram {
  kind?: QuestionDiagramCategory;
  category?: QuestionDiagramCategory;
  title?: string;
  altText?: string;
  svgMarkup: string;
  caption?: string;
  params?: Record<string, string | number>;
  visualAuditStatus?: 'verified' | 'needs_review' | 'rejected';
  visualAuditIssues?: string[];
}

export type SvgDiagramSpec = QuestionSvgDiagram;

export type MascotRobotState = 'idle' | 'thinking' | 'responding' | 'completed';

export interface QuestionHistoryEntry {
  historyId?: string;
  id?: string;
  version?: number;
  timestamp: string;
  actor: 'teacher' | 'ai';
  reason: string;
  previousContent: string;
  newContent?: string;
  previousLevel?: QuestionLevel;
  newLevel?: QuestionLevel;
  previousOptions?: QuestionOption[];
  newOptions?: QuestionOption[];
  previousCorrectOption?: 'A' | 'B' | 'C' | 'D';
  newCorrectOption?: 'A' | 'B' | 'C' | 'D';
  previousTrueFalseItems?: TrueFalseSubItem[];
  previousMatchingPairs?: MatchingPair[];
  previousFillBlankItems?: FillBlankItem[];
  previousShortAnswerExpected?: string;
  previousVerticalExpressions?: string[];
  previousAnswerSummary?: string;
  newAnswerSummary?: string;
  previousSolution?: string;
  previousDetailedSolution?: string;
  newSolution?: string;
  previousRubricSteps?: RubricStep[];
  previousScore?: number;
  newScore?: number;
  previousSvgDiagram?: QuestionSvgDiagram;
  previousCustomImageUrl?: string;
}

export interface QuestionAiProposal {
  proposalId?: string;
  createdAt?: string;
  targetQuestionId?: string;
  targetQuestionOrder?: number;
  targetExamCode?: string;
  baseContentSignature?: string;
  instruction?: string;
  teacherInstruction?: string;
  explanation?: string;
  changeSummary?: string;
  proposedContent: string;
  proposedLevel?: QuestionLevel;
  levelChangeExplanation?: string;
  proposedOptions?: QuestionOption[];
  proposedCorrectOption?: 'A' | 'B' | 'C' | 'D';
  proposedTrueFalseItems?: TrueFalseSubItem[];
  proposedMatchingPairs?: MatchingPair[];
  proposedFillBlankItems?: FillBlankItem[];
  proposedShortAnswerExpected?: string;
  proposedVerticalExpressions?: string[];
  proposedScore?: number;
  proposedUnit?: string;
  proposedAnswerSummary: string;
  proposedDetailedSolution: string;
  proposedRubricSteps?: RubricStep[];
  proposedSvgDiagram?: QuestionSvgDiagram;
  hasBlockingErrors?: boolean;
  validationIssues?: string[];
}

export interface QuestionPedagogicalSuggestion {
  questionId?: string;
  questionOrder?: number;
  issue?: string;
  issueDescription?: string;
  proposedContent?: string;
  suggestedContent?: string;
  proposedOptions?: QuestionOption[];
  suggestedOptions?: QuestionOption[];
  proposedCorrectOption?: 'A' | 'B' | 'C' | 'D';
  suggestedCorrectOption?: 'A' | 'B' | 'C' | 'D';
  proposedAnswerSummary?: string;
  suggestedAnswerSummary?: string;
  proposedSolution?: string;
  suggestedDetailedSolution?: string;
  reason: string;
}

export interface QuestionItem {
  teacherReview?: { signature: string; reviewedAt: string; reviewedBy: string };
  /** Source linkage of V6 bank records; optional for imported and legacy items. */
  officialYccdId?: string;
  requiredLessonIds?: number[];
  id: string;
  order: number;
  type: QuestionType;
  level: QuestionLevel; // 1: Nhận biết, 2: Kết nối/thông hiểu, 3: Vận dụng
  topic: string;
  primaryTopic?: string;
  secondaryTopics?: string[];
  subtopic?: string;
  learningObjective?: string;
  secondaryLearningObjectives?: string[];
  lessonId?: number;
  slotId?: string;
  matrixRowId?: string;
  matrixSlotId?: string;
  mathType?: string;
  taskType?: string;
  content: string;
  options?: QuestionOption[]; // For MCQ
  correctOption?: 'A' | 'B' | 'C' | 'D'; // For MCQ
  trueFalseItems?: TrueFalseSubItem[]; // For True/False (Đúng - Sai)
  matchingPairs?: MatchingPair[]; // For Matching (Nối cột A - Cột B)
  fillBlankItems?: FillBlankItem[]; // For Fill-in-the-blank (Điền khuyết)
  blankAnswers?: string[]; // Quick string representation for blanks
  shortAnswerExpected?: string; // For Short Answer
  responseSubtype?: string;
  subItemSpecs?: Array<Record<string, unknown>>;
  verticalExpressions?: string[]; // For Vertical Calculations (Đặt tính rồi tính)
  score: number;
  sourceReason: QuestionSourceReason;
  verifiedStatus: VerificationStatus;
  verificationNotes?: string;
  contentFingerprint?: string;
  section?: 'TN' | 'TL';
  v6KnowledgeFacet?: string;
  v6BankFingerprint?: string; // Stable bank identity; independent of score and option order.
  isDuplicateCopy?: boolean;
  slotFailed?: boolean;
  slotFailureReason?: string;
  diagramSvg?: string;
  svgDiagram?: QuestionSvgDiagram;
  chartData?: {
    labels: string[];
    values: number[];
    unit: string;
    xAxisTitle?: string;
    yAxisTitle?: string;
  };
  customImageUrl?: string;
  customImageStoragePath?: string;
  customImageAssetId?: string;
  customImageCaption?: string;
  customImageWidth?: number;
  imageSource?:
    | 'gemini_image'
    | 'verified_svg'
    | 'upload'
    | 'curated_illustration_bank'
    | 'teacher_private_upload';
  honestSourceLabel?: string;
  visualAuditStatus?: 'verified' | 'needs_review' | 'failed';
  visualAuditIssues?: string[];
  imagePendingTeacherApproval?: boolean;
  verificationRetryPending?: boolean;
  imageSyncPending?: boolean;
  imageNeedsUpdate?: boolean;
  /** An edited task must not reuse an unconfirmed old answer. */
  answerNeedsReview?: boolean;
  essayLines?: number;
  subItems?: string[];
  importConfidence?: ImportConfidenceLevel;
  importConfidenceNote?: string;
  pedagogicalSuggestion?: QuestionPedagogicalSuggestion;
  pendingAiProposal?: QuestionAiProposal;
  questionHistory?: QuestionHistoryEntry[];
}

export interface GradingItem {
  questionId: string;
  questionOrder: number;
  answerSummary: string;
  detailedSolution: string;
  unit?: string;
  rubricSteps?: RubricStep[];
  score: number;
  maxScore?: number;
  trueFalseGrading?: Array<{ id: string; answer: 'Đ' | 'S'; score: number; rationale?: string }>;
  matchingGrading?: Array<{ left: string; right: string; score: number }>;
  matchingPairs?: MatchingPair[];
  fillBlankGrading?: Array<{ index: number; answer: string; score: number }>;
}

export interface MatrixRow {
  id: string;
  topic: string;
  subtopic: string;
  learningObjective: string; // Yêu cầu cần đạt
  lessonIds?: number[]; // Danh sách ID bài học thuộc hàng ma trận này
  mathTypes?: string[]; // Các dạng toán gắn với hàng ma trận
  isSuggestedObjective?: boolean; // Đánh dấu nội dung YCCĐ gợi ý cần giáo viên kiểm tra
  isLocked?: boolean; // Khóa hàng ma trận để không bị thay đổi khi cân bằng điểm hoặc sửa tự động
  level1McqCount: number;
  level1EssayCount: number;
  level2McqCount: number;
  level2EssayCount: number;
  level3McqCount: number;
  level3EssayCount: number;
  totalScore: number;
  slotSpecs?: MatrixSlotSpec[]; // Đặc tả chi tiết từng câu hỏi thuộc hàng ma trận này (dạng câu, YCCĐ, mức độ, điểm riêng)
}

export interface MatrixSlotSpec {
  slotId: string;
  rowId: string;
  rowIndex?: number;
  order?: number;
  positionOrder?: number;
  topic: string;
  primaryTopic?: string;
  secondaryTopics?: string[];
  subtopic: string;
  learningObjective: string;
  secondaryLearningObjectives?: string[];
  officialYccdId?: string;
  officialYccdCitation?: string;
  taskDescription?: string;
  lessonIds: number[];
  mathType?: string;
  taskType?: string;
  type: QuestionType;
  level: QuestionLevel;
  score: number;
  questionTypeName?: string;
  isCustomized?: boolean;
  isLocked?: boolean;
  assessmentSkill?: string;
  assessmentContent?: string;
  requiresVisual?: boolean;
  realWorld?: boolean;
  lockedGroupId?: string;
  knowledgeFacet?: string;
  professionalProfile?: 'balanced-grade4-v1' | 'balanced-grade4-v2';
  objectiveUnit?: number;
  objectiveItemCount?: number;
  subItemSpecs?: Array<Record<string, unknown>>;
}

export interface MatrixValidationError {
  code?: string;
  rowId?: string;
  rowIndex?: number;
  field?: string;
  message: string;
}

export interface MatrixValidationResult {
  isValid: boolean;
  errors: MatrixValidationError[];
  summary: {
    totalQuestions: number;
    expectedTotalQuestions: number;
    totalMcq: number;
    expectedMcq: number;
    totalEssay: number;
    expectedEssay: number;
    mcqPoints?: number;
    essayPoints?: number;
    level1Questions: number;
    expectedLevel1Questions: number;
    level2Questions: number;
    expectedLevel2Questions: number;
    level3Questions: number;
    expectedLevel3Questions: number;
    totalScore: number;
    expectedTotalScore: number;
    startLessonId: number;
    endLessonId: number;
  };
}

export interface MatrixDiffItem {
  rowId: string;
  rowLabel: string;
  field: string;
  before: string | number;
  after: string | number;
}

export interface MatrixAiProposal {
  instruction: string;
  explanation: string;
  summary?: string;
  proposedMatrix: MatrixRow[];
  diffs: MatrixDiffItem[];
  validation: MatrixValidationResult;
  clarificationNeeded?: string;
}

export type ExamStep =
  | 'exam_type'
  | 'learning_scope'
  | 'duration'
  | 'question_count'
  | 'format'
  | 'format_detail'
  | 'level_distribution'
  | 'additional_requirements'
  | 'config_confirmation'
  | 'matrix_draft'
  | 'exam_completed';

export type ConfigFieldKey =
  | 'exam_type'
  | 'learning_scope'
  | 'duration'
  | 'question_count'
  | 'format'
  | 'format_detail'
  | 'level_distribution'
  | 'additional_requirements';

export interface ExamConfig {
  semester: ExamSemester;
  examType: ExamType;
  durationMinutes: number;
  totalPoints: number; // Defaults to 10
  format: 'mcq_and_essay' | 'mcq_only' | 'essay_only';
  learningScope: string;
  aiTone?: 'academic' | 'friendly';
  startLessonId?: number; // Bài bắt đầu (mặc định 1)
  endLessonId?: number; // Bài kết thúc theo tiến độ thực tế (gợi ý: 17, 37, 59, 73)
  selectedLessonIds?: number[]; // Danh sách ID bài học được chọn cụ thể khi cần
  customLessonTopics?: string[]; // Danh sách bài học/chủ đề giáo viên nhập theo kế hoạch dạy học thực tế
  levelDistribution: {
    level1: number; // percentage, e.g. 40
    level2: number; // e.g. 40
    level3: number; // e.g. 20
  };
  levelQuestionCounts?: {
    level1: number;
    level2: number;
    level3: number;
  };
  levelRatioMode?: 'question_count' | 'score_points';
  codeCount?: number;
  mcqCount: number;
  essayCount: number;
  mcqTotalPoints?: number; // Tỉ lệ điểm trắc nghiệm (tách biệt với số câu trắc nghiệm)
  essayTotalPoints?: number; // Tỉ lệ điểm tự luận (tách biệt với số câu tự luận)
  additionalRequirements?: string;
  schoolName?: string;
  className?: string;
  collectedFields?: Partial<Record<ConfigFieldKey, boolean>>;
  approvedMatrixVersion?: number;
  approvedMatrixHash?: string;
  approvedAt?: string;
  approvedByUid?: string;
}

export interface PendingFilePreviewData {
  fileName: string;
  fileType?: string;
  sizeFormatted?: string;
  uploadKind?: AttachmentUploadKind;
  detectedType?: string;
  detectedDocType?:
    | 'matrix'
    | 'specification'
    | 'teaching_plan'
    | 'exam_text'
    | 'question_bank'
    | 'image_problem'
    | 'unknown';
  summary: string;
  extractedText: string;
  rawTextExcerpt?: string;
  startLessonId?: number;
  endLessonId?: number;
  suggestedStartLessonId?: number;
  suggestedEndLessonId?: number;
  learningScopeText?: string;
  extractedTopics?: string[];
  suggestedTopics?: string[];
  extractedQuestions?: string[];
  extractedMatrixRows?: MatrixRow[];
  extractedSlots?: MatrixSlotSpec[];
  extractedProblems?: ExtractedImageProblem[];
  questionBankItems?: PersonalQuestionBankItem[];
  excelQuestionBankItems?: PersonalQuestionBankItem[];
  numberingDiagnostics?: ImportNumberingDiagnostics;
  confidenceSummary?: Record<ImportConfidenceLevel, number>;
  validationErrors?: ImportCellValidationError[];
  requiresTeacherConfirmation?: boolean;
  referenceMatrixProposal?: {
    suggestedTitle?: string;
    suggestedSemester?: ExamSemester;
    suggestedExamType?: ExamType;
    suggestedDurationMinutes?: number;
    suggestedMcqCount?: number;
    suggestedEssayCount?: number;
    suggestedRows: MatrixRow[];
    notes: string[];
  };
  detectedExamSummary?: string;
  unreadableWarning?: string;
  isApplied?: boolean;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  content: string;
  timestamp: string;
  quickReplies?: string[];
  isAnswered?: boolean;
  selectedReply?: string;
  step?: ExamStep;
  fieldKey?: ConfigFieldKey;
  configSummary?: ExamConfig;
  stageProgress?: string;
  interactiveMatrix?: MatrixRow[];
  matrixApproved?: boolean;
  matrixVerificationStatus?: 'v6_verified' | 'local_unverified_v6';
  matrixVerificationNote?: string;
  matrixVersion?: number;
  approvedMatrixHash?: string;
  approvedAt?: string;
  generatedExamId?: string;
  pendingFilePreview?: PendingFilePreviewData;
  customWidget?:
    | 'lesson_range_picker'
    | 'custom_number_input'
    | 'custom_text_input'
    | 'combined_format_stepper'
    | 'level_distribution_stepper'
    | 'matrix_ai_diff'
    | 'generation_error_actions'
    | 'file_extraction_preview';
  customWidgetTarget?: 'duration' | 'question_count' | 'additional_requirements' | 'learning_scope';
  matrixAiProposal?: MatrixAiProposal;
  changedCellKeys?: string[];
  diffSummary?: string;
  matrixEditRetryPrompt?: string;
  generationErrorInfo?: {
    errorMessage: string;
    canUseDemoSample?: boolean;
  };
}

export interface ExamVersionSnapshot {
  versionId: string;
  savedAt?: string;
  createdAt?: string;
  label?: string;
  reason?: string;
  workflowStatus?: ExamWorkflowStatus;
  config?: ExamConfig;
  matrix?: MatrixRow[];
  questions?: QuestionItem[];
  gradingGuide?: GradingItem[];
  questionsCount?: number;
  totalQuestions?: number;
  totalPoints: number;
  storedInSubcollection?: boolean;
  matrixSpecificationTable?: MatrixSlotSpec[];
  examCodes?: DualExamCodeVariant[];
  approvedMatrixVersion?: number;
  approvedMatrixHash?: string;
}

export interface DualExamCodeVariant {
  code: '101' | '102' | '103' | '104' | string;
  label?: string;
  isSampleData?: boolean;
  isApproved?: boolean;
  approvedAt?: string;
  approvedByUid?: string;
  questions: QuestionItem[];
  gradingGuide: GradingItem[];
  qualityAudit?: QualityCheckResult;
}

export interface V6UsageHistory {
  questionFingerprints: string[];
  contentKeys: string[];
  stemHashes: string[];
  matrixFingerprints: string[];
  /** Hashes of number-normalized question prompts (soft novelty penalty). */
  templateHashes?: string[];
  /** Hash-only semantic history for switching YCCĐ, methods and contexts safely. */
  conceptHashes?: string[];
  objectiveHashes?: string[];
  facetHashes?: string[];
  contextHashes?: string[];
  strategyHashes?: string[];
  ideaHashes?: string[];
}

export interface MathExam {
  v6UsageHistory?: V6UsageHistory;
  id: string;
  userId: string;
  examSequenceNumber?: number;
  title: string;
  semester: ExamSemester;
  examType: ExamType;
  durationMinutes: number;
  totalPoints: number;
  totalQuestions: number;
  isPinned: boolean;
  isSampleData?: boolean;
  generationSource?: 'ai_verified' | 'bank_fallback' | 'sample_bank' | 'manual' | 'v6_bank';
  v6BankVersion?: string;
  /** Identifies the running server selection and audit contract. */
  v6EngineRelease?: string;
  workflowStatus?: ExamWorkflowStatus;
  incompleteSlotOrders?: number[];
  incompleteReason?: string;
  approvedMatrixVersion?: number;
  approvedMatrixHash?: string;
  approvedAt?: string;
  approvedByUid?: string;
  approvalStatusByCode?: Record<
    string,
    {
      isApproved: boolean;
      approvedAt?: string;
      approvedByUid?: string;
      auditSignature?: string;
    }
  >;
  generationId?: string;
  versionHistory?: ExamVersionSnapshot[];
  learningScope: string;
  schoolName?: string;
  className?: string;
  config: ExamConfig;
  matrix: MatrixRow[];
  matrixSpecificationTable?: MatrixSlotSpec[];
  matrixApprovalStatus?: 'pending' | 'approved';
  questions: QuestionItem[];
  gradingGuide: GradingItem[];
  examCodes?: DualExamCodeVariant[];
  activeExamCode?: '101' | '102' | '103' | '104' | string;
  currentStep?: ExamStep;
  qualityCheck: QualityCheckResult;
  qualityAudit?: QualityCheckResult;
  conversationHistory: ChatMessage[];
  contentSignature?: string;
  serverVersion?: number;
  lastUpdatedBySessionId?: string;
  syncPending?: boolean;
  localUpdatedAt?: string;
  isGuestTrial?: boolean;
  hasRemoteConflict?: boolean;
  conflictDiffs?: ExamConflictDiffItem[];
  createdAt: string;
  updatedAt: string;
  disclaimer: string;
}

export interface GenerateExamRequest {
  examId?: string;
  examSequenceNumber?: number;
  config: ExamConfig;
  approvedMatrix: MatrixRow[];
  approvedMatrixVersion?: number;
  approvedMatrixHash?: string;
  approvedAt?: string;
  conversationHistory?: ChatMessage[];
  schoolName?: string;
  className?: string;
  useSampleData?: boolean;
  avoidQuestionFingerprints?: string[];
  variationSeed?: string;
  variationMode?: 'keep_matrix' | 'change_context' | 'diverse_tasks' | 'alternative_matrix';
  wantsDualCodes?: boolean;
  generateCode102Only?: boolean;
  code101Questions?: QuestionItem[];
}

export interface GenerateExamResponse {
  exam: MathExam;
  code102Questions?: QuestionItem[];
  code102GradingGuide?: GradingItem[];
  isFallback: boolean;
  isSampleData: boolean;
  isComplete?: boolean;
  incompleteSlotOrders?: number[];
  incompleteReason?: string;
  repairedSlotCount?: number;
  historyDuplicateWarning?: string;
}

export interface ExtractedImageProblem {
  problemStem: string;
  pedagogicalNotes: string;
  solutionSteps: string[];
  finalAnswer: string;
  unit?: string;
  suggestedTopic?: 'Số và phép tính' | 'Hình học và Đo lường' | 'Một số yếu tố Thống kê và Xác suất';
  suggestedLessonId?: number;
  suggestedLevel?: QuestionLevel;
  suggestedType: QuestionType;
  suggestedScore?: number;
  options?: QuestionOption[];
  correctOption?: 'A' | 'B' | 'C' | 'D';
  importConfidence?: ImportConfidenceLevel;
  isReadable?: boolean;
  isUnreadable?: boolean;
  unreadableReason?: string;
  unreadableWarning?: string;
}

export interface SavedExamTemplate {
  id: string;
  name: string;
  schoolName?: string;
  className?: string;
  headerSubtitle?: string;
  examType: ExamType | string;
  semester: ExamSemester | string;
  durationMinutes: number;
  totalPoints?: number;
  format?: 'mcq_and_essay' | 'mcq_only' | 'essay_only';
  mcqCount: number;
  essayCount: number;
  questionTypes?: QuestionType[];
  startLessonId: number;
  endLessonId: number;
  levelDistribution: {
    level1: number;
    level2: number;
    level3: number;
  };
  config?: Partial<ExamConfig>;
  createdAt?: string;
}

export interface PersonalQuestionBankItem {
  id: string;
  userId?: string;
  savedAt: string;
  importedAt?: string;
  sourceFileName?: string;
  topic?: string;
  lessonId?: number;
  learningObjective?: string;
  level?: QuestionLevel;
  type?: QuestionType;
  solutionStructure?: string;
  contentFingerprint?: string;
  importConfidence?: ImportConfidenceLevel;
  importConfidenceNote?: string;
  question: QuestionItem;
  grading: GradingItem;
  tags: string[];
}

export interface SavedIllustrationItem {
  id: string;
  title: string;
  category: QuestionDiagramCategory;
  caption: string;
  svgMarkup?: string;
  imageUrl?: string;
  createdAt: string;
}

export interface TeacherProfile {
  userId: string;
  email: string;
  displayName: string;
  honorific?: TeacherHonorific;
  gender?: TeacherGender;
  schoolName: string;
  className?: string;
  defaultClassName?: string;
  schoolYear?: string;
  aiTone?: 'academic' | 'friendly';
  preferredAiTone?: 'academic' | 'friendly';
  defaultDuration: number;
  lastExamSequenceNumber?: number;
  isOnboarded?: boolean;
  onboardingStep?: number;
  onboardingChoice?: 'connect_gemini' | 'start_immediately';
  hasSeenQuickGuide?: boolean;
  hasCompletedGeminiConnect?: boolean;
  taughtUpToLessonId?: number;
  savedTemplates?: SavedExamTemplate[];
  personalQuestionBank?: PersonalQuestionBankItem[];
  savedIllustrations?: SavedIllustrationItem[];
  grade: string;
  themeMode?: 'light' | 'dark' | 'system';
  systemFont?: 'Be Vietnam Pro' | 'Inter' | 'Roboto' | 'Arial';
  systemFontSize?: number;
  examFont?: 'Times New Roman' | 'Arial' | 'Roboto' | 'Be Vietnam Pro';
  examFontSize?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CommunityComment {
  id: string;
  userId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface CommunityExamItem {
  id: string;
  authorUid: string;
  authorName: string;
  schoolName: string;
  hideSchoolName?: boolean;
  moderationStatus?: 'pending' | 'approved' | 'rejected';
  previousApprovedId?: string;
  versionNumber?: number;
  title: string;
  semester: ExamSemester;
  examType: ExamType;
  durationMinutes: number;
  totalQuestions: number;
  totalPoints: number;
  learningScope: string;
  tags: string[];
  likesCount: number;
  likedByUids: string[];
  savesCount: number;
  comments: CommunityComment[];
  reportsCount?: number;
  examPayload: MathExam;
  createdAt: string;
  updatedAt: string;
}

