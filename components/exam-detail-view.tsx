'use client';
import { questionDataTable, presentQuestionSvg, visualDimensions } from '@/lib/visual-presentation';
import { DocumentFontNotice } from './document-font-notice';
import { QuestionVisual } from './question-visual';
import { questionReviewSignature, isQuestionTeacherReviewed, pendingTeacherQuestions } from '@/lib/question-review';
import { examApprovalSignature, isExamCodeApproved } from '@/lib/exam-approval';
import { apiFetch, isBackendConnectionError, V6ApiError } from '@/lib/api-url';
import { bankApiPath, bankFetch } from '@/lib/bank-api-path';
import { newGuestId, recordGuestUsage } from '@/lib/guest-session';
import { requestV6Plan, parseV6JsonResponse, isCurrentV6Exam } from '@/lib/v6-plan-client';
import {
  generateWithBrowserV6,
  listRevisionOptionsWithBrowserV6,
  previewQuestionRevisionWithBrowserV6,
  reviseMatrixWithBrowserV6
} from '@/lib/v6-browser-engine';
import { summarizeExamCoverage } from '@/lib/exam-quality-summary';
import { examDocumentHeader, gradingSections, gradingPolicyNote } from '@/lib/exam-document-presentation';

import {writtenWorkExpressions, workLinesPerExpression, visibleQuestionStem, answerWorkspace, needsBlankLine, isObjectiveQuestion} from '@/lib/exam-layout';
import { compactExamHistory, mergeV6UsageHistory, recentExamHistory } from '@/lib/v6-history';

import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  FileText,
  Table,
  CheckSquare,
  ShieldCheck,
  Printer,
  Download,
  Edit2,
  Trash2,
  Plus,
  AlertTriangle,
  CheckCircle2,
  Copy,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  X,
  PanelLeft,
  RefreshCw,
  Check,
  History,
  Sparkles,
  Shapes,
  RotateCcw,
  Layers,
  Eye,
  Undo2,
  Redo2,
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  List,
  Image as ImageIcon,
  Send,
  Cloud,
  CloudOff,
  Calculator,
  Mic,
  MicOff,
  Bookmark,
  Search,
  Clock,
  GripVertical,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  ChevronLeft,
  ChevronRight,
  Dices,
  TrendingUp,
  MoreHorizontal,
  ListOrdered,
  ChevronDown
} from 'lucide-react';
import {
  DualExamCodeVariant,
  ExamVersionSnapshot,
  ExportDocumentMode,
  GradingItem,
  MathExam,
  PersonalQuestionBankItem,
  QuestionAiProposal,
  QuestionDiagramCategory,
  QuestionHistoryEntry,
  QuestionItem,
  QuestionLevel,
  QuestionOption,
  QuestionPedagogicalSuggestion,
  QuestionSourceReason,
  QuestionSvgDiagram,
  QuestionType
} from '@/lib/types';
import { useExam } from '@/lib/exam-context';
import { useAuth } from '@/lib/auth-context';
import {
  loadExamVersionSnapshotFromSubcollection,
  saveApprovedMatrixToFirestore,
  saveQuestionBankItemsToFirestore,
  loadPersonalQuestionBankPage,
  readPersonalQuestionBankLocal,
  uploadQuestionImageToFirebaseStorage
} from '@/lib/firebase';
import {
  ALLOWED_SOURCES,
  validateExamScore,
  calculateLevelDistribution,
  runComprehensiveExamAudit,
  validateExamForExport,
  validateMcqStructure,
  verifyQuestionArithmetic,
  verifyQuestionGradingSync,
  verifyQuestionTopicAlignment,
  verifyQuestionLearningObjectiveAlignment,
  computeMatrixIntegrityHash,
  computeQuestionFingerprint,
  sanitizeSvgMarkup,
  solveAndCrossCheckExam,
  estimateExamCompletionTime,
  getShuffledMatchingPresentation,
  enforceExamDurationLimit,
  verifyDiagramDataAgainstQuestion,
  questionRequiresVisual,
  classifyQuestionVisualNeed
} from '@/lib/exam-rules';
import { validateQuestionAppropriatenessForExamPeriod } from '@/lib/exam-period-scope';
import {
  GRADE_4_LESSONS,
  buildConfiguredFallbackExam,
  expandMatrixToSlots,
  generateAlternativeMatrixProposals
} from '@/lib/curriculum-data';
import {
  generateExamDocxBytes,
  generateExamDocxBytesAsync,
  generateDirectPdfBytes,
  buildPrintableExamHtml,
  computeMcqOptionColumns,
  isPdfFontUnavailableError
} from '@/lib/docx-export';
import { buildExamDocumentZip, planExamDocumentZip } from '@/lib/document-export-package';
import { formatEssaySubItemsWithLineBreaks, formatVietnameseDecimal } from '@/lib/math-format';
import { sanitizeDisplayText } from '@/lib/text-sanitizer';
import { AIAvatar, ConfirmDialog, StatusBadge, useToast } from './ui-shared';
import { InteractiveMatrixCard } from './interactive-matrix-card';
import { MathText } from './math-text';
import { QuestionStructureEditor, type StructurePreview, type StructureChange, type RevisionOptions } from './question-structure-editor';
import { MarkdownRenderer } from './markdown-renderer';

function isAuditNoteBlockingError(note: string): boolean {
  const n = String(note || '').trim();
  if (!n) return false;
  if (
    n.startsWith('Đã kiểm chứng bằng thuật toán') ||
    n.startsWith('Phân bố 3 mức độ') ||
    n.startsWith('Thời gian làm bài ước tính') ||
    n.startsWith('AI đã rà soát')
  ) {
    return false;
  }
  return (
    n.includes('chưa chính xác') ||
    n.includes('sai') ||
    n.includes('lỗi') ||
    n.includes('không khớp') ||
    n.includes('chưa đạt') ||
    n.includes('Thiếu') ||
    n.includes('thiếu') ||
    n.includes('vượt phạm vi') ||
    n.includes('nằm ngoài phạm vi') ||
    n.includes('trùng') ||
    n.includes('quá đơn giản') ||
    n.includes('Chưa khớp') ||
    n.includes('Phát hiện') ||
    n.includes('chưa tối giản') ||
    n.includes('chưa đồng bộ') ||
    n.includes('không đạt')
  );
}

const EXPORT_MODES: Array<{
  id: ExportDocumentMode;
  label: string;
  desc: string;
}> = [
  {
    id: 'student_exam',
    label: 'Đề học sinh',
    desc: 'Chỉ gồm phần đề bài và dòng kẻ làm bài — tuyệt đối không kèm đáp án'
  },
  {
    id: 'rubric',
    label: 'Đáp án & Hướng dẫn chấm',
    desc: 'Bảng đáp án trắc nghiệm, lời giải tự luận chi tiết và thang điểm từng bước'
  },
  {
    id: 'matrix',
    label: 'Ma trận đề kiểm tra',
    desc: 'Bảng ma trận đặc tả theo 3 mức độ chuẩn Thông tư 27/2020/TT-BGDĐT'
  },
  {
    id: 'full_pack',
    label: 'Tải trọn bộ (Đề + Ma trận + Đáp án)',
    desc: 'Đầy đủ cả 3 phần trong cùng một tài liệu phục vụ lưu hồ sơ chuyên môn'
  }
];

const QUESTION_AI_QUICK_CHIPS = [
  'Đổi dữ kiện số liệu mới',
  'Tăng độ khó câu hỏi',
  'Viết lại ngắn gọn, dễ hiểu hơn cho học sinh lớp 4',
  'Thay ngữ cảnh thực tế gần gũi',
  'Thêm gợi ý hình minh họa'
];

function appendQuestionHistorySnapshot(
  prevQ: QuestionItem,
  prevGrading: GradingItem | undefined,
  reason: string,
  actor: 'teacher' | 'ai'
): QuestionHistoryEntry[] {
  questionHistorySeq += 1;
  const isoNow = new Date().toISOString();
  const entry: QuestionHistoryEntry = {
    historyId: `qh-${prevQ.order}-${questionHistorySeq}`,
    timestamp: isoNow,
    reason,
    actor,
    previousContent: prevQ.content,
    previousOptions: prevQ.options ? JSON.parse(JSON.stringify(prevQ.options)) : undefined,
    previousCorrectOption: prevQ.correctOption,
    previousScore: prevQ.score,
    previousAnswerSummary: prevGrading?.answerSummary,
    previousDetailedSolution: prevGrading?.detailedSolution,
    previousSvgDiagram: prevQ.svgDiagram,
    previousCustomImageUrl: prevQ.customImageUrl
  };
  return [entry, ...(prevQ.questionHistory || []).slice(0, 14)];
}

type PreviewQuestion = QuestionItem & {previewContinuation?:boolean; previewWorkspaceLines?:number};
export interface PaginatedA4Sheet {
  pageNumber: number;
  questions: PreviewQuestion[];
}

export function estimateQuestionRenderedHeightPx(
  q: QuestionItem,
  matchedG?: GradingItem,
  includeSectionHeader = false
): number {
  const lines = visibleQuestionStem(q).split('\n');
  const wrappedLineCount = lines.reduce(
    (sum, line) => sum + Math.max(1, Math.ceil((line.length || 1) / 68)),
    0
  );
  let qHeight = 36 + wrappedLineCount * 22;

  if (includeSectionHeader) {
    qHeight += 42;
  }

  const dataTable=questionDataTable(q);
  const rawSvg=q.svgDiagram?.svgMarkup||q.diagramSvg;
  if(dataTable){qHeight+=80+dataTable.rows.length*34;}
  else if(rawSvg){
    const dims=visualDimensions(presentQuestionSvg(rawSvg));
    qHeight+=dims.height+38;
  } else if (q.customImageUrl) {
    const imgW = Math.min(320, Math.max(140, Number(q.customImageWidth) || 260));
    qHeight += Math.round(imgW * 0.62) + 32;
  }

  if (q.type === 'mcq') {
    const colCount = computeMcqOptionColumns(q.options || []);
    if (colCount === 4) qHeight += 44;
    else if (colCount === 2) qHeight += 78;
    else qHeight += 132;
  } else if (q.type === 'true_false') {
    qHeight += (q.trueFalseItems?.length || 4) * 36 + 40;
  } else if (q.type === 'matching') {
    qHeight += (q.matchingPairs?.length || 4) * 40 + 44;
  } else if (q.type === 'fill_blank') {
    qHeight += needsBlankLine(q)?30:0;
  } else if (q.type === 'short_answer') {
    qHeight += 48;
  } else if (q.type === 'vertical_calc' || writtenWorkExpressions(q).length>0) {
    const exprCount = writtenWorkExpressions(q).length || 2;
    qHeight += Math.ceil(exprCount/2)*(40+workLinesPerExpression(q)*30);
  } else {
    const work=answerWorkspace(q,matchedG);
    qHeight+=work.lines*30+(work.label?24:8);
  }

  return qHeight;
}

export function paginateQuestionsForA4(
  questions: QuestionItem[],
  gradingGuide: GradingItem[] = [],
  fontSizePt = 13
): PaginatedA4Sheet[] {
  if (!questions || questions.length === 0) {
    return [{ pageNumber: 1, questions: [] }];
  }

  const PAGE1_HEIGHT_LIMIT = 740; // Accounts for School Header + Student Info Box + Score/Comment Table
  const SUBSEQUENT_PAGE_LIMIT = 930;

  const pages: PaginatedA4Sheet[] = [{ pageNumber: 1, questions: [] }];
  let currentPageHeight = 0;
  let seenObjectiveSection = false;
  let seenEssaySection = false;

  for (const q of questions) {
    const matchedG = gradingGuide.find(
      (g) => g.questionId === q.id || g.questionOrder === q.order
    );
    const isObj = isObjectiveQuestion(q);
    let needsSectionBanner = false;
    if (isObj && !seenObjectiveSection) {
      seenObjectiveSection = true;
      needsSectionBanner = true;
    } else if (!isObj && !seenEssaySection) {
      seenEssaySection = true;
      needsSectionBanner = true;
    }

    const qHeight = estimateQuestionRenderedHeightPx(q, matchedG, needsSectionBanner) * Math.max(1,fontSizePt/13);

    const currentPage = pages[pages.length - 1];
    const currentLimit =
      currentPage.pageNumber === 1 ? PAGE1_HEIGHT_LIMIT : SUBSEQUENT_PAGE_LIMIT;

    // Split only the answer workspace; the question and associated illustration stay together.
    const work=answerWorkspace(q,matchedG);
    const canSplit=!isObj && q.type!=='vertical_calc' && !writtenWorkExpressions(q).length;
    const baseHeight=qHeight-work.lines*30;
    if(currentPageHeight+qHeight>currentLimit && canSplit){
      const fit=Math.floor((currentLimit-currentPageHeight-baseHeight)/22);
      if(fit>=1&&fit<work.lines){
        currentPage.questions.push({...q,previewWorkspaceLines:fit});
        pages.push({pageNumber:pages.length+1,questions:[{...q,previewContinuation:true,previewWorkspaceLines:work.lines-fit}]});
        currentPageHeight=34+(work.lines-fit)*22;
        continue;
      }
    }
    if(currentPage.questions.length>0&&currentPageHeight+qHeight>currentLimit){
      pages.push({pageNumber:pages.length+1,questions:[q]});currentPageHeight=qHeight;
    }else{currentPage.questions.push(q);currentPageHeight+=qHeight;}
  }

  return pages;
}

function computeDynamicA4Pages(
  questions: QuestionItem[],
  gradingGuide: GradingItem[] = []
): number {
  return Math.max(1, paginateQuestionsForA4(questions, gradingGuide).length);
}

