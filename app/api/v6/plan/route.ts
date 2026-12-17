import { verifyBankAccess, guestHistory, rememberGuestExam, withGuestLock } from '@/lib/guest-bank-server';
import { preflightV6, reviseV6Matrix, previewV6QuestionRevision, listV6QuestionRevisionOptions } from '@/lib/v6-bank-server';
import { recentKnownV6History, rememberV6History, V6_HISTORY_RECOVERY_NOTICE } from '@/lib/v6-recent-history-server';
import { V6_ENGINE_RELEASE } from '@/lib/v6-periodic-policy.mjs';
export const runtime = 'nodejs';
const reply = (data: object, status=200) => Response.json({...data,engineRelease:V6_ENGINE_RELEASE},{status,headers:{'Cache-Control':'no-store','X-V6-Engine-Release':V6_ENGINE_RELEASE}});
export async function POST(req: Request){
 const auth=await verifyBankAccess(req);
 if(!auth.authenticated)return Response.json({error:'Cần xác nhận chế độ khách hoặc đăng nhập Google.'},{status:401});
 return auth.isGuest?withGuestLock(auth.uid,()=>plan(req,auth)):plan(req,auth);
}
async function plan(req:Request,auth:Awaited<ReturnType<typeof verifyBankAccess>>){
 try{
 const body=await req.json();
 if(body.mode==='engine_status')return reply({status:'ready',bankEngine:'v6_bank'});
 const clientRelease=req.headers.get('X-V6-Engine-Release');
 if(clientRelease&&clientRelease!==V6_ENGINE_RELEASE)return reply({error:'Phiên bản ứng dụng không khớp máy chủ. Tải lại trang sau khi khởi động lại ứng dụng.'},409);
 const saved=auth.isGuest?{historicalExams:[],historyComplete:true,archiveWarnings:[]}:await (await import('@/lib/gemini-server')).fetchUserHistoricalQuestionsFromFirestoreServer(auth.uid,auth.idToken||'',undefined,{includePersonalBank:false,includeArchivedVersions:false});
 // The bank may still plan using the authenticated teacher's known history.
 // Missing cloud history never grants access to another account or removes audits.
 const local=Array.isArray(body.historyExams)?body.historyExams:[];
 const known=auth.isGuest?[]:recentKnownV6History(auth.uid);
 if(!auth.isGuest)rememberV6History(auth.uid,saved.historicalExams);
 const historyExams=auth.isGuest?guestHistory(auth.uid,body.guestUsage).map(e=>({...e})):[...saved.historicalExams,...local,...known];
 if(body.mode==='revision_options'){
   if(!body.exam||!body.slotId)return reply({error:'Thiếu đề hoặc vị trí câu.'},400);
   return reply(await listV6QuestionRevisionOptions({exam:body.exam,userId:auth.uid,slotId:body.slotId}));
 }
 if(body.mode==='preview_question_revision'){
   if(!body.exam||!body.change)return reply({error:'Thiếu đề hoặc yêu cầu sửa câu.'},400);
   const preview=await previewV6QuestionRevision({exam:body.exam,change:body.change,userId:auth.uid,historyExams});
   if(auth.isGuest)preview.exam.isGuestTrial=true;
   return reply({...preview,historyPending:!saved.historyComplete});
 }
 if(body.mode==='revise_matrix'){
   if(!body.exam||!Array.isArray(body.matrix))return reply({error:'Thiếu đề hoặc ma trận.'},400);
   const revised=await reviseV6Matrix({exam:body.exam,matrix:body.matrix,userId:auth.uid,historyExams});
   let guestUsage; if(auth.isGuest){revised.exam.isGuestTrial=true;guestUsage=rememberGuestExam(auth.uid,revised.exam,body.guestUsage);}else rememberV6History(auth.uid,[revised.exam]);
   const notes=[...saved.archiveWarnings,...(!saved.historyComplete?[V6_HISTORY_RECOVERY_NOTICE]:[])];
   revised.warnings=[...new Set([...revised.warnings,...notes])];
   if(revised.exam.qualityCheck)revised.exam.qualityCheck.notes=revised.warnings;
   return reply({...revised,guestUsage,historyPending:!saved.historyComplete});
 }
 const result=await preflightV6(body.config,body.matrix,body.solve!==false,historyExams,[],{repairDraft:body.repairDraft===true});
 const historyPending=!saved.historyComplete;
 return reply({...result,historyPending,warnings:[...(result.warnings||[]),...(historyPending?['Ma trận đã được kiểm tra; hệ thống đang sử dụng lịch sử hiện có và sẽ thử kết nối lại kho đề khi sinh đề.']:[])]},result.status==='feasible'||result.status==='candidate_check_only'||result.status==='missing_candidates'?200:422);
 }catch(e){return reply({error:e instanceof Error?e.message:'Không kiểm tra được ngân hàng V6.'},422);}
}
