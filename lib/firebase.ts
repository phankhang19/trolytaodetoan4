import { mergeV6UsageHistory } from './v6-history';
import { clientFirestoreBudget, cloudOperation } from './firestore-budget';
import { readAccountLocal, updateAccountLocal, writeAccountLocal } from './account-local-store';
import { apiFetch } from './api-url';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  doc,
  getDoc as sdkGetDoc,
  setDoc as sdkSetDoc,
  deleteDoc as sdkDeleteDoc,
  collection,
  query,
  where,
  limit,
  startAfter,
  orderBy,
  documentId,
  getDocs as sdkGetDocs,
  getDocsFromServer as sdkGetDocsFromServer,
  getDocFromServer as sdkGetDocFromServer,
  runTransaction as sdkRunTransaction,
  QueryDocumentSnapshot,
  DocumentData
} from 'firebase/firestore';
import {
  getStorage,
  ref as storageRef,
  uploadString,
  getDownloadURL
} from 'firebase/storage';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  User
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import {
  MathExam,
  TeacherProfile,
  CommunityExamItem,
  CommunityComment,
  MatrixRow,
  ExamVersionSnapshot,
  PersonalQuestionBankItem,
  QuestionItem,
  ExamConflictDiffItem
} from './types';

// Keep the original Firebase SDK signatures, but never retry while the budget is paused.
const getDoc = ((...args: Parameters<typeof sdkGetDoc>) => cloudOperation(() => sdkGetDoc(...args))) as typeof sdkGetDoc;
const getDocs = ((...args: Parameters<typeof sdkGetDocs>) => cloudOperation(() => sdkGetDocs(...args))) as typeof sdkGetDocs;
const getDocsFromServer = ((...args: Parameters<typeof sdkGetDocsFromServer>) => cloudOperation(() => sdkGetDocsFromServer(...args))) as typeof sdkGetDocsFromServer;
const getDocFromServer = ((...args: Parameters<typeof sdkGetDocFromServer>) => cloudOperation(() => sdkGetDocFromServer(...args))) as typeof sdkGetDocFromServer;
const setDoc = ((...args: unknown[]) => cloudOperation(() => (sdkSetDoc as (...a: unknown[]) => Promise<void>)(...args))) as typeof sdkSetDoc;
const deleteDoc = ((...args: Parameters<typeof sdkDeleteDoc>) => cloudOperation(() => sdkDeleteDoc(...args))) as typeof sdkDeleteDoc;
const runTransaction = ((...args: Parameters<typeof sdkRunTransaction>) => cloudOperation(() => sdkRunTransaction(...args), 3500)) as typeof sdkRunTransaction;

// Initialize Firebase
export const isFirebaseConfigured = Boolean(
  firebaseConfig?.apiKey && firebaseConfig?.projectId
);
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const storage = getStorage(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: boolean | string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  // Logs must not include the user's email, UID, document ID or raw server payload.
  const code=String((error as {code?:unknown})?.code||'unknown');
  const message = error instanceof Error ? error.message : String(error);
  console.warn('Firestore operation deferred/failed:',operationType,code.replace(/[^a-zA-Z0-9_\/-]/g,''));
  throw Object.assign(new Error(message),{code});
}

// Test connection on startup as required by skill
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore client is currently offline.');
    }
    return false;
  }
}

// ============================================================================
// SERVER-SIDE MATRIX APPROVAL STORAGE (Item 1)
// ============================================================================
export interface StoredApprovedMatrixRecord {
  examId: string;
  userId: string;
  approvedMatrix: MatrixRow[];
  approvedMatrixVersion: number;
  approvedMatrixHash: string;
  approvedAt: string;
  approvedByUid: string;
}

/**
 * Removes undefined fields from objects before saving to Firestore, preventing:
 * "Function setDoc() called with invalid data. Unsupported field value: undefined"
 */
export function sanitizeForFirestore<T>(data: T): T {
  if (data === undefined || data === null) {
    return data;
  }
  return JSON.parse(JSON.stringify(data));
}

export async function saveApprovedMatrixToFirestore(record: StoredApprovedMatrixRecord): Promise<void> {
  assertAccount(record.userId);
  if(record.approvedByUid!==record.userId)throw new Error('Tài khoản duyệt ma trận không hợp lệ.');
  await updateAccountLocal<Record<string,StoredApprovedMatrixRecord>>(record.userId,'pending-approvals',prev=>({...prev,[record.examId]:record}));
  void flushPersonalCloudWrites(record.userId);
}

export async function getApprovedMatrixFromFirestore(
  examId: string
): Promise<StoredApprovedMatrixRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'approved_matrices', examId));
    if (!snap.exists()) return null;
    return snap.data() as StoredApprovedMatrixRecord;
  } catch (err) {
    console.warn('Could not read approved_matrices:', err);
    return null;
  }
}

// ============================================================================
// FIREBASE STORAGE IMAGE UPLOAD & ASSET METADATA (Item 18)
// ============================================================================
function getUnsyncedImageLocalKey(examId: string, questionId: string): string {
  return `mascos_unsynced_image_${examId}_${questionId}`;
}

