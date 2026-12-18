'use client';
import { reconcileExamApprovals } from './exam-approval';
import { computeMatrixIntegrityHash, validateExamForExport } from './exam-rules';
import { mergeV6UsageHistory } from './v6-history';
import { readGuestDraft, writeGuestDraft, clearGuestDraft } from './guest-draft';
import { clientFirestoreBudget, cloudOperation } from './firestore-budget';
import { loadExamDeviceState, mutateExamDeviceState, mergeRemoteExamPage, sortDeviceExams, type ExamDeviceState } from './exam-local-state';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo
} from 'react';
import {
  CloudSyncStatus,
  ExamConflictDiffItem,
  ExamDetailTab,
  ExamSemester,
  ExamVersionSnapshot,
  MathExam
} from './types';
import { createSampleExamHK1, createSampleExamHK2 } from './curriculum-data';
import {
  normalizeVietnameseText,
  matchesCalendarTimeRange
} from './conversation-machine';
import { useAuth } from './auth-context';
import {
  db,
  isFirebaseConfigured,
  saveExamToFirestore,
  rehydrateExamAssetsIfNeeded,
  loadExamVersionSnapshotFromFirestore,
  flushPersonalCloudWrites,
  hasPendingPersonalCloudWrites,
  allocateNextExamSequenceNumber,
  CLIENT_SESSION_ID
} from './firebase';
import {
  collection,
  doc,
  getDocsFromServer,
  deleteDoc,
  query,
  where,
  orderBy,
  documentId,
  startAfter,
  limit
} from 'firebase/firestore';

export interface SaveExamOptions {
  skipSnapshot?: boolean;
  snapshotReason?: string;
  forceOverwriteConflict?: boolean;
}

export interface ExamConflictState {
  localExam: MathExam;
  remoteExam: MathExam;
  detectedAt: string;
  conflictDiffs?: ExamConflictDiffItem[];
}

interface ExamContextType {
  exams: MathExam[];
  allExams: MathExam[];
  currentExam: MathExam | null;
  activeExam: MathExam | null;
  setCurrentExam: (exam: MathExam | null) => void;
  setActiveExam: (exam: MathExam | null) => void;
  saveExam: (exam: MathExam, options?: SaveExamOptions) => Promise<void>;
  deleteExam: (id: string) => Promise<void>;
  deleteMultipleExams: (ids: string[]) => Promise<{
    deletedIds: string[];
    failedIds: string[];
    errorMessage?: string;
  }>;
  allocateNextExamNumber: () => Promise<number>;
  togglePinExam: (id: string) => Promise<void>;
  duplicateExam: (id: string) => Promise<MathExam | null>;
  loadSampleReferenceExams: () => Promise<void>;
  loadSampleExams: () => Promise<void>;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  semesterFilter: 'ALL' | ExamSemester;
  setSemesterFilter: (s: 'ALL' | ExamSemester) => void;
  timeFilter: 'all' | 'today' | 'week' | 'month';
  setTimeFilter: (t: 'all' | 'today' | 'week' | 'month') => void;
  pinnedOnly: boolean;
  setPinnedOnly: (b: boolean) => void;
  sortBy: 'createdAt' | 'updatedAt';
  setSortBy: (s: 'createdAt' | 'updatedAt') => void;
  activeView: 'chat' | 'detail' | 'history' | 'library';
  setActiveView: (v: 'chat' | 'detail' | 'history' | 'library') => void;
  activeDetailTab: ExamDetailTab;
  setActiveDetailTab: (tab: ExamDetailTab) => void;
  openExamDetailTab: (tab: ExamDetailTab, exam?: MathExam) => void;
  startNewCreation: (initialPrompt?: string) => void;
  createNewExamSession: () => void;
  showGuestNewExamModal: boolean;
  setShowGuestNewExamModal: (b: boolean) => void;
  hasActiveGuestDraft: boolean;
  setHasActiveGuestDraft: React.Dispatch<React.SetStateAction<boolean>>;
  downloadCurrentExamForGuest: () => Promise<void>;
  confirmAndStartNewExam: () => void;
  pendingInitialPrompt: string | null;
  clearPendingInitialPrompt: () => void;
  newSessionCounter: number;
  isLoadingExams: boolean;
  cloudSyncStatus: CloudSyncStatus;
  guestDraftAvailable: boolean;
  guestDraftStatus: 'checking' | 'ready' | 'saving' | 'unavailable';
  guestDraftError: string | null;
  restoreGuestDraft: () => Promise<void>;
  discardGuestDraft: () => Promise<void>;
  retrySyncExams: () => Promise<void>;
  isSidebarCollapsed: boolean;
  isMobileDrawerOpen: boolean;
  toggleSidebar: () => void;
  closeMobileSidebar: () => void;
  visibleExamLimit: number;
  hasMoreExams: boolean;
  loadMoreExams: () => void;
  conflictState: ExamConflictState | null;
  resolveExamConflict: (choice: 'keep_local' | 'use_remote') => Promise<void>;
  restoreExamVersion: (exam: MathExam, snapshot: ExamVersionSnapshot) => Promise<MathExam>;
  isHeaderHidden: boolean;
  setIsHeaderHidden: React.Dispatch<React.SetStateAction<boolean>>;
  isAnyModalOpen: boolean;
  setIsAnyModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isAiPanelOpen: boolean;
  setIsAiPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  activeExamCode: string;
  setActiveExamCode: React.Dispatch<React.SetStateAction<string>>;
  canUndo: boolean;
  setCanUndo: React.Dispatch<React.SetStateAction<boolean>>;
  canRedo: boolean;
  setCanRedo: React.Dispatch<React.SetStateAction<boolean>>;
  triggerUndo: () => void;
  setTriggerUndoHandler: (fn: (() => void) | null) => void;
  triggerRedo: () => void;
  setTriggerRedoHandler: (fn: (() => void) | null) => void;
  triggerExport: (format: 'docx' | 'pdf') => void;
  setTriggerExportHandler: (fn: ((format: 'docx' | 'pdf') => void) | null) => void;
}

