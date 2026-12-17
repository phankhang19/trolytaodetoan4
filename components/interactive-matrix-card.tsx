'use client';
import {
  checkBackendReadiness,
  clearSavedBackendBaseUrl,
  getSavedBackendBaseUrl,
  isBackendConnectionError,
  saveBackendBaseUrl
} from '@/lib/api-url';
import { bankApiPath, bankFetch } from '@/lib/bank-api-path';
import { requestV6Plan, parseV6JsonResponse } from '@/lib/v6-plan-client';
import { periodicStructureIssues, policyContext, V6_ENGINE_RELEASE } from '@/lib/v6-periodic-policy.mjs';
import { useExam } from '@/lib/exam-context';
import { recentExamHistory, compactExamHistory } from '@/lib/v6-history';

import React, { useState, useMemo } from 'react';
import {
  ExamConfig,
  MatrixAiProposal,
  MatrixRow,
  MatrixSlotSpec,
  QuestionType
} from '@/lib/types';
import { useAuth } from '@/lib/auth-context';
import {
  GRADE_4_LESSONS,
  OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG,
  QUESTION_TYPE_LABELS,
  UNVERIFIED_YCCD_PLACEHOLDER_TEXT,
  aggregateFourStrandsOverview,
  buildSpecificSlotLearningObjective,
  deriveMatrixRowsFromSpecificationSlots,
  expandMatrixToSlots,
  generateAlternativeMatrixProposals,
  generateInitialMatrixDraft,
  getInScopeLessons,
  getOfficialYccdForLessonIds,
  getVerifiedYccdListForLessonIds,
  isGenericOrPlaceholderObjective,
  rebalanceSpecificationSlotsToTen,
  validateMatrix
} from '@/lib/curriculum-data';
import { MathText } from '@/components/math-text';
import { formatVietnameseDecimal } from '@/lib/math-format';
import {
  CheckCircle2,
  Plus,
  Trash2,
  RotateCcw,
  AlertTriangle,
  Check,
  Wand2,
  Scale,
  ArrowRight,
  Loader2,
  X,
  Lock,
  Unlock,
  Layers,
  MoreHorizontal,
  Copy,
  ArrowUp,
  ArrowDown,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  BookOpen
} from 'lucide-react';

interface InteractiveMatrixCardProps {
  initialMatrix: MatrixRow[];
  config: ExamConfig;
  isApproved?: boolean;
  isOldVersion?: boolean;
  isGeneratingExam?: boolean;
  matrixVersion?: number;
  verificationStatus?: 'v6_verified' | 'local_unverified_v6';
  verificationNote?: string;
  onReverifyWithV6?: (currentMatrix: MatrixRow[]) => Promise<void>;
  onVerificationStatusChange?: (status: 'v6_verified' | 'local_unverified_v6', note?: string) => void;
  onApproveMatrix: (approvedRows: MatrixRow[], nextVersion?: number) => void;
  onMatrixModified?: (updatedRows: MatrixRow[]) => void;
  onMatrixChange?: (updatedRows: MatrixRow[]) => void;
  onRequestAiAdjustment?: (
    promptText: string,
    currentMatrix: MatrixRow[],
    lockedRowIds?: string[]
  ) => Promise<MatrixAiProposal | null>;
}

const ALL_QUESTION_TYPES: QuestionType[] = [
  'mcq',
  'true_false',
  'matching',
  'fill_blank',
  'short_answer',
  'vertical_calc',
  'essay'
];

