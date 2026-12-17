'use client';
import { isSocialConversationTurn } from '@/lib/conversation-machine';
import { generateExamDocxBytesAsync } from '@/lib/docx-export';
import { validateExamForExport } from '@/lib/exam-rules';
import { apiFetch, isBackendConnectionError } from '@/lib/api-url';
import { bankApiPath, bankFetch } from '@/lib/bank-api-path';
import { newGuestId } from '@/lib/guest-session';
import {
  requestV6Plan,
  parseV6JsonResponse,
  isCurrentV6Exam,
  isAbortError
} from '@/lib/v6-plan-client';
import { V6_ENGINE_RELEASE } from '@/lib/v6-periodic-policy.mjs';

import { compactExamHistory, recentExamHistory } from '@/lib/v6-history';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Sparkles,
  Send,
  RefreshCw,
  FileCheck,
  CheckCircle2,
  AlertCircle,
  Clock,
  BookOpen,
  Image as ImageIcon,
  FastForward,
  Edit3,
  Layers,
  Table,
  Check,
  ClipboardList,
  PanelLeft,
  History,
  ArrowDown,
  Calendar,
  FileText,
  CheckSquare,
  ChevronDown,
  Plus,
  Minus,
  RotateCcw,
  SlidersHorizontal,
  Mic,
  MicOff,
  Volume2,
  Square,
  Upload,
  FolderPlus,
  Paperclip,
  X
} from 'lucide-react';
import {
  AttachmentUploadKind,
  ChatMessage,
  ConfigFieldKey,
  ExamConfig,
  MathExam,
  ExamStep,
  MascotRobotState,
  MatrixAiProposal,
  MatrixRow,
  PendingFilePreviewData
} from '@/lib/types';
import { useExam } from '@/lib/exam-context';
import { useAuth } from '@/lib/auth-context';
import {
  saveApprovedMatrixToFirestore,
  saveQuestionBankItemsToFirestore
} from '@/lib/firebase';
import {
  DEFAULT_LESSON_RANGES,
  GRADE_4_LESSONS,
  SUGGESTED_SCOPES_BY_EXAM_TYPE,
  buildConfiguredFallbackExam,
  generateInitialMatrixDraft,
  resolveExamLessonRange,
  resolveTargetLevelCounts,
  validateMatrix
} from '@/lib/curriculum-data';
import {
  advanceConversationStep,
  clampDualLessonRange,
  computeFormatSplitFromMcqCount,
  parseImportedExamText,
  parseTeachingPlanToLessonRange,
  rewindConfigStep
} from '@/lib/conversation-machine';
import {
  computeMatrixIntegrityHash,
  computeQuestionFingerprint,
  runComprehensiveExamAudit
} from '@/lib/exam-rules';
import { formatVietnameseDecimal } from '@/lib/math-format';
import {
  MascotWelcomeHero,
  EXAM_PERIOD_CARDS,
  QuickExamPeriodKey
} from './mascot-welcome-hero';
import { MarkdownRenderer } from './markdown-renderer';
import { InteractiveMatrixCard } from './interactive-matrix-card';
import { AIAvatar, StatusBadge, useToast } from './ui-shared';

interface ChatWorkspaceProps {
  onOpenImageModal: () => void;
  onOpenAuth?: (featureTitle?: string) => void;
}

let messageSeq = 1;
function createMessageId(prefix: string): string {
  messageSeq += 1;
  return `${prefix}-${messageSeq}-${Date.now().toString(36)}`;
}

function normalizeExamConfig(raw?: Partial<ExamConfig>, fallback?: ExamConfig): ExamConfig {
  const semester = raw?.semester || fallback?.semester || 'HK1';
  const examType = raw?.examType || fallback?.examType || 'mid_term';
  const mergedForScope: Partial<ExamConfig> = {
    ...fallback,
    ...raw,
    semester,
    examType
  };
  const { startLessonId, endLessonId, selectedLessonIds } =
    resolveExamLessonRange(mergedForScope);

  return {
    semester,
    examType,
    durationMinutes: Number(raw?.durationMinutes) || fallback?.durationMinutes || 40,
    totalPoints: Number(raw?.totalPoints) || fallback?.totalPoints || 10,
    format: raw?.format || fallback?.format || 'mcq_and_essay',
    learningScope:
      raw?.learningScope ||
      fallback?.learningScope ||
      SUGGESTED_SCOPES_BY_EXAM_TYPE.mid_term_hk1,
    startLessonId,
    endLessonId,
    selectedLessonIds,
    levelDistribution: {
      level1: raw?.levelDistribution?.level1 ?? fallback?.levelDistribution?.level1 ?? 40,
      level2: raw?.levelDistribution?.level2 ?? fallback?.levelDistribution?.level2 ?? 40,
      level3: raw?.levelDistribution?.level3 ?? fallback?.levelDistribution?.level3 ?? 20
    },
    levelQuestionCounts: raw?.levelQuestionCounts || fallback?.levelQuestionCounts,
    levelRatioMode: raw?.levelRatioMode ?? fallback?.levelRatioMode,
    mcqTotalPoints: raw?.mcqTotalPoints ?? fallback?.mcqTotalPoints,
    essayTotalPoints: raw?.essayTotalPoints ?? fallback?.essayTotalPoints,
    codeCount: raw?.codeCount ?? fallback?.codeCount,
    mcqCount: typeof raw?.mcqCount === 'number' ? raw.mcqCount : (fallback?.mcqCount ?? 6),
    essayCount: typeof raw?.essayCount === 'number' ? raw.essayCount : (fallback?.essayCount ?? 4),
    additionalRequirements:
      raw?.additionalRequirements || fallback?.additionalRequirements || 'Không thêm',
    schoolName: raw?.schoolName || fallback?.schoolName,
    className: raw?.className || fallback?.className,
    customLessonTopics: raw?.customLessonTopics || fallback?.customLessonTopics,
    collectedFields: raw?.collectedFields || fallback?.collectedFields || {},
    approvedMatrixVersion: raw?.approvedMatrixVersion ?? fallback?.approvedMatrixVersion,
    approvedMatrixHash: raw?.approvedMatrixHash ?? fallback?.approvedMatrixHash,
    approvedAt: raw?.approvedAt ?? fallback?.approvedAt,
    approvedByUid: raw?.approvedByUid ?? fallback?.approvedByUid
  };
}

function buildWelcomeMessage(): ChatMessage {
  return {
    id: 'welcome-initial',
    sender: 'assistant',
    content: 'Hôm nay Thầy/Cô muốn tạo đề cho kì kiểm tra nào?',
    timestamp: '2026-09-05T08:00:00.000Z',
    step: 'exam_type',
    fieldKey: 'exam_type',
    quickReplies: [
      'Giữa học kì 1',
      'Cuối học kì 1',
      'Giữa học kì 2',
      'Cuối năm học'
    ]
  };
}

const WORKFLOW_STAGES = [
  { id: 1, label: 'Thiết lập yêu cầu', desc: 'Chọn kì kiểm tra, phạm vi bài học, số câu và thời gian' },
  { id: 2, label: 'Tạo ma trận', desc: 'Phân bổ câu hỏi và điểm số theo 3 mức độ Thông tư 27' },
  { id: 3, label: 'Duyệt ma trận', desc: 'Giáo viên rà soát, chỉnh sửa và phê duyệt ma trận' },
  { id: 4, label: 'Tạo đề', desc: 'Sinh câu hỏi, lời giải và hướng dẫn chấm chi tiết' },
  { id: 5, label: 'Rà soát bản nháp', desc: 'Kiểm tra chất lượng đề và xuất file Word (.docx) / PDF' }
];

const COMPACT_STAGES = [
  { id: 'setup', label: 'Thiết lập', matchStages: [1] },
  { id: 'matrix', label: 'Ma trận', matchStages: [2, 3] },
  { id: 'exam', label: 'Đề', matchStages: [4, 5] }
];

function getActiveWorkflowStage(
  step: ExamStep,
  isThinking: boolean,
  hasApprovedMatrix: boolean,
  hasCompletedExam: boolean
): number {
  if (hasCompletedExam || step === 'exam_completed') return 5;
  if (step === 'matrix_draft' && isThinking && hasApprovedMatrix) return 4;
  if (step === 'matrix_draft') return 3;
  if (step === 'config_confirmation' && isThinking) return 2;
  return 1;
}

export function ChatWorkspace({ onOpenImageModal, onOpenAuth }: ChatWorkspaceProps) {
  const { activeExam, newSessionCounter } = useExam();
  return (
    <ChatWorkspaceSession
      key={`${activeExam?.id ?? 'new-exam-session'}-${newSessionCounter}`}
      onOpenImageModal={onOpenImageModal}
      onOpenAuth={onOpenAuth}
    />
  );
}