export async function uploadQuestionImageToFirebaseStorage(params: {
  examId: string;
  questionId: string;
  userId: string;
  dataUrl: string;
}): Promise<{
  synced: boolean;
  assetId: string;
  downloadUrl?: string;
  storagePath?: string;
  error?: string;
}> {
  const { examId, questionId, userId, dataUrl } = params;
  const assetId = `asset_${examId}_${questionId}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  const objectPath = `exam_images/${userId}/${examId}/${assetId}.png`;

  try {
    clientFirestoreBudget.assertAvailable();
    const sRef = storageRef(storage, objectPath);
    await cloudOperation(() => uploadString(sRef, dataUrl, 'data_url'), 5000);
    const downloadUrl = await cloudOperation(() => getDownloadURL(sRef));

    // Save lightweight metadata in Firestore /exam_assets/{assetId} (never Base64!)
    const cleanAssetPayload = sanitizeForFirestore({
      assetId,
      examId,
      questionId,
      userId,
      storagePath: objectPath,
      downloadUrl: downloadUrl || '',
      syncedToStorage: true,
      updatedAt: new Date().toISOString()
    });
    await setDoc(doc(db, 'exam_assets', assetId), cleanAssetPayload);

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(getUnsyncedImageLocalKey(examId, questionId));
      } catch {
        // ignore storage cleanup errors
      }
    }

    return {
      synced: true,
      assetId,
      downloadUrl,
      storagePath: objectPath
    };
  } catch (storageErr) {
    console.warn('Firebase Storage upload failed, keeping unsynced state for retry:', storageErr);
    // Cache locally so the teacher never loses the image on screen and can retry syncing
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(getUnsyncedImageLocalKey(examId, questionId), dataUrl);
      } catch {
        // ignore quota errors
      }
    }
    try {
      const cleanFallbackAsset = sanitizeForFirestore({
        assetId,
        examId,
        questionId,
        userId,
        storagePath: objectPath,
        syncedToStorage: false,
        updatedAt: new Date().toISOString()
      });
      await setDoc(doc(db, 'exam_assets', assetId), cleanFallbackAsset);
    } catch {
      // ignore metadata write warning
    }
    return {
      synced: false,
      assetId,
      storagePath: objectPath,
      error: storageErr instanceof Error ? storageErr.message : 'Chưa thể tải ảnh lên Firebase Storage.'
    };
  }
}

async function offloadQuestionBase64Assets(
  examId: string,
  userId: string,
  questions: QuestionItem[]
): Promise<QuestionItem[]> {
  if (!auth.currentUser || auth.currentUser.uid !== userId) {
    return questions;
  }
  const result: QuestionItem[] = [];
  for (const q of questions) {
    if (q.customImageUrl && q.customImageUrl.startsWith('data:image/')) {
      const uploadRes = await uploadQuestionImageToFirebaseStorage({
        examId,
        questionId: q.id,
        userId,
        dataUrl: q.customImageUrl
      });

      if (uploadRes.synced && uploadRes.downloadUrl) {
        result.push({
          ...q,
          customImageAssetId: uploadRes.assetId,
          customImageStoragePath: uploadRes.storagePath,
          customImageUrl: uploadRes.downloadUrl,
          imageSyncPending: false
        });
      } else {
        // Item 18: Never store huge Base64 in Firestore; mark imageSyncPending = true and reference local cache
        result.push({
          ...q,
          customImageAssetId: uploadRes.assetId,
          customImageStoragePath: uploadRes.storagePath,
          customImageUrl: `__UNSYNCED_IMAGE__:${uploadRes.assetId}`,
          imageSyncPending: true
        });
      }
      continue;
    }
    result.push(q);
  }
  return result;
}

export async function rehydrateExamAssetsFromFirestore(exam: MathExam): Promise<MathExam> {
  if (!exam?.questions) return exam;
  let changed = false;
  const hydratedQuestions: QuestionItem[] = [];

  for (const q of exam.questions) {
    if (q.customImageUrl?.startsWith('__UNSYNCED_IMAGE__:') || q.imageSyncPending) {
      let localDataUrl: string | null = null;
      if (typeof window !== 'undefined') {
        try {
          localDataUrl = window.localStorage.getItem(getUnsyncedImageLocalKey(exam.id, q.id));
        } catch {
          localDataUrl = null;
        }
      }
      changed = true;
      hydratedQuestions.push({
        ...q,
        customImageUrl:
          localDataUrl ||
          (q.customImageUrl?.startsWith('data:image/') || q.customImageUrl?.startsWith('http')
            ? q.customImageUrl
            : undefined),
        imageSyncPending: true
      });
      continue;
    }

    const refMatch =
      q.customImageUrl?.startsWith('__ASSET_REF__:')
        ? q.customImageUrl.replace('__ASSET_REF__:', '')
        : q.customImageAssetId && !q.customImageUrl
          ? q.customImageAssetId
          : null;

    if (refMatch) {
      try {
        const snap = await getDoc(doc(db, 'exam_assets', refMatch));
        if (snap.exists()) {
          const data = snap.data() as {
            downloadUrl?: string;
            dataUrl?: string;
            storagePath?: string;
            syncedToStorage?: boolean;
          };
          const resolvedUrl = data.downloadUrl || data.dataUrl;
          if (resolvedUrl) {
            changed = true;
            hydratedQuestions.push({
              ...q,
              customImageAssetId: refMatch,
              customImageStoragePath: data.storagePath || q.customImageStoragePath,
              customImageUrl: resolvedUrl,
              imageSyncPending: data.syncedToStorage === false
            });
            continue;
          }
        }
        changed = true;
        hydratedQuestions.push({
          ...q,
          customImageUrl: q.customImageUrl
        });
      } catch (err) {
        console.warn('Failed to rehydrate image asset:', refMatch, err);
        changed = true;
        hydratedQuestions.push({
          ...q,
          customImageUrl: q.customImageUrl
        });
      }
    } else {
      hydratedQuestions.push(q);
    }
  }

  return changed ? { ...exam, questions: hydratedQuestions } : exam;
}

export const rehydrateExamAssetsIfNeeded = rehydrateExamAssetsFromFirestore;

export async function saveExamVersionSnapshotToSubcollection(
  examId: string,
  snapshot: ExamVersionSnapshot,
  ownerUid?: string
): Promise<ExamVersionSnapshot> {
  const versionId = (snapshot.versionId || `v_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
  try {
    const resolvedUid = ownerUid || auth.currentUser?.uid;
    assertAccount(resolvedUid||'');
    const cleanVersionPayload = sanitizeForFirestore({
      ...snapshot,
      versionId,
      ...(resolvedUid ? { userId: resolvedUid } : {}),
      storedInSubcollection: true
    });
    await setDoc(doc(db, 'exams', examId, 'versions', versionId), cleanVersionPayload);
    return {
      versionId,
      savedAt: snapshot.savedAt,
      createdAt: snapshot.createdAt,
      label: snapshot.label,
      reason: snapshot.reason,
      workflowStatus: snapshot.workflowStatus,
      questionsCount: snapshot.questionsCount ?? snapshot.questions?.length ?? 0,
      totalQuestions: snapshot.totalQuestions ?? snapshot.questions?.length ?? 0,
      totalPoints: snapshot.totalPoints || 10,
      storedInSubcollection: true
    };
  } catch (err) {
    console.warn('Subcollection version save warning, keeping inline:', err);
    return snapshot;
  }
}

export async function loadExamVersionSnapshotFromFirestore(
  examId: string,
  versionId: string
): Promise<ExamVersionSnapshot | null> {
  try {
    const cleanId = versionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const snap = await getDoc(doc(db, 'exams', examId, 'versions', cleanId));
    if (!snap.exists()) return null;
    return snap.data() as ExamVersionSnapshot;
  } catch (err) {
    console.warn('Could not load version snapshot from subcollection:', err);
    return null;
  }
}

export const loadExamVersionSnapshotFromSubcollection = loadExamVersionSnapshotFromFirestore;

// ============================================================================
// EXAM OPERATIONS WITH SESSION-BASED CONFLICT DETECTION, SEQUENCE COUNTER & BATCH DELETE
// (Requirements IV.9, IV.10, VII.15)
// ============================================================================

export const CLIENT_SESSION_ID: string = (() => {
  if (typeof window !== 'undefined') {
    try {
      const key = 'mascos_client_session_id';
      const existing = window.sessionStorage.getItem(key);
      if (existing) return existing;
      const fresh = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      window.sessionStorage.setItem(key, fresh);
      return fresh;
    } catch {
      // ignore sessionStorage errors
    }
  }
  return `sess_srv_${Date.now().toString(36)}`;
})();

const examSaveQueueMap = new Map<string, Promise<unknown>>();
const localKnownServerVersionMap = new Map<string, number>();