export function ExamDetailView() {
  const {
    activeExam,
    allExams,
    saveExam,
    restoreExamVersion,
    setActiveView,
    activeDetailTab,
    setActiveDetailTab,
    toggleSidebar,
    cloudSyncStatus,
    conflictState,
    resolveExamConflict,
    isAiPanelOpen,
    setIsAiPanelOpen,
    activeExamCode,
    setActiveExamCode,
    canUndo,
    setCanUndo,
    canRedo,
    setCanRedo,
    setTriggerUndoHandler,
    setTriggerRedoHandler,
    setTriggerExportHandler,
    setIsHeaderHidden,
    isAnyModalOpen,
    setIsAnyModalOpen
  } = useExam();
  const {
    user,
    getIdToken,
    teacherProfile,
    updateProfile,
    isAuthenticated,
    isGoogleAuthenticated, guestOwner, presentationPreferences
  } = useAuth();
  const { showToast } = useToast();

  // Save & Sync indicator state
  const [isSavingDoc, setIsSavingDoc] = useState(false);
  const [isExportingFile, setIsExportingFile] = useState(false);

  // Undo / Redo stacks for A4 Document Editor
  const [undoStack, setUndoStack] = useState<UndoRedoEntry[]>([]);
  const [redoStack, setRedoStack] = useState<UndoRedoEntry[]>([]);

  // Inline Title Renaming
  const [isRenamingTitle, setIsRenamingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  // Direct Inline Question Selection on A4 Sheet
  const [inlineActiveQuestionId, setInlineActiveQuestionId] = useState<string | null>(null);
  const [inlineImagePopoverQuestionId, setInlineImagePopoverQuestionId] = useState<string | null>(null);
  const [questionHistoryModalTarget, setQuestionHistoryModalTarget] = useState<QuestionItem | null>(null);
  const [highlightedMatrixRowId, setHighlightedMatrixRowId] = useState<string | null>(null);

  // Auto-Hide Top Toolbar on Scroll & Compact Navigation
  const [isToolbarVisible, setIsToolbarVisible] = useState(true);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isExportDropdownOpen, setIsExportDropdownOpen] = useState(false);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [isFocusExitPillVisible, setIsFocusExitPillVisible] = useState(true);
  const [showQuestionIndex, setShowQuestionIndex] = useState(false);
  const lastScrollTopRef = useRef<number>(0);
  const lastToolbarToggleRef = useRef<number>(0);
  const focusExitTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Right AI Assistant Panel State (Connected to unified TopNav & Context)
  const [aiTargetQuestionId, setAiTargetQuestionId] = useState<string | null>(null);
  const [aiQuestionInstruction, setAiQuestionInstruction] = useState('');
  const [isRequestingQuestionAi, setIsRequestingQuestionAi] = useState(false);

  // Integrated Question Editing & Diagram Tool inside Right AI Panel (Sole Question Editor - Item 16)
  const [isManualEditOpen, setIsManualEditOpen] = useState(false);
  const [structureLevelHint,setStructureLevelHint]=useState<QuestionLevel|undefined>(undefined);
  const [isPreviewingManualEdit, setIsPreviewingManualEdit] = useState(false);
  const [manualDraft, setManualDraft] = useState<{
    id: string;
    content?: string;
    options?: QuestionOption[];
    correctOption?: 'A' | 'B' | 'C' | 'D';
    score?: number;
    solution?: string;
    answerSummary?: string;
  } | null>(null);

  // Page Controller & Zoom
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const paperViewportRef = useRef<HTMLDivElement>(null);
  const [fitPaper, setFitPaper] = useState(true);
  const fitPaperToViewport = () => {
    const el = paperViewportRef.current; if (!el) return;
    const cs = getComputedStyle(el);
    const available = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    setZoomLevel(Math.max(25,Math.min(100,Math.floor(available / (210 * 96 / 25.4) * 100))));
  };
  useEffect(() => {
    const el=paperViewportRef.current;if(!el||!fitPaper)return;
    const observer=new ResizeObserver(fitPaperToViewport);observer.observe(el);fitPaperToViewport();
    return ()=>observer.disconnect();
  },[fitPaper,activeExam?.id]);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [isDocScrolling, setIsDocScrolling] = useState<boolean>(false);
  const [showStatusPopover, setShowStatusPopover] = useState<boolean>(false);
  const [activeQuestionMenuId, setActiveQuestionMenuId] = useState<string | null>(null);
  const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const speechRecRef = useRef<unknown>(null);
  const speechBaseTextRef = useRef<string>('');
  const [isQuestionActionMenuOpen, setIsQuestionActionMenuOpen] = useState(false);
  const [aiPanelWidth, setAiPanelWidth] = useState<number>(420);
  const [isAuditDetailsExpanded, setIsAuditDetailsExpanded] = useState<boolean>(false);
  const [isVersionHistoryExpanded, setIsVersionHistoryExpanded] = useState<boolean>(false);
  const [visiblePanelAuditCount, setVisiblePanelAuditCount] = useState<number>(4);
  const [visibleTabAuditCount, setVisibleTabAuditCount] = useState<number>(5);
  const [visibleVersionCount, setVisibleVersionCount] = useState<number>(4);

  // Item 18 & 19: Explicit AI error & retry states (never silently substitute sample data)
  const [questionAiError, setQuestionAiError] = useState<{
    questionId: string;
    questionOrder: number;
    examCode: string;
    instruction: string;
    message: string;
  } | null>(null);

  // Item 13: AI "Thêm câu" preview & confirmation state
  const [isGeneratingInsertedQuestion, setIsGeneratingInsertedQuestion] = useState<boolean>(false);
  const [pendingInsertedQuestion, setPendingInsertedQuestion] = useState<{
    afterQuestionOrder: number;
    targetExamCode: string;
    question: QuestionItem;
    grading: GradingItem;
    isVerified: boolean;
    verificationNotes: string[];
  } | null>(null);
  const [insertQuestionError, setInsertQuestionError] = useState<{
    afterQuestion: QuestionItem;
    message: string;
  } | null>(null);

  const inFlightAiKeysRef = useRef<Set<string>>(new Set());

  const handleStartResizeAiPanel = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = aiPanelWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = startX - moveEvent.clientX;
      const nextWidth = Math.min(560, Math.max(360, startWidth + delta));
      setAiPanelWidth(nextWidth);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  // SVG Diagram Builder & AI Illustration state (auto-inserted upon verification)
  const [diagramTab, setDiagramTab] = useState<QuestionDiagramCategory>('geometry');
  const [diagParamA, setDiagParamA] = useState('12 cm');
  const [diagParamB, setDiagParamB] = useState('8 cm');
  const [diagParamC, setDiagParamC] = useState('rectangle');
  const [aiQuestionInsight, setAiQuestionInsight] = useState<{
    questionId: string;
    mode: 'explain' | 'audit';
    title: string;
    body: string;
    passed?: boolean;
    loading?: boolean;
  } | null>(null);
  const [showIllustrationAdjustBox, setShowIllustrationAdjustBox] = useState(false);
  const [showQuestionReviewBox, setShowQuestionReviewBox] = useState(false);
  const [staleImageQuestionIds, setStaleImageQuestionIds] = useState<Set<string>>(new Set());

  const [questionToDelete, setQuestionToDelete] = useState<QuestionItem | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [selectedExportMode, setSelectedExportMode] = useState<ExportDocumentMode>('full_pack');
  const [selectedExportFormat, setSelectedExportFormat] = useState<'docx' | 'pdf'>('docx');
  const [selectedBundleModes, setSelectedBundleModes] = useState<ExportDocumentMode[]>(['student_exam', 'rubric', 'matrix']);
  const [visibleExportIssueCount, setVisibleExportIssueCount] = useState<number>(3);
  const [isAuditing, setIsAuditing] = useState(false);
  const [showStudentPreviewClean, setShowStudentPreviewClean] = useState(false);
  const [docTextAlign, setDocTextAlign] = useState<'left' | 'justify'>('left');

  // Multi-Code Exam Variants (101, 102, 103, 104)
  const [isCompareCodesOpen, setIsCompareCodesOpen] = useState(false);
  const [targetCodeCount, setTargetCodeCount] = useState<number>(2);
  const [isGeneratingDualCodes, setIsGeneratingDualCodes] = useState(false);

  // Personal Question Bank & Excel Import (Item 8)
  const [personalBank, setPersonalBank] = useState<PersonalQuestionBankItem[]>([]);
  const [bankHasMore,setBankHasMore]=useState(true);
  const [bankCloudPending,setBankCloudPending]=useState(false);
  const [bankPageLoading,setBankPageLoading]=useState(false);
  const bankAccountRef=useRef(user?.uid);
  bankAccountRef.current=user?.uid;
  useEffect(()=>{
    let active=true;setPersonalBank([]);setBankHasMore(true);setBankCloudPending(false);setBankPageLoading(false);
    if(user?.uid)void readPersonalQuestionBankLocal(user.uid).then(items=>{if(active)setPersonalBank(items);}).catch(()=>{});
    return()=>{active=false;};
  },[user?.uid]);
  const loadBankPage=async(restart=false)=>{
    const uid=user?.uid;if(!uid||bankPageLoading)return;setBankPageLoading(true);
    try{const page=await loadPersonalQuestionBankPage(uid,restart);if(bankAccountRef.current===uid){setPersonalBank(page.items);setBankHasMore(page.hasMore);setBankCloudPending(page.syncPending);}}
    catch{if(bankAccountRef.current===uid)setBankCloudPending(true);}
    finally{if(bankAccountRef.current===uid)setBankPageLoading(false);}
  };
  const [bankSearchQuery, setBankSearchQuery] = useState('');
  const [isQuestionBankOpen, setIsQuestionBankOpen] = useState(false);
  const [isUploadingExcelBank, setIsUploadingExcelBank] = useState(false);
  const excelBankInputRef = useRef<HTMLInputElement>(null);

  const combinedPersonalBank = React.useMemo(() => {
    const map = new Map<string, PersonalQuestionBankItem>();
    for (const item of teacherProfile?.personalQuestionBank || []) {
      map.set(item.id, item);
    }
    for (const item of personalBank) {
      map.set(item.id, item);
    }
    return Array.from(map.values());
  }, [teacherProfile?.personalQuestionBank, personalBank]);

  // Voice-driven Question Editing (Feature II.16)
  const [isListeningQuestionVoice, setIsListeningQuestionVoice] = useState(false);

  // AI Pedagogical Review ("Rà soát cùng AI")
  const [isAiReviewing, setIsAiReviewing] = useState(false);
  const [aiReviewComment, setAiReviewComment] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<QuestionPedagogicalSuggestion[]>([]);

  // Controlled Exam Variation Modal ("Tạo phiên bản khác")
  const [isVariationModalOpen, setIsVariationModalOpen] = useState(false);
  const [selectedVariationMode, setSelectedVariationMode] = useState<
    'keep_matrix' | 'change_context' | 'diversify_tasks' | 'propose_new_matrix'
  >('change_context');
  const [isGeneratingVariation, setIsGeneratingVariation] = useState(false);

  // Version History Preview & Diff Modal
  const [selectedVersionForDiff, setSelectedVersionForDiff] =
    useState<ExamVersionSnapshot | null>(null);

  const [schoolOverrides, setSchoolOverrides] = useState<Record<string, string>>({});
  const [classOverrides, setClassOverrides] = useState<Record<string, string>>({});
  const copyIdCounterRef = useRef(1);
  const aiInputRef = useRef<HTMLTextAreaElement>(null);
  const saveExamActionRef = useRef<() => void>(() => {});
  const handleUndoActionRef = useRef<() => void>(() => {});
  const handleRedoActionRef = useRef<() => void>(() => {});

  const schoolName = activeExam
    ? schoolOverrides[activeExam.id] ??
      activeExam.schoolName ??
      teacherProfile?.schoolName ??
      'Trường Tiểu học ....................'
    : 'Trường Tiểu học ....................';
  const className = activeExam
    ? classOverrides[activeExam.id] ??
      activeExam.className ??
      teacherProfile?.className ??
      '4...'
    : '4...';

  const setSchoolName = (val: string) => {
    if (!activeExam) return;
    setSchoolOverrides((prev) => ({ ...prev, [activeExam.id]: val }));
  };

  const setClassName = (val: string) => {
    if (!activeExam) return;
    setClassOverrides((prev) => ({ ...prev, [activeExam.id]: val }));
  };

  // Requirement VI.13: Show "Thoát tập trung (Esc)" for 2 seconds when entering Focus Mode, then fade out
  const scheduleFocusExitPillAutoHide = () => {
    if (focusExitTimerRef.current) {
      clearTimeout(focusExitTimerRef.current);
    }
    focusExitTimerRef.current = setTimeout(() => {
      setIsFocusExitPillVisible(false);
    }, 2000);
  };

  useEffect(() => {
    if (!isFocusMode) {
      if (focusExitTimerRef.current) {
        clearTimeout(focusExitTimerRef.current);
      }
      return;
    }
    const showTimer = setTimeout(() => {
      setIsFocusExitPillVisible(true);
    }, 0);
    const hideTimer = setTimeout(() => {
      setIsFocusExitPillVisible(false);
    }, 2000);
    focusExitTimerRef.current = hideTimer;
    return () => {
      clearTimeout(showTimer);
      clearTimeout(hideTimer);
    };
  }, [isFocusMode]);

  // Global Keyboard Shortcuts: Ctrl+S (Save), Ctrl+Z (Undo), Ctrl+Y (Redo), Esc (Close Export / Focus Mode)
  useEffect(() => {
    const handleGlobalKeys = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const isTextField = Boolean(
        targetEl &&
          (targetEl.tagName === 'INPUT' ||
            targetEl.tagName === 'TEXTAREA' ||
            targetEl.isContentEditable)
      );

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveExamActionRef.current();
      } else if (!isTextField && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedoActionRef.current();
        } else {
          handleUndoActionRef.current();
        }
      } else if (!isTextField && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedoActionRef.current();
      } else if (e.key === 'Escape') {
        setIsExportModalOpen(false);
        setIsFocusMode(false);
        setIsExportDropdownOpen(false);
        setIsMoreMenuOpen(false);
        setShowStatusPopover(false);
      }
    };
    window.addEventListener('keydown', handleGlobalKeys);
    return () => window.removeEventListener('keydown', handleGlobalKeys);
  }, []);

  useEffect(() => {
    setCanUndo(undoStack.length > 0);
    setCanRedo(redoStack.length > 0);
  }, [undoStack.length, redoStack.length, setCanUndo, setCanRedo]);

  useEffect(() => {
    const anyModal =
      isExportModalOpen ||
      isExportDropdownOpen ||
      isMoreMenuOpen ||
      showStatusPopover ||
      isVariationModalOpen ||
      Boolean(selectedVersionForDiff) ||
      Boolean(questionToDelete);
    setIsAnyModalOpen(anyModal);
  }, [
    isExportModalOpen,
    isExportDropdownOpen,
    isMoreMenuOpen,
    showStatusPopover,
    isVariationModalOpen,
    selectedVersionForDiff,
    questionToDelete,
    setIsAnyModalOpen
  ]);

  useEffect(() => {
    setTriggerUndoHandler(() => () => {
      handleUndoActionRef.current();
    });
    setTriggerRedoHandler(() => () => {
      handleRedoActionRef.current();
    });
    setTriggerExportHandler((format: 'docx' | 'pdf') => {
      setSelectedExportFormat(format);
      setVisibleExportIssueCount(3);
      setIsExportModalOpen(true);
    });
  }, [setTriggerUndoHandler, setTriggerRedoHandler, setTriggerExportHandler]);

  useEffect(() => {
    if (isToolbarVisible) return;
    const onMouseMove = (e: MouseEvent) => {
      if (e.clientY <= 36) {
        setIsToolbarVisible(true);
        setIsHeaderHidden(false);
      }
    };
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMouseMove);
  }, [isToolbarVisible, setIsHeaderHidden]);

  useEffect(() => {
    saveExamActionRef.current = () => {
      if(!isGoogleAuthenticated){showToast({type:'info',title:'Đề khách không được lưu vào lịch sử',description:'Hãy xuất Word/PDF trước khi rời trang.'});return;}
      if (!activeExam) return;
      void saveExam(activeExam, { snapshotReason: 'Giáo viên lưu tài liệu thủ công' });
    };
  });

  if (!activeExam) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#FBFCFF]">
        <div className="w-16 h-16 rounded-2xl bg-indigo-50 text-[#6366F1] flex items-center justify-center mb-4 border border-indigo-200">
          <FileText className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-bold text-[#0F172A]">Chưa có đề kiểm tra nào được chọn</h3>
        <p className="text-sm text-[#64748B] max-w-md mt-1.5">
          Thầy/Cô vui lòng chọn một đề kiểm tra từ danh sách bên trái hoặc bắt đầu thiết lập đề mới cùng Trợ lý tạo đề Toán 4.
        </p>
        <button
          type="button"
          onClick={() => setActiveView('chat')}
          className="mt-5 px-5 py-2.5 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white rounded-xl text-sm font-semibold shadow-sm btn-interactive"
        >
          Mở Trợ lý tạo đề Toán 4
        </button>
      </div>
    );
  }

  // Determine displayed questions & gradingGuide according to activeExamCode ('101', '102', '103', '104')
  const activeCodeVariant: DualExamCodeVariant | undefined = activeExam.examCodes?.find(
    (c) => c.code === activeExamCode
  );
  const code102Variant: DualExamCodeVariant | undefined = activeExam.examCodes?.find(
    (c) => c.code === '102'
  );
  const displayedQuestions = (
    activeExamCode !== '101' && activeCodeVariant
      ? activeCodeVariant.questions || []
      : activeExam.questions || []
  ).filter((q): q is QuestionItem => Boolean(q && typeof q === 'object'));
  const displayedGradingGuide = (
    activeExamCode !== '101' && activeCodeVariant
      ? activeCodeVariant.gradingGuide || []
      : activeExam.gradingGuide || []
  ).filter((g): g is GradingItem => Boolean(g && typeof g === 'object'));

  const aiTargetQuestion =
    displayedQuestions.find((q) => q.id === aiTargetQuestionId) ||
    displayedQuestions[0] ||
    null;

  const aiTargetGrading = aiTargetQuestion
    ? displayedGradingGuide.find(
        (g) => g.questionId === aiTargetQuestion.id || g.questionOrder === aiTargetQuestion.order
      )
    : undefined;

  // Reactive manual edit fields for aiTargetQuestion (purely derived, no cascading renders)
  const currentManualContent =
    manualDraft?.id === aiTargetQuestion?.id && manualDraft.content !== undefined
      ? manualDraft.content
      : (aiTargetQuestion?.content || '');

  const currentManualOptions: QuestionOption[] =
    manualDraft?.id === aiTargetQuestion?.id && manualDraft.options
      ? manualDraft.options
      : (aiTargetQuestion?.options && aiTargetQuestion.options.length === 4
          ? aiTargetQuestion.options
          : [
              { id: 'A', text: '' },
              { id: 'B', text: '' },
              { id: 'C', text: '' },
              { id: 'D', text: '' }
            ]);

  const currentManualCorrectOption: 'A' | 'B' | 'C' | 'D' =
    manualDraft?.id === aiTargetQuestion?.id && manualDraft.correctOption
      ? manualDraft.correctOption
      : ((aiTargetQuestion?.correctOption as 'A' | 'B' | 'C' | 'D') || 'A');

  const currentManualScore =
    manualDraft?.id === aiTargetQuestion?.id && manualDraft.score !== undefined
      ? manualDraft.score
      : (aiTargetQuestion?.score || 1);

  const currentManualSolution =
    manualDraft?.id === aiTargetQuestion?.id && manualDraft.solution !== undefined
      ? manualDraft.solution
      : (displayedGradingGuide.find(
          (item) => item.questionId === aiTargetQuestion?.id || item.questionOrder === aiTargetQuestion?.order
        )?.detailedSolution || '');

  const currentManualAnswer = manualDraft?.id === aiTargetQuestion?.id && manualDraft.answerSummary !== undefined
    ? manualDraft.answerSummary
    : (displayedGradingGuide.find(item => item.questionId === aiTargetQuestion?.id || item.questionOrder === aiTargetQuestion?.order)?.answerSummary || '');

  // Re-evaluate audit & workflowStatus whenever questions or rubric change
  const loadQuestionRevisionOptions = async(slotId:string):Promise<RevisionOptions>=>{
    const v6UserId = activeExam.userId || user?.uid || guestOwner || 'guest:default';
    const data = await listRevisionOptionsWithBrowserV6({ exam: activeExam, userId: v6UserId, slotId });
    if(!Array.isArray(data.yccds))throw new Error('Không đọc được danh sách thay câu phù hợp.');
    return data as RevisionOptions;
  };
  const previewQuestionStructure = async(change:StructureChange):Promise<StructurePreview>=>{
    const v6UserId = activeExam.userId || user?.uid || guestOwner || 'guest:default';
    const data = await previewQuestionRevisionWithBrowserV6({
      exam: activeExam,
      userId: v6UserId,
      change,
      historyExams: recentExamHistory([...allExams, activeExam]).map(compactExamHistory)
    });
    if(!isCurrentV6Exam(data.exam))throw new Error('Chưa kiểm định được phương án mới.');
    return data as unknown as StructurePreview;
  };
  const confirmQuestionStructure = async(preview:StructurePreview)=>{
    if(preview.exam.id!==activeExam.id||preview.baseUpdatedAt!==activeExam.updatedAt||preview.baseMatrixVersion!==activeExam.approvedMatrixVersion)throw new Error('Đề đã thay đổi sau khi lập phương án. Vui lòng tạo lại đề xuất.');
    setIsSavingDoc(true);
    try{
      const approvedAt=new Date().toISOString();
      await saveExam({...preview.exam,config:{...preview.exam.config,approvedAt},approvedAt,versionHistory:activeExam.versionHistory}, {snapshotReason:`Đổi đặc tả Câu ${preview.originalOrder} – Ma trận v${preview.exam.approvedMatrixVersion}`});
      if(guestOwner&&preview.exam.v6UsageHistory)recordGuestUsage(guestOwner,[{id:newGuestId(),updatedAt:new Date().toISOString(),v6UsageHistory:preview.exam.v6UsageHistory}]);
      if(user?.uid&&preview.exam.approvedMatrixVersion&&preview.exam.approvedMatrixHash){try{await saveApprovedMatrixToFirestore({examId:preview.exam.id,userId:user.uid,approvedMatrix:preview.exam.matrix,approvedMatrixVersion:preview.exam.approvedMatrixVersion,approvedMatrixHash:preview.exam.approvedMatrixHash,approvedAt,approvedByUid:user.uid});}catch(e){console.warn("Matrix approval sync deferred",e);}}
      setManualDraft(null);setStructureLevelHint(undefined);setAiTargetQuestionId((preview.exam.examCodes?.find(c=>c.code===activeExamCode)?.questions||preview.exam.questions).find(q=>q.order===preview.originalOrder)?.id||null);
      showToast({type:'success',title:'Đã xác nhận ma trận mới',description:'Đề, đáp án và thang điểm đã được cập nhật. Vui lòng rà soát và phê duyệt lại các mã đề.'});
    }finally{setIsSavingDoc(false);}
  };

  const applyUpdatedQuestionsAndGrading = async (
    nextQuestions: QuestionItem[],
    nextGrading: GradingItem[],
    changeReason: string,
    overrideMatrix?: typeof activeExam.matrix,
    skipUndoRecord = false,
    generatedHistory?: MathExam['v6UsageHistory'],
    generatedExam?: MathExam
  ) => {
    if(!generatedExam && activeExam.generationSource==='v6_bank' && nextQuestions.length===displayedQuestions.length && nextQuestions.some(q=>{const old=displayedQuestions.find(x=>x.id===q.id);return old&&(q.type!==old.type||q.level!==old.level||q.score!==old.score)})){
      showToast({type:'warning',title:'Cần xác nhận thay đổi ma trận',description:'Sử dụng mục Đổi dạng câu & ma trận trước khi áp dụng thay đổi cấu trúc.'});return activeExam;
    }
    setIsSavingDoc(true);

    const isCodeVariant = !generatedExam && activeExamCode !== '101' && Boolean(activeCodeVariant);

    if (!generatedExam && activeExam.generationSource === 'v6_bank') {
      const clean = (value: string) => value.normalize('NFC').replace(/\*\*([^*]+)\*\*/g,'$1').replace(/\s+/g,' ').trim();
      const taskKey = (q: QuestionItem) => JSON.stringify([clean(q.content),q.options,q.correctOption,q.trueFalseItems,q.matchingPairs,q.fillBlankItems,q.blankAnswers,q.verticalExpressions,q.shortAnswerExpected]);
      nextQuestions = nextQuestions.map(q => {
        const old = displayedQuestions.find(item => item.id === q.id);
        if (!old) return q;
        const oldG = displayedGradingGuide.find(g => g.questionId === q.id);
        const newG = nextGrading.find(g => g.questionId === q.id);
        const changed = taskKey(q) !== taskKey(old);
        const solutionChanged = Boolean(newG?.answerSummary?.trim() && newG?.detailedSolution?.trim() && (newG.answerSummary !== oldG?.answerSummary || newG.detailedSolution !== oldG?.detailedSolution));
        const imageChanged = (q.diagramSvg || q.svgDiagram?.svgMarkup || q.customImageUrl || '') !== (old.diagramSvg || old.svgDiagram?.svgMarkup || old.customImageUrl || '');
        return {...q,...(changed || imageChanged ? {v6BankFingerprint:undefined,contentFingerprint:undefined} : {}),answerNeedsReview:(changed || old.answerNeedsReview) && !solutionChanged};
      });
    }


    if (!skipUndoRecord) {
      setUndoStack((prev) => [
        {
          questions: JSON.parse(JSON.stringify(displayedQuestions)),
          gradingGuide: JSON.parse(JSON.stringify(displayedGradingGuide)),
          reason: changeReason
        },
        ...prev.slice(0, 19)
      ]);
      setRedoStack([]);
    }

    const targetMatrix = overrideMatrix || activeExam.matrix;
    const editedCode = generatedExam ? '101' : activeExamCode;
    const editedCodes = (generatedExam ? generatedExam.examCodes : activeExam.examCodes)?.map(c => c.code === editedCode ? {...c, questions: nextQuestions, gradingGuide: nextGrading, isApproved: false, approvedAt: undefined, approvedByUid: undefined} : c);
    const tempExam: MathExam = {
      ...activeExam,
      ...(generatedExam ? { config: generatedExam.config, matrixSpecificationTable: generatedExam.matrixSpecificationTable, approvedMatrixHash: generatedExam.approvedMatrixHash, approvedMatrixVersion: generatedExam.approvedMatrixVersion, matrixApprovalStatus: generatedExam.matrixApprovalStatus } : {}),
      matrix: targetMatrix,
      activeExamCode: editedCode,
      examCodes: editedCodes,
      questions: nextQuestions,
      gradingGuide: nextGrading,
      totalQuestions: nextQuestions.length,
      schoolName,
      className,
      updatedAt: new Date().toISOString()
    };

    const freshAudit = runComprehensiveExamAudit(tempExam);
    const scoreCheck = validateExamScore(nextQuestions, activeExam.totalPoints || 10);
    const matrixTotalQ = targetMatrix.reduce(
      (sum, r) =>
        sum +
        (Number(r.level1McqCount) || 0) +
        (Number(r.level1EssayCount) || 0) +
        (Number(r.level2McqCount) || 0) +
        (Number(r.level2EssayCount) || 0) +
        (Number(r.level3McqCount) || 0) +
        (Number(r.level3EssayCount) || 0),
      0
    );

    const hasMatrixMismatch =
      nextQuestions.length !== matrixTotalQ ||
      !scoreCheck.isValid ||
      freshAudit.isSlotAligned === 'Phát hiện lỗi';

    const nextWorkflowStatus = hasMatrixMismatch
      ? 'Cần điều chỉnh ma trận'
      : activeExam.isSampleData
      ? 'Dữ liệu mẫu'
      : freshAudit.isCalculationsCorrect === 'Phát hiện lỗi' ||
        freshAudit.isRubricSynced === 'Phát hiện lỗi'
      ? 'Chờ rà soát'
      : 'Đã rà soát';

    let baseQuestions = activeExam.questions;
    let baseGrading = activeExam.gradingGuide;
    const updatedExamCodes = editedCodes?.map(c => c.code === editedCode ? {...c, qualityAudit: freshAudit} : c);
    if (!isCodeVariant) {
      baseQuestions = nextQuestions;
      baseGrading = nextGrading;
    }

    copyIdCounterRef.current += 1;
    const nowIso = new Date().toISOString();
    const snapshot: ExamVersionSnapshot = {
      versionId: `v-${copyIdCounterRef.current}-${nextQuestions.length}`,
      createdAt: nowIso,
      savedAt: nowIso,
      reason: `${isCodeVariant ? `[Mã ${activeExamCode}] ` : ''}${changeReason}`,
      label: `${isCodeVariant ? `[Mã ${activeExamCode}] ` : ''}${changeReason}`,
      workflowStatus: nextWorkflowStatus,
      config: tempExam.config ? JSON.parse(JSON.stringify(tempExam.config)) : undefined,
      matrix: JSON.parse(JSON.stringify(targetMatrix)),
      questions: JSON.parse(JSON.stringify(baseQuestions)),
      gradingGuide: JSON.parse(JSON.stringify(baseGrading)),
      totalQuestions: baseQuestions.length,
      questionsCount: baseQuestions.length,
      totalPoints: scoreCheck.total
    };

    const nextApprovalStatusByCode = {
      ...(generatedExam ? generatedExam.approvalStatusByCode || {} : activeExam.approvalStatusByCode || {}),
      [generatedExam ? '101' : activeExamCode]: {
        isApproved: false,
        approvedAt: undefined
      }
    };

    const finalizedExam: MathExam = {
      ...activeExam,
      ...(generatedExam ? { config: tempExam.config, matrixSpecificationTable: tempExam.matrixSpecificationTable, approvedMatrixHash: tempExam.approvedMatrixHash, approvedMatrixVersion: tempExam.approvedMatrixVersion, matrixApprovalStatus: tempExam.matrixApprovalStatus, activeExamCode: '101', generationId: generatedExam.generationId, generationSource: generatedExam.generationSource, v6BankVersion: generatedExam.v6BankVersion, v6EngineRelease: generatedExam.v6EngineRelease } : {}),
      v6UsageHistory:mergeV6UsageHistory(activeExam.v6UsageHistory,generatedHistory),
      matrix: targetMatrix,
      questions: baseQuestions,
      gradingGuide: baseGrading,
      examCodes: updatedExamCodes,
      qualityAudit: !isCodeVariant ? freshAudit : activeExam.qualityAudit,
      workflowStatus: nextWorkflowStatus,
      ...(activeExam.generationSource==='v6_bank' && !generatedExam && hasMatrixMismatch ? {matrixApprovalStatus:'pending' as const,approvedMatrixHash:undefined} : {}),
      approvedAt: generatedExam ? generatedExam.approvedAt : !isCodeVariant ? undefined : activeExam.approvedAt,
      approvedByUid: generatedExam ? generatedExam.approvedByUid : activeExam.approvedByUid,
      ...(generatedExam ? { totalQuestions: generatedExam.totalQuestions, totalPoints: generatedExam.totalPoints, qualityCheck: generatedExam.qualityCheck } : {}),
      approvalStatusByCode: activeExam.generationSource==='v6_bank' && !generatedExam && hasMatrixMismatch ? {} : nextApprovalStatusByCode,
      schoolName,
      className,
      updatedAt: new Date().toISOString(),
      versionHistory: [snapshot, ...(activeExam.versionHistory || []).slice(0, 49)]
    };

    await saveExam(finalizedExam, { snapshotReason: changeReason });
    if (generatedExam) setActiveExamCode('101');
    setTimeout(() => setIsSavingDoc(false), 260);
    return finalizedExam;
  };

  // Undo / Redo Handlers
  const handleUndo = async () => {
    if (undoStack.length === 0) return;
    const [latest, ...restUndo] = undoStack;
    setRedoStack((prev) => [
      {
        questions: JSON.parse(JSON.stringify(displayedQuestions)),
        gradingGuide: JSON.parse(JSON.stringify(displayedGradingGuide)),
        reason: latest.reason
      },
      ...prev.slice(0, 19)
    ]);
    setUndoStack(restUndo);
    await applyUpdatedQuestionsAndGrading(
      latest.questions,
      latest.gradingGuide,
      `Hoàn tác: ${latest.reason}`,
      undefined,
      true
    );
    showToast({
      type: 'info',
      title: `Đã hoàn tác (${latest.reason})`
    });
  };

  const handleRedo = async () => {
    if (redoStack.length === 0) return;
    const [latest, ...restRedo] = redoStack;
    setUndoStack((prev) => [
      {
        questions: JSON.parse(JSON.stringify(displayedQuestions)),
        gradingGuide: JSON.parse(JSON.stringify(displayedGradingGuide)),
        reason: latest.reason
      },
      ...prev.slice(0, 19)
    ]);
    setRedoStack(restRedo);
    await applyUpdatedQuestionsAndGrading(
      latest.questions,
      latest.gradingGuide,
      `Làm lại: ${latest.reason}`,
      undefined,
      true
    );
    showToast({
      type: 'info',
      title: `Đã làm lại (${latest.reason})`
    });
  };

  handleUndoActionRef.current = () => {
    void handleUndo();
  };
  handleRedoActionRef.current = () => {
    void handleRedo();
  };

  // AI-generated image insertion was retired. A missing mathematical visual is
  // resolved by replacing ONLY the affected V6 question with a verified one.
  // Do not call the retired /api/gemini/generate-image endpoint from the UI.
  const openMissingVisualRevision = () => {
    const affected = missingVisualQuestions[0];
    if (!affected) return;
    setActiveDetailTab('student_exam');
    setAiTargetQuestionId(affected.id);
    setInlineActiveQuestionId(affected.id);
    setIsAiPanelOpen(true);
    showToast({
      type: 'warning',
      title: `Câu ${affected.order} thiếu hình dữ kiện hợp lệ`,
      description: 'Thầy/Cô chọn một câu V6 thay thế có hình đã kiểm định, xem trước rồi xác nhận ma trận. Các câu khác không thay đổi.'
    });
  };

  // Requirement IV.10: Inline Rename Exam Title at any time without altering examSequenceNumber or content
  const handleCommitTitleRename = async () => {
    setIsRenamingTitle(false);
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === activeExam.title) return;
    setIsSavingDoc(true);
    await saveExam({
      ...activeExam,
      title: trimmed,
      examSequenceNumber: activeExam.examSequenceNumber,
      updatedAt: new Date().toISOString()
    });
    setTimeout(() => setIsSavingDoc(false), 220);
    showToast({
      type: 'success',
      title: 'Đã đổi tên đề kiểm tra',
      description: 'Nội dung câu hỏi, ma trận và số thứ tự đề được giữ nguyên.'
    });
  };

  // Direct Inline Question Update on A4 Canvas
  const handleInlineUpdateQuestionField = async (
    qId: string,
    updater: (q: QuestionItem, g?: GradingItem) => {
      updatedQ: QuestionItem;
      updatedG?: Partial<GradingItem>;
      reason: string;
    }
  ) => {
    const targetQ = displayedQuestions.find((item) => item.id === qId);
    if (!targetQ) return;
    const targetG = displayedGradingGuide.find(
      (g) => g.questionId === targetQ.id || g.questionOrder === targetQ.order
    );

    const { updatedQ, updatedG, reason } = updater(targetQ, targetG);
    if(activeExam.generationSource==='v6_bank'&&(updatedQ.type!==targetQ.type||updatedQ.level!==targetQ.level||updatedQ.score!==targetQ.score)){
      setAiTargetQuestionId(targetQ.id);setStructureLevelHint(updatedQ.level);setIsManualEditOpen(true);setIsAiPanelOpen(true);
      showToast({type:'info',title:'Cần xác nhận ma trận mới',description:'Dùng mục Đổi dạng câu & ma trận để kiểm định trước khi thay đổi.'});return;
    }
    const nextHistory = appendQuestionHistorySnapshot(targetQ, targetG, reason, 'teacher');

    const mergedG: GradingItem = {
      ...targetG,
      ...updatedG,
      questionId: updatedQ.id,
      questionOrder: updatedQ.order,
      answerSummary:
        updatedG?.answerSummary ??
        (updatedQ.type === 'mcq'
          ? `Chọn phương án ${updatedQ.correctOption || 'A'}`
          : targetG?.answerSummary || 'Đáp số theo lời giải'),
      detailedSolution:
        updatedG?.detailedSolution ??
        targetG?.detailedSolution ??
        (updatedQ.type === 'mcq'
          ? `Khoanh đúng phương án ${updatedQ.correctOption || 'A'} được ${formatVietnameseDecimal(updatedQ.score)} điểm.`
          : 'Học sinh trình bày lời giải và phép tính hợp lý.'),
      unit: updatedG?.unit ?? targetG?.unit,
      score: updatedQ.score,
      maxScore: updatedQ.score,
      rubricSteps: updatedG?.rubricSteps ?? targetG?.rubricSteps
    };

    const arith = verifyQuestionArithmetic(updatedQ, mergedG);
    const rubSync = verifyQuestionGradingSync(updatedQ, mergedG);
    const topAlign = verifyQuestionTopicAlignment(updatedQ);
    const loAlign = verifyQuestionLearningObjectiveAlignment(updatedQ);
    const verifiedStatus =
      arith.status === 'failed' || !rubSync.isSynced || !topAlign.isAligned || !loAlign.isAligned
        ? 'Phát hiện lỗi'
        : arith.status === 'passed' &&
          arith.checkedExpressions > 0 &&
          rubSync.isSynced &&
          topAlign.isAligned &&
          loAlign.isAligned
        ? 'Đã kiểm chứng bằng thuật toán'
        : 'Cần giáo viên xác nhận';

    // Item 15: Detect if question numbers/content changed while an older diagram/image is still attached
    const contentChanged = updatedQ.content.trim() !== targetQ.content.trim();
    const hadVisual = Boolean(targetQ.svgDiagram?.svgMarkup || targetQ.customImageUrl);
    const visualUnchanged =
      updatedQ.svgDiagram?.svgMarkup === targetQ.svgDiagram?.svgMarkup &&
      updatedQ.customImageUrl === targetQ.customImageUrl;
    const needsImageUpdate = contentChanged && hadVisual && visualUnchanged;

    const finalQ: QuestionItem = {
      ...updatedQ,
      ...(contentChanged || JSON.stringify(updatedQ.options) !== JSON.stringify(targetQ.options) || JSON.stringify(updatedQ.verticalExpressions) !== JSON.stringify(targetQ.verticalExpressions) || JSON.stringify(updatedQ.trueFalseItems) !== JSON.stringify(targetQ.trueFalseItems) || JSON.stringify(updatedQ.fillBlankItems) !== JSON.stringify(targetQ.fillBlankItems) || JSON.stringify(updatedQ.matchingPairs) !== JSON.stringify(targetQ.matchingPairs) || updatedQ.correctOption !== targetQ.correctOption || !visualUnchanged ? {v6BankFingerprint: undefined, contentFingerprint: undefined} : {}),
      isDuplicateCopy:
        updatedQ.content.trim() !== targetQ.content.trim() ? false : updatedQ.isDuplicateCopy,
      verifiedStatus,
      imageNeedsUpdate: needsImageUpdate ? true : updatedQ.imageNeedsUpdate,
      questionHistory: nextHistory
    };

    if (needsImageUpdate) {
      setStaleImageQuestionIds((prev) => new Set([...prev, qId]));
      showToast({
        type: 'warning',
        title: `Lưu ý đồng bộ hình vẽ Câu ${finalQ.order}`,
        description: 'Số liệu hoặc nội dung câu hỏi đã thay đổi. Hình minh họa đã được đánh dấu cần cập nhật.'
      });
    }

    const nextQuestions = displayedQuestions.map((item) =>
      item.id === qId ? finalQ : item
    );
    const nextGrading = displayedGradingGuide.map((g) =>
      g.questionId === qId || g.questionOrder === finalQ.order ? mergedG : g
    );

    await applyUpdatedQuestionsAndGrading(nextQuestions, nextGrading, reason);
  };

  // Insert a snippet or wrap selected text (bold, italic, math symbol, fraction) into the currently active inline question (Fix #33)
  const handleInsertSnippetIntoActiveQuestion = async (snippet: string) => {
    const targetId = inlineActiveQuestionId || activeExam.questions[0]?.id;
    if (!targetId) return;

    const activeEl = document.activeElement as HTMLTextAreaElement | null;
    if (
      activeEl &&
      activeEl.tagName === 'TEXTAREA' &&
      typeof activeEl.selectionStart === 'number' &&
      typeof activeEl.selectionEnd === 'number'
    ) {
      const start = activeEl.selectionStart;
      const end = activeEl.selectionEnd;
      const currentVal = activeEl.value;
      const selected = currentVal.slice(start, end);

      let replacement = snippet;
      if (snippet === '**in đậm**' || snippet === '**...**') {
        replacement = selected ? `**${selected}**` : '**in đậm**';
      } else if (snippet === '*in nghiêng*') {
        replacement = selected ? `*${selected}*` : '*in nghiêng*';
      }

      const nextContent = currentVal.slice(0, start) + replacement + currentVal.slice(end);
      await handleInlineUpdateQuestionField(targetId, (q) => ({
        updatedQ: { ...q, content: nextContent },
        reason: `Định dạng văn bản Câu ${q.order}`
      }));

      setTimeout(() => {
        try {
          activeEl.focus();
          const newCursor = start + replacement.length;
          activeEl.setSelectionRange(newCursor, newCursor);
        } catch {
          // ignore
        }
      }, 40);
      return;
    }

    await handleInlineUpdateQuestionField(targetId, (q) => ({
      updatedQ: {
        ...q,
        content: `${q.content}${q.content.endsWith(' ') ? '' : ' '}${snippet}`
      },
      reason: `Chèn ký hiệu "${snippet}" vào Câu ${q.order}`
    }));
  };

  // Move Question Up / Down on A4 Canvas
  const handleMoveQuestion = async (qOrder: number, direction: 'up' | 'down') => {
    const idx = qOrder - 1;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= displayedQuestions.length) return;

    const reordered = [...displayedQuestions];
    const temp = reordered[idx];
    reordered[idx] = reordered[swapIdx];
    reordered[swapIdx] = temp;

    const normalizedQuestions = reordered.map((q, i) => ({
      ...q,
      order: i + 1
    }));

    const normalizedGrading = normalizedQuestions.map((q) => {
      const found = displayedGradingGuide.find((g) => g.questionId === q.id);
      return (
        found
          ? { ...found, questionOrder: q.order }
          : {
              questionId: q.id,
              questionOrder: q.order,
              answerSummary: q.type === 'mcq' ? `Chọn phương án ${q.correctOption || 'A'}` : '',
              detailedSolution: '',
              score: q.score
            }
      );
    });

    await applyUpdatedQuestionsAndGrading(
      normalizedQuestions,
      normalizedGrading,
      `Di chuyển Câu ${qOrder} ${direction === 'up' ? 'lên' : 'xuống'}`
    );
  };

  // Item 13 & 18: Generate a single question via AI with preview & teacher confirmation (never silently insert sample fallback data)
  const handleInsertQuestionAfter = async (afterQuestion: QuestionItem) => {
    const requestKey = `add_q:${activeExamCode}:${afterQuestion.id}`;
    if (isGeneratingInsertedQuestion || inFlightAiKeysRef.current.has(requestKey)) {
      return;
    }

    inFlightAiKeysRef.current.add(requestKey);
    setIsGeneratingInsertedQuestion(true);
    setInsertQuestionError(null);
    setPendingInsertedQuestion(null);
    setIsAiPanelOpen(true);

    const insertIdx = afterQuestion.order;
    const existingFps = displayedQuestions.map((item) =>
      computeQuestionFingerprint(item.content)
    );

    try {
      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await bankFetch(bankApiPath(user?.uid, 'chat'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'generate_single_question',
          slotSpec: {
            positionOrder: insertIdx + 1,
            type: afterQuestion.type,
            level: afterQuestion.level,
            score: afterQuestion.score,
            topic: afterQuestion.topic || 'Số và phép tính',
            subtopic: afterQuestion.subtopic || `Bài ${afterQuestion.lessonId || 1}`,
            lessonIds: [afterQuestion.lessonId || 1],
            learningObjective:
              afterQuestion.learningObjective ||
              'Vận dụng kiến thức Toán 4 trong phạm vi đã học'
          },
          currentConfig: {
            ...(activeExam.config || {}),
            aiTone: activeExam.config?.aiTone || teacherProfile?.aiTone
          },
          aiTone: activeExam.config?.aiTone || teacherProfile?.aiTone,
          excludeFingerprints: existingFps
        })
      });

      const data = await parseV6JsonResponse<{
        error?: string;
        question?: QuestionItem;
        gradingItem?: GradingItem;
        grading?: GradingItem;
      }>(res);
      if (data?.error || !data?.question || !(data?.gradingItem || data?.grading)) {
        throw new Error(
          data?.error ||
            'Chưa thể tạo câu hỏi mới từ AI lúc này. Hệ thống không tự chèn câu mẫu khi chưa có xác nhận.'
        );
      }

      copyIdCounterRef.current += 1;
      const newId = `q-insert-${afterQuestion.order}-${copyIdCounterRef.current}`;
      const genQ = data.question as QuestionItem;
      const genG = (data.gradingItem || data.grading) as GradingItem;

      const candidateQ: QuestionItem = {
        ...genQ,
        id: newId,
        order: insertIdx + 1,
        type: genQ.type || afterQuestion.type,
        level: genQ.level || afterQuestion.level,
        topic: genQ.topic || afterQuestion.topic,
        subtopic: genQ.subtopic || afterQuestion.subtopic,
        lessonId: genQ.lessonId || afterQuestion.lessonId,
        learningObjective: genQ.learningObjective || afterQuestion.learningObjective,
        score: Number(genQ.score) || afterQuestion.score,
        sourceReason: 'Tham chiếu yêu cầu cần đạt'
      };

      const newG: GradingItem = {
        ...genG,
        questionId: newId,
        questionOrder: insertIdx + 1,
        answerSummary:
          genG.answerSummary ||
          (candidateQ.type === 'mcq'
            ? `Chọn phương án ${candidateQ.correctOption || 'A'}`
            : 'Đáp số theo lời giải'),
        detailedSolution:
          genG.detailedSolution ||
          (candidateQ.type === 'mcq'
            ? `Khoanh đúng phương án ${candidateQ.correctOption || 'A'} được ${formatVietnameseDecimal(candidateQ.score)} điểm.`
            : 'Học sinh trình bày lời giải và phép tính hợp lý.'),
        unit: genG.unit,
        score: candidateQ.score,
        rubricSteps: genG.rubricSteps
      };

      const arith = verifyQuestionArithmetic(candidateQ, newG);
      const rubSync = verifyQuestionGradingSync(candidateQ, newG);
      const loAlign = verifyQuestionLearningObjectiveAlignment(candidateQ);
      const isVerified =
        arith.status !== 'failed' && rubSync.isSynced && loAlign.isAligned;
      const verificationNotes = [
        ...(arith.status === 'failed' ? arith.errors : []),
        ...(!rubSync.isSynced ? rubSync.issues : []),
        ...(!loAlign.isAligned && loAlign.reason ? [loAlign.reason] : [])
      ];

      const verifiedStatus = !isVerified
        ? 'Phát hiện lỗi'
        : arith.status === 'passed' && arith.checkedExpressions > 0
          ? 'Đã kiểm chứng bằng thuật toán'
          : 'AI đã rà soát';

      setPendingInsertedQuestion({
        afterQuestionOrder: afterQuestion.order,
        targetExamCode: activeExamCode,
        question: {
          ...candidateQ,
          verifiedStatus
        },
        grading: newG,
        isVerified,
        verificationNotes
      });

      showToast({
        type: 'info',
        title: `Đã tạo bản xem trước câu hỏi mới (dự kiến Câu ${insertIdx + 1})`,
        description:
          'Thầy/Cô vui lòng kiểm tra đề bài, đáp án trong khung Trợ lý AI và bấm "Xác nhận thêm vào đề".'
      });
    } catch (err: unknown) {
      const msg = isBackendConnectionError(err)
        ? 'Tính năng nhờ AI viết thêm câu hỏi tự do cần máy chủ AI bên ngoài. Trên trang web tĩnh, Thầy/Cô có thể chèn câu thủ công hoặc dùng chức năng "Đổi dạng câu & ma trận" bằng ngân hàng V6 trên trình duyệt.'
        : err instanceof Error
          ? err.message
          : 'Không thể kết nối AI để sinh câu hỏi mới lúc này.';
      setInsertQuestionError({
        afterQuestion,
        message: msg
      });
      showToast({
        type: 'error',
        title: 'Chưa thể sinh câu hỏi mới bằng AI',
        description: msg
      });
    } finally {
      inFlightAiKeysRef.current.delete(requestKey);
      setIsGeneratingInsertedQuestion(false);
    }
  };

  const handleConfirmInsertPendingQuestion = async () => {
    if (!pendingInsertedQuestion) return;
    if (pendingInsertedQuestion.targetExamCode !== activeExamCode) {
      showToast({
        type: 'warning',
        title: `Câu hỏi xem trước thuộc Mã đề ${pendingInsertedQuestion.targetExamCode}`,
        description: `Vui lòng chuyển về Mã đề ${pendingInsertedQuestion.targetExamCode} trước khi xác nhận chèn.`
      });
      return;
    }
    if (!pendingInsertedQuestion.isVerified) {
      showToast({
        type: 'error',
        title: 'Câu hỏi đề xuất chưa đạt kiểm tra đáp án',
        description:
          pendingInsertedQuestion.verificationNotes[0] ||
          'Vui lòng bấm "Tạo lại câu khác" trước khi đưa vào đề.'
      });
      return;
    }

    const insertIdx = pendingInsertedQuestion.afterQuestionOrder;
    const newQ = pendingInsertedQuestion.question;
    const newG = pendingInsertedQuestion.grading;

    const nextQuestions = [
      ...displayedQuestions.slice(0, insertIdx),
      newQ,
      ...displayedQuestions.slice(insertIdx)
    ].map((q, i) => ({ ...q, order: i + 1 }));

    const nextGrading = nextQuestions.map((q) => {
      if (q.id === newQ.id) return { ...newG, questionOrder: q.order };
      const existing = displayedGradingGuide.find((g) => g.questionId === q.id);
      return existing
        ? { ...existing, questionOrder: q.order }
        : {
            questionId: q.id,
            questionOrder: q.order,
            answerSummary: '',
            detailedSolution: '',
            score: q.score
          };
    });

    const nextTotalScore = nextQuestions.reduce((sum, q) => sum + (Number(q.score) || 0), 0);

    await applyUpdatedQuestionsAndGrading(
      nextQuestions,
      nextGrading,
      `Xác nhận thêm Câu ${insertIdx + 1} (tổng ${formatVietnameseDecimal(nextTotalScore)}đ)`
    );

    setPendingInsertedQuestion(null);
    setAiTargetQuestionId(newQ.id);
    showToast({
      type: 'success',
      title: `Đã thêm Câu ${insertIdx + 1} vào Mã đề ${activeExamCode}`,
      description: `Đề hiện có ${nextQuestions.length} câu (tổng ${formatVietnameseDecimal(nextTotalScore)}đ).`
    });
  };

  // Handle Device Image Upload with Format Validation & Automatic Compression (Fix #48 & #49)
  const handleUploadQuestionImageFile = (q: QuestionItem, file?: File) => {
    if (!file) return;
    const validTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
    if (!validTypes.includes(file.type)) {
      showToast({
        type: 'warning',
        title: 'Định dạng ảnh không hợp lệ',
        description: 'Vui lòng chọn file ảnh PNG, JPG, WEBP hoặc SVG.'
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) return;

      // Compress & resize large raster images to max 860px width so Firestore stays lean
      const optimizeDataUrl = (srcUrl: string): Promise<string> =>
        new Promise((resolve) => {
          if (file.type === 'image/svg+xml' || srcUrl.length < 110_000) {
            resolve(srcUrl);
            return;
          }
          const img = new Image();
          img.onload = () => {
            const maxW = 860;
            const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
            const w = Math.max(120, Math.round(img.naturalWidth * scale));
            const h = Math.max(80, Math.round(img.naturalHeight * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(srcUrl);
              return;
            }
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/png'));
          };
          img.onerror = () => resolve(srcUrl);
          img.src = srcUrl;
        });

      const optimizedUrl = await optimizeDataUrl(rawDataUrl);
      await handleInlineUpdateQuestionField(q.id, (curr) => ({
        updatedQ: {
          ...curr,
          customImageUrl: optimizedUrl,
          customImageCaption: curr.customImageCaption || `Hình minh họa Câu ${curr.order}`,
          customImageWidth: curr.customImageWidth || 280
        },
        reason: `Tải và tối ưu ảnh minh họa cho Câu ${curr.order}`
      }));
      showToast({
        type: 'success',
        title: `Đã tối ưu và chèn hình ảnh vào Câu ${q.order}`
      });
    };
    reader.readAsDataURL(file);
  };

  // Feature II.5 & Item 8: Save a verified question to Teacher's Personal Question Bank
  const handleSaveQuestionToPersonalBank = async (q: QuestionItem) => {
    const matchedG = displayedGradingGuide.find(
      (g) => g.questionId === q.id || g.questionOrder === q.order
    );
    copyIdCounterRef.current += 1;
    const newItem: PersonalQuestionBankItem = {
      id: `pbank-${copyIdCounterRef.current}-${q.order}`,
      savedAt: new Date().toISOString(),
      question: JSON.parse(JSON.stringify(q)),
      grading: matchedG
        ? JSON.parse(JSON.stringify(matchedG))
        : {
            questionId: q.id,
            questionOrder: q.order,
            answerSummary: q.type === 'mcq' ? `Chọn phương án ${q.correctOption || 'A'}` : '',
            detailedSolution: '',
            score: q.score
          },
      tags: [
        q.topic,
        `Mức ${q.level}`,
        q.type === 'mcq' ? 'Trắc nghiệm' : 'Tự luận',
        q.lessonId ? `Bài ${q.lessonId}` : 'Toán 4'
      ],
      lessonId: q.lessonId,
      learningObjective: q.learningObjective,
      level: q.level,
      type: q.type
    };

    if (!user?.uid) return;
    try {
      const result = await saveQuestionBankItemsToFirestore(user.uid,[newItem]);
      setPersonalBank(result.items);setBankCloudPending(result.syncPending);
      await updateProfile({personalQuestionBank:result.items});
    } catch(err) {
      showToast({type:'error',title:'Chưa lưu được câu hỏi trên thiết bị',description:err instanceof Error?err.message:'Kiểm tra dung lượng trình duyệt.'});return;
    }

    showToast({
      type: 'success',
      title: `Đã lưu Câu ${q.order} vào Ngân hàng câu hỏi cá nhân`,
      description: 'Thầy/Cô có thể tìm kiếm và tái sử dụng câu hỏi này trong mọi đề kiểm tra.'
    });
  };

  // Item 8: Upload & Parse Real Excel/CSV Question Bank in Exam Workspace
  const handleUploadExcelQuestionBank = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (excelBankInputRef.current) excelBankInputRef.current.value = '';

    setIsUploadingExcelBank(true);
    try {
      const base64Data: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = typeof reader.result === 'string' ? reader.result : '';
          resolve(res.includes(',') ? res.split(',')[1] : res);
        };
        reader.onerror = () => reject(new Error('Không thể đọc tệp Excel.'));
        reader.readAsDataURL(file);
      });

      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await apiFetch('/api/gemini/parse-file', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          base64Data
        })
      });

      const rawText = await res.text();
      if (!rawText || rawText.trim().startsWith('<')) {
        throw new V6ApiError(
          res.status === 404 || res.status === 405 ? 'API_ENDPOINT_NOT_FOUND' : 'INVALID_API_RESPONSE',
          'Tính năng nhập câu hỏi từ tệp Excel qua AI cần máy chủ xử lý bên ngoài. Các chức năng lập ma trận, sinh đề V6 và xuất Word/PDF vẫn hoạt động đầy đủ trên trình duyệt.',
          { status: res.status }
        );
      }
      const data = JSON.parse(rawText);
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Tệp Excel không chứa danh sách câu hỏi hợp lệ.');
      }

      const parsedItems: PersonalQuestionBankItem[] = Array.isArray(data.excelQuestionBankItems)
        ? data.excelQuestionBankItems
        : Array.isArray(data.questionBankItems)
          ? data.questionBankItems
          : [];
      if (parsedItems.length === 0) {
        throw new Error(
          'Không tìm thấy dòng câu hỏi hợp lệ trong tệp Excel. Vui lòng kiểm tra các cột: Bài học, Mức độ, Dạng câu, Nội dung câu hỏi, Đáp án.'
        );
      }

      if (!user?.uid) throw new Error('Cần đăng nhập Google.');
      const result=await saveQuestionBankItemsToFirestore(user.uid,parsedItems);
      setPersonalBank(result.items);setBankCloudPending(result.syncPending);
      await updateProfile({personalQuestionBank:result.items});

      showToast({
        type: 'success',
        title: `Đã lưu ${result.addedCount} câu mới từ "${file.name}"; ${result.duplicateCount} câu trùng`,
        description: 'Các câu hỏi đã được phân loại theo bài học, yêu cầu cần đạt, mức độ và cấu trúc giải.'
      });
    } catch (err: unknown) {
      showToast({
        type: 'error',
        title: 'Không thể nhập ngân hàng câu hỏi Excel',
        description: err instanceof Error ? err.message : 'Lỗi đọc tệp Excel'
      });
    } finally {
      setIsUploadingExcelBank(false);
    }
  };

  // Feature II.16: Voice-driven Question Editing in Right AI Panel
  const handleToggleQuestionVoiceInput = () => {
    if (typeof window === 'undefined') return;
    if (isListeningQuestionVoice) {
      if (speechRecRef.current) {
        try {
          (speechRecRef.current as { stop: () => void }).stop();
        } catch {
          // ignore
        }
      }
      setIsListeningQuestionVoice(false);
      return;
    }

    const WinSpeech = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const SpeechRec = WinSpeech.SpeechRecognition || WinSpeech.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast({
        type: 'warning',
        title: 'Trình duyệt chưa hỗ trợ micro hoặc nhận diện giọng nói tiếng Việt',
        description: 'Thầy/Cô vui lòng dùng trình duyệt Chrome/Edge hoặc nhập yêu cầu trực tiếp bằng bàn phím.'
      });
      return;
    }

    try {
      const rec = new SpeechRec();
      speechRecRef.current = rec;
      speechBaseTextRef.current = aiQuestionInstruction.trim();
      rec.lang = 'vi-VN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        let transcript = '';
        for (let i = 0; i < ev.results.length; i++) {
          transcript += ev.results[i][0].transcript;
        }
        const clean = transcript.trim();
        if (clean) {
          const base = speechBaseTextRef.current;
          setAiQuestionInstruction(base ? `${base} ${clean}` : clean);
        }
      };
      rec.onerror = () => setIsListeningQuestionVoice(false);
      rec.onend = () => setIsListeningQuestionVoice(false);
      setIsListeningQuestionVoice(true);
      rec.start();
    } catch {
      setIsListeningQuestionVoice(false);
    }
  };

  // Contextual Question-Level AI ("Sửa bằng AI")
  const handleOpenQuestionAiEditor = (q: QuestionItem) => {
    setAiTargetQuestionId(q.id);
    setIsAiPanelOpen(true);
    setTimeout(() => {
      aiInputRef.current?.focus();
    }, 150);
  };

  const computeFullQuestionStateSignature = (
    q: QuestionItem,
    grading?: GradingItem
  ): string => {
    return [
      computeQuestionFingerprint(q.content || ''),
      JSON.stringify(q.options || []),
      q.correctOption || '',
      JSON.stringify(q.trueFalseItems || []),
      JSON.stringify(q.matchingPairs || []),
      JSON.stringify(q.fillBlankItems || []),
      q.shortAnswerExpected || '',
      grading?.answerSummary || '',
      grading?.detailedSolution || '',
      JSON.stringify(grading?.rubricSteps || []),
      q.svgDiagram?.svgMarkup ? String(q.svgDiagram.svgMarkup.length) : '',
      q.customImageUrl || ''
    ].join('|');
  };

  const handleRequestQuestionAiProposal = async (
    targetQ: QuestionItem,
    instructionText?: string
  ) => {
    const prompt = (instructionText ?? aiQuestionInstruction).trim();
    const requestExamCode = activeExamCode;
    const requestQuestionId = targetQ.id;
    const requestQuestionOrder = targetQ.order;
    const matchingGrading = displayedGradingGuide.find(
      (g) => g.questionId === targetQ.id || g.questionOrder === targetQ.order
    );
    const requestBaseSignature = computeFullQuestionStateSignature(targetQ, matchingGrading);
    const requestKey = `edit_q:${requestExamCode}:${requestQuestionId}`;

    if (!prompt || isRequestingQuestionAi || inFlightAiKeysRef.current.has(requestKey)) {
      return;
    }

    inFlightAiKeysRef.current.add(requestKey);
    setIsRequestingQuestionAi(true);
    setQuestionAiError(null);
    const expandedSlots = expandMatrixToSlots(
      activeExam.matrix,
      activeExam.config || {
        semester: activeExam.semester,
        examType: activeExam.examType,
        durationMinutes: activeExam.durationMinutes,
        totalPoints: activeExam.totalPoints || 10,
        format: 'mcq_and_essay',
        learningScope: activeExam.learningScope,
        levelDistribution: { level1: 40, level2: 40, level3: 20 }
      }
    );
    const matchedSlot =
      expandedSlots.find(
        (s) => (s.order ?? s.positionOrder) === targetQ.order
      ) || null;

    try {
      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      // Item 21: Send only the target question, its grading item, its matrix slot, and minimal config
      const res = await bankFetch(bankApiPath(user?.uid, 'chat'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          examId: activeExam.id,
          examCode: requestExamCode,
          questionId: requestQuestionId,
          dataVersion: activeExam.approvedMatrixVersion || 1,
          mode: 'edit_question',
          question: targetQ,
          gradingItem: matchingGrading,
          matrixSlot: matchedSlot,
          targetExamCode: requestExamCode,
          baseContentSignature: requestBaseSignature,
          instruction: prompt,
          aiTone: activeExam.config?.aiTone || teacherProfile?.aiTone,
          currentConfig: {
            semester: activeExam.semester,
            examType: activeExam.examType,
            durationMinutes: activeExam.durationMinutes,
            aiTone: activeExam.config?.aiTone || teacherProfile?.aiTone
          }
        })
      });

      const rawText = await res.text();
      if (!rawText || rawText.trim().startsWith('<')) {
        throw new V6ApiError(
          res.status === 404 || res.status === 405 ? 'API_ENDPOINT_NOT_FOUND' : 'INVALID_API_RESPONSE',
          'Tính năng sửa câu hỏi theo câu lệnh AI tự do cần máy chủ AI bên ngoài. Trên trang web tĩnh, Thầy/Cô vẫn có thể sửa trực tiếp nội dung/đáp án hoặc đổi câu bằng ngân hàng V6 cục bộ.',
          { status: res.status }
        );
      }

      const parsed = JSON.parse(rawText);
      if (!res.ok || parsed?.error || !parsed?.proposal) {
        throw new Error(
          parsed?.error ||
            'Chưa thể tạo đề xuất chỉnh sửa cho câu hỏi này. Hệ thống giữ nguyên câu gốc.'
        );
      }

      const proposal: QuestionAiProposal = {
        ...(parsed.proposal as QuestionAiProposal),
        targetQuestionId: requestQuestionId,
        targetQuestionOrder: requestQuestionOrder,
        targetExamCode: requestExamCode,
        baseContentSignature: requestBaseSignature
      };

      // Item 19: Attach the proposal strictly to the original (requestExamCode, requestQuestionId) even if teacher switched tabs/questions
      let updatedExamCodes = activeExam.examCodes;
      let baseQuestions = activeExam.questions;

      if (requestExamCode !== '101' && activeExam.examCodes) {
        updatedExamCodes = activeExam.examCodes.map((c) =>
          c.code === requestExamCode
            ? {
                ...c,
                questions: (c.questions || []).map((q) =>
                  q.id === requestQuestionId ? { ...q, pendingAiProposal: proposal } : q
                )
              }
            : c
        );
      } else {
        baseQuestions = activeExam.questions.map((q) =>
          q.id === requestQuestionId ? { ...q, pendingAiProposal: proposal } : q
        );
      }

      await saveExam({
        ...activeExam,
        questions: baseQuestions,
        examCodes: updatedExamCodes,
        updatedAt: new Date().toISOString()
      });
      setAiQuestionInstruction('');
      showToast({
        type: 'info',
        title: `Đã có phương án đề xuất cho Câu ${requestQuestionOrder} (Mã đề ${requestExamCode})`,
        description:
          'Thầy/Cô xem khung đối chiếu và bấm "Áp dụng", "Tạo lại" hoặc "Giữ nguyên".'
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Chưa thể kết nối AI lúc này, vui lòng thử lại.';
      setQuestionAiError({
        questionId: requestQuestionId,
        questionOrder: requestQuestionOrder,
        examCode: requestExamCode,
        instruction: prompt,
        message: msg
      });
      showToast({
        type: 'error',
        title: `Chưa thể chỉnh sửa Câu ${requestQuestionOrder}`,
        description: `${msg} Câu gốc được giữ nguyên, Thầy/Cô có thể bấm "Thử lại".`
      });
    } finally {
      inFlightAiKeysRef.current.delete(requestKey);
      setIsRequestingQuestionAi(false);
    }
  };

  const handleExplainQuestionWithAi = async (q: QuestionItem) => {
    const matchingGrading = displayedGradingGuide.find(
      (g) => g.questionId === q.id || g.questionOrder === q.order
    );
    setAiQuestionInsight({
      questionId: q.id,
      mode: 'explain',
      title: `Giải thích sư phạm Câu ${q.order}`,
      body: 'Đang phân tích đề bài, phương pháp giải và lưu ý sai sót thường gặp...',
      loading: true
    });
    try {
      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await bankFetch(bankApiPath(user?.uid, 'chat'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'explain_question',
          question: q,
          gradingItem: matchingGrading,
          aiTone: activeExam.config?.aiTone || teacherProfile?.aiTone
        })
      });
      const json = await res.json().catch(() => ({}));
      const explanation =
        sanitizeDisplayText(json.explanation || json.reply) ||
        `• Mục tiêu (YCCĐ): ${q.learningObjective || q.topic}\n• Đáp án đúng: ${matchingGrading?.answerSummary || q.correctOption || 'Đang cập nhật'}\n• Hướng dẫn giải: ${matchingGrading?.detailedSolution || 'Học sinh đọc kĩ dữ kiện đề bài và thực hiện từng bước.'}`;
      setAiQuestionInsight({
        questionId: q.id,
        mode: 'explain',
        title: `Giải thích sư phạm Câu ${q.order}`,
        body: explanation,
        loading: false
      });
    } catch {
      setAiQuestionInsight({
        questionId: q.id,
        mode: 'explain',
        title: `Giải thích sư phạm Câu ${q.order}`,
        body: `• YCCĐ: ${q.learningObjective || q.topic}\n• Đáp án: ${matchingGrading?.answerSummary || q.correctOption || ''}\n• Hướng dẫn: ${matchingGrading?.detailedSolution || ''}`,
        loading: false
      });
    }
  };

  const handleAuditSingleQuestionWithAi = async (q: QuestionItem) => {
    const matchingGrading = displayedGradingGuide.find(
      (g) => g.questionId === q.id || g.questionOrder === q.order
    );
    setAiQuestionInsight({
      questionId: q.id,
      mode: 'audit',
      title: `Kiểm tra chất lượng Câu ${q.order}`,
      body: 'Đang kiểm tra YCCĐ, mức độ, phép tính, đáp án và hướng dẫn chấm...',
      loading: true
    });

    const arith = verifyQuestionArithmetic(q, matchingGrading);
    const sync = verifyQuestionGradingSync(q, matchingGrading);
    const topicCheck = verifyQuestionTopicAlignment(q);
    const objCheck = verifyQuestionLearningObjectiveAlignment(q);
    const localIssues = [
      ...(arith.errors || []),
      ...(sync.issues || []),
      ...(topicCheck.reason ? [topicCheck.reason] : []),
      ...(objCheck.reason ? [objCheck.reason] : [])
    ].filter(Boolean);

    try {
      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await bankFetch(bankApiPath(user?.uid, 'chat'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'audit_question',
          question: q,
          gradingItem: matchingGrading,
          localIssues,
          aiTone: activeExam.config?.aiTone || teacherProfile?.aiTone
        })
      });
      const json = await res.json().catch(() => ({}));
      const summaryBody =
        sanitizeDisplayText(json.report || json.reply) ||
        (localIssues.length === 0
          ? `Câu ${q.order} đạt chuẩn: khớp Mức ${q.level}, mạch "${q.topic}", phép tính và hướng dẫn chấm đồng bộ.`
          : `Cần xem lại ${localIssues.length} điểm:\n${localIssues.map((it) => `• ${it}`).join('\n')}`);
      const passed = localIssues.length === 0 && json.passed !== false;
      setAiQuestionInsight({
        questionId: q.id,
        mode: 'audit',
        title: passed ? `Câu ${q.order}: Đạt kiểm định` : `Câu ${q.order}: Cần lưu ý`,
        body: summaryBody,
        passed,
        loading: false
      });
    } catch {
      const passed = localIssues.length === 0;
      setAiQuestionInsight({
        questionId: q.id,
        mode: 'audit',
        title: passed ? `Câu ${q.order}: Đạt kiểm định` : `Câu ${q.order}: Cần lưu ý`,
        body: passed
          ? `Câu ${q.order} đạt chuẩn: khớp Mức ${q.level}, mạch "${q.topic}", phép tính và hướng dẫn chấm đồng bộ.`
          : localIssues.map((it) => `• ${it}`).join('\n'),
        passed,
        loading: false
      });
    }
  };

  // Item 3 & Item 19: Synchronously apply AI proposal across stem, options, answer summary, detailed solution, and rubric steps with strict target/signature verification
  const handleApplyQuestionAiProposal = async (q: QuestionItem) => {
    const prop = q.pendingAiProposal;
    if (!prop) return;
    if(activeExam.generationSource==='v6_bank'&&prop.proposedLevel&&prop.proposedLevel!==q.level){setStructureLevelHint(prop.proposedLevel);setIsManualEditOpen(true);setIsAiPanelOpen(true);showToast({type:'info',title:'Đề xuất đổi mức cần duyệt ma trận',description:'Hãy kiểm tra phương án câu tương ứng trong mục Đổi dạng câu & ma trận.'});return;}

    // Item 19: Verify target question and exam code binding
    if (
      (prop.targetQuestionId && prop.targetQuestionId !== q.id) ||
      (prop.targetExamCode && prop.targetExamCode !== activeExamCode)
    ) {
      showToast({
        type: 'error',
        title: 'Phát hiện lệch câu hỏi hoặc mã đề đích',
        description: `Đề xuất này dành cho Câu ${prop.targetQuestionOrder || q.order} (Mã đề ${
          prop.targetExamCode || '101'
        }). Hệ thống chặn ghi đè nhầm câu.`
      });
      return;
    }

    // Item 30: Verify that the underlying question (content, options, answer, rubric, diagram) was not modified while AI was processing
    const currentGrading = displayedGradingGuide.find(
      (g) => g.questionId === q.id || g.questionOrder === q.order
    );
    const currentFullSignature = computeFullQuestionStateSignature(q, currentGrading);
    const currentStemSignature = computeQuestionFingerprint(q.content || '');
    if (
      prop.baseContentSignature &&
      prop.baseContentSignature !== currentFullSignature &&
      prop.baseContentSignature !== currentStemSignature
    ) {
      showToast({
        type: 'warning',
        title: `Dữ liệu Câu ${q.order} đã thay đổi sau khi gửi yêu cầu AI`,
        description:
          'Nội dung, phương án, đáp án, hướng dẫn chấm hoặc hình minh họa đã được sửa trong lúc AI xử lý. Vui lòng bấm "Tạo lại" trên dữ liệu mới nhất.'
      });
      return;
    }

    if (prop.hasBlockingErrors) {
      showToast({
        type: 'error',
        title: `Chưa thể áp dụng bản đề xuất cho Câu ${q.order} do còn lỗi`,
        description:
          prop.validationIssues?.[0] ||
          'Bản đề xuất chưa khớp phép tính hoặc cấu trúc dạng câu. Hệ thống giữ nguyên câu gốc; Thầy/Cô vui lòng bấm "Tạo lại".'
      });
      return;
    }

    // Item 3 & Item 30: Ensure required fields (stem, options for MCQ, answer summary, detailed solution, and fresh rubricSteps for essay) are complete before applying
    const nextStem = (prop.proposedContent || '').trim();
    const nextAnswerSummary = (prop.proposedAnswerSummary || '').trim();
    const nextDetailedSolution = (prop.proposedDetailedSolution || '').trim();
    const isRewriteOnlyInstruction =
      /viết\s*lại|diễn\s*đạt\s*lại|rõ\s*nghĩa\s*hơn|dễ\s*hiểu\s*hơn/i.test(
        prop.instruction || ''
      ) && !/đổi\s*số|tăng|giảm/i.test(prop.instruction || '');

    if (!nextStem || !nextAnswerSummary || !nextDetailedSolution) {
      showToast({
        type: 'error',
        title: `Không thể áp dụng do thiếu dữ liệu đáp án hoặc lời giải cho Câu ${q.order}`,
        description:
          'Bản đề xuất thiếu nội dung đề bài, đáp án hoặc hướng dẫn chấm. Hệ thống giữ nguyên câu gốc.'
      });
      return;
    }

    if (
      (q.type === 'essay' || q.type === 'word_problem') &&
      !isRewriteOnlyInstruction &&
      (!Array.isArray(prop.proposedRubricSteps) || prop.proposedRubricSteps.length === 0)
    ) {
      showToast({
        type: 'error',
        title: `Thiếu bước chấm điểm mới cho Câu ${q.order}`,
        description:
          'Câu tự luận đã thay đổi nội dung/số liệu nhưng đề xuất chưa có các bước chấm điểm mới (rubricSteps). Hệ thống giữ nguyên câu gốc.'
      });
      return;
    }

    if (
      q.type === 'mcq' &&
      (!Array.isArray(prop.proposedOptions) ||
        prop.proposedOptions.length !== 4 ||
        !prop.proposedCorrectOption)
    ) {
      showToast({
        type: 'error',
        title: `Không thể áp dụng do thiếu phương án trắc nghiệm A, B, C, D cho Câu ${q.order}`,
        description: 'Hệ thống giữ nguyên câu gốc. Thầy/Cô vui lòng bấm "Tạo lại".'
      });
      return;
    }

    const candidateQ: QuestionItem = {
      ...q,
      level: prop.proposedLevel || q.level,
      content: nextStem,
      options:
        q.type === 'mcq' && prop.proposedOptions && prop.proposedOptions.length === 4
          ? prop.proposedOptions
          : q.options,
      correctOption:
        q.type === 'mcq' && prop.proposedCorrectOption
          ? prop.proposedCorrectOption
          : q.correctOption,
      trueFalseItems:
        q.type === 'true_false' && prop.proposedTrueFalseItems
          ? prop.proposedTrueFalseItems
          : q.trueFalseItems,
      matchingPairs:
        q.type === 'matching' && prop.proposedMatchingPairs
          ? prop.proposedMatchingPairs
          : q.matchingPairs,
      fillBlankItems:
        q.type === 'fill_blank' && prop.proposedFillBlankItems
          ? prop.proposedFillBlankItems
          : q.fillBlankItems,
      shortAnswerExpected:
        q.type === 'short_answer' && prop.proposedShortAnswerExpected
          ? prop.proposedShortAnswerExpected
          : q.shortAnswerExpected,
      verticalExpressions:
        q.type === 'vertical_calc' && prop.proposedVerticalExpressions
          ? prop.proposedVerticalExpressions
          : q.verticalExpressions
    };

    const candidateG: GradingItem = {
      questionId: q.id,
      questionOrder: q.order,
      score: q.score,
      unit: currentGrading?.unit,
      answerSummary:
        nextAnswerSummary ||
        (q.type === 'mcq'
          ? `Chọn phương án ${prop.proposedCorrectOption || q.correctOption || 'A'}`
          : currentGrading?.answerSummary || ''),
      detailedSolution: nextDetailedSolution || currentGrading?.detailedSolution || '',
      rubricSteps:
        prop.proposedRubricSteps && prop.proposedRubricSteps.length > 0
          ? prop.proposedRubricSteps
          : isRewriteOnlyInstruction
            ? currentGrading?.rubricSteps
            : undefined
    };

    const syncCheck = verifyQuestionGradingSync(candidateQ, candidateG);
    const arithCheck = verifyQuestionArithmetic(candidateQ, candidateG);
    if (!syncCheck.isSynced || arithCheck.status === 'failed') {
      showToast({
        type: 'error',
        title: `Phát hiện lệch đồng bộ giữa đề bài và hướng dẫn chấm ở Câu ${q.order}`,
        description:
          arithCheck.errors[0] ||
          syncCheck.issues[0] ||
          'Hệ thống giữ nguyên câu gốc để bảo toàn tính chính xác.'
      });
      return;
    }

    const hasVisual = Boolean(q.svgDiagram?.svgMarkup || q.diagramSvg || q.customImageUrl);
    const contentChanged = nextStem !== q.content.trim();
    const isNumberChanged = !isRewriteOnlyInstruction && contentChanged;

    await handleInlineUpdateQuestionField(q.id, (curr) => ({
      updatedQ: {
        ...candidateQ,
        imageNeedsUpdate: hasVisual && isNumberChanged ? true : curr.imageNeedsUpdate,
        sourceReason: isRewriteOnlyInstruction
          ? 'Biến đổi ngữ cảnh từ dạng bài đã có'
          : 'Biến đổi số liệu từ dạng bài đã có',
        pendingAiProposal: undefined
      },
      updatedG: {
        answerSummary: candidateG.answerSummary,
        detailedSolution: candidateG.detailedSolution,
        rubricSteps: candidateG.rubricSteps
      },
      reason: `Sửa bằng AI (${prop.instruction})`
    }));

    setQuestionAiError(null);
    showToast({
      type: 'success',
      title: `Đã áp dụng đề xuất AI cho Câu ${q.order}`,
      description: 'Đề bài, đáp án, lời giải và các bước chấm điểm đã được cập nhật đồng bộ.'
    });
  };

  const handleDismissQuestionAiProposal = async (q: QuestionItem) => {
    const nextQuestions = displayedQuestions.map((item) =>
      item.id === q.id ? { ...item, pendingAiProposal: undefined } : item
    );
    let updatedExamCodes = activeExam.examCodes;
    let baseQuestions = activeExam.questions;
    if (activeExamCode !== '101' && activeCodeVariant) {
      updatedExamCodes = (activeExam.examCodes || []).map((c) =>
        c.code === activeExamCode ? { ...c, questions: nextQuestions } : c
      );
    } else {
      baseQuestions = nextQuestions;
    }
    await saveExam({
      ...activeExam,
      questions: baseQuestions,
      examCodes: updatedExamCodes,
      updatedAt: new Date().toISOString()
    });
  };

  // Restore a Single Question from its Per-Question History
  const handleRestoreQuestionFromHistory = async (
    q: QuestionItem,
    entry: QuestionHistoryEntry
  ) => {
    await handleInlineUpdateQuestionField(q.id, (curr) => ({
      updatedQ: {
        ...curr,
        content: entry.previousContent,
        level: entry.previousLevel || curr.level,
        options: entry.previousOptions
          ? JSON.parse(JSON.stringify(entry.previousOptions))
          : curr.options,
        correctOption: entry.previousCorrectOption || curr.correctOption,
        trueFalseItems: entry.previousTrueFalseItems
          ? JSON.parse(JSON.stringify(entry.previousTrueFalseItems))
          : curr.trueFalseItems,
        matchingPairs: entry.previousMatchingPairs
          ? JSON.parse(JSON.stringify(entry.previousMatchingPairs))
          : curr.matchingPairs,
        fillBlankItems: entry.previousFillBlankItems
          ? JSON.parse(JSON.stringify(entry.previousFillBlankItems))
          : curr.fillBlankItems,
        shortAnswerExpected: entry.previousShortAnswerExpected ?? curr.shortAnswerExpected,
        verticalExpressions: entry.previousVerticalExpressions
          ? [...entry.previousVerticalExpressions]
          : curr.verticalExpressions,
        score: entry.previousScore || curr.score,
        svgDiagram: entry.previousSvgDiagram,
        customImageUrl: entry.previousCustomImageUrl,
        pendingAiProposal: undefined
      },
      updatedG: {
        answerSummary: entry.previousAnswerSummary,
        detailedSolution: entry.previousDetailedSolution,
        rubricSteps: entry.previousRubricSteps
          ? JSON.parse(JSON.stringify(entry.previousRubricSteps))
          : undefined
      },
      reason: `Khôi phục Câu ${curr.order} về bản lưu lúc ${new Date(entry.timestamp).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit'
      })}`
    }));
    setQuestionHistoryModalTarget(null);
    showToast({
      type: 'success',
      title: `Đã khôi phục Câu ${q.order} về phiên bản trước!`
    });
  };

  // Duplicate question with explicit duplicate warning flag
  const handleDuplicateQuestion = async (q: QuestionItem) => {
    const newOrder = displayedQuestions.length + 1;
    copyIdCounterRef.current += 1;
    const copyId = `q-copy-${newOrder}-${copyIdCounterRef.current}`;

    const copyQ: QuestionItem = {
      ...q,
      id: copyId,
      order: newOrder,
      isDuplicateCopy: true,
      sourceReason: 'Biến đổi số liệu từ dạng bài đã có',
      verifiedStatus: 'Cần giáo viên xác nhận',
      questionHistory: []
    };

    const sourceGrading = displayedGradingGuide.find(
      (g) => g.questionId === q.id || g.questionOrder === q.order
    );

    const copyGrading: GradingItem = {
      questionId: copyId,
      questionOrder: newOrder,
      answerSummary: sourceGrading?.answerSummary || `Chọn phương án ${q.correctOption || 'A'}`,
      detailedSolution:
        sourceGrading?.detailedSolution || 'Cần cập nhật lời giải theo số liệu mới.',
      unit: sourceGrading?.unit,
      score: copyQ.score,
      rubricSteps: sourceGrading?.rubricSteps
    };

    const updatedQuestions = [...displayedQuestions, copyQ];
    const updatedGrading = [...displayedGradingGuide, copyGrading];

    await applyUpdatedQuestionsAndGrading(
      updatedQuestions,
      updatedGrading,
      `Nhân bản Câu ${q.order} thành Câu ${newOrder}`
    );

    showToast({
      type: 'warning',
      title: `Đã nhân bản thành Câu ${newOrder}`,
      description: 'Để thay nội dung câu, Thầy/Cô mở công cụ Thay câu và chọn YCCĐ, mức độ, dạng câu phù hợp.'
    });
  };

  // Confirm delete question and re-index both questions & grading guide
  const handleConfirmDeleteQuestion = async () => {
    if (!questionToDelete) return;
    const deletedOrder = questionToDelete.order;
    const deletedId = questionToDelete.id;

    const updatedQuestions = displayedQuestions
      .filter((q) => q.id !== deletedId)
      .map((q, idx) => ({ ...q, order: idx + 1 }));

    const updatedGrading = displayedGradingGuide
      .filter((g) => g.questionId !== deletedId && g.questionOrder !== deletedOrder)
      .map((g, idx) => ({
        ...g,
        questionId: updatedQuestions[idx]?.id || g.questionId,
        questionOrder: idx + 1
      }));

    await applyUpdatedQuestionsAndGrading(
      updatedQuestions,
      updatedGrading,
      `Xóa Câu ${deletedOrder}`
    );

    setQuestionToDelete(null);
    showToast({
      type: 'warning',
      title: `Đã xóa Câu ${deletedOrder}`,
      description: 'Thứ tự câu và hướng dẫn chấm đã được tự động đánh số lại.'
    });
  };

  // Item 4: Audit and save report independently for the currently active exam code (101 vs 102/103/104)
  const handleReRunQualityAudit = async () => {
    setIsAuditing(true);
    const targetCode = activeExamCode;
    const isCodeVariant = targetCode !== '101' && Boolean(activeCodeVariant);
    const targetQuestions = isCodeVariant
      ? activeCodeVariant?.questions || []
      : activeExam.questions || [];
    const targetGrading = isCodeVariant
      ? activeCodeVariant?.gradingGuide || []
      : activeExam.gradingGuide || [];

    setTimeout(async () => {
      const freshAudit = runComprehensiveExamAudit({
        ...activeExam,
        questions: targetQuestions,
        gradingGuide: targetGrading
      });
      const scoreCheck = validateExamScore(targetQuestions, activeExam.totalPoints || 10);
      const hasErrors =
        !scoreCheck.isValid ||
        freshAudit.isCalculationsCorrect === 'Phát hiện lỗi' ||
        freshAudit.isRubricSynced === 'Phát hiện lỗi' ||
        freshAudit.isDuplicateFree === 'Phát hiện lỗi';

      const updatedExamCodes = activeExam.examCodes
        ? activeExam.examCodes.map((c) =>
            c.code === targetCode
              ? {
                  ...c,
                  qualityAudit: freshAudit
                }
              : c
          )
        : undefined;

      const updatedExam: MathExam = {
        ...activeExam,
        // Never overwrite Code 101's root qualityAudit when auditing Code 102
        qualityAudit: !isCodeVariant ? freshAudit : activeExam.qualityAudit,
        examCodes: updatedExamCodes,
        workflowStatus: !isCodeVariant
          ? hasErrors
            ? 'Cần điều chỉnh ma trận'
            : activeExam.isSampleData
              ? 'Dữ liệu mẫu'
              : 'Đã rà soát'
          : activeExam.workflowStatus,
        updatedAt: new Date().toISOString()
      };
      await saveExam(updatedExam);
      setIsAuditing(false);
      showToast({
        type: hasErrors ? 'warning' : 'success',
        title: hasErrors
          ? `Đã hoàn tất rà soát Mã đề ${targetCode} — Phát hiện mục cần chỉnh sửa`
          : `Đã kiểm tra lại Mã đề ${targetCode}!`,
        description: `Đã rà soát độc lập ${targetQuestions.length} câu hỏi, phép tính, đơn vị và biểu điểm của Mã đề ${targetCode}.`
      });
    }, 220);
  };

  const handleJumpToAuditTarget = (questionId?: string, questionOrder?: number, matrixRowId?: string) => {
    if (matrixRowId && !questionId && !questionOrder) {
      setHighlightedMatrixRowId(matrixRowId);
      setActiveDetailTab('matrix');
      return;
    }
    const targetQ = displayedQuestions.find(
      (q) => (questionId && q.id === questionId) || (questionOrder && q.order === questionOrder)
    );
    if (targetQ) {
      setActiveDetailTab('student_exam');
      setShowStudentPreviewClean(false);
      setInlineActiveQuestionId(targetQ.id);
      setAiTargetQuestionId(targetQ.id);
      setTimeout(() => {
        const el = document.querySelector(`[data-testid="a4-question-block-${targetQ.order}"]`);
        if (el && 'scrollIntoView' in el) {
          (el as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 120);
    } else if (matrixRowId) {
      setHighlightedMatrixRowId(matrixRowId);
      setActiveDetailTab('matrix');
    }
  };

  const handleTeacherReviewQuestion = async (q:QuestionItem,checked:boolean) => {
    const g=displayedGradingGuide.find(g=>g.questionId===q.id||g.questionOrder===q.order);
    if(checked&&!g){showToast({type:'warning',title:'Thiếu hướng dẫn chấm: chưa thể xác nhận.'});return;}
    const updated={...q,teacherReview:checked?{signature:questionReviewSignature(q,g),reviewedAt:new Date().toISOString(),reviewedBy:activeExam.userId}:undefined};
    const questions=displayedQuestions.map(x=>x.id===q.id?updated:x);
    await saveExam({...activeExam,
      questions:activeExamCode==='101'?questions:activeExam.questions,
      examCodes:activeExam.examCodes?.map(v=>v.code===activeExamCode?{...v,questions,isApproved:false}:v),
      approvalStatusByCode:{...activeExam.approvalStatusByCode,[activeExamCode]:{isApproved:false}},
      workflowStatus:activeExamCode==='101'?'Đề nháp':activeExam.workflowStatus,
      updatedAt:new Date().toISOString()
    },{snapshotReason:`Giáo viên ${checked?'xác nhận':'bỏ xác nhận'} câu ${q.order}`});
  };

  const handleApproveExamFinal = async () => {
    const pending=pendingTeacherQuestions(displayedQuestions,displayedGradingGuide,activeExam.userId);
    if(pending.length){
      setAiTargetQuestionId(pending[0].id);
      setIsAiPanelOpen(true);
      setShowQuestionReviewBox(true);
      showToast({type:'warning',title:`Còn ${pending.length} câu chưa được giáo viên thẩm định.`,description:'Đã mở nút Thẩm định câu trong mục Sửa từng câu để Thầy/Cô đối chiếu và xác nhận.'});return;
    }
    const targetCode = activeExamCode;
    const isCodeVariant = targetCode !== '101' && Boolean(activeCodeVariant);
    const currentExamSlice: MathExam = {
      ...activeExam,
      questions: displayedQuestions,
      gradingGuide: displayedGradingGuide
    };
    const freshAudit = runComprehensiveExamAudit(currentExamSlice);
    // Validate with a temporary approved state to check if any real content/math/sync blockers remain
    const tempApprovedExam: MathExam = {
      ...activeExam,
      workflowStatus: !isCodeVariant ? 'Đã duyệt' : activeExam.workflowStatus,
      approvalStatusByCode: {
        ...(activeExam.approvalStatusByCode || {}),
        [targetCode]: { isApproved: true, approvedAt: new Date().toISOString() }
      }
    };
    const exportCheck = validateExamForExport(tempApprovedExam, 'full_pack', targetCode);
    if (!exportCheck.canExport || freshAudit.hasBlockingErrors) {
      showToast({
        type: 'warning',
        title: `Chưa thể phê duyệt Mã đề ${targetCode} do còn lỗi cần khắc phục`,
        description:
          exportCheck.blockers[0] ||
          freshAudit.notes[0] ||
          'Thầy/Cô vui lòng kiểm tra và sửa các mục báo lỗi trước khi phê duyệt.'
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedExamCodes = activeExam.examCodes
      ? activeExam.examCodes.map((c) =>
          c.code === targetCode
            ? {
                ...c,
                qualityAudit: freshAudit,
                isApproved:true, approvedAt:nowIso, approvedByUid:user?.uid
              }
            : c
        )
      : undefined;

    const approvedExam: MathExam = {
      ...activeExam,
      qualityAudit: !isCodeVariant ? freshAudit : activeExam.qualityAudit,
      examCodes: updatedExamCodes,
      workflowStatus: !isCodeVariant ? 'Đã duyệt' : activeExam.workflowStatus,
      approvedAt: !isCodeVariant ? nowIso : activeExam.approvedAt,
      approvedByUid: !isCodeVariant ? user?.uid : activeExam.approvedByUid,
      approvalStatusByCode: {
        ...(activeExam.approvalStatusByCode || {}),
        [targetCode]: {
          isApproved: true,
          approvedAt: nowIso,
          approvedByUid: user?.uid,
          auditSignature: examApprovalSignature({...activeExam,examCodes:updatedExamCodes},targetCode)
        }
      },
      updatedAt: nowIso
    };
    await saveExam(approvedExam, {
      snapshotReason: `Giáo viên phê duyệt Mã đề ${targetCode}`
    });
    showToast({
      type: 'success',
      title: `Đã phê duyệt Mã đề ${targetCode}!`,
      description: `Mã đề ${targetCode} đã vượt qua kiểm định chất lượng và sẵn sàng tải xuống chính thức.`
    });
  };

  const handleRunPedagogicalReview = async () => {
    setIsAiReviewing(true);
    setIsAiPanelOpen(true);
    try {
      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await bankFetch(bankApiPath(user?.uid, 'chat'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'pedagogical_review',
          questions: activeExam.questions,
          gradingGuide: activeExam.gradingGuide,
          currentConfig: activeExam.config
        })
      });

      const parsed = await parseV6JsonResponse<{
        overallComment?: string;
        suggestions?: QuestionPedagogicalSuggestion[];
      }>(res);
      setAiReviewComment(
        parsed.overallComment ||
          'Đã rà soát diễn đạt, tính phù hợp lứa tuổi lớp 4, độ nhiễu phương án và hướng dẫn chấm.'
      );
      setAiSuggestions(Array.isArray(parsed.suggestions) ? parsed.suggestions : []);
      showToast({
        type: 'info',
        title: 'Đã hoàn tất Rà soát cùng AI',
        description:
          Array.isArray(parsed.suggestions) && parsed.suggestions.length > 0
            ? `Có ${parsed.suggestions.length} gợi ý tinh chỉnh sư phạm để Thầy/Cô tham khảo.`
            : 'Không phát hiện vấn đề diễn đạt cần chỉnh sửa.'
      });
    } catch (err) {
      console.warn('Pedagogical review error:', err);
      showToast({
        type: 'warning',
        title: 'Chưa thể kết nối dịch vụ Rà soát cùng AI lúc này',
        description: isBackendConnectionError(err)
          ? 'Tính năng góp ý diễn đạt bằng AI cần máy chủ AI bên ngoài; bộ kiểm định toán học, tổng điểm và đối khớp đáp án V6 vẫn chạy trực tiếp trên trình duyệt.'
          : err instanceof Error
            ? err.message
            : undefined
      });
    } finally {
      setIsAiReviewing(false);
    }
  };

  const handleApplyAiSuggestion = async (sug: QuestionPedagogicalSuggestion) => {
    const targetQ = displayedQuestions.find(
      (q) => q.id === sug.questionId || q.order === sug.questionOrder
    );
    if (!targetQ) return;

    const rawSug = sug as unknown as {
      proposedContent?: string;
      suggestedContent?: string;
      proposedAnswerSummary?: string;
      suggestedAnswerSummary?: string;
      proposedSolution?: string;
      suggestedDetailedSolution?: string;
      suggestedOptions?: QuestionOption[];
    };

    const newContent = rawSug.proposedContent || rawSug.suggestedContent || targetQ.content;
    const newAnswerSummary = rawSug.proposedAnswerSummary || rawSug.suggestedAnswerSummary;
    const newSolution = rawSug.proposedSolution || rawSug.suggestedDetailedSolution;

    await handleInlineUpdateQuestionField(targetQ.id, (curr, currG) => ({
      updatedQ: {
        ...curr,
        content: newContent,
        options:
          rawSug.suggestedOptions && rawSug.suggestedOptions.length === 4
            ? rawSug.suggestedOptions
            : curr.options
      },
      updatedG: {
        answerSummary: newAnswerSummary || currG?.answerSummary,
        detailedSolution: newSolution || currG?.detailedSolution
      },
      reason: `Áp dụng rà soát sư phạm AI cho Câu ${curr.order}`
    }));

    setAiSuggestions((prev) => prev.filter((s) => s.questionOrder !== sug.questionOrder));
    showToast({
      type: 'success',
      title: `Đã áp dụng đề xuất cho Câu ${targetQ.order}`
    });
  };

  // Item 12: Generate Code 102 (and additional codes) via the AI + approved matrix pipeline with cross-code duplicate checks
  const handleGenerateDualExamCodes = async (requestedCount?: number) => {
    const countToBuild = requestedCount || targetCodeCount || 2;
    if (!requestedCount && activeExam.examCodes && activeExam.examCodes.length >= 2) {
      setIsCompareCodesOpen(true);
      return;
    }

    setIsGeneratingDualCodes(true);
    try {
      const baseConfig = activeExam.config || {
        semester: activeExam.semester,
        examType: activeExam.examType,
        durationMinutes: activeExam.durationMinutes,
        totalPoints: activeExam.totalPoints,
        format: 'mcq_and_essay' as const,
        learningScope: activeExam.learningScope,
        levelDistribution: { level1: 40, level2: 40, level3: 20 }
      };

      const accumulatedFingerprints = activeExam.questions.map((q) =>
        computeQuestionFingerprint(q.content)
      );
      const accumulatedQuestions: QuestionItem[] = [...activeExam.questions];

      const code101Audit = runComprehensiveExamAudit(activeExam);
      const variants: DualExamCodeVariant[] = [
        {
          code: '101',
          label: 'Mã đề 101 (Đề gốc)',
          questions: activeExam.questions,
          gradingGuide: activeExam.gradingGuide,
          qualityAudit: code101Audit
        }
      ];

      const resolvedMatrixVer =
        activeExam.approvedMatrixVersion || baseConfig.approvedMatrixVersion || 1;
      const resolvedMatrixHash =
        activeExam.approvedMatrixHash ||
        baseConfig.approvedMatrixHash ||
        computeMatrixIntegrityHash(activeExam.matrix, baseConfig, resolvedMatrixVer);
      const resolvedUid = activeExam.userId || user?.uid || guestOwner || 'guest:default';

      if (user?.uid && !activeExam.isSampleData && activeExam.id) {
        try {
          await saveApprovedMatrixToFirestore({
            examId: activeExam.id,
            userId: user.uid,
            approvedMatrix: activeExam.matrix,
            approvedMatrixVersion: resolvedMatrixVer,
            approvedMatrixHash: resolvedMatrixHash,
            approvedAt: new Date().toISOString(),
            approvedByUid: user.uid
          });
        } catch (syncErr) {
          console.warn('[exam-detail] Firestore matrix sync deferred for variant generation:', syncErr);
        }
      }

      const codeLabels = ['102', '103', '104'];
      let usageHistory=activeExam.v6UsageHistory;
      let variantError='';
      const approvedCodeConfig = {
        ...baseConfig,
        matrixApproved: true,
        approvedMatrixVersion: resolvedMatrixVer,
        approvedMatrixHash: resolvedMatrixHash
      };
      const canonicalSlots = expandMatrixToSlots(activeExam.matrix, approvedCodeConfig);
      const historyExamsPayload = recentExamHistory([...allExams, activeExam]).map(compactExamHistory);

      for (let i = 0; i < Math.min(3, countToBuild - 1); i++) {
        const codeStr = codeLabels[i];
        copyIdCounterRef.current += 1;

        let codeQuestions: QuestionItem[] | null = null;
        let codeGrading: GradingItem[] | null = null;
        const isVariantSample = Boolean(activeExam.isSampleData);

        if (!activeExam.isSampleData) {
          try {
            const generated = await generateWithBrowserV6({
              config: approvedCodeConfig,
              matrix: activeExam.matrix,
              slots: canonicalSlots,
              userId: resolvedUid,
              examId: activeExam.id,
              seed: `ai-code-${codeStr}-${Date.now()}`,
              hash: resolvedMatrixHash,
              version: resolvedMatrixVer,
              codeCount: 1,
              history: [],
              historyExams: historyExamsPayload,
              excludedFingerprints: accumulatedFingerprints,
              existingCodeQuestions: accumulatedQuestions,
              isGuest: Boolean(activeExam.isGuestTrial || !user?.uid)
            });
            if (!isCurrentV6Exam(generated.exam)) throw new Error('Bộ máy V6 chưa tạo đúng chuẩn phiên bản.');
            const rawQuestions = Array.isArray(generated.exam?.questions) ? generated.exam.questions : [];
            const rawGrading = Array.isArray(generated.exam?.gradingGuide) ? generated.exam.gradingGuide : [];
            if (rawQuestions.length > 0) {
              codeQuestions = rawQuestions.map((q: QuestionItem, idx: number) => ({
                ...q,
                id: `${q.id}-${codeStr}`,
                order: idx + 1
              }));
              codeGrading = rawGrading.map((g: GradingItem, idx: number) => ({
                ...g,
                questionId: codeQuestions![idx]?.id || `${g.questionId}-${codeStr}`,
                questionOrder: idx + 1
              }));
              usageHistory = mergeV6UsageHistory(usageHistory, generated.exam?.v6UsageHistory);
              if (guestOwner && generated.exam?.v6UsageHistory) {
                recordGuestUsage(guestOwner, [{ id: newGuestId(), updatedAt: new Date().toISOString(), v6UsageHistory: generated.exam.v6UsageHistory }]);
              }
            }
          } catch (aiErr) {
            variantError = aiErr instanceof Error ? aiErr.message : 'Chưa sinh được mã đề tương đương trên trình duyệt.';
          }
        }

        if ((!codeQuestions || !codeGrading) && !activeExam.isSampleData) {
          showToast({type:'warning',title:`Chưa tạo được mã ${codeStr}`,description:variantError||'Không tự thay bằng đề cũ hoặc đề ngoài ngân hàng đã kiểm định.'});
          return;
        }
        if (!codeQuestions || !codeGrading) {
          const generatedVariantExam = buildConfiguredFallbackExam(
            activeExam.userId || '',
            baseConfig,
            activeExam.matrix,
            {
              generationSeed: `code-${codeStr}-${(i + 1) * 19 + copyIdCounterRef.current * 7}`,
              excludeFingerprints: accumulatedFingerprints,
              isSampleData: Boolean(activeExam.isSampleData)
            }
          );

          codeQuestions = generatedVariantExam.questions.map((q, idx) => ({
            ...q,
            id: `${q.id}-${codeStr}`,
            order: idx + 1
          }));

          codeGrading = generatedVariantExam.gradingGuide.map((g, idx) => ({
            ...g,
            questionId: codeQuestions![idx]?.id || `${g.questionId}-${codeStr}`,
            questionOrder: idx + 1
          }));
        }

        for (const cq of codeQuestions) {
          accumulatedFingerprints.push(computeQuestionFingerprint(cq.content));
          accumulatedQuestions.push(cq);
        }

        const codeAudit = runComprehensiveExamAudit({
          ...activeExam,
          questions: codeQuestions,
          gradingGuide: codeGrading
        });

        variants.push({
          code: codeStr,
          label: isVariantSample
            ? `Mã đề ${codeStr} (Dữ liệu mẫu – Cùng ma trận)`
            : `Mã đề ${codeStr} (Cùng ma trận – Đã kiểm định)`,
          questions: codeQuestions,
          gradingGuide: codeGrading,
          qualityAudit: codeAudit
        });
      }

      const updatedExam: MathExam = {
        ...activeExam,
        examCodes: variants,
        v6UsageHistory:usageHistory,
        updatedAt: new Date().toISOString()
      };

      await saveExam(updatedExam, {
        snapshotReason: `Tạo ${variants.length} mã đề độc lập (${variants.map((v) => v.code).join(', ')})`
      });
      setActiveExamCode('102');
      showToast({
        type: 'success',
        title: `Đã tạo ${variants.length} mã đề độc lập (${variants.map((v) => v.code).join(', ')})`,
        description:
          'Mỗi mã đề được tạo theo cùng ma trận đã duyệt, kiểm tra chống trùng chéo với Mã đề 101 và thẩm định riêng.'
      });
    } finally {
      setIsGeneratingDualCodes(false);
    }
  };

  const handleGenerateControlledVariation = async () => {
    setIsGeneratingVariation(true);
    try {
      let targetMatrix = activeExam.matrix;
      let plannedConfig: typeof activeExam.config | undefined;
      const resolvedUid = activeExam.userId || user?.uid || guestOwner || 'guest:default';
      if (selectedVariationMode === 'propose_new_matrix' && activeExam.config) {
        if (activeExam.isSampleData) {
          const proposals=generateAlternativeMatrixProposals(activeExam.config,activeExam.matrix);
          if(proposals.length>1)targetMatrix=proposals[1].matrix;
        } else {
          const token = await getIdToken();
          const planned = await requestV6Plan(activeExam.config, token, {
            mode: 'browser',
            ownerId: resolvedUid,
            historyExams: recentExamHistory([...allExams, activeExam]).map(compactExamHistory)
          });
          targetMatrix = planned.matrix;
          plannedConfig = planned.config;
        }
      }

      const nextVer = (activeExam.config?.approvedMatrixVersion || 1) + 1;
      const baseCfg = plannedConfig || activeExam.config || {
        semester: activeExam.semester,
        examType: activeExam.examType,
        durationMinutes: activeExam.durationMinutes,
        totalPoints: activeExam.totalPoints,
        format: 'mcq_and_essay',
        learningScope: activeExam.learningScope,
        levelDistribution: { level1: 40, level2: 40, level3: 20 }
      };
      const variationConfig={...baseCfg,additionalRequirements:selectedVariationMode==='change_context'?'Đổi toàn bộ số liệu, tên nhân vật và bối cảnh thực tế':selectedVariationMode==='diversify_tasks'?'Đa dạng kiểu nhiệm vụ câu hỏi trong cùng Yêu cầu cần đạt':baseCfg.additionalRequirements};
      const approvedHash = computeMatrixIntegrityHash(targetMatrix, variationConfig, nextVer);
      const excludeFps = activeExam.questions.map((q) =>
        computeQuestionFingerprint(q.content)
      );

      if (user?.uid && !activeExam.isSampleData && activeExam.id) {
        try {
          await saveApprovedMatrixToFirestore({
            examId: activeExam.id,
            userId: user.uid,
            approvedMatrix: targetMatrix,
            approvedMatrixVersion: nextVer,
            approvedMatrixHash: approvedHash,
            approvedAt: new Date().toISOString(),
            approvedByUid: user.uid
          });
        } catch (syncErr) {
          console.warn('[exam-detail] Firestore matrix sync deferred for variation:', syncErr);
        }
      }

      let examPayload: MathExam | null = null;
      if (activeExam.isSampleData) {
        examPayload = buildConfiguredFallbackExam(resolvedUid, variationConfig, targetMatrix, {
          generationSeed: `var-${nextVer}-${selectedVariationMode}-${excludeFps.length}`,
          isSampleData: true,
          excludeFingerprints: excludeFps
        });
      } else {
        const variationApprovedCfg = {
          ...variationConfig,
          matrixApproved: true,
          approvedMatrixVersion: nextVer,
          approvedMatrixHash: approvedHash
        };
        const generated = await generateWithBrowserV6({
          config: variationApprovedCfg,
          matrix: targetMatrix,
          slots: expandMatrixToSlots(targetMatrix, variationApprovedCfg),
          userId: resolvedUid,
          examId: activeExam.id,
          seed: `var-${nextVer}-${selectedVariationMode}-${excludeFps.length}`,
          hash: approvedHash,
          version: nextVer,
          history: [],
          historyExams: recentExamHistory([...allExams, activeExam]).map(compactExamHistory),
          excludedFingerprints: excludeFps,
          isGuest: Boolean(activeExam.isGuestTrial || !user?.uid)
        });
        examPayload = generated.exam;
        if (guestOwner && examPayload?.v6UsageHistory) {
          recordGuestUsage(guestOwner, [{ id: newGuestId(), updatedAt: new Date().toISOString(), v6UsageHistory: examPayload.v6UsageHistory }]);
        }
      }
      if ((activeExam.isSampleData || isCurrentV6Exam(examPayload)) && examPayload && Array.isArray(examPayload.questions) && examPayload.questions.length > 0) {
        await applyUpdatedQuestionsAndGrading(
          examPayload.questions,
          examPayload.gradingGuide || activeExam.gradingGuide,
          `Tạo phiên bản khác (${
            selectedVariationMode === 'keep_matrix'
              ? 'Giữ nguyên ma trận'
              : selectedVariationMode === 'change_context'
              ? 'Đổi dữ kiện & bối cảnh'
              : selectedVariationMode === 'diversify_tasks'
              ? 'Đa dạng kiểu nhiệm vụ'
              : 'Đề xuất ma trận khác'
          })`,
          targetMatrix,
          false,
          examPayload.v6UsageHistory,
          examPayload
        );
        setIsVariationModalOpen(false);
        showToast({
          type: 'success',
          title: 'Đã sinh phiên bản đề mới!',
          description: 'Phiên bản trước đó đã được lưu trong Lịch sử để Thầy/Cô so sánh hoặc khôi phục.'
        });
        return;
      }
      showToast({
        type: 'warning',
        title: 'Chưa thể sinh phiên bản mới từ ngân hàng V6 lúc này',
        description: 'Thầy/Cô vui lòng thử lại sau giây lát.'
      });
    } catch (e) {
      console.warn('Variation error:', e);
      showToast({
        type: 'warning',
        title: 'Chưa thể sinh phiên bản đề mới',
        description: e instanceof Error ? e.message : 'Thầy/Cô vui lòng thử lại sau giây lát.'
      });
    } finally {
      setIsGeneratingVariation(false);
    }
  };

  // Item 21 & 28: Open version diff or restore version (including snapshots offloaded to /exams/{examId}/versions/{versionId})
  const handleOpenVersionDiff = async (snap: ExamVersionSnapshot) => {
    let resolvedSnap = snap;
    if ((!snap.questions || snap.questions.length === 0) && snap.storedInSubcollection) {
      const subSnap = await loadExamVersionSnapshotFromSubcollection(activeExam.id, snap.versionId);
      if (subSnap) resolvedSnap = subSnap;
    }
    if (!resolvedSnap.questions || resolvedSnap.questions.length === 0) {
      showToast({
        type: 'warning',
        title: 'Không tìm thấy chi tiết câu hỏi cho phiên bản này.'
      });
      return;
    }
    setSelectedVersionForDiff(resolvedSnap);
  };

  const handleRestoreVersion = async (snap: ExamVersionSnapshot) => {
    const restored = await restoreExamVersion(activeExam, snap);
    setSelectedVersionForDiff(null);
    if (!restored) {
      showToast({
        type: 'warning',
        title: 'Không thể khôi phục phiên bản này do thiếu dữ liệu câu hỏi chi tiết.'
      });
      return;
    }
    showToast({
      type: 'success',
      title: 'Đã khôi phục phiên bản đề kiểm tra!',
      description: `Đã khôi phục ${restored.questions.length} câu hỏi và ghi nhận phiên bản mới vào đầu lịch sử.`
    });
  };

  // Item 15 & 27: Strict DOCX Export with PNG validation (never silently skip or substitute corrupted images)
  const handleDownloadDocx = async (mode: ExportDocumentMode) => {
    const examWithHeader: MathExam = {
      ...activeExam,
      questions: displayedQuestions,
      gradingGuide: displayedGradingGuide,
      schoolName,
      className,
      activeExamCode
    };

    const gateCheck = validateExamForExport(examWithHeader, mode, activeExamCode);
    if (!gateCheck.canExport) {
      showToast({
        type: 'error',
        title: `Chưa đủ điều kiện xuất Word (.docx) — Mã đề ${activeExamCode}`,
        description: gateCheck.blockers[0] || 'Vui lòng khắc phục các lỗi đỏ tại Cổng chất lượng trước khi xuất.'
      });
      return;
    }

    if (gateCheck.warnings.length && !window.confirm(`Đề có ${gateCheck.warnings.length} lưu ý chất lượng cần thẩm định. Thầy/Cô xác nhận vẫn xuất Word bản nháp?`)) return;
    setIsExportingFile(true);
    try {
      const docxBytes = await generateExamDocxBytesAsync(examWithHeader, mode, { schoolYear: teacherProfile?.schoolYear, ...presentationPreferences });
      const blob = new Blob([docxBytes as unknown as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const modeSuffix =
        mode === 'student_exam'
          ? 'De_hoc_sinh'
          : mode === 'rubric'
          ? 'Dap_an_HDC'
          : mode === 'matrix'
          ? 'Ma_tran'
          : 'Tron_bo';
      link.href = url;
      link.download = `${activeExam.title.replace(/[\/\\?%*:|"<>]/g, '_')}_Ma_${activeExamCode}_${modeSuffix}.docx`;
      link.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
      setIsExportModalOpen(false);

      showToast({
        type: 'success',
        title: `Đã tải xuống file Word (.docx) — Mã đề ${activeExamCode}`,
        description:
          mode === 'student_exam'
            ? 'Bản đề học sinh đã nhúng đầy đủ hình vẽ PNG và ẩn toàn bộ đáp án.'
            : 'Thầy/Cô có thể mở trực tiếp bằng Microsoft Word hoặc Google Docs.'
      });
    } catch (err: unknown) {
      showToast({
        type: 'error',
        title: `Không thể xuất file Word (.docx) — Mã đề ${activeExamCode}`,
        description:
          err instanceof Error
            ? err.message
            : 'Phát hiện lỗi khi kiểm tra hoặc chuyển đổi hình ảnh sang PNG.'
      });
    } finally {
      setIsExportingFile(false);
    }
  };

  // Item 14 & 27: Direct Searchable Text PDF File Download via pdfmake
  const handleDownloadDirectPdf = async (mode: ExportDocumentMode) => {
    const examWithHeader: MathExam = {
      ...activeExam,
      questions: displayedQuestions,
      gradingGuide: displayedGradingGuide,
      schoolName,
      className,
      activeExamCode
    };

    const gateCheck = validateExamForExport(examWithHeader, mode, activeExamCode);
    if (!gateCheck.canExport) {
      showToast({
        type: 'error',
        title: `Chưa đủ điều kiện xuất PDF — Mã đề ${activeExamCode}`,
        description: gateCheck.blockers[0] || 'Vui lòng khắc phục các lỗi đỏ tại Cổng chất lượng trước khi xuất.'
      });
      return;
    }

    if (gateCheck.warnings.length && !window.confirm(`Đề có ${gateCheck.warnings.length} lưu ý chất lượng cần thẩm định. Thầy/Cô xác nhận vẫn xuất PDF bản nháp?`)) return;
    setIsExportingFile(true);
    try {
      let usedPdfFallback = false;
      const pdfOptions = { schoolYear: teacherProfile?.schoolYear, ...presentationPreferences };
      let pdfBytes: Uint8Array;
      try {
        pdfBytes = await generateDirectPdfBytes(examWithHeader, mode, pdfOptions);
      } catch (pdfFontError) {
        if (!isPdfFontUnavailableError(pdfFontError)) throw pdfFontError;
        const agreed = window.confirm(`Không có đủ phông ${pdfOptions.examFont} để nhúng vào PDF. Thầy/Cô có đồng ý dùng Roboto thay thế? Word vẫn giữ phông đã chọn.`);
        if (!agreed) throw new Error('Thầy/Cô chưa đồng ý thay phông PDF. Có thể sử dụng In / Lưu PDF trên máy có Times New Roman.');
        pdfBytes = await generateDirectPdfBytes(examWithHeader, mode, {...pdfOptions, allowPdfFontFallback:true});
        usedPdfFallback = true;
      }
      const blob = new Blob([pdfBytes as unknown as BlobPart], {
        type: 'application/pdf'
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const modeSuffix =
        mode === 'student_exam'
          ? 'De_hoc_sinh'
          : mode === 'rubric'
          ? 'Dap_an_HDC'
          : mode === 'matrix'
          ? 'Ma_tran'
          : 'Tron_bo';
      link.href = url;
      link.download = `${activeExam.title.replace(/[\/\\?%*:|"<>]/g, '_')}_Ma_${activeExamCode}_${modeSuffix}.pdf`;
      link.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
      setIsExportModalOpen(false);

      showToast({
        type: 'success',
        title: `Đã tải trực tiếp file PDF văn bản — Mã đề ${activeExamCode}`,
        description: usedPdfFallback ? `PDF đã dùng Roboto thay ${pdfOptions.examFont} theo xác nhận của Thầy/Cô; Word vẫn giữ phông đã chọn.` : 'File PDF văn bản thật (hỗ trợ bôi đen, tìm kiếm tiếng Việt, công thức và hình vẽ) đã được tải về.'
      });
    } catch (err: unknown) {
      showToast({
        type: 'error',
        title: `Không thể tạo file PDF — Mã đề ${activeExamCode}`,
        description:
          err instanceof Error
            ? err.message
            : 'Phát hiện lỗi khi kết xuất văn bản hoặc hình ảnh PDF.'
      });
    } finally {
      setIsExportingFile(false);
    }
  };

  const handleDownloadDocumentZip = async () => {
    const examWithHeader: MathExam = {
      ...activeExam, questions: displayedQuestions, gradingGuide: displayedGradingGuide,
      schoolName, className, activeExamCode
    };
    let plan;
    try {
      plan = planExamDocumentZip(examWithHeader, selectedBundleModes, selectedExportFormat);
    } catch (error) {
      showToast({type:'error',title:'Kh\u00f4ng th\u1ec3 t\u1ea1o b\u1ed9 ZIP',description:error instanceof Error?error.message:String(error)});
      return;
    }
    if (plan.warnings.length && !window.confirm(`B\u1ed9 t\u00e0i li\u1ec7u c\u00f3 ${plan.warnings.length} l\u01b0u \u00fd ch\u1ea5t l\u01b0\u1ee3ng. Th\u1ea7y/C\u00f4 x\u00e1c nh\u1eadn ti\u1ebfp t\u1ee5c xu\u1ea5t b\u1ea3n nh\u00e1p?`)) return;
    setIsExportingFile(true);
    try {
      const options = {schoolYear:teacherProfile?.schoolYear,...presentationPreferences};
      let output;
      let fallback = false;
      try {
        output = await buildExamDocumentZip(examWithHeader, selectedBundleModes, selectedExportFormat, options);
      } catch (error) {
        if (selectedExportFormat !== 'pdf' || !isPdfFontUnavailableError(error)) throw error;
        if (!window.confirm(`Thi\u1ebfu ph\u00f4ng PDF ${options.examFont}. Th\u1ea7y/C\u00f4 c\u00f3 \u0111\u1ed3ng \u00fd d\u00f9ng Roboto cho c\u1ea3 b\u1ed9 PDF?`)) return;
        output = await buildExamDocumentZip(examWithHeader,selectedBundleModes,selectedExportFormat,{...options,allowPdfFontFallback:true});
        fallback = true;
      }
      const blob = new Blob([output.bytes as unknown as BlobPart],{type:'application/zip'});
      const url = URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download=output.fileName;link.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
      setIsExportModalOpen(false);
      showToast({type:'success',title:`\u0110\u00e3 xu\u1ea5t b\u1ed9 ZIP g\u1ed3m ${output.entries.length} t\u00e0i li\u1ec7u`,
        description:fallback?'PDF \u0111\u00e3 d\u00f9ng Roboto theo x\u00e1c nh\u1eadn; danh m\u1ee5c n\u1ed9i dung \u0111\u00e3 \u0111\u01b0\u1ee3c nh\u00fang trong ZIP.':'M\u1ed7i t\u00e0i li\u1ec7u \u0111\u01b0\u1ee3c ki\u1ec3m tra tr\u01b0\u1edbc khi \u0111\u00f3ng g\u00f3i.'});
    } catch (error) {
      showToast({type:'error',title:'Kh\u00f4ng th\u1ec3 xu\u1ea5t ZIP',description:error instanceof Error?error.message:String(error)});
    } finally {setIsExportingFile(false);}
  };

  const handlePrintPdfMode = (mode: ExportDocumentMode) => {
    const examWithHeader: MathExam = {
      ...activeExam,
      questions: displayedQuestions,
      gradingGuide: displayedGradingGuide,
      schoolName,
      className,
      activeExamCode
    };

    const gateCheck = validateExamForExport(examWithHeader, mode, activeExamCode);
    if (!gateCheck.canExport) {
      showToast({
        type: 'error',
        title: `Chưa đủ điều kiện in A4 — Mã đề ${activeExamCode}`,
        description: gateCheck.blockers[0] || 'Vui lòng khắc phục các lỗi đỏ tại Cổng chất lượng trước khi in.'
      });
      return;
    }

    if (gateCheck.warnings.length && !window.confirm(`De co ${gateCheck.warnings.length} luu y chat luong. Thay/Co xac nhan in ban nhap?`)) return;
    const htmlContent = buildPrintableExamHtml(examWithHeader, mode, { schoolYear: teacherProfile?.schoolYear, ...presentationPreferences });
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(htmlContent);
      doc.close();
      const ready = Promise.all([doc.fonts?.ready, ...Array.from(doc.images).map(image=>image.complete?Promise.resolve():new Promise<void>(resolve=>{image.addEventListener('load',()=>resolve(),{once:true});image.addEventListener('error',()=>resolve(),{once:true});}))]);
      void Promise.race([ready,new Promise(resolve=>setTimeout(resolve,4000))]).then(()=>{
        const win=iframe.contentWindow;
        if(!win){iframe.remove();return;}
        win.addEventListener('afterprint',()=>iframe.remove(),{once:true});
        win.focus();win.print();
      }).catch(()=>{iframe.remove();showToast({type:'error',title:'Không thể mở bản in'});});
    }
    setIsExportModalOpen(false);
  };

  const scoreAudit = validateExamScore(displayedQuestions, activeExam.totalPoints || 10);
  const coverageSummary = summarizeExamCoverage(displayedQuestions, activeExam.matrixSpecificationTable || []);
  const levelDist = calculateLevelDistribution(displayedQuestions);
  const displayedExamForAudit: MathExam = {
    ...activeExam,
    questions: displayedQuestions,
    gradingGuide: displayedGradingGuide
  };
  // Requirement I.2 & I.3: Single unified live audit across exam page, AI panel, audit tab, and export screen
  const comprehensiveAudit = runComprehensiveExamAudit(displayedExamForAudit);
  const exportValidation = validateExamForExport(displayedExamForAudit, selectedExportMode, activeExamCode);
  const isCurrentCodeApproved = isExamCodeApproved(activeExam,activeExamCode);
  const targetsVisualCheck = (q: QuestionItem) =>
    ((classifyQuestionVisualNeed(q) !== 'none' || questionRequiresVisual(q).required) &&
      !q.svgDiagram?.svgMarkup &&
      !q.diagramSvg &&
      !q.customImageUrl) ||
    Boolean(q.imageNeedsUpdate) ||
    staleImageQuestionIds.has(q.id);
  const missingVisualQuestions = displayedQuestions.filter(targetsVisualCheck);

  const activeQIssues = aiTargetQuestion
    ? comprehensiveAudit.notes
        .filter((note) => note.includes(`Câu ${aiTargetQuestion.order}`))
        .map((text) => {
          const isErr = isAuditNoteBlockingError(text);
          return {
            text,
            type: (isErr ? 'error' : 'info') as 'error' | 'info',
            questionOrder: aiTargetQuestion.order
          };
        })
    : [];
  const hasActiveQBlocking = activeQIssues.some((n) => n.type === 'error');
  const auditErrorNotes = comprehensiveAudit.notes.filter((note) =>
    isAuditNoteBlockingError(note)
  );
  const auditErrorCount = auditErrorNotes.length;
  const auditWarningCount = 0;
  const auditPassedCount = Math.max(
    0,
    displayedQuestions.filter(
      (q) =>
        !auditErrorNotes.some((note) => note.includes(`Câu ${q.order}`))
    ).length
  );

  const syncStatusLabel = isSavingDoc
    ? (isGoogleAuthenticated?'Đang lưu...':'Đang cập nhật...')
    : !isGoogleAuthenticated
    ? 'Khách · Không lưu lịch sử'
    : cloudSyncStatus === 'synced'
    ? 'Đã đồng bộ'
    : 'Chưa đồng bộ';

  const mcqQuestions = displayedQuestions.filter((q) => q.type === 'mcq');
  const essayQuestions = displayedQuestions.filter((q) => q.type === 'essay');
  const mcqTotalScore = Math.round(mcqQuestions.reduce((sum, q) => sum + (q.score || 0), 0) * 10) / 10;
  const essayTotalScore = Math.round(essayQuestions.reduce((sum, q) => sum + (q.score || 0), 0) * 10) / 10;
  const paginatedA4Sheets = paginateQuestionsForA4(displayedQuestions, displayedGradingGuide,presentationPreferences.examFontSize);
  const totalPages = Math.max(1, paginatedA4Sheets.length);
  const jumpToA4Page = (pageNumber: number) => {
    const page = Math.min(totalPages, Math.max(1, pageNumber));
    const viewport = paperViewportRef.current;
    const target = viewport?.querySelector<HTMLElement>(`[data-a4-page-number="${page}"]`);
    if (viewport && target) {
      const y = target.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop - 8;
      viewport.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    }
    setCurrentPage(page);
  };

  // Requirement VI.12: Smoothly auto-hide top toolbar without layout height shifts or scroll feedback loops
  const handleScrollDoc = (e: React.UIEvent<HTMLDivElement>) => {
    const viewport = e.currentTarget;
    const currentScrollTop = viewport.scrollTop;
    // Synchronise the page indicator when teachers scroll manually.
    const sheets = viewport.querySelectorAll<HTMLElement>('[data-a4-page-number]');
    if (sheets.length) {
      const referenceTop = viewport.getBoundingClientRect().top + Math.min(170, viewport.clientHeight * .30);
      let visiblePage = 1;
      for (const sheet of sheets) {
        if (sheet.getBoundingClientRect().top <= referenceTop) {
          visiblePage = Number(sheet.dataset.a4PageNumber) || visiblePage;
        } else break;
      }
      setCurrentPage(Math.min(totalPages, Math.max(1, visiblePage)));
    }
    const delta = currentScrollTop - lastScrollTopRef.current;
    lastScrollTopRef.current = currentScrollTop;

    setIsDocScrolling(true);
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    scrollTimeoutRef.current = setTimeout(() => {
      setIsDocScrolling(false);
    }, 800);

    const hasOpenFlyout =
      showStatusPopover ||
      isMoreMenuOpen ||
      isExportDropdownOpen ||
      isExportModalOpen ||
      isVariationModalOpen ||
      isQuestionBankOpen ||
      questionHistoryModalTarget !== null ||
      questionToDelete !== null;

    if (hasOpenFlyout || currentScrollTop <= 48) {
      if (!isToolbarVisible) {
        lastToolbarToggleRef.current = Date.now();
        setIsToolbarVisible(true);
        setIsHeaderHidden(false);
      }
      return;
    }

    const now = Date.now();
    if (now - lastToolbarToggleRef.current < 280) {
      return;
    }

    if (delta > 22 && currentScrollTop > 120 && isToolbarVisible) {
      lastToolbarToggleRef.current = now;
      setIsToolbarVisible(false);
      setIsHeaderHidden(true);
    } else if (delta < -16 && !isToolbarVisible) {
      lastToolbarToggleRef.current = now;
      setIsToolbarVisible(true);
      setIsHeaderHidden(false);
    }
  };

  return (
    <div
      className={`flex-1 flex flex-col relative ${
        isFocusMode ? 'fixed inset-0 z-50 bg-[#FBFCFF]' : 'h-full min-h-0 bg-[#FBFCFF]'
      } overflow-hidden print:bg-white print:h-auto print:overflow-visible`}
    >
      {/* Unified Top Bar (Height 48px, Overlay without layout height shift so A4 paper never jitters) */}
      {!isFocusMode && (
        <header
          data-testid="smart-a4-top-toolbar"
          className={`exam-editor-toolbar relative h-[54px] min-h-[54px] bg-white/95 backdrop-blur-md border-b border-indigo-100/90 px-2.5 lg:px-3.5 flex flex-nowrap items-center justify-between gap-2 shrink-0 select-none shadow-[0_2px_12px_-4px_rgba(99,102,241,0.06)] z-30 no-print transition-opacity duration-200 ease-out ${
            isToolbarVisible
              ? 'opacity-100'
              : 'opacity-0 pointer-events-none'
          }`}
        >
        {/* Left: Back to Chat + Document Icon + Title + Status Popover Badge + Cloud Save */}
        <div className="flex items-center gap-2 min-w-0 flex-1 max-w-[440px]">
          <button
            type="button"
            onClick={toggleSidebar}
            title="Mở danh sách đề"
            aria-label="Mở danh sách đề"
            className="p-1.5 text-slate-600 hover:text-[#6366F1] hover:bg-indigo-50 rounded-lg transition-colors shrink-0 flex md:hidden cursor-pointer"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setActiveView('chat')}
            title="Quay lại hội thoại Trợ lý tạo đề"
            className="px-2 py-1 text-slate-600 hover:text-[#6366F1] hover:bg-indigo-50 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">Hội thoại</span>
          </button>

          <div className="hidden sm:flex w-7 h-7 rounded-xl bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200/80 text-[#3B82F6] items-center justify-center shadow-2xs shrink-0">
            <FileText className="w-3.5 h-3.5 text-[#3B82F6]" />
          </div>

          <div className="min-w-0 flex-1 flex flex-col justify-center">
            <div className="flex items-center gap-1 min-w-0">
              {isRenamingTitle ? (
                <input
                  type="text"
                  value={titleDraft}
                  autoFocus
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={handleCommitTitleRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCommitTitleRename();
                    if (e.key === 'Escape') setIsRenamingTitle(false);
                  }}
                  aria-label="Đổi tên đề kiểm tra"
                  className="font-bold text-[#0F172A] text-xs bg-indigo-50/70 border border-[#6366F1] rounded-lg px-2 py-0.5 focus:outline-none w-full"
                />
              ) : (
                <button
                  type="button"
                  data-testid="rename-exam-title-btn"
                  onClick={() => {
                    setTitleDraft(activeExam.title);
                    setIsRenamingTitle(true);
                  }}
                  title={`Nhấp để đổi tên: ${activeExam.title}`}
                  className="font-bold text-[#0F172A] hover:text-[#2563EB] text-xs sm:text-[13px] leading-tight truncate text-left px-1 py-0.5 -mx-1 rounded-md hover:bg-indigo-50/60 transition-colors inline-flex items-center gap-1 group max-w-full min-w-0 cursor-pointer"
                >
                  <span className="truncate">{activeExam.title}</span>
                  <Edit2 className="w-3 h-3 text-slate-400 group-hover:text-[#2563EB] shrink-0" />
                </button>
              )}
            </div>

            {/* Clean Single-Line Status Row: Approval Status Button + Subtle Divider + Sync/Guest Label */}
            <div className="flex items-center gap-2 mt-0.5 min-w-0 flex-nowrap relative">
              {comprehensiveAudit.hasBlockingErrors || auditErrorCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowStatusPopover((p) => !p)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-semibold leading-tight transition-colors shrink-0 whitespace-nowrap cursor-pointer"
                  title="Nhấp để xem chi tiết lỗi cần sửa"
                >
                  <AlertTriangle className="w-3 h-3 text-rose-600 shrink-0" />
                  <span>Cần sửa ({Math.max(auditErrorCount, 1)})</span>
                </button>
              ) : isCurrentCodeApproved ? (
                <button
                  type="button"
                  onClick={() => setShowStatusPopover((p) => !p)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[11px] font-semibold leading-tight transition-colors shrink-0 whitespace-nowrap cursor-pointer"
                  title={`Mã đề ${activeExamCode} đã được giáo viên phê duyệt`}
                >
                  <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                  <span>Đã phê duyệt</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowStatusPopover((p) => !p)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50/90 hover:bg-indigo-100 border border-indigo-200/90 text-indigo-700 text-[11px] font-semibold leading-tight transition-colors shrink-0 whitespace-nowrap cursor-pointer"
                  title="Đề đạt chuẩn kiểm định — Nhấp để xem chi tiết và phê duyệt"
                >
                  <CheckCircle2 className="w-3 h-3 text-indigo-600 shrink-0" />
                  <span>Chờ GV phê duyệt</span>
                </button>
              )}

              <span className="hidden lg:block h-3 w-px bg-slate-200 shrink-0" aria-hidden="true" />

              {/* Save / Guest status label (gracefully truncates without colliding with status badge) */}
              <button
                type="button"
                data-testid="save-exam-btn"
                disabled={!isGoogleAuthenticated}
                onClick={() =>
                  saveExam(activeExam, { snapshotReason: 'Giáo viên lưu tài liệu thủ công' })
                }
                title={
                  isGoogleAuthenticated
                    ? `Lưu tài liệu (Ctrl+S) — ${syncStatusLabel}`
                    : 'Khách có bản nháp tạm trên thiết bị, không lưu lịch sử Google. Hãy tải đề trước khi rời trang.'
                }
                className="hidden lg:inline-flex items-center gap-1 min-w-0 max-w-full overflow-hidden text-[11px] font-medium text-slate-500 hover:text-slate-800 disabled:opacity-80 cursor-pointer"
              >
                {isSavingDoc ? (
                  <RefreshCw className="w-3 h-3 animate-spin text-[#3B82F6] shrink-0" />
                ) : !isGoogleAuthenticated ? (
                  <FileText className="w-3 h-3 text-slate-400 shrink-0" />
                ) : cloudSyncStatus === 'synced' ? (
                  <Cloud className="w-3 h-3 text-emerald-600 shrink-0" />
                ) : (
                  <CloudOff className="w-3 h-3 text-amber-600 shrink-0" />
                )}
                <span className="truncate">{syncStatusLabel}</span>
              </button>

              {/* Status Popover (Contains Mandatory AI Draft Notice + TT27 Breakdown) */}
              {showStatusPopover && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute left-0 top-full mt-2 w-80 bg-white border border-indigo-100 rounded-2xl shadow-xl p-3 z-50 text-xs space-y-2.5 animate-in fade-in zoom-in-95"
                >
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
                    <span className="font-bold text-slate-800 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#3B82F6]" />
                      <span>Kết quả kiểm định & Bản nháp</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowStatusPopover(false)}
                      className="p-1 text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Mandatory AI Draft Notice */}
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 text-[11px] leading-relaxed space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-slate-800">
                      <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      <span>Thông tin bản nháp</span>
                    </div>
                    <p>
                      Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.
                    </p>
                  </div>

                  {/* TT27 Summary metrics */}
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block text-[10px]">Tổng điểm:</span>
                      <strong className="text-slate-800 font-bold">{formatVietnameseDecimal(scoreAudit.total)} / 10,0đ</strong>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block text-[10px]">Tỉ lệ 3 mức:</span>
                      <strong className="text-slate-800 font-bold">{levelDist.level1Percent}% - {levelDist.level2Percent}% - {levelDist.level3Percent}%</strong>
                    </div>
                  </div>

                  {!comprehensiveAudit.hasBlockingErrors && !isCurrentCodeApproved && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowStatusPopover(false);
                        void handleApproveExamFinal();
                      }}
                      className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Phê duyệt Mã đề {activeExamCode}</span>
                    </button>
                  )}

                  {/* Notes List */}
                  {comprehensiveAudit.notes.length > 0 && (
                    <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Chi tiết cần lưu ý:</span>
                      {comprehensiveAudit.notes.map((note, i) => (
                        <div
                          key={i}
                          className="p-1.5 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px] text-slate-700 flex items-start gap-1.5"
                        >
                          <span className="text-[#3B82F6] font-bold shrink-0">•</span>
                          <span>{note}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Center: 3 Segmented Pill Tabs ("Đề", "Ma trận", "Đáp án") + Multi-code Switcher */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1 bg-[#EEF4FF] p-0.5 rounded-xl border border-indigo-100/80 shrink-0">
            {(
              [
                { id: 'student_exam', label: 'Đề', icon: FileText },
                { id: 'matrix', label: 'Ma trận', icon: Table },
                { id: 'rubric', label: 'Đáp án', icon: CheckSquare }
              ] as const
            ).map((tab) => {
              const isSelected = activeDetailTab === tab.id;
              const IconComp = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveDetailTab(tab.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? 'bg-white text-[#2563EB] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <IconComp className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Multi-Code Exam Switcher (if dual codes exist) */}
          {activeExam.examCodes && activeExam.examCodes.length >= 2 && (
            <div className="flex flex-wrap items-center gap-1 bg-slate-100/80 p-0.5 rounded-xl text-xs">
              {activeExam.examCodes.map((variant) => (
                <button
                  key={variant.code}
                  type="button"
                  onClick={() => setActiveExamCode(variant.code)}
                  className={`px-2 py-0.5 rounded-lg text-xs font-bold transition-colors ${
                    activeExamCode === variant.code
                      ? 'bg-[#6366F1] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {variant.code}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Phê duyệt (nếu chưa duyệt), Trợ lý AI, Xuất, Tập trung, Thêm */}
        <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
          {!isCurrentCodeApproved && (
            <button
              type="button"
              data-testid="approve-exam-toolbar-btn"
              disabled={comprehensiveAudit.hasBlockingErrors}
              onClick={() => void handleApproveExamFinal()}
              title={
                comprehensiveAudit.hasBlockingErrors
                  ? 'Khắc phục lỗi kiểm định trước khi phê duyệt'
                  : `Phê duyệt Mã đề ${activeExamCode}`
              }
              className="hidden sm:flex px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold items-center gap-1 shadow-2xs transition-all cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Phê duyệt</span>
            </button>
          )}

          {/* Button: Trợ lý AI */}
          <button
            type="button"
            onClick={() => setIsAiPanelOpen((v) => !v)}
            data-testid="toggle-ai-assistant-panel"
            className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
              isAiPanelOpen
                ? 'bg-blue-50 text-[#2563EB] border-blue-200 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:border-blue-200'
            }`}
            title="Bật/tắt khung công cụ sửa câu bên phải"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
            <span className="hidden sm:inline">Sửa từng câu</span>
          </button>

          {/* Button: Xuất (Opens dedicated full-screen Export view per Requirement V.11) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setVisibleExportIssueCount(3);
                setIsExportModalOpen(true);
                setIsExportDropdownOpen(false);
              }}
              data-testid="export-dropdown-btn"
              className="px-3 py-1.5 rounded-xl border border-indigo-200 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs cursor-pointer"
              title="Mở trang Xuất tài liệu (.docx / PDF)"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Xuất</span>
            </button>
          </div>

          {/* Button: Tập trung (Focus Mode — hides below lg into Thêm menu to keep 1 single row) */}
          <button
            type="button"
            data-testid="toggle-focus-mode-btn"
            onClick={() => setIsFocusMode((v) => !v)}
            title={isFocusMode ? 'Thoát chế độ tập trung (Esc)' : 'Chế độ tập trung (Esc)'}
            className={`hidden lg:flex px-2.5 py-1.5 rounded-xl border text-xs font-semibold items-center gap-1 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              isFocusMode
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {isFocusMode ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span>{isFocusMode ? 'Thoát' : 'Tập trung'}</span>
          </button>

          {/* Dropdown: "Thêm" Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsMoreMenuOpen((v) => !v)}
              className="px-2 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer shadow-2xs whitespace-nowrap shrink-0"
              title="Các công cụ mở rộng"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Thêm</span>
            </button>

            {isMoreMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-1.5 w-60 bg-white border border-slate-200 rounded-2xl shadow-xl p-1.5 z-50 text-xs space-y-1 animate-in fade-in zoom-in-95"
              >
                {!isCurrentCodeApproved && (
                  <button
                    type="button"
                    disabled={comprehensiveAudit.hasBlockingErrors}
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      void handleApproveExamFinal();
                    }}
                    className="sm:hidden w-full text-left px-3 py-2 rounded-xl hover:bg-emerald-50 text-emerald-700 disabled:opacity-40 flex items-center gap-2 font-semibold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Phê duyệt Mã đề {activeExamCode}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setIsFocusMode((v) => !v);
                    setIsMoreMenuOpen(false);
                  }}
                  className="lg:hidden w-full text-left px-3 py-2 rounded-xl hover:bg-indigo-50 text-slate-700 hover:text-[#6366F1] flex items-center gap-2 font-medium"
                >
                  {isFocusMode ? (
                    <Minimize2 className="w-3.5 h-3.5 text-indigo-600" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5 text-indigo-600" />
                  )}
                  <span>{isFocusMode ? 'Thoát chế độ tập trung' : 'Chế độ tập trung'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowStudentPreviewClean((v) => !v);
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-indigo-50 text-slate-700 hover:text-[#6366F1] flex items-center gap-2 font-medium"
                >
                  <Eye className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{showStudentPreviewClean ? 'Tắt xem trước HS' : 'Xem trước học sinh'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsVariationModalOpen(true);
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-indigo-50 text-slate-700 hover:text-[#6366F1] flex items-center gap-2 font-medium"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#6366F1]" />
                  <span>Tạo phiên bản khác</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleGenerateDualExamCodes(2);
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-indigo-50 text-slate-700 hover:text-[#6366F1] flex items-center gap-2 font-medium"
                >
                  <Layers className="w-3.5 h-3.5 text-[#8B5CF6]" />
                  <span>Tạo mã đề 101/102</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsQuestionBankOpen(true);
                    void loadBankPage();
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-indigo-50 text-slate-700 hover:text-[#6366F1] flex items-center gap-2 font-medium"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#3B82F6]" />
                  <span>Kho câu hỏi ({combinedPersonalBank.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveDetailTab('audit');
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-indigo-50 text-slate-700 hover:text-[#6366F1] flex items-center gap-2 font-medium"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Báo cáo thẩm định toàn đề</span>
                </button>

                <div className="h-px bg-slate-100 my-1" />

                <button
                  type="button"
                  data-testid="undo-btn"
                  onClick={() => {
                    handleUndo();
                    setIsMoreMenuOpen(false);
                  }}
                  disabled={undoStack.length === 0}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100 text-slate-700 disabled:opacity-40 flex items-center justify-between font-medium cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Undo2 className="w-3.5 h-3.5" />
                    <span>Hoàn tác</span>
                  </span>
                  <span className="text-[10px] text-slate-400">Ctrl+Z</span>
                </button>

                <button
                  type="button"
                  data-testid="redo-btn"
                  onClick={() => {
                    handleRedo();
                    setIsMoreMenuOpen(false);
                  }}
                  disabled={redoStack.length === 0}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100 text-slate-700 disabled:opacity-40 flex items-center justify-between font-medium cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Redo2 className="w-3.5 h-3.5" />
                    <span>Làm lại</span>
                  </span>
                  <span className="text-[10px] text-slate-400">Ctrl+Y</span>
                </button>
              </div>
            )}
          </div>
        </div>
        </header>
      )}

      {/* Requirement IV.9: Multi-Device Edit Conflict Detection Banner with detailed changed sections */}
      {conflictState && (
        <div
          data-testid="multi-device-conflict-banner"
          className={`bg-rose-50 border-b border-rose-200 px-4 md:px-6 py-3 text-rose-950 text-xs space-y-2.5 shrink-0 no-print ${
            ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                <strong>Phát hiện thay đổi từ thiết bị/phiên làm việc khác:</strong> Vui lòng xem chi tiết các mục khác biệt bên dưới trước khi chọn phiên bản giữ lại.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => resolveExamConflict('keep_local')}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
              >
                Giữ bản tôi đang sửa
              </button>
              <button
                type="button"
                onClick={() => resolveExamConflict('use_remote')}
                className="px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 font-semibold cursor-pointer"
              >
                Dùng bản trên đám mây
              </button>
            </div>
          </div>

          {conflictState.conflictDiffs && conflictState.conflictDiffs.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 max-h-40 overflow-y-auto">
              {conflictState.conflictDiffs.map((diff, dIdx) => (
                <div
                  key={`${diff.section}-${dIdx}`}
                  className="p-2.5 rounded-xl bg-white border border-rose-200/80 space-y-1 text-[11px]"
                >
                  <div className="font-bold text-rose-900">{diff.label}</div>
                  <div className="text-slate-700">
                    <span className="font-semibold text-indigo-700">Bản đang sửa:</span> {diff.localSummary || diff.localValue}
                  </div>
                  <div className="text-slate-600">
                    <span className="font-semibold text-emerald-700">Bản trên mây:</span> {diff.remoteSummary || diff.remoteValue}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <DocumentFontNotice font={presentationPreferences.examFont}/>

      {/* 3. Main Split Workspace: Centered A4 Paper Canvas + Collapsible Right AI Assistant Panel */}
      <div
        className={`flex-1 flex overflow-hidden relative ${
          ''
        }`}
      >
        {/* Left/Center Scrollable Document Area */}
        <div
          ref={paperViewportRef}
          onScroll={handleScrollDoc}
          className="exam-paper-scroll flex-1 min-w-0 overflow-auto p-3 sm:p-6 lg:p-8 print:p-0 print:overflow-visible bg-[#F8FAFF] relative"
        >
          {/* Requirement VI.13: Floating Focus Mode Exit Pill (Visible 2s then fades out, reveals on top-right hover) */}
          {isFocusMode && (
            <div
              onMouseEnter={() => {
                if (focusExitTimerRef.current) clearTimeout(focusExitTimerRef.current);
                setIsFocusExitPillVisible(true);
              }}
              onMouseMove={() => {
                if (!isFocusExitPillVisible) setIsFocusExitPillVisible(true);
              }}
              onMouseLeave={() => {
                scheduleFocusExitPillAutoHide();
              }}
              className="fixed top-0 right-0 w-64 h-20 z-50 flex items-start justify-end p-4 pointer-events-auto"
            >
              <button
                type="button"
                data-testid="exit-focus-mode-btn"
                onClick={() => setIsFocusMode(false)}
                className={`px-3.5 py-1.5 bg-[#0F172A]/90 hover:bg-[#0F172A] text-white rounded-full text-xs font-semibold backdrop-blur-md shadow-lg flex items-center gap-1.5 transition-all duration-300 cursor-pointer ${
                  isFocusExitPillVisible
                    ? 'opacity-100 translate-y-0 pointer-events-auto'
                    : 'opacity-0 -translate-y-1 pointer-events-none'
                }`}
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Thoát tập trung (Esc)</span>
              </button>
            </div>
          )}

          <div
            className="exam-paper-zoom mx-auto"
            style={{ zoom: zoomLevel / 100 }}
          >
            <AnimatePresence mode="wait" initial={false}>
              {/* TAB 1: ĐỀ KIỂM TRA (Realistic Paginated A4 Paper Sheets - Item 10 & Item 13) */}
              {activeDetailTab === 'student_exam' && (
                <motion.div
                  key={`tab-exam-${activeExamCode}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  data-testid="a4-paper-canvas"
                  className="document-paper space-y-8 print:space-y-0"
                >
                  {(() => {

                    const allObjectiveQuestions = displayedQuestions.filter((q) =>
                      isObjectiveQuestion(q)
                    );
                    const allConstructiveQuestions = displayedQuestions.filter(
                      (q) => !isObjectiveQuestion(q)
                    );
                    const objPoints = Number(
                      allObjectiveQuestions
                        .reduce((sum, q) => sum + (Number(q.score) || 0), 0)
                        .toFixed(2)
                    );
                    const constrPoints = Number(
                      allConstructiveQuestions
                        .reduce((sum, q) => sum + (Number(q.score) || 0), 0)
                        .toFixed(2)
                    );
                    const firstObjId = allObjectiveQuestions[0]?.id;
                    const firstConstrId = allConstructiveQuestions[0]?.id;

                    const renderQuestionItem = (q: PreviewQuestion) => {
                      if(q.previewContinuation)return <div className="px-3 py-1 space-y-1 text-xs text-slate-500"><p>Câu {q.order} (tiếp theo)</p>{Array.from({length:q.previewWorkspaceLines||1},(_,i)=><div key={i} className="h-[1.7em] border-b border-dashed border-slate-300"/>)}</div>;
                      const isAiTarget =
                        aiTargetQuestionId === q.id && isAiPanelOpen && !showStudentPreviewClean;

                      return (
                        <div
                          key={q.id}
                          data-testid={`a4-question-block-${q.order}`}
                          onClick={() => {
                            setAiTargetQuestionId(q.id);
                            setInlineActiveQuestionId(q.id);
                            setIsAiPanelOpen(true);
                          }}
                          className={`group relative py-2.5 px-3 rounded-xl border transition-all duration-150 cursor-pointer print:break-inside-auto print:border-none print:p-1 print:shadow-none print:transform-none ${
                            isAiTarget
                              ? 'border-2 border-[#3B82F6] ring-4 ring-blue-500/10 bg-blue-50/15'
                              : 'border-transparent hover:border-blue-200/80 bg-transparent'
                          }`}
                        >
                          <div className="space-y-2">
                            {/* Question Stem: Pure print-ready typography with vertical stacked fractions & line breaks on essay sub-items */}
                            <div className="q-stem text-[#0F172A] leading-relaxed whitespace-pre-wrap print:text-black">
                              <strong className="font-bold">Câu {q.order}.</strong>{' '}
                              <span className="text-slate-500 font-medium">({formatVietnameseDecimal(q.score)} điểm)</span>{' '}
                              <MathText
                                text={
                                  ['mcq', 'true_false', 'matching'].includes(q.type)
                                    ? q.content
                                    : formatEssaySubItemsWithLineBreaks(visibleQuestionStem(q))
                                }
                              />
                            </div>

                            {/* Uploaded Custom Image / AI Situational Image (Item 9 & Item 10: No visible caption on student A4) */}
                            {q.customImageUrl && (
                              <div className="my-2 p-3 bg-slate-50/70 border border-slate-200/80 rounded-2xl block w-full max-w-[360px] space-y-1.5">
                                
                                <img
                                  src={q.customImageUrl}
                                  alt={q.customImageCaption || `Hình minh họa Câu ${q.order}`}
                                  style={{ width: `${q.customImageWidth || 280}px` }}
                                  className="max-w-full h-auto rounded-xl object-contain mx-auto"
                                />
                                {q.imagePendingTeacherApproval && !showStudentPreviewClean && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 text-[11px] no-print"
                                  >
                                    <span className="font-semibold">
                                      Hình minh họa: Chờ xác nhận
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleInlineUpdateQuestionField(q.id, (curr) => ({
                                          updatedQ: {
                                            ...curr,
                                            imagePendingTeacherApproval: false
                                          },
                                          reason: `Giáo viên xác nhận hình minh họa Câu ${curr.order}`
                                        }))
                                      }
                                      className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px]"
                                    >
                                      Xác nhận hình
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}

                            <QuestionVisual question={q} font={presentationPreferences.examFont} size={presentationPreferences.examFontSize} />

                            {/* MCQ Options: Clean Columns with vertical stacked fractions */}
                            {q.type === 'mcq' && q.options && (
                              <div
                                className={`q-options grid gap-2 pt-1 ${
                                  computeMcqOptionColumns(q.options) === 4
                                    ? 'grid-cols-4'
                                    : computeMcqOptionColumns(q.options) === 2
                                    ? 'grid-cols-2'
                                    : 'grid-cols-1'
                                }`}
                              >
                                {q.options.map((opt) => (
                                  <div
                                    key={opt.id}
                                    className="q-option text-slate-800 flex items-center gap-1.5 py-0.5 print:text-black"
                                  >
                                    <strong className="font-bold text-slate-900 shrink-0">
                                      {opt.id}.
                                    </strong>
                                    <span className="flex-1">
                                      <MathText text={opt.text} />
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* True/False Question Format */}
                            {q.type === 'true_false' && q.trueFalseItems && (
                              <table className="question-data-table true-false-table"><thead><tr><th scope="col">Phát biểu</th><th scope="col">Đ/S</th></tr></thead><tbody>
                                {q.trueFalseItems.map(item=><tr key={item.id}><td><strong>{item.id}) </strong><MathText text={item.statement}/></td><td className="text-center w-16">&nbsp;</td></tr>)}
                              </tbody></table>
                            )}

                            {/* Matching Pairs Format (Column B deterministically deranged so answers are never on the same row) */}
                            {q.type === 'matching' && q.matchingPairs && (() => {
                              const shuffledMatching = getShuffledMatchingPresentation(
                                q.matchingPairs,
                                String(q.id || q.order)
                              );
                              return (
                                <div className="pt-2 space-y-2">

                                  <div className="grid grid-cols-2 gap-3 p-3 rounded-xl border border-slate-200/80 bg-slate-50/40 text-xs">
                                    <div className="space-y-2">
                                      <div className="font-bold text-slate-700 pb-1 border-b border-slate-200">
                                        Cột A
                                      </div>
                                      {shuffledMatching.leftItems.map((item) => (
                                        <div
                                          key={`left-${item.pairId}-${item.label}`}
                                          className="p-2 rounded-lg bg-white border border-slate-200 flex items-center justify-between"
                                        >
                                          <span>
                                            <strong className="mr-1">
                                              {item.label}.
                                            </strong>{' '}
                                            <MathText text={item.text} />
                                          </span>
                                          <span className="w-2.5 h-2.5 rounded-full border-2 border-indigo-500 bg-white shrink-0 ml-1" />
                                        </div>
                                      ))}
                                    </div>
                                    <div className="space-y-2">
                                      <div className="font-bold text-slate-700 pb-1 border-b border-slate-200">
                                        Cột B
                                      </div>
                                      {shuffledMatching.rightItems.map((item) => (
                                        <div
                                          key={`right-${item.originalPairId}-${item.number}`}
                                          className="p-2 rounded-lg bg-white border border-slate-200 flex items-center justify-between"
                                        >
                                          <span className="w-2.5 h-2.5 rounded-full border-2 border-indigo-500 bg-white mr-1.5 shrink-0" />
                                          <span className="flex-1 text-right">
                                            <strong>{item.number}.</strong>{' '}
                                            <MathText text={item.text} />
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Fill-in-the-blank Format */}
                            {q.type === 'fill_blank' && needsBlankLine(q) && (
                              <div className="pt-1.5 text-xs text-slate-500 italic">
                                <span>Điền số hoặc từ thích hợp vào chỗ chấm: </span>
                                <span className="font-mono text-slate-400">
                                  ........................................................................
                                </span>
                              </div>
                            )}

                            {/* Short Answer Format */}
                            {q.type === 'short_answer' && (
                              <div className="pt-2 text-xs font-semibold text-slate-600 flex items-center gap-2">
                                <span>Đáp số:</span>
                                <div className="flex-1 border-b border-dashed border-slate-300 h-5" />
                              </div>
                            )}

                            {/* Essay / Word Problem workspace */}
                            {(q.type === 'essay' ||
                              q.type === 'word_problem' ||
                              q.type === 'vertical_calc') &&
                              (() => {
                                const matchedG = displayedGradingGuide.find(
                                  (g) => g.questionId === q.id || g.questionOrder === q.order
                                );
                                const exprs=writtenWorkExpressions(q);
                                if(q.type==='vertical_calc'||exprs.length){
                                  const items=exprs.length?exprs:['',''];
                                  return <div className="grid grid-cols-2 gap-3 mt-2">{items.map((expr,i)=><div key={i} className="break-inside-avoid text-xs p-1"><MathText text={`${String.fromCharCode(97+i)}) ${expr}`}/>{Array.from({length:workLinesPerExpression(q)},(_,j)=><div key={j} className="h-[1.7em] border-b border-dashed border-slate-300"/>)}</div>)}</div>;
                                }
                                const work=answerWorkspace(q,matchedG);
                                return <div className="mt-2 text-slate-400 text-xs space-y-1">{work.label&&<p className="italic">{work.label}</p>}{Array.from({length:q.previewWorkspaceLines??work.lines},(_,i)=><div key={i} className="h-[1.7em] border-b border-dashed border-slate-300"/>)}</div>;
                              })()}
                          </div>
                        </div>
                      );
                    };

                    return paginatedA4Sheets.map((sheet) => (
                      <div
                        key={`a4-sheet-${sheet.pageNumber}`}
                        data-testid={`a4-page-sheet-${sheet.pageNumber}`}
                        data-a4-page-number={sheet.pageNumber}
                        className={`bg-white border border-slate-200/90 rounded-[18px] min-h-[297mm] p-[13mm] shadow-[0_16px_48px_-12px_rgba(15,23,42,0.09),0_4px_14px_-4px_rgba(99,102,241,0.05)] flex flex-col justify-between space-y-6 print:break-after-auto print:min-h-0 print:border-none print:shadow-none print:p-0 print:rounded-none ${
                          docTextAlign === 'justify' ? 'text-justify' : 'text-left'
                        }`}
                      >
                        <div className="space-y-6">
                          {sheet.pageNumber === 1 ? (
                            <>
                              {/* Official document header; same metadata in Word, PDF and print. */}
                              <div className="space-y-2 text-slate-900 font-serif">
                                <input type="text" value={schoolName} onChange={(e)=>setSchoolName(e.target.value)} aria-label="Tên trường tiểu học" className="font-bold uppercase bg-transparent border-b border-transparent hover:border-indigo-300 focus:border-indigo-500 focus:outline-none w-full text-sm" />
                                <div className="text-center leading-snug space-y-1">
                                  <h2 className="font-bold exam-document-title">{examDocumentHeader(activeExam,teacherProfile?.schoolYear).title}</h2>
                                  <p className="text-sm">{examDocumentHeader(activeExam,teacherProfile?.schoolYear).year}</p>
                                  <p className="font-bold text-sm">Môn: Toán – Lớp 4</p>
                                  <p className="italic text-xs">Thời gian làm bài: {activeExam.durationMinutes} phút (không kể thời gian phát đề) – Mã đề: {activeExamCode}</p>
                                </div>
                                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                                  <span>Họ và tên: ........................................................</span>
                                  <label className="flex items-center gap-1">Lớp: <input type="text" value={className} onChange={e=>setClassName(e.target.value)} aria-label="Tên lớp" className="w-16 bg-transparent border-b border-transparent hover:border-indigo-300 focus:border-indigo-500 focus:outline-none"/></label>
                                </div>
                                <table className="w-full border-collapse text-sm border border-slate-700"><thead><tr><th className="w-[17%] border border-slate-700 p-1">Điểm</th><th className="border border-slate-700 p-1">Nhận xét của giáo viên</th></tr></thead><tbody><tr><td className="h-8 border border-slate-700"></td><td className="border border-slate-700"></td></tr></tbody></table>
                              </div>

                              {/* Matrix Mismatch Warning Banner */}
                              {activeExam.workflowStatus === 'Cần điều chỉnh ma trận' &&
                                !showStudentPreviewClean && (
                                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 no-print">
                                    <div className="flex items-center gap-2">
                                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                                      <span>
                                        Số lượng câu hỏi hoặc tổng điểm ({formatVietnameseDecimal(scoreAudit.total)}/10,0đ) đã thay đổi so với ma trận ban đầu.
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setActiveDetailTab('audit')}
                                      className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-xl text-xs shrink-0"
                                    >
                                      Xem chi tiết rà soát
                                    </button>
                                  </div>
                                )}

                              {/* Clean Section Subtitle */}
                              {!showStudentPreviewClean && (
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-100 no-print">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                                      Nội dung đề kiểm tra ({displayedQuestions.length} câu • {paginatedA4Sheets.length} trang A4)
                                    </span>
                                    <span className="px-2 py-0.5 bg-blue-50 text-[#2563EB] rounded-md text-[11px] font-semibold border border-blue-200">
                                      Bài {activeExam.config?.startLessonId || 1}–
                                      {activeExam.config?.endLessonId || 17}
                                    </span>
                                  </div>
                                  <span className="text-[11px] text-slate-400">
                                    Chọn câu để mở công cụ thay câu theo YCCĐ, mức độ và dạng câu
                                  </span>
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="no-print flex items-center justify-between pb-3 border-b border-slate-200 text-xs text-slate-500">
                              <span className="font-semibold text-slate-700">
                                {activeExam.title} — Mã đề {activeExamCode}
                              </span>
                              <span className="tabular-nums">
                                Trang {sheet.pageNumber} / {paginatedA4Sheets.length}
                              </span>
                            </div>
                          )}

                          {/* Questions on this A4 Sheet */}
                          <div className="space-y-4">
                            {sheet.questions.map((q) => (
                              <React.Fragment key={q.id}>
                                {!q.previewContinuation && q.id === firstObjId && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-2 border-slate-800/70">
                                    <div className="flex items-center gap-2">
                                      <span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6]" />
                                      <h3 className="font-extrabold text-[#0F172A] text-sm uppercase tracking-wide">
                                        I. PHẦN TRẮC NGHIỆM ({formatVietnameseDecimal(objPoints)} điểm)
                                      </h3>
                                    </div>
                                    <span className="text-xs text-slate-500 italic hidden sm:inline">
                                      Khoanh tròn vào chữ cái đặt trước câu trả lời đúng (hoặc thực hiện theo yêu cầu):
                                    </span>
                                  </div>
                                )}

                                {!q.previewContinuation && q.id === firstConstrId && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 pt-2 border-b-2 border-slate-800/70">
                                    <div className="flex items-center gap-2">
                                      <span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
                                      <h3 className="font-extrabold text-[#0F172A] text-sm uppercase tracking-wide">
                                        II. PHẦN TỰ LUẬN ({formatVietnameseDecimal(constrPoints)} điểm)
                                      </h3>
                                    </div>
                                    <span className="text-xs text-slate-500 italic hidden sm:inline">
                                      Trình bày chi tiết lời giải, phép tính và đáp số vào phần bài làm:
                                    </span>
                                  </div>
                                )}

                                {renderQuestionItem(q)}
                              </React.Fragment>
                            ))}
                          </div>
                        </div>

                        {/* A4 Page Footer */}
                        <div className="no-print pt-4 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                          <span>Mã đề {activeExamCode}</span>
                          <span>
                            Trang {sheet.pageNumber} / {paginatedA4Sheets.length}
                          </span>
                        </div>
                      </div>
                    ));
                  })()}
                </motion.div>
              )}

              {/* TAB 2: MA TRẬN & BẢNG ĐẶC TẢ ĐỀ KIỂM TRA (THÔNG TƯ 27) */}
              {activeDetailTab === 'matrix' && (
                <motion.div
                  key="tab-matrix"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="max-w-5xl mx-auto"
                >
                  <InteractiveMatrixCard
                    initialMatrix={activeExam.matrix}
                    config={
                      activeExam.config || {
                        semester: activeExam.semester,
                        examType: activeExam.examType,
                        durationMinutes: activeExam.durationMinutes,
                        totalPoints: activeExam.totalPoints || 10,
                        format: 'mcq_and_essay',
                        mcqCount: mcqQuestions.length,
                        essayCount: essayQuestions.length,
                        learningScope: activeExam.learningScope,
                        levelDistribution: { level1: 40, level2: 40, level3: 20 }
                      }
                    }
                    isApproved={activeExam.matrixApprovalStatus === 'approved' && Boolean(activeExam.approvedMatrixHash)}
                    matrixVersion={activeExam.approvedMatrixVersion || 1}
                    onMatrixChange={async (updatedRows) => {
                      await saveExam({
                        ...activeExam,
                        matrix: updatedRows,
                        matrixApprovalStatus: 'pending',
                        approvedMatrixHash: undefined,
                        approvalStatusByCode: {},
                        workflowStatus: 'Cần điều chỉnh ma trận',
                        updatedAt: new Date().toISOString()
                      });
                    }}
                    onApproveMatrix={async (approvedRows, nextVer) => {
                      if (activeExam.generationSource === 'v6_bank') {
                        setIsSavingDoc(true);
                        try {
                          const v6UserId = activeExam.userId || user?.uid || guestOwner || 'guest:default';
                          const data = await reviseMatrixWithBrowserV6({
                            exam: activeExam,
                            matrix: approvedRows,
                            userId: v6UserId,
                            historyExams: recentExamHistory([...allExams, activeExam]).map(compactExamHistory)
                          });
                          if (!isCurrentV6Exam(data.exam)) throw new Error('Chưa tìm được tổ hợp thay thế đúng phiên bản V6.');
                          const revised: MathExam = data.exam;
                          if (guestOwner && revised.v6UsageHistory) {
                            recordGuestUsage(guestOwner, [{ id: newGuestId(), updatedAt: new Date().toISOString(), v6UsageHistory: revised.v6UsageHistory }]);
                          }
                          await applyUpdatedQuestionsAndGrading(revised.questions,revised.gradingGuide,`Điều chỉnh ma trận v${revised.approvedMatrixVersion}`,revised.matrix,false,revised.v6UsageHistory,revised);
                          if (user?.uid && !activeExam.isSampleData && activeExam.id && revised.approvedMatrixHash && revised.approvedMatrixVersion) {
                            try {
                              await saveApprovedMatrixToFirestore({
                                examId: activeExam.id,
                                userId: user.uid,
                                approvedMatrix: revised.matrix,
                                approvedMatrixVersion: revised.approvedMatrixVersion,
                                approvedMatrixHash: revised.approvedMatrixHash,
                                approvedAt: new Date().toISOString(),
                                approvedByUid: user.uid
                              });
                            } catch (syncErr) {
                              console.warn('[exam-detail] Revised matrix archive sync failed:', syncErr);
                              showToast({type:'error',title:'Đề đã cập nhật nhưng chưa đồng bộ được bản ma trận lưu trữ',description:'Kiểm tra kết nối và lưu lại ma trận trước khi tiếp tục.'});
                              return;
                            }
                          }
                          showToast({type:'success',title:'Đã thay câu hỏi theo đặc tả và kiểm định lại các mã đề',description:`Giữ nguyên ${data.retainedOrders?.length || 0} vị trí; các mã đề cần giáo viên phê duyệt lại.`});
                        } catch (error) {
                          showToast({type:'error',title:'Chưa hoàn tất điều chỉnh ma trận',description:error instanceof Error?error.message:'Cần kiểm tra lại đặc tả.'});
                        } finally { setIsSavingDoc(false); }
                        return;
                      }
                      const resolvedConfig = activeExam.config || {
                        semester: activeExam.semester,
                        examType: activeExam.examType,
                        durationMinutes: activeExam.durationMinutes,
                        totalPoints: activeExam.totalPoints || 10,
                        format: 'mcq_and_essay',
                        mcqCount: mcqQuestions.length,
                        essayCount: essayQuestions.length,
                        learningScope: activeExam.learningScope,
                        levelDistribution: { level1: 40, level2: 40, level3: 20 }
                      };
                      const nextVersionNum = nextVer || (activeExam.approvedMatrixVersion || 1);
                      const hash = computeMatrixIntegrityHash(
                        approvedRows,
                        resolvedConfig,
                        nextVersionNum
                      );
                      const slots = expandMatrixToSlots(approvedRows, resolvedConfig);
                      const syncedQuestions = displayedQuestions.map((q, idx) => {
                        const slot = slots[idx];
                        if (!slot) return q;
                        return {
                          ...q,
                          order: idx + 1,
                          level: slot.level,
                          score: slot.score,
                          topic: slot.topic || q.topic,
                          subtopic: slot.subtopic || q.subtopic,
                          learningObjective: slot.learningObjective || q.learningObjective
                        };
                      });
                      const syncedGrading = displayedGradingGuide.map((g, idx) => {
                        const slot = slots[idx];
                        if (!slot) return g;
                        return {
                          ...g,
                          score: slot.score
                        };
                      });
                      const updated = await applyUpdatedQuestionsAndGrading(
                        syncedQuestions,
                        syncedGrading,
                        `Xác nhận ma trận & bảng đặc tả (v${nextVersionNum})`,
                        approvedRows
                      );
                      await saveExam({
                        ...updated,
                        matrix: approvedRows,
                        approvedMatrixVersion: nextVersionNum,
                        approvedMatrixHash: hash,
                        approvedAt: new Date().toISOString(),
                        workflowStatus: 'Ma trận đã duyệt'
                      });
                      showToast({
                        type: 'success',
                        title: 'Đã xác nhận ma trận & đồng bộ cấu trúc đề!',
                        description:
                          'Thông tin mức độ, điểm số và yêu cầu cần đạt đã được đồng bộ với đề và Trợ lý AI.'
                      });
                    }}
                  />
                </motion.div>
              )}

              {/* TAB 3: ĐÁP ÁN & HƯỚNG DẪN CHẤM */}
              {activeDetailTab === 'rubric' && (
                <motion.div
                  key={`tab-rubric-${activeExamCode}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="bg-white border border-slate-200 rounded-[22px] p-6 shadow-xs space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <h3 className="text-base font-bold text-[#0F172A]">
                        Đáp án và Hướng dẫn chấm chi tiết — Mã đề {activeExamCode}
                      </h3>
                      <p className="text-xs text-[#64748B]">
                        Tích hợp đầy đủ đáp án trắc nghiệm, các bước giải tự luận, đơn vị và biểu điểm thành phần
                      </p>
                    </div>
                    <StatusBadge variant="success">Thang điểm 10,0</StatusBadge>
                  </div>

                  <div className="document-paper space-y-5 font-serif text-slate-900 bg-white rounded-xl p-4">
                    <div className="text-center leading-snug">
                      <p className="font-bold text-base">ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM</p>
                      <p className="font-bold text-sm">{examDocumentHeader(activeExam,teacherProfile?.schoolYear).period} – Môn: Toán – Lớp 4</p>
                      <p className="text-sm">{examDocumentHeader(activeExam,teacherProfile?.schoolYear).year} – Mã đề: {activeExamCode}</p>
                    </div>
                    {gradingSections(displayedQuestions,displayedGradingGuide).map(section=>(
                      <section key={section.title} className="space-y-2">
                        <h4 className="font-bold text-sm">{section.title}</h4>
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[320px] border-collapse table-fixed text-sm">
                            <colgroup><col className="w-[15%]"/><col/><col className="w-[13%]"/></colgroup>
                            <thead><tr>{['Câu','Đáp án / Nội dung chấm','Điểm'].map(label=><th key={label} className="border border-slate-400 bg-slate-50 p-2 text-center">{label}</th>)}</tr></thead>
                            <tbody>{section.items.map(item=>{
                              const q=item.question;
                              const rowCount=item.rows.length+(item.solution?1:0)+(item.issue?1:0);
                              const questionCell=(<td rowSpan={rowCount} className="border border-slate-400 align-top text-center p-2 font-bold tabular-nums">
                                {q.order}<div className="text-xs font-normal">({formatVietnameseDecimal(item.total)} đ)</div>
                                
                              </td>);
                              return <React.Fragment key={q.id}>
                                {item.solution&&<tr>{questionCell}<td className="border border-slate-400 p-2 whitespace-pre-wrap"><span className="font-semibold">Bài giải tham khảo:</span><div><MathText text={item.solution}/></div></td><td className="border border-slate-400"></td></tr>}
                                {item.rows.map((row,i)=><tr key={i}>{i===0&&!item.solution&&questionCell}<td className="border border-slate-400 p-2 whitespace-pre-wrap break-words"><MathText text={`${row.label?row.label+' ':''}${row.text}`}/></td><td className="border border-slate-400 text-center p-2 tabular-nums">{row.points===null?'—':formatVietnameseDecimal(row.points)}</td></tr>)}
                                {item.issue&&<tr><td colSpan={2} className="border border-amber-400 text-amber-800 p-2">{item.issue}</td></tr>}
                              </React.Fragment>;
                            })}</tbody>
                          </table>
                        </div>
                      </section>
                    ))}
                    <p className="text-right font-bold">Tổng điểm: {formatVietnameseDecimal(displayedQuestions.reduce((s,q)=>s+q.score,0))} điểm</p>
                    <p className="text-xs italic leading-relaxed">{gradingPolicyNote}</p>
                    <details className="no-print rounded-lg border border-slate-200 p-3 text-sm">
                      <summary className="cursor-pointer font-semibold">Giải thích đáp án trắc nghiệm</summary>
                      <div className="mt-3 space-y-3">{gradingSections(displayedQuestions,displayedGradingGuide).filter(section=>section.objective).flatMap(section=>section.items).map(item=>{
                        const g=displayedGradingGuide.find(entry=>entry.questionId===item.question.id)||displayedGradingGuide.find(entry=>entry.questionOrder===item.question.order);
                        return g?.detailedSolution?.trim()?<div key={item.question.id}><p className="font-semibold">Câu {item.question.order}</p><div className="whitespace-pre-wrap"><MathText text={g.detailedSolution}/></div></div>:null;
                      })}</div>
                    </details>
                  </div>
                </motion.div>
              )}

              {/* TAB 4: KIỂM TRA CHẤT LƯỢNG ĐỀ */}
              {activeDetailTab === 'audit' && (
                <motion.div
                  key="tab-audit"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="bg-white border border-slate-200 rounded-[22px] p-6 shadow-xs space-y-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-[#0F172A]">
                        Báo cáo kiểm tra chất lượng đề kiểm tra
                      </h3>
                      <p className="text-xs text-[#64748B]">
                        Rà soát tự động theo quy định Thông tư 27/2020/TT-BGDĐT. Các mục chưa thể xác minh tự động được gắn nhãn trung thực để giáo viên thẩm định.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {missingVisualQuestions.length > 0 && (
                        <button
                          type="button"
                          onClick={openMissingVisualRevision}
                          data-testid="review-missing-visual-btn"
                          className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold rounded-xl text-xs flex items-center gap-1.5 btn-interactive shrink-0"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>{`Xem và thay câu thiếu hình (${missingVisualQuestions.length})`}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleRunPedagogicalReview}
                        disabled={isAiReviewing}
                        className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-[#6366F1] border border-indigo-200 font-bold rounded-xl text-xs flex items-center gap-1.5 btn-interactive shrink-0"
                      >
                        <Sparkles className={`w-3.5 h-3.5 ${isAiReviewing ? 'animate-spin' : ''}`} />
                        <span>{isAiReviewing ? 'Đang rà soát AI...' : 'Rà soát cùng AI'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleReRunQualityAudit}
                        disabled={isAuditing}
                        className="px-4 py-2 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-xs btn-interactive shrink-0"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isAuditing ? 'animate-spin' : ''}`} />
                        <span>{isAuditing ? 'Đang kiểm tra lại...' : 'Kiểm tra lại'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Honest Status Metric Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
                    <div className="p-4 rounded-2xl border border-slate-200 bg-[#F8FAFF] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 font-medium">Tổng điểm 10,0</span>
                        {scoreAudit.isValid ? (
                          <CheckCircle2 className="w-4 h-4 text-[#059669]" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-rose-600" />
                        )}
                      </div>
                      <p className="text-lg font-extrabold text-[#0F172A] tabular-nums">
                        {formatVietnameseDecimal(scoreAudit.total)} / 10,0đ
                      </p>
                      <StatusBadge variant={scoreAudit.isValid ? 'success' : 'warning'}>
                        {comprehensiveAudit.isPointsTen}
                      </StatusBadge>
                    </div>

                    <div className="p-4 rounded-2xl border border-slate-200 bg-[#F8FAFF] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 font-medium">Phân bố 3 mức độ</span>
                        {comprehensiveAudit.isLevelsBalanced === 'Đã kiểm tra tự động' ||
                        comprehensiveAudit.isLevelsBalanced === 'Đạt' ? (
                          <CheckCircle2 className="w-4 h-4 text-[#059669]" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                        )}
                      </div>
                      <p className="text-xs font-bold text-[#0F172A] tabular-nums">
                        Thực tế: M1 {levelDist.level1Percent}% • M2 {levelDist.level2Percent}% • M3 {levelDist.level3Percent}%
                      </p>
                      <p className="text-[10px] text-slate-500 font-medium">
                        Mục tiêu: M1 {activeExam.config?.levelDistribution?.level1 ?? 40}% • M2 {activeExam.config?.levelDistribution?.level2 ?? 40}% • M3 {activeExam.config?.levelDistribution?.level3 ?? 20}%
                      </p>
                      <StatusBadge
                        variant={
                          comprehensiveAudit.isLevelsBalanced === 'Đã kiểm tra tự động' ||
                          comprehensiveAudit.isLevelsBalanced === 'Đạt'
                            ? 'success'
                            : 'warning'
                        }
                      >
                        {comprehensiveAudit.isLevelsBalanced}
                      </StatusBadge>
                    </div>

                    <div className="p-4 rounded-2xl border border-slate-200 bg-[#F8FAFF] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 font-medium">Phép tính & Hướng dẫn chấm</span>
                        {(comprehensiveAudit.isCalculationsCorrect === 'Đã kiểm tra tự động' ||
                          comprehensiveAudit.isCalculationsCorrect === 'Đạt') &&
                        comprehensiveAudit.isRubricSynced !== 'Phát hiện lỗi' ? (
                          <CheckCircle2 className="w-4 h-4 text-[#059669]" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-rose-600" />
                        )}
                      </div>
                      <p className="text-xs font-bold text-[#0F172A]">
                        HDC: {comprehensiveAudit.isRubricSynced || 'Đã kiểm tra tự động'}
                      </p>
                      <StatusBadge
                        variant={
                          (comprehensiveAudit.isCalculationsCorrect === 'Đã kiểm tra tự động' ||
                            comprehensiveAudit.isCalculationsCorrect === 'Đạt') &&
                          comprehensiveAudit.isRubricSynced !== 'Phát hiện lỗi'
                            ? 'success'
                            : 'warning'
                        }
                      >
                        {comprehensiveAudit.isRubricSynced === 'Phát hiện lỗi'
                          ? 'Phát hiện lỗi HDC'
                          : comprehensiveAudit.isCalculationsCorrect}
                      </StatusBadge>
                    </div>

                    <div className="p-4 rounded-2xl border border-slate-200 bg-[#F8FAFF] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 font-medium">Phạm vi & Chống trùng lặp</span>
                        {comprehensiveAudit.isCurriculumAligned === 'Đã kiểm tra tự động' &&
                        comprehensiveAudit.isDuplicateFree === 'Đã kiểm tra tự động' ? (
                          <CheckCircle2 className="w-4 h-4 text-[#059669]" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                        )}
                      </div>
                      <p className="text-xs font-bold text-[#0F172A] truncate">
                        Bài {activeExam.config?.startLessonId || 1}–
                        {activeExam.config?.endLessonId || 17}
                      </p>
                      <StatusBadge
                        variant={
                          comprehensiveAudit.isDuplicateFree === 'Phát hiện lỗi' ||
                          comprehensiveAudit.isCurriculumAligned === 'Phát hiện lỗi'
                            ? 'warning'
                            : 'success'
                        }
                      >
                        {comprehensiveAudit.isDuplicateFree === 'Phát hiện lỗi'
                          ? 'Phát hiện trùng câu'
                          : comprehensiveAudit.isCurriculumAligned}
                      </StatusBadge>
                    </div>
                  </div>

                  <details className="rounded-xl border border-slate-200 p-4 text-sm">
                    <summary className="cursor-pointer font-bold text-slate-800">Phân bố nội dung của mã đề {activeExamCode}</summary>
                    <p className="mt-2 text-xs text-slate-500">Thống kê trên câu hỏi đang hiển thị; phân nhóm theo dữ liệu ngân hàng, không phải điểm đánh giá thực nghiệm.</p>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead><tr className="border-b border-slate-200"><th className="py-2 pr-3">Nội dung</th><th className="py-2 pr-3">Số câu</th><th className="py-2 pr-3">Điểm</th><th className="py-2">Câu TL</th></tr></thead>
                        <tbody>{coverageSummary.groups.map(g => <tr key={g.key} className="border-b border-slate-100"><td className="py-2 pr-3">{g.label}</td><td>{g.count}</td><td>{formatVietnameseDecimal(g.points)}</td><td>{g.written}</td></tr>)}</tbody>
                      </table>
                    </div>
                    <p className="mt-3 text-xs text-slate-600">Có hình: {coverageSummary.images}/{displayedQuestions.length} câu. Có nhãn kỹ năng: {coverageSummary.skillMetadataCount}/{displayedQuestions.length} câu; {coverageSummary.distinctKnownSkills} kỹ năng khác nhau.</p>
                    {coverageSummary.repeatedSkills.length > 0 && <p className="mt-2 text-xs text-slate-600">Có {coverageSummary.repeatedSkills.length} kỹ năng được đánh giá nhiều lần; kiểm tra sự khác nhau của nhiệm vụ và số liệu, đặc biệt với đề chuyên đề.</p>}
                  </details>

                  {/* Feature II.9 & II.10: Independent AI Re-Solver ("Chấm thử đề") + Student Completion Time Estimator ("Ước tính thời gian làm bài") */}
                  {(() => {
                    const reSolveList =
                      comprehensiveAudit.reSolveResults || solveAndCrossCheckExam(activeExam);
                    const timeEst =
                      comprehensiveAudit.timeEstimate || estimateExamCompletionTime(activeExam);
                    const matchedCount = reSolveList.filter((r) => r.isMatch).length;
                    const mismatchCount = reSolveList.filter(
                      (r) => !r.isMatch && r.confidence === 'deterministic'
                    ).length;

                    return (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                        {/* Card 1: Independent Re-Solver */}
                        <div className="p-4 rounded-2xl border border-indigo-100 bg-gradient-to-br from-[#F8FAFF] to-white space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#0F172A] flex items-center gap-1.5">
                              <Calculator className="w-4 h-4 text-[#6366F1]" />
                              <span>Chấm thử đề độc lập & Đối chiếu đáp án</span>
                            </span>
                            <StatusBadge
                              variant={mismatchCount > 0 ? 'warning' : 'success'}
                            >
                              {mismatchCount > 0
                                ? `Phát hiện ${mismatchCount} câu lệch đáp án`
                                : `Khớp ${matchedCount}/${reSolveList.length} câu tự động`}
                            </StatusBadge>
                          </div>
                          <p className="text-slate-600 leading-relaxed">
                            Hệ thống tự trích xuất dữ kiện số học, lập phép tính độc lập và đối chiếu trực tiếp với đáp án/hướng dẫn chấm của từng câu.
                          </p>
                          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                            {reSolveList.map((r) => (
                              <div
                                key={r.questionId}
                                className="px-3 py-1.5 rounded-xl bg-white border border-slate-200/80 flex items-center justify-between gap-2"
                              >
                                <span className="font-semibold text-slate-800 truncate">
                                  <strong>Câu {r.questionOrder}:</strong> {r.explanation}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                    r.isMatch
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : r.confidence === 'deterministic'
                                      ? 'bg-rose-100 text-rose-700'
                                      : 'bg-amber-50 text-amber-700'
                                  }`}
                                >
                                  {r.isMatch
                                    ? 'Khớp 100%'
                                    : r.confidence === 'deterministic'
                                    ? 'Lệch đáp án'
                                    : 'Cần GV duyệt'}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Card 2: Student Completion Time Estimator */}
                        <div className="p-4 rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50/40 to-white space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#0F172A] flex items-center gap-1.5">
                              <Clock className="w-4 h-4 text-emerald-600" />
                              <span>Ước tính thời gian học sinh lớp 4 làm bài</span>
                            </span>
                            <StatusBadge
                              variant={timeEst.isOverloaded ? 'warning' : 'success'}
                            >
                              ~{timeEst.totalEstimatedMinutes} phút / {timeEst.configuredDurationMinutes} phút
                            </StatusBadge>
                          </div>
                          <p className="text-slate-600 leading-relaxed">
                            {timeEst.warningMessage ||
                              `Tổng thời gian ước tính (${timeEst.totalEstimatedMinutes} phút) rất vừa sức với thời lượng ${timeEst.configuredDurationMinutes} phút (còn khoảng ${Math.max(
                                0,
                                Math.round(
                                  (timeEst.configuredDurationMinutes -
                                    timeEst.totalEstimatedMinutes) *
                                    10
                                ) / 10
                              )} phút để học sinh soát bài).`}
                          </p>
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {(timeEst.perQuestion || []).map((pq) => (
                              <span
                                key={pq.questionId}
                                title={pq.rationale || pq.reason}
                                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 tabular-nums"
                              >
                                Câu {pq.questionOrder}: {pq.estimatedMinutes}p
                              </span>
                            ))}
                          </div>
                          {timeEst.isOverloaded && (
                            <div className="pt-2 border-t border-amber-200/80 flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-amber-900">
                                Đề đang vượt thời lượng quy định ({timeEst.totalEstimatedMinutes}p / {timeEst.configuredDurationMinutes}p). Giáo viên cần rút gọn trước khi xuất đề:
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  const simplified = enforceExamDurationLimit(activeExam);
                                  if (simplified.adjusted) {
                                    await applyUpdatedQuestionsAndGrading(
                                      simplified.exam.questions,
                                      simplified.exam.gradingGuide,
                                      `Giáo viên xác nhận rút gọn câu nhiều ý để vừa thời lượng ${activeExam.durationMinutes || 40} phút`
                                    );
                                    showToast({
                                      type: 'success',
                                      title: `Đã rút gọn câu hỏi theo xác nhận của giáo viên`,
                                      description: simplified.adjustmentNotes.join(' ')
                                    });
                                  } else {
                                    showToast({
                                      type: 'info',
                                      title: 'Thầy/Cô vui lòng chọn câu tự luận dài trên trang A4 để rút gọn bớt bước tính.'
                                    });
                                  }
                                }}
                                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] cursor-pointer shrink-0"
                              >
                                Xác nhận rút gọn câu nhiều ý
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Audit Notes (Clickable to jump to offending question or matrix row, with Hiển thị thêm & Thu gọn - Item 12) */}
                  <div className="p-4 bg-[#F8FAFF] rounded-2xl border border-slate-200 space-y-2.5 text-xs">
                    <h4 className="font-bold text-[#0F172A]">
                      Ghi chú rà soát Mã đề {activeExamCode} ({comprehensiveAudit.notes.length} mục — Nhấp vào dòng cảnh báo để mở vị trí cần sửa):
                    </h4>
                    <ul className="space-y-1.5 text-slate-700">
                      {comprehensiveAudit.notes.slice(0, visibleTabAuditCount).map((note, i) => {
                        const qMatch = note.match(/Câu\s+(\d+)/i);
                        const matchedOrder = qMatch ? Number(qMatch[1]) : undefined;
                        return (
                          <li key={i} className="flex items-start gap-2">
                            <span className="text-[#6366F1] font-bold">•</span>
                            {matchedOrder ? (
                              <button
                                type="button"
                                onClick={() => handleJumpToAuditTarget(undefined, matchedOrder)}
                                className="text-left hover:text-[#6366F1] hover:underline font-medium"
                              >
                                {note} <span className="text-[#6366F1] font-bold ml-1">→ Mở Câu {matchedOrder}</span>
                              </button>
                            ) : (
                              <span>{note}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {comprehensiveAudit.notes.length > 5 && (
                      <div className="flex items-center gap-2 pt-1">
                        {comprehensiveAudit.notes.length > visibleTabAuditCount && (
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleTabAuditCount(comprehensiveAudit.notes.length)
                            }
                            className="px-3 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-700 font-bold text-[11px] hover:bg-indigo-50 cursor-pointer"
                          >
                            Hiển thị thêm ({comprehensiveAudit.notes.length - visibleTabAuditCount})
                          </button>
                        )}
                        {visibleTabAuditCount > 5 && (
                          <button
                            type="button"
                            onClick={() => setVisibleTabAuditCount(5)}
                            className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] cursor-pointer"
                          >
                            Thu gọn
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Per-Question Detailed Verification Table (Uses displayedQuestions for Code 101 / 102 independence - Item 4) */}
                  <div className="space-y-2.5">
                    <h4 className="font-bold text-[#0F172A] text-xs">
                      Chi tiết kiểm tra từng câu hỏi Mã đề {activeExamCode} (Nhấp vào câu bất kỳ để nhảy tới trang A4):
                    </h4>
                    <div className="border border-slate-200 rounded-2xl overflow-x-auto text-xs">
                      <table className="w-full min-w-[680px] text-left border-collapse">
                        <thead className="bg-[#F1F5F9] text-[#0F172A] font-bold border-b border-slate-200">
                          <tr>
                            <th className="p-3 text-center w-16">Câu</th>
                            <th className="p-3">Mạch kiến thức & Nguồn</th>
                            <th className="p-3">Kết quả rà soát chi tiết</th>
                            <th className="p-3 text-center w-48">Tầng xác minh</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-slate-700">
                          {displayedQuestions.map((q) => {
                            const qAudit = comprehensiveAudit.questionAudits?.find(
                              (qa) => qa.questionId === q.id || qa.questionOrder === q.order
                            );
                            const rawStatus = qAudit?.status || q.verifiedStatus;
                            const statusLabel: string =
                              rawStatus === 'Đạt' || rawStatus === 'Đã kiểm tra tự động'
                                ? qAudit?.verificationLayer === 'ai_reviewed'
                                  ? 'AI đã rà soát'
                                  : 'Đã kiểm chứng bằng thuật toán'
                                : rawStatus;
                            const isOk =
                              statusLabel === 'Đã kiểm chứng bằng thuật toán' ||
                              statusLabel === 'AI đã rà soát' ||
                              statusLabel === 'Đã kiểm tra tự động';

                            return (
                              <tr
                                key={q.id}
                                onClick={() =>
                                  handleJumpToAuditTarget(
                                    q.id,
                                    q.order,
                                    qAudit?.targetMatrixRowId
                                  )
                                }
                                title={`Nhấp để nhảy tới Câu ${q.order} trên trang giấy A4`}
                                className="hover:bg-indigo-50/50 cursor-pointer transition-colors"
                              >
                                <td className="p-3 text-center font-bold text-[#6366F1] tabular-nums underline-offset-2 hover:underline">
                                  Câu {q.order}
                                </td>
                                <td className="p-3">
                                  <p className="font-bold text-[#0F172A]">
                                    {q.topic} (Mức {q.level} • {formatVietnameseDecimal(q.score)}đ)
                                  </p>
                                  <p className="text-[11px] text-[#6366F1] font-semibold mt-0.5">
                                    {q.sourceReason}
                                  </p>
                                </td>
                                <td className="p-3">
                                  {qAudit && qAudit.messages.length > 0 ? (
                                    <ul className="space-y-1 text-rose-700 font-medium">
                                      {qAudit.messages.map((m, mIdx) => (
                                        <li key={mIdx}>• {m}</li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <span className="text-emerald-700 font-medium">
                                      Phép tính, đáp án, biểu điểm ({formatVietnameseDecimal(q.score)}đ) và phạm vi bài học hợp lệ.
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-center">
                                  <StatusBadge variant={isOk ? 'success' : 'warning'}>
                                    {statusLabel}
                                  </StatusBadge>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Version History Log with Preview, Diff, Restore, Hiển thị thêm & Thu gọn (Item 12) */}
                  {activeExam.versionHistory && activeExam.versionHistory.length > 0 && (
                    <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5 text-xs">
                      <h4 className="font-bold text-[#0F172A] flex items-center gap-1.5">
                        <History className="w-4 h-4 text-[#6366F1]" />
                        <span>Lịch sử chỉnh sửa phiên bản toàn đề ({activeExam.versionHistory.length})</span>
                      </h4>
                      <div className="space-y-1.5 text-slate-600">
                        {activeExam.versionHistory.slice(0, visibleVersionCount).map((ver, vIdx) => (
                          <div
                            key={ver.versionId}
                            className="flex flex-wrap items-center justify-between gap-2 py-2 px-3 bg-white rounded-xl border border-slate-200/80"
                          >
                            <div>
                              <span className="font-bold text-slate-800">
                                {ver.reason || ver.label || 'Cập nhật đề'}
                              </span>
                              {vIdx === 0 && (
                                <span className="ml-2 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                                  Hiện tại
                                </span>
                              )}
                              <span className="block text-[11px] text-slate-500 tabular-nums mt-0.5">
                                {ver.totalQuestions ?? ver.questionsCount ?? 0} câu • {formatVietnameseDecimal(ver.totalPoints ?? 10)}đ
                                {ver.createdAt || ver.savedAt
                                  ? ` • ${new Date(ver.createdAt || ver.savedAt || '').toLocaleTimeString('vi-VN', {
                                      hour: '2-digit',
                                      minute: '2-digit'
                                    })}`
                                  : ''}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {((ver.questions && ver.questions.length > 0) ||
                                ver.storedInSubcollection) && (
                                <button
                                  type="button"
                                  onClick={() => void handleOpenVersionDiff(ver)}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[11px] flex items-center gap-1"
                                >
                                  <Eye className="w-3 h-3" /> So sánh
                                </button>
                              )}
                              {vIdx > 0 &&
                                ((ver.questions && ver.questions.length > 0) ||
                                  ver.storedInSubcollection) && (
                                  <button
                                    type="button"
                                    onClick={() => void handleRestoreVersion(ver)}
                                    className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-[#6366F1] font-semibold text-[11px] flex items-center gap-1"
                                  >
                                    <RotateCcw className="w-3 h-3" /> Khôi phục
                                  </button>
                                )}
                            </div>
                          </div>
                        ))}
                      </div>
                      {activeExam.versionHistory.length > 4 && (
                        <div className="flex items-center gap-2 pt-1">
                          {activeExam.versionHistory.length > visibleVersionCount && (
                            <button
                              type="button"
                              onClick={() =>
                                setVisibleVersionCount((prev) =>
                                  Math.min(activeExam.versionHistory!.length, prev + 6)
                                )
                              }
                              className="px-3 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-700 font-bold text-[11px] hover:bg-indigo-50 cursor-pointer"
                            >
                              Hiển thị thêm ({activeExam.versionHistory.length - visibleVersionCount})
                            </button>
                          )}
                          {visibleVersionCount > 4 && (
                            <button
                              type="button"
                              onClick={() => setVisibleVersionCount(4)}
                              className="px-3 py-1 rounded-lg bg-slate-200/70 hover:bg-slate-200 text-slate-700 font-bold text-[11px] cursor-pointer"
                            >
                              Thu gọn
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Floating Bottom Page Controller (Auto-dim on scroll, zoom, fit width, question index nav) */}
          <div
            className={`sticky bottom-4 mx-auto w-fit z-30 flex items-center gap-2.5 px-4 py-2 bg-white/95 backdrop-blur-md border border-indigo-100 shadow-[0_10px_30px_-5px_rgba(15,23,42,0.15)] rounded-full text-xs text-slate-700 transition-opacity duration-300 no-print mt-6 ${
              isDocScrolling ? 'opacity-40 hover:opacity-100' : 'opacity-100'
            }`}
          >
            {/* Quick Question List Popover Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowQuestionIndex((v) => !v)}
                className={`px-2.5 py-1 rounded-full font-bold text-[11px] flex items-center gap-1.5 transition-colors ${
                  showQuestionIndex
                    ? 'bg-[#6366F1] text-white shadow-xs'
                    : 'bg-indigo-50 hover:bg-indigo-100 text-[#4F46E5]'
                }`}
                title="Mở danh sách câu hỏi để xem nhanh và chuyển vị trí"
              >
                <ListOrdered className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Danh sách câu</span>
                <span className="tabular-nums">({displayedQuestions.length})</span>
              </button>

              <AnimatePresence>
                {showQuestionIndex && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.96 }}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-full mb-3 left-0 sm:left-1/2 sm:-translate-x-1/2 w-80 sm:w-96 bg-white/95 backdrop-blur-md border border-indigo-100 rounded-2xl shadow-2xl p-3.5 space-y-2 z-50 text-xs"
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <span className="font-bold text-[#0F172A] flex items-center gap-1.5">
                        <ListOrdered className="w-4 h-4 text-[#6366F1]" />
                        <span>Danh sách câu hỏi trong đề ({displayedQuestions.length})</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowQuestionIndex(false)}
                        className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                      {displayedQuestions.map((q) => {
                        const isSelected = aiTargetQuestionId === q.id;
                        return (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => {
                              setAiTargetQuestionId(q.id);
                              setInlineActiveQuestionId(q.id);
                              setIsAiPanelOpen(true);
                              setShowQuestionIndex(false);
                              setTimeout(() => {
                                const el = document.querySelector(`[data-testid="a4-question-block-${q.order}"]`);
                                if (el && 'scrollIntoView' in el) {
                                  (el as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
                                }
                              }, 80);
                            }}
                            className={`w-full p-2 rounded-xl text-left flex items-center justify-between gap-2 border transition-colors ${
                              isSelected
                                ? 'bg-indigo-50/90 border-[#6366F1] text-[#4F46E5] font-bold shadow-2xs'
                                : 'bg-white border-slate-100 hover:bg-slate-50 text-slate-700 font-medium'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-6 h-6 rounded-lg bg-indigo-100/70 text-[#4F46E5] font-black text-[11px] flex items-center justify-center shrink-0">
                                {q.order}
                              </span>
                              <span className="truncate text-[11px]">
                                {q.content.slice(0, 40)}...
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-bold">
                                {q.type === 'mcq' ? 'TN' : 'TL'}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-[#6366F1] font-bold">
                                M{q.level}
                              </span>
                              <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                                {formatVietnameseDecimal(q.score)}đ
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <span className="h-4 w-px bg-slate-200" />

            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => jumpToA4Page(currentPage - 1)}
              className="p-1 rounded-full hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none transition-colors"
              title="Trang trước"
            >
              <ChevronLeft className="w-4 h-4 text-slate-600" />
            </button>
            <span className="font-bold tabular-nums text-slate-800 text-[11px] whitespace-nowrap">
              Trang {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => jumpToA4Page(currentPage + 1)}
              className="p-1 rounded-full hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none transition-colors"
              title="Trang sau"
            >
              <ChevronRight className="w-4 h-4 text-slate-600" />
            </button>

            <span className="h-4 w-px bg-slate-200" />

            <button
              type="button"
              onClick={() => { setFitPaper(false); setZoomLevel((z) => Math.max(25, z - 10)); }}
              className="p-1 rounded-full hover:bg-slate-100 text-slate-600 transition-colors"
              title="Thu nhỏ (-10%)"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => { setFitPaper(false); setZoomLevel(100); }}
              className="font-bold tabular-nums text-[11px] px-1.5 py-0.5 rounded-md hover:bg-slate-100 text-slate-700 transition-colors"
              title="Đặt về kích thước chuẩn 100%"
            >
              {zoomLevel}%
            </button>
            <button
              type="button"
              onClick={() => { setFitPaper(false); setZoomLevel((z) => Math.min(200, z + 10)); }}
              className="p-1 rounded-full hover:bg-slate-100 text-slate-600 transition-colors"
              title="Phóng to (+10%)"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            <span className="h-4 w-px bg-slate-200" />

            <button
              type="button"
              onClick={() => {
                setFitPaper(true); fitPaperToViewport();
                showToast({ type: 'info', title: 'Đã căn vừa trang in A4' });
              }}
              className="px-2 py-1 rounded-full hover:bg-indigo-50 text-[#6366F1] font-semibold text-[11px] flex items-center gap-1 transition-colors"
              title="Căn vừa màn hình"
            >
              <Maximize2 className="w-3 h-3" />
              <span className="hidden sm:inline">Vừa trang</span>
            </button>
          </div>
        </div>

        {/* Compact original-layout question revision panel. This contains no freeform AI/image edit tools. */}
        <AnimatePresence>
          {isAiPanelOpen && (
            <>
              <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} onClick={()=>setIsAiPanelOpen(false)} className="fixed inset-0 bg-slate-900/35 backdrop-blur-xs z-40 lg:hidden" />
              <motion.aside initial={{opacity:0,x:24}} animate={{opacity:1,x:0}} exit={{opacity:0,x:24}} transition={{duration:0.2}}
                data-testid="right-question-revision-panel"
                style={{'--ai-panel-width':`${aiPanelWidth}px`} as React.CSSProperties}
                className="fixed inset-x-0 bottom-0 max-h-[88dvh] pb-[env(safe-area-inset-bottom)] lg:pb-0 rounded-t-3xl z-50 lg:inset-y-0 lg:right-0 lg:left-auto lg:max-h-full lg:rounded-none lg:w-[var(--ai-panel-width)] lg:static lg:z-10 bg-white border-t lg:border-t-0 lg:border-l border-slate-200/90 flex flex-col shrink-0 shadow-2xl lg:shadow-none no-print relative">
                <div onMouseDown={handleStartResizeAiPanel} title="Kéo để thay đổi chiều rộng" className="hidden lg:block absolute left-0 top-0 bottom-0 w-1.5 -ml-0.5 cursor-col-resize hover:bg-indigo-500/30 z-30" />
                <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto my-2 lg:hidden"/>
                {(() => {
                  const pendingList = pendingTeacherQuestions(displayedQuestions, displayedGradingGuide, activeExam.userId);
                  const reviewedCount = displayedQuestions.length - pendingList.length;
                  const targetGrading = aiTargetQuestion
                    ? displayedGradingGuide.find(
                        (g) => g.questionId === aiTargetQuestion.id || g.questionOrder === aiTargetQuestion.order
                      )
                    : undefined;
                  const isTargetReviewed = aiTargetQuestion
                    ? isQuestionTeacherReviewed(aiTargetQuestion, targetGrading, activeExam.userId)
                    : false;
                  const nextPendingQuestion = pendingList.find((p) => p.id !== aiTargetQuestion?.id) || pendingList[0];

                  return (
                    <>
                      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
                        <div className="min-w-0">
                          <h3 className="font-bold text-sm text-slate-900">Sửa từng câu</h3>
                          <p className="text-xs text-slate-500 truncate">
                            Mã {activeExamCode}
                            {aiTargetQuestion
                              ? ` · Câu ${aiTargetQuestion.order} · ${formatVietnameseDecimal(aiTargetQuestion.score)} điểm`
                              : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid="toggle-question-review-btn"
                            onClick={() => setShowQuestionReviewBox((v) => !v)}
                            title="Mở / đóng thẩm định từng câu"
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                              reviewedCount === displayedQuestions.length && displayedQuestions.length > 0
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                : showQuestionReviewBox
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-indigo-50/70 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                            }`}
                          >
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>Thẩm định</span>
                            <span className="tabular-nums opacity-90">
                              ({reviewedCount}/{displayedQuestions.length})
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsAiPanelOpen(false)}
                            title="Đóng công cụ thay câu"
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div className="px-3 py-2 border-b border-slate-100 flex gap-1.5 overflow-x-auto shrink-0" aria-label="Chọn câu cần thay">
                        {displayedQuestions.map((q) => {
                          const qg = displayedGradingGuide.find((g) => g.questionId === q.id || g.questionOrder === q.order);
                          const qReviewed = isQuestionTeacherReviewed(q, qg, activeExam.userId);
                          const isCurrent = aiTargetQuestion?.id === q.id;
                          return (
                            <button
                              key={q.id}
                              type="button"
                              onClick={() => {
                                setAiTargetQuestionId(q.id);
                                setInlineActiveQuestionId(q.id);
                              }}
                              className={`min-w-8 h-8 px-1.5 rounded-lg text-xs font-bold border inline-flex items-center justify-center gap-0.5 transition-colors cursor-pointer shrink-0 tabular-nums ${
                                isCurrent
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : qReviewed
                                  ? 'bg-emerald-50/80 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                              }`}
                              aria-label={`Sửa câu ${q.order}${qReviewed ? ' (đã thẩm định)' : ''}`}
                              title={`Câu ${q.order}${qReviewed ? ' — Đã thẩm định' : ' — Chưa thẩm định'}`}
                            >
                              <span>{q.order}</span>
                              {qReviewed && (
                                <Check className={`w-3 h-3 shrink-0 ${isCurrent ? 'text-emerald-200' : 'text-emerald-600'}`} />
                              )}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex-1 overflow-y-auto p-3 space-y-3">
                        {aiTargetQuestion ? (
                          <>
                            {showQuestionReviewBox && (
                              <section
                                data-testid="teacher-review-panel"
                                aria-label={`Thẩm định câu ${aiTargetQuestion.order}`}
                                className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 font-bold text-slate-900">
                                    <ShieldCheck className={`w-4 h-4 shrink-0 ${isTargetReviewed ? 'text-emerald-600' : 'text-indigo-600'}`} />
                                    <span>Thẩm định câu {aiTargetQuestion.order}</span>
                                  </div>
                                  <span
                                    className={`text-[11px] font-semibold ${
                                      isTargetReviewed ? 'text-emerald-700' : 'text-amber-700'
                                    }`}
                                  >
                                    {isTargetReviewed ? 'Đã xác nhận' : 'Chưa xác nhận'}
                                  </span>
                                </div>

                                <p className="text-[11px] text-slate-600 leading-relaxed">
                                  <strong className="text-slate-800">Tự động:</strong>{' '}
                                  {aiTargetQuestion.verifiedStatus || 'Chưa kiểm tra'}
                                  {aiTargetQuestion.verificationNotes ? ` · ${aiTargetQuestion.verificationNotes}` : ''}
                                </p>

                                <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1.5 text-[11px] text-slate-700">
                                  <p className="font-bold text-slate-900">Đối chiếu đáp án & biểu điểm</p>
                                  <p>
                                    <span className="font-semibold text-slate-600">Đáp án: </span>
                                    {targetGrading?.answerSummary ? (
                                      <MathText text={targetGrading.answerSummary} />
                                    ) : (
                                      <span className="text-rose-600 font-semibold">Thiếu đáp án</span>
                                    )}
                                  </p>
                                  {targetGrading?.detailedSolution && (
                                    <p className="whitespace-pre-wrap text-slate-600 leading-relaxed">
                                      <MathText text={targetGrading.detailedSolution} />
                                    </p>
                                  )}
                                  {targetGrading?.rubricSteps && targetGrading.rubricSteps.length > 0 && (
                                    <ul className="space-y-1 pt-1 border-t border-slate-100">
                                      {targetGrading.rubricSteps.map((step, i) => (
                                        <li key={i} className="flex items-start justify-between gap-2">
                                          <span>{step.description}</span>
                                          <span className="font-semibold text-slate-800 shrink-0 tabular-nums">
                                            {formatVietnameseDecimal(step.subScore)} đ
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>

                                <label className="flex items-start gap-2 rounded-lg bg-white border border-indigo-100 p-2.5 cursor-pointer hover:bg-indigo-50/40 transition-colors">
                                  <input
                                    type="checkbox"
                                    checked={isTargetReviewed}
                                    onChange={(e) => void handleTeacherReviewQuestion(aiTargetQuestion, e.target.checked)}
                                    className="mt-0.5 accent-emerald-600 cursor-pointer"
                                  />
                                  <span className="text-slate-800 font-medium leading-snug">
                                    Tôi đã kiểm tra nội dung, hình, đáp án và biểu điểm câu {aiTargetQuestion.order}.
                                  </span>
                                </label>

                                {pendingList.length > 0 && nextPendingQuestion && nextPendingQuestion.id !== aiTargetQuestion.id && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAiTargetQuestionId(nextPendingQuestion.id);
                                      setInlineActiveQuestionId(nextPendingQuestion.id);
                                      handleJumpToAuditTarget(nextPendingQuestion.id, nextPendingQuestion.order);
                                    }}
                                    className="w-full py-1.5 px-2.5 rounded-lg bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-700 font-semibold text-[11px] transition-colors cursor-pointer"
                                  >
                                    Chuyển sang câu chưa thẩm định tiếp theo (Câu {nextPendingQuestion.order})
                                  </button>
                                )}
                              </section>
                            )}

                            <div className="rounded-lg border border-slate-200 p-3 text-xs">
                              <p className="font-semibold text-slate-900 mb-1">
                                Câu {aiTargetQuestion.order} hiện tại · Mức {aiTargetQuestion.level}
                              </p>
                              <MathText text={aiTargetQuestion.content} />
                            </div>
                            {activeExam.generationSource === 'v6_bank' ? (
                              <QuestionStructureEditor
                                key={`${activeExam.id}:${activeExamCode}:${aiTargetQuestion.id}:${activeExam.approvedMatrixVersion}`}
                                exam={activeExam}
                                question={aiTargetQuestion}
                                activeCode={activeExamCode}
                                onLoad={loadQuestionRevisionOptions}
                                onPreview={previewQuestionStructure}
                                onConfirm={confirmQuestionStructure}
                              />
                            ) : (
                              <p className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                                Chỉ có thể thay câu theo YCCĐ – Mức độ – Dạng câu khi đề có nguồn ngân hàng V6 và ma trận hợp lệ.
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="text-xs text-slate-500">Chọn một câu trên trang đề hoặc từ dãy số phía trên.</p>
                        )}
                      </div>
                      <div className="p-3 border-t border-slate-100 text-[11px] text-slate-500">
                        Mọi thay đổi cần Thầy/Cô xem trước và xác nhận ma trận. Không tự sửa các câu khác.
                      </div>
                    </>
                  );
                })()}
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        {/* Mobile Floating AI Button when Panel is Closed */}
        {!isAiPanelOpen && (
          <button
            type="button"
            onClick={() => setIsAiPanelOpen(true)}
            className="md:hidden fixed bottom-[max(1.25rem,calc(0.75rem+env(safe-area-inset-bottom)))] right-4 z-30 min-h-[44px] px-4 py-2.5 rounded-full bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold text-xs shadow-lg shadow-indigo-500/30 flex items-center gap-2 no-print btn-interactive"
          >
            <Sparkles className="w-4 h-4" />
            <span>Sửa từng câu</span>
          </button>
        )}
      </div>

      {/* Per-Question Edit History Modal ("Lịch sử từng câu") */}
      <AnimatePresence>
        {questionHistoryModalTarget && (
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
            onClick={() => setQuestionHistoryModalTarget(null)}
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white border border-slate-200 rounded-[22px] w-full max-w-xl max-h-[85vh] overflow-y-auto shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-[#0F172A]">
                    Lịch sử chỉnh sửa Câu {questionHistoryModalTarget.order}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Xem các phiên bản đã lưu trước đây và khôi phục riêng câu hỏi này.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuestionHistoryModalTarget(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200/80 space-y-1">
                <span className="text-[10px] font-bold uppercase text-[#6366F1] block">
                  Nội dung hiện tại
                </span>
                <p className="font-semibold text-[#0F172A]">
                  {questionHistoryModalTarget.content}
                </p>
              </div>

              {questionHistoryModalTarget.questionHistory &&
              questionHistoryModalTarget.questionHistory.length > 0 ? (
                <div className="space-y-2.5">
                  {questionHistoryModalTarget.questionHistory.map((h) => (
                    <div
                      key={h.historyId}
                      className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              h.actor === 'ai'
                                ? 'bg-indigo-100 text-[#4F46E5]'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {h.actor === 'ai' ? 'AI đề xuất' : 'Giáo viên sửa'}
                          </span>
                          <span className="font-bold text-[#0F172A]">{h.reason}</span>
                        </div>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {new Date(h.timestamp).toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>

                      <p className="text-slate-700 bg-white p-2.5 rounded-xl border border-slate-200/80">
                        {h.previousContent}
                      </p>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            handleRestoreQuestionFromHistory(questionHistoryModalTarget, h)
                          }
                          className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-[#6366F1] font-bold flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Khôi phục về bản này</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-8 text-center text-slate-500">
                  Câu hỏi này chưa có lịch sử chỉnh sửa trước đó.
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Note: Legacy editingQuestion modal removed per Item 16 so Right AI Panel is the sole unified question editor */}

      {/* Controlled Exam Variation Modal */}
      <AnimatePresence>
        {isVariationModalOpen && (
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
            onClick={() => setIsVariationModalOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white border border-slate-200 rounded-[22px] w-full max-w-lg shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-[#0F172A]">
                    Tạo phiên bản đề kiểm tra khác có kiểm soát
                  </h3>
                  <p className="text-slate-500 text-[11px]">
                    Chọn phương thức biến đổi câu hỏi hoặc ma trận. Phiên bản hiện tại vẫn được lưu trong lịch sử.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsVariationModalOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2">
                {(
                  [
                    {
                      id: 'keep_matrix',
                      title: 'Giữ nguyên ma trận',
                      desc: 'Giữ nguyên 100% ma trận hiện tại, sinh bộ câu hỏi tương đương khác trùng lặp.'
                    },
                    {
                      id: 'change_context',
                      title: 'Đổi dữ kiện và bối cảnh',
                      desc: 'Thay đổi toàn bộ số liệu, tên nhân vật và tình huống thực tế của các bài toán.'
                    },
                    {
                      id: 'diversify_tasks',
                      title: 'Đa dạng kiểu nhiệm vụ',
                      desc: 'Đổi cách hỏi (tính giá trị biểu thức, điền số, giải toán lời văn) trong cùng Yêu cầu cần đạt.'
                    },
                    {
                      id: 'propose_new_matrix',
                      title: 'Đề xuất ma trận khác',
                      desc: 'Chuyển sang phương án phân bổ ma trận thay thế hợp lệ và sinh đề mới.'
                    }
                  ] as const
                ).map((opt) => {
                  const isSel = selectedVariationMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedVariationMode(opt.id)}
                      className={`w-full p-3.5 rounded-2xl border text-left flex items-start gap-3 transition-all ${
                        isSel
                          ? 'border-[#6366F1] bg-indigo-50/50 ring-2 ring-[#6366F1]/15'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                          isSel
                            ? 'bg-[#6366F1] text-white'
                            : 'border border-slate-300 bg-slate-50'
                        }`}
                      >
                        {isSel && <Check className="w-3 h-3" />}
                      </div>
                      <div>
                        <p className="font-bold text-[#0F172A] text-xs sm:text-sm">{opt.title}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsVariationModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl font-semibold text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={isGeneratingVariation}
                  onClick={handleGenerateControlledVariation}
                  className="px-5 py-2 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white rounded-xl font-bold flex items-center gap-1.5 shadow-sm shadow-indigo-500/20"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isGeneratingVariation ? 'animate-spin' : ''}`} />
                  <span>{isGeneratingVariation ? 'Đang tạo phiên bản...' : 'Tạo phiên bản mới'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Compare Multi-Code Exam Variants (101, 102, 103, 104) Modal */}
      <AnimatePresence>
        {isCompareCodesOpen && code102Variant && (
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
            onClick={() => setIsCompareCodesOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white border border-slate-200 rounded-[22px] w-full max-w-4xl max-h-[88vh] overflow-y-auto shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-[#0F172A]">
                    So sánh đối chiếu các Mã đề độc lập ({activeExam.examCodes?.map((c) => c.code).join(', ')})
                  </h3>
                  <p className="text-slate-500 text-[11px]">
                    Mỗi mã đề được sinh độc lập từ cùng một ma trận đặc tả, khác biệt hoàn toàn về số liệu và tình huống.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {[2, 3, 4].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => {
                        setTargetCodeCount(cnt);
                        handleGenerateDualExamCodes(cnt);
                      }}
                      className={`px-3 py-1.5 rounded-xl font-bold border transition-colors ${
                        (activeExam.examCodes?.length || 2) === cnt
                          ? 'bg-[#6366F1] text-white border-[#6366F1]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300'
                      }`}
                    >
                      Tạo {cnt} mã đề
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setIsCompareCodesOpen(false)}
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-[#6366F1] text-sm">Mã đề 101 (Đề gốc)</h4>
                    <StatusBadge variant="success">Đạt chuẩn ma trận</StatusBadge>
                  </div>
                  {activeExam.questions.map((q) => (
                    <div key={q.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1">
                      <span className="font-bold text-[#0F172A]">
                        Câu {q.order} ({formatVietnameseDecimal(q.score)}đ • Mức {q.level}):
                      </span>
                      <p className="text-slate-700 line-clamp-2"><MathText text={q.content} /></p>
                      {q.type === 'mcq' && (
                        <span className="text-emerald-700 font-semibold block">
                          Đáp án đúng: {q.correctOption}
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-[#10B981] text-sm">
                      Mã đề {activeCodeVariant && activeCodeVariant.code !== '101' ? activeCodeVariant.code : '102'} (Đề độc lập cùng ma trận)
                    </h4>
                    <StatusBadge variant="success">
                      {code102Variant.qualityAudit?.hasBlockingErrors ? 'Cần rà soát' : 'Đã kiểm định độc lập'}
                    </StatusBadge>
                  </div>
                  {(activeCodeVariant && activeCodeVariant.code !== '101'
                    ? activeCodeVariant.questions
                    : code102Variant.questions
                  ).map((q) => (
                    <div key={q.id} className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/20 space-y-1">
                      <span className="font-bold text-[#0F172A]">
                        Câu {q.order} ({formatVietnameseDecimal(q.score)}đ • Mức {q.level}):
                      </span>
                      <p className="text-slate-700 line-clamp-2"><MathText text={q.content} /></p>
                      {q.type === 'mcq' && (
                        <span className="text-emerald-700 font-semibold block">
                          Đáp án đúng: {q.correctOption}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Feature II.5 & II.15: Personal Question Bank & Smart Natural-Language Search Modal */}
      <AnimatePresence>
        {isQuestionBankOpen && (
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
            onClick={() => setIsQuestionBankOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white border border-slate-200 rounded-[22px] w-full max-w-3xl max-h-[86vh] overflow-y-auto shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-indigo-50 text-[#6366F1] flex items-center justify-center">
                    <Bookmark className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-[#0F172A]">
                      Ngân hàng câu hỏi cá nhân & Nhập file Excel/CSV
                    </h3>
                    <p className="text-slate-500 text-[11px]">
                      Tìm nhanh câu hỏi theo bài học, mức độ, dạng bài và đưa vào đề ({combinedPersonalBank.length} câu hiện có)
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={excelBankInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleUploadExcelQuestionBank}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isUploadingExcelBank}
                    onClick={() => excelBankInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {isUploadingExcelBank ? 'Đang đọc file Excel...' : 'Tải lên kho câu hỏi Excel (.xlsx/.csv)'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsQuestionBankOpen(false)}
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  value={bankSearchQuery}
                  onChange={(e) => setBankSearchQuery(e.target.value)}
                  placeholder="Tìm kiếm câu hỏi thông minh (VD: câu vận dụng về phân số, hình thoi, trung bình cộng)..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:border-[#6366F1] focus:outline-none text-xs sm:text-sm"
                />
              </div>

              {bankCloudPending && <p className="text-amber-700">Đang sử dụng kho câu hỏi trên thiết bị. Dữ liệu đám mây có thể chưa đầy đủ hoặc còn chờ đồng bộ.</p>}
              <button type="button" disabled={bankPageLoading} onClick={()=>void loadBankPage(!bankHasMore)} className="px-3 py-2 rounded-lg border border-slate-200 text-indigo-700 disabled:opacity-50">{bankPageLoading?'Đang tải...':bankHasMore?'Tải thêm câu hỏi từ đám mây':'Làm mới kho câu hỏi'}</button>
              {combinedPersonalBank.length === 0 ? (
                <div className="py-10 text-center text-slate-500 space-y-2">
                  <p className="font-semibold text-slate-700">
                    Chưa có ngân hàng câu hỏi Excel hoặc câu hỏi cá nhân nào được lưu.
                  </p>
                  <p>
                    Thầy/Cô hãy nhấn <strong>&ldquo;Tải lên kho câu hỏi Excel (.xlsx/.csv)&rdquo;</strong> ở góc phải phía trên để nhập ngân hàng câu hỏi thực tế, hoặc bấm biểu tượng <strong>Đánh dấu (Bookmark)</strong> ở câu hỏi bất kỳ để lưu vào kho riêng.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {combinedPersonalBank
                    .filter((item) => {
                      const qText = `${item.question.content} ${item.question.topic} Mức ${item.question.level} Bài ${item.question.lessonId || ''} ${item.learningObjective || ''}`.toLowerCase();
                      const tokens = bankSearchQuery
                        .toLowerCase()
                        .split(/\s+/)
                        .filter(Boolean);
                      return tokens.every((tk) => qText.includes(tk));
                    })
                    .map((item) => (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-2xl border border-slate-200 hover:border-indigo-200 bg-slate-50/60 flex items-start justify-between gap-3"
                      >
                        <div className="space-y-1 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-indigo-50 text-[#6366F1] font-bold text-[10px]">
                              Mức {item.question.level} • {formatVietnameseDecimal(item.question.score)}đ
                            </span>
                            {item.lessonId && (
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                                Bài {item.lessonId}
                              </span>
                            )}
                            <span className="text-slate-500 font-semibold">
                              {item.question.topic}
                            </span>
                          </div>
                          <p className="font-semibold text-slate-900"><MathText text={item.question.content} /></p>
                          <p className="text-emerald-700 font-medium">
                            Đáp án: <MathText text={item.grading.answerSummary} />
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            copyIdCounterRef.current += 1;
                            const newOrder = activeExam.questions.length + 1;
                            const newId = `q-bank-${copyIdCounterRef.current}-${newOrder}`;
                            const qToInsert: QuestionItem = {
                              ...item.question,
                              id: newId,
                              order: newOrder
                            };
                            const gToInsert: GradingItem = {
                              ...item.grading,
                              questionId: newId,
                              questionOrder: newOrder
                            };
                            await applyUpdatedQuestionsAndGrading(
                              [...activeExam.questions, qToInsert],
                              [...activeExam.gradingGuide, gToInsert],
                              `Thêm Câu ${newOrder} từ Ngân hàng câu hỏi cá nhân`
                            );
                            setIsQuestionBankOpen(false);
                            showToast({
                              type: 'success',
                              title: `Đã đưa câu hỏi vào đề (Câu ${newOrder})`
                            });
                          }}
                          className="px-3 py-1.5 rounded-xl bg-[#6366F1] hover:bg-[#4F46E5] text-white font-bold shrink-0"
                        >
                          + Đưa vào đề
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Version Snapshot Diff & Restore Modal */}
      <AnimatePresence>
        {selectedVersionForDiff && (
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
            onClick={() => setSelectedVersionForDiff(null)}
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white border border-slate-200 rounded-[22px] w-full max-w-3xl max-h-[88vh] overflow-y-auto shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-[#0F172A]">
                    So sánh phiên bản: {selectedVersionForDiff.reason || selectedVersionForDiff.versionId}
                  </h3>
                  <p className="text-slate-500 text-[11px]">
                    Đối chiếu nội dung câu hỏi của phiên bản đã lưu với bản hiện tại.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedVersionForDiff(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2.5">
                {(selectedVersionForDiff.questions || []).filter(Boolean).map((oldQ, idx) => {
                  const currQ = activeExam.questions?.[idx];
                  const isChanged = !currQ || (currQ.content || '').trim() !== (oldQ.content || '').trim();
                  return (
                    <div
                      key={oldQ.id || idx}
                      className={`p-3 rounded-xl border space-y-1.5 ${
                        isChanged
                          ? 'bg-amber-50/40 border-amber-200'
                          : 'bg-slate-50/60 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#0F172A]">
                          Câu {oldQ.order} ({formatVietnameseDecimal(oldQ.score)}đ • Mức {oldQ.level})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            isChanged
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {isChanged ? 'Đã thay đổi' : 'Giữ nguyên'}
                        </span>
                      </div>
                      <p className="text-slate-700">
                        <strong>Bản lưu:</strong> <MathText text={oldQ.content || ''} />
                      </p>
                      {isChanged && currQ && (
                        <p className="text-[#6366F1]">
                          <strong>Hiện tại:</strong> <MathText text={currQ.content || ''} />
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSelectedVersionForDiff(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl font-semibold text-slate-700"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={() => handleRestoreVersion(selectedVersionForDiff)}
                  className="px-5 py-2 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white rounded-xl font-bold flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Khôi phục phiên bản này</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* V.11: Redesigned Spacious Full-Screen "Xuất tài liệu" View */}
      <AnimatePresence>
        {isExportModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-[#F8FAFF] flex flex-col overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-modal-title"
          >
            {/* 1. FIXED TOP HEADER BAR: Always-Visible "Quay lại đề", Exam Name, Active Code, Origin & Approval Status */}
            <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 shadow-2xs">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setIsExportModalOpen(false)}
                  data-testid="export-back-to-exam-btn"
                  className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Quay lại đề</span>
                </button>

                <div className="h-4 w-px bg-slate-200 hidden sm:block shrink-0" />

                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2
                      id="export-modal-title"
                      className="text-sm font-bold text-slate-900 truncate"
                    >
                      Xuất tài liệu: {activeExam.title}
                    </h2>
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-bold text-[11px] border border-indigo-200 shrink-0">
                      Mã đề {activeExamCode}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Active Code Switcher */}
                {activeExam.examCodes && activeExam.examCodes.length > 1 && (
                  <div className="hidden md:flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200">
                    {activeExam.examCodes.map((codeObj) => {
                      const code = String(codeObj.code);
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setActiveExamCode(code)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                            activeExamCode === code
                              ? 'bg-white text-indigo-700 shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Mã {code}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Origin Badge */}
                <span
                  className={`hidden sm:inline-flex px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                    activeExam.generationSource === 'sample_bank'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-blue-50 text-blue-700 border-blue-200'
                  }`}
                >
                  {activeExam.generationSource === 'v6_bank'
                    ? `Nguồn tạo ban đầu: V${activeExam.v6BankVersion || '6'}`
                    : activeExam.generationSource === 'sample_bank'
                      ? 'Đề dữ liệu mẫu'
                      : activeExam.generationSource === 'bank_fallback'
                        ? 'Nguồn: ngân hàng dự phòng'
                        : activeExam.generationSource === 'ai_verified'
                          ? 'Nguồn: AI'
                          : 'Nguồn: khác / chưa xác định'}
                </span>

                {/* Approval Status Badge */}
                <span
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                    isCurrentCodeApproved
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {isCurrentCodeApproved ? 'Đã phê duyệt' : 'Chờ giáo viên phê duyệt'}
                </span>
              </div>
            </header>

            {/* 2. SCROLLABLE MAIN BODY (Smooth scrolling even with 30+ issues) */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
              <div className="max-w-4xl mx-auto space-y-6">
                {/* Mandatory AI Draft Disclaimer Banner */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-slate-700 flex items-start justify-between gap-3 text-xs">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-slate-900">
                        Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Mọi kết quả kiểm định dưới đây được đồng bộ trực tiếp với đề và Trợ lý AI của Mã đề {activeExamCode}.
                      </p>
                    </div>
                  </div>
                  {!isCurrentCodeApproved && (
                    <button
                      type="button"
                      onClick={() => void handleApproveExamFinal()}
                      disabled={comprehensiveAudit.hasBlockingErrors}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-xs shrink-0 cursor-pointer shadow-xs"
                    >
                      Phê duyệt Mã đề {activeExamCode}
                    </button>
                  )}
                </div>

                {/* MIDDLE SECTION: Step 1 (Select Package) & Step 2 (Select Format & Export) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Step 1: Select Content Package */}
                  <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-indigo-600">
                        Bước 1 · Chọn gói nội dung xuất
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {displayedQuestions.length} câu • 10,0 điểm
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {EXPORT_MODES.map((m) => {
                        const isSel = selectedExportMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setSelectedExportMode(m.id)}
                            className={`p-3.5 rounded-xl border text-left flex items-start gap-2.5 transition-all cursor-pointer ${
                              isSel
                                ? 'border-indigo-600 bg-indigo-50/50 ring-2 ring-indigo-600/15'
                                : 'border-slate-200 hover:border-slate-300 bg-white'
                            }`}
                          >
                            <div
                              className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                                isSel
                                  ? 'bg-indigo-600 text-white'
                                  : 'border border-slate-300 bg-slate-50'
                              }`}
                            >
                              {isSel && <Check className="w-2.5 h-2.5" />}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 text-xs">{m.label}</p>
                              <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                {m.desc}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    <fieldset className="border-t border-slate-100 pt-3">
                      <legend className="text-xs font-bold text-slate-800">{'T\u00e0i li\u1ec7u \u0111\u01b0a v\u00e0o ZIP'}</legend>
                      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2" aria-label="Chon thanh phan ZIP">
                        {EXPORT_MODES.map((m) => (
                          <label key={m.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-700 cursor-pointer">
                            <input type="checkbox" checked={selectedBundleModes.includes(m.id)}
                              onChange={(e) => setSelectedBundleModes(previous => e.target.checked
                                ? [...previous, m.id] : previous.filter(item => item !== m.id))}
                              className="h-4 w-4 accent-indigo-600" />
                            <span>{m.label}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  </div>

                  {/* Step 2: Select Format (Word / PDF / Print) & Primary Export CTA */}
                  <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs flex flex-col justify-between space-y-4">
                    <div className="space-y-3">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-indigo-600 block">
                        Bước 2 · Chọn định dạng & tải xuống
                      </span>

                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setSelectedExportFormat('docx')}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            selectedExportFormat === 'docx'
                              ? 'border-indigo-600 bg-indigo-50/60 ring-2 ring-indigo-600/15'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <p className="font-bold text-slate-900 text-xs">Word (.docx)</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Phân số chuẩn Equation, chỉnh sửa trực tiếp
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setSelectedExportFormat('pdf')}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            selectedExportFormat === 'pdf'
                              ? 'border-indigo-600 bg-indigo-50/60 ring-2 ring-indigo-600/15'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <p className="font-bold text-slate-900 text-xs">PDF (.pdf)</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Giữ nguyên định dạng trang A4 để in ấn
                          </p>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        disabled={isExportingFile || !exportValidation.canExport}
                        onClick={() =>
                          selectedExportFormat === 'docx'
                            ? handleDownloadDocx(selectedExportMode)
                            : handleDownloadDirectPdf(selectedExportMode)
                        }
                        data-testid="primary-export-download-btn"
                        className="w-full py-2.5 px-4 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] hover:opacity-95 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>
                          {isExportingFile
                            ? 'Đang tạo tài liệu...'
                            : !exportValidation.canExport
                              ? `Cổng chất lượng: Khắc phục ${exportValidation.blockers.length} lỗi đỏ để mở khóa tải xuống`
                              : selectedExportFormat === 'docx'
                                ? `Tải xuống Word (.docx) — Mã ${activeExamCode}`
                                : `Tải xuống PDF (.pdf) — Mã ${activeExamCode}`}
                        </span>
                      </button>

                      <button type="button" data-testid="download-document-zip"
                        disabled={isExportingFile || selectedBundleModes.length === 0}
                        onClick={() => void handleDownloadDocumentZip()}
                        className="w-full py-2.5 px-3 rounded-xl border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed">
                        <Download className="w-4 h-4" />
                        <span>{`T\u1ea3i b\u1ed9 ZIP (${selectedBundleModes.length} t\u00e0i li\u1ec7u ${selectedExportFormat.toUpperCase()})`}</span>
                      </button>

                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={isExportingFile || !exportValidation.canExport}
                          onClick={() => handlePrintPdfMode(selectedExportMode)}
                          data-testid="print-a4-btn"
                          className="flex-1 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>In trực tiếp trang A4</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsExportModalOpen(false)}
                          className="py-2 px-3.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl font-semibold text-xs cursor-pointer"
                        >
                          Quay lại đề
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* BOTTOM SECTION: Strict Pre-Export Quality Gate */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          exportValidation.canExport ? 'bg-emerald-500' : 'bg-rose-600'
                        }`}
                      />
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Cổng chất lượng trước khi xuất — Mã đề {activeExamCode}
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          {exportValidation.canExport
                            ? exportValidation.warnings.length > 0
                              ? `Đủ điều kiện xuất bản (${exportValidation.warnings.length} lưu ý tham khảo nhẹ).`
                              : 'Đủ điều kiện xuất bản — Tất cả tiêu chí bắt buộc đã đạt chuẩn.'
                            : `Chưa đủ điều kiện xuất bản — Có ${exportValidation.blockers.length} lỗi bắt buộc phải sửa trước khi tải Word, PDF hoặc In A4.`}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {missingVisualQuestions.length > 0 && (
                        <button
                          type="button"
                          onClick={openMissingVisualRevision}
                          className="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>{`Xem và thay câu thiếu hình (${missingVisualQuestions.length})`}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isAuditing}
                        onClick={handleReRunQualityAudit}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isAuditing ? 'animate-spin' : ''}`} />
                        <span>{isAuditing ? 'Đang kiểm tra...' : 'Kiểm tra lại'}</span>
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const combinedIssues = [
                      ...exportValidation.blockers.map((text) => ({
                        text,
                        severity: 'blocker' as const
                      })),
                      ...exportValidation.warnings.map((text) => ({
                        text,
                        severity: 'info' as const
                      }))
                    ];

                    if (combinedIssues.length === 0) {
                      return (
                        <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 text-emerald-900 flex items-center gap-2.5 text-xs">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>
                            Đề kiểm tra Mã {activeExamCode} đạt chuẩn 10,0 điểm, đủ đáp án, hướng dẫn chấm và định dạng Toán học.
                          </span>
                        </div>
                      );
                    }

                    const visibleIssues = combinedIssues.slice(0, visibleExportIssueCount);
                    const remainingCount = combinedIssues.length - visibleIssues.length;

                    return (
                      <div className="space-y-2.5">
                        {visibleIssues.map((iss, idx) => {
                          const matchedOrder = iss.text.match(/Câu\s+(\d+)/i)?.[1];
                          const targetOrder = matchedOrder ? Number(matchedOrder) : undefined;
                          const targetQ = targetOrder
                            ? displayedQuestions.find((q) => q.order === targetOrder)
                            : undefined;

                          return (
                            <div
                              key={idx}
                              className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
                                iss.severity === 'blocker'
                                  ? 'bg-rose-50/70 border-rose-200 text-rose-950'
                                  : 'bg-slate-50 border-slate-200 text-slate-600'
                              }`}
                            >
                              <div className="flex items-start gap-2 flex-1 min-w-[220px]">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 mt-0.5 ${
                                    iss.severity === 'blocker'
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  {iss.severity === 'blocker' ? 'Lỗi bắt buộc' : 'Thông tin'}
                                </span>
                                <span className="leading-relaxed font-medium">{iss.text}</span>
                              </div>

                              {iss.severity === 'blocker' && (
                                <div className="flex items-center gap-2 shrink-0">
                                  {targetOrder && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setIsExportModalOpen(false);
                                        handleJumpToAuditTarget(undefined, targetOrder);
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-[11px] cursor-pointer"
                                    >
                                      Đi đến Câu {targetOrder}
                                    </button>
                                  )}

                                  {targetQ && <button type="button" className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold text-[11px]" onClick={()=>{setIsExportModalOpen(false);setAiTargetQuestionId(targetQ.id);setIsAiPanelOpen(true)}}>Xem phương án thay câu</button>}
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {combinedIssues.length > 3 && (
                          <div className="flex items-center gap-2 pt-1">
                            {remainingCount > 0 && (
                              <button
                                type="button"
                                onClick={() => setVisibleExportIssueCount(combinedIssues.length)}
                                data-testid="export-show-more-issues-btn"
                                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-indigo-700 font-bold text-xs cursor-pointer"
                              >
                                Hiển thị thêm ({remainingCount} mục)
                              </button>
                            )}
                            {visibleExportIssueCount > 3 && (
                              <button
                                type="button"
                                onClick={() => setVisibleExportIssueCount(3)}
                                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-semibold text-xs cursor-pointer"
                              >
                                Thu gọn (chỉ hiện 3 mục đầu)
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete Question Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(questionToDelete)}
        title={`Xóa Câu ${questionToDelete?.order || ''} khỏi đề kiểm tra?`}
        description="Sau khi xóa câu hỏi này, thứ tự các câu còn lại và hướng dẫn chấm sẽ được đánh số lại. Thầy/Cô vui lòng kiểm tra lại tổng điểm để bảo đảm đủ 10,0 điểm."
        confirmLabel="Xóa câu hỏi"
        cancelLabel="Giữ lại"
        variant="danger"
        onConfirm={handleConfirmDeleteQuestion}
        onCancel={() => setQuestionToDelete(null)}
      />
    </div>
  );
}