const ExamContext = createContext<ExamContextType | undefined>(undefined);


export function computeExamContentSignature(
  questions?: MathExam['questions'],
  matrix?: MathExam['matrix'],
  workflowStatus?: string,
  gradingGuide?: MathExam['gradingGuide']
): string {
  const qPart = (questions || [])
    .filter((q) => Boolean(q && typeof q === 'object'))
    .map((q) => {
      const opts = (q.options || []).filter(Boolean).map((o) => `${o.id}:${o.text}`).join(';');
      const tf = (q.trueFalseItems || []).filter(Boolean).map((i) => `${i.id}:${i.statement}:${i.isCorrect}`).join(';');
      const mp = (q.matchingPairs || []).filter(Boolean).map((p) => `${p.leftText}->${p.rightText}`).join(';');
      const fb = (q.fillBlankItems || []).join(';');
      const imgSig = q.svgDiagram?.svgMarkup
        ? `svg:${q.svgDiagram.svgMarkup.length}:${q.svgDiagram.svgMarkup.slice(0, 48)}`
        : q.customImageUrl
        ? `img:${q.customImageUrl.length}:${q.customImageUrl.slice(0, 48)}`
        : q.customImageAssetId || '';
      return `${q.id}:${q.order}:${q.type}:${q.level}:${q.score}:${q.correctOption || ''}:${q.shortAnswerExpected || ''}:${opts}:${tf}:${mp}:${fb}:${imgSig}:${q.content || ''}`;
    })
    .join('|');
  const mPart = (matrix || [])
    .map(
      (r) =>
        `${r.id}:${r.subtopic}:${r.learningObjective || ''}:${r.level1McqCount},${r.level2McqCount},${r.level3McqCount},${r.level1EssayCount},${r.level2EssayCount},${r.level3EssayCount}:${r.totalScore}`
    )
    .join('|');
  const gPart = (gradingGuide || [])
    .map(
      (g) =>
        `${g.questionId}:${g.questionOrder}:${g.score}:${g.answerSummary}:${g.detailedSolution || ''}:${(g.rubricSteps || [])
          .map((s) => `${s.step}:${s.description}:${s.subScore}`)
          .join(';')}`
    )
    .join('|');
  return `${workflowStatus || ''}__${mPart}__${qPart}__${gPart}`;
}

function appendVersionSnapshot(
  exam: MathExam,
  options?: SaveExamOptions
): MathExam {
  const existing = Array.isArray(exam.versionHistory) ? exam.versionHistory : [];
  const currSig = computeExamContentSignature(
    exam.questions,
    exam.matrix,
    exam.workflowStatus,
    exam.gradingGuide
  );

  if (options?.skipSnapshot && existing.length > 0) {
    return {
      ...exam,
      contentSignature: currSig
    };
  }

  // Item 21: Only create a new version snapshot if meaningful content changed since the latest snapshot
  if (existing.length > 0 && !options?.snapshotReason) {
    const latest = existing[0];
    const prevSig = computeExamContentSignature(
      latest.questions,
      latest.matrix,
      latest.workflowStatus,
      latest.gradingGuide
    );
    if (prevSig === currSig) {
      return {
        ...exam,
        contentSignature: currSig
      };
    }
  }

  const labelText =
    options?.snapshotReason ||
    exam.workflowStatus ||
    (exam.questions?.length > 0 ? 'Cập nhật đề nháp' : 'Cập nhật ma trận');

  const snap: ExamVersionSnapshot = {
    versionId: `v-${existing.length + 1}-${Date.now().toString(36)}`,
    createdAt: exam.updatedAt || new Date().toISOString(),
    savedAt: exam.updatedAt || new Date().toISOString(),
    reason: labelText,
    label: labelText,
    workflowStatus: exam.workflowStatus || 'Đề nháp',
    config: exam.config ? JSON.parse(JSON.stringify(exam.config)) : undefined,
    matrix: exam.matrix ? JSON.parse(JSON.stringify(exam.matrix)) : [],
    questions: exam.questions ? JSON.parse(JSON.stringify(exam.questions)) : [],
    gradingGuide: exam.gradingGuide ? JSON.parse(JSON.stringify(exam.gradingGuide)) : [],
    ...(exam.generationSource==='v6_bank'?{matrixSpecificationTable:exam.matrixSpecificationTable?JSON.parse(JSON.stringify(exam.matrixSpecificationTable)):undefined,examCodes:exam.examCodes?JSON.parse(JSON.stringify(exam.examCodes)):undefined,approvedMatrixVersion:exam.approvedMatrixVersion,approvedMatrixHash:exam.approvedMatrixHash}:{}),
    totalQuestions: exam.questions?.length || 0,
    questionsCount: exam.questions?.length || 0,
    totalPoints: exam.totalPoints || 10
  };
  // Item 21: Keep up to 50 versions in history
  const nextHistory = [snap, ...existing].slice(0, 50);
  return {
    ...exam,
    contentSignature: currSig,
    versionHistory: nextHistory
  };
}