export function InteractiveMatrixCard({
  initialMatrix,
  config,
  isApproved = false,
  isOldVersion = false,
  isGeneratingExam = false,
  matrixVersion = 1,
  verificationStatus,
  verificationNote,
  onReverifyWithV6,
  onVerificationStatusChange,
  onApproveMatrix,
  onMatrixModified,
  onMatrixChange,
  onRequestAiAdjustment
}: InteractiveMatrixCardProps) {
  const { getIdToken, user } = useAuth();
  const { allExams, activeExam } = useExam();
  const historyExams = () => recentExamHistory([...allExams,...(activeExam?[activeExam]:[])]).map(compactExamHistory);
  const [rows, setRows] = useState<MatrixRow[]>(initialMatrix);
  const [prevInitialMatrix, setPrevInitialMatrix] = useState<MatrixRow[]>(initialMatrix);
  const [version, setVersion] = useState<number>(matrixVersion);
  const [lockedRowIds, setLockedRowIds] = useState<string[]>(() =>
    initialMatrix.filter((r) => r.isLocked).map((r) => r.id)
  );
  const [showAiAdjustPanel, setShowAiAdjustPanel] = useState(false);
  const [showProposalsPanel, setShowProposalsPanel] = useState(false);
  const [showHeaderOverflow, setShowHeaderOverflow] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [isAiAdjusting, setIsAiAdjusting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiProposal, setAiProposal] = useState<MatrixAiProposal | null>(null);
  const [scoreBalancePreview, setScoreBalancePreview] = useState<{
    beforeSlots: MatrixSlotSpec[];
    afterSlots: MatrixSlotSpec[];
    totalBefore: number;
    totalAfter: number;
  } | null>(null);

  // Detailed specification table editing states (Single Source of Truth)
  const [expandedSlotOrder, setExpandedSlotOrder] = useState<number | null>(null);
  const [openSlotMenuOrder, setOpenSlotMenuOrder] = useState<number | null>(null);

  const [isPlanning, setIsPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [alternativeProposals, setAlternativeProposals] = useState<ReturnType<typeof generateAlternativeMatrixProposals>>([]);
  const [backendUrlInput, setBackendUrlInput] = useState<string>(() => getSavedBackendBaseUrl());
  const [isConnectingBackend, setIsConnectingBackend] = useState(false);
  const [backendConnectError, setBackendConnectError] = useState<string | null>(null);
  const isReadOnly = isOldVersion || isGeneratingExam;

  if (initialMatrix !== prevInitialMatrix) {
    setPrevInitialMatrix(initialMatrix);
    setRows(initialMatrix);
    setLockedRowIds(initialMatrix.filter((r) => r.isLocked).map((r) => r.id));
  }

  const validation = useMemo(() => validateMatrix(rows, config), [rows, config]);
  const { summary, errors } = validation;

  const expandedSlots = useMemo(() => expandMatrixToSlots(rows, config), [rows, config]);
  const professionalIssues = useMemo(() => periodicStructureIssues(expandedSlots,policyContext(config)),[expandedSlots,config]);
  const isValid = validation.isValid && professionalIssues.length === 0;

  // 4-Strand Read-Only Overview Aggregated Directly from Specification Slots
  const strandOverviewRows = useMemo(
    () => aggregateFourStrandsOverview(expandedSlots),
    [expandedSlots]
  );

  const overviewTotals = useMemo(() => {
    return strandOverviewRows.reduce(
      (acc, r) => ({
        l1Mcq: acc.l1Mcq + (r.level1Mcq || r.l1Mcq || 0),
        l1Essay: acc.l1Essay + (r.level1Essay || r.l1Essay || 0),
        l2Mcq: acc.l2Mcq + (r.level2Mcq || r.l2Mcq || 0),
        l2Essay: acc.l2Essay + (r.level2Essay || r.l2Essay || 0),
        l3Mcq: acc.l3Mcq + (r.level3Mcq || r.l3Mcq || 0),
        l3Essay: acc.l3Essay + (r.level3Essay || r.l3Essay || 0),
        totalMcq: acc.totalMcq + (r.totalMcq || 0),
        totalEssay: acc.totalEssay + (r.totalEssay || 0),
        totalQuestions: acc.totalQuestions + (r.totalQuestions || 0),
        totalScore: Math.round((acc.totalScore + (r.totalPoints || r.totalScore || 0)) * 100) / 100
      }),
      {
        l1Mcq: 0,
        l1Essay: 0,
        l2Mcq: 0,
        l2Essay: 0,
        l3Mcq: 0,
        l3Essay: 0,
        totalMcq: 0,
        totalEssay: 0,
        totalQuestions: 0,
        totalScore: 0
      }
    );
  }, [strandOverviewRows]);

  const inScopeLessons = useMemo(
    () => getInScopeLessons(config, { includeReviewLessons: true }),
    [config]
  );

  const commitRowsUpdate = (updatedRows: MatrixRow[]) => {
    if (isReadOnly) return;
    setRows(updatedRows);
    setVersion((v) => v + 1);
    if (onMatrixModified) {
      onMatrixModified(updatedRows);
    }
    if (onMatrixChange) {
      onMatrixChange(updatedRows);
    }
  };

  // Single Source of Truth: Synchronize changes from the Per-Question Specification Table back to MatrixRow[]
  const rebuildRowsFromSlots = (updatedSlots: MatrixSlotSpec[]) => {
    const derivedRows = deriveMatrixRowsFromSpecificationSlots(updatedSlots, rows);
    commitRowsUpdate(derivedRows);
  };

  const handleSlotSpecChange = (
    slotOrder: number,
    updates: Partial<{
      type: QuestionType;
      level: 1 | 2 | 3;
      score: number;
      topic: string;
      subtopic: string;
      lessonIds: number[];
      learningObjective: string;
      officialYccdId: string;
      officialYccdCitation: string;
      taskDescription: string;
      isLocked: boolean;
    }>
  ) => {
    if (isReadOnly) return;
    const currentSlots = expandMatrixToSlots(rows, config);
    const targetSlot = currentSlots.find((s) => (s.order ?? s.positionOrder) === slotOrder);
    if (!targetSlot) return;
    if (targetSlot.isLocked && updates.isLocked === undefined) return;

    const updatedSlots: MatrixSlotSpec[] = currentSlots.map((s) => {
      if ((s.order ?? s.positionOrder) !== slotOrder) return s;
      const structural = (updates.type !== undefined && updates.type !== s.type) || (updates.level !== undefined && updates.level !== s.level) || (updates.officialYccdId !== undefined && updates.officialYccdId !== s.officialYccdId) || (updates.topic !== undefined && updates.topic !== s.topic) || (updates.lessonIds !== undefined && JSON.stringify(updates.lessonIds) !== JSON.stringify(s.lessonIds));
      const changed = {...s,...updates,lessonIds:updates.lessonIds??s.lessonIds};
      // Inherited metadata describes the old task, not a filter chosen by the teacher.
      // Recompute it only after a new question has actually been selected.
      if (structural) {
        const objective = changed.learningObjective;
        return {...changed,isCustomized:true,professionalProfile:undefined,assessmentSkill:undefined,assessmentContent:undefined,knowledgeFacet:undefined,lockedGroupId:undefined,requiresVisual:undefined,realWorld:undefined,secondaryLearningObjectives:undefined,subItemSpecs:undefined,objectiveItemCount:undefined,mathType:changed.subtopic,taskDescription:updates.taskDescription || buildSpecificSlotLearningObjective({baseObjective:objective,subtopic:changed.subtopic,level:changed.level,type:changed.type}),taskType:undefined};
      }
      // Lock/unlock changes only editability; point changes are assessed separately.
      return {...changed,isCustomized:updates.isLocked!==undefined&&Object.keys(updates).length===1?s.isCustomized:true,objectiveItemCount:updates.score!==undefined?undefined:s.objectiveItemCount};
    });
    rebuildRowsFromSlots(updatedSlots);
  };

  const handleLessonSelectForSlot = (slotOrder: number, lessonId: string | number) => {
    if (isReadOnly) return;
    const targetId = Number(lessonId);
    const lesson =
      inScopeLessons.find((l) => l.id === targetId) ||
      GRADE_4_LESSONS.find((l) => l.id === targetId);
    if (!lesson) return;

    const verifiedYccds = getVerifiedYccdListForLessonIds([lesson.id], lesson.topic);
    const primaryYccd = verifiedYccds[0];
    const subtopicLabel = `${lesson.title} (Bài ${lesson.lessonNumber})`;

    handleSlotSpecChange(slotOrder, {
      topic: lesson.topic,
      subtopic: subtopicLabel,
      lessonIds: [lesson.id],
      learningObjective: primaryYccd
        ? primaryYccd.verbatimText
        : UNVERIFIED_YCCD_PLACEHOLDER_TEXT,
      officialYccdId: primaryYccd ? primaryYccd.id : '',
      officialYccdCitation: primaryYccd
        ? primaryYccd.citation || `${primaryYccd.sourceDocument}, ${primaryYccd.section}`
        : ''
    });
  };

  const handleOfficialYccdSelectForSlot = (slotOrder: number, yccdId: string) => {
    if (isReadOnly) return;
    const yccdItem = OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG.find((item) => item.id === yccdId);
    if (!yccdItem) return;

    handleSlotSpecChange(slotOrder, {
      learningObjective: yccdItem.verbatimText,
      officialYccdId: yccdItem.id,
      officialYccdCitation:
        yccdItem.citation || `${yccdItem.sourceDocument}, ${yccdItem.section}`,
      topic: yccdItem.topic
    });
  };

  const handleAddSlotAt = (afterSlotOrder?: number) => {
    if (isReadOnly) return;
    const currentSlots = expandMatrixToSlots(rows, config);
    const nonReviewLessons = inScopeLessons.filter((l) => !l.isReview);
    const defaultLesson =
      nonReviewLessons[nonReviewLessons.length - 1] ||
      inScopeLessons[0] ||
      GRADE_4_LESSONS[0];

    const officialYccd = getOfficialYccdForLessonIds([defaultLesson.id], defaultLesson.topic);
    const subtopicLabel = `${defaultLesson.title} (Bài ${defaultLesson.lessonNumber})`;

    const newSlot: MatrixSlotSpec = {
      slotId: `slot-${Date.now()}-${currentSlots.length + 1}`,
      rowIndex: 0,
      order: currentSlots.length + 1,
      positionOrder: currentSlots.length + 1,
      rowId: `slot-row-${Date.now()}`,
      topic: defaultLesson.topic || 'Số và phép tính',
      subtopic: subtopicLabel,
      lessonIds: [defaultLesson.id],
      level: 1,
      type: config.format === 'essay_only' ? 'essay' : 'mcq',
      score: 0.5,
      learningObjective: officialYccd.verbatimText,
      officialYccdId: officialYccd.id,
      officialYccdCitation:
        officialYccd.citation || `${officialYccd.sourceDocument}, ${officialYccd.section}`,
      taskDescription: buildSpecificSlotLearningObjective({
        baseObjective: officialYccd.verbatimText,
        subtopic: subtopicLabel,
        level: 1,
        type: config.format === 'essay_only' ? 'essay' : 'mcq'
      }),
      isCustomized: true,
      isLocked: false
    };

    let nextSlots: MatrixSlotSpec[];
    if (afterSlotOrder !== undefined) {
      const idx = currentSlots.findIndex((s) => (s.order ?? s.positionOrder) === afterSlotOrder);
      if (idx !== -1) {
        nextSlots = [
          ...currentSlots.slice(0, idx + 1),
          newSlot,
          ...currentSlots.slice(idx + 1)
        ].map((s, i) => ({ ...s, order: i + 1, positionOrder: i + 1 }));
        rebuildRowsFromSlots(nextSlots);
        setExpandedSlotOrder(idx + 2);
        setOpenSlotMenuOrder(null);
        return;
      }
    }

    nextSlots = [...currentSlots, newSlot].map((s, i) => ({
      ...s,
      order: i + 1,
      positionOrder: i + 1
    }));
    rebuildRowsFromSlots(nextSlots);
    setExpandedSlotOrder(nextSlots.length);
    setOpenSlotMenuOrder(null);
  };

  const handleDuplicateSlot = (slotOrder: number) => {
    if (isReadOnly) return;
    const currentSlots = expandMatrixToSlots(rows, config);
    const idx = currentSlots.findIndex((s) => (s.order ?? s.positionOrder) === slotOrder);
    if (idx === -1) return;
    const target = currentSlots[idx];
    const cloned: MatrixSlotSpec = {
      ...target,
      isLocked: false,
      order: currentSlots.length + 1,
      positionOrder: currentSlots.length + 1
    };
    const nextSlots = [
      ...currentSlots.slice(0, idx + 1),
      cloned,
      ...currentSlots.slice(idx + 1)
    ].map((s, i) => ({ ...s, order: i + 1, positionOrder: i + 1 }));
    rebuildRowsFromSlots(nextSlots);
    setOpenSlotMenuOrder(null);
  };

  const handleMoveSlot = (slotOrder: number, direction: 'up' | 'down') => {
    if (isReadOnly) return;
    const currentSlots = expandMatrixToSlots(rows, config);
    const idx = currentSlots.findIndex((s) => (s.order ?? s.positionOrder) === slotOrder);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= currentSlots.length) return;

    const nextSlots = [...currentSlots];
    const [moved] = nextSlots.splice(idx, 1);
    nextSlots.splice(targetIdx, 0, moved);
    const reindexed = nextSlots.map((s, i) => ({
      ...s,
      order: i + 1,
      positionOrder: i + 1
    }));
    rebuildRowsFromSlots(reindexed);
    if (expandedSlotOrder === slotOrder) {
      setExpandedSlotOrder(targetIdx + 1);
    }
    setOpenSlotMenuOrder(null);
  };

  const handleToggleLockSlot = (slotOrder: number) => {
    if (isReadOnly) return;
    const currentSlots = expandMatrixToSlots(rows, config);
    const target = currentSlots.find((s) => (s.order ?? s.positionOrder) === slotOrder);
    if (!target) return;
    handleSlotSpecChange(slotOrder, { isLocked: !target.isLocked });
    setOpenSlotMenuOrder(null);
  };

  const handleDeleteSlot = (slotOrder: number) => {
    if (isReadOnly) return;
    const currentSlots = expandMatrixToSlots(rows, config);
    if (currentSlots.length <= 1) return;
    const target = currentSlots.find((s) => (s.order ?? s.positionOrder) === slotOrder);
    if (target?.isLocked) return;

    const nextSlots = currentSlots
      .filter((s) => (s.order ?? s.positionOrder) !== slotOrder)
      .map((s, i) => ({ ...s, order: i + 1, positionOrder: i + 1 }));
    rebuildRowsFromSlots(nextSlots);
    if (expandedSlotOrder === slotOrder) {
      setExpandedSlotOrder(null);
    }
    setOpenSlotMenuOrder(null);
  };

  // Requirement II.10: When clicking "Cân bằng điểm", compute Before/After score preview preserving locked slots and teacher customizations, and only commit when teacher clicks "Áp dụng".
  const handleAutoBalanceScores = () => {
    if (isReadOnly) return;
    const currentSlots = expandMatrixToSlots(rows, config);
    const targetTotal = config.totalPoints || 10;
    const rebalancedSlots = rebalanceSpecificationSlotsToTen(currentSlots, targetTotal);
    const totalBefore =
      Math.round(currentSlots.reduce((acc, s) => acc + (Number(s.score) || 0), 0) * 100) / 100;
    const totalAfter =
      Math.round(rebalancedSlots.reduce((acc, s) => acc + (Number(s.score) || 0), 0) * 100) / 100;
    setScoreBalancePreview({
      beforeSlots: currentSlots,
      afterSlots: rebalancedSlots,
      totalBefore,
      totalAfter
    });
  };

  const handleConfirmApplyScoreBalance = () => {
    if (isReadOnly || !scoreBalancePreview) return;
    rebuildRowsFromSlots(scoreBalancePreview.afterSlots);
    setScoreBalancePreview(null);
  };

  const handleAutoFillSpecificObjectives = () => {
    if (isReadOnly) return;
    const currentSlots = expandMatrixToSlots(rows, config);
    const updatedSlots = currentSlots.map((slot) => {
      if (slot.isLocked) return slot;
      const official = getOfficialYccdForLessonIds(slot.lessonIds, slot.topic);
      return {
        ...slot,
        learningObjective: isGenericOrPlaceholderObjective(slot.learningObjective)
          ? official.verbatimText
          : slot.learningObjective,
        officialYccdId: slot.officialYccdId || official.id,
        officialYccdCitation:
          slot.officialYccdCitation ||
          official.citation ||
          `${official.sourceDocument}, ${official.section}`
      };
    });
    rebuildRowsFromSlots(updatedSlots);
  };

  const handleResetDefault = async () => {
    if (isReadOnly || isPlanning) return;
    setIsPlanning(true); setPlanError(null); setShowHeaderOverflow(false);
    try {
      const plan = await requestV6Plan(config,await getIdToken(),{historyExams:historyExams()});
      if (!Array.isArray(plan.matrix) || plan.matrix.length === 0) {
        throw new Error('Máy chủ V6 chưa trả về bảng ma trận hợp lệ.');
      }
      setAiProposal(null); setScoreBalancePreview(null); setLockedRowIds([]);
      onVerificationStatusChange?.('v6_verified');
      commitRowsUpdate(plan.matrix);
    } catch(error) {
      if (isBackendConnectionError(error)) {
        const localRows = generateInitialMatrixDraft(config, { variationSeed: Date.now() });
        setAiProposal(null); setScoreBalancePreview(null); setLockedRowIds([]);
        commitRowsUpdate(localRows);
        onVerificationStatusChange?.('local_unverified_v6', error.message);
        setPlanError(`Chưa kết nối được máy chủ V6 (${error.message}). Đã khôi phục bản nháp cục bộ theo CT GDPT 2018 — Cần giáo viên xác nhận.`);
      } else {
        setPlanError(error instanceof Error?error.message:'Chưa lập được ma trận V6. Ma trận hiện tại được giữ nguyên.');
      }
    }
    finally { setIsPlanning(false); }
  };

  const handleConnectBackendAndVerify = async () => {
    if (isConnectingBackend || isReadOnly) return;
    setBackendConnectError(null);
    setIsConnectingBackend(true);
    try {
      const normalized = saveBackendBaseUrl(backendUrlInput);
      setBackendUrlInput(normalized);
      await checkBackendReadiness({ apiBaseUrl: normalized, force: true });
      if (onReverifyWithV6) {
        await onReverifyWithV6(rows);
      } else {
        const plan = await requestV6Plan(config, await getIdToken(), {
          matrix: rows,
          repairDraft: true,
          historyExams: historyExams()
        });
        if (Array.isArray(plan.matrix) && plan.matrix.length > 0) {
          commitRowsUpdate(plan.matrix);
        }
        onVerificationStatusChange?.('v6_verified');
      }
      setPlanError(null);
    } catch (error) {
      setBackendConnectError(
        error instanceof Error ? error.message : 'Không kết nối được với máy chủ tạo đề V6.'
      );
    } finally {
      setIsConnectingBackend(false);
    }
  };

  const handleShowAlternatives = async () => {
    if (isReadOnly || isPlanning) return;
    setShowHeaderOverflow(false); setShowAiAdjustPanel(false);
    setShowProposalsPanel(true); setAlternativeProposals([]); setPlanError(null); setIsPlanning(true);
    try {
      const token = await getIdToken();
      const candidates = lockedRowIds.length ? generateAlternativeMatrixProposals(config, rows, lockedRowIds) : [];
      const checked: ReturnType<typeof generateAlternativeMatrixProposals> = [];
      const signature = (matrix: MatrixRow[]) => JSON.stringify(expandMatrixToSlots(matrix,config).map(s=>[s.type,s.level,s.score,s.lessonIds,s.officialYccdId,s.assessmentSkill,s.assessmentContent]));
      const seen = new Set([signature(rows)]);
      let lastErrorMessage = '';
      let sawConnectionError = false;
      for(let i=0;i<3;i++){
        try {
          // If teacher locked rows, validate the exact proposed rows; otherwise let V6 plan afresh.
          const candidate = candidates[i];
          if(lockedRowIds.length && !candidate) continue;
          const plan = await requestV6Plan(config,token,{matrix:candidate?.matrix,historyExams:historyExams()});
          if (!Array.isArray(plan.matrix) || plan.matrix.length === 0) continue;
          const nextMatrix = candidate?.matrix || plan.matrix;
          const key = signature(nextMatrix);
          if(seen.has(key)) continue;
          seen.add(key);
          checked.push({id:`v6-option-${i}`,label:`Phương án ${checked.length+1}`,description:'Đã kiểm tra khả năng đáp ứng của ngân hàng V6 theo cấu hình.',matrix:nextMatrix});
        } catch(error) {
          if (isBackendConnectionError(error)) {
            sawConnectionError = true;
          }
          lastErrorMessage = error instanceof Error ? error.message : 'Một phương án chưa đáp ứng.';
          setPlanError(lastErrorMessage);
          if (sawConnectionError) break;
        }
      }
      if (!checked.length && sawConnectionError) {
        const localAlternatives = generateAlternativeMatrixProposals(config, rows, lockedRowIds).map(
          (item, index) => ({
            ...item,
            label: `Phương án nháp ${index + 1}`,
            description: 'Bản nháp cục bộ theo CT GDPT 2018 · Chưa kiểm tra ngân hàng V6 trên máy chủ.'
          })
        );
        setAlternativeProposals(localAlternatives);
        setPlanError(
          localAlternatives.length > 0
            ? `Chưa kết nối máy chủ V6 (${lastErrorMessage}). Đang hiển thị phương án nháp cục bộ — Cần giáo viên xác nhận.`
            : lastErrorMessage
        );
      } else {
        setAlternativeProposals(checked);
        if(!checked.length) {
          setPlanError(lastErrorMessage || 'Chưa tìm được phương án khác phù hợp với cấu hình và các vị trí đã khóa. Ma trận hiện tại được giữ nguyên.');
        } else {
          setPlanError(null);
        }
      }
    } catch(error) { setPlanError(error instanceof Error?error.message:'Chưa lập được phương án V6.'); }
    finally { setIsPlanning(false); }
  };

  const handleRunAiAdjustment = async (customPrompt?: string) => {
    const textToUse = (customPrompt ?? aiInstruction).trim();
    if (!textToUse || isAiAdjusting || isReadOnly) return;

    // Requirement II.11: Refuse to modify or auto-unlock any locked question slot when explicitly targeted
    const currentSlots = expandMatrixToSlots(rows, config);
    const mentionedSlotMatches = Array.from(textToUse.matchAll(/câu\s*(\d+)/gi));
    for (const match of mentionedSlotMatches) {
      const targetOrder = Number(match[1]);
      const targetSlot = currentSlots.find(
        (s, idx) => (s.order ?? s.positionOrder ?? idx + 1) === targetOrder
      );
      if (targetSlot && (targetSlot.isLocked || lockedRowIds.includes(targetSlot.rowId))) {
        setAiError(
          `Câu ${targetOrder} đang ở trạng thái khóa cố định. Hệ thống không tự động mở khóa hoặc thay đổi câu đã khóa. Thầy/Cô vui lòng mở khóa Câu ${targetOrder} nếu muốn chỉnh sửa.`
        );
        return;
      }
    }

    const effectiveLockedRowIds = Array.from(
      new Set([
        ...lockedRowIds,
        ...currentSlots.filter((s) => s.isLocked).map((s) => s.rowId)
      ])
    );

    setIsAiAdjusting(true);
    setAiError(null);
    try {
      if (onRequestAiAdjustment) {
        const externalProposal = await onRequestAiAdjustment(
          textToUse,
          rows,
          effectiveLockedRowIds
        );
        if (externalProposal) {
          setAiProposal(externalProposal);
        } else {
          setAiError('Không thể tạo đề xuất điều chỉnh ma trận lúc này.');
        }
        return;
      }

      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await bankFetch(bankApiPath(user?.uid, 'chat'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'adjust_matrix',
          instruction: textToUse,
          promptText: textToUse,
          currentMatrix: rows,
          currentConfig: config,
          lockedRowIds: effectiveLockedRowIds
        })
      });
      const data = await parseV6JsonResponse<{
        proposal?: MatrixAiProposal;
        error?: string;
        message?: string;
      }>(res);
      if (data.error) {
        setAiError(data.error);
      } else if (data.proposal) {
        const proposal = data.proposal as MatrixAiProposal;
        if(!proposal.clarificationNeeded && proposal.validation?.isValid){
          await requestV6Plan(config,token,{matrix:proposal.proposedMatrix,historyExams:historyExams()});
        }
        setAiProposal(proposal);
      }
    } catch(error) {
      setAiError(error instanceof Error?error.message:'Lỗi kết nối khi gửi yêu cầu điều chỉnh ma trận.');
    } finally {
      setIsAiAdjusting(false);
    }
  };

  const handleApplyAiProposal = () => {
    if (!aiProposal || !aiProposal.validation.isValid || aiProposal.clarificationNeeded) return;
    commitRowsUpdate(aiProposal.proposedMatrix);
    setAiProposal(null);
    setShowAiAdjustPanel(false);
    setAiInstruction('');
  };

  const validityStatusMessage = useMemo(() => {
    if (isValid) {
      if (verificationStatus === 'local_unverified_v6') {
        return 'Cấu trúc ma trận hợp lệ theo CT GDPT 2018 · Chưa kiểm tra ngân hàng V6 trên máy chủ (cần giáo viên xác nhận)';
      }
      return 'Ma trận hợp lệ về cấu trúc · Sẽ kiểm tra ngân hàng V6 khi xác nhận';
    }
    if (Math.abs(summary.totalScore - (config.totalPoints || 10)) > 0.01) {
      return `Tổng điểm đang là ${summary.totalScore.toFixed(1).replace('.', ',')}đ (cần đủ ${(config.totalPoints || 10).toFixed(1).replace('.', ',')}đ)`;
    }
    if (config.format === 'mcq_and_essay' && summary.totalEssay === 0) {
      return 'Thiếu câu tự luận cho cấu trúc đề kết hợp TN & TL';
    }
    if (config.format === 'mcq_and_essay' && summary.totalMcq === 0) {
      return 'Thiếu câu trắc nghiệm cho cấu trúc đề kết hợp TN & TL';
    }
    return professionalIssues[0] || errors[0]?.message || 'Cần kiểm tra lại số câu hoặc điểm số trong bảng đặc tả';
  }, [isValid, summary, config, errors,professionalIssues]);

  return (
    <div
      className={`mt-3 w-full space-y-5 transition-opacity ${
        isOldVersion ? 'opacity-80' : ''
      }`}
    >
      {/* TOP HEADER & VALIDITY BAR CARD */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h3 className="text-base font-bold text-slate-900 tracking-tight">
                Ma trận & Bảng đặc tả đề kiểm tra
              </h3>
              <span className="text-xs font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                Phiên bản v{version}
              </span>
              {!isOldVersion && isApproved && (
                <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Đã xác nhận
                </span>
              )}
              {isOldVersion && (
                <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md">
                  Bản cũ · Chỉ xem
                </span>
              )}
            </div>

            {/* Concise 1-line Summary */}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              <span>
                Tổng số câu: <strong className="text-slate-900">{summary.totalQuestions} câu</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                TN / TL:{' '}
                <strong className="text-slate-900">
                  {summary.totalMcq} TN / {summary.totalEssay} TL
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Mức 1–2–3:{' '}
                <strong className="text-emerald-700">
                  {Math.round(
                    (summary.level1Questions / Math.max(1, summary.totalQuestions)) * 100
                  )}
                  %
                </strong>{' '}
                –{' '}
                <strong className="text-sky-700">
                  {Math.round(
                    (summary.level2Questions / Math.max(1, summary.totalQuestions)) * 100
                  )}
                  %
                </strong>{' '}
                –{' '}
                <strong className="text-amber-700">
                  {Math.round(
                    (summary.level3Questions / Math.max(1, summary.totalQuestions)) * 100
                  )}
                  %
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Tổng điểm:{' '}
                <strong
                  className={
                    Math.abs(summary.totalScore - (config.totalPoints || 10)) <= 0.01
                      ? 'text-emerald-700'
                      : 'text-rose-600'
                  }
                >
                  {summary.totalScore.toFixed(1).replace('.', ',')} / {config.totalPoints || 10}đ
                </strong>
              </span>
            </div>
          </div>

          {/* Primary Action Buttons */}
          {!isOldVersion && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={isGeneratingExam}
                onClick={() => {
                  setShowAiAdjustPanel((prev) => !prev);
                  setShowProposalsPanel(false);
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 ${
                  showAiAdjustPanel
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-indigo-50 hover:bg-indigo-100/80 text-indigo-700 border border-indigo-200/60'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>AI điều chỉnh</span>
              </button>

              <button
                type="button"
                disabled={isGeneratingExam}
                onClick={handleAutoBalanceScores}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/90 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Scale className="w-3.5 h-3.5 text-emerald-600" />
                <span>Cân bằng điểm</span>
              </button>

              <button
                type="button"
                disabled={isGeneratingExam}
                onClick={() => handleAddSlotAt()}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/90 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5 text-slate-600" />
                <span>Thêm câu</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  disabled={isGeneratingExam}
                  onClick={() => setShowHeaderOverflow((prev) => !prev)}
                  title="Tùy chọn nâng cao"
                  className="p-2 rounded-xl bg-white hover:bg-slate-50 text-slate-600 border border-slate-200/90 transition-colors cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                {showHeaderOverflow && (
                  <div className="absolute right-0 mt-1.5 w-52 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 z-30">
                    <button
                      type="button"
                      onClick={handleShowAlternatives}
                      disabled={isPlanning}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5 text-sky-600" />
                      <span>Xem 3 phương án ma trận khác</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetDefault}
                      disabled={isPlanning}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                      <span>Khôi phục ma trận mặc định</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 pt-1 text-[10px] text-slate-500">Bộ lập đề: {V6_ENGINE_RELEASE}</div>
        {isPlanning && <div role="status" className="px-5 py-2 text-xs text-indigo-700 bg-indigo-50">Đang kiểm tra ngân hàng V6...</div>}
        {planError && <div role="alert" className="px-5 py-2 text-xs text-amber-900 bg-amber-50">{planError}</div>}
        {!isOldVersion && verificationStatus === 'local_unverified_v6' && (
          <div className="mx-5 my-2.5 p-3.5 rounded-xl border border-amber-200 bg-amber-50/75 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Chưa kiểm tra với ngân hàng V6 trên máy chủ · Cần giáo viên xác nhận</span>
              </div>
              {getSavedBackendBaseUrl() && (
                <button
                  type="button"
                  onClick={() => {
                    clearSavedBackendBaseUrl();
                    setBackendUrlInput('');
                    setBackendConnectError(null);
                  }}
                  className="text-[11px] font-semibold text-amber-800 hover:underline"
                >
                  Xóa URL máy chủ đã lưu
                </button>
              )}
            </div>
            {verificationNote && (
              <p className="text-[11px] text-amber-800 leading-relaxed">{verificationNote}</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="url"
                value={backendUrlInput}
                onChange={(e) => setBackendUrlInput(e.target.value)}
                placeholder="Nhập URL HTTPS máy chủ V6 (VD: https://trolytaodetoan4-v6-api.onrender.com)"
                disabled={isConnectingBackend || isReadOnly}
                className="flex-1 min-w-[220px] h-8 px-3 rounded-lg border border-amber-300 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40"
              />
              <button
                type="button"
                onClick={handleConnectBackendAndVerify}
                disabled={isConnectingBackend || isReadOnly || !backendUrlInput.trim()}
                className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-amber-300 text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {isConnectingBackend ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang kiểm tra…</span>
                  </>
                ) : (
                  <span>Kết nối & kiểm định V6</span>
                )}
              </button>
            </div>
            {backendConnectError && (
              <p className="text-[11px] font-medium text-rose-700">{backendConnectError}</p>
            )}
            <p className="text-[11px] text-slate-600">
              Lưu ý: Không điền URL trang GitHub Pages (<code>*.github.io</code>) vì GitHub Pages chỉ lưu giao diện tĩnh. Thầy/Cô vẫn có thể chỉnh sửa và bấm <strong>Xác nhận ma trận</strong> để lập đề nháp cục bộ theo CT GDPT 2018.
            </p>
          </div>
        )}
        {/* Validity Status Banner */}
        <div
          className={`px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
            isValid
              ? 'bg-emerald-50/70 text-emerald-800'
              : 'bg-amber-50/80 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {isValid ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span>{validityStatusMessage}</span>
          </div>

          {!isValid && !isOldVersion && (
            <div className="flex items-center gap-2 flex-wrap">
              {Math.abs(summary.totalScore - (config.totalPoints || 10)) > 0.01 && (
                <button
                  type="button"
                  onClick={handleAutoBalanceScores}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100/50 transition-colors cursor-pointer"
                >
                  Tự cân bằng 10đ
                </button>
              )}
              {errors.some(
                (err) =>
                  err.code === 'GENERIC_LEARNING_OBJECTIVE' ||
                  err.code === 'GENERIC_SLOT_OBJECTIVE' ||
                  err.code === 'EMPTY_LEARNING_OBJECTIVE'
              ) && (
                <button
                  type="button"
                  onClick={handleAutoFillSpecificObjectives}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100/50 transition-colors cursor-pointer"
                >
                  Trích chuẩn YCCĐ CT GDPT 2018
                </button>
              )}
            </div>
          )}
        </div>

        {/* Score Balance Preview Panel (Requirement II.10) */}
        {scoreBalancePreview && !isOldVersion && (
          <div
            data-testid="score-balance-preview-panel"
            className="px-5 py-4 bg-emerald-50/50 border-t border-emerald-200/80 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <Scale className="w-3.5 h-3.5 text-emerald-600" />
                  <span>
                    Xem trước phương án cân bằng điểm ({scoreBalancePreview.totalBefore.toFixed(2).replace(/\.00$/, '').replace('.', ',')}đ →{' '}
                    {scoreBalancePreview.totalAfter.toFixed(2).replace(/\.00$/, '').replace('.', ',')}đ)
                  </span>
                </span>
                <p className="text-xs text-slate-600 mt-0.5">
                  Giữ nguyên các câu đã khóa, dạng câu, bài học và yêu cầu cần đạt giáo viên đã chọn. Chỉ áp dụng khi bấm &ldquo;Áp dụng&rdquo;.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setScoreBalancePreview(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  data-testid="confirm-apply-score-balance-btn"
                  onClick={handleConfirmApplyScoreBalance}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Áp dụng</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 text-xs">
              {scoreBalancePreview.afterSlots.map((afterSlot, idx) => {
                const beforeSlot = scoreBalancePreview.beforeSlots[idx];
                const beforeScore = Number(beforeSlot?.score ?? afterSlot.score);
                const afterScore = Number(afterSlot.score);
                const changed = Math.abs(beforeScore - afterScore) > 0.001;
                const orderNum = afterSlot.order ?? afterSlot.positionOrder ?? idx + 1;
                return (
                  <div
                    key={orderNum}
                    className={`p-2 rounded-lg border ${
                      changed
                        ? 'bg-white border-emerald-300 shadow-2xs'
                        : 'bg-slate-50/80 border-slate-200/80 text-slate-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-semibold text-slate-800">
                      <span>Câu {orderNum}</span>
                      {afterSlot.isLocked && <Lock className="w-3 h-3 text-amber-600" />}
                    </div>
                    <div className="mt-0.5 text-[11px]">
                      {changed ? (
                        <span className="font-bold text-emerald-700">
                          {beforeScore}đ → {afterScore}đ
                        </span>
                      ) : (
                        <span>Giữ nguyên {afterScore}đ</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* AI Adjustment Panel */}
        {showAiAdjustPanel && !isOldVersion && (
          <div className="px-5 py-4 bg-indigo-50/40 border-t border-indigo-100 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-indigo-600" />
                <span>Yêu cầu AI điều chỉnh ma trận & bảng đặc tả</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowAiAdjustPanel(false);
                  setAiProposal(null);
                  setAiError(null);
                }}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                'Tăng câu Mức 3',
                'Giảm bớt câu tự luận, tăng trắc nghiệm',
                'Tăng câu thuộc mạch Hình học và Đo lường',
                'Thêm 5 câu nữa'
              ].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={isAiAdjusting}
                  onClick={() => {
                    setAiInstruction(chip);
                    handleRunAiAdjustment(chip);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200/90 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {chip}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={aiInstruction}
                onChange={(e) => setAiInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleRunAiAdjustment();
                  }
                }}
                placeholder="Nhập yêu cầu điều chỉnh (VD: Thêm 5 câu nữa, tăng câu Mức 3)..."
                className="flex-1 h-9 px-3.5 rounded-xl bg-white border border-slate-200/90 text-xs text-slate-800 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                disabled={isAiAdjusting || !aiInstruction.trim()}
                onClick={() => handleRunAiAdjustment()}
                className="h-9 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
              >
                {isAiAdjusting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang tính...</span>
                  </>
                ) : (
                  <span>Đề xuất</span>
                )}
              </button>
            </div>

            {aiError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {aiError}
              </div>
            )}

            {aiProposal && (
              <div className="p-4 rounded-xl bg-white border border-indigo-200 shadow-xs space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold text-indigo-950">
                      So sánh trước và sau khi AI điều chỉnh:
                    </span>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {aiProposal.explanation || aiProposal.summary}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setAiProposal(null)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={!aiProposal.validation.isValid}
                      onClick={handleApplyAiProposal}
                      className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Áp dụng</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
                    <div className="font-semibold text-slate-500 mb-1">Hiện tại (Bản cũ)</div>
                    <div className="text-slate-800 font-medium">
                      {summary.totalQuestions} câu ({summary.totalMcq} TN · {summary.totalEssay} TL) ·{' '}
                      {formatVietnameseDecimal(summary.totalScore)}đ
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      Mức 1–2–3: {summary.level1Questions} – {summary.level2Questions} –{' '}
                      {summary.level3Questions} câu
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-indigo-50/60 border border-indigo-200/80">
                    <div className="font-semibold text-indigo-700 mb-1">Đề xuất mới (Bản mới)</div>
                    <div className="text-indigo-950 font-semibold">
                      {aiProposal.validation.summary.totalQuestions} câu (
                      {aiProposal.validation.summary.totalMcq} TN ·{' '}
                      {aiProposal.validation.summary.totalEssay} TL) ·{' '}
                      {formatVietnameseDecimal(aiProposal.validation.summary.totalScore)}đ
                    </div>
                    <div className="text-indigo-700 mt-0.5">
                      Mức 1–2–3: {aiProposal.validation.summary.level1Questions} –{' '}
                      {aiProposal.validation.summary.level2Questions} –{' '}
                      {aiProposal.validation.summary.level3Questions} câu
                    </div>
                  </div>
                </div>

                {aiProposal.diffs && aiProposal.diffs.length > 0 && (
                  <ul className="space-y-1 text-xs text-slate-700 pt-1 border-t border-slate-100">
                    {aiProposal.diffs.map((chg, idx) => (
                      <li key={idx} className="flex items-center gap-1.5">
                        <ArrowRight className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                        <span>
                          <strong>{chg.rowLabel}</strong> ({chg.field}): {chg.before} → {chg.after}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {/* 3 Alternative Valid Matrix Proposals */}
        {showProposalsPanel && !isOldVersion && (
          <div className="px-5 py-4 bg-sky-50/50 border-t border-sky-100 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">
                Các phương án phân bổ đã kiểm tra bằng V6:
              </span>
              <button
                type="button"
                onClick={() => setShowProposalsPanel(false)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {alternativeProposals.map((prop) => {
                const pVal = validateMatrix(prop.matrix, config);
                return (
                  <div
                    key={prop.id}
                    className="p-3.5 rounded-xl bg-white border border-slate-200/90 hover:border-indigo-500 transition-colors flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">{prop.label}</span>
                        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                          {pVal.summary.totalQuestions} câu · 10đ
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">{prop.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        commitRowsUpdate(prop.matrix);
                        setShowProposalsPanel(false);
                      }}
                      className="w-full py-1.5 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Chọn phương án này
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* =====================================================================
          BLOCK 1: MA TRẬN TỔNG QUAN (STRICTLY READ-ONLY, 4 CURRICULUM STRANDS)
         ===================================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between gap-3">
          <h4 className="text-sm font-bold text-slate-900">
            1. Ma trận tổng quan
          </h4>
          <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-md">
            Tổng hợp tự động từ bảng đặc tả
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left min-w-[680px]">
            <thead className="text-xs font-semibold border-b border-slate-200">
              <tr>
                <th
                  rowSpan={2}
                  className="bg-slate-50 px-4 py-2.5 text-slate-800 border-r border-slate-200/80 min-w-[210px]"
                >
                  Mạch kiến thức
                </th>
                <th
                  colSpan={2}
                  className="bg-emerald-50/90 text-emerald-900 px-3 py-2 text-center border-r border-b border-emerald-200/60"
                >
                  Mức 1
                </th>
                <th
                  colSpan={2}
                  className="bg-sky-50/90 text-sky-900 px-3 py-2 text-center border-r border-b border-sky-200/60"
                >
                  Mức 2
                </th>
                <th
                  colSpan={2}
                  className="bg-amber-50/90 text-amber-900 px-3 py-2 text-center border-r border-b border-amber-200/60"
                >
                  Mức 3
                </th>
                <th
                  colSpan={3}
                  className="bg-yellow-50/90 text-yellow-900 px-3 py-2 text-center border-b border-yellow-200/60"
                >
                  Tổng cộng
                </th>
              </tr>
              <tr className="text-[11px] font-bold">
                <th className="bg-emerald-50/60 text-emerald-800 px-2.5 py-1.5 text-center border-r border-emerald-200/50 w-14">
                  TN
                </th>
                <th className="bg-emerald-50/60 text-emerald-800 px-2.5 py-1.5 text-center border-r border-emerald-200/60 w-14">
                  TL
                </th>
                <th className="bg-sky-50/60 text-sky-800 px-2.5 py-1.5 text-center border-r border-sky-200/50 w-14">
                  TN
                </th>
                <th className="bg-sky-50/60 text-sky-800 px-2.5 py-1.5 text-center border-r border-sky-200/60 w-14">
                  TL
                </th>
                <th className="bg-amber-50/60 text-amber-800 px-2.5 py-1.5 text-center border-r border-amber-200/50 w-14">
                  TN
                </th>
                <th className="bg-amber-50/60 text-amber-800 px-2.5 py-1.5 text-center border-r border-amber-200/60 w-14">
                  TL
                </th>
                <th className="bg-yellow-50/60 text-yellow-900 px-2.5 py-1.5 text-center border-r border-yellow-200/50 w-14">
                  TN
                </th>
                <th className="bg-yellow-50/60 text-yellow-900 px-2.5 py-1.5 text-center border-r border-yellow-200/50 w-14">
                  TL
                </th>
                <th className="bg-yellow-50/60 text-yellow-900 px-3 py-1.5 text-center w-20">
                  Điểm
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200/70 text-xs">
              {strandOverviewRows.map((agg) => (
                <tr key={agg.strand} className="bg-white hover:bg-slate-50/60 transition-colors">
                  <td className="px-4 py-2.5 font-semibold text-slate-800 border-r border-slate-200/70">
                    {agg.strand}
                  </td>
                  <td className="px-2.5 py-2.5 text-center border-r border-slate-100 font-medium text-slate-700">
                    {agg.l1Mcq || '–'}
                  </td>
                  <td className="px-2.5 py-2.5 text-center border-r border-slate-200/70 font-medium text-slate-700">
                    {agg.l1Essay || '–'}
                  </td>
                  <td className="px-2.5 py-2.5 text-center border-r border-slate-100 font-medium text-slate-700">
                    {agg.l2Mcq || '–'}
                  </td>
                  <td className="px-2.5 py-2.5 text-center border-r border-slate-200/70 font-medium text-slate-700">
                    {agg.l2Essay || '–'}
                  </td>
                  <td className="px-2.5 py-2.5 text-center border-r border-slate-100 font-medium text-slate-700">
                    {agg.l3Mcq || '–'}
                  </td>
                  <td className="px-2.5 py-2.5 text-center border-r border-slate-200/70 font-medium text-slate-700">
                    {agg.l3Essay || '–'}
                  </td>
                  <td className="px-2.5 py-2.5 text-center border-r border-slate-100 font-semibold text-slate-900 bg-yellow-50/20">
                    {agg.totalMcq || '–'}
                  </td>
                  <td className="px-2.5 py-2.5 text-center border-r border-slate-100 font-semibold text-slate-900 bg-yellow-50/20">
                    {agg.totalEssay || '–'}
                  </td>
                  <td className="px-3 py-2.5 text-center font-bold text-slate-900 bg-yellow-50/30">
                    {(agg.totalScore ?? 0) > 0
                      ? `${(agg.totalScore ?? 0).toFixed(2).replace(/\.00$/, '').replace('.', ',')}đ`
                      : '–'}
                  </td>
                </tr>
              ))}
            </tbody>

            <tfoot className="bg-slate-100/90 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
              <tr>
                <td className="px-4 py-2.5 border-r border-slate-200/80">
                  Tổng cộng ({overviewTotals.totalQuestions} câu)
                </td>
                <td className="px-2.5 py-2.5 text-center border-r border-slate-200/60 text-emerald-900">
                  {overviewTotals.l1Mcq}
                </td>
                <td className="px-2.5 py-2.5 text-center border-r border-slate-200/80 text-emerald-900">
                  {overviewTotals.l1Essay}
                </td>
                <td className="px-2.5 py-2.5 text-center border-r border-slate-200/60 text-sky-900">
                  {overviewTotals.l2Mcq}
                </td>
                <td className="px-2.5 py-2.5 text-center border-r border-slate-200/80 text-sky-900">
                  {overviewTotals.l2Essay}
                </td>
                <td className="px-2.5 py-2.5 text-center border-r border-slate-200/60 text-amber-900">
                  {overviewTotals.l3Mcq}
                </td>
                <td className="px-2.5 py-2.5 text-center border-r border-slate-200/80 text-amber-900">
                  {overviewTotals.l3Essay}
                </td>
                <td className="px-2.5 py-2.5 text-center border-r border-slate-200/60 bg-yellow-50/80">
                  {overviewTotals.totalMcq}
                </td>
                <td className="px-2.5 py-2.5 text-center border-r border-slate-200/60 bg-yellow-50/80">
                  {overviewTotals.totalEssay}
                </td>
                <td
                  className={`px-3 py-2.5 text-center bg-yellow-100/70 ${
                    Math.abs(overviewTotals.totalScore - (config.totalPoints || 10)) <= 0.01
                      ? 'text-emerald-800'
                      : 'text-rose-600'
                  }`}
                >
                  {overviewTotals.totalScore.toFixed(1).replace('.', ',')}đ
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* =====================================================================
          BLOCK 2: BẢNG ĐẶC TẢ TỪNG CÂU (SINGLE SOURCE OF TRUTH FOR EDITING)
         ===================================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              2. Bảng đặc tả từng câu ({expandedSlots.length} câu)
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Bấm vào một câu để mở khung chỉnh sửa chi tiết. Mọi thay đổi sẽ tự động cập nhật lên ma trận tổng quan.
            </p>
          </div>
          <span className="text-xs font-medium text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg">
            Trích nguyên văn YCCĐ CT GDPT 2018
          </span>
        </div>

        {/* Smooth Horizontal Scroll Table across all viewports (no clipped/overlapping text) */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left min-w-[820px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
              <tr>
                <th className="sticky left-0 z-10 bg-slate-50 px-4 py-3 border-r border-slate-200/80 w-24">
                  Câu
                </th>
                <th className="px-3.5 py-3 border-r border-slate-200/80 w-40">
                  Dạng câu
                </th>
                <th className="px-3 py-3 text-center border-r border-slate-200/80 w-24">
                  Mức độ
                </th>
                <th className="px-3 py-3 text-center border-r border-slate-200/80 w-20">
                  Điểm
                </th>
                <th className="px-4 py-3 border-r border-slate-200/80 w-56">
                  Nội dung/Bài học
                </th>
                <th className="px-4 py-3 min-w-[260px]">
                  Yêu cầu cần đạt
                </th>
                {!isOldVersion && (
                  <th className="sticky right-0 z-10 bg-slate-50 px-2.5 py-3 text-center w-12">
                    <span className="sr-only">Tác vụ</span>
                  </th>
                )}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200/70 text-xs">
              {expandedSlots.map((slot, idx) => {
                const slotOrder = slot.order ?? slot.positionOrder ?? idx + 1;
                const isExpanded = expandedSlotOrder === slotOrder;
                const isSlotLocked = Boolean(slot.isLocked);
                const levelBadgeStyle =
                  slot.level === 1
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : slot.level === 2
                      ? 'bg-sky-50 text-sky-800 border-sky-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200';

                return (
                  <React.Fragment key={slotOrder}>
                    <tr
                      onClick={() =>
                        setExpandedSlotOrder((prev) => (prev === slotOrder ? null : slotOrder))
                      }
                      className={`align-top transition-colors cursor-pointer ${
                        isExpanded
                          ? 'bg-indigo-50/35'
                          : isSlotLocked
                            ? 'bg-amber-50/15 hover:bg-amber-50/30'
                            : 'bg-white hover:bg-slate-50/80'
                      }`}
                    >
                      {/* 1. Câu */}
                      <td className="sticky left-0 z-10 bg-inherit px-4 py-3 border-r border-slate-200/70 font-bold text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>Câu {slotOrder}</span>
                          {isSlotLocked && (
                            <span title="Đã khóa câu này" className="inline-flex items-center">
                              <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                            </span>
                          )}
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                        </div>
                      </td>

                      {/* 2. Dạng câu */}
                      <td className="px-3.5 py-3 border-r border-slate-200/70 font-medium text-slate-800">
                        <div className="line-clamp-2">
                          {QUESTION_TYPE_LABELS[slot.type] || slot.type}
                        </div>
                      </td>

                      {/* 3. Mức độ */}
                      <td className="px-3 py-3 text-center border-r border-slate-200/70">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[11px] font-semibold ${levelBadgeStyle}`}
                        >
                          Mức {slot.level}
                        </span>
                      </td>

                      {/* 4. Điểm */}
                      <td className="px-3 py-3 text-center border-r border-slate-200/70 font-bold text-slate-900">
                        {Number(slot.score).toFixed(2).replace(/\.00$/, '').replace('.', ',')}đ
                      </td>

                      {/* 5. Nội dung/Bài học (Max 2 lines) */}
                      <td className="px-4 py-3 border-r border-slate-200/70 text-slate-800">
                        <div className="line-clamp-2 font-medium">
                          <MathText text={slot.subtopic} />
                        </div>
                      </td>

                      {/* 6. Yêu cầu cần đạt (Max 2 lines when collapsed) */}
                      <td className="px-4 py-3 text-slate-700">
                        <div className="line-clamp-2 leading-relaxed">
                          <MathText text={slot.learningObjective} />
                        </div>
                      </td>

                      {/* 7. Menu 3 chấm (...) */}
                      {!isOldVersion && (
                        <td
                          className="sticky right-0 z-10 bg-inherit px-2.5 py-3 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="relative inline-block">
                            <button
                              type="button"
                              aria-label={`Tùy chọn Câu ${slotOrder}`}
                              onClick={() =>
                                setOpenSlotMenuOrder((prev) =>
                                  prev === slotOrder ? null : slotOrder
                                )
                              }
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>
                            {openSlotMenuOrder === slotOrder && (
                              <div className="absolute right-0 mt-1 w-48 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 z-30 text-left">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setExpandedSlotOrder(
                                      expandedSlotOrder === slotOrder ? null : slotOrder
                                    );
                                    setOpenSlotMenuOrder(null);
                                  }}
                                  className="w-full px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                >
                                  <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600" />
                                  <span>
                                    {expandedSlotOrder === slotOrder ? 'Thu gọn chi tiết' : 'Sửa chi tiết câu'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAddSlotAt(slotOrder)}
                                  className="w-full px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Thêm câu bên dưới</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDuplicateSlot(slotOrder)}
                                  className="w-full px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                >
                                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                                  <span>Nhân bản câu này</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleMoveSlot(slotOrder, 'up')}
                                  className="w-full px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-40 cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5 text-slate-500" />
                                  <span>Di chuyển lên</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === expandedSlots.length - 1}
                                  onClick={() => handleMoveSlot(slotOrder, 'down')}
                                  className="w-full px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-40 cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5 text-slate-500" />
                                  <span>Di chuyển xuống</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleLockSlot(slotOrder)}
                                  className="w-full px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                >
                                  {isSlotLocked ? (
                                    <>
                                      <Unlock className="w-3.5 h-3.5 text-amber-600" />
                                      <span>Mở khóa câu</span>
                                    </>
                                  ) : (
                                    <>
                                      <Lock className="w-3.5 h-3.5 text-slate-500" />
                                      <span>Khóa câu (giữ cố định)</span>
                                    </>
                                  )}
                                </button>
                                <div className="my-1 border-t border-slate-100" />
                                <button
                                  type="button"
                                  disabled={expandedSlots.length <= 1 || isSlotLocked}
                                  onClick={() => handleDeleteSlot(slotOrder)}
                                  className="w-full px-3 py-1.5 text-xs text-rose-600 hover:bg-rose-50 flex items-center gap-2 disabled:opacity-40 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Xóa câu này</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>

                    {/* EXPANDED DETAIL DRAWER FOR THIS QUESTION SLOT */}
                    {isExpanded && (
                      <tr className="bg-indigo-50/20 border-b border-indigo-100">
                        <td colSpan={isOldVersion ? 6 : 7} className="px-5 py-4">
                          <div className="rounded-xl bg-white border border-indigo-200/80 p-4 shadow-xs space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-indigo-950">
                                  Chỉnh sửa đặc tả Câu {slotOrder}
                                </span>
                                <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                                  Mạch: {slot.topic}
                                </span>
                                {isSlotLocked && (
                                  <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                                    <Lock className="w-3 h-3" /> Đang khóa (Mở khóa trong menu ⋯ để sửa)
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setExpandedSlotOrder(null)}
                                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                              >
                                Đóng khung chi tiết
                              </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                              {/* Dạng câu */}
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Dạng câu hỏi
                                </label>
                                <select
                                  disabled={isReadOnly || isSlotLocked}
                                  value={slot.type}
                                  onChange={(e) =>
                                    handleSlotSpecChange(slotOrder, {
                                      type: e.target.value as QuestionType
                                    })
                                  }
                                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-900 disabled:bg-slate-100"
                                >
                                  {ALL_QUESTION_TYPES.map((qt) => (
                                    <option key={qt} value={qt}>
                                      {QUESTION_TYPE_LABELS[qt]}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              {/* Mức độ */}
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Mức độ (Thông tư 27)
                                </label>
                                <select
                                  disabled={isReadOnly || isSlotLocked}
                                  value={slot.level}
                                  onChange={(e) =>
                                    handleSlotSpecChange(slotOrder, {
                                      level: Number(e.target.value) as 1 | 2 | 3
                                    })
                                  }
                                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 disabled:bg-slate-100"
                                >
                                  <option value={1}>Mức 1</option>
                                  <option value={2}>Mức 2</option>
                                  <option value={3}>Mức 3</option>
                                </select>
                              </div>

                              {/* Điểm số */}
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Điểm số (thang 10)
                                </label>
                                <input
                                  type="number"
                                  step="0.25"
                                  min="0.25"
                                  max="10"
                                  disabled={isReadOnly || isSlotLocked}
                                  value={slot.score}
                                  onChange={(e) =>
                                    handleSlotSpecChange(slotOrder, {
                                      score: Math.max(0.25, Number(e.target.value) || 0.25)
                                    })
                                  }
                                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 disabled:bg-slate-100"
                                />
                              </div>

                              {/* Chọn nhanh bài học trong phạm vi */}
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Chọn bài học trong phạm vi
                                </label>
                                <select
                                  disabled={isReadOnly || isSlotLocked}
                                  value={slot.lessonIds?.[0] || ''}
                                  onChange={(e) => {
                                    if (e.target.value) {
                                      handleLessonSelectForSlot(slotOrder, e.target.value);
                                    }
                                  }}
                                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 disabled:bg-slate-100"
                                >
                                  <option value="">-- Chọn bài học để tự trích YCCĐ --</option>
                                  {inScopeLessons.map((lesson) => (
                                    <option key={lesson.id} value={lesson.id}>
                                      Bài {lesson.lessonNumber}: {lesson.title}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            {/* Nội dung / Bài học hiển thị */}
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Nội dung / Bài học
                                </label>
                                <input
                                  type="text"
                                  disabled={isReadOnly || isSlotLocked}
                                  value={slot.subtopic}
                                  onChange={(e) =>
                                    handleSlotSpecChange(slotOrder, { subtopic: e.target.value })
                                  }
                                  className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 font-medium disabled:bg-slate-100"
                                />
                              </div>

                              {/* Danh mục Yêu cầu cần đạt nguyên văn CT GDPT 2018 (Lọc theo bài học đã chọn - Item 7) */}
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Chọn Yêu cầu cần đạt nguyên văn (CT GDPT 2018 môn Toán lớp 4)
                                </label>
                                {(() => {
                                  const verifiedSlotYccds = getVerifiedYccdListForLessonIds(
                                    slot.lessonIds,
                                    slot.topic
                                  );
                                  if (verifiedSlotYccds.length === 0) {
                                    return (
                                      <div className="h-9 px-3 rounded-lg border border-amber-300 bg-amber-50/70 text-xs text-amber-900 font-semibold flex items-center gap-1.5">
                                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                        <span>{UNVERIFIED_YCCD_PLACEHOLDER_TEXT}</span>
                                      </div>
                                    );
                                  }
                                  return (
                                    <select
                                      disabled={isReadOnly || isSlotLocked}
                                      value={slot.officialYccdId || ''}
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          handleOfficialYccdSelectForSlot(slotOrder, e.target.value);
                                        }
                                      }}
                                      className="w-full h-9 px-2.5 rounded-lg border border-indigo-200 bg-indigo-50/40 text-xs text-slate-900 font-medium disabled:bg-slate-100"
                                    >
                                      <option value="">
                                        -- Chọn từ {verifiedSlotYccds.length} YCCĐ xác minh của bài học --
                                      </option>
                                      {verifiedSlotYccds.map((item) => (
                                        <option key={item.id} value={item.id}>
                                          [{item.code || item.id}] {item.subtopic}:{' '}
                                          {item.verbatimText.slice(0, 85)}
                                          {item.verbatimText.length > 85 ? '...' : ''}
                                        </option>
                                      ))}
                                    </select>
                                  );
                                })()}
                              </div>
                            </div>

                            {/* Yêu cầu cần đạt nguyên văn (Không gộp chung mô tả nhiệm vụ đánh giá) */}
                            <div className="space-y-1.5 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="font-semibold text-slate-800 flex items-center gap-1.5">
                                  <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
                                  <span>Yêu cầu cần đạt (Nguyên văn Chương trình GDPT 2018 môn Toán lớp 4)</span>
                                </label>
                                {slot.officialYccdCitation && (
                                  <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-md">
                                    Nguồn: {slot.officialYccdCitation}
                                  </span>
                                )}
                              </div>
                              <textarea
                                rows={2}
                                disabled={isReadOnly || isSlotLocked}
                                value={slot.learningObjective}
                                onChange={(e) =>
                                  handleSlotSpecChange(slotOrder, {
                                    learningObjective: e.target.value
                                  })
                                }
                                className="w-full p-2.5 rounded-lg border border-slate-300 bg-slate-50/60 text-xs text-slate-900 leading-relaxed disabled:bg-slate-100"
                              />
                            </div>

                            {/* Mô tả nhiệm vụ đánh giá (Tách riêng biệt với Yêu cầu cần đạt) */}
                            <div className="space-y-1 text-xs">
                              <label className="block font-semibold text-slate-700">
                                Mô tả nhiệm vụ đánh giá riêng cho Câu {slotOrder} (Tách riêng khỏi Yêu cầu cần đạt)
                              </label>
                              <input
                                type="text"
                                disabled={isReadOnly || isSlotLocked}
                                value={slot.taskDescription || ''}
                                onChange={(e) =>
                                  handleSlotSpecChange(slotOrder, {
                                    taskDescription: e.target.value
                                  })
                                }
                                placeholder="VD: Học sinh thực hiện phép tính hoặc giải bài toán có lời văn theo mức độ..."
                                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 disabled:bg-slate-100"
                              />
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* SINGLE PRIMARY CONFIRMATION FOOTER */}
      {!isOldVersion && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-600">
            Khi bấm <strong>Xác nhận ma trận</strong>, hệ thống sẽ sinh đề kiểm tra và tự động kiểm định từng câu theo đúng bảng đặc tả trên.
          </p>

          <button
            type="button"
            disabled={!isValid || isGeneratingExam || isPlanning}
            onClick={() => onApproveMatrix(rows, version)}
            className={`px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
              isValid && !isGeneratingExam
                ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed'
            }`}
          >
            {isGeneratingExam ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Đang sinh & kiểm định đề...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>Xác nhận ma trận</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