export function computeExamConflictDiffs(
  localExam: MathExam,
  remoteExam: MathExam
): ExamConflictDiffItem[] {
  const diffs: ExamConflictDiffItem[] = [];

  if ((localExam.title || '').trim() !== (remoteExam.title || '').trim()) {
    diffs.push({
      section: 'title',
      label: 'Tên đề kiểm tra',
      localSummary: localExam.title || '(Trống)',
      remoteSummary: remoteExam.title || '(Trống)'
    });
  }

  const localScope = `${localExam.semester} - ${localExam.examType} (${localExam.durationMinutes} phút)`;
  const remoteScope = `${remoteExam.semester} - ${remoteExam.examType} (${remoteExam.durationMinutes} phút)`;
  if (localScope !== remoteScope) {
    diffs.push({
      section: 'config',
      label: 'Cấu hình đề kiểm tra',
      localSummary: localScope,
      remoteSummary: remoteScope
    });
  }

  const localSlotsCount = localExam.matrixSpecificationTable?.length || localExam.questions?.length || 0;
  const remoteSlotsCount = remoteExam.matrixSpecificationTable?.length || remoteExam.questions?.length || 0;
  if (localSlotsCount !== remoteSlotsCount) {
    diffs.push({
      section: 'matrix',
      label: 'Cấu trúc bảng đặc tả / Số câu',
      localSummary: `${localSlotsCount} câu hỏi`,
      remoteSummary: `${remoteSlotsCount} câu hỏi`
    });
  }

  const localQuestions = localExam.questions || [];
  const remoteQuestions = remoteExam.questions || [];
  const maxLen = Math.max(localQuestions.length, remoteQuestions.length);
  const changedOrders: number[] = [];
  for (let i = 0; i < maxLen; i++) {
    const lq = localQuestions[i];
    const rq = remoteQuestions[i];
    if (!lq || !rq) {
      changedOrders.push(i + 1);
      continue;
    }
    if (
      (lq.content || '').trim() !== (rq.content || '').trim() ||
      lq.score !== rq.score ||
      lq.level !== rq.level ||
      lq.correctOption !== rq.correctOption
    ) {
      changedOrders.push(lq.order || i + 1);
    }
  }

  if (changedOrders.length > 0) {
    diffs.push({
      section: 'question',
      label: `Nội dung câu hỏi (${changedOrders.map((o) => `Câu ${o}`).join(', ')})`,
      localSummary: `Phiên bản trên máy này đã chỉnh sửa ${changedOrders.length} câu (${changedOrders.map((o) => `Câu ${o}`).join(', ')})`,
      remoteSummary: `Phiên bản trên thiết bị khác có nội dung khác ở ${changedOrders.map((o) => `Câu ${o}`).join(', ')}`
    });
  }

  const localGradingSig = JSON.stringify(
    (localExam.gradingGuide || []).map((g) => `${g.questionOrder}:${g.answerSummary}:${g.score}`)
  );
  const remoteGradingSig = JSON.stringify(
    (remoteExam.gradingGuide || []).map((g) => `${g.questionOrder}:${g.answerSummary}:${g.score}`)
  );
  if (localGradingSig !== remoteGradingSig && changedOrders.length === 0) {
    diffs.push({
      section: 'grading',
      label: 'Đáp án & Hướng dẫn chấm',
      localSummary: 'Đã cập nhật lời giải / biểu điểm trên máy này',
      remoteSummary: 'Đã cập nhật lời giải / biểu điểm trên thiết bị khác'
    });
  }

  return diffs;
}

