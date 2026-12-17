// V6 -> MathExam draft, server-side. Never call the LLM to rewrite these questions.
import {createPlan,assembleFromPlan,PositionError,verifyVersionContent} from './position-engine.mjs';
export {createPlan};
export function toMathExamDraft(plan,result,{id,userId,title,approvedByUid,approvedAt,now=new Date().toISOString()}={}){
 if(!id||!userId||!approvedByUid||!approvedAt)throw new PositionError('Thiếu thông tin phê duyệt ma trận đã được xác thực ở máy chủ.');
 if(result.approvedPlanHash!==plan.planHash||result.profileId!==plan.profileId||result.versions.some((v,i)=>v.code!==String(101+i)||v.officialExportAllowed!==false||!verifyVersionContent(v)))throw new PositionError('Kết quả không khớp hợp đồng đã duyệt.');
 const root=result.versions[0],config=structuredClone(plan.config);
 return {id,userId,title:title||`Đề kiểm tra Toán 4 – ${plan.profileId}`,semester:config.semester,examType:config.examType,durationMinutes:config.durationMinutes,totalPoints:10,totalQuestions:root.questions.length,isPinned:false,isSampleData:false,generationSource:'bank_fallback',workflowStatus:'Đã tạo đề – Chờ giáo viên phê duyệt',learningScope:config.learningScope,config,matrix:structuredClone(result.matrix),matrixSpecificationTable:structuredClone(result.matrixSpecificationTable),matrixApprovalStatus:'approved',approvedMatrixHash:plan.planHash,approvedAt,approvedByUid,questions:structuredClone(root.questions),gradingGuide:structuredClone(root.grading),activeExamCode:root.code,examCodes:result.versions.map(v=>({code:v.code,isApproved:false,v5ContentHash:v.contentHash,v6ContentHash:v.contentHash,questions:structuredClone(v.questions),gradingGuide:structuredClone(v.grading)})),approvalStatusByCode:Object.fromEntries(result.versions.map(v=>[v.code,{isApproved:false}])),qualityCheck:{notes:[]},conversationHistory:[],createdAt:now,updatedAt:now,disclaimer:'Bản nháp V6 – cần giáo viên thẩm định trước khi sử dụng.'};
}
export function createExamFromApprovedPlan(bank,plan,approval,metadata){
 // Caller must fetch approval from trusted storage, not take an approval assertion from client input.
 if(!approval||approval.planHash!==plan.planHash||approval.approvedByUid!==metadata.userId)throw new PositionError('Ma trận chưa được tài khoản hiện tại phê duyệt.');
 const result=assembleFromPlan(bank,plan,{approvedHash:approval.planHash,seed:metadata.seed||plan.seed});
 return toMathExamDraft(plan,result,{...metadata,approvedByUid:approval.approvedByUid,approvedAt:approval.approvedAt});
}
