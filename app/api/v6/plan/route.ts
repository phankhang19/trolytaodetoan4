import { verifyBankAccess, guestHistory, rememberGuestExam, withGuestLock } from '@/lib/guest-bank-server';
import { preflightV6, reviseV6Matrix, previewV6QuestionRevision, listV6QuestionRevisionOptions } from '@/lib/v6-bank-server';
import { recentKnownV6History, rememberV6History, V6_HISTORY_RECOVERY_NOTICE } from '@/lib/v6-recent-history-server';
import { V6_ENGINE_RELEASE } from '@/lib/v6-periodic-policy.mjs';
import { v6ErrorResponse, v6JsonResponse } from '@/server/v6-response';
export const runtime = 'nodejs';
const reply = (data: Record<string, unknown>, status=200) => v6JsonResponse(data, status);
export async function POST(req: Request){
 const auth=await verifyBankAccess(req);
 if(!auth.authenticated)return v6ErrorResponse('AUTH_REQUIRED','Cần xác nhận chế độ khách hoặc đăng nhập Google.',401,{retryable:false});
 return auth.isGuest?withGuestLock(auth.uid,()=>plan(req,auth)):plan(req,auth);
}
async function plan(req:Request,auth:Awaited<ReturnType<typeof verifyBankAccess>>){
 try{
 const body=await req.json().catch(()=>null);
 if(!body || typeof body !== 'object')return v6ErrorResponse('MATRIX_VALIDATION_FAILED','Dữ liệu yêu cầu lập ma trận không hợp lệ.',400,{retryable:false});
 if(body.mode==='engine_status')return reply({status:'ready',bankEngine:'v6_bank'});
 const clientRelease=req.headers.get('X-V6-Engine-Release');
 if(clientRelease&&clientRelease!==V6_ENGINE_RELEASE)return v6ErrorResponse('ENGINE_VERSION_MISMATCH','Phiên bản ứng dụng không khớp máy chủ. Tải lại trang sau khi khởi động lại ứng dụng.',409,{retryable:false});
 const saved=auth.isGuest?{historicalExams:[],historyComplete:true,archiveWarnings:[]}:await (await import('@/lib/gemini-server')).fetchUserHistoricalQuestionsFromFirestoreServer(auth.uid,auth.idToken||'',undefined,{includePersonalBank:false,includeArchivedVersions:false});
 // The bank may still plan using the authenticated teacher's known history.
 // Missing cloud history never grants access to another account or removes audits.
 const local=Array.isArray(body.historyExams)?body.historyExams:[];
 const known=auth.isGuest?[]:recentKnownV6History(auth.uid);
 if(!auth.isGuest)rememberV6History(auth.uid,saved.historicalExams);
 const historyExams=auth.isGuest?guestHistory(auth.uid,body.guestUsage).map(e=>({...e})):[...saved.historicalExams,...local,...known];
 if(body.mode==='revision_options'){
   if(!body.exam||!body.slotId)return v6ErrorResponse('MATRIX_VALIDATION_FAILED','Thiếu đề hoặc vị trí câu.',400,{retryable:false});
   return reply(await listV6QuestionRevisionOptions({exam:body.exam,userId:auth.uid,slotId:body.slotId}));
 }
 if(body.mode==='preview_question_revision'){
   if(!body.exam||!body.change)return v6ErrorResponse('MATRIX_VALIDATION_FAILED','Thiếu đề hoặc yêu cầu sửa câu.',400,{retryable:false});
   const preview=await previewV6QuestionRevision({exam:body.exam,change:body.change,userId:auth.uid,historyExams});
   if(auth.isGuest)preview.exam.isGuestTrial=true;
   return reply({...preview,historyPending:!saved.historyComplete});
 }
 if(body.mode==='revise_matrix'){
   if(!body.exam||!Array.isArray(body.matrix))return v6ErrorResponse('MATRIX_VALIDATION_FAILED','Thiếu đề hoặc ma trận.',400,{retryable:false});
   const revised=await reviseV6Matrix({exam:body.exam,matrix:body.matrix,userId:auth.uid,historyExams});
   let guestUsage; if(auth.isGuest){revised.exam.isGuestTrial=true;guestUsage=rememberGuestExam(auth.uid,revised.exam,body.guestUsage);}else rememberV6History(auth.uid,[revised.exam]);
   const notes=[...saved.archiveWarnings,...(!saved.historyComplete?[V6_HISTORY_RECOVERY_NOTICE]:[])];
   revised.warnings=[...new Set([...revised.warnings,...notes])];
   if(revised.exam.qualityCheck)revised.exam.qualityCheck.notes=revised.warnings;
   return reply({...revised,guestUsage,historyPending:!saved.historyComplete});
 }
 if(!body.config || typeof body.config !== 'object'){
   return v6ErrorResponse('MATRIX_VALIDATION_FAILED','Thiếu thông tin cấu hình đề để lập ma trận V6.',400,{retryable:false});
 }
 const result=await preflightV6(body.config,body.matrix,body.solve!==false,historyExams,[],{repairDraft:body.repairDraft===true});
 const historyPending=!saved.historyComplete;
 const warnings=[...(result.warnings||[]),...(historyPending?['Ma trận đã được kiểm tra; hệ thống đang sử dụng lịch sử hiện có và sẽ thử kết nối lại kho đề khi sinh đề.']:[])];
 if(result.status==='feasible'){
   return reply({...result,historyPending,warnings},200);
 }
 const infeasibleMsg = typeof result.message === 'string' && result.message.trim()
   ? result.message.trim()
   : 'Ngân hàng V6 chưa tìm được tổ hợp câu hỏi thỏa mãn cấu hình ma trận hiện tại.';
 return v6ErrorResponse('MATRIX_INFEASIBLE', infeasibleMsg, 422, {
   retryable: false,
   extra: { ...result, historyPending, warnings }
 });
 }catch(e){
   const message = e instanceof Error ? e.message : 'Không kiểm tra được ngân hàng V6.';
   const errCode = (e as Error & {code?: string})?.code;
   if(errCode==='ERR_MODULE_NOT_FOUND' || message.includes('Thiếu mô-đun ngân hàng V6')){
     return v6ErrorResponse('BANK_NOT_READY', message, 503, { retryable: true });
   }
   return v6ErrorResponse('MATRIX_VALIDATION_FAILED', message, 422, { retryable: false });
 }
}