export async function saveExamToFirestore(
  exam: MathExam,
  options?: {
    lastKnownUpdatedAt?: string;
    baseServerVersion?: number;
    forceOverwrite?: boolean;
  }
): Promise<{
  savedUpdatedAt: string;
  serverVersion?: number;
  conflictDetected?: boolean;
  remoteExam?: MathExam;
  conflictDiffs?: ExamConflictDiffItem[];
  hasUnsyncedImages?: boolean;
}> {
  const queueKey = `${exam.userId}:${exam.id}`;
  const previousTask = examSaveQueueMap.get(queueKey) || Promise.resolve();
  const currentTask = previousTask
    .catch(() => undefined)
    .then(async () => {
      const path = `exams/${exam.id}`;
      try {
        clientFirestoreBudget.assertAvailable();
        const examDoc = doc(db, 'exams', exam.id);
        const nowIso = new Date().toISOString();
        const effectiveUid = exam.userId;
        assertAccount(effectiveUid);
        const safeTitle = (exam.title || 'Đề kiểm tra Toán 4').slice(0, 250);

        // Offload Base64 images to Firebase Storage + /exam_assets (Item 18)
        const lightweightQuestions = await offloadQuestionBase64Assets(
          exam.id,
          effectiveUid,
          exam.questions || []
        );
        const hasUnsyncedImages = lightweightQuestions.some((q) => Boolean(q.imageSyncPending));
        clientFirestoreBudget.assertAvailable();

        // Offload full version payloads to /exams/{examId}/versions/{versionId}
        const lightweightVersions: ExamVersionSnapshot[] = [];
        for (const ver of exam.versionHistory || []) {
          if (ver.questions && ver.questions.length > 0 && !ver.storedInSubcollection) {
            clientFirestoreBudget.assertAvailable();
            const marker=`version-synced:${exam.id}:${ver.versionId}`;
            const alreadyStored=await readAccountLocal<ExamVersionSnapshot>(effectiveUid,marker);
            const meta=alreadyStored||await saveExamVersionSnapshotToSubcollection(exam.id,ver,effectiveUid);
            if(meta.storedInSubcollection&&!alreadyStored)await writeAccountLocal(effectiveUid,marker,meta);
            lightweightVersions.push(meta);
          } else {
            lightweightVersions.push(ver);
          }
        }

        const clientBaseVersion = Math.max(
          Number(options?.baseServerVersion ?? exam.serverVersion ?? 0),
          localKnownServerVersionMap.get(exam.id) ?? 0
        );

        assertAccount(effectiveUid);
        const txResult = await runTransaction(db, async (transaction) => {
          assertAccount(effectiveUid);
          const remoteSnap = await transaction.get(examDoc);
          let remoteVersion = 0;
          let remoteUsageHistory: MathExam['v6UsageHistory'];

          if (remoteSnap.exists()) {
            const remoteData = remoteSnap.data() as MathExam;
            if(remoteData.userId!==effectiveUid)throw new Error('Đề không thuộc tài khoản đang đồng bộ.');
            remoteVersion = Number(remoteData.serverVersion || 0);
            remoteUsageHistory = remoteData.v6UsageHistory;
            const remoteSessionId = remoteData.lastUpdatedBySessionId;

            // Requirement IV.9: NEVER trigger a conflict if the last writer was the same browser session,
            // or if only timestamps changed, or if no actual content fields differ.
            const isDifferentDeviceSession = Boolean(
              remoteSessionId && remoteSessionId !== CLIENT_SESSION_ID
            );
            const hasNewerServerVersion =
              clientBaseVersion > 0 && remoteVersion > clientBaseVersion;
            const hasDifferentSignature = Boolean(
              remoteData.contentSignature &&
                exam.contentSignature &&
                remoteData.contentSignature !== exam.contentSignature
            );

            if (
              !options?.forceOverwrite &&
              isDifferentDeviceSession &&
              hasNewerServerVersion &&
              hasDifferentSignature
            ) {
              const conflictDiffs = computeExamConflictDiffs(exam, remoteData);
              if (conflictDiffs.length > 0) {
                return {
                  conflictDetected: true,
                  remoteExam: {
                    ...remoteData,
                    conflictDiffs
                  },
                  conflictDiffs,
                  savedUpdatedAt: remoteData.updatedAt || nowIso,
                  serverVersion: remoteVersion,
                  hasUnsyncedImages
                };
              }
            }
          }

          const nextServerVersion = Math.max(remoteVersion, clientBaseVersion) + 1;
          const payloadToWrite: MathExam = JSON.parse(
            JSON.stringify({
              ...exam,
              v6UsageHistory:mergeV6UsageHistory(remoteUsageHistory,exam.v6UsageHistory),
              userId: effectiveUid,
              title: safeTitle,
              questions: lightweightQuestions,
              versionHistory: lightweightVersions,
              updatedAt: nowIso,
              serverVersion: nextServerVersion,
              lastUpdatedBySessionId: CLIENT_SESSION_ID
            })
          );

          assertAccount(effectiveUid);
          transaction.set(examDoc, payloadToWrite, { merge: true });
          return {
            conflictDetected: false,
            savedUpdatedAt: nowIso,
            serverVersion: nextServerVersion,
            hasUnsyncedImages
          };
        });

        if (!txResult.conflictDetected && typeof txResult.serverVersion === 'number') {
          localKnownServerVersionMap.set(exam.id, txResult.serverVersion);
        }

        return txResult;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    });

  examSaveQueueMap.set(queueKey, currentTask);
  void currentTask.finally(()=>{if(examSaveQueueMap.get(queueKey)===currentTask)examSaveQueueMap.delete(queueKey);}).catch(()=>undefined);
  return currentTask;
}

/**
 * Allocates a strictly monotonic exam sequence number (1, 2, 3...) for a teacher (Requirement IV.10).
 * Persists across devices in Firestore (/users/{userId}.lastExamSequenceNumber) and in localStorage.
 * Deleting an exam never decrements this counter, preventing duplicate exam numbers.
 */
export async function allocateNextExamSequenceNumber(userId: string, existingMaxSeq = 0): Promise<number> {
  assertAccount(userId);
  let legacy=0;
  try{legacy=Number(localStorage.getItem(`mascos_exam_seq_hwm_${userId}`)||0)||0;}catch{}
  const profile=await readAccountLocal<ProfileState>(userId,'profile');
  const number=await updateAccountLocal<number>(userId,'exam-sequence',previous=>Math.max(previous||0,legacy,existingMaxSeq,Number(profile?.profile.lastExamSequenceNumber||0))+1);
  if(profile)await updateAccountLocal<ProfileState>(userId,'profile',current=>({...current||profile,profile:{...(current||profile).profile,lastExamSequenceNumber:Math.max(number,Number((current||profile).profile.lastExamSequenceNumber||0))},pending:true}));
  return number;
}

export async function getExamFromFirestore(examId: string): Promise<MathExam | null> {
  const path = `exams/${examId}`;
  try {
    const examDoc = doc(db, 'exams', examId);
    const snap = await getDoc(examDoc);
    if (!snap.exists()) return null;
    const raw = snap.data() as MathExam;
    if (typeof raw.serverVersion === 'number') {
      localKnownServerVersionMap.set(examId, raw.serverVersion);
    }
    return await rehydrateExamAssetsFromFirestore(raw);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function getUserExamsFromFirestore(
  userId: string,
  maxItems?: number
): Promise<MathExam[]> {
  const path = 'exams';
  try {
    const PAGE_SIZE = 500;
    const exams: MathExam[] = [];
    let lastDoc: QueryDocumentSnapshot<DocumentData, DocumentData> | null = null;

    // Paginate through all pages using cursor startAfter so there is no 1,000-record limit (Item 6)
    while (true) {
      const snap: Awaited<ReturnType<typeof getDocs<DocumentData, DocumentData>>> = await getDocs(
        lastDoc
          ? query(
              collection(db, 'exams'),
              where('userId', '==', userId),
              startAfter(lastDoc),
              limit(PAGE_SIZE)
            )
          : query(
              collection(db, 'exams'),
              where('userId', '==', userId),
              limit(PAGE_SIZE)
            )
      );
      for (const d of snap.docs) {
        const raw = d.data() as MathExam;
        if (typeof raw.serverVersion === 'number') {
          localKnownServerVersionMap.set(raw.id, raw.serverVersion);
        }
        const hydrated = await rehydrateExamAssetsFromFirestore(raw);
        exams.push(hydrated);
      }
      if (snap.docs.length < PAGE_SIZE) {
        break;
      }
      if (typeof maxItems === 'number' && maxItems > 0 && exams.length >= maxItems) {
        break;
      }
      lastDoc = snap.docs[snap.docs.length - 1];
    }

    exams.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return typeof maxItems === 'number' && maxItems > 0 ? exams.slice(0, maxItems) : exams;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function deleteExamFromFirestore(examId: string): Promise<void> {
  const path = `exams/${examId}`;
  try {
    await deleteDoc(doc(db, 'exams', examId));
    localKnownServerVersionMap.delete(examId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Deletes multiple exams selected by the teacher in "Thư viện của tôi" (Requirement VII.15).
 * Returns the exact list of deleted IDs and any failed IDs so undeleted items remain intact.
 */
export async function deleteMultipleExamsFromFirestore(examIds: string[]): Promise<{
  deletedIds: string[];
  failedIds: string[];
  error?: string;
}> {
  const uniqueIds = Array.from(new Set(examIds.filter(Boolean)));
  const deletedIds: string[] = [];
  const failedIds: string[] = [];
  let lastErrorMsg: string | undefined;

  for (const id of uniqueIds) {
    try {
      await deleteDoc(doc(db, 'exams', id));
      localKnownServerVersionMap.delete(id);
      deletedIds.push(id);
    } catch (err) {
      failedIds.push(id);
      lastErrorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    deletedIds,
    failedIds,
    ...(lastErrorMsg ? { error: lastErrorMsg } : {})
  };
}

// ============================================================================
// SEPARATED PERSONAL QUESTION BANK COLLECTION (Item 19 & Item 6 Pagination)
// ============================================================================
// Personal bank is independent of profile loading and default V6. Cache only
// this teacher's records. New document IDs are stable across retries/devices.
type BankState = { items: PersonalQuestionBankItem[]; pending: Record<string, PersonalQuestionBankItem>; deleted?: string[]; deletedKeys?: string[]; cursor?: string; complete?: boolean; refreshedAt?: number };
const emptyBank = (): BankState => ({items: [], pending: {}});
function assertAccount(uid: string): void {
  if (!uid || auth.currentUser?.uid !== uid) throw new Error('Tài khoản Google không khớp dữ liệu đang thao tác.');
}
function bankContentKey(item: PersonalQuestionBankItem): string {
  const q = item.question;
  return JSON.stringify([q?.content?.normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase(), q?.type, q?.options, q?.trueFalseItems, q?.matchingPairs, q?.fillBlankItems, q?.verticalExpressions, q?.subItems, q?.diagramSvg || q?.svgDiagram?.svgMarkup]);
}
async function bankDocumentId(uid: string, item: PersonalQuestionBankItem): Promise<string> {
  const bytes = new TextEncoder().encode(uid + '\n' + bankContentKey(item));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return 'qb_' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
}
function mergeBankItems(a: PersonalQuestionBankItem[], b: PersonalQuestionBankItem[]): PersonalQuestionBankItem[] {
  const byContent = new Map<string, PersonalQuestionBankItem>();
  for (const item of [...a,...b]) if (item?.question?.content?.trim()) byContent.set(bankContentKey(item),item);
  return [...byContent.values()].sort((x,y)=>String(y.importedAt||y.savedAt||'').localeCompare(String(x.importedAt||x.savedAt||'')));
}
export async function readPersonalQuestionBankLocal(uid: string): Promise<PersonalQuestionBankItem[]> {
  assertAccount(uid);
  return (await readAccountLocal<BankState>(uid,'personal-bank'))?.items || [];
}
/** Explicitly load only one page; no bank reads on sign-in, profile save or import. */
export async function loadPersonalQuestionBankPage(uid: string, restart = false): Promise<{items: PersonalQuestionBankItem[]; hasMore: boolean; syncPending: boolean}> {
  assertAccount(uid);
  const previous = await readAccountLocal<BankState>(uid,'personal-bank') || emptyBank();
  if (!restart && previous.complete && Date.now()-(previous.refreshedAt||0)<15*60_000) return {items:previous.items,hasMore:false,syncPending:Object.keys(previous.pending).length>0||Boolean(previous.deleted?.length)};
  try {
    const cursor = restart || previous.complete ? undefined : previous.cursor;
    const constraints = [where('userId','==',uid),orderBy(documentId()), ...(cursor?[startAfter(cursor)]:[]),limit(100)];
    const snap = await getDocsFromServer(query(collection(db,'question_bank'),...constraints));
    assertAccount(uid);
    const incoming = snap.docs.map(d=>({...d.data(),id:d.id} as PersonalQuestionBankItem)).filter(x=>x.userId===uid);
    const next = await updateAccountLocal<BankState>(uid,'personal-bank',old=>({...(old||emptyBank()),items:mergeBankItems(incoming.filter(x=>!old?.deleted?.includes(x.id)&&!old?.deletedKeys?.includes(bankContentKey(x))),old?.items||[]),cursor:snap.docs.at(-1)?.id,complete:snap.docs.length<100,refreshedAt:Date.now()}));
    return {items:next.items,hasMore:!next.complete,syncPending:Object.keys(next.pending).length>0||Boolean(next.deleted?.length)};
  } catch (err) {
    console.warn('Personal question bank uses local cache; cloud page unavailable.');
    return {items:previous.items,hasMore:!previous.complete,syncPending:true};
  }
}
export async function getQuestionBankFromFirestore(userId: string, options?: {maxItems?:number;topic?:string;level?:number;searchQuery?:string}): Promise<PersonalQuestionBankItem[]> {
  const {items} = await loadPersonalQuestionBankPage(userId);
  const kw=options?.searchQuery?.trim().toLowerCase();
  const filtered=items.filter(it=>(!options?.topic||options.topic==='all'||(it.topic||it.question?.topic)===options.topic)&&(!options?.level||it.question?.level===options.level)&&(!kw||`${it.question?.content||''} ${it.question?.topic||''} ${it.question?.subtopic||''} ${it.solutionStructure||''}`.toLowerCase().includes(kw)));
  return options?.maxItems ? filtered.slice(0,options.maxItems) : filtered;
}
export async function saveQuestionBankItemsToFirestore(userId: string, items: PersonalQuestionBankItem[]): Promise<{addedCount:number;duplicateCount:number;items:PersonalQuestionBankItem[];syncPending:boolean}> {
  assertAccount(userId);
  const prepared=await Promise.all(items.filter(it=>it.question?.content?.trim()).map(async it=>({...it,id:await bankDocumentId(userId,it),userId,topic:it.topic||it.question.topic,importedAt:it.importedAt||new Date().toISOString()})));
  assertAccount(userId);
  let addedCount=0,duplicateCount=0;
  const state=await updateAccountLocal<BankState>(userId,'personal-bank',prev=>{
    const old=prev||emptyBank(), pending={...old.pending}, keys=new Set(old.items.map(bankContentKey)), records=[...old.items], deleted=new Set(old.deleted||[]), deletedKeys=new Set(old.deletedKeys||[]);
    for(const item of prepared){const key=bankContentKey(item);if(keys.has(key)){duplicateCount++;continue;}keys.add(key);deleted.delete(item.id);deletedKeys.delete(key);records.unshift(item);pending[item.id]=item;addedCount++;}
    return {...old,items:records,pending,deleted:[...deleted],deletedKeys:[...deletedKeys]};
  });
  void flushPersonalCloudWrites(userId);
  return {addedCount,duplicateCount,items:state.items,syncPending:Object.keys(state.pending).length>0||Boolean(state.deleted?.length)};
}
export async function deleteQuestionBankItemFromFirestore(itemId: string): Promise<void> {
  const uid=auth.currentUser?.uid||'';assertAccount(uid);
  const cleanId=itemId.replace(/[^a-zA-Z0-9_-]/g,'_');
  await updateAccountLocal<BankState>(uid,'personal-bank',prev=>{
    const state=prev||emptyBank(),pending={...state.pending},target=state.items.find(it=>it.id===cleanId);
    if(!target&&!pending[cleanId])return state;
    delete pending[cleanId];
    return {...state,pending,deleted:[...new Set([...(state.deleted||[]),cleanId])],deletedKeys:[...new Set([...(state.deletedKeys||[]),...(target?[bankContentKey(target)]:[])])],items:state.items.filter(it=>it.id!==cleanId)};
  });
  void flushPersonalCloudWrites(uid);
}

type ProfileState = { profile: TeacherProfile; pending: boolean; refreshedAt?: number };
const personalFlushes=new Map<string,Promise<void>>();
/** Cloud saves are bounded and resumable. Never save profile -> save all questions. */
export function flushPersonalCloudWrites(uid: string): Promise<void> {
  if (!uid || auth.currentUser?.uid!==uid || clientFirestoreBudget.blocked) return Promise.resolve();
  const running=personalFlushes.get(uid);if(running)return running;
  const task=(async()=>{
    try {
      const local=await readAccountLocal<ProfileState>(uid,'profile');
      if(local?.pending){assertAccount(uid);await saveUserProfileToFirestore(local.profile);await updateAccountLocal<ProfileState>(uid,'profile',current=>current&&JSON.stringify(current.profile)!==JSON.stringify(local.profile)?current:{profile:local.profile,pending:false,refreshedAt:Date.now()});}
      const approvals=await readAccountLocal<Record<string,StoredApprovedMatrixRecord>>(uid,'pending-approvals')||{};
      for(const record of Object.values(approvals).slice(0,10)){
        assertAccount(uid);await setDoc(doc(db,'approved_matrices',record.examId),sanitizeForFirestore(record),{merge:true});
        await updateAccountLocal<Record<string,StoredApprovedMatrixRecord>>(uid,'pending-approvals',prev=>{const next={...prev};if(next[record.examId]?.approvedMatrixHash===record.approvedMatrixHash)delete next[record.examId];return next;});
      }
      const bank=await readAccountLocal<BankState>(uid,'personal-bank');
      for(const id of (bank?.deleted||[]).slice(0,30)){
        const current=await readAccountLocal<BankState>(uid,'personal-bank');
        if(!current?.deleted?.includes(id)||current.pending[id])continue;
        assertAccount(uid);await deleteDoc(doc(db,'question_bank',id));
        await updateAccountLocal<BankState>(uid,'personal-bank',prev=>({...prev||emptyBank(),deleted:(prev?.deleted||[]).filter(x=>x!==id)}));
      }
      for(const [id,item] of Object.entries(bank?.pending||{}).slice(0,30)){
        const current=await readAccountLocal<BankState>(uid,'personal-bank');
        if(!current?.pending[id]||current.deleted?.includes(id)||JSON.stringify(current.pending[id])!==JSON.stringify(item))continue;
        assertAccount(uid);await setDoc(doc(db,'question_bank',id),sanitizeForFirestore(item),{merge:true});
        await updateAccountLocal<BankState>(uid,'personal-bank',prev=>{const state=prev||emptyBank(),pending={...state.pending};if(JSON.stringify(pending[id])===JSON.stringify(item))delete pending[id];return {...state,pending};});
      }
    }catch(err){console.warn('Cloud profile/bank sync deferred; local pending data preserved.');}
  })();
  personalFlushes.set(uid,task);void task.finally(()=>{if(personalFlushes.get(uid)===task)personalFlushes.delete(uid);});return task;
}
export async function hasPendingPersonalCloudWrites(uid: string): Promise<boolean> {
  assertAccount(uid);
  const [profile,bank,approvals]=await Promise.all([readAccountLocal<ProfileState>(uid,'profile'),readAccountLocal<BankState>(uid,'personal-bank'),readAccountLocal<Record<string,StoredApprovedMatrixRecord>>(uid,'pending-approvals')]);
  return Boolean(profile?.pending||Object.keys(bank?.pending||{}).length||bank?.deleted?.length||Object.keys(approvals||{}).length);
}
export async function saveUserProfileLocalFirst(profile: TeacherProfile): Promise<void> {
  assertAccount(profile.userId);
  const {personalQuestionBank:_bank,...lightweight}=profile;
  await updateAccountLocal<ProfileState>(profile.userId,'profile',prev=>{
    const compare=(p:Partial<TeacherProfile>)=>{const {updatedAt:_updated,...rest}=p;return JSON.stringify(rest);};
    const next={...lightweight,lastExamSequenceNumber:Math.max(Number(lightweight.lastExamSequenceNumber||0),Number(prev?.profile.lastExamSequenceNumber||0))} as TeacherProfile;
    if(prev&&compare(prev.profile)===compare(next))return prev;
    return {profile:next,pending:true,refreshedAt:prev?.refreshedAt};
  });
  void flushPersonalCloudWrites(profile.userId);
}
export async function loadUserProfileLocalFirst(uid: string): Promise<TeacherProfile|null> {
  assertAccount(uid);
  const local=await readAccountLocal<ProfileState>(uid,'profile');
  let profile=local?.profile||null;
  if(!local?.pending&&(!local||Date.now()-(local.refreshedAt||0)>15*60_000)){try{const remote=await getUserProfileFromFirestore(uid);if(remote){assertAccount(uid);const {personalQuestionBank:legacy,...lightweight}=remote;if(legacy?.length)await updateAccountLocal<BankState>(uid,'personal-bank',prev=>({...prev||emptyBank(),items:mergeBankItems(legacy.filter(x=>!prev?.deleted?.includes(x.id)&&!prev?.deletedKeys?.includes(bankContentKey(x))),prev?.items||[])}));profile={...lightweight,lastExamSequenceNumber:Math.max(Number(lightweight.lastExamSequenceNumber||0),Number(local?.profile.lastExamSequenceNumber||0))} as TeacherProfile;await updateAccountLocal<ProfileState>(uid,'profile',current=>current?.pending?current:{profile:profile!,pending:false,refreshedAt:Date.now()});}}catch{/* retain device copy; no fake synced result */}}
  assertAccount(uid);
  const latest=await readAccountLocal<ProfileState>(uid,'profile');
  if(latest?.profile)profile=latest.profile;
  if(profile)profile={...profile,personalQuestionBank:await readPersonalQuestionBankLocal(uid)};
  void flushPersonalCloudWrites(uid);return profile;
}

export async function saveUserProfileToFirestore(profile: TeacherProfile): Promise<void> {
  const path = `users/${profile.userId}`;
  try {
    if (auth.currentUser?.uid !== profile.userId) throw new Error('Tài khoản không khớp hồ sơ.');
    const { personalQuestionBank: _bank, ...lightweightProfile } = profile;
    const ref=doc(db,'users',profile.userId);
    if(Number(lightweightProfile.lastExamSequenceNumber||0)>0){
      await runTransaction(db,async transaction=>{
        assertAccount(profile.userId);const existing=await transaction.get(ref);
        const remote=existing.exists()?Number(existing.data()?.lastExamSequenceNumber||0):0;
        assertAccount(profile.userId);transaction.set(ref,sanitizeForFirestore({...lightweightProfile,lastExamSequenceNumber:Math.max(remote,Number(lightweightProfile.lastExamSequenceNumber||0))}),{merge:true});
      });
    }else{
      const {lastExamSequenceNumber:_counter,...withoutCounter}=lightweightProfile;
      await setDoc(ref,sanitizeForFirestore(withoutCounter),{merge:true});
    }
  } catch (err) { handleFirestoreError(err, OperationType.WRITE, path); }
}

export async function getUserProfileFromFirestore(userId: string): Promise<TeacherProfile | null> {
  const path = `users/${userId}`;
  try {
    if (auth.currentUser?.uid !== userId) throw new Error('Tài khoản không khớp hồ sơ.');
    const snap = await getDocFromServer(doc(db, 'users', userId));
    if (!snap.exists()) return null;
    const profile = snap.data() as TeacherProfile;
    return profile.userId === userId ? profile : null;
  } catch (err) { handleFirestoreError(err, OperationType.GET, path); }
}

// ============================================================================
// COMMUNITY EXAMS: PRIVACY SANITIZATION, MODERATION, SUBCOLLECTIONS & PAGINATION
// (Items 13, 14, 15, 16, 17)
// ============================================================================

/**
 * Strips private conversation history, version snapshots, internal UIDs, and
 * optionally hides the teacher's school name before community sharing (Item 17).
 */
export function sanitizeExamForCommunitySharing(
  exam: MathExam,
  options?: { hideSchoolName?: boolean }
): MathExam {
  const hideSchool = Boolean(options?.hideSchoolName);
  const sanitizedQuestions: QuestionItem[] = (exam.questions || []).map((q) => {
    const copy: QuestionItem = {
      ...q,
      questionHistory: [],
      pendingAiProposal: undefined,
      pedagogicalSuggestion: undefined
    };
    return copy;
  });

  return {
    ...exam,
    userId: 'community-shared',
    approvedByUid: undefined,
    schoolName: hideSchool ? 'Trường Tiểu học (Ẩn tên)' : exam.schoolName,
    config: {
      ...exam.config,
      schoolName: hideSchool ? 'Trường Tiểu học (Ẩn tên)' : exam.config?.schoolName
    },
    questions: sanitizedQuestions,
    conversationHistory: [],
    versionHistory: []
  };
}

export async function checkIsAdminUserFromFirestore(uid?: string | null): Promise<boolean> {
  if (!uid) return false;
  try {
    const adminSnap = await getDoc(doc(db, 'admins', uid));
    return adminSnap.exists() && (adminSnap.data() as { role?: string })?.role === 'admin';
  } catch {
    return false;
  }
}

export async function getCommunityExamsFromFirestore(
  maxItemsOrOptions: number | { maxCount?: number; includePending?: boolean } = 1000
): Promise<CommunityExamItem[]> {
  const path = 'community_exams';
  const maxItems =
    typeof maxItemsOrOptions === 'number'
      ? maxItemsOrOptions
      : maxItemsOrOptions?.maxCount ?? 1000;
  const includePending =
    typeof maxItemsOrOptions === 'object' ? Boolean(maxItemsOrOptions?.includePending) : false;
  try {
    const currentUser = auth.currentUser;
    const currentUid = currentUser?.uid;
    const isAdminUser = includePending ? await checkIsAdminUserFromFirestore(currentUid) : false;

    const byId = new Map<string, CommunityExamItem>();

    if (isAdminUser && includePending) {
      // Admin can query all community exams including pending and rejected (Item 14 & 15)
      const adminQ = query(
        collection(db, 'community_exams'),
        limit(Math.max(50, Math.min(2000, maxItems)))
      );
      const adminSnap = await getDocs(adminQ);
      adminSnap.forEach((d) => {
        const data = d.data() as CommunityExamItem;
        if ((data.reportsCount || 0) < 5) {
          byId.set(data.id, data);
        }
      });
    } else {
      // Item 14: Regular teachers can ONLY read moderationStatus == 'approved' OR their own submissions (authorUid == currentUid)
      const approvedQ = query(
        collection(db, 'community_exams'),
        where('moderationStatus', '==', 'approved'),
        limit(Math.max(50, Math.min(2000, maxItems)))
      );
      const approvedSnap = await getDocs(approvedQ);
      approvedSnap.forEach((d) => {
        const data = d.data() as CommunityExamItem;
        if ((data.reportsCount || 0) < 5) {
          byId.set(data.id, data);
        }
      });

      if (currentUid) {
        const ownQ = query(
          collection(db, 'community_exams'),
          where('authorUid', '==', currentUid),
          limit(200)
        );
        const ownSnap = await getDocs(ownQ);
        ownSnap.forEach((d) => {
          const data = d.data() as CommunityExamItem;
          byId.set(data.id, data);
        });
      }
    }

    const items = Array.from(byId.values());
    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function publishExamToCommunityFirestore(
  item: CommunityExamItem,
  options?: { hideSchoolName?: boolean }
): Promise<CommunityExamItem> {
  let targetDocId = item.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  let previousApprovedId: string | undefined = item.previousApprovedId;
  let versionNumber: number = item.versionNumber || 1;

  try {
    // Requirement 11: Check if an already-approved public document exists with this ID.
    // If it does, DO NOT overwrite the approved public document in-place; create a new pending version document instead.
    const existingSnap = await getDoc(doc(db, 'community_exams', targetDocId));
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as CommunityExamItem;
      if (existingData.moderationStatus === 'approved') {
        previousApprovedId = targetDocId;
        versionNumber = (existingData.versionNumber || 1) + 1;
        targetDocId = `${targetDocId}_v${versionNumber}_${Date.now().toString(36)}`.slice(0, 120);
      }
    }
  } catch {
    // If document doesn't exist or isn't readable yet, proceed with targetDocId
  }

  const path = `community_exams/${targetDocId}`;
  try {
    const sanitizedPayload = sanitizeExamForCommunitySharing(item.examPayload, options);
    const finalizedItem: CommunityExamItem = {
      ...item,
      id: targetDocId,
      ...(previousApprovedId ? { previousApprovedId } : {}),
      versionNumber,
      schoolName: options?.hideSchoolName ? 'Trường Tiểu học (Ẩn tên)' : item.schoolName,
      hideSchoolName: Boolean(options?.hideSchoolName),
      // Item 15: Submissions always enter 'pending' state until backend admin approves
      moderationStatus: 'pending',
      examPayload: sanitizedPayload
    };
    const cleanPayload = JSON.parse(JSON.stringify(finalizedItem));
    await setDoc(doc(db, 'community_exams', targetDocId), cleanPayload);
    return finalizedItem;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function approveCommunityExamModerationFirestore(
  communityId: string,
  statusOrUid: string = 'approved',
  moderationNote?: string
): Promise<CommunityExamItem | null> {
  const path = `community_exams/${communityId}`;
  const status: 'approved' | 'rejected' =
    statusOrUid === 'rejected' ? 'rejected' : 'approved';
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Vui lòng đăng nhập tài khoản Quản trị viên để kiểm duyệt.');
    }
    const idToken = await currentUser.getIdToken();
    // Item 15: Call backend route /api/community/moderate which verifies admin identity
    const res = await apiFetch('/api/community/moderate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({
        examId: communityId,
        status,
        moderationNote
      })
    });
    const resData = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(resData.error || 'Không có quyền thực hiện kiểm duyệt đề.');
    }

    const snap = await getDoc(doc(db, 'community_exams', communityId));
    if (!snap.exists()) return null;
    return snap.data() as CommunityExamItem;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}


async function callVerifiedCommunityInteractApi(payload: {
  examId: string;
  action: 'like' | 'comment' | 'save' | 'report';
  authorName?: string;
  commentText?: string;
  commentId?: string;
}): Promise<CommunityExamItem | null> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Thầy/Cô cần đăng nhập để thực hiện thao tác này.');
  }
  const idToken = await currentUser.getIdToken();
  const res = await apiFetch('/api/community/interact', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify(payload)
  });
  const data = (await res.json()) as { ok?: boolean; exam?: CommunityExamItem; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Không thể thực hiện tương tác trên thư viện cộng đồng.');
  }
  return data.exam || null;
}

export async function toggleLikeCommunityExamFirestore(
  communityId: string,
  _uid: string
): Promise<CommunityExamItem | null> {
  const path = `community_exams/${communityId}`;
  try {
    return await callVerifiedCommunityInteractApi({
      examId: communityId,
      action: 'like'
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function addCommentToCommunityExamFirestore(
  communityId: string,
  comment: CommunityComment
): Promise<CommunityExamItem | null> {
  const path = `community_exams/${communityId}`;
  try {
    return await callVerifiedCommunityInteractApi({
      examId: communityId,
      action: 'comment',
      authorName: comment.authorName,
      commentText: comment.text,
      commentId: comment.id
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function incrementSaveCountCommunityExamFirestore(communityId: string): Promise<void> {
  const path = `community_exams/${communityId}`;
  try {
    await callVerifiedCommunityInteractApi({
      examId: communityId,
      action: 'save'
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function reportCommunityExamFirestore(
  communityId: string,
  _callerUid?: string
): Promise<void> {
  const path = `community_exams/${communityId}`;
  try {
    await callVerifiedCommunityInteractApi({
      examId: communityId,
      action: 'report'
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCommunityExamFirestore(communityId: string): Promise<void> {
  const path = `community_exams/${communityId}`;
  try {
    await deleteDoc(doc(db, 'community_exams', communityId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// Authentication helpers
export interface MobileAuthEnvironment {
  isMobile: boolean;
  isIos: boolean;
  isAndroid: boolean;
  isInAppBrowser: boolean;
  inAppBrowserName: string | null;
}

export function detectMobileAuthEnvironment(userAgent?: string): MobileAuthEnvironment {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? navigator.userAgent
      : '');
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) &&
      typeof navigator !== 'undefined' &&
      typeof navigator.maxTouchPoints === 'number' &&
      navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIos || isAndroid || /Mobile|Tablet/i.test(ua);

  let inAppBrowserName: string | null = null;
  if (/Zalo/i.test(ua)) inAppBrowserName = 'Zalo';
  else if (/FBAN|FBAV|FB_IAB|Messenger/i.test(ua)) inAppBrowserName = 'Facebook / Messenger';
  else if (/Instagram/i.test(ua)) inAppBrowserName = 'Instagram';
  else if (/BytedanceWebview|musical_ly|TikTok/i.test(ua)) inAppBrowserName = 'TikTok';
  else if (/\bLine\//i.test(ua)) inAppBrowserName = 'LINE';
  else if (/MicroMessenger/i.test(ua)) inAppBrowserName = 'WeChat';
  else if (isAndroid && /;\s*wv\)/i.test(ua)) inAppBrowserName = 'trình duyệt trong ứng dụng';

  return {
    isMobile,
    isIos,
    isAndroid,
    isInAppBrowser: Boolean(inAppBrowserName),
    inAppBrowserName
  };
}

let activePopupLoginPromise: Promise<User> | null = null;

export async function loginWithGoogle(): Promise<User> {
  if (activePopupLoginPromise) {
    return activePopupLoginPromise;
  }
  activePopupLoginPromise = (async () => {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  })();
  try {
    return await activePopupLoginPromise;
  } finally {
    activePopupLoginPromise = null;
  }
}

export async function loginWithGoogleRedirect(): Promise<void> {
  await signInWithRedirect(auth, googleProvider);
}

export async function checkGoogleRedirectResult(): Promise<User | null> {
  try {
    const result = await getRedirectResult(auth);
    return result?.user || null;
  } catch (err) {
    console.warn('Redirect sign-in check warning:', err);
    return null;
  }
}

export function formatFirebaseAuthError(error: unknown): {
  code: string;
  message: string;
  canUseRedirect: boolean;
  domainToAuthorize?: string;
} {
  const errObj = error as { code?: string; message?: string } | null;
  const code = String(errObj?.code || 'auth/unknown');
  const currentHost =
    typeof window !== 'undefined' ? window.location.hostname : 'domain hiện tại';
  const env = detectMobileAuthEnvironment();

  if (env.isInAppBrowser) {
    return {
      code,
      message: `Ứng dụng ${env.inAppBrowserName || 'này'} không hỗ trợ đăng nhập Google trực tiếp. Thầy/Cô hãy bấm "Sao chép địa chỉ website" bên trên rồi mở bằng ${env.isIos ? 'Safari' : 'Chrome'}.`,
      canUseRedirect: false
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/user-cancelled') {
    return {
      code,
      message:
        'Cửa sổ đăng nhập Google đã được đóng trước khi hoàn tất. Thầy/Cô vui lòng bấm lại "Đăng nhập bằng Google" để tiếp tục.',
      canUseRedirect: false
    };
  }

  if (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      message: env.isIos
        ? 'Safari trên iPhone/iPad đang chặn cửa sổ bật lên (Popup). Thầy/Cô vui lòng cho phép mở cửa sổ bật lên khi Safari hỏi (hoặc tắt Chặn cửa sổ bật lên trong Cài đặt → Safari), sau đó bấm lại nút Đăng nhập bằng Google.'
        : 'Trình duyệt đang chặn cửa sổ bật lên (Popup). Thầy/Cô hãy cho phép mở Popup cho trang web này rồi thử lại.',
      canUseRedirect: !env.isIos
    };
  }

  if (
    code === 'auth/web-storage-unsupported' ||
    code === 'auth/operation-not-supported-in-this-environment'
  ) {
    return {
      code,
      message:
        'Trình duyệt đang ở chế độ ẩn danh hoặc chặn lưu trữ phiên đăng nhập. Thầy/Cô vui lòng mở bằng trình duyệt Safari/Chrome thông thường (không dùng tab riêng tư).',
      canUseRedirect: false
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      message: `Tên miền "${currentHost}" chưa được thêm vào danh sách Authorized Domains trong Firebase Console (Authentication → Settings → Authorized domains).`,
      canUseRedirect: false,
      domainToAuthorize: currentHost
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      message:
        'Kết nối mạng bị gián đoạn khi xác thực với Google. Thầy/Cô vui lòng kiểm tra mạng và thử lại.',
      canUseRedirect: false
    };
  }

  return {
    code,
    message:
      errObj?.message ||
      'Không thể hoàn tất xác thực Google lúc này. Thầy/Cô vui lòng mở bằng Safari hoặc Chrome và thử lại.',
    canUseRedirect: !env.isIos
  };
}

export async function logoutTeacher(): Promise<void> {
  await signOut(auth);
}

/** Explicit user-initiated backup. No full scans at sign-in or while creating exams. */
export async function readCloudAccountBackup(uid:string):Promise<{
  exams:MathExam[]; bank:PersonalQuestionBankItem[]; profile:TeacherProfile|null; issues:string[];
}> {
  assertAccount(uid);
  const issues:string[]=[];
  const exams:MathExam[]=[],bank:PersonalQuestionBankItem[]=[];
  let profile:TeacherProfile|null=null;
  const pageCollection=async<T>(pathName:'exams'|'question_bank',accept:(data:T)=>void)=>{
    let cursor:string|undefined;
    try{
      while(true){
        assertAccount(uid);
        const snap=await getDocsFromServer(query(collection(db,pathName),where('userId','==',uid),orderBy(documentId()),...(cursor?[startAfter(cursor)]:[]),limit(100)));
        assertAccount(uid);
        for(const item of snap.docs){const data={...item.data(),id:item.id} as T & {userId?:string};if(data.userId===uid)accept(data);}
        if(snap.docs.length<100)break;
        const next=snap.docs.at(-1)?.id;if(!next||next===cursor)throw new Error('Invalid pagination cursor');cursor=next;
      }
    }catch{issues.push(pathName==='exams'?'Chưa đọc hết kho đề trên đám mây.':'Chưa đọc hết ngân hàng câu hỏi cá nhân trên đám mây.');}
  };
  try{profile=await getUserProfileFromFirestore(uid);}catch{issues.push('Chưa đọc được hồ sơ đám mây.');}
  await pageCollection<MathExam>('exams',e=>exams.push(e));
  await pageCollection<PersonalQuestionBankItem>('question_bank',q=>bank.push(q));
  for(let i=0;i<exams.length;i++){
    assertAccount(uid);
    let exam=exams[i];
    // Include all version subcollection entries, including old versions no longer
    // referenced inline. Prefer complete snapshots over lightweight references.
    const versions=new Map((exam.versionHistory||[]).map(v=>[v.versionId,v]));
    try{
      let cursor:string|undefined;
      while(true){
        assertAccount(uid);
        const snap=await getDocsFromServer(query(collection(db,'exams',exam.id,'versions'),orderBy(documentId()),...(cursor?[startAfter(cursor)]:[]),limit(100)));
        assertAccount(uid);
        for(const docSnap of snap.docs){
          const v=docSnap.data() as ExamVersionSnapshot & {userId?:string};
          if(v.userId&&v.userId!==uid)continue;
          const id=v.versionId||docSnap.id;
          const current=versions.get(id);
          if(!current?.questions?.length)versions.set(id,{...current,...v,versionId:id});
        }
        if(snap.docs.length<100)break;
        const next=snap.docs.at(-1)?.id;if(!next||next===cursor)throw new Error('Invalid pagination cursor');cursor=next;
      }
    }catch{issues.push(`Chưa đọc hết phiên bản của đề: ${exam.title}.`);}
    const hydrate=async(questions:QuestionItem[]|undefined)=>{
      if(!questions?.length)return questions;
      let resolved:MathExam;try{resolved=await rehydrateExamAssetsFromFirestore({...exam,questions});}catch{issues.push(`Chưa tải được một số ảnh của đề ${exam.title}.`);return questions;}
      if(resolved.questions.some(q=>q.imageSyncPending||q.customImageUrl?.startsWith('__ASSET_REF__:')||(q.customImageAssetId&&!q.customImageUrl)))issues.push(`Một số ảnh của đề ${exam.title} chưa tải được.`);
      return resolved.questions;
    };
    exam={...exam,questions:(await hydrate(exam.questions))||[],examCodes:exam.examCodes?await Promise.all(exam.examCodes.map(async c=>({...c,questions:(await hydrate(c.questions))||[]}))):undefined,versionHistory:await Promise.all([...versions.values()].map(async v=>({...v,questions:await hydrate(v.questions)})))};
    if(exam.versionHistory?.some(v=>v.storedInSubcollection&&!v.questions?.length&&Number(v.questionsCount||v.totalQuestions||0)>0))issues.push(`Thiếu nội dung một số phiên bản của đề: ${exam.title}.`);
    exams[i]=exam;
  }
  assertAccount(uid);
  return {exams,bank,profile,issues:[...new Set(issues)]};
}
export async function readLocalBankBackup(uid:string):Promise<{items:PersonalQuestionBankItem[];deleted:string[];deletedKeys:string[]}> {
  assertAccount(uid);const bank=await readAccountLocal<BankState>(uid,'personal-bank')||emptyBank();return {items:bank.items,deleted:bank.deleted||[],deletedKeys:bank.deletedKeys||[]};
}