export function ExamProvider({ children }: { children: React.ReactNode }) {
  const { user, teacherProfile, isGoogleAuthenticated, guestOwner } = useAuth();
  const [exams, setExams] = useState<MathExam[]>([]);
  const [currentExam, setCurrentExam] = useState<MathExam | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [semesterFilter, setSemesterFilter] = useState<'ALL' | ExamSemester>('ALL');
  const [timeFilter, setTimeFilter] = useState<'all' | 'today' | 'week' | 'month'>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'createdAt' | 'updatedAt'>('createdAt');
  const [activeView, setActiveView] = useState<'chat' | 'detail' | 'history' | 'library'>('chat');
  const [activeDetailTab, setActiveDetailTab] = useState<ExamDetailTab>('student_exam');
  const [pendingInitialPrompt, setPendingInitialPrompt] = useState<string | null>(null);
  const [newSessionCounter, setNewSessionCounter] = useState(0);
  const [isLoadingExams, setIsLoadingExams] = useState(true);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('local_only');
  const [guestDraftAvailable, setGuestDraftAvailable] = useState(false);
  const [guestDraftStatus, setGuestDraftStatus] = useState<'checking' | 'ready' | 'saving' | 'unavailable'>('checking');
  const [guestDraftError, setGuestDraftError] = useState<string | null>(null);
  const guestDraftChecked = React.useRef<string | null>(null);
  const guestDraftPending = React.useRef(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [visibleExamLimit, setVisibleExamLimit] = useState<number>(12);
  const [conflictState, setConflictState] = useState<ExamConflictState | null>(null);
  const [isHeaderHidden, setIsHeaderHidden] = useState(false);
  const [isAnyModalOpen, setIsAnyModalOpen] = useState(false);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(true);
  const [activeExamCode, setActiveExamCode] = useState('101');
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const undoHandlerRef = React.useRef<(() => void) | null>(null);
  const redoHandlerRef = React.useRef<(() => void) | null>(null);
  const exportHandlerRef = React.useRef<((format: 'docx' | 'pdf') => void) | null>(null);

  const setTriggerUndoHandler = useCallback((fn: (() => void) | null) => {
    undoHandlerRef.current = fn;
  }, []);

  const setTriggerRedoHandler = useCallback((fn: (() => void) | null) => {
    redoHandlerRef.current = fn;
  }, []);

  const setTriggerExportHandler = useCallback((fn: ((format: 'docx' | 'pdf') => void) | null) => {
    exportHandlerRef.current = fn;
  }, []);

  const triggerUndo = useCallback(() => {
    undoHandlerRef.current?.();
  }, []);

  const triggerRedo = useCallback(() => {
    redoHandlerRef.current?.();
  }, []);

  const triggerExport = useCallback((format: 'docx' | 'pdf') => {
    exportHandlerRef.current?.(format);
  }, []);

  const userId = user?.uid || guestOwner || '';
  const accountRef = React.useRef(userId);
  accountRef.current = userId;
  const selectCurrentExam=useCallback((exam:MathExam|null)=>{if(accountRef.current!==userId||exam?.userId&&exam.userId!==userId)return;setCurrentExam(exam);},[userId]);
  const syncInFlight = React.useRef(new Set<string>());
  const pageInFlight = React.useRef(new Set<string>());
  const syncTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const toggleSidebar = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setIsMobileDrawerOpen((prev) => !prev);
    } else {
      setIsSidebarCollapsed((prev) => !prev);
    }
  }, []);

  const closeMobileSidebar = useCallback(() => {
    setIsMobileDrawerOpen(false);
  }, []);

  const [hasMoreRemoteExams, setHasMoreRemoteExams] = useState<boolean>(false);

  // Strict account isolation: never adopt an old anonymous trial into a Google account.
  const [prevUserId, setPrevUserId] = useState(userId);
  if (userId !== prevUserId) {
    setPrevUserId(userId);
    setCurrentExam(null);
    setActiveView('chat');
    setExams([]);
    setSearchQuery('');
    setSemesterFilter('ALL');
    setTimeFilter('all');
    setPinnedOnly(false);
    setConflictState(null);
    setPendingInitialPrompt(null);
    setVisibleExamLimit(12);
    setIsLoadingExams(true);
    setNewSessionCounter((c) => c + 1);
  }

  const authUid = user?.uid || null;

  useEffect(() => {
    let cancelled = false;
    guestDraftChecked.current = null;
    guestDraftPending.current = false;
    setGuestDraftAvailable(false);
    setGuestDraftError(null);
    if (!guestOwner || authUid) { setGuestDraftStatus('ready'); return; }
    setGuestDraftStatus('checking');
    void readGuestDraft(guestOwner).then(saved => {
      if (cancelled || accountRef.current !== guestOwner) return;
      guestDraftChecked.current = guestOwner;
      guestDraftPending.current = Boolean(saved);
      setGuestDraftAvailable(Boolean(saved));
      setGuestDraftStatus('ready');
    }).catch(() => {
      if (cancelled || accountRef.current !== guestOwner) return;
      guestDraftChecked.current = guestOwner;
      setGuestDraftError('Trình duyệt không cho phép lưu tạm. Thầy/Cô hãy xuất đề để tránh mất dữ liệu.');
      setGuestDraftStatus('unavailable');
    });
    return () => { cancelled = true; };
  }, [guestOwner, authUid]);

  const restoreGuestDraft = useCallback(async () => {
    const uid = guestOwner;
    if (!uid || accountRef.current !== uid) return;
    const hasCurrentWork = Boolean(
      currentExam?.questions?.length ||
        currentExam?.matrix?.length ||
        (currentExam?.conversationHistory && currentExam.conversationHistory.length > 1)
    );
    if (hasCurrentWork && !window.confirm('Thầy/Cô đang có một phiên tạo đề mới trên màn hình. Khôi phục bản nháp cũ sẽ thay thế phiên đang mở. Thầy/Cô muốn tiếp tục?')) return;
    try {
      const saved = await readGuestDraft(uid);
      guestDraftPending.current = false;
      setGuestDraftAvailable(false);
      if (saved?.exam && accountRef.current === uid) {
        setCurrentExam(saved.exam);
        if (saved.exam.questions?.length) {
          setActiveView('detail');
          setActiveDetailTab('student_exam');
        } else {
          setActiveView('chat');
        }
      }
    } catch {
      setGuestDraftStatus('unavailable');
      setGuestDraftError('Không mở được bản nháp trên thiết bị này.');
    }
  }, [guestOwner,currentExam]);

  const discardGuestDraft = useCallback(async () => {
    if (!guestOwner || accountRef.current !== guestOwner) return;
    try { await clearGuestDraft(guestOwner); } catch {
      setGuestDraftError('Không xóa được bản nháp; vui lòng kiểm tra quyền lưu trữ trình duyệt.');
      return;
    }
    guestDraftPending.current = false;
    setGuestDraftAvailable(false);
  }, [guestOwner]);

  useEffect(() => {
    const uid = guestOwner;
    const hasGuestWork = Boolean(
      currentExam &&
        (currentExam.questions?.length ||
          currentExam.matrix?.length ||
          (currentExam.conversationHistory && currentExam.conversationHistory.length > 1) ||
          currentExam.config?.learningScope)
    );
    if (!uid || authUid || !hasGuestWork || currentExam?.userId !== uid ||
        guestDraftChecked.current !== uid || guestDraftPending.current) return;
    const persistDraft = () => {
      if (accountRef.current !== uid || !currentExam) return;
      setGuestDraftStatus('saving');
      void writeGuestDraft(uid, currentExam).then(() => {
        if (accountRef.current === uid) { setGuestDraftError(null); setGuestDraftStatus('ready'); }
      }).catch(e => {
        if (accountRef.current === uid) { setGuestDraftStatus('unavailable'); setGuestDraftError(e instanceof Error ? e.message : 'Không lưu tạm được bản nháp.'); }
      });
    };
    const timer = window.setTimeout(persistDraft, 450);
    const flushOnHide = () => {
      if (document.visibilityState === 'hidden') persistDraft();
    };
    window.addEventListener('pagehide', persistDraft);
    document.addEventListener('visibilitychange', flushOnHide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persistDraft);
      document.removeEventListener('visibilitychange', flushOnHide);
    };
  },[guestOwner,authUid,currentExam,guestDraftAvailable]);
  const applyDeviceState = useCallback((uid: string, state: ExamDeviceState) => {
    if(accountRef.current!==uid)return;
    setExams(state.exams);
    setHasMoreRemoteExams(!state.cloudComplete);
    setCurrentExam(prev=>prev && state.exams.find(e=>e.id===prev.id) || null);
  },[]);

  const refreshSyncStatus = useCallback(async (uid:string, state:ExamDeviceState) => {
    let personalPending=true;
    try{personalPending=await hasPendingPersonalCloudWrites(uid);}catch{}
    if(accountRef.current!==uid)return;
    setCloudSyncStatus(state.exams.some(e=>e.syncPending)||state.deleted.length||personalPending||!state.cloudConfirmed||clientFirestoreBudget.blocked?'unsynced':'synced');
  },[]);

  // Only a user-requested additional page reads more remote documents. Searching,
  // filtering and normal chat turns use the local library, never a full rescan.
  const loadRemotePage = useCallback(async (uid:string, restart=false) => {
    if(accountRef.current!==uid||pageInFlight.current.has(uid)||clientFirestoreBudget.blocked)return;
    pageInFlight.current.add(uid);
    try{
      const before=await loadExamDeviceState(uid);
      const cursor=restart?undefined:before.cursor;
      const page=await cloudOperation(()=>getDocsFromServer(query(collection(db,'exams'),where('userId','==',uid),orderBy(documentId()),...(cursor?[startAfter(cursor)]:[]),limit(60))));
      if(accountRef.current!==uid)return;
      const loaded:MathExam[]=[];
      for(const d of page.docs){const raw=d.data() as MathExam;if(raw.userId===uid)loaded.push({...raw,id:raw.id||d.id});}
      const confirmed=!page.metadata.fromCache&&!page.metadata.hasPendingWrites;
      const hydrated=await Promise.all(loaded.map(e=>rehydrateExamAssetsIfNeeded(e)));
      if(accountRef.current!==uid)return;
      const next=await mutateExamDeviceState(uid,current=>({...mergeRemoteExamPage(current,hydrated,uid),cursor:page.docs.at(-1)?.id,cloudComplete:page.docs.length<60&&confirmed,cloudConfirmed:confirmed,fetchedAt:Date.now()}));
      applyDeviceState(uid,next);await refreshSyncStatus(uid,next);
    }catch(err){if(accountRef.current===uid)setCloudSyncStatus('unsynced');}
    finally{pageInFlight.current.delete(uid);}
  },[applyDeviceState,refreshSyncStatus]);

  useEffect(()=>{
    let active=true;
    if(!authUid||!isGoogleAuthenticated){setExams([]);setCloudSyncStatus('local_only');setIsLoadingExams(false);return;}
    setIsLoadingExams(true);
    void (async()=>{
      try{
        const local=await loadExamDeviceState(authUid);
        if(!active||accountRef.current!==authUid)return;
        applyDeviceState(authUid,local);setIsLoadingExams(false);
        // Cached library is immediately usable even while Firestore is unavailable.
        await refreshSyncStatus(authUid,local);
        if(!local.fetchedAt||Date.now()-local.fetchedAt>30*60_000)void loadRemotePage(authUid,true);
      }catch(err){if(active){setCloudSyncStatus('unsynced');setIsLoadingExams(false);console.warn('Local exam library unavailable:',err);}}
    })();
    return()=>{active=false;};
  },[authUid,isGoogleAuthenticated,applyDeviceState,refreshSyncStatus,loadRemotePage]);

  const retrySyncExams = useCallback(async () => {
    const uid=authUid;
    if(!uid||!isGoogleAuthenticated||accountRef.current!==uid||syncInFlight.current.has(uid))return;
    if(clientFirestoreBudget.blocked){setCloudSyncStatus('unsynced');return;}
    syncInFlight.current.add(uid);
    try{
      const initial=await loadExamDeviceState(uid);
      await flushPersonalCloudWrites(uid);
      if(accountRef.current!==uid)return;
      const pending=initial.exams.filter(e=>e.userId===uid&&e.syncPending).slice(0,8);
      if(pending.length||initial.deleted.length)setCloudSyncStatus('syncing');
      for(const id of initial.deleted.slice(0,20)){
        if(accountRef.current!==uid)break;
        await cloudOperation(()=>deleteDoc(doc(db,'exams',id)));
        await mutateExamDeviceState(uid,state=>({...state,deleted:state.deleted.filter(x=>x!==id)}));
      }
      for(const exam of pending){
        if(accountRef.current!==uid||clientFirestoreBudget.blocked)break;
        // Do not resurrect an item removed while an earlier sync was in flight.
        const latest=await loadExamDeviceState(uid);
        const current=latest.exams.find(e=>e.id===exam.id);
        if(!current?.syncPending||latest.deleted.includes(exam.id))continue;
        const res=await saveExamToFirestore({...current,syncPending:false},{baseServerVersion:current.serverVersion,forceOverwrite:latest.forceOverwrite.includes(current.id)});
        if(res.conflictDetected&&res.remoteExam){
          const remote=await rehydrateExamAssetsIfNeeded(res.remoteExam);
          if(accountRef.current===uid)setConflictState(prev=>prev??{localExam:current,remoteExam:remote,detectedAt:new Date().toISOString(),conflictDiffs:res.conflictDiffs});
          continue;
        }
        const next=await mutateExamDeviceState(uid,state=>({...state,forceOverwrite:state.forceOverwrite.filter(id=>id!==current.id),exams:state.exams.map(e=>e.id!==current.id?e:{...e,serverVersion:res.serverVersion??e.serverVersion,syncPending:e.localUpdatedAt!==current.localUpdatedAt||Boolean(res.hasUnsyncedImages)})}));
        applyDeviceState(uid,next);
      }
      const final=await loadExamDeviceState(uid);applyDeviceState(uid,final);await refreshSyncStatus(uid,final);
      if(!final.cloudConfirmed||!final.fetchedAt||Date.now()-final.fetchedAt>30*60_000)void loadRemotePage(uid,true);
    }catch(err){if(accountRef.current===uid)setCloudSyncStatus('unsynced');}
    finally{syncInFlight.current.delete(uid);}
  },[authUid,isGoogleAuthenticated,applyDeviceState,refreshSyncStatus,loadRemotePage]);

  // Debounce chat autosaves. The timer is optional: closing/reloading the page
  // does not lose edits, because every edit is already durable in IndexedDB.
  const scheduleSync=useCallback(()=>{
    if(syncTimer.current!==null)clearTimeout(syncTimer.current);
    syncTimer.current=setTimeout(()=>{syncTimer.current=null;void retrySyncExams();},2000);
  },[retrySyncExams]);
  useEffect(()=>{
    if(!authUid)return;
    const resume=()=>{void retrySyncExams();};
    const timer=window.setInterval(resume,60_000);
    window.addEventListener('online',resume);
    return()=>{window.clearInterval(timer);window.removeEventListener('online',resume);if(syncTimer.current!==null)clearTimeout(syncTimer.current);};
  },[authUid,retrySyncExams]);

  const saveExam = useCallback(async (exam:MathExam,options?:SaveExamOptions)=>{
    if(guestOwner&&!isGoogleAuthenticated){
      if(accountRef.current!==guestOwner||exam.userId&&exam.userId!==guestOwner)throw new Error('Phiên khách đã thay đổi.');
      // One working document only. The effect above snapshots it in local IndexedDB,
      // never in the Google exam library or Firestore.
      setCurrentExam(prior=>{
        const previous=prior?.id===exam.id?prior:undefined;
        return reconcileExamApprovals({...exam,userId:guestOwner,isGuestTrial:true,updatedAt:new Date().toISOString(),syncPending:false,versionHistory:[],v6UsageHistory:mergeV6UsageHistory(previous?.v6UsageHistory,exam.v6UsageHistory)},previous);
      });
      return;
    }
    const uid=authUid;
    if(!isGoogleAuthenticated||!uid||accountRef.current!==uid)throw new Error('Vui lòng đăng nhập bằng Google để lưu đề kiểm tra.');
    if(exam.userId&&exam.userId!==uid)throw new Error('Đề không thuộc tài khoản Google hiện tại.');
    const nowIso=new Date().toISOString();
    let saved!:MathExam;
    const next=await mutateExamDeviceState(uid,state=>{
      const prior=state.exams.find(e=>e.id===exam.id);
      saved=appendVersionSnapshot(reconcileExamApprovals({...exam,userId:uid,isGuestTrial:false,updatedAt:nowIso,localUpdatedAt:nowIso,lastUpdatedBySessionId:CLIENT_SESSION_ID,serverVersion:prior?.serverVersion??exam.serverVersion,v6UsageHistory:mergeV6UsageHistory(prior?.v6UsageHistory,exam.v6UsageHistory),syncPending:true},prior),options);
      return {...state,deleted:state.deleted.filter(id=>id!==saved.id),forceOverwrite:options?.forceOverwriteConflict?[...new Set([...state.forceOverwrite,saved.id])]:state.forceOverwrite,exams:sortDeviceExams([saved,...state.exams.filter(e=>e.id!==saved.id)])};
    });
    if(accountRef.current!==uid)return;
    applyDeviceState(uid,next);setCurrentExam(saved);setCloudSyncStatus('unsynced');scheduleSync();
  },[authUid,guestOwner,isGoogleAuthenticated,applyDeviceState,scheduleSync]);

  const restoreExamVersion = useCallback(
    async (exam: MathExam, snapshot: ExamVersionSnapshot): Promise<MathExam> => {
      let resolvedSnap = snapshot;
      if (
        snapshot.storedInSubcollection &&
        (!snapshot.questions || snapshot.questions.length === 0)
      ) {
        const fromSub = await loadExamVersionSnapshotFromFirestore(exam.id, snapshot.versionId);
        if (fromSub) {
          resolvedSnap = fromSub;
        } else {
          throw new Error('Phiên bản này chỉ có trên đám mây và chưa tải được. Bản đề hiện tại vẫn được giữ nguyên.');
        }
      }

      const restoredQuestions = resolvedSnap.questions
        ? JSON.parse(JSON.stringify(resolvedSnap.questions))
        : exam.questions;
      const restoredMatrix = resolvedSnap.matrix
        ? JSON.parse(JSON.stringify(resolvedSnap.matrix))
        : exam.matrix;
      const restoredGrading = resolvedSnap.gradingGuide
        ? JSON.parse(JSON.stringify(resolvedSnap.gradingGuide))
        : exam.gradingGuide;

      const restoredCandidate: MathExam = {
        ...exam,
        config: resolvedSnap.config
          ? JSON.parse(JSON.stringify(resolvedSnap.config))
          : exam.config,
        matrix: restoredMatrix,
        questions: restoredQuestions,
        gradingGuide: restoredGrading,
        workflowStatus: resolvedSnap.workflowStatus || 'Đề nháp',
        updatedAt: new Date().toISOString()
      };

      if(exam.generationSource==='v6_bank'&&restoredQuestions.length){
        if((!resolvedSnap.matrixSpecificationTable?.length||!resolvedSnap.examCodes?.length)&&JSON.stringify(restoredMatrix)===JSON.stringify(exam.matrix)&&(exam.examCodes?.length||1)===1){
          resolvedSnap={...resolvedSnap,matrixSpecificationTable:exam.matrixSpecificationTable,examCodes:[{code:'101',questions:restoredQuestions,gradingGuide:restoredGrading}]};
        }
        if(!resolvedSnap.matrixSpecificationTable?.length||!resolvedSnap.examCodes?.length){
          throw new Error('Phiên bản cũ không chứa đủ đặc tả và các mã đề để khôi phục an toàn. Bản hiện tại được giữ nguyên.');
        }
        const version=(exam.approvedMatrixVersion||1)+1,approvedAt=new Date().toISOString();
        const hash=computeMatrixIntegrityHash(restoredMatrix,restoredCandidate.config,version);
        restoredCandidate.config={...restoredCandidate.config,approvedMatrixVersion:version,approvedMatrixHash:hash,approvedAt,approvedByUid:exam.userId};
        Object.assign(restoredCandidate,{matrixSpecificationTable:structuredClone(resolvedSnap.matrixSpecificationTable),examCodes:structuredClone(resolvedSnap.examCodes),approvedMatrixVersion:version,approvedMatrixHash:hash,approvedAt,approvedByUid:exam.userId,matrixApprovalStatus:'approved',activeExamCode:'101',totalQuestions:restoredQuestions.length,approvalStatusByCode:{},workflowStatus:'Đề nháp'});
        for(const code of restoredCandidate.examCodes||[]){
          const gate=validateExamForExport(restoredCandidate,'full_pack',code.code);
          if(!gate.canExport)throw new Error(gate.blockingErrors.join('; '));
        }
      }
      const rehydrated = await rehydrateExamAssetsIfNeeded(restoredCandidate);
      await saveExam(rehydrated, {
        snapshotReason: `Khôi phục từ phiên bản: ${resolvedSnap.label || resolvedSnap.versionId}`
      });
      return rehydrated;
    },
    [saveExam]
  );

  const resolveExamConflict = useCallback(
    async (choice: 'keep_local' | 'use_remote') => {
      if (!conflictState) return;
      const { localExam, remoteExam } = conflictState;
      setConflictState(null);
      if (choice === 'keep_local') {
        await saveExam(localExam, {
          forceOverwriteConflict: true,
          snapshotReason: 'Giải quyết xung đột: Giữ bản trên thiết bị này'
        });
      } else {
        await saveExam(remoteExam, {
          forceOverwriteConflict: true,
          snapshotReason: 'Giải quyết xung đột: Đồng bộ bản mới hơn từ đám mây'
        });
      }
    },
    [conflictState, saveExam]
  );

  const loadMoreExams = useCallback(()=>{
    setVisibleExamLimit(prev=>prev+12);
    if(authUid&&hasMoreRemoteExams&&visibleExamLimit+12>exams.length)void loadRemotePage(authUid,false);
  },[authUid,hasMoreRemoteExams,loadRemotePage,visibleExamLimit,exams.length]);

  const deleteMultipleExams=useCallback(async(ids:string[])=>{
    if(!authUid||accountRef.current!==authUid)throw new Error('Cần đăng nhập Google.');
    const uid=authUid,targetIds=[...new Set(ids.filter(Boolean))];
    const next=await mutateExamDeviceState(uid,state=>({...state,exams:state.exams.filter(e=>!targetIds.includes(e.id)),deleted:[...new Set([...state.deleted,...targetIds])],forceOverwrite:state.forceOverwrite.filter(id=>!targetIds.includes(id))}));
    applyDeviceState(uid,next);setCloudSyncStatus('unsynced');scheduleSync();return {deletedIds:targetIds,failedIds:[]};
  },[authUid,applyDeviceState,scheduleSync]);
  const deleteExam=useCallback(async(id:string)=>{await deleteMultipleExams([id]);},[deleteMultipleExams]);

  // Requirement IV.10: Allocate monotonic exam sequence number (1, 2, 3...) that never decreases even when exams are deleted.
  const guestSequence=React.useRef(0);
  const allocateNextExamNumber = useCallback(async (): Promise<number> => {
    if(guestOwner&&!authUid)return ++guestSequence.current;
    const maxInMemory = exams.reduce((maxAcc, ex) => {
      const explicitSeq = Number(ex.examSequenceNumber) || 0;
      const titleMatch = (ex.title || '').match(/Đề số\s*(\d+)/i);
      const parsedFromTitle = titleMatch ? parseInt(titleMatch[1], 10) : 0;
      return Math.max(maxAcc, explicitSeq, parsedFromTitle);
    }, 0);
    return allocateNextExamSequenceNumber(authUid || userId, maxInMemory);
  }, [exams, authUid, userId, guestOwner]);

  const togglePinExam = useCallback(async(id:string)=>{
    const target=exams.find(e=>e.id===id);if(!target)return;
    const wasCurrent=currentExam?.id===id;
    await saveExam({...target,isPinned:!target.isPinned},{skipSnapshot:true});
    if(!wasCurrent)setCurrentExam(currentExam);
  },[exams,currentExam,saveExam]);

  const duplicateExam = useCallback(
    async (id: string): Promise<MathExam | null> => {
      const target = exams.find((e) => e.id === id);
      if (!target) return null;

      const nowIso = new Date().toISOString();
      const copy: MathExam = {
        ...JSON.parse(JSON.stringify(target)),
        id: `exam-${Date.now()}`,
        userId,
        title: `${target.title} (Bản sao)`,
        isPinned: false,
        workflowStatus: 'Đề nháp',
        createdAt: nowIso,
        updatedAt: nowIso
      };

      await saveExam(copy);
      return copy;
    },
    [exams, userId, saveExam]
  );

  const loadSampleReferenceExams = useCallback(async () => {
    const sample1: MathExam = {
      ...createSampleExamHK1(userId),
      id: `sample-hk1-${Date.now()}`,
      isSampleData: true,
      workflowStatus: 'Dữ liệu mẫu'
    };
    const sample2: MathExam = {
      ...createSampleExamHK2(userId),
      id: `sample-hk2-${Date.now() + 1}`,
      isSampleData: true,
      workflowStatus: 'Dữ liệu mẫu'
    };
    await saveExam(sample1);
    await saveExam(sample2);
  }, [userId, saveExam]);

  const openExamDetailTab = useCallback((tab: ExamDetailTab, exam?: MathExam) => {
    if(accountRef.current!==userId||exam?.userId&&exam.userId!==userId)return;
    if (exam) {
      setCurrentExam(exam);
    }
    setActiveDetailTab(tab);
    setActiveView('detail');
    setIsSidebarCollapsed(true);
  }, [setIsSidebarCollapsed,userId]);

  const [showGuestNewExamModal, setShowGuestNewExamModal] = useState(false);
  const [hasActiveGuestDraft, setHasActiveGuestDraft] = useState(false);

  const downloadCurrentExamForGuest = useCallback(async () => {
    if (!currentExam || !currentExam.questions?.length) return;
    try {
      const { generateExamDocxBytesAsync } = await import('@/lib/docx-export');
      const docxBytes = await generateExamDocxBytesAsync(currentExam, 'student_exam', {
        examFont: 'Times New Roman',
        examFontSize: 13,
        exportApprovalMode: 'draft'
      });
      const blob = new Blob([docxBytes as unknown as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(currentExam.title || 'De_kiem_tra').replace(/[\/\\?%*:|"<>]/g, '_')}_hoc_sinh.docx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Failed to download guest exam:', e);
    }
  }, [currentExam]);

  const confirmAndStartNewExam = useCallback(() => {
    setShowGuestNewExamModal(false);
    setHasActiveGuestDraft(false);
    if (guestOwner) {
      guestDraftPending.current = false;
      void clearGuestDraft(guestOwner).catch(() => {});
    }
    setCurrentExam(null);
    setPendingInitialPrompt(null);
    setNewSessionCounter((c) => c + 1);
    setActiveView('chat');
  }, [guestOwner]);

  const startNewCreation = useCallback((initialPrompt?: string) => {
    const guestHasSession = Boolean(
      guestOwner &&
        (hasActiveGuestDraft ||
          (currentExam?.questions && currentExam.questions.length > 0) ||
          (currentExam?.matrix && currentExam.matrix.length > 0) ||
          (currentExam?.conversationHistory && currentExam.conversationHistory.length > 1))
    );
    if (guestHasSession) {
      setShowGuestNewExamModal(true);
      return;
    }
    if (guestOwner) {
      guestDraftPending.current = false;
      void clearGuestDraft(guestOwner).catch(() => {});
    }
    setHasActiveGuestDraft(false);
    setCurrentExam(null);
    setPendingInitialPrompt(initialPrompt || null);
    setNewSessionCounter((c) => c + 1);
    setActiveView('chat');
  }, [guestOwner, currentExam, hasActiveGuestDraft]);

  const createNewExamSession = useCallback(() => {
    startNewCreation();
  }, [startNewCreation]);

  const clearPendingInitialPrompt = useCallback(() => {
    setPendingInitialPrompt(null);
  }, []);

  const filteredExams = useMemo(() => {
    const qNorm = normalizeVietnameseText(searchQuery);

    return exams
      .filter((exam) => {
        if (semesterFilter !== 'ALL' && exam.semester !== semesterFilter) return false;
        if (pinnedOnly && !exam.isPinned) return false;
        if (timeFilter !== 'all') {
          const dateToCheck = sortBy === 'updatedAt' ? exam.updatedAt : exam.createdAt;
          if (!matchesCalendarTimeRange(dateToCheck, timeFilter)) return false;
        }
        if (qNorm) {
          const searchable = normalizeVietnameseText(
            `${exam.title} ${exam.learningScope || ''} ${exam.schoolName || ''} ${exam.className || ''} ${
              exam.semester
            } ${(exam.questions || []).map((q) => q.content).join(' ')}`
          );
          if (!searchable.includes(qNorm)) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        const aTime = new Date(sortBy === 'updatedAt' ? a.updatedAt : a.createdAt).getTime();
        const bTime = new Date(sortBy === 'updatedAt' ? b.updatedAt : b.createdAt).getTime();
        return bTime - aTime;
      });
  }, [exams, semesterFilter, pinnedOnly, timeFilter, searchQuery, sortBy]);

  const hasMoreExams = filteredExams.length > visibleExamLimit || hasMoreRemoteExams;

  return (
    <ExamContext.Provider
      value={{
        exams: filteredExams,
        allExams: exams,
        currentExam,
        activeExam: currentExam,
        setCurrentExam: selectCurrentExam,
        setActiveExam: selectCurrentExam,
        saveExam,
        deleteExam,
        deleteMultipleExams,
        allocateNextExamNumber,
        togglePinExam,
        duplicateExam,
        loadSampleReferenceExams,
        loadSampleExams: loadSampleReferenceExams,
        searchQuery,
        setSearchQuery,
        semesterFilter,
        setSemesterFilter,
        timeFilter,
        setTimeFilter,
        pinnedOnly,
        setPinnedOnly,
        sortBy,
        setSortBy,
        activeView,
        setActiveView,
        activeDetailTab,
        setActiveDetailTab,
        openExamDetailTab,
        startNewCreation,
        createNewExamSession,
        showGuestNewExamModal,
        setShowGuestNewExamModal,
        hasActiveGuestDraft,
        setHasActiveGuestDraft,
        downloadCurrentExamForGuest,
        confirmAndStartNewExam,
        pendingInitialPrompt,
        clearPendingInitialPrompt,
        newSessionCounter,
        isLoadingExams,
        cloudSyncStatus,
        guestDraftAvailable, guestDraftStatus, guestDraftError, restoreGuestDraft, discardGuestDraft,
        retrySyncExams,
        isSidebarCollapsed,
        isMobileDrawerOpen,
        toggleSidebar,
        closeMobileSidebar,
        visibleExamLimit,
        hasMoreExams,
        loadMoreExams,
        conflictState,
        resolveExamConflict,
        restoreExamVersion,
        isHeaderHidden,
        setIsHeaderHidden,
        isAnyModalOpen,
        setIsAnyModalOpen,
        isAiPanelOpen,
        setIsAiPanelOpen,
        activeExamCode,
        setActiveExamCode,
        canUndo,
        setCanUndo,
        canRedo,
        setCanRedo,
        triggerUndo,
        setTriggerUndoHandler,
        triggerRedo,
        setTriggerRedoHandler,
        triggerExport,
        setTriggerExportHandler
      }}
    >
      {children}
    </ExamContext.Provider>
  );
}

export function useExams() {
  const ctx = useContext(ExamContext);
  if (!ctx) throw new Error('useExams must be used within ExamProvider');
  return ctx;
}

export function useExam() {
  return useExams();
}