function ChatWorkspaceSession({ onOpenImageModal, onOpenAuth }: ChatWorkspaceProps) {
  const {
    activeExam,
    allExams,
    saveExam,
    allocateNextExamNumber,
    setActiveExam,
    setActiveView,
    openExamDetailTab,
    isSidebarCollapsed,
    toggleSidebar,
    setIsHeaderHidden,
    setHasActiveGuestDraft,
    setShowGuestNewExamModal
  } = useExam();
  const {
    user,
    teacherProfile,
    updateTeacherProfile,
    getIdToken,
    isAuthenticated, isGuest, guestOwner
  } = useAuth();
  const { showToast } = useToast();

  const hasSavedHistory = Boolean(
    activeExam?.conversationHistory && activeExam.conversationHistory.length > 1
  );

  const [inputMessage, setInputMessage] = useState('');
  const [sendError, setSendError] = useState<{ message: string; retryText: string } | null>(null);

  // File Attachment & Confirmation Preview State (Items 3 & 8)
  const [attachedFile, setAttachedFile] = useState<{
    name: string;
    sizeFormatted: string;
    status: 'reading' | 'ready' | 'error';
    extractedText?: string;
    rawBase64?: string;
    mimeType?: string;
    errorMessage?: string;
  } | null>(null);
  const [pendingFilePreview, setPendingFilePreview] = useState<PendingFilePreviewData | null>(null);
  const [pendingUploadKind, setPendingUploadKind] = useState<AttachmentUploadKind | undefined>(undefined);
  const pendingUploadKindRef = useRef<AttachmentUploadKind | undefined>(undefined);
  const [fileInputAccept, setFileInputAccept] = useState<string>('.xlsx,.xls,.docx');
  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastScrollTopRef = useRef<number>(0);
  const baseTextVoiceRef = useRef<string>('');

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    if (activeExam?.conversationHistory && activeExam.conversationHistory.length > 0) {
      return activeExam.conversationHistory.map((m, idx) => {
        const cleanedContent = (m.content || '').replace(/Mascos AI/g, 'Trợ lý tạo đề Toán 4').trim();
        const fallbackStepContent =
          !cleanedContent && m.sender === 'assistant'
            ? m.interactiveMatrix
              ? 'Đã lập bảng ma trận đề kiểm tra. Thầy/Cô vui lòng rà soát và bấm Xác nhận ma trận để tạo đề.'
              : m.configSummary
              ? 'Đã tổng hợp cấu hình đề kiểm tra. Thầy/Cô vui lòng xác nhận cấu hình để lập ma trận.'
              : 'Thầy/Cô vui lòng chọn hoặc nhập thông tin tiếp theo cho đề kiểm tra.'
            : cleanedContent;
        return {
          ...m,
          step: m.step || (idx === 0 ? 'exam_type' : undefined),
          content: fallbackStepContent,
          configSummary: m.configSummary
            ? normalizeExamConfig(m.configSummary, activeExam.config)
            : undefined
        };
      });
    }
    return [buildWelcomeMessage()];
  });

  const [initialMessageIds] = useState<Set<string>>(
    () => new Set(messages.map((m) => m.id))
  );

  const [isThinking, setIsThinking] = useState(false);
  const [progressState, setProgressState] = useState<string | null>(null);
  const [isHeroCollapsed, setIsHeroCollapsed] = useState(() => hasSavedHistory);
  const [isStagePopoverOpen, setIsStagePopoverOpen] = useState(false);
  const [expandedQuickReplyMsgIds, setExpandedQuickReplyMsgIds] = useState<Set<string>>(
    () => new Set()
  );
  const [expandedConfigMsgIds, setExpandedConfigMsgIds] = useState<Set<string>>(
    () => new Set()
  );
  const [keyboardOffsetBottom, setKeyboardOffsetBottom] = useState(0);

  // Interactive custom widget local states
  const [customStartLesson, setCustomStartLesson] = useState<number>(() => {
    const r = resolveExamLessonRange(activeExam?.config);
    return r.startLessonId;
  });
  const [customEndLesson, setCustomEndLesson] = useState<number>(() => {
    const r = resolveExamLessonRange(activeExam?.config);
    return r.endLessonId;
  });
  const [customNumberVal, setCustomNumberVal] = useState<string>('40');
  const [customNumberErr, setCustomNumberErr] = useState<string | null>(null);
  const [customMcqVal, setCustomMcqVal] = useState<number>(6);
  const [customEssayVal, setCustomEssayVal] = useState<number>(4);
  const [customL1Count, setCustomL1Count] = useState<number>(4);
  const [customL2Count, setCustomL2Count] = useState<number>(4);
  const [customL3Count, setCustomL3Count] = useState<number>(2);
  const [customReqText, setCustomReqText] = useState<string>('');
  const [customPromptHint, setCustomPromptHint] = useState<string | null>(null);

  const [previousFingerprints, setPreviousFingerprints] = useState<string[]>(() => {
    if (activeExam?.questions?.length) {
      return (activeExam.questions || [])
        .filter((q) => Boolean(q && typeof q === 'object'))
        .map((q) => computeQuestionFingerprint(q.content || ''));
    }
    return [];
  });
  const [generationCount, setGenerationCount] = useState<number>(1);

  const isProcessingTurnRef = useRef(false);
  const generationInFlightRef = useRef(false);
  const planAbortControllerRef = useRef<AbortController | null>(null);
  const planRequestSeqRef = useRef(0);
  const stagePopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      planAbortControllerRef.current?.abort();
    };
  }, []);

  const [currentConfig, setCurrentConfig] = useState<ExamConfig>(() =>
    normalizeExamConfig(
      activeExam?.config || {
        schoolName: teacherProfile?.schoolName,
        className: teacherProfile?.className || teacherProfile?.defaultClassName
      }
    )
  );

  const [currentStep, setCurrentStep] = useState<ExamStep>(() => {
    if (activeExam?.currentStep) {
      return activeExam.currentStep;
    }
    if (activeExam?.conversationHistory && activeExam.conversationHistory.length > 0) {
      for (let i = activeExam.conversationHistory.length - 1; i >= 0; i--) {
        const s = activeExam.conversationHistory[i]?.step;
        if (s) return s;
      }
    }
    return 'exam_type';
  });

  // Typewriter effect state
  const [typewriterText, setTypewriterText] = useState('');
  const [fullMessageToType, setFullMessageToType] = useState<string | null>(null);
  const [typingMessageId, setTypingMessageId] = useState<string | null>(null);

  // Smart scroll tracking
  const feedContainerRef = useRef<HTMLElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);

  // Feature II.1: Voice Input (Web Speech API)
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const [voiceTranscriptNotice, setVoiceTranscriptNotice] = useState<string | null>(null);
  const [showMicPermissionModal, setShowMicPermissionModal] = useState(false);
  const speechRecognitionRef = useRef<unknown>(null);

  // Feature II.2: Voice Output (Vietnamese TTS)
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  // Feature II.12 & II.13: Import Teaching Plan / Existing Exam Modal
  const [showImportToolsModal, setShowImportToolsModal] = useState(false);
  const [importToolTab, setImportToolTab] = useState<'teaching_plan' | 'exam_text'>('teaching_plan');
  const [teachingPlanInput, setTeachingPlanInput] = useState('');
  const [importedExamInput, setImportedExamInput] = useState('');

  // Feature II.23: Practice Exam Pack Generator Modal
  const [showPracticePackModal, setShowPracticePackModal] = useState(false);
  const [practicePackScope, setPracticePackScope] = useState<
    'mid_hk1' | 'final_hk1' | 'mid_hk2' | 'fractions' | 'final_hk2'
  >('mid_hk1');
  const [practicePackCount, setPracticePackCount] = useState<number>(3);
  const [isGeneratingPracticePack, setIsGeneratingPracticePack] = useState(false);

  const isHomeState = !isHeroCollapsed && messages.length <= 1;

  useEffect(() => {
    if (!isGuest) {
      setHasActiveGuestDraft(false);
      return;
    }
    const hasInteractiveMatrix = messages.some((m) => Boolean(m.interactiveMatrix?.length));
    const hasSessionContent =
      messages.length > 1 ||
      hasInteractiveMatrix ||
      Boolean(activeExam?.matrix?.length) ||
      Boolean(activeExam?.questions?.length);
    setHasActiveGuestDraft(hasSessionContent);
    return () => setHasActiveGuestDraft(false);
  }, [isGuest, messages, activeExam?.matrix?.length, activeExam?.questions?.length, setHasActiveGuestDraft]);

  const triggerAttachForKind = (kind: AttachmentUploadKind) => {
    if (!isAuthenticated && !isGuest) {
      setIsAttachMenuOpen(false);
      onOpenAuth?.();
      return;
    }
    const nextAccept = kind === 'question_bank' ? '.xlsx,.xls,.csv' : '.xlsx,.xls,.docx';
    pendingUploadKindRef.current = kind;
    setPendingUploadKind(kind);
    setFileInputAccept(nextAccept);
    setIsAttachMenuOpen(false);
    if (fileInputRef.current) {
      fileInputRef.current.accept = nextAccept;
      fileInputRef.current.click();
    }
  };

  const handleAttachFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = ''; // reset so user can select same file again if desired

    if (!isAuthenticated && !isGuest) {
      onOpenAuth?.('đính kèm tài liệu');
      return;
    }

    const selectedUploadKind = pendingUploadKindRef.current ?? pendingUploadKind;
    pendingUploadKindRef.current = undefined;
    setPendingUploadKind(undefined);

    const allowedExtensions =
      selectedUploadKind === 'question_bank'
        ? ['.xlsx', '.xls', '.csv']
        : ['.xlsx', '.xls', '.docx'];
    const lowerName = file.name.toLowerCase();
    const hasAllowedExt = allowedExtensions.some((ext) => lowerName.endsWith(ext));
    if (!hasAllowedExt) {
      const allowedMsg =
        selectedUploadKind === 'question_bank'
          ? 'Mục Đính kèm ngân hàng câu hỏi chỉ nhận tệp Excel (.xlsx, .xls) hoặc CSV (.csv).'
          : 'Mục này chỉ nhận tệp Excel (.xlsx, .xls) hoặc Word có bảng (.docx). Không hỗ trợ PDF, ảnh hay tệp .doc cũ.';
      showToast({
        type: 'error',
        title: 'Định dạng tệp không phù hợp',
        description: allowedMsg
      });
      return;
    }

    const maxBytes = 10 * 1024 * 1024; // 10 MB
    if (file.size > maxBytes) {
      showToast({
        type: 'error',
        title: 'Dung lượng tệp quá lớn',
        description: 'Vui lòng chọn tệp có dung lượng tối đa 10 MB.'
      });
      return;
    }

    if (file.size === 0) {
      showToast({
        type: 'error',
        title: 'Tệp rỗng',
        description: 'Tệp đính kèm có dung lượng 0 byte. Vui lòng chọn tệp có nội dung.'
      });
      return;
    }

    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    const sizeFormatted = sizeKb > 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`;

    setAttachedFile({
      name: file.name,
      sizeFormatted,
      status: 'reading'
    });
    setPendingFilePreview(null);

    try {
      const reader = new FileReader();
      const base64Promise = new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const rawResult = reader.result as string;
          const commaIdx = rawResult.indexOf(',');
          resolve(commaIdx !== -1 ? rawResult.slice(commaIdx + 1) : rawResult);
        };
        reader.onerror = () => reject(new Error('Không thể đọc tệp từ thiết bị.'));
      });
      reader.readAsDataURL(file);
      const base64Data = await base64Promise;

      const token = await getIdToken();
      const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (token) {
        reqHeaders.Authorization = `Bearer ${token}`;
      }

      const res = await apiFetch('/api/gemini/parse-file', {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify({
          base64Data,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          parseMode: 'auto',
          uploadKind: selectedUploadKind
        })
      });

      const rawResponseText = await res.text();
      let data: Record<string, any> | null = null;
      if (rawResponseText && !rawResponseText.trim().startsWith('<')) {
        try {
          data = JSON.parse(rawResponseText) as Record<string, any>;
        } catch {
          data = null;
        }
      }

      if (!data) {
        throw new Error(
          res.status === 503 || res.status === 504
            ? 'Máy chủ xử lý tệp tạm thời bận. Thầy/Cô vui lòng thử tải lại tệp sau vài giây.'
            : 'Phản hồi từ máy chủ khi đọc tệp không hợp lệ. Thầy/Cô vui lòng kiểm tra lại đúng định dạng Excel/Word bảng.'
        );
      }

      const extractedText = (
        typeof data?.extractedText === 'string' && data.extractedText.trim()
          ? data.extractedText
          : typeof data?.rawTextExcerpt === 'string' && data.rawTextExcerpt.trim()
            ? data.rawTextExcerpt
            : ''
      ).trim();

      if (!res.ok || !extractedText) {
        throw new Error(
          data?.error ||
            'Không trích xuất được nội dung từ tệp (tệp trống, thiếu bảng chuẩn hoặc không đọc được). Thầy/Cô vui lòng kiểm tra lại tệp.'
        );
      }

      const detectedType =
        data.detectedType ||
        (selectedUploadKind === 'matrix'
          ? 'matrix'
          : selectedUploadKind === 'specification'
            ? 'specification'
            : data.detectedDocType === 'teaching_plan'
              ? 'teaching_plan'
              : data.detectedDocType === 'exam_text'
                ? 'exam_document'
                : 'general_reference');
      const suggestedStart = data.suggestedStartLessonId ?? data.startLessonId;
      const suggestedEnd = data.suggestedEndLessonId ?? data.endLessonId;
      const suggestedTopics = Array.isArray(data.suggestedTopics)
        ? data.suggestedTopics
        : Array.isArray(data.extractedTopics)
          ? data.extractedTopics
          : undefined;
      const excelItems = Array.isArray(data.excelQuestionBankItems)
        ? data.excelQuestionBankItems
        : Array.isArray(data.questionBankItems)
          ? data.questionBankItems
          : undefined;

      const encodedRequestText =
        typeof data?.formattedRequestText === 'string' && data.formattedRequestText.trim()
          ? data.formattedRequestText.trim()
          : `Dựa trên nội dung tệp "${file.name}", hãy phân tích yêu cầu/phạm vi Toán 4 và hỗ trợ lập ma trận tạo đề kiểm tra phù hợp.\n\n[Nội dung đã đọc và mã hóa thành văn bản yêu cầu]:\n${extractedText.slice(0, 3600)}`;

      setAttachedFile({
        name: file.name,
        sizeFormatted,
        status: 'ready',
        extractedText,
        rawBase64: base64Data,
        mimeType: file.type
      });

      setInputMessage((prev) => {
        const current = prev.trim();
        if (!current) return encodedRequestText;
        return `${current}\n\n${encodedRequestText}`;
      });

      const previewData: PendingFilePreviewData = {
        fileName: file.name,
        sizeFormatted,
        uploadKind: selectedUploadKind || data.uploadKind,
        detectedType,
        detectedDocType: data.detectedDocType,
        summary:
          data.detectedExamSummary ||
          data.summary ||
          `Đã trích xuất ${extractedText.length} ký tự nội dung thực tế từ tệp "${file.name}".`,
        extractedText,
        suggestedStartLessonId: suggestedStart,
        suggestedEndLessonId: suggestedEnd,
        suggestedTopics,
        extractedQuestions: Array.isArray(data.extractedQuestions)
          ? data.extractedQuestions
          : undefined,
        extractedMatrixRows: Array.isArray(data.extractedMatrixRows)
          ? data.extractedMatrixRows
          : undefined,
        extractedSlots: Array.isArray(data.extractedSlots) ? data.extractedSlots : undefined,
        questionBankItems: Array.isArray(data.questionBankItems)
          ? data.questionBankItems
          : excelItems,
        excelQuestionBankItems: excelItems,
        numberingDiagnostics: data.numberingDiagnostics,
        confidenceSummary: data.confidenceSummary,
        detectedExamSummary: data.detectedExamSummary,
        unreadableWarning: data.unreadableWarning
      };
      setPendingFilePreview(previewData);

      showToast({
        type: 'success',
        title: `Đã đọc tệp "${file.name}"`,
        description:
          data.detectedExamSummary ||
          'Nội dung tệp đã được kiểm tra và sẵn sàng để Thầy/Cô bấm Xác nhận nhập.'
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi xử lý tệp';
      setAttachedFile({
        name: file.name,
        sizeFormatted,
        status: 'error',
        errorMessage: msg
      });
      setPendingFilePreview(null);
      showToast({ type: 'error', title: 'Không thể đọc tệp', description: msg });
    }
  };

  const handleConfirmApplyFilePreview = async () => {
    if (!pendingFilePreview) return;
    const preview = pendingFilePreview;
    setPendingFilePreview(null);

    if (
      (preview.uploadKind === 'matrix' || preview.detectedType === 'matrix') &&
      preview.extractedMatrixRows &&
      preview.extractedMatrixRows.length > 0
    ) {
      const rows = preview.extractedMatrixRows;
      const totalMcq = rows.reduce(
        (s, r) => s + r.level1McqCount + r.level2McqCount + r.level3McqCount,
        0
      );
      const totalEssay = rows.reduce(
        (s, r) => s + r.level1EssayCount + r.level2EssayCount + r.level3EssayCount,
        0
      );
      const totalPts = Number(rows.reduce((s, r) => s + (r.totalScore || 0), 0).toFixed(2));
      const updatedCfg = normalizeExamConfig(
        {
          mcqCount: totalMcq > 0 ? totalMcq : currentConfig.mcqCount,
          essayCount: totalEssay > 0 ? totalEssay : currentConfig.essayCount,
          totalPoints: totalPts > 0 ? totalPts : currentConfig.totalPoints,
          approvedMatrixVersion: undefined,
          approvedMatrixHash: undefined,
          approvedAt: undefined,
          approvedByUid: undefined
        },
        currentConfig
      );
      setCurrentConfig(updatedCfg);
      setCurrentStep('matrix_draft');
      setAttachedFile(null);
      setIsHeroCollapsed(true);

      const userMsg: ChatMessage = {
        id: createMessageId('user-file-matrix'),
        sender: 'user',
        content: `Xác nhận nhập ma trận đề từ tệp "${preview.fileName}": ${preview.detectedExamSummary || preview.summary}`,
        timestamp: new Date().toISOString()
      };
      const warningText = preview.unreadableWarning
        ? `\n\n⚠️ **Lưu ý cần rà soát**: ${preview.unreadableWarning}`
        : '';
      const assistantMsg: ChatMessage = {
        id: createMessageId('assistant-file-matrix'),
        sender: 'assistant',
        content: `Đã nhập **Ma trận đề** từ tệp **"${preview.fileName}"** (${rows.length} hàng kiến thức).${warningText}\n\nThầy/Cô vui lòng kiểm tra lại số câu, điểm từng hàng và bấm **Xác nhận ma trận** để tạo đề.`,
        timestamp: new Date().toISOString(),
        step: 'matrix_draft',
        interactiveMatrix: rows,
        matrixApproved: false
      };
      const nextMessages = [...messages, userMsg, assistantMsg];
      setMessages(nextMessages);
      void persistConversationTurn(updatedCfg, 'matrix_draft', nextMessages, rows);
      return;
    }

    if (
      (preview.uploadKind === 'specification' || preview.detectedType === 'specification') &&
      preview.extractedMatrixRows &&
      preview.extractedMatrixRows.length > 0
    ) {
      const rows = preview.extractedMatrixRows;
      const totalMcq = rows.reduce(
        (s, r) => s + r.level1McqCount + r.level2McqCount + r.level3McqCount,
        0
      );
      const totalEssay = rows.reduce(
        (s, r) => s + r.level1EssayCount + r.level2EssayCount + r.level3EssayCount,
        0
      );
      const totalPts = Number(rows.reduce((s, r) => s + (r.totalScore || 0), 0).toFixed(2));
      const updatedCfg = normalizeExamConfig(
        {
          mcqCount: totalMcq > 0 ? totalMcq : currentConfig.mcqCount,
          essayCount: totalEssay > 0 ? totalEssay : currentConfig.essayCount,
          totalPoints: totalPts > 0 ? totalPts : currentConfig.totalPoints,
          approvedMatrixVersion: undefined,
          approvedMatrixHash: undefined,
          approvedAt: undefined,
          approvedByUid: undefined
        },
        currentConfig
      );
      setCurrentConfig(updatedCfg);
      setCurrentStep('matrix_draft');
      setAttachedFile(null);
      setIsHeroCollapsed(true);

      const userMsg: ChatMessage = {
        id: createMessageId('user-file-spec'),
        sender: 'user',
        content: `Xác nhận nhập bảng đặc tả từ tệp "${preview.fileName}": ${preview.detectedExamSummary || preview.summary}`,
        timestamp: new Date().toISOString()
      };
      const warningText = preview.unreadableWarning
        ? `\n\n⚠️ **Lưu ý cần rà soát**: ${preview.unreadableWarning}`
        : '';
      const assistantMsg: ChatMessage = {
        id: createMessageId('assistant-file-spec'),
        sender: 'assistant',
        content: `Đã nhập **Bảng đặc tả** từ tệp **"${preview.fileName}"** (${preview.extractedSlots?.length || 0} vị trí câu hỏi).${warningText}\n\nThầy/Cô vui lòng kiểm tra lại mức độ, YCCĐ và bấm **Xác nhận ma trận** để tạo đề.`,
        timestamp: new Date().toISOString(),
        step: 'matrix_draft',
        interactiveMatrix: rows,
        matrixApproved: false
      };
      const nextMessages = [...messages, userMsg, assistantMsg];
      setMessages(nextMessages);
      void persistConversationTurn(updatedCfg, 'matrix_draft', nextMessages, rows);
      return;
    }

    const bankItems = preview.excelQuestionBankItems || preview.questionBankItems;
    if (
      (preview.detectedType === 'question_bank_excel' || preview.uploadKind === 'question_bank') &&
      bankItems &&
      bankItems.length > 0
    ) {
      if (!user?.uid) throw new Error('Cần đăng nhập Google để lưu câu hỏi.');
      const bankResult = await saveQuestionBankItemsToFirestore(user.uid, bankItems);
      await updateTeacherProfile({ personalQuestionBank: bankResult.items });
      setAttachedFile(null);
      const needCheckCount = preview.confidenceSummary?.['Cần kiểm tra'] ?? 0;
      const unreadableCount = preview.confidenceSummary?.['Không đọc được'] ?? 0;
      showToast({
        type: needCheckCount > 0 || unreadableCount > 0 ? 'warning' : 'success',
        title: `Đã lưu ${bankResult.addedCount} câu mới; bỏ qua ${bankResult.duplicateCount} câu trùng`,
        description:
          needCheckCount > 0 || unreadableCount > 0
            ? `Có ${needCheckCount} câu cần kiểm tra và ${unreadableCount} mục không đọc được (hệ thống không tự suy đoán).`
            : 'Câu hỏi đã được lưu trên thiết bị theo tài khoản Google và sẽ đồng bộ khi dịch vụ cho phép.'
      });
      return;
    }

    if (preview.detectedType === 'teaching_plan') {
      const parsed = parseTeachingPlanToLessonRange(preview.extractedText);
      const startId = preview.suggestedStartLessonId || parsed.startLessonId;
      const endId = preview.suggestedEndLessonId || parsed.endLessonId;
      const updatedCfg = normalizeExamConfig(
        {
          startLessonId: startId,
          endLessonId: endId,
          customLessonTopics: preview.suggestedTopics,
          learningScope:
            preview.suggestedTopics && preview.suggestedTopics.length > 0
              ? `Theo kế hoạch dạy học (${preview.fileName}): ${preview.suggestedTopics.slice(0, 6).join(', ')}`
              : `Bài ${startId} – Bài ${endId} (Theo tệp ${preview.fileName})`,
          collectedFields: {
            ...currentConfig.collectedFields,
            learning_scope: true
          }
        },
        currentConfig
      );
      setCurrentConfig(updatedCfg);
      setCustomStartLesson(startId);
      setCustomEndLesson(endId);
      setAttachedFile(null);
      setIsHeroCollapsed(true);

      const nextStepAfterScope = advanceConversationStep(
        updatedCfg,
        'learning_scope',
        `Từ Bài ${startId} đến Bài ${endId}`
      );
      setCurrentConfig(nextStepAfterScope.updatedConfig);
      setCurrentStep(nextStepAfterScope.nextStep);

      const userMsg: ChatMessage = {
        id: createMessageId('user-file-plan'),
        sender: 'user',
        content: `Áp dụng kế hoạch dạy học từ tệp "${preview.fileName}": ${preview.summary}`,
        timestamp: new Date().toISOString()
      };
      const assistantMsg: ChatMessage = {
        id: createMessageId('assistant-file-plan'),
        sender: 'assistant',
        content: `Đã áp dụng phạm vi kiến thức từ tệp **"${preview.fileName}"** (${updatedCfg.learningScope}).\n\n${nextStepAfterScope.replyText}`,
        timestamp: new Date().toISOString(),
        step: nextStepAfterScope.nextStep,
        fieldKey: nextStepAfterScope.fieldKey,
        quickReplies: nextStepAfterScope.quickReplies,
        customWidget: nextStepAfterScope.customWidget,
        configSummary: nextStepAfterScope.showConfigSummary
          ? nextStepAfterScope.updatedConfig
          : undefined,
        interactiveMatrix: nextStepAfterScope.interactiveMatrix
      };
      const nextMessages = [...messages, userMsg, assistantMsg];
      setMessages(nextMessages);
      void persistConversationTurn(
        nextStepAfterScope.updatedConfig,
        nextStepAfterScope.nextStep,
        nextMessages,
        nextStepAfterScope.interactiveMatrix
      );
      return;
    }

    if (preview.detectedType === 'exam_document') {
      setImportedExamInput(preview.extractedText);
      setImportToolTab('exam_text');
      setShowImportToolsModal(true);
      setAttachedFile(null);
      setInputMessage('');
      return;
    }

    // Default: ensure encoded request text is present in composer and focus textarea so teacher can send directly
    if (!inputMessage.trim()) {
      setInputMessage(
        `Dựa trên nội dung tệp "${preview.fileName}", hãy phân tích yêu cầu và tạo đề kiểm tra Toán 4 phù hợp.\n\n[Nội dung đã đọc và mã hóa thành văn bản yêu cầu]:\n${preview.extractedText.slice(0, 3600)}`
      );
    }
    showToast({
      type: 'success',
      title: 'Đã mã hóa nội dung tệp thành văn bản yêu cầu',
      description: 'Thầy/Cô có thể chỉnh sửa thêm nếu cần và bấm Gửi để Trợ lý xử lý.'
    });
    textareaRef.current?.focus();
  };

  const handleToggleVoiceInput = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (!isAuthenticated && !isGuest) {
      onOpenAuth?.();
      return;
    }
    if (isListeningVoice && speechRecognitionRef.current) {
      try {
        (speechRecognitionRef.current as { stop: () => void }).stop();
      } catch {
        // ignore
      }
      setIsListeningVoice(false);
      setVoiceTranscriptNotice(null);
      return;
    }

    const WinWithSpeech = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: (event: { error?: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: (event: { error?: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };

    const SpeechRec = WinWithSpeech.SpeechRecognition || WinWithSpeech.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast({
        type: 'warning',
        title: 'Trình duyệt chưa hỗ trợ nhận diện giọng nói',
        description: 'Thầy/Cô vui lòng dùng trình duyệt Chrome hoặc Edge để nhập bằng giọng nói.'
      });
      return;
    }

    try {
      baseTextVoiceRef.current = inputMessage;
      const rec = new SpeechRec();
      rec.lang = 'vi-VN';
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        let transcript = '';
        for (let i = 0; i < ev.results.length; i++) {
          transcript += ev.results[i][0].transcript;
        }
        if (transcript.trim()) {
          const base = baseTextVoiceRef.current;
          const combined = base ? `${base.trim()} ${transcript.trim()}` : transcript.trim();
          setInputMessage(combined);
          setVoiceTranscriptNotice('Đang chuyển thành văn bản...');
        }
      };
      rec.onerror = (ev: { error?: string }) => {
        setIsListeningVoice(false);
        if (
          ev?.error === 'not-allowed' ||
          ev?.error === 'permission-denied' ||
          ev?.error === 'service-not-allowed'
        ) {
          setShowMicPermissionModal(true);
        }
        setVoiceTranscriptNotice(null);
      };
      rec.onend = () => {
        setIsListeningVoice(false);
        setTimeout(() => setVoiceTranscriptNotice(null), 2000);
      };
      speechRecognitionRef.current = rec;
      setIsListeningVoice(true);
      setVoiceTranscriptNotice('Đang nghe giọng nói của Thầy/Cô...');
      rec.start();
    } catch {
      setIsListeningVoice(false);
      setShowMicPermissionModal(true);
    }
  }, [isListeningVoice, inputMessage, showToast]);

  const handleToggleReadAloud = useCallback(
    (msgId: string, rawMarkdown: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        showToast({
          type: 'warning',
          title: 'Thiết bị chưa hỗ trợ đọc giọng nói',
          description: 'Trình duyệt hiện tại không có bộ đọc văn bản tiếng Việt.'
        });
        return;
      }

      if (speakingMessageId === msgId) {
        window.speechSynthesis.cancel();
        setSpeakingMessageId(null);
        return;
      }

      window.speechSynthesis.cancel();
      const plainText = rawMarkdown
        .replace(/[*#_>`~-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const utterance = new SpeechSynthesisUtterance(plainText);
      utterance.lang = 'vi-VN';
      utterance.rate = 1.02;
      utterance.onend = () => setSpeakingMessageId(null);
      utterance.onerror = () => setSpeakingMessageId(null);
      setSpeakingMessageId(msgId);
      window.speechSynthesis.speak(utterance);
    },
    [speakingMessageId, showToast]
  );

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Adapt to mobile virtual keyboard via visualViewport
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const handleViewportResize = () => {
      const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKeyboardOffsetBottom(offset > 40 ? offset : 0);
    };
    vv.addEventListener('resize', handleViewportResize);
    vv.addEventListener('scroll', handleViewportResize);
    return () => {
      vv.removeEventListener('resize', handleViewportResize);
      vv.removeEventListener('scroll', handleViewportResize);
    };
  }, []);

  // Close stage popover and attachment menu on click outside or Escape
  useEffect(() => {
    if (!isStagePopoverOpen && !isAttachMenuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsStagePopoverOpen(false);
        setIsAttachMenuOpen(false);
      }
    };
    const handleClick = (e: MouseEvent) => {
      if (stagePopoverRef.current && !stagePopoverRef.current.contains(e.target as Node)) {
        setIsStagePopoverOpen(false);
      }
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setIsAttachMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('mousedown', handleClick);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('mousedown', handleClick);
    };
  }, [isStagePopoverOpen, isAttachMenuOpen]);

  const handleFeedScroll = useCallback(() => {
    const el = feedContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsNearBottom(distanceFromBottom < 120);
  }, []);

  const scrollToBottom = useCallback((smooth = true) => {
    messagesEndRef.current?.scrollIntoView({
      behavior: smooth ? 'smooth' : 'auto'
    });
    setIsNearBottom(true);
  }, []);


  useEffect(() => {
    if (isNearBottom && (messages.length > 1 || isThinking || Boolean(fullMessageToType))) {
      messagesEndRef.current?.scrollIntoView({
        behavior: 'smooth'
      });
    }
  }, [messages.length, typewriterText, isThinking, progressState, isNearBottom, fullMessageToType]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(144, Math.max(42, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [inputMessage, isHomeState]);

  const handleSkipTypewriter = () => {
    if (!fullMessageToType) return;
    setTypewriterText(fullMessageToType);
    setMessages((prev) =>
      prev.map((m) => (m.id === typingMessageId ? { ...m, content: fullMessageToType } : m))
    );
    setFullMessageToType(null);
    setTypingMessageId(null);
  };

  useEffect(() => {
    if (!fullMessageToType) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let currentIndex = 0;
    const speed = 12;
    const chunkSize = prefersReducedMotion
      ? fullMessageToType.length
      : Math.max(6, Math.ceil(fullMessageToType.length / 65));

    const interval = setInterval(() => {
      currentIndex += chunkSize;
      if (currentIndex >= fullMessageToType.length) {
        setTypewriterText(fullMessageToType);
        clearInterval(interval);
        setMessages((prev) =>
          prev.map((m) => (m.id === typingMessageId ? { ...m, content: fullMessageToType } : m))
        );
        setFullMessageToType(null);
        setTypingMessageId(null);
      } else {
        setTypewriterText(fullMessageToType.slice(0, currentIndex));
      }
    }, speed);

    return () => clearInterval(interval);
  }, [fullMessageToType, typingMessageId]);

  const persistConversationTurn = useCallback(
    async (
      cfg: ExamConfig,
      stepToSave: ExamStep,
      historyToSave: ChatMessage[],
      matrixToSave?: MatrixRow[]
    ) => {
      // Ensure no message in historyToSave has empty content before saving (Item 1)
      const sanitizedHistory = historyToSave.map((m) => ({
        ...m,
        content:
          m.content && m.content.trim().length > 0
            ? m.content
            : m.sender === 'assistant'
            ? 'Đã cập nhật bước thiết lập đề kiểm tra.'
            : m.content
      }));

      const draftExamToSave: MathExam = activeExam
        ? {
            ...activeExam,
            config: cfg,
            currentStep: stepToSave,
            matrix: matrixToSave || activeExam.matrix || [],
            conversationHistory: sanitizedHistory
          }
        : {
            id: `draft-exam-${Date.now()}`,
            userId: user?.uid || guestOwner || teacherProfile?.userId || '',
            title: `Đề kiểm tra Toán 4 (${cfg.examType === 'mid_term' ? 'Giữa' : 'Cuối'} ${cfg.semester})`,
            semester: cfg.semester,
            examType: cfg.examType,
            durationMinutes: cfg.durationMinutes,
            totalPoints: cfg.totalPoints,
            totalQuestions: (cfg.mcqCount ?? 6) + (cfg.essayCount ?? 4),
            isPinned: false,
            workflowStatus: 'Đề nháp',
            learningScope: cfg.learningScope,
            config: cfg,
            currentStep: stepToSave,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            questions: [],
            gradingGuide: [],
            matrix: matrixToSave || [],
            qualityCheck: {
              isPointsTen: 'Chưa kiểm tra',
              isCalculationsCorrect: 'Chưa kiểm tra',
              isLevelsBalanced: 'Chưa kiểm tra',
              isLanguageGrade4Appropriate: 'Chưa kiểm tra',
              isCurriculumAligned: 'Chưa kiểm tra',
              notes: []
            },
            conversationHistory: sanitizedHistory,
            disclaimer:
              'Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'
          };
      await saveExam(draftExamToSave, { skipSnapshot: true });
    },
    [activeExam, user?.uid, guestOwner, teacherProfile?.userId, saveExam]
  );

  const syncCustomWidgetDefaults = useCallback(
    (widget: ChatMessage['customWidget'], cfg: ExamConfig, step: ExamStep) => {
      // Always keep all slider/stepper states bidirectionally synced with suggested period range
      const range = resolveExamLessonRange(cfg);
      setCustomStartLesson(range.startLessonId);
      setCustomEndLesson(range.endLessonId);

      const totalQ = (cfg.mcqCount ?? 6) + (cfg.essayCount ?? 4) || 10;
      const split = computeFormatSplitFromMcqCount(totalQ, cfg.mcqCount ?? Math.round(totalQ * 0.6));
      setCustomMcqVal(split.mcqCount);
      setCustomEssayVal(split.essayCount);

      const [l1Count, l2Count, l3Count] = resolveTargetLevelCounts(totalQ, cfg);
      setCustomL1Count(l1Count);
      setCustomL2Count(l2Count);
      setCustomL3Count(l3Count);

      setCustomNumberErr(null);
      if (step === 'duration') {
        setCustomNumberVal(String(cfg.durationMinutes || 40));
      } else {
        setCustomNumberVal(String(totalQ));
      }

      setCustomReqText(
        cfg.additionalRequirements && cfg.additionalRequirements !== 'Không thêm'
          ? cfg.additionalRequirements
          : ''
      );

      if (widget === 'lesson_range_picker') {
        setCustomPromptHint('Thầy/Cô muốn điều chỉnh thế nào? (VD: Chỉ lấy kiến thức đến Bài 15; hoặc Từ Bài 5 đến Bài 20)');
      } else if (widget === 'combined_format_stepper') {
        setCustomPromptHint('Thầy/Cô muốn điều chỉnh thế nào? (VD: Cho 7 câu trắc nghiệm, 3 câu tự luận)');
      } else if (widget === 'level_distribution_stepper') {
        setCustomPromptHint('Thầy/Cô muốn điều chỉnh thế nào? (VD: Mức 1 5 câu, mức 2 3 câu, mức 3 2 câu)');
      } else if (widget === 'custom_number_input') {
        setCustomPromptHint(
          step === 'duration'
            ? 'Thầy/Cô muốn điều chỉnh thế nào? (VD: Thời gian làm bài 45 phút)'
            : 'Thầy/Cô muốn điều chỉnh thế nào? (VD: Tổng cộng 12 câu)'
        );
      } else if (widget === 'custom_text_input') {
        setCustomPromptHint('Thầy/Cô muốn điều chỉnh thế nào? (VD: Ưu tiên bài toán có lời văn thực tế, thêm hình học)');
      } else {
        setCustomPromptHint(null);
      }
    },
    []
  );

  // Unified State Machine Handler for both Quick Reply chips, Bento cards, and Natural Language
  const handleSelectStepOption = async (
    optionText: string,
    stepOverride?: ExamStep,
    sourceMessageId?: string
  ) => {
    const trimmed = optionText.trim();
    if (!trimmed || isThinking || isProcessingTurnRef.current) return;

    if (!isAuthenticated && !isGuest) {
      onOpenAuth?.('Tạo đề kiểm tra cùng Trợ lý AI');
      return;
    }

    if (trimmed === 'Xem chi tiết đề thi' || trimmed === 'Xem đề') {
      openExamDetailTab('student_exam', activeExam || undefined);
      return;
    }
    if (trimmed === 'Xem ma trận') {
      openExamDetailTab('matrix', activeExam || undefined);
      return;
    }
    if (trimmed === 'Xem đáp án') {
      openExamDetailTab('rubric', activeExam || undefined);
      return;
    }
    if (trimmed === 'Tạo đề kiểm tra khác') {
      if (isGuest && (messages.length > 1 || activeExam?.questions?.length || activeExam?.matrix?.length)) {
        setShowGuestNewExamModal(true);
        return;
      }
      if (activeExam || messages.length > 1) {
        await persistConversationTurn(
          currentConfig,
          currentStep,
          messages,
          latestApprovedMatrix || undefined
        );
      }
      setActiveExam(null);
      setCurrentConfig(
        normalizeExamConfig({
          schoolName: teacherProfile?.schoolName,
          className: teacherProfile?.defaultClassName,
          approvedMatrixVersion: undefined,
          approvedMatrixHash: undefined,
          approvedAt: undefined,
          approvedByUid: undefined
        })
      );
      setMessages([buildWelcomeMessage()]);
      setCurrentStep('exam_type');
      setIsHeroCollapsed(false);
      setCustomPromptHint(null);
      return;
    }

    isProcessingTurnRef.current = true;
    const activeStep = stepOverride || currentStep;
    setIsHeroCollapsed(true);
    setSendError(null);

    if (sourceMessageId) {
      setExpandedQuickReplyMsgIds((prev) => {
        const next = new Set(prev);
        next.delete(sourceMessageId);
        return next;
      });
    }

    // Mark the target message (or latest message) as answered
    const updatedWithAnswer = messages.map((m, idx) => {
      if (sourceMessageId && m.id === sourceMessageId) {
        return { ...m, isAnswered: true, selectedReply: trimmed, customWidget: undefined };
      }
      if (!sourceMessageId && idx === messages.length - 1) {
        return { ...m, isAnswered: true, selectedReply: trimmed, customWidget: undefined };
      }
      return m;
    });

    const userMsg: ChatMessage = {
      id: createMessageId('user'),
      sender: 'user',
      content: trimmed,
      timestamp: new Date().toISOString()
    };

    setMessages([...updatedWithAnswer, userMsg]);
    setIsThinking(true);
    setIsNearBottom(true);

    planAbortControllerRef.current?.abort();
    const turnSeq = ++planRequestSeqRef.current;

    setTimeout(async () => {
      if (turnSeq !== planRequestSeqRef.current) {
        isProcessingTurnRef.current = false;
        setIsThinking(false);
        setProgressState(null);
        return;
      }

      const previousMatrix = latestApprovedMatrix || [...messages].reverse().find(m=>m.interactiveMatrix?.length)?.interactiveMatrix;
      const transition = advanceConversationStep(currentConfig, activeStep, trimmed, teacherProfile, previousMatrix);
      let matrixVerificationStatus: 'v6_verified' | 'local_unverified_v6' | undefined;
      let matrixVerificationNote: string | undefined;
      if (transition.interactiveMatrix?.length && !transition.startNewExamRequested && transition.detectedIntent !== 'general_qa') {
        const controller = new AbortController();
        planAbortControllerRef.current = controller;
        setProgressState('Đang lập và kiểm định bảng ma trận V6...');
        try {
          // A reused teacher-edited specification is checked as-is. A new automatic
          // configuration or a count/scope change is planned by V6, not the local preview.
          const retainedMatrix = transition.interactiveMatrix === previousMatrix ? previousMatrix : undefined;
          const plan = await requestV6Plan(transition.updatedConfig, await getIdToken(), {
            matrix: retainedMatrix,
            repairDraft: true,
            signal: controller.signal,
            onStatusMessage: (msg) => setProgressState(msg),
            historyExams: recentExamHistory([...allExams,...(activeExam?[activeExam]:[])]).map(compactExamHistory)
          });
          if (turnSeq !== planRequestSeqRef.current || controller.signal.aborted) {
            isProcessingTurnRef.current = false;
            setIsThinking(false);
            setProgressState(null);
            return;
          }
          const verifiedMatrix = retainedMatrix && !plan.repairedDraft ? retainedMatrix : plan.matrix;
          if (!Array.isArray(verifiedMatrix) || verifiedMatrix.length === 0) {
            throw new Error('Máy chủ V6 chưa trả về bảng ma trận hợp lệ.');
          }
          transition.interactiveMatrix = verifiedMatrix;
          transition.updatedConfig = {...normalizeExamConfig(plan.config, transition.updatedConfig),approvedMatrixHash:undefined,approvedMatrixVersion:undefined,approvedAt:undefined,approvedByUid:undefined};
          matrixVerificationStatus = 'v6_verified';
          transition.replyText = (plan.repairedDraft ? 'Em đã tự điều chỉnh ma trận nháp để phù hợp với cấu hình của Thầy/Cô. ' : '') + 'Đã lập và kiểm tra bảng ma trận, bảng đặc tả bằng ngân hàng V6. Thầy/Cô xem lại trước khi phê duyệt.' + (plan.warnings?.length ? '\n\n'+plan.warnings.join('\n') : '');
        } catch (error) {
          if (isAbortError(error) || turnSeq !== planRequestSeqRef.current || controller.signal.aborted) {
            isProcessingTurnRef.current = false;
            setIsThinking(false);
            setProgressState(null);
            return;
          }
          if (isBackendConnectionError(error)) {
            const candidateMatrix =
              transition.interactiveMatrix &&
              validateMatrix(transition.interactiveMatrix, transition.updatedConfig).isValid
                ? transition.interactiveMatrix
                : generateInitialMatrixDraft(transition.updatedConfig, {
                    variationSeed: Date.now()
                  });
            transition.interactiveMatrix = candidateMatrix;
            transition.nextStep = 'matrix_draft';
            transition.showConfigSummary = false;
            transition.quickReplies = undefined;
            matrixVerificationStatus = 'local_unverified_v6';
            matrixVerificationNote =
              error instanceof Error
                ? error.message
                : 'Chưa kết nối được với máy chủ ngân hàng câu hỏi V6.';
            transition.replyText =
              'Đã lập bảng ma trận và bảng đặc tả nháp theo chuẩn CT GDPT 2018 & Thông tư 27/2020.\n\n⚠️ **Trạng thái kiểm định**: Chưa kiểm tra với ngân hàng câu hỏi V6 trên máy chủ – Cần giáo viên xác nhận (' +
              matrixVerificationNote +
              '). Thầy/Cô có thể rà soát, chỉnh sửa bảng bên dưới, kết nối địa chỉ máy chủ V6 (HTTPS) hoặc bấm **Xác nhận ma trận** để tạo bản nháp đề.';
          } else {
            transition.interactiveMatrix = undefined;
            transition.nextStep = 'config_confirmation';
            transition.showConfigSummary = true;
            transition.quickReplies = ['Lập ma trận', 'Chỉnh sửa thông tin cấu hình'];
            transition.replyText = 'Chưa lập được ma trận đã kiểm định: '+(error instanceof Error ? error.message : 'Kiểm tra kết nối máy chủ.')+' Hệ thống giữ nguyên yêu cầu và không dùng ma trận gợi ý cũ.';
          }
        } finally {
          if (planAbortControllerRef.current === controller) {
            planAbortControllerRef.current = null;
          }
          setProgressState(null);
        }
      }

      // Requirement I.2: When teacher asks to start a new exam ("Tạo đề khác") at ANY stage, save current session, create new exam ID, clear active matrix/selections, and prompt for exam_type.
      if (transition.startNewExamRequested) {
        if (isGuest && (messages.length > 1 || activeExam?.questions?.length || activeExam?.matrix?.length)) {
          setIsThinking(false);
          isProcessingTurnRef.current = false;
          setShowGuestNewExamModal(true);
          return;
        }
        if (activeExam || messages.length > 1) {
          void persistConversationTurn(
            currentConfig,
            currentStep,
            messages,
            latestApprovedMatrix || undefined
          );
        }
        setActiveExam(null);
        setCurrentConfig(transition.updatedConfig);
        setCurrentStep(transition.nextStep);
        setIsThinking(false);
        isProcessingTurnRef.current = false;
        setCustomPromptHint(null);

        const assistantMsgId = createMessageId('assistant-new-exam');
        const newAssistantMsg: ChatMessage = {
          id: assistantMsgId,
          sender: 'assistant',
          content: transition.replyText,
          timestamp: new Date().toISOString(),
          quickReplies: transition.quickReplies,
          step: transition.nextStep,
          fieldKey: transition.fieldKey,
          customWidget: transition.customWidget,
          customWidgetTarget: transition.customWidgetTarget,
          configSummary: transition.showConfigSummary ? transition.updatedConfig : undefined,
          interactiveMatrix: transition.interactiveMatrix,
          matrixApproved: false
        };
        syncCustomWidgetDefaults(transition.customWidget, transition.updatedConfig, transition.nextStep);
        const freshMessages = [buildWelcomeMessage(), userMsg, newAssistantMsg];
        setMessages(freshMessages);
        setTypingMessageId(assistantMsgId);
        setFullMessageToType(transition.replyText);
        return;
      }

      setCurrentConfig(transition.updatedConfig);
      setCurrentStep(transition.nextStep);
      setIsThinking(false);
      isProcessingTurnRef.current = false;

      syncCustomWidgetDefaults(
        transition.customWidget,
        transition.updatedConfig,
        transition.nextStep
      );

      // Zero-modal natural language customization: focus chat input box when teacher selects "Tự điều chỉnh" / "Tùy chỉnh"
      if (transition.customWidget) {
        setTimeout(() => {
          textareaRef.current?.focus();
        }, 160);
      }

      const assistantMsgId = createMessageId('assistant');
      // Item 1: Always store the full replyText inside newAssistantMsg.content immediately so saved history is never empty
      const newAssistantMsg: ChatMessage = {
        id: assistantMsgId,
        sender: 'assistant',
        content: transition.replyText,
        timestamp: new Date().toISOString(),
        quickReplies: transition.quickReplies,
        step: transition.nextStep,
        fieldKey: transition.fieldKey,
        customWidget: transition.customWidget,
        configSummary: transition.showConfigSummary ? transition.updatedConfig : undefined,
        interactiveMatrix: transition.interactiveMatrix,
        matrixApproved: false,
        matrixVerificationStatus,
        matrixVerificationNote
      };

      const nextHistory = [...updatedWithAnswer, userMsg, newAssistantMsg];
      setMessages(nextHistory);
      setTypingMessageId(assistantMsgId);
      setFullMessageToType(transition.replyText);

      // Item 1: Auto-save full conversation history, config, and currentStep on every turn
      void persistConversationTurn(
        transition.updatedConfig,
        transition.nextStep,
        nextHistory,
        transition.interactiveMatrix
      );
    }, 240);
  };

  const handleSelectQuickTemplate = (templateKey: QuickExamPeriodKey) => {
    if (!isAuthenticated && !isGuest) {
      onOpenAuth?.('Chọn kì kiểm tra để tạo đề');
      return;
    }
    setIsHeroCollapsed(true);
    let chosenType = 'Giữa học kì 1';
    let sId = 1;
    let eId = 17;
    if (templateKey === 'final_term_hk1') {
      chosenType = 'Cuối học kì 1';
      sId = 1;
      eId = 37;
    }
    if (templateKey === 'mid_term_hk2') {
      chosenType = 'Giữa học kì 2';
      sId = 1;
      eId = 59;
    }
    if (templateKey === 'final_term_hk2') {
      chosenType = 'Cuối năm học';
      sId = 1;
      eId = 73;
    }
    setCustomStartLesson(sId);
    setCustomEndLesson(eId);
    void handleSelectStepOption(chosenType, 'exam_type');
  };

  // Rewind to an earlier step ("Đổi lựa chọn") and re-validate dependent fields
  const handleRewindToField = (fieldKey?: ConfigFieldKey, msgStep?: ExamStep) => {
    if (isThinking) return;
    const targetField: ConfigFieldKey =
      fieldKey ||
      (msgStep === 'exam_type'
        ? 'exam_type'
        : msgStep === 'learning_scope'
        ? 'learning_scope'
        : msgStep === 'duration'
        ? 'duration'
        : msgStep === 'question_count'
        ? 'question_count'
        : msgStep === 'format' || msgStep === 'format_detail'
        ? 'format'
        : msgStep === 'level_distribution'
        ? 'level_distribution'
        : 'additional_requirements');

    const transition = rewindConfigStep(currentConfig, targetField);
    setCurrentConfig(transition.updatedConfig);
    setCurrentStep(transition.nextStep);

    const assistantMsgId = createMessageId('assistant-rewind');
    const newAssistantMsg: ChatMessage = {
      id: assistantMsgId,
      sender: 'assistant',
      content: transition.replyText,
      timestamp: new Date().toISOString(),
      quickReplies: transition.quickReplies,
      step: transition.nextStep,
      fieldKey: transition.fieldKey,
      customWidget: transition.customWidget
    };

    const nextHistory = [...messages, newAssistantMsg];
    setMessages(nextHistory);
    setTypingMessageId(assistantMsgId);
    setFullMessageToType(transition.replyText);
    void persistConversationTurn(transition.updatedConfig, transition.nextStep, nextHistory);
  };

  const handleSendTextMessage = async (overrideText?: string) => {
    if (!isAuthenticated && !isGuest) {
      onOpenAuth?.('Trò chuyện cùng Trợ lý AI');
      return;
    }
    let text = (overrideText ?? inputMessage).trim();
    if (!text && attachedFile?.extractedText) {
      text = `Phân tích tệp "${attachedFile.name}" và hỗ trợ xây dựng đề kiểm tra Toán 4 theo nội dung này.`;
    }
    if (!text || isThinking || isProcessingTurnRef.current) return;

    let fullPromptToSend = text;
    if (
      attachedFile?.extractedText &&
      !text.includes('[Nội dung đã đọc và mã hóa thành văn bản yêu cầu]') &&
      !text.includes(attachedFile.extractedText.slice(0, 120))
    ) {
      fullPromptToSend = `${text}\n\n[Nội dung tệp đính kèm "${attachedFile.name}"]:\n${attachedFile.extractedText}`;
    }
    setAttachedFile(null);
    setPendingFilePreview(null);

    setInputMessage('');
    setSendError(null);
    setIsHeroCollapsed(true);
    setIsNearBottom(true);

    if (isSocialConversationTurn(text) && !fullPromptToSend.includes('[Nội dung tệp đính kèm')) {
      const matrix = latestApprovedMatrix || [...messages].reverse().find(m => m.interactiveMatrix?.length)?.interactiveMatrix;
      const transition = advanceConversationStep(currentConfig, currentStep, text, teacherProfile, matrix);
      const userMsg: ChatMessage = { id: createMessageId('user-social'), sender: 'user', content: text, timestamp: new Date().toISOString() };
      const previousPrompt = [...messages].reverse().find(m => m.sender === 'assistant' && m.step === currentStep);
      const reply: ChatMessage = { id: createMessageId('assistant-social'), sender: 'assistant', content: transition.replyText, timestamp: new Date().toISOString(), step: currentStep, fieldKey: previousPrompt?.fieldKey || transition.fieldKey, quickReplies: transition.quickReplies, customWidget: transition.customWidget, configSummary: currentStep === 'config_confirmation' ? currentConfig : undefined };
      // Keep existing actionable controls and approval state; a greeting is not a configuration change.
      const nextHistory = [...messages, userMsg, reply];
      setMessages(nextHistory);
      void persistConversationTurn(currentConfig, currentStep, nextHistory, matrix);
      return;
    }

    // Check if user is asking a curriculum/regulation question vs configuring exam
    const isKnowledgeQuestion =
      /\b(thông tư 27|gdpt 2018|yêu cầu cần đạt|quy định|hướng dẫn|tại sao|là gì|như thế nào|trang bao nhiêu)\b/i.test(
        text
      ) && !/\b(tạo đề|lập đề|kiểm tra|phút|câu)\b/i.test(text);

    // Requirement II.4: First check if advanceConversationStep detects a global intent (e.g. "Tôi muốn tạo đề khác" or "Thêm 5 câu nữa" at matrix_draft or exam_completed)
    if (!isKnowledgeQuestion) {
      const preCheck = advanceConversationStep(currentConfig, currentStep, fullPromptToSend, teacherProfile, latestApprovedMatrix || [...messages].reverse().find(m=>m.interactiveMatrix?.length)?.interactiveMatrix);
      if (preCheck.startNewExamRequested || preCheck.matrixMajorChangeProposal || preCheck.detectedIntent === 'update_config' || /^(lập ma trận|tạo ma trận|xác nhận cấu hình & lập ma trận đề)$/i.test(fullPromptToSend.trim())) {
        await handleSelectStepOption(fullPromptToSend, currentStep);
        return;
      }
    }

    if (!isKnowledgeQuestion && currentStep !== 'matrix_draft' && currentStep !== 'exam_completed') {
      // Pass directly through the unified state machine!
      await handleSelectStepOption(fullPromptToSend, currentStep);
      return;
    }

    if (currentStep === 'matrix_draft' && !isKnowledgeQuestion) {
      const lastMsgWithMatrix = [...messages].reverse().find((m) => m.interactiveMatrix);
      if (lastMsgWithMatrix && lastMsgWithMatrix.interactiveMatrix) {
        const proposal = await handleRequestAiAdjustment(text, lastMsgWithMatrix.interactiveMatrix);
        if (proposal && proposal.validation.isValid && !proposal.clarificationNeeded) {
          const replyText = `${proposal.explanation || proposal.summary || 'Đã điều chỉnh ma trận theo yêu cầu.'}\n\nThầy/Cô kiểm tra bảng ma trận mới và bấm **Xác nhận ma trận** để tạo đề nhé!`;
          const userMsg: ChatMessage = {
            id: createMessageId('user-matrix-chat'),
            sender: 'user',
            content: text,
            timestamp: new Date().toISOString()
          };
          const assistantMsgId = createMessageId('assistant-matrix-chat');
          const newAssistantMsg: ChatMessage = {
            id: assistantMsgId,
            sender: 'assistant',
            content: replyText,
            timestamp: new Date().toISOString(),
            step: 'matrix_draft',
            interactiveMatrix: proposal.proposedMatrix,
            matrixApproved: false
          };
          const nextHistory = [...messages, userMsg, newAssistantMsg];
          setMessages(nextHistory);
          setTypingMessageId(assistantMsgId);
          setFullMessageToType(replyText);
          void persistConversationTurn(
            currentConfig,
            'matrix_draft',
            nextHistory,
            proposal.proposedMatrix
          );
        } else {
          const nextHistory: ChatMessage[] = [...messages,
            { id: createMessageId('user'), sender: 'user', content: text, timestamp: new Date().toISOString() },
            { id: createMessageId('assistant-clarify'), sender: 'assistant', content: proposal?.clarificationNeeded || 'Chưa thể điều chỉnh chính xác yêu cầu này. Ma trận hiện tại được giữ nguyên. Thầy/Cô có thể sửa trực tiếp câu tương ứng trong bảng đặc tả rồi xác nhận.', timestamp: new Date().toISOString(), step: 'matrix_draft' }
          ];
          setMessages(nextHistory);
          void persistConversationTurn(currentConfig, currentStep, nextHistory, lastMsgWithMatrix.interactiveMatrix);
        }
        return;
      }
    }

    const userMsg: ChatMessage = {
      id: createMessageId('user'),
      sender: 'user',
      content: text,
      timestamp: new Date().toISOString()
    };

    const updated = [...messages, userMsg];
    setMessages(updated);
    setIsThinking(true);
    setProgressState('Đang xác định phạm vi kiến thức');

    try {
      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await bankFetch(bankApiPath(user?.uid, 'chat'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          examId: activeExam?.id,
          messages: updated,
          currentConfig,
          currentStep,
          currentMatrix: latestApprovedMatrix
        })
      });

      const data = await parseV6JsonResponse<{
        error?: string;
        message?: string;
        reply?: string;
        quickReplies?: string[];
        configSummary?: Partial<ExamConfig>;
        startNewExamRequested?: boolean;
        interactiveMatrix?: MatrixRow[];
      }>(res);

      setIsThinking(false);
      setProgressState(null);

      if (data.error) {
        setInputMessage(text);
        setSendError({
          message:
            data.error ||
            'Trợ lý AI chưa thể phản hồi lúc này. Nội dung đã nhập của Thầy/Cô vẫn được giữ nguyên.',
          retryText: text
        });
        return;
      }

      if (data.startNewExamRequested) {
        if (isGuest && (messages.length > 1 || activeExam?.questions?.length || activeExam?.matrix?.length)) {
          setShowGuestNewExamModal(true);
          return;
        }
        if (activeExam || messages.length > 1) {
          await persistConversationTurn(
            currentConfig,
            currentStep,
            messages,
            latestApprovedMatrix || undefined
          );
        }
        setActiveExam(null);
        const freshCfg = normalizeExamConfig({
          ...data.configSummary,
          approvedMatrixVersion: undefined,
          approvedMatrixHash: undefined,
          approvedAt: undefined,
          approvedByUid: undefined
        });
        setCurrentConfig(freshCfg);
        setCurrentStep('exam_type');
        const assistantMsgId = createMessageId('assistant-new');
        const newAssistantMsg: ChatMessage = {
          id: assistantMsgId,
          sender: 'assistant',
          content: data.reply || 'Em đã lưu đề hiện tại vào thư viện. Thầy/Cô muốn tạo đề mới cho kì kiểm tra nào?',
          timestamp: new Date().toISOString(),
          quickReplies: data.quickReplies || [
            'Giữa học kì 1',
            'Cuối học kì 1',
            'Giữa học kì 2',
            'Cuối năm học'
          ],
          step: 'exam_type',
          fieldKey: 'exam_type'
        };
        setMessages([buildWelcomeMessage(), userMsg, newAssistantMsg]);
        return;
      }

      let normalizedSummary = data.configSummary
        ? normalizeExamConfig(data.configSummary, currentConfig)
        : undefined;
      let finalReplyText = (
        data.reply ||
        'Em đã ghi nhận yêu cầu của Thầy/Cô. Thầy/Cô có thể tiếp tục chọn cấu hình hoặc xác nhận ma trận nhé!'
      ).replace(/Mascos AI/g, 'Trợ lý tạo đề Toán 4');
      let chatMatrixVerificationStatus: 'v6_verified' | 'local_unverified_v6' | undefined;
      let chatMatrixVerificationNote: string | undefined;
      if (data.interactiveMatrix?.length) {
        planAbortControllerRef.current?.abort();
        const chatPlanSeq = ++planRequestSeqRef.current;
        const controller = new AbortController();
        planAbortControllerRef.current = controller;
        setIsThinking(true);
        setProgressState('Đang lập và kiểm định bảng ma trận V6...');
        try {
          const plan = await requestV6Plan(normalizedSummary || currentConfig, await getIdToken(), {
            signal: controller.signal,
            onStatusMessage: (msg) => setProgressState(msg),
            historyExams: recentExamHistory([...allExams,...(activeExam?[activeExam]:[])]).map(compactExamHistory)
          });
          if (chatPlanSeq !== planRequestSeqRef.current || controller.signal.aborted) {
            return;
          }
          if (!Array.isArray(plan.matrix) || plan.matrix.length === 0) {
            throw new Error('Máy chủ V6 chưa trả về bảng ma trận hợp lệ.');
          }
          data.interactiveMatrix = plan.matrix;
          normalizedSummary = normalizeExamConfig(plan.config, normalizedSummary || currentConfig);
          chatMatrixVerificationStatus = 'v6_verified';
          finalReplyText = 'Đã lập ma trận từ ngân hàng V6 theo cấu hình đã ghi nhận. Thầy/Cô kiểm tra và phê duyệt trước khi sinh đề.';
        } catch (error) {
          if (isAbortError(error) || chatPlanSeq !== planRequestSeqRef.current || controller.signal.aborted) {
            return;
          }
          if (isBackendConnectionError(error)) {
            const targetCfg = normalizedSummary || currentConfig;
            data.interactiveMatrix = generateInitialMatrixDraft(targetCfg, {
              variationSeed: Date.now()
            });
            normalizedSummary = targetCfg;
            data.quickReplies = [];
            chatMatrixVerificationStatus = 'local_unverified_v6';
            chatMatrixVerificationNote =
              error instanceof Error
                ? error.message
                : 'Chưa kết nối được với máy chủ ngân hàng câu hỏi V6.';
            finalReplyText =
              'Đã lập ma trận nháp theo chuẩn CT GDPT 2018 & Thông tư 27/2020.\n\n⚠️ **Trạng thái kiểm định**: Chưa kiểm tra với ngân hàng câu hỏi V6 trên máy chủ – Cần giáo viên xác nhận (' +
              chatMatrixVerificationNote +
              '). Thầy/Cô có thể kiểm tra, chỉnh sửa trực tiếp hoặc bấm **Xác nhận ma trận** để tạo bản nháp đề.';
          } else {
            data.interactiveMatrix = undefined;
            normalizedSummary = normalizedSummary || currentConfig;
            data.quickReplies = ['Lập ma trận', 'Chỉnh sửa thông tin cấu hình'];
            finalReplyText = 'Chưa lập được ma trận V6: '+(error instanceof Error?error.message:'Kiểm tra kết nối.')+' Không sử dụng ma trận gợi ý chưa kiểm định.';
          }
        } finally {
          if (planAbortControllerRef.current === controller) {
            planAbortControllerRef.current = null;
          }
          setIsThinking(false);
          setProgressState(null);
        }
      }
      const nextStepForChat =
        Array.isArray(data.interactiveMatrix) && data.interactiveMatrix.length > 0
          ? 'matrix_draft'
          : normalizedSummary
            ? 'config_confirmation'
            : currentStep;

      const assistantMsgId = createMessageId('assistant');
      const newAssistantMsg: ChatMessage = {
        id: assistantMsgId,
        sender: 'assistant',
        content: finalReplyText,
        timestamp: new Date().toISOString(),
        quickReplies: data.quickReplies || [],
        step: nextStepForChat,
        configSummary: normalizedSummary,
        interactiveMatrix: data.interactiveMatrix,
        matrixVerificationStatus: chatMatrixVerificationStatus,
        matrixVerificationNote: chatMatrixVerificationNote
      };

      const nextConfigForSave = normalizedSummary || currentConfig;
      if (normalizedSummary) {
        setCurrentConfig(normalizedSummary);
        setCurrentStep(nextStepForChat);
      }

      const nextHistory = [...updated, newAssistantMsg];
      setMessages(nextHistory);
      setTypingMessageId(assistantMsgId);
      setFullMessageToType(finalReplyText);
      void persistConversationTurn(
        nextConfigForSave,
        nextStepForChat,
        nextHistory,
        data.interactiveMatrix
      );
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        setIsThinking(false);
        setProgressState(null);
        return;
      }
      console.warn('Chat error:', e);
      setIsThinking(false);
      setProgressState(null);
      setInputMessage(text);
      setSendError({
        message: 'Không thể gửi tin nhắn do kết nối gián đoạn. Nội dung vẫn được giữ nguyên.',
        retryText: text
      });
    }
  };

  // Feature II.13: Apply Teaching Plan Scope
  const handleApplyTeachingPlanScope = () => {
    if (!teachingPlanInput.trim()) {
      showToast({
        type: 'warning',
        title: 'Chưa có nội dung kế hoạch dạy học',
        description: 'Thầy/Cô vui lòng dán kế hoạch dạy học hoặc danh sách bài đã dạy.'
      });
      return;
    }

    const parsed = parseTeachingPlanToLessonRange(teachingPlanInput);
    const updatedCfg = normalizeExamConfig(
      {
        startLessonId: parsed.startLessonId,
        endLessonId: parsed.endLessonId,
        learningScope: `Bài ${parsed.startLessonId} – Bài ${parsed.endLessonId} (${parsed.summary})`
      },
      currentConfig
    );
    setCurrentConfig(updatedCfg);
    setCustomStartLesson(parsed.startLessonId);
    setCustomEndLesson(parsed.endLessonId);
    setIsHeroCollapsed(true);
    setShowImportToolsModal(false);

    const userMsg: ChatMessage = {
      id: createMessageId('user-plan'),
      sender: 'user',
      content: `Nhập kế hoạch dạy học: ${parsed.summary}`,
      timestamp: new Date().toISOString()
    };

    const replyText = `Em đã phân tích **Kế hoạch dạy học** của Thầy/Cô và nhận diện phạm vi kiến thức đã dạy: **${parsed.summary}** (gồm ${parsed.matchedLessons.length} bài trong chương trình Toán 4).\n\nEm đã cập nhật phạm vi đề kiểm tra thành **Bài ${parsed.startLessonId} – Bài ${parsed.endLessonId}**. Thầy/Cô kiểm tra tóm tắt cấu hình bên dưới và bấm **Xác nhận cấu hình & Lập ma trận đề** nhé!`;
    const assistantMsgId = createMessageId('assistant-plan');
    const newAssistantMsg: ChatMessage = {
      id: assistantMsgId,
      sender: 'assistant',
      content: replyText,
      timestamp: new Date().toISOString(),
      step: 'config_confirmation',
      configSummary: updatedCfg,
      quickReplies: ['Xác nhận cấu hình & Lập ma trận đề', 'Chỉnh sửa thông tin cấu hình']
    };

    setCurrentStep('config_confirmation');
    const nextHistory = [...messages, userMsg, newAssistantMsg];
    setMessages(nextHistory);
    setTypingMessageId(assistantMsgId);
    setFullMessageToType(replyText);
    void persistConversationTurn(updatedCfg, 'config_confirmation', nextHistory);

    showToast({
      type: 'success',
      title: 'Đã nhận diện phạm vi từ Kế hoạch dạy học',
      description: `Đã áp dụng phạm vi Bài ${parsed.startLessonId} – Bài ${parsed.endLessonId}.`
    });
  };

  // Feature II.12: Import Existing Exam from Word / PDF / Text
  const handleImportExamFromText = () => {
    if (!importedExamInput.trim()) {
      showToast({
        type: 'warning',
        title: 'Chưa có nội dung đề kiểm tra',
        description: 'Thầy/Cô vui lòng dán nội dung đề kiểm tra (từ Word/PDF) vào ô văn bản.'
      });
      return;
    }

    const parsed = parseImportedExamText(importedExamInput);
    if (parsed.questions.length === 0) {
      showToast({
        type: 'warning',
        title: 'Chưa tách được câu hỏi',
        description: 'Vui lòng đảm bảo các câu hỏi bắt đầu bằng "Câu 1:", "Câu 2:" hoặc "Bài 1:".'
      });
      return;
    }

    const mcqCount = parsed.questions.filter((q) => q.type === 'mcq').length;
    const essayCount = parsed.questions.filter((q) => q.type === 'essay').length;
    const totalPts = Number(
      parsed.questions.reduce((acc, q) => acc + (Number(q.score) || 0), 0).toFixed(2)
    );
    const updatedCfg = normalizeExamConfig(
      {
        mcqCount,
        essayCount,
        totalPoints: totalPts > 0 ? totalPts : currentConfig.totalPoints
      },
      currentConfig
    );

    const matrixDraft = generateInitialMatrixDraft(updatedCfg);
    const ownerUid = user?.uid || guestOwner || teacherProfile?.userId || '';
    const baseBuilt = buildConfiguredFallbackExam(
      ownerUid,
      updatedCfg,
      matrixDraft
    );
    const importedExam: MathExam = {
      ...baseBuilt,
      id: activeExam?.id || `exam-import-${messageSeq}`,
      title: `Đề kiểm tra Toán 4 nhập từ văn bản (${parsed.questions.length} câu)`,
      semester: updatedCfg.semester,
      examType: updatedCfg.examType,
      durationMinutes: updatedCfg.durationMinutes,
      totalPoints: totalPts,
      totalQuestions: parsed.questions.length,
      learningScope: updatedCfg.learningScope,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      workflowStatus: 'Chờ rà soát',
      isSampleData: false,
      config: updatedCfg,
      matrix: matrixDraft,
      questions: parsed.questions,
      gradingGuide: parsed.gradingGuide,
      conversationHistory: messages
    };

    const auditedExam: MathExam = {
      ...importedExam,
      qualityAudit: runComprehensiveExamAudit(importedExam)
    };

    setCurrentConfig(updatedCfg);
    setCurrentStep('exam_completed');
    setIsHeroCollapsed(true);
    setShowImportToolsModal(false);
    setActiveExam(auditedExam);
    saveExam(auditedExam, { snapshotReason: 'Nhập đề kiểm tra từ văn bản Word/PDF' });

    const needCheck = parsed.confidenceSummary?.['Cần kiểm tra'] ?? 0;
    showToast({
      type: needCheck > 0 || parsed.numberingDiagnostics.warnings.length > 0 ? 'warning' : 'success',
      title: parsed.detectedSummary || `Đã nhập ${parsed.questions.length} câu hỏi`,
      description:
        parsed.unreadableWarning ||
        `Gồm ${mcqCount} câu trắc nghiệm và ${essayCount} câu tự luận. Đang mở trình chỉnh sửa đề.`
    });
    openExamDetailTab('student_exam', auditedExam);
  };

  // Feature II.23: Practice Exam Pack Generator (Tạo bộ đề luyện tập 3-5 đề)
  const handleGeneratePracticeExamPack = async () => {
    setIsGeneratingPracticePack(true);
    try {
      const count = Math.max(2, Math.min(5, practicePackCount));
      const scopePreset =
        practicePackScope === 'mid_hk1'
          ? { semester: 'HK1' as const, examType: 'mid_term' as const, startLessonId: 1, endLessonId: 17, label: 'Giữa Học kì 1 (Bài 1–17)' }
          : practicePackScope === 'final_hk1'
          ? { semester: 'HK1' as const, examType: 'final_term' as const, startLessonId: 1, endLessonId: 37, label: 'Cuối Học kì 1 (Bài 1–37)' }
          : practicePackScope === 'mid_hk2'
          ? { semester: 'HK2' as const, examType: 'mid_term' as const, startLessonId: 38, endLessonId: 59, label: 'Giữa Học kì 2 (Bài 38–59)' }
          : practicePackScope === 'fractions'
          ? { semester: 'HK2' as const, examType: 'final_term' as const, startLessonId: 53, endLessonId: 66, label: 'Chuyên đề Phân số & Các phép tính với phân số (Bài 53–66)' }
          : { semester: 'HK2' as const, examType: 'final_term' as const, startLessonId: 1, endLessonId: 73, label: 'Cuối năm Học kì 2 (Bài 1–73)' };

      const accumulatedFingerprints = [...previousFingerprints];
      const generatedPack: MathExam[] = [];
      let lastGeneratedExam: MathExam | null = null;
      const uid = user?.uid || guestOwner;
      const token = await getIdToken();
      if (!uid || !token) throw new Error('Thầy/Cô hãy xác nhận chế độ khách hoặc đăng nhập Google.');
      for (let idx = 1; idx <= count; idx++) {
        const packConfig = normalizeExamConfig({
          semester: scopePreset.semester, examType: scopePreset.examType,
          startLessonId: scopePreset.startLessonId, endLessonId: scopePreset.endLessonId,
          selectedLessonIds: Array.from({length:scopePreset.endLessonId-scopePreset.startLessonId+1},(_,i)=>scopePreset.startLessonId+i),
          learningScope: scopePreset.label
        }, currentConfig);
        const historyExams = recentExamHistory([...allExams,...generatedPack]).map(compactExamHistory);
        const plan = await requestV6Plan(packConfig,token,{historyExams});
        const approved = {...plan.config,approvedMatrixVersion:1,approvedAt:new Date().toISOString(),approvedByUid:uid};
        const hash = computeMatrixIntegrityHash(plan.matrix,approved,1);
        const id = createMessageId('exam-pack');
        try {
          if (!isGuest) await saveApprovedMatrixToFirestore({examId:id,userId:uid,approvedMatrix:plan.matrix,approvedMatrixVersion:1,approvedMatrixHash:hash,approvedAt:approved.approvedAt,approvedByUid:uid});
        } catch (syncErr) {
          // The already validated approval hash remains mandatory at the API.
          // A cloud archive failure must not abort an otherwise valid pack.
          console.warn('[chat-workspace] Practice matrix sync deferred:', syncErr);
        }
        const response = await bankFetch(bankApiPath(uid,'generate'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'X-V6-Engine-Release':V6_ENGINE_RELEASE},body:JSON.stringify({examId:id,userId:uid,config:{...approved,approvedMatrixHash:hash},approvedMatrix:plan.matrix,approvedMatrixVersion:1,approvedMatrixHash:hash,generationSeed:id,historyExams})});
        const data = await parseV6JsonResponse<{exam?: MathExam}>(response);
        if(!isCurrentV6Exam(data.exam)) throw new Error('Chưa tạo được bộ đề V6 đúng phiên bản.');
        const examItem: MathExam = {...(data.exam as MathExam),title:`Đề luyện tập số ${idx}/${count} – ${scopePreset.label}`,workflowStatus:'Chờ rà soát'};
        generatedPack.push(examItem);
        for(const q of examItem.questions) accumulatedFingerprints.push(computeQuestionFingerprint(q.content));
      }
      if (isGuest) {
        // Guest's previous exams are never appended to the Google/personal library.
        // Export all papers atomically as a download; keep only the last one as a working draft.
        const JSZip = (await import('jszip')).default;
        const zip = new JSZip();
        for (let idx=0; idx<generatedPack.length; idx++) {
          const examItem=generatedPack[idx];
          for(const [mode,suffix] of [['student_exam','De_hoc_sinh'],['rubric','Dap_an_HDC'],['matrix','Ma_tran'],['full_pack','Tron_bo']] as const){
            const gate=validateExamForExport(examItem,mode,examItem.activeExamCode,{exportApprovalMode:'draft'});
            if(!gate.canExport)throw new Error(`Đề ${idx+1}: ${gate.blockingErrors.join('; ')}`);
            const bytes=await generateExamDocxBytesAsync(examItem,mode,{exportApprovalMode:'draft'});
            zip.file(`De_${String(idx+1).padStart(2,'0')}_${suffix}.docx`,bytes);
          }
        }
        zip.file('HUONG_DAN.txt','Bộ đề khách - bản nháp cần giáo viên thẩm định. Các đề chỉ được tải về máy, không lưu lên lịch sử Google.\n');
        const bundle=await zip.generateAsync({type:'blob',compression:'DEFLATE',compressionOptions:{level:5}});
        const url=URL.createObjectURL(bundle), link=document.createElement('a');
        link.href=url;link.download=`Bo_${generatedPack.length}_de_Toan4_Khach_${Date.now()}.zip`;
        document.body.appendChild(link);link.click();link.remove();
        window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
        lastGeneratedExam=generatedPack.at(-1) || null;
        if(lastGeneratedExam)await saveExam(lastGeneratedExam,{snapshotReason:'Bản nháp khách - đề cuối trong bộ'});
      } else {
        for(const examItem of generatedPack){
          await saveExam(examItem,{snapshotReason:'Tạo bộ đề luyện tập V6'});
          lastGeneratedExam=examItem;
        }
      }

      setPreviousFingerprints(accumulatedFingerprints.slice(-120));
      setShowPracticePackModal(false);
      if (lastGeneratedExam) {
        setActiveExam(lastGeneratedExam);
        openExamDetailTab('student_exam', lastGeneratedExam);
      }

      showToast({
        type: 'success',
        title: `Đã tạo ${count} bản nháp luyện tập`,
        description: isGuest ? 'Bộ đề, đáp án, ma trận và bản gộp đã tải bằng ZIP. Đề cuối được giữ tạm trên thiết bị; không lưu lịch sử Google.' : 'Các đề luyện tập đã được lưu vào kho đề cá nhân. Thầy/Cô cần rà soát trước khi dùng.'
      });
    } catch(error) {
      showToast({type:'warning',title:'Chưa hoàn tất bộ đề luyện tập',description:error instanceof Error?error.message:'Hệ thống không thay thế bằng bộ đề cũ.'});
    } finally {
      setIsGeneratingPracticePack(false);
    }
  };

  // Real Gemini-Powered Matrix Adjustment returning MatrixAiProposal for Before/After Diff Preview
  const handleRequestAiAdjustment = async (
    promptText: string,
    currentMatrix: MatrixRow[],
    lockedRowIds?: string[]
  ): Promise<MatrixAiProposal | null> => {
    try {
      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await bankFetch(bankApiPath(user?.uid, 'chat'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'adjust_matrix',
          promptText,
          instruction: promptText,
          currentMatrix,
          currentConfig,
          lockedRowIds
        })
      });

      const parsed = await parseV6JsonResponse<{
        proposal?: MatrixAiProposal;
        error?: string;
        message?: string;
      }>(res);

      if (parsed?.proposal) {
        const proposal = parsed.proposal;
        if (proposal.clarificationNeeded || !proposal.validation?.isValid) return proposal;
        try {
          await requestV6Plan(currentConfig, token, {
            matrix: proposal.proposedMatrix,
            historyExams: recentExamHistory([...allExams, ...(activeExam ? [activeExam] : [])]).map(
              compactExamHistory
            )
          });
          return proposal;
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Chưa kiểm định được phương án.';
          return {
            ...proposal,
            proposedMatrix: currentMatrix,
            diffs: [],
            validation: { ...proposal.validation, isValid: false },
            clarificationNeeded: message
          };
        }
      }

      const fallbackErr = parsed?.error || parsed?.message || 'Chưa nhận được phương án điều chỉnh hợp lệ.';
      return {
        instruction: promptText,
        explanation: fallbackErr,
        proposedMatrix: currentMatrix,
        diffs: [],
        validation: { ...validateMatrix(currentMatrix, currentConfig), isValid: false },
        clarificationNeeded: fallbackErr
      };
    } catch (err) {
      console.warn('AI Matrix adjustment error:', err);
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không kết nối được dịch vụ điều chỉnh ma trận.';
      return {
        instruction: promptText,
        explanation: message,
        proposedMatrix: currentMatrix,
        diffs: [],
        validation: { ...validateMatrix(currentMatrix, currentConfig), isValid: false },
        clarificationNeeded: message
      };
    }
  };

  // Strict Matrix Approval & Exam Generation (with Honest Error Handling & Anti-Duplication)
  const executeApproveMatrixAndGenerateExam = async (
    approvedMatrix: MatrixRow[],
    options?: { useSampleData?: boolean; isNewVariation?: boolean }
  ) => {
    const userUid = user?.uid || guestOwner || teacherProfile?.userId || '';
    if ((!isAuthenticated && !isGuest) || !userUid) {
      onOpenAuth?.('Phê duyệt ma trận và tạo đề kiểm tra');
      return;
    }

    const validationCheck = validateMatrix(approvedMatrix, currentConfig);
    if (!validationCheck.isValid && options?.useSampleData) {
      const errorMsg: ChatMessage = {
        id: createMessageId('matrix-invalid'),
        sender: 'assistant',
        content: `⚠️ **Ma trận chưa hợp lệ nên chưa thể tạo đề kiểm tra:**\n\n${validationCheck.errors
          .map((e) => `- ${e.message}`)
          .join('\n')}\n\nThầy/Cô vui lòng điều chỉnh các dòng báo đỏ trên bảng ma trận trước khi xác nhận nhé!`,
        timestamp: new Date().toISOString(),
        step: 'matrix_draft'
      };
      setMessages((prev) => [...prev, errorMsg]);
      return;
    }

    let localDraftModeReason: string | null = null;
    if (!options?.useSampleData) {
      try {
        const plan = await requestV6Plan(currentConfig, await getIdToken(), {
          matrix: approvedMatrix,
          repairDraft: true,
          onStatusMessage: (msg) => setProgressState(msg),
          historyExams: recentExamHistory([...allExams,...(activeExam?[activeExam]:[])]).map(compactExamHistory)
        });
        if (plan.repairedDraft) {
          const cfg={...normalizeExamConfig(plan.config,currentConfig),approvedMatrixHash:undefined,approvedMatrixVersion:undefined,approvedAt:undefined,approvedByUid:undefined};
          const message:ChatMessage={id:createMessageId('v6-repaired-draft'),sender:'assistant',content:'Em đã tự lập lại ma trận nháp theo cấu hình của Thầy/Cô. Ma trận mới đã qua kiểm định; Thầy/Cô xem lại và phê duyệt phương án này để sinh đề.',timestamp:new Date().toISOString(),step:'matrix_draft',interactiveMatrix:plan.matrix,matrixApproved:false,matrixVerificationStatus:'v6_verified'};
          const updatedMessages=[...messages.map(m=>m.interactiveMatrix?{...m,matrixApproved:false}:m),message];
          setCurrentConfig(cfg);setCurrentStep('matrix_draft');setMessages(updatedMessages);
          void persistConversationTurn(cfg,'matrix_draft',updatedMessages,plan.matrix);
          return;
        }
      } catch (error) {
        if (isBackendConnectionError(error)) {
          if (!validationCheck.isValid) {
            setProgressState(null);
            const invalidMsg: ChatMessage = {
              id: createMessageId('matrix-invalid-local'),
              sender: 'assistant',
              content: `⚠️ **Ma trận chưa hợp lệ nên chưa thể tạo đề:**\n\n${validationCheck.errors
                .map((e) => `- ${e.message}`)
                .join('\n')}\n\nThầy/Cô vui lòng điều chỉnh các mục báo lỗi trong bảng ma trận trước khi xác nhận.`,
              timestamp: new Date().toISOString(),
              step: 'matrix_draft'
            };
            setMessages((prev) => [...prev, invalidMsg]);
            return;
          }
          localDraftModeReason =
            error instanceof Error
              ? error.message
              : 'Chưa kết nối được máy chủ ngân hàng V6.';
        } else {
          setProgressState(null);
          setMessages(prev=>[...prev,{id:createMessageId('v6-preflight'),sender:'assistant',content:`Chưa thể phê duyệt: ${error instanceof Error?error.message:'Không kết nối được V6.'} Ma trận hiện tại được giữ nguyên. Thầy/Cô có thể chọn Lập ma trận để xây dựng lại từ cấu hình.`,timestamp:new Date().toISOString(),step:'matrix_draft',quickReplies:['Lập ma trận']}]);
          return;
        }
      }
    }

    // Record matrix approval metadata & integrity hash (Item 1)
    const approvedVersion = (currentConfig.approvedMatrixVersion || 0) + 1;
    const approvedTimestamp = new Date().toISOString();
    const approvedHash = computeMatrixIntegrityHash(approvedMatrix, currentConfig, approvedVersion);
    const targetExamId = activeExam?.id || createMessageId('exam');
    const nextConfig: ExamConfig = {
      ...currentConfig,
      approvedMatrixVersion: approvedVersion,
      approvedMatrixHash: approvedHash,
      approvedAt: approvedTimestamp,
      approvedByUid: userUid
    };

    setIsThinking(true);
    setProgressState('Đang xác định phạm vi kiến thức...');

    // Sync approved matrix to Firestore (best-effort so transient offline states never block exam generation)
    if (user?.uid) {
      try {
        await saveApprovedMatrixToFirestore({
          examId: targetExamId,
          userId: user.uid,
          approvedMatrix,
          approvedMatrixVersion: approvedVersion,
          approvedMatrixHash: approvedHash,
          approvedAt: approvedTimestamp,
          approvedByUid: user.uid
        });
      } catch (approvalErr: unknown) {
        console.warn('[chat-workspace] Firestore approved matrix sync deferred:', approvalErr);
      }
    }

    setCurrentConfig(nextConfig);
    setMessages((prev) => {
      const lastMatrixIdx = [...prev]
        .map((m, i) => (m.interactiveMatrix ? i : -1))
        .filter((i) => i !== -1)
        .pop();
      return prev.map((m, idx) =>
        idx === lastMatrixIdx
          ? {
              ...m,
              interactiveMatrix: approvedMatrix,
              matrixApproved: true,
              matrixVerificationStatus: localDraftModeReason ? 'local_unverified_v6' : 'v6_verified',
              matrixVerificationNote: localDraftModeReason || undefined
            }
          : m
      );
    });

    const nextGenCount = generationCount + 1;
    setGenerationCount(nextGenCount);
    const generationSeed = `gen-${nextGenCount}-${approvedVersion}-${newGuestId()}`;

    let generatedExam: MathExam | null = null;
    let v6GenerationError = '';
    let historyDuplicateWarning: string | null = null;
    const seqNum =
      activeExam?.examSequenceNumber && !options?.isNewVariation
        ? activeExam.examSequenceNumber
        : await allocateNextExamNumber();

    if (!localDraftModeReason) {
      try {
        setProgressState('Đang tạo câu hỏi và minh họa theo ma trận...');

        const token = await getIdToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-V6-Engine-Release':V6_ENGINE_RELEASE };
        if (token) headers.Authorization = `Bearer ${token}`;

        const historicalQuestions = recentExamHistory(allExams)
          .filter((ex) => ex.id !== targetExamId)
          .flatMap((ex) => [
            ...(ex.questions || []).map((q) => ({
              content: q.content,
              topic: q.topic,
              level: q.level,
              type: q.type
            })),
            ...Object.values(ex.examCodes || {}).flatMap((v) =>
              (v.questions || []).map((q) => ({
                content: q.content,
                topic: q.topic,
                level: q.level,
                type: q.type
              }))
            )
          ]);

        const res = await bankFetch(bankApiPath(user?.uid, 'generate'), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            examId: targetExamId,
            examSequenceNumber: seqNum,
            config: nextConfig,
            approvedMatrix,
            approvedMatrixVersion: approvedVersion,
            approvedMatrixHash: approvedHash,
            userId: userUid,
            generationSeed,
            excludeFingerprints: options?.useSampleData ? previousFingerprints : [],
            historicalQuestions,
            historyExams:recentExamHistory([...allExams,...(activeExam?[activeExam]:[])]).map(compactExamHistory),
            personalQuestionBank: teacherProfile?.personalQuestionBank || [],
            useSampleData: Boolean(options?.useSampleData)
          })
        });

        const parsed = await parseV6JsonResponse<{
          exam?: MathExam;
          historyDuplicateWarning?: string;
          error?: string;
          message?: string;
        }>(res);
        const examPayload = parsed?.exam || (parsed as unknown as MathExam);
        if (typeof parsed?.historyDuplicateWarning === 'string') {
          historyDuplicateWarning = parsed.historyDuplicateWarning;
        }
        if (
          examPayload &&
          Array.isArray(examPayload.questions) &&
          examPayload.questions.length > 0
        ) {
          if (!options?.useSampleData && !isCurrentV6Exam(examPayload)) {
            v6GenerationError = 'Máy chủ chưa trả về đề V6 đúng phiên bản. Hãy khởi động lại ứng dụng và lập ma trận mới.';
          } else {
            generatedExam = examPayload as MathExam;
          }
        }
      } catch (e) {
        if (isBackendConnectionError(e)) {
          localDraftModeReason =
            e instanceof Error ? e.message : 'Chưa kết nối được máy chủ tạo đề V6.';
        } else {
          v6GenerationError = e instanceof Error ? e.message : 'Không nhận được kết quả hợp lệ từ máy chủ.';
          console.warn('[chat-workspace] V6 generation request failed:', e);
        }
      }
    }

    if ((!generatedExam || !Array.isArray(generatedExam.questions) || generatedExam.questions.length === 0) && !options?.useSampleData && !localDraftModeReason) {
      setIsThinking(false);setProgressState(null);setCurrentStep('matrix_draft');
      setMessages(prev=>[...prev.map(m=>m.interactiveMatrix?{...m,matrixApproved:false}:m),{id:createMessageId('v6-error'),sender:'assistant',content:`Chưa sinh được đề V6: ${v6GenerationError || 'Không nhận được kết quả hợp lệ từ máy chủ.'} Không thay thế bằng đề khác. Vui lòng kiểm tra đặc tả và duyệt lại.`,timestamp:new Date().toISOString(),step:'matrix_draft'}]);
      return;
    }
    if (!generatedExam || !Array.isArray(generatedExam.questions) || generatedExam.questions.length === 0) {
      setProgressState('Đang hoàn thiện câu hỏi và kiểm tra cấu trúc đề...');
      const fallbackExam = buildConfiguredFallbackExam(userUid, nextConfig, approvedMatrix, {
        generationSeed,
        isSampleData: Boolean(options?.useSampleData),
        examSequenceNumber: seqNum,
        excludeFingerprints: previousFingerprints
      });
      const fallbackAudit = runComprehensiveExamAudit(fallbackExam);
      const localUnverifiedNote = localDraftModeReason
        ? `Chưa kiểm tra với ngân hàng V6 trên máy chủ (${localDraftModeReason}); đây là bản nháp cục bộ theo ma trận CT GDPT 2018, giáo viên cần rà soát kỹ trước khi sử dụng.`
        : null;
      generatedExam = {
        ...fallbackExam,
        id: targetExamId,
        isSampleData: Boolean(options?.useSampleData),
        generationSource: 'bank_fallback',
        workflowStatus: localDraftModeReason ? 'Đề nháp' : 'Đã tạo đề – Chờ giáo viên phê duyệt',
        approvedMatrixVersion: approvedVersion,
        approvedMatrixHash: approvedHash,
        approvedAt: approvedTimestamp,
        approvedByUid: userUid,
        qualityAudit: fallbackAudit,
        qualityCheck: {
          ...fallbackAudit,
          ...(localDraftModeReason ? { isCurriculumAligned: 'Cần giáo viên xác nhận' } : {}),
          notes: localUnverifiedNote
            ? [localUnverifiedNote, ...(fallbackAudit.notes || [])]
            : fallbackAudit.notes || [],
          lastCheckedAt: new Date().toISOString(),
          disclaimer: fallbackExam.disclaimer
        }
      };
    }

    setIsThinking(false);
    setProgressState(null);

    generatedExam.isGuestTrial = isGuest;
    generatedExam.id = targetExamId;
    generatedExam.matrix = approvedMatrix;
    generatedExam.config = nextConfig;
    generatedExam.workflowStatus = localDraftModeReason ? 'Đề nháp' : 'Đã tạo đề – Chờ giáo viên phê duyệt';

    // Accumulate question fingerprints so subsequent "Tạo phiên bản khác" avoids duplicates
    const newFps = generatedExam.questions
      .filter((q) => Boolean(q?.content))
      .map((q) => computeQuestionFingerprint(q.content));
    setPreviousFingerprints((prev) => Array.from(new Set([...prev, ...newFps])));

    setCurrentStep('exam_completed');

    const sourceBadge = generatedExam.isSampleData
      ? ' *(Đề dữ liệu mẫu chuẩn GDPT 2018)*'
      : localDraftModeReason
      ? ' *(Bản nháp cục bộ theo ma trận GDPT 2018 – Chưa kiểm tra ngân hàng V6 trên máy chủ)*'
      : ' *(Đề nháp từ ngân hàng – cần giáo viên thẩm định)*';

    const scopeSummaryText = `Bài ${nextConfig.startLessonId || 1}–${nextConfig.endLessonId || 17}`;

    const duplicateNoticeBlock = historyDuplicateWarning
      ? `\n- **Lưu ý lịch sử câu hỏi**: ${historyDuplicateWarning}`
      : '';

    const doneContent = `✅ **Đã tạo đề – Chờ giáo viên phê duyệt: "${generatedExam.title}"!**${sourceBadge}
- **Phạm vi (CT GDPT 2018)**: ${scopeSummaryText} • **Cấu trúc**: ${generatedExam.questions.length} câu (${nextConfig.mcqCount} TN + ${nextConfig.essayCount} TL) • **Tổng điểm**: ${formatVietnameseDecimal(generatedExam.totalPoints)}đ${duplicateNoticeBlock}

⚠️ *Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.*`;

    const doneMsg: ChatMessage = {
      id: createMessageId('msg-done'),
      sender: 'assistant',
      content: doneContent,
      timestamp: new Date().toISOString(),
      step: 'exam_completed'
    };

    const nextHistory = [...messages, doneMsg];
    generatedExam.conversationHistory = nextHistory;
    await saveExam(generatedExam);
    setActiveExam(generatedExam);
    setMessages(nextHistory);
    showToast({
      type: 'success',
      title: generatedExam.isSampleData
        ? 'Đã tạo đề dữ liệu mẫu!'
        : 'Đã tạo đề – Chờ giáo viên phê duyệt!',
      description: isGuest?'Đề được lưu tạm trên thiết bị (không có lịch sử Google). Thầy/Cô hãy tải Word/PDF trước khi rời trang.':'Thầy/Cô có thể xem đề, ma trận, đáp án hoặc xuất tài liệu Word (.docx) / PDF.'
    });
  };

  // Lock the entire approval flow, including its network preflight, before any await.
  const handleApproveMatrixAndGenerateExam = async (
    approvedMatrix: MatrixRow[],
    options?: { useSampleData?: boolean; isNewVariation?: boolean }
  ) => {
    if (generationInFlightRef.current) return;
    generationInFlightRef.current = true;
    try {
      await executeApproveMatrixAndGenerateExam(approvedMatrix, options);
    } catch (error) {
      console.error('[chat-workspace] generation failed:', error);
      showToast({type:'warning', title:'Chưa hoàn tất thao tác tạo đề', description:'Vui lòng kiểm tra đề hiện tại và thử lại. Không tự động tạo đề thay thế.'});
    } finally {
      generationInFlightRef.current = false;
      setIsThinking(false);
      setProgressState(null);
    }
  };

  // Latest matrix message ID
  const latestMatrixMessageId = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].interactiveMatrix && messages[i].interactiveMatrix!.length > 0) {
        return messages[i].id;
      }
    }
    return null;
  })();

  const latestApprovedMatrix = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].interactiveMatrix && messages[i].interactiveMatrix!.length > 0) {
        return messages[i].interactiveMatrix!;
      }
    }
    return activeExam?.matrix || null;
  })();

  const hasApprovedMatrix = messages.some((m) => m.matrixApproved);
  const hasCompletedExam =
    currentStep === 'exam_completed' ||
    Boolean(activeExam?.questions?.length && messages.some((m) => m.step === 'exam_completed'));
  const activeStage = getActiveWorkflowStage(
    currentStep,
    isThinking,
    hasApprovedMatrix,
    hasCompletedExam
  );

  // State-driven 3D Mascot Robot state
  const robotState: MascotRobotState = isThinking
    ? 'thinking'
    : fullMessageToType
    ? 'responding'
    : hasCompletedExam
    ? 'completed'
    : 'idle';

  const visibleMessages = messages.filter((msg, idx) => {
    if (isHomeState) return false;
    if (idx === 0 && (msg.id === 'welcome-initial' || msg.id === 'm1') && messages.length > 1) {
      return false;
    }
    return true;
  });

  // Render interactive custom widgets inside assistant message
  const renderCustomWidget = (msg: ChatMessage) => {
    if (!msg.customWidget) return null;
    const totalQ = (currentConfig.mcqCount || 0) + (currentConfig.essayCount || 0) || 10;

    if (msg.customWidget === 'lesson_range_picker') {
      const startLessonObj = GRADE_4_LESSONS.find((l) => l.id === customStartLesson);
      const endLessonObj = GRADE_4_LESSONS.find((l) => l.id === customEndLesson);
      const countSelected = Math.max(0, customEndLesson - customStartLesson + 1);
      const minLesson = 1;
      const maxLesson = 73;
      const startPct = ((customStartLesson - minLesson) / (maxLesson - minLesson)) * 100;
      const endPct = ((customEndLesson - minLesson) / (maxLesson - minLesson)) * 100;

      return (
        <div
          data-testid="dual-range-lesson-slider"
          className="mt-3.5 p-4 bg-gradient-to-br from-[#F8FAFF] to-white border border-indigo-200/90 rounded-[20px] shadow-[0_6px_18px_-6px_rgba(99,102,241,0.12)] space-y-3.5 text-xs"
        >
          {/* Top bar: Từ Bài X → Bài Y */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#3B82F6] to-[#6366F1] text-white flex items-center justify-center shadow-xs">
                <BookOpen className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[11px] font-semibold text-slate-500 block">
                  Phạm vi Chương trình Toán 4 – GDPT 2018
                </span>
                <span
                  data-testid="lesson-range-header"
                  className="font-extrabold text-sm text-[#0F172A] tabular-nums"
                >
                  Từ Bài {customStartLesson} → Bài {customEndLesson}
                </span>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200/80 text-[#6366F1] font-bold tabular-nums">
              Đã chọn {countSelected} / 73 bài học
            </span>
          </div>

          {/* Dual Range Slider Track (1..73) */}
          <div className="pt-2 pb-1 px-1">
            <div className="relative h-8 flex items-center select-none">
              {/* Background Track */}
              <div className="w-full h-2.5 bg-slate-200/90 rounded-full overflow-hidden relative">
                {/* Active Range Gradient Fill (Blue -> Indigo -> Lavender) */}
                <div
                  className="absolute top-0 bottom-0 bg-gradient-to-r from-[#3B82F6] via-[#6366F1] to-[#A78BFA] rounded-full transition-all duration-75"
                  style={{
                    left: `${startPct}%`,
                    width: `${Math.max(0, endPct - startPct)}%`
                  }}
                />
              </div>

              {/* Start Thumb Input */}
              <input
                type="range"
                min={minLesson}
                max={maxLesson}
                step={1}
                value={customStartLesson}
                aria-label="Kéo chọn bài bắt đầu"
                data-testid="lesson-slider-start"
                onChange={(e) => {
                  const clamped = clampDualLessonRange(
                    Number(e.target.value),
                    customEndLesson,
                    'start'
                  );
                  setCustomStartLesson(clamped.startLessonId);
                  setCustomEndLesson(clamped.endLessonId);
                }}
                className="dual-range-thumb absolute inset-0 w-full h-full appearance-none bg-transparent pointer-events-none z-20"
              />

              {/* End Thumb Input */}
              <input
                type="range"
                min={minLesson}
                max={maxLesson}
                step={1}
                value={customEndLesson}
                aria-label="Kéo chọn bài kết thúc"
                data-testid="lesson-slider-end"
                onChange={(e) => {
                  const clamped = clampDualLessonRange(
                    customStartLesson,
                    Number(e.target.value),
                    'end'
                  );
                  setCustomStartLesson(clamped.startLessonId);
                  setCustomEndLesson(clamped.endLessonId);
                }}
                className="dual-range-thumb absolute inset-0 w-full h-full appearance-none bg-transparent pointer-events-none z-30"
              />
            </div>

            {/* Tick Marks for 4 Exam Milestones */}
            <div className="flex items-center justify-between text-[10px] font-semibold text-slate-400 px-0.5 mt-1 tabular-nums">
              <button
                type="button"
                onClick={() => {
                  setCustomStartLesson(1);
                  setCustomEndLesson(17);
                  setCurrentConfig((prev) => ({
                    ...prev,
                    startLessonId: 1,
                    endLessonId: 17,
                    learningScope: 'Từ Bài 1 đến Bài 17'
                  }));
                }}
                className="hover:text-[#6366F1] transition-colors"
              >
                Bài 1–17 (Giữa HK1)
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomStartLesson(1);
                  setCustomEndLesson(37);
                  setCurrentConfig((prev) => ({
                    ...prev,
                    startLessonId: 1,
                    endLessonId: 37,
                    learningScope: 'Từ Bài 1 đến Bài 37'
                  }));
                }}
                className="hover:text-[#6366F1] transition-colors"
              >
                Bài 1–37 (Cuối HK1)
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomStartLesson(1);
                  setCustomEndLesson(59);
                  setCurrentConfig((prev) => ({
                    ...prev,
                    startLessonId: 1,
                    endLessonId: 59,
                    learningScope: 'Từ Bài 1 đến Bài 59'
                  }));
                }}
                className="hover:text-[#6366F1] transition-colors"
              >
                Bài 1–59 (Giữa HK2)
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomStartLesson(1);
                  setCustomEndLesson(73);
                  setCurrentConfig((prev) => ({
                    ...prev,
                    startLessonId: 1,
                    endLessonId: 73,
                    learningScope: 'Từ Bài 1 đến Bài 73'
                  }));
                }}
                className="hover:text-[#6366F1] transition-colors"
              >
                Bài 1–73 (Cả năm)
              </button>
            </div>
          </div>

          {/* Below Slider: Full Lesson Names + Direct Numeric Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#3B82F6] block">
                  Bài bắt đầu
                </span>
                <p className="font-bold text-[#0F172A] truncate text-xs" title={startLessonObj?.title}>
                  Bài {customStartLesson}: {startLessonObj?.title}
                </p>
              </div>
              <input
                type="number"
                min={1}
                max={customEndLesson}
                value={customStartLesson}
                aria-label="Nhập số bài bắt đầu"
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isNaN(val)) {
                    const clamped = clampDualLessonRange(val, customEndLesson, 'start');
                    setCustomStartLesson(clamped.startLessonId);
                    setCustomEndLesson(clamped.endLessonId);
                  }
                }}
                className="w-14 py-1.5 px-2 bg-[#F8FAFF] border border-indigo-200 rounded-lg font-extrabold text-center text-[#3B82F6] tabular-nums focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#6366F1] block">
                  Bài kết thúc
                </span>
                <p className="font-bold text-[#0F172A] truncate text-xs" title={endLessonObj?.title}>
                  Bài {customEndLesson}: {endLessonObj?.title}
                </p>
              </div>
              <input
                type="number"
                min={customStartLesson}
                max={73}
                value={customEndLesson}
                aria-label="Nhập số bài kết thúc"
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isNaN(val)) {
                    const clamped = clampDualLessonRange(customStartLesson, val, 'end');
                    setCustomStartLesson(clamped.startLessonId);
                    setCustomEndLesson(clamped.endLessonId);
                  }
                }}
                className="w-14 py-1.5 px-2 bg-[#F8FAFF] border border-indigo-200 rounded-lg font-extrabold text-center text-[#6366F1] tabular-nums focus:outline-none focus:border-[#6366F1]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              💡 Thầy/Cô có thể kéo thanh trượt hoặc gõ trực tiếp vào ô chat (VD: <em>&ldquo;Chỉ lấy đến Bài 15&rdquo;</em>)
            </span>
            <button
              type="button"
              onClick={() =>
                handleSelectStepOption(
                  `Từ Bài ${customStartLesson} đến Bài ${customEndLesson}`,
                  'learning_scope',
                  msg.id
                )
              }
              className="px-4 py-2 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] hover:from-[#4F46E5] hover:to-[#2563EB] text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm shadow-indigo-500/20 btn-interactive"
            >
              <Check className="w-4 h-4" />
              <span>Áp dụng phạm vi</span>
            </button>
          </div>
        </div>
      );
    }

    if (msg.customWidget === 'custom_number_input') {
      const isDuration = msg.step === 'duration';
      const minVal = isDuration ? 10 : 3;
      const maxVal = isDuration ? 90 : 30;
      const unitLabel = isDuration ? 'phút' : 'câu';

      return (
        <div className="mt-3.5 p-4 bg-gradient-to-br from-[#F8FAFF] to-white border border-indigo-200/90 rounded-[20px] shadow-[0_6px_18px_-6px_rgba(99,102,241,0.12)] space-y-3 text-xs">
          <label className="font-bold text-[#0F172A] block">
            {isDuration
              ? 'Nhập thời gian làm bài (từ 10 đến 90 phút) hoặc gõ vào ô chat:'
              : 'Nhập tổng số câu hỏi của đề (từ 3 đến 30 câu) hoặc gõ vào ô chat:'}
          </label>

          <div className="flex items-center gap-2.5">
            <div className="relative flex-1 max-w-[200px]">
              <input
                type="number"
                min={minVal}
                max={maxVal}
                value={customNumberVal}
                onChange={(e) => {
                  setCustomNumberVal(e.target.value);
                  setCustomNumberErr(null);
                }}
                aria-label={`Nhập số ${unitLabel}`}
                className="w-full pl-3.5 pr-14 py-2.5 bg-white border border-slate-300 rounded-xl font-bold text-sm text-[#0F172A] tabular-nums focus:outline-none focus:border-[#6366F1]"
              />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-semibold">
                {unitLabel}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                const parsed = parseInt(customNumberVal, 10);
                if (isNaN(parsed) || parsed < minVal || parsed > maxVal) {
                  setCustomNumberErr(
                    `Vui lòng nhập số hợp lệ trong khoảng từ ${minVal} đến ${maxVal} ${unitLabel}.`
                  );
                  return;
                }
                handleSelectStepOption(`${parsed} ${unitLabel}`, msg.step, msg.id);
              }}
              className="px-4 py-2.5 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm shadow-indigo-500/20 btn-interactive"
            >
              <Check className="w-4 h-4" />
              <span>Xác nhận</span>
            </button>
          </div>

          {customNumberErr && (
            <p className="text-rose-600 font-medium text-[11px]">{customNumberErr}</p>
          )}
        </div>
      );
    }

    if (msg.customWidget === 'combined_format_stepper') {
      const splitInfo = computeFormatSplitFromMcqCount(customMcqVal, totalQ);
      const mcqPct = totalQ > 0 ? Math.round((splitInfo.mcqCount / totalQ) * 100) : 60;
      const essayPct = 100 - mcqPct;

      const confirmLabel =
        splitInfo.format === 'mcq_only'
          ? `Chuyển sang 100% Trắc nghiệm (${totalQ} câu TN)`
          : splitInfo.format === 'essay_only'
          ? `Chuyển sang 100% Tự luận (${totalQ} câu TL)`
          : `Xác nhận ${splitInfo.mcqCount} câu TN + ${splitInfo.essayCount} câu TL`;

      const submitText =
        splitInfo.format === 'mcq_only'
          ? '100% Trắc nghiệm'
          : splitInfo.format === 'essay_only'
          ? '100% Tự luận'
          : `${splitInfo.mcqCount} câu TN + ${splitInfo.essayCount} câu TL`;

      return (
        <div
          data-testid="single-ratio-split-slider"
          className="mt-3.5 p-4 bg-gradient-to-br from-[#F8FAFF] to-white border border-indigo-200/90 rounded-[20px] shadow-[0_6px_18px_-6px_rgba(99,102,241,0.12)] space-y-3.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-[#0F172A]">
              Kéo thanh tỉ lệ Trắc nghiệm & Tự luận (Tổng: {totalQ} câu)
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold tabular-nums">
              {splitInfo.mcqCount + splitInfo.essayCount}/{totalQ} câu
            </span>
          </div>

          {/* Live Blue (TN) vs Orange (TL) Pill Readouts Above Slider */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-2xl bg-[#EFF6FF] border border-blue-200/90 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#3B82F6] block">
                  Trắc nghiệm (TN)
                </span>
                <span className="text-[11px] text-slate-600">Khoanh A, B, C, D</span>
              </div>
              <span
                data-testid="split-mcq-count"
                className="text-lg font-extrabold text-[#3B82F6] tabular-nums"
              >
                {splitInfo.mcqCount} câu
              </span>
            </div>

            <div className="p-3 rounded-2xl bg-[#FFF7ED] border border-orange-200/90 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#F97316] block">
                  Tự luận (TL)
                </span>
                <span className="text-[11px] text-slate-600">Trình bày lời giải</span>
              </div>
              <span
                data-testid="split-essay-count"
                className="text-lg font-extrabold text-[#F97316] tabular-nums"
              >
                {splitInfo.essayCount} câu
              </span>
            </div>
          </div>

          {/* Single Ratio Split Slider (Blue #3B82F6 left, Orange #F97316 right) */}
          <div className="space-y-1.5 pt-1">
            <div className="relative h-8 flex items-center select-none">
              <div className="w-full h-3.5 rounded-full overflow-hidden flex shadow-inner bg-[#F97316]">
                <div
                  className="h-full bg-gradient-to-r from-[#3B82F6] to-[#6366F1] transition-all duration-75"
                  style={{ width: `${mcqPct}%` }}
                />
                <div
                  className="h-full bg-gradient-to-r from-[#FB923C] to-[#F97316] transition-all duration-75"
                  style={{ width: `${essayPct}%` }}
                />
              </div>

              <input
                type="range"
                min={0}
                max={totalQ}
                step={1}
                value={splitInfo.mcqCount}
                aria-label="Kéo chia tỉ lệ câu trắc nghiệm và tự luận"
                data-testid="ratio-split-range-input"
                onChange={(e) => {
                  const next = computeFormatSplitFromMcqCount(Number(e.target.value), totalQ);
                  setCustomMcqVal(next.mcqCount);
                  setCustomEssayVal(next.essayCount);
                }}
                className="dual-range-thumb absolute inset-0 w-full h-full appearance-none bg-transparent cursor-pointer z-20"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
              <span className="text-[#3B82F6]">Trắc nghiệm: {mcqPct}%</span>
              {splitInfo.format !== 'mcq_and_essay' && (
                <span className="text-indigo-600 font-bold">
                  ⚡ Tự động chuyển sang {splitInfo.format === 'mcq_only' ? '100% Trắc nghiệm' : '100% Tự luận'}
                </span>
              )}
              <span className="text-[#F97316]">Tự luận: {essayPct}%</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              💡 Hoặc gõ vào ô chat: <em>&ldquo;Cho 7 câu trắc nghiệm, 3 câu tự luận&rdquo;</em>
            </span>
            <button
              type="button"
              onClick={() => handleSelectStepOption(submitText, 'format_detail', msg.id)}
              className="px-4 py-2 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] hover:from-[#4F46E5] hover:to-[#2563EB] text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm shadow-indigo-500/20 btn-interactive"
            >
              <Check className="w-4 h-4" />
              <span>{confirmLabel}</span>
            </button>
          </div>
        </div>
      );
    }

    if (msg.customWidget === 'level_distribution_stepper') {
      const currentSum = customL1Count + customL2Count + customL3Count;
      const isSumValid = currentSum === totalQ;
      const safeDenom = Math.max(1, currentSum);
      const l1Pct = Math.round((customL1Count / safeDenom) * 100);
      const l2Pct = Math.round((customL2Count / safeDenom) * 100);
      const l3Pct = Math.max(0, 100 - l1Pct - l2Pct);

      return (
        <div
          data-testid="visual-level-distribution"
          className="mt-3.5 p-4 bg-gradient-to-br from-[#F8FAFF] to-white border border-indigo-200/90 rounded-[20px] shadow-[0_6px_18px_-6px_rgba(99,102,241,0.12)] space-y-3.5 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-[#0F172A] flex items-center gap-1.5">
              <SlidersHorizontal className="w-4 h-4 text-[#6366F1]" />
              <span>Phân bổ số câu theo 3 mức độ (Thông tư 27)</span>
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full font-bold tabular-nums ${
                isSumValid
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              Tổng: {currentSum}/{totalQ} câu
            </span>
          </div>

          {/* Visual Stacked 3-Color Progress Bar (Green #10B981, Blue #3B82F6, Orange #F97316) */}
          <div className="space-y-1">
            <div className="w-full h-3 rounded-full overflow-hidden flex bg-slate-100 p-0.5 gap-0.5">
              <div
                className="h-full bg-[#10B981] rounded-l-full transition-all duration-150"
                style={{ width: `${l1Pct}%` }}
                title={`Mức 1: ${customL1Count} câu (${l1Pct}%)`}
              />
              <div
                className="h-full bg-[#3B82F6] transition-all duration-150"
                style={{ width: `${l2Pct}%` }}
                title={`Mức 2: ${customL2Count} câu (${l2Pct}%)`}
              />
              <div
                className="h-full bg-[#F97316] rounded-r-full transition-all duration-150"
                style={{ width: `${l3Pct}%` }}
                title={`Mức 3: ${customL3Count} câu (${l3Pct}%)`}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-bold tabular-nums px-0.5">
              <span className="text-[#10B981]">Mức 1: {l1Pct}%</span>
              <span className="text-[#3B82F6]">Mức 2: {l2Pct}%</span>
              <span className="text-[#F97316]">Mức 3: {l3Pct}%</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {[
              {
                label: 'Mức 1 (Nhận biết)',
                val: customL1Count,
                setVal: setCustomL1Count,
                color: 'text-[#059669]',
                barColor: 'bg-[#10B981]',
                bgCard: 'bg-[#ECFDF5]/60 border-emerald-200/80'
              },
              {
                label: 'Mức 2 (Kết nối)',
                val: customL2Count,
                setVal: setCustomL2Count,
                color: 'text-[#2563EB]',
                barColor: 'bg-[#3B82F6]',
                bgCard: 'bg-[#EFF6FF]/60 border-blue-200/80'
              },
              {
                label: 'Mức 3 (Vận dụng)',
                val: customL3Count,
                setVal: setCustomL3Count,
                color: 'text-[#EA580C]',
                barColor: 'bg-[#F97316]',
                bgCard: 'bg-[#FFF7ED]/60 border-orange-200/80'
              }
            ].map((item, idx) => (
              <div
                key={idx}
                className={`p-3 border rounded-2xl space-y-2 ${item.bgCard}`}
              >
                <div className="flex items-center justify-between">
                  <span className={`font-bold ${item.color}`}>{item.label}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => item.setVal(Math.max(0, item.val - 1))}
                      className="w-6 h-6 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 font-bold shadow-2xs"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-6 text-center font-extrabold text-sm text-[#0F172A] tabular-nums">
                      {item.val}
                    </span>
                    <button
                      type="button"
                      onClick={() => item.setVal(Math.min(totalQ, item.val + 1))}
                      className="w-6 h-6 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 font-bold shadow-2xs"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <div className="w-full h-1.5 rounded-full bg-white/80 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-150 ${item.barColor}`}
                    style={{ width: `${Math.min(100, Math.round((item.val / totalQ) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {!isSumValid && (
            <p className="text-rose-600 text-[11px] font-medium">
              Tổng số câu 3 mức độ hiện là {currentSum} câu (cần đúng bằng {totalQ} câu).
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              💡 Hoặc gõ vào ô chat: <em>&ldquo;Mức 1 5 câu, mức 2 3 câu, mức 3 2 câu&rdquo;</em>
            </span>
            <button
              type="button"
              disabled={!isSumValid}
              onClick={() =>
                handleSelectStepOption(
                  `Mức 1: ${customL1Count} câu, Mức 2: ${customL2Count} câu, Mức 3: ${customL3Count} câu`,
                  'level_distribution',
                  msg.id
                )
              }
              className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 ${
                isSumValid
                  ? 'bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white shadow-sm shadow-indigo-500/20 btn-interactive'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Check className="w-4 h-4" />
              <span>
                Áp dụng ({customL1Count} - {customL2Count} - {customL3Count} câu)
              </span>
            </button>
          </div>
        </div>
      );
    }

    if (msg.customWidget === 'custom_text_input') {
      return (
        <div className="mt-3.5 p-4 bg-gradient-to-br from-[#F8FAFF] to-white border border-indigo-200/90 rounded-[20px] shadow-[0_6px_18px_-6px_rgba(99,102,241,0.12)] space-y-3 text-xs">
          <label className="font-bold text-[#0F172A] block">
            Nhập yêu cầu bổ sung (VD: ưu tiên bài toán thực tế, thêm hình minh họa, tạo 2 mã đề 101 & 102):
          </label>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={customReqText}
              onChange={(e) => setCustomReqText(e.target.value)}
              placeholder="VD: Ưu tiên bài toán có lời văn gắn với thực tế, có hình học..."
              className="flex-1 px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-[#0F172A] focus:outline-none focus:border-[#6366F1]"
            />
            <button
              type="button"
              onClick={() =>
                handleSelectStepOption(
                  customReqText.trim() || 'Không thêm',
                  'additional_requirements',
                  msg.id
                )
              }
              className="px-4 py-2.5 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-sm shadow-indigo-500/20 btn-interactive shrink-0"
            >
              <Check className="w-4 h-4" />
              <span>Xác nhận yêu cầu</span>
            </button>
          </div>
        </div>
      );
    }

    return null;
  };

  // Shared Next-Gen AI Composer Element (Compliant with Requirements 1, 2, 3)
  const renderComposerBox = () => (
    <div className="w-full max-w-[820px] mx-auto space-y-2">
      {sendError && (
        <div className="px-4 py-2 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{sendError.message}</span>
          </div>
          <button
            type="button"
            onClick={() => handleSendTextMessage(sendError.retryText)}
            className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl text-xs shrink-0 cursor-pointer"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Item 3 & 8: Extracted File Confirmation Preview Card */}
      {pendingFilePreview && (
        <div
          data-testid="pending-file-preview-card"
          className="p-3.5 rounded-2xl bg-indigo-50/90 border border-indigo-200/90 text-xs space-y-2.5 shadow-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-1.5 font-bold text-indigo-950">
                <FileCheck className="w-4 h-4 text-[#6366F1] shrink-0" />
                <span className="truncate">
                  {pendingFilePreview.detectedExamSummary ||
                    `Xác nhận nội dung trích xuất từ "${pendingFilePreview.fileName}"`}
                </span>
              </div>
              <p className="text-slate-700 leading-relaxed">{pendingFilePreview.summary}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingFilePreview(null);
                setAttachedFile(null);
              }}
              className="p-1 text-slate-400 hover:text-rose-600 rounded-lg"
              title="Hủy tệp đính kèm"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {pendingFilePreview.confidenceSummary && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-semibold">
                Chắc chắn: {pendingFilePreview.confidenceSummary['Chắc chắn']}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-semibold">
                Cần kiểm tra: {pendingFilePreview.confidenceSummary['Cần kiểm tra']}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-semibold">
                Không đọc được: {pendingFilePreview.confidenceSummary['Không đọc được']}
              </span>
            </div>
          )}

          {(pendingFilePreview.unreadableWarning ||
            (pendingFilePreview.numberingDiagnostics?.warnings?.length ?? 0) > 0) && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] space-y-1">
              {pendingFilePreview.unreadableWarning && (
                <p className="font-medium">{pendingFilePreview.unreadableWarning}</p>
              )}
              {pendingFilePreview.numberingDiagnostics?.warnings?.map((w, idx) => (
                <p key={idx} className="font-medium">
                  • {w}
                </p>
              ))}
            </div>
          )}

          <div className="p-2.5 rounded-xl bg-white/90 border border-indigo-100 max-h-24 overflow-y-auto text-[11px] text-slate-600 font-mono whitespace-pre-wrap">
            {pendingFilePreview.extractedText.slice(0, 380)}
            {pendingFilePreview.extractedText.length > 380 ? '...' : ''}
          </div>
          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => {
                setPendingFilePreview(null);
                setAttachedFile(null);
              }}
              className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 font-semibold text-xs cursor-pointer"
            >
              Hủy bỏ
            </button>
            <button
              type="button"
              onClick={handleConfirmApplyFilePreview}
              className="px-3.5 py-1.5 rounded-xl bg-[#6366F1] hover:bg-[#4F46E5] text-white font-bold text-xs flex items-center gap-1 shadow-xs cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Xác nhận nhập</span>
            </button>
          </div>
        </div>
      )}

      {/* Attached file status chip (Requirement 2) */}
      {attachedFile && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-blue-50/90 border border-blue-200 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Paperclip className="w-4 h-4 text-[#2563EB] shrink-0" />
            <span className="font-semibold text-slate-800 truncate max-w-[200px] sm:max-w-md">
              {attachedFile.name}
            </span>
            <span className="text-[11px] text-slate-500 shrink-0">({attachedFile.sizeFormatted})</span>
            {attachedFile.status === 'reading' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-blue-600 font-medium">
                <RefreshCw className="w-3 h-3 animate-spin" /> Đang đọc tệp...
              </span>
            )}
            {attachedFile.status === 'ready' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold bg-emerald-100/70 px-1.5 py-0.5 rounded-md">
                <Check className="w-3 h-3 text-emerald-600" /> Sẵn sàng
              </span>
            )}
            {attachedFile.status === 'error' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-rose-600 font-medium">
                <AlertCircle className="w-3 h-3" /> {attachedFile.errorMessage || 'Lỗi đọc tệp'}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setAttachedFile(null);
              setPendingFilePreview(null);
            }}
            className="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
            title="Gỡ tệp đính kèm"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {customPromptHint && !isHomeState && (
        <div className="px-3.5 py-1.5 rounded-xl bg-indigo-50/90 border border-indigo-200/80 text-[11px] font-semibold text-[#4F46E5] flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#6366F1] shrink-0" />
            <span>{customPromptHint}</span>
          </span>
          <button
            type="button"
            onClick={() => setCustomPromptHint(null)}
            className="text-slate-400 hover:text-slate-600 text-[10px] cursor-pointer"
          >
            Ẩn
          </button>
        </div>
      )}

      {voiceTranscriptNotice && (
        <div className="px-3.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5 text-emerald-600 shrink-0 animate-pulse" />
            <span>{voiceTranscriptNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setVoiceTranscriptNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 text-[10px] font-bold cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Hidden file input for single attachment button */}
      <input
        ref={fileInputRef}
        type="file"
        accept={fileInputAccept}
        className="hidden"
        onChange={handleAttachFileSelected}
      />

      {/* Main Composer Box */}
      <div className="chat-composer flex items-end gap-1.5 sm:gap-2 bg-white border border-indigo-100 hover:border-indigo-200 focus-within:border-[#6366F1] rounded-[22px] p-2 sm:p-2.5 shadow-[0_10px_25px_-5px_rgba(99,102,241,0.08)] transition-all duration-200">
        {/* Left: Compact 3-Option Attachment Menu Button */}
        <div ref={attachMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              if (!isAuthenticated && !isGuest) {
                onOpenAuth?.();
                return;
              }
              setIsAttachMenuOpen((prev) => !prev);
            }}
            title="Chọn loại tài liệu cần đính kèm"
            aria-label="Đính kèm"
            aria-expanded={isAttachMenuOpen}
            className="h-9 px-2 sm:px-2.5 rounded-xl text-slate-600 hover:text-[#6366F1] hover:bg-indigo-50/80 flex items-center gap-1 text-xs font-semibold shrink-0 transition-all cursor-pointer"
          >
            <Paperclip className="w-4 h-4 text-[#6366F1]" />
            <span className="hidden sm:inline">Đính kèm</span>
          </button>

          {isAttachMenuOpen && (
            <div
              data-testid="attach-kind-menu"
              className="absolute bottom-full left-0 mb-2 w-64 bg-white border border-indigo-100 rounded-2xl shadow-xl p-1.5 z-40 space-y-1 text-xs"
            >
              <button
                type="button"
                onClick={() => triggerAttachForKind('matrix')}
                className="w-full px-3 py-2 rounded-xl text-left font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#4F46E5] flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Table className="w-4 h-4 text-[#6366F1] shrink-0" />
                  <span>Đính kèm ma trận</span>
                </span>
                <span className="text-[10px] text-slate-400 font-medium">.xlsx / .docx</span>
              </button>
              <button
                type="button"
                onClick={() => triggerAttachForKind('specification')}
                className="w-full px-3 py-2 rounded-xl text-left font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#4F46E5] flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-[#6366F1] shrink-0" />
                  <span>Đính kèm bảng đặc tả</span>
                </span>
                <span className="text-[10px] text-slate-400 font-medium">.xlsx / .docx</span>
              </button>
              <button
                type="button"
                onClick={() => triggerAttachForKind('question_bank')}
                className="w-full px-3 py-2 rounded-xl text-left font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#4F46E5] flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#6366F1] shrink-0" />
                  <span>Đính kèm ngân hàng câu hỏi</span>
                </span>
                <span className="text-[10px] text-slate-400 font-medium">.xlsx / .csv</span>
              </button>
            </div>
          )}
        </div>

        {/* Center: Auto-expanding Textarea */}
        <textarea
          ref={textareaRef}
          rows={1}
          value={inputMessage}
          onChange={(e) => {
            setInputMessage(e.target.value);
            e.currentTarget.style.height = 'auto';
            e.currentTarget.style.height = `${Math.min(144, Math.max(38, e.currentTarget.scrollHeight))}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleSendTextMessage();
            }
          }}
          placeholder="Nhập yêu cầu tạo đề Toán 4"
          aria-label="Nhập yêu cầu tạo đề"
          className="chat-composer-input w-full flex-1 min-h-[38px] max-h-36 overflow-y-auto bg-transparent border-0 resize-none text-[13px] sm:text-[14px] text-[#0F172A] focus:outline-none placeholder-slate-400 px-2 py-1.5 leading-relaxed"
        />

        {/* Right: ONLY Voice Mic and Send Button (Requirement 2 & 3) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleVoiceInput}
            title={
              isListeningVoice
                ? 'Đang nghe... Bấm để dừng nhận diện giọng nói'
                : 'Nhập yêu cầu bằng giọng nói tiếng Việt'
            }
            aria-label="Nhập bằng giọng nói"
            className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 transition-all cursor-pointer ${
              isListeningVoice
                ? 'bg-rose-600 text-white shadow-md shadow-rose-500/30 animate-pulse'
                : 'bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-[#6366F1]'
            }`}
          >
            {isListeningVoice ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => handleSendTextMessage()}
            disabled={(!inputMessage.trim() && !attachedFile?.extractedText) || isThinking}
            aria-label="Gửi yêu cầu"
            title="Gửi yêu cầu (Enter)"
            className={`group h-9 w-9 rounded-xl flex items-center justify-center shrink-0 transition-all duration-200 cursor-pointer ${
              (inputMessage.trim() || attachedFile?.extractedText) && !isThinking
                ? 'bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white shadow-md shadow-indigo-500/25 active:scale-95'
                : 'bg-slate-100 text-slate-400 cursor-not-allowed'
            }`}
          >
            {isThinking ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="flex-1 flex flex-col h-full bg-[#FBFCFF] overflow-hidden relative"
      style={keyboardOffsetBottom > 0 ? { paddingBottom: `${keyboardOffsetBottom}px` } : undefined}
    >
      {/* Subtle Step Progress Pill Strip (Compact 28px, shown only when in conversation) */}
      {!isHomeState && (
        <div className="shrink-0 px-4 py-1.5 bg-white/70 backdrop-blur-xs border-b border-indigo-50 flex items-center justify-between text-xs text-slate-500 z-10">
          <div className="flex items-center gap-1.5 font-medium">
            <span className="text-[#6366F1] font-bold">Toán 4</span>
            <span>•</span>
            <span className="text-slate-700">
              {currentConfig.examType === 'mid_term' ? 'Giữa' : 'Cuối'} {currentConfig.semester}
            </span>
            <span>•</span>
            <span>Bài {currentConfig.startLessonId || 1}–{currentConfig.endLessonId || 17}</span>
          </div>
          <div className="flex items-center gap-1 text-[11px]">
            {COMPACT_STAGES.map((st, idx) => {
              const isDone = Math.max(...st.matchStages) < activeStage || (st.id === 'exam' && hasCompletedExam);
              const isCurr = st.matchStages.includes(activeStage);
              return (
                <React.Fragment key={st.id}>
                  <span className={`px-2 py-0.5 rounded-full font-semibold ${isDone ? 'text-emerald-700 bg-emerald-50' : isCurr ? 'text-[#6366F1] bg-indigo-50' : 'text-slate-400'}`}>
                    {st.label}
                  </span>
                  {idx < COMPACT_STAGES.length - 1 && <span className="text-slate-300">›</span>}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. Main Conversation / Home Workspace */}
      <main
        ref={feedContainerRef}
        onScroll={handleFeedScroll}
        aria-label="Không gian làm việc cùng Trợ lý tạo đề Toán 4"
        className={`flex-1 overflow-y-auto px-3 sm:px-6 ${
          isHomeState ? 'flex flex-col py-2 sm:py-4' : 'py-4 sm:py-6 space-y-5'
        }`}
      >
        {/* Home Hero + 4 Period Cards */}
        <AnimatePresence mode="wait">
          {isHomeState && (
            <MascotWelcomeHero
              key="aurora-welcome-home"
              onSelectQuickTemplate={handleSelectQuickTemplate}
              onOpenLibrary={() => {
                if (!isAuthenticated) {
                  onOpenAuth?.(isGuest ? 'thư viện đề đã lưu trên Google' : undefined);
                  return;
                }
                setActiveView('library');
              }}
              isCompact={false}
              robotState={robotState}
            />
          )}
        </AnimatePresence>

        {/* Active Conversation Thread */}
        {!isHomeState && (
          <div className="chat-thread max-w-5xl mx-auto space-y-5 pb-6">
            {visibleMessages.map((msg) => {
              const isAssistant = msg.sender === 'assistant';
              const isCurrentlyTyping = isAssistant && typingMessageId === msg.id;
              const displayContent = isCurrentlyTyping ? typewriterText : msg.content;
              const isLastMessage = msg.id === messages[messages.length - 1]?.id;
              const isHistorical = initialMessageIds.has(msg.id);
              const isQuickReplyExpanded = expandedQuickReplyMsgIds.has(msg.id);
              const isConfirmedConfig =
                msg.configSummary &&
                (currentStep === 'matrix_draft' ||
                  currentStep === 'exam_completed' ||
                  !isLastMessage);

              return (
                <motion.div
                  key={msg.id}
                  initial={
                    isHistorical
                      ? false
                      : isAssistant
                      ? { opacity: 0, y: 8 }
                      : { opacity: 0, x: 8 }
                  }
                  animate={{ opacity: 1, y: 0, x: 0 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-3.5"
                >
                  {/* Row 1: Chat Message */}
                  <div className={`flex gap-3 ${isAssistant ? 'justify-start' : 'justify-end'}`}>
                    {isAssistant && (
                      <AIAvatar
                        size="md"
                        animated={isLastMessage}
                        robotState={
                          isCurrentlyTyping
                            ? 'responding'
                            : isLastMessage && msg.step === 'exam_completed'
                            ? 'completed'
                            : 'idle'
                        }
                        className="mt-0.5"
                      />
                    )}

                    <div
                      className={`chat-bubble min-w-0 w-fit max-w-[94%] sm:max-w-[84%] lg:max-w-[78%] rounded-[20px] px-4 py-3.5 text-[14px] sm:text-[15px] leading-relaxed transition-all ${
                        isAssistant
                          ? 'bg-white border border-indigo-100/90 text-[#0F172A] shadow-[0_6px_18px_-6px_rgba(15,23,42,0.05),0_2px_6px_-1px_rgba(99,102,241,0.04)]'
                          : 'bg-gradient-to-r from-[#6366F1] to-[#4F46E5] text-white shadow-md shadow-indigo-500/18'
                      }`}
                    >
                      <div className="space-y-2">
                        <MarkdownRenderer content={displayContent} />
                        {isCurrentlyTyping && (
                          <span
                            aria-hidden="true"
                            className="inline-block w-1.5 h-4 ml-1 bg-[#6155EE] animate-pulse align-middle rounded-xs"
                          />
                        )}
                      </div>

                      {/* Skip Typewriter + Read Aloud TTS Button */}
                      <div className="mt-2 flex items-center justify-between gap-2">
                        {isAssistant && displayContent && (
                          <button
                            type="button"
                            onClick={() => handleToggleReadAloud(msg.id, displayContent)}
                            title={
                              speakingMessageId === msg.id
                                ? 'Dừng đọc giọng nói'
                                : 'Nghe Trợ lý đọc nội dung phản hồi'
                            }
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg transition-colors ${
                              speakingMessageId === msg.id
                                ? 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                                : 'bg-slate-100/80 text-slate-600 hover:bg-indigo-50 hover:text-[#6366F1]'
                            }`}
                          >
                            {speakingMessageId === msg.id ? (
                              <>
                                <Square className="w-3 h-3 fill-current" />
                                <span>Dừng đọc</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3.5 h-3.5" />
                                <span>Nghe</span>
                              </>
                            )}
                          </button>
                        )}
                        {isCurrentlyTyping && (
                          <button
                            type="button"
                            onClick={handleSkipTypewriter}
                            className="inline-flex items-center gap-1 text-xs text-[#6155EE] hover:text-[#5044E0] font-semibold px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 transition-colors ml-auto"
                          >
                            <FastForward className="w-3.5 h-3.5" /> Hiển thị toàn bộ
                          </button>
                        )}
                      </div>

                      {/* Custom Interactive Widgets (Lesson Range Picker, Number Input, Format Stepper, Level Stepper) */}
                      {!isCurrentlyTyping && isLastMessage && renderCustomWidget(msg)}

                      {/* Visual Exam Config Summary Card (Compact once confirmed unless expanded) */}
                      {msg.configSummary && !msg.interactiveMatrix && !isCurrentlyTyping && (
                        isConfirmedConfig && !expandedConfigMsgIds.has(msg.id) ? (
                          <div className="mt-3 p-3 bg-[#F8F9FD] border border-slate-200/90 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2 text-slate-700">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Đã xác nhận
                              </span>
                              <span className="font-semibold text-[#0F172A]">
                                {msg.configSummary.semester || 'HK1'} • Bài {msg.configSummary.startLessonId || 1}–{msg.configSummary.endLessonId || 17} • {(msg.configSummary.mcqCount ?? 6) + (msg.configSummary.essayCount ?? 4)} câu ({msg.configSummary.durationMinutes || 40}p)
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedConfigMsgIds((prev) => {
                                  const next = new Set(prev);
                                  next.add(msg.id);
                                  return next;
                                })
                              }
                              className="text-[#6155EE] hover:underline font-semibold text-xs flex items-center gap-1 shrink-0"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Chỉnh sửa cấu hình</span>
                            </button>
                          </div>
                        ) : (
                          <div className="mt-3.5 p-4 bg-[#F8F9FD] border border-slate-200/90 rounded-[18px] space-y-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/70">
                              <div className="flex items-center gap-2 font-bold text-[#0F172A] text-sm">
                                <div className="w-7 h-7 rounded-lg bg-[#6155EE] text-white flex items-center justify-center">
                                  <ClipboardList className="w-4 h-4" />
                                </div>
                                <span>Tóm tắt cấu hình đề</span>
                              </div>

                              <div className="flex items-center gap-2">
                                {isConfirmedConfig ? (
                                  <>
                                    <StatusBadge
                                      variant="success"
                                      icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                                    >
                                      Đã xác nhận
                                    </StatusBadge>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedConfigMsgIds((prev) => {
                                          const next = new Set(prev);
                                          next.delete(msg.id);
                                          return next;
                                        })
                                      }
                                      className="text-slate-500 hover:text-slate-800 text-[11px] font-semibold"
                                    >
                                      Thu gọn
                                    </button>
                                  </>
                                ) : (
                                  <StatusBadge variant="info" pulse>
                                    Chờ xác nhận
                                  </StatusBadge>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                              <div className="p-2.5 bg-white rounded-xl border border-slate-200/70 flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2">
                                  <Calendar className="w-4 h-4 text-[#6155EE] shrink-0 mt-0.5" />
                                  <div>
                                    <span className="text-[11px] text-slate-500 block">Kì kiểm tra</span>
                                    <strong className="text-[#0F172A] text-xs">
                                      {msg.configSummary.semester || 'HK1'} •{' '}
                                      {msg.configSummary.examType === 'mid_term'
                                        ? 'Giữa kì'
                                        : msg.configSummary.examType === 'final_term'
                                        ? 'Cuối kì'
                                        : 'Định kì'}
                                    </strong>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRewindToField('exam_type')}
                                  className="text-[11px] text-[#6155EE] hover:underline font-semibold shrink-0"
                                >
                                  Sửa
                                </button>
                              </div>

                              <div className="p-2.5 bg-white rounded-xl border border-slate-200/70 flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2">
                                  <Clock className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                                  <div>
                                    <span className="text-[11px] text-slate-500 block">Thời gian & Điểm</span>
                                    <strong className="text-[#0F172A] text-xs tabular-nums">
                                      {msg.configSummary.durationMinutes || 40} phút •{' '}
                                      {formatVietnameseDecimal(msg.configSummary.totalPoints || 10)}đ
                                    </strong>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRewindToField('duration')}
                                  className="text-[11px] text-[#6155EE] hover:underline font-semibold shrink-0"
                                >
                                  Sửa
                                </button>
                              </div>

                              <div className="p-2.5 bg-white rounded-xl border border-slate-200/70 flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2">
                                  <Layers className="w-4 h-4 text-[#8B5CF6] shrink-0 mt-0.5" />
                                  <div>
                                    <span className="text-[11px] text-slate-500 block">Cấu trúc câu</span>
                                    <strong className="text-[#0F172A] text-xs tabular-nums">
                                      {(msg.configSummary.mcqCount ?? 6) +
                                        (msg.configSummary.essayCount ?? 4)}{' '}
                                      câu ({msg.configSummary.mcqCount ?? 6} TN +{' '}
                                      {msg.configSummary.essayCount ?? 4} TL)
                                    </strong>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRewindToField('question_count')}
                                  className="text-[11px] text-[#6155EE] hover:underline font-semibold shrink-0"
                                >
                                  Sửa
                                </button>
                              </div>

                              <div className="p-2.5 bg-white rounded-xl border border-slate-200/70 flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2">
                                  <BookOpen className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />
                                  <div>
                                    <span className="text-[11px] text-slate-500 block">Phạm vi bài học</span>
                                    <strong className="text-[#0F172A] text-xs">
                                      Bài {msg.configSummary.startLessonId || 1} – Bài{' '}
                                      {msg.configSummary.endLessonId || 17}
                                    </strong>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRewindToField('learning_scope')}
                                  className="text-[11px] text-[#6155EE] hover:underline font-semibold shrink-0"
                                >
                                  Sửa
                                </button>
                              </div>

                              <div className="p-2.5 bg-white rounded-xl border border-slate-200/70 flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2">
                                  <Sparkles className="w-4 h-4 text-[#F9734D] shrink-0 mt-0.5" />
                                  <div>
                                    <span className="text-[11px] text-slate-500 block">Tỉ lệ 3 mức</span>
                                    <strong className="text-[#0F172A] text-xs tabular-nums">
                                      {msg.configSummary.levelDistribution?.level1 ?? 40}% •{' '}
                                      {msg.configSummary.levelDistribution?.level2 ?? 40}% •{' '}
                                      {msg.configSummary.levelDistribution?.level3 ?? 20}%
                                    </strong>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRewindToField('level_distribution')}
                                  className="text-[11px] text-[#6155EE] hover:underline font-semibold shrink-0"
                                >
                                  Sửa
                                </button>
                              </div>

                              <div className="p-2.5 bg-white rounded-xl border border-slate-200/70 flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2">
                                  <FileText className="w-4 h-4 text-[#6155EE] shrink-0 mt-0.5" />
                                  <div>
                                    <span className="text-[11px] text-slate-500 block">Yêu cầu thêm</span>
                                    <strong className="text-[#0F172A] text-xs">
                                      {msg.configSummary.additionalRequirements || 'Không thêm'}
                                    </strong>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRewindToField('additional_requirements')}
                                  className="text-[11px] text-[#6155EE] hover:underline font-semibold shrink-0"
                                >
                                  Sửa
                                </button>
                              </div>
                            </div>

                            {currentStep === 'config_confirmation' && isLastMessage && (
                              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSelectStepOption('Xác nhận cấu hình & Lập ma trận đề')
                                  }
                                  className="flex-1 min-w-0 py-2.5 px-4 bg-[#6155EE] hover:bg-[#5044E0] text-white rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm shadow-[#6155EE]/20 btn-interactive"
                                >
                                  <Table className="w-4 h-4" />
                                  <span>Xác nhận cấu hình & Lập ma trận đề</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSelectStepOption('Chỉnh sửa thông tin cấu hình')
                                  }
                                  className="py-2.5 px-4 bg-white border border-slate-200 text-slate-700 hover:border-[#6155EE] hover:text-[#6155EE] rounded-xl font-semibold text-xs sm:text-sm flex items-center gap-1.5 btn-interactive"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Chỉnh sửa</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      )}

                      {/* Exam Completed Result Card with 3 Distinct Tab Navigation Actions + New Variation */}
                      {msg.step === 'exam_completed' && !isCurrentlyTyping && !msg.id.startsWith('assistant-social') && (
                        <div className="mt-3.5 p-4 bg-emerald-50/70 border border-emerald-200 rounded-[18px] space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-emerald-800 font-bold text-sm flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                              Bản nháp đề kiểm tra đã sẵn sàng
                            </span>
                            <StatusBadge variant="success">
                              {activeExam?.workflowStatus || 'Chờ rà soát'}
                            </StatusBadge>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <button
                              type="button"
                              onClick={() => openExamDetailTab('student_exam', activeExam || undefined)}
                              className="py-2 px-3 bg-[#10B981] hover:bg-[#059669] text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-xs btn-interactive"
                            >
                              <FileText className="w-3.5 h-3.5" /> Xem đề
                            </button>
                            <button
                              type="button"
                              onClick={() => openExamDetailTab('matrix', activeExam || undefined)}
                              className="py-2 px-3 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 btn-interactive"
                            >
                              <Table className="w-3.5 h-3.5" /> Xem ma trận
                            </button>
                            <button
                              type="button"
                              onClick={() => openExamDetailTab('rubric', activeExam || undefined)}
                              className="py-2 px-3 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 btn-interactive"
                            >
                              <CheckSquare className="w-3.5 h-3.5" /> Xem đáp án
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (latestApprovedMatrix) {
                                  handleApproveMatrixAndGenerateExam(latestApprovedMatrix, {
                                    isNewVariation: true
                                  });
                                }
                              }}
                              className="py-2 px-3 bg-white hover:bg-indigo-50 text-[#6155EE] border border-indigo-200 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 btn-interactive"
                            >
                              <RefreshCw className="w-3.5 h-3.5" /> Tạo phiên bản khác
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Quick Reply Chips: Active vs Collapsed Past Answers */}
                      {msg.quickReplies && msg.quickReplies.length > 0 && !isCurrentlyTyping && (
                        <div className="mt-3.5 pt-3 border-t border-slate-100">
                          {!isLastMessage && !isQuickReplyExpanded ? (
                            <div className="flex items-center justify-between gap-3 text-xs">
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#6155EE]/10 text-[#6155EE] font-semibold">
                                <Check className="w-3.5 h-3.5" />
                                <span>{msg.selectedReply || 'Đã chọn'}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRewindToField(msg.fieldKey, msg.step)}
                                className="text-slate-500 hover:text-[#6155EE] font-semibold text-xs transition-colors flex items-center gap-1"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Đổi lựa chọn</span>
                              </button>
                            </div>
                          ) : msg.step === 'exam_type' ? (
                            <div className="grid grid-cols-2 gap-2.5">
                              {EXAM_PERIOD_CARDS.map((card) => {
                                const IconComp = card.icon;
                                return (
                                  <button
                                    key={card.key}
                                    type="button"
                                    onClick={() =>
                                      handleSelectStepOption(card.title, 'exam_type', msg.id)
                                    }
                                    className="group p-3 rounded-[16px] border border-slate-200 hover:border-[#6155EE] bg-white text-left flex items-center gap-2.5 card-interactive"
                                  >
                                    <div
                                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${card.iconBgClass}`}
                                    >
                                      <IconComp className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="font-bold text-[#0F172A] text-xs sm:text-sm truncate">
                                        {card.shortTitle}
                                      </p>
                                      <p className="text-[11px] text-slate-500 truncate">
                                        {card.badge}
                                      </p>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <div className="flex flex-wrap gap-2">
                                {msg.quickReplies.map((reply, idx) => {
                                  const isSelected = msg.selectedReply === reply;
                                  return (
                                    <button
                                      key={idx}
                                      type="button"
                                      onClick={() =>
                                        handleSelectStepOption(reply, msg.step, msg.id)
                                      }
                                      className={`min-h-[40px] px-3.5 py-2 rounded-[14px] text-xs sm:text-[13px] font-semibold transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-[#6155EE]/25 flex items-center gap-1.5 border ${
                                        isSelected
                                          ? 'bg-[#6155EE] text-white border-[#6155EE] shadow-xs'
                                          : 'bg-[#F8F9FD] hover:bg-[#6155EE]/8 text-[#0F172A] hover:text-[#6155EE] border-slate-200/90 hover:border-[#6155EE]'
                                      }`}
                                    >
                                      {isSelected && <Check className="w-3.5 h-3.5" />}
                                      <span>{reply}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Row 2: Matrix Focus Workspace */}
                  {Array.isArray(msg.interactiveMatrix) && msg.interactiveMatrix.length > 0 && !isCurrentlyTyping && (
                    <div className="w-full pt-1">
                      <InteractiveMatrixCard
                        initialMatrix={msg.interactiveMatrix}
                        config={currentConfig}
                        isApproved={msg.matrixApproved}
                        isOldVersion={msg.id !== latestMatrixMessageId}
                        isGeneratingExam={isThinking && currentStep === 'matrix_draft'}
                        verificationStatus={msg.matrixVerificationStatus}
                        verificationNote={msg.matrixVerificationNote}
                        onVerificationStatusChange={(status, note) => {
                          setMessages((prev) =>
                            prev.map((item) =>
                              item.id === msg.id
                                ? {
                                    ...item,
                                    matrixVerificationStatus: status,
                                    matrixVerificationNote: note
                                  }
                                : item
                            )
                          );
                        }}
                        onReverifyWithV6={async (currentRows) => {
                          const plan = await requestV6Plan(currentConfig, await getIdToken(), {
                            matrix: currentRows,
                            repairDraft: true,
                            historyExams: recentExamHistory([
                              ...allExams,
                              ...(activeExam ? [activeExam] : [])
                            ]).map(compactExamHistory)
                          });
                          const verifiedMatrix =
                            plan.matrix && plan.matrix.length > 0 ? plan.matrix : currentRows;
                          const syncedConfig = {
                            ...normalizeExamConfig(plan.config, currentConfig),
                            approvedMatrixHash: undefined,
                            approvedMatrixVersion: undefined,
                            approvedAt: undefined,
                            approvedByUid: undefined
                          };
                          setCurrentConfig(syncedConfig);
                          const updatedMsgs = messages.map((item) =>
                            item.id === msg.id
                              ? {
                                  ...item,
                                  interactiveMatrix: verifiedMatrix,
                                  matrixApproved: false,
                                  matrixVerificationStatus: 'v6_verified' as const,
                                  matrixVerificationNote: undefined,
                                  content:
                                    'Đã kết nối và kiểm tra bảng ma trận, bảng đặc tả bằng ngân hàng V6. Thầy/Cô xem lại trước khi phê duyệt.'
                                }
                              : item
                          );
                          setMessages(updatedMsgs);
                          void persistConversationTurn(
                            syncedConfig,
                            'matrix_draft',
                            updatedMsgs,
                            verifiedMatrix
                          );
                        }}
                        onMatrixChange={(updatedMatrix) => {
                          setMessages((prev) =>
                            prev.map((item) =>
                              item.id === msg.id
                                ? {
                                    ...item,
                                    interactiveMatrix: updatedMatrix,
                                    matrixApproved: false
                                  }
                                : item
                            )
                          );
                        }}
                        onMatrixModified={() => {
                          setMessages((prev) =>
                            prev.map((item) =>
                              item.id === msg.id ? { ...item, matrixApproved: false } : item
                            )
                          );
                        }}
                        onApproveMatrix={(matrix) =>
                          handleApproveMatrixAndGenerateExam(matrix, { useSampleData: false })
                        }
                        onRequestAiAdjustment={handleRequestAiAdjustment}
                      />
                    </div>
                  )}
                </motion.div>
              );
            })}

            {/* Thinking Indicator */}
            {isThinking && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex gap-3 justify-start items-start"
              >
                <AIAvatar size="md" animated={true} isThinking={true} robotState="thinking" />
                <div className="px-4 py-3.5 bg-white border border-indigo-100/90 rounded-[20px] shadow-xs space-y-1.5">
                  <div className="flex items-center gap-2.5 text-xs font-bold text-[#6366F1]">
                    <span className="flex gap-1" aria-hidden="true">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1] animate-bounce" />
                      <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] animate-bounce [animation-delay:0.2s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-bounce [animation-delay:0.4s]" />
                    </span>
                    <span>{progressState || 'Đang xử lý...'}</span>
                  </div>
                </div>
              </motion.div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}
      </main>

      {/* Floating "Xuống tin nhắn mới" Button positioned on right so it never overlaps matrix table */}
      <AnimatePresence>
        {!isNearBottom && !isHomeState && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            onClick={() => scrollToBottom(true)}
            className="absolute bottom-24 right-6 z-30 px-3.5 py-2 rounded-full bg-[#6366F1] text-white text-xs font-semibold shadow-lg shadow-indigo-500/25 flex items-center gap-1.5 hover:bg-[#4F46E5] btn-interactive"
          >
            <ArrowDown className="w-3.5 h-3.5 text-white" />
            <span>Xuống tin nhắn mới</span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* 3. Sticky Bottom Composer (Always pinned to bottom, never scrolls away) */}
      <footer className="sticky bottom-0 shrink-0 z-20 bg-white/95 backdrop-blur-md border-t border-slate-100/90 px-3 sm:px-6 py-2.5">
        {renderComposerBox()}
      </footer>

      {/* Feature II.12 & II.13 Modal: Nhập Kế hoạch dạy học & Nhập Đề từ Word/PDF */}
      <AnimatePresence>
        {showImportToolsModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="w-full max-w-2xl bg-white rounded-3xl border border-indigo-100 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
            >
              <div className="px-6 py-4 bg-gradient-to-r from-[#EEF4FF] to-[#F8FAFF] border-b border-indigo-100 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                      Nhập dữ liệu dạy học & Đề kiểm tra có sẵn
                    </h3>
                    <p className="text-xs text-slate-500">
                      Tự động phân tích bài đã học hoặc chuyển đề Word/PDF sang trình chỉnh sửa A4
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowImportToolsModal(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-white transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 pt-3 border-b border-slate-100 flex gap-2 bg-slate-50/60">
                <button
                  type="button"
                  onClick={() => setImportToolTab('teaching_plan')}
                  className={`px-4 py-2 rounded-t-xl text-xs font-bold border-b-2 transition-all ${
                    importToolTab === 'teaching_plan'
                      ? 'border-[#6366F1] text-[#6366F1] bg-white'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  1. Nhập Kế hoạch dạy học (Xác định phạm vi bài)
                </button>
                <button
                  type="button"
                  onClick={() => setImportToolTab('exam_text')}
                  className={`px-4 py-2 rounded-t-xl text-xs font-bold border-b-2 transition-all ${
                    importToolTab === 'exam_text'
                      ? 'border-[#6366F1] text-[#6366F1] bg-white'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  2. Nhập Đề từ Word / PDF (Tách câu hỏi & Đáp án)
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-4 flex-1 text-xs">
                {importToolTab === 'teaching_plan' ? (
                  <>
                    <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-100 text-slate-700 space-y-1">
                      <p className="font-bold text-indigo-950">
                        Hướng dẫn nhập Kế hoạch dạy học (PPCT Toán 4):
                      </p>
                      <p>
                        Dán nội dung kế hoạch dạy học của trường (VD: &ldquo;Tuần 9: Bài 17 Yến, tạ, tấn&rdquo; hoặc danh sách các bài đã dạy). Hệ thống sẽ đối chiếu với 73 bài học Chương trình Toán 4 – GDPT 2018 và tự động giới hạn phạm vi ra đề.
                      </p>
                    </div>
                    <textarea
                      rows={7}
                      value={teachingPlanInput}
                      onChange={(e) => setTeachingPlanInput(e.target.value)}
                      placeholder="VD: Đã dạy xong Tuần 9 (từ Bài 1: Ôn tập các số đến 100 000 đến Bài 17: Yến, tạ, tấn)..."
                      className="w-full p-3.5 rounded-2xl border border-slate-200 focus:border-[#6366F1] focus:outline-none text-xs sm:text-sm text-slate-800 leading-relaxed"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setTeachingPlanInput(
                            'Kế hoạch dạy học Toán 4 - Tuần 1 đến Tuần 9: Đã hoàn thành từ Bài 1 (Ôn tập các số đến 100 000) đến Bài 17 (Yến, tạ, tấn).'
                          )
                        }
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-[#6366F1] font-semibold"
                      >
                        Dùng mẫu PPCT Tuần 9 (Bài 1–17)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setTeachingPlanInput(
                            'Kế hoạch dạy học Học kì 1 (Tuần 18): Đã học từ Bài 1 đến hết Bài 37 (Ôn tập chung cuối HK1).'
                          )
                        }
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-[#6366F1] font-semibold"
                      >
                        Dùng mẫu PPCT Tuần 18 (Bài 1–37)
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-slate-700 space-y-1">
                      <p className="font-bold text-emerald-950">
                        Hướng dẫn nhập Đề kiểm tra có sẵn từ Word/PDF:
                      </p>
                      <p>
                        Sao chép toàn bộ nội dung đề kiểm tra từ file Word/PDF và dán vào bên dưới. Hệ thống sẽ tự động tách từng câu trắc nghiệm (A, B, C, D) và tự luận để Thầy/Cô chỉnh sửa, thẩm định AI hoặc xuất file chuẩn.
                      </p>
                    </div>
                    <textarea
                      rows={8}
                      value={importedExamInput}
                      onChange={(e) => setImportedExamInput(e.target.value)}
                      placeholder={`Câu 1 (0,5 điểm): Số gồm 5 trăm nghìn, 3 nghìn và 8 đơn vị viết là:\nA. 503 008   B. 530 008   C. 500 308   D. 503 080\nĐáp án: A\n\nCâu 2 (2 điểm): Một cửa hàng ngày đầu bán được 120 kg gạo, ngày thứ hai bán được nhiều hơn ngày đầu 30 kg gạo. Hỏi cả hai ngày cửa hàng bán được bao nhiêu ki-lô-gam gạo?`}
                      className="w-full p-3.5 rounded-2xl border border-slate-200 focus:border-[#6366F1] focus:outline-none text-xs sm:text-sm text-slate-800 leading-relaxed font-mono"
                    />
                  </>
                )}
              </div>

              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200/80 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowImportToolsModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 font-semibold text-xs hover:bg-slate-100"
                >
                  Đóng
                </button>
                {importToolTab === 'teaching_plan' ? (
                  <button
                    type="button"
                    onClick={handleApplyTeachingPlanScope}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold text-xs shadow-sm flex items-center gap-1.5"
                  >
                    <Check className="w-4 h-4" />
                    <span>Áp dụng phạm vi bài đã học</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleImportExamFromText}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm flex items-center gap-1.5"
                  >
                    <FileCheck className="w-4 h-4" />
                    <span>Tách câu hỏi & Mở trình chỉnh sửa đề</span>
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Feature II.23 Modal: Tạo bộ đề luyện tập (3–5 đề khác nhau) */}
      <AnimatePresence>
        {showPracticePackModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="w-full max-w-lg bg-white rounded-3xl border border-indigo-100 shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-4 bg-gradient-to-r from-amber-50 to-indigo-50/60 border-b border-indigo-100 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center">
                    <FolderPlus className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                      Tạo bộ đề luyện tập Toán 4
                    </h3>
                    <p className="text-xs text-slate-500">
                      Tạo nhiều bản đề được kiểm tra chống trùng; Thầy/Cô vẫn cần thẩm định nội dung.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPracticePackModal(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4 text-xs">
                <div>
                  <label className="font-bold text-slate-800 block mb-2">
                    Chọn chuyên đề / phạm vi ôn tập:
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { id: 'mid_hk1', label: 'Bộ đề ôn tập Giữa Học kì 1 (Bài 1 – Bài 17)' },
                      { id: 'final_hk1', label: 'Bộ đề ôn tập Cuối Học kì 1 (Bài 1 – Bài 37)' },
                      { id: 'mid_hk2', label: 'Bộ đề ôn tập Giữa Học kì 2 (Bài 38 – Bài 59)' },
                      { id: 'fractions', label: 'Chuyên đề Phân số & Các phép tính phân số (Bài 53 – Bài 66)' },
                      { id: 'final_hk2', label: 'Bộ đề ôn tập Cuối năm Học kì 2 (Bài 1 – Bài 73)' }
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setPracticePackScope(
                            opt.id as 'mid_hk1' | 'final_hk1' | 'mid_hk2' | 'fractions' | 'final_hk2'
                          )
                        }
                        className={`p-3 rounded-xl border text-left font-semibold flex items-center justify-between transition-all ${
                          practicePackScope === opt.id
                            ? 'border-[#6366F1] bg-indigo-50/70 text-[#4F46E5]'
                            : 'border-slate-200 hover:border-indigo-200 text-slate-700'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {practicePackScope === opt.id && <Check className="w-4 h-4 text-[#6366F1]" />}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="font-bold text-slate-800 block mb-2">
                    Số lượng đề trong bộ luyện tập:
                  </label>
                  <div className="flex items-center gap-2">
                    {[2, 3, 4, 5].map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setPracticePackCount(num)}
                        className={`flex-1 py-2.5 rounded-xl font-bold border transition-all ${
                          practicePackCount === num
                            ? 'bg-[#6366F1] text-white border-[#6366F1]'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-200'
                        }`}
                      >
                        {num} đề
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200/80 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowPracticePackModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 font-semibold text-xs"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={isGeneratingPracticePack}
                  onClick={handleGeneratePracticeExamPack}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold text-xs shadow-sm flex items-center gap-1.5"
                >
                  {isGeneratingPracticePack ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>Tạo ngay bộ {practicePackCount} đề luyện tập</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Microphone Permission Dialog when browser microphone access is denied */}
      <AnimatePresence>
        {showMicPermissionModal && (
          <div
            data-testid="mic-permission-modal"
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="w-full max-w-md bg-white rounded-3xl border border-indigo-100 shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-4 bg-gradient-to-r from-rose-50 to-indigo-50/70 border-b border-indigo-100 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center">
                    <MicOff className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                      Cấp quyền Micro để nhập giọng nói
                    </h3>
                    <p className="text-xs text-slate-500">
                      Trình duyệt đang chặn hoặc chưa cấp quyền sử dụng Micro
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMicPermissionModal(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-3.5 text-xs text-slate-700 leading-relaxed">
                <p className="font-semibold text-slate-900">
                  Để sử dụng tính năng nhập yêu cầu bằng giọng nói tiếng Việt, Thầy/Cô vui lòng bật quyền Micro theo 3 bước:
                </p>
                <ol className="list-decimal list-inside space-y-2 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                  <li>
                    Nhấn vào biểu tượng <strong>Ổ khóa / Cài đặt trang web</strong> ở bên trái thanh địa chỉ trình duyệt (URL).
                  </li>
                  <li>
                    Tại mục <strong>Micro (Microphone)</strong>, chuyển trạng thái từ <em>Chặn</em> sang <strong>Cho phép (Allow)</strong>.
                  </li>
                  <li>
                    Nhấn nút <strong>&ldquo;Kiểm tra &amp; Bật lại Micro&rdquo;</strong> bên dưới để bắt đầu đọc yêu cầu.
                  </li>
                </ol>
              </div>

              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200/80 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowMicPermissionModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-600 font-semibold text-xs hover:bg-slate-100"
                >
                  Để sau
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      if (navigator.mediaDevices?.getUserMedia) {
                        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                        stream.getTracks().forEach((t) => t.stop());
                      }
                      setShowMicPermissionModal(false);
                      handleToggleVoiceInput();
                    } catch {
                      showToast({
                        type: 'warning',
                        title: 'Micro vẫn đang bị chặn',
                        description:
                          'Thầy/Cô vui lòng chọn "Cho phép Micro" trên thanh địa chỉ trình duyệt rồi thử lại.'
                      });
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold text-xs shadow-sm flex items-center gap-1.5"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>Kiểm tra &amp; Bật lại Micro</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
