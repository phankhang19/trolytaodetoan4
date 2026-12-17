import type { MathExam } from './types';

/** Approval is attached to the exact content of one code, not to a title or status.
 * Exclude only transport/display metadata. The signature is a local integrity
 * fingerprint, not a cryptographic identity or substitute for Firebase auth. */
const OMIT = new Set(['questionHistory','qualityAudit','qualityCheck','updatedAt','createdAt','savedAt','imageSyncPending','customImageStoragePath','customImageWidth','customImageHeight','syncPending','serverVersion','localUpdatedAt','lastUpdatedBySessionId']);
function canonical(value: unknown): string {
  if (value === undefined) return 'null';
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (value !== null && typeof value === 'object') {
    const obj=value as Record<string,unknown>;
    return '{'+Object.keys(obj).filter(k=>obj[k]!==undefined&&!OMIT.has(k)).sort().map(k=>JSON.stringify(k)+':'+canonical(obj[k])).join(',')+'}';
  }
  return JSON.stringify(value) ?? 'null';
}
export function examApprovalSignature(exam: MathExam, code = String(exam.activeExamCode || '101')): string {
  const variant=exam.examCodes?.find(x=>String(x.code)===code);
  const content=canonical({code,semester:exam.semester,examType:exam.examType,durationMinutes:exam.durationMinutes,totalPoints:exam.totalPoints,totalQuestions:exam.totalQuestions,learningScope:exam.learningScope,matrix:exam.matrix,specification:exam.matrixSpecificationTable,config:exam.config,questions:variant?.questions??exam.questions,grading:variant?.gradingGuide??exam.gradingGuide});
  let a=0x811c9dc5,b=0x9e3779b9;
  for(let i=0;i<content.length;i++){const c=content.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x85ebca6b);}
  return `approval-v1:${content.length}:${(a>>>0).toString(16)}:${(b>>>0).toString(16)}`;
}
export function isExamCodeApproved(exam: MathExam, code=String(exam.activeExamCode||'101')): boolean {
  if(exam.isSampleData || exam.matrixApprovalStatus==='pending' || exam.workflowStatus==='Chưa tạo hoàn tất') return false;
  const approval=exam.approvalStatusByCode?.[code];
  // A legacy main-code approval is accepted only with an explicit owner and timestamp.
  if(!approval&&code==='101'&&exam.approvedAt&&exam.approvedByUid===exam.userId&&['Đã duyệt','Đã được giáo viên phê duyệt'].includes(exam.workflowStatus||''))return true;
  if(!approval?.isApproved||!approval.approvedAt)return false;
  if(approval.approvedByUid && approval.approvedByUid!==exam.userId)return false;
  // Prior releases had per-code approval but no integrity signature. On the next
  // save we migrate it only when the content has not changed. Export still runs
  // the full quality gate for legacy approved records.
  return !approval.auditSignature || approval.auditSignature===examApprovalSignature(exam,code);
}
export function reconcileExamApprovals(next: MathExam, previous?: MathExam): MathExam {
  const approvals={...next.approvalStatusByCode};
  let changed=false;
  if(!approvals['101']&&previous&&isExamCodeApproved(previous,'101')&&next.approvedAt&&next.approvedByUid===next.userId){
    approvals['101']=examApprovalSignature(next,'101')===examApprovalSignature(previous,'101')?{isApproved:true,approvedAt:next.approvedAt,approvedByUid:next.approvedByUid,auditSignature:examApprovalSignature(next,'101')}:{isApproved:false};changed=true;
  }
  for(const [code,approval] of Object.entries(approvals)){
    if(!approval.isApproved)continue;
    const current=examApprovalSignature(next,code);
    const old=previous?.approvalStatusByCode?.[code];
    const priorUnchanged=!!previous && examApprovalSignature(previous,code)===current;
    const validSignature=approval.auditSignature===current;
    const legacyUnchanged=!approval.auditSignature&&priorUnchanged&&!!old?.isApproved;
    if(next.isSampleData||next.matrixApprovalStatus==='pending'||(!validSignature&&!legacyUnchanged)|| (approval.approvedByUid&&approval.approvedByUid!==next.userId)){
      approvals[code]={isApproved:false};changed=true;
    }else if(!validSignature){approvals[code]={...approval,auditSignature:current};changed=true;}
  }
  const main=approvals['101'];
  const mainRevoked=next.workflowStatus==='Đã duyệt'&&!main?.isApproved;
  if(!changed&&!mainRevoked)return next;
  return {...next,approvalStatusByCode:approvals,...(mainRevoked?{workflowStatus:'Đề nháp' as const,approvedAt:undefined,approvedByUid:undefined}:{}),examCodes:next.examCodes?.map(v=>({...v,isApproved:!!approvals[v.code]?.isApproved,approvedAt:approvals[v.code]?.approvedAt,approvedByUid:approvals[v.code]?.approvedByUid}))};
}
