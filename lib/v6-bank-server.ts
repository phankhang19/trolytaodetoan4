import { randomUUID } from 'node:crypto';
import {auditV6WholeExam,auditV6Specification} from './professional-exam-audit';
import { resolve } from 'node:path';
import {V6_ENGINE_RELEASE,isObjectiveType,policyScope,configPeriod} from './v6-periodic-policy.mjs';
import { pathToFileURL } from 'node:url';
import type { ExamConfig, MatrixSlotSpec, MatrixRow, QuestionItem, MathExam } from './types';
import { expandMatrixToSlots, deriveMatrixRowsFromSpecificationSlots, formatDefaultExamTitle, validateMatrix } from './curriculum-data';
import { runComprehensiveExamAudit, computeMatrixIntegrityHash, validateExamForExport } from './exam-rules';
let modulePromise: Promise<any> | undefined;
export async function getV6Bridge(): Promise<any> {
  if(!modulePromise){
    const root=process.env.V6_BANK_DIR || resolve(process.cwd(),'server-bank');
    const bridgeFile=resolve(root,'v6/app-bridge.mjs');
    modulePromise=import(/* webpackIgnore: true */ pathToFileURL(bridgeFile).href)
      .catch(e=>{
        modulePromise=undefined;
        if ((e as Error & {code?:string})?.code === 'ERR_MODULE_NOT_FOUND') {
          throw new Error('Thiếu mô-đun ngân hàng V6. Vui lòng nhập đầy đủ thư mục server-bank/v6 và chạy npm run verify:source trước khi khởi động.', {cause:e});
        }
        throw e;
      });
  }
  return modulePromise;
}
/** A machine-generated draft may be rebuilt before approval. A teacher's
 * explicitly locked/customized specification must never be silently replaced. */
export function canRepairV6Draft(matrix?: MatrixRow[]): boolean {
  return !matrix?.some(row=>row.isLocked||row.slotSpecs?.some(slot=>slot.isLocked||slot.isCustomized||slot.lockedGroupId));
}
export async function preflightV6(config: ExamConfig,matrix?: MatrixRow[],solve=true,historyExams: Array<Record<string,unknown>>=[],history: QuestionItem[]=[],options:{repairDraft?:boolean}={}){
  const bridge=await getV6Bridge();
  const check=(candidate?: MatrixRow[])=>{
    const slots=candidate?.length?expandMatrixToSlots(candidate,config):undefined;
    if(slots){
      const validation=validateMatrix(candidate!,config),issues=[...validation.errors.map(e=>e.message),...auditV6Specification(slots,config)];
      if(issues.length)return {status:'not_satisfied',message:'Bảng đặc tả chưa đạt yêu cầu: '+issues.join('; '),detail:{code:'PERIODIC_STRUCTURE_INVALID',issues}};
    }
    const planned=bridge.planForApp({config,slots,seed:randomUUID(),historyExams,history,extra:{maxAttempts:8000}},{solve});
    if(planned.status==='feasible'){
      const issues=auditV6Specification(planned.matrixSpecificationTable,planned.config,{resolved:true});
      if(issues.length)return {status:'not_satisfied',message:issues.join('; '),detail:{code:'PERIODIC_STRUCTURE_INVALID',issues}};
    }
    return planned;
  };
  let planned=check(matrix);
  let repairedDraft=false;
  // A proposal is not an approval. Recovery creates a new checked proposal
  // using the same config, not a new exam under the previous approval hash.
  if(solve&&matrix?.length&&options.repairDraft&&canRepairV6Draft(matrix)&&planned.status!=='feasible'){
    const rebuilt=check();
    if(rebuilt.status==='feasible'){
      repairedDraft=true;
      planned={...rebuilt,warnings:[...(rebuilt.warnings||[]),'Đã tự lập lại ma trận nháp theo cấu hình hiện tại. Thầy/Cô xem phương án mới trước khi phê duyệt.']};
    }else planned=rebuilt;
  }
  // A transient search miss in automatic planning is not a reason to fall back
  // to an unchecked old matrix. Try fresh independent search seeds, bounded.
  if(solve&&(!matrix?.length||(options.repairDraft&&canRepairV6Draft(matrix)))&&planned.status!=='feasible'){
    const retryable=new Set(['SEARCH_LIMIT','NO_FEASIBLE_COMBINATION','EMPTY_SLOT_POOL','PERIODIC_STRUCTURE_INVALID']);
    for(let attempt=0;attempt<2&&retryable.has(planned.detail?.code);attempt++){
      const next=check();planned=next;
      if(next.status==='feasible'){
        repairedDraft=!!matrix?.length;
        if(repairedDraft)planned={...next,warnings:[...(next.warnings||[]),'Đã tự lập lại ma trận nháp theo cấu hình hiện tại. Thầy/Cô xem phương án mới trước khi phê duyệt.']};
        break;
      }
    }
  }
  return {...planned,repairedDraft,engineRelease:V6_ENGINE_RELEASE};
}
export async function generateV6Draft(args:{config:ExamConfig;matrix:MatrixRow[];slots:MatrixSlotSpec[];userId:string;examId?:string;sequence?:number;seed:string;hash:string;version:number;codeCount?:number;history:QuestionItem[];historyExams?:Array<Record<string,unknown>>;excludedFingerprints?:string[];existingCodeQuestions?:QuestionItem[]}){
  // Keep the bridge safe when called directly as well as through the HTTP route.
  const validation=validateMatrix(args.matrix,args.config);
  if(!validation.isValid) throw new Error('Ma trận không hợp lệ: '+validation.errors.map(e=>e.message).join('; '));
  if(!args.hash || computeMatrixIntegrityHash(args.matrix,args.config,args.version)!==args.hash) throw new Error('Ma trận đã thay đổi hoặc thiếu mã xác nhận; cần phê duyệt lại.');
  const canonicalSlots=expandMatrixToSlots(args.matrix,args.config);
  const structureIssues=auditV6Specification(canonicalSlots,args.config);
  if(structureIssues.length)throw Object.assign(new Error(structureIssues.join('; ')),{detail:{code:'PERIODIC_STRUCTURE_INVALID',issues:structureIssues}});
  if(computeMatrixIntegrityHash([{slotSpecs:canonicalSlots} as MatrixRow],args.config,args.version)!==computeMatrixIntegrityHash([{slotSpecs:args.slots} as MatrixRow],args.config,args.version)) throw new Error('Bảng đặc tả không khớp ma trận đã duyệt.');
  const bridge=await getV6Bridge();
  const excluded=new Set(args.excludedFingerprints??[]);
  let lastAuditError: Error|undefined;
  for(let attempt=0;attempt<12;attempt++){
  let result:any;
  try{result=bridge.generateForApp({examId:args.examId,config:args.config,matrix:args.matrix,slots:args.slots,seed:attempt?`${args.seed}:app-audit-retry:${attempt}`:args.seed,codeCount:args.codeCount,history:args.history,historyExams:args.historyExams??[],existingCodeQuestions:args.existingCodeQuestions||[],extra:{maxAttempts:8000,excludedFingerprints:[...excluded]}});}
  catch(error){
    // A search-budget miss does not prove the approved matrix is infeasible.
    // Retry only a bounded number of fresh seeds; never weaken the approved slots.
    const detail=(error as Error & {detail?:{code?:string}})?.detail;
    if(detail?.code==='SEARCH_LIMIT' && attempt<3)continue;
    if(!lastAuditError)throw error;
    throw Object.assign(new Error(`${lastAuditError.message}; không tìm được tổ hợp thay thế giữ nguyên đặc tả.`),{detail:(lastAuditError as Error & {detail?:unknown}).detail});
  }
  const root=result.versions[0],now=new Date().toISOString();
  const exam:MathExam={v6UsageHistory:result.usageHistory,id:args.examId||`exam-${Date.now()}`,userId:args.userId,examSequenceNumber:args.sequence,title:formatDefaultExamTitle(args.sequence,args.config),semester:args.config.semester,examType:args.config.examType,durationMinutes:args.config.durationMinutes,totalPoints:10,totalQuestions:root.questions.length,isPinned:false,isSampleData:false,generationSource:'v6_bank',v6BankVersion:result.bankVersion,v6EngineRelease:V6_ENGINE_RELEASE,workflowStatus:'Đã tạo đề – Chờ giáo viên phê duyệt',matrixApprovalStatus:'approved',approvedMatrixVersion:args.version,approvedMatrixHash:args.hash,approvedByUid:args.userId,approvedAt:args.config.approvedAt,learningScope:args.config.learningScope,schoolName:args.config.schoolName,className:args.config.className,config:args.config,matrix:args.matrix,matrixSpecificationTable:args.slots,questions:root.questions,gradingGuide:root.gradingGuide,examCodes:result.versions,activeExamCode:root.code,approvalStatusByCode:Object.fromEntries(result.versions.map((v:{code:string})=>[v.code,{isApproved:false}])),qualityCheck:{isPointsTen:'Đã kiểm tra tự động',isCalculationsCorrect:'Đã kiểm tra tự động',isLevelsBalanced:'Đã kiểm tra tự động',isLanguageGrade4Appropriate:'Cần giáo viên thẩm định',isCurriculumAligned:'Cần giáo viên thẩm định',notes:result.warnings},conversationHistory:[],createdAt:now,updatedAt:now,disclaimer:'Bản nháp ngân hàng V6.1.1; giáo viên cần thẩm định từng mã đề trước khi sử dụng.'};
  // App-specific additional audit; do not auto-rewrite the independently validated bank content.
  const audit=runComprehensiveExamAudit(exam);exam.qualityAudit=audit;exam.qualityCheck={...audit,notes:[...(audit.notes||[]),...result.warnings]};
  // All returned codes, not just 101, must pass the application's draft export gate.
  let passed=true;
  for(const variant of result.versions){
    const gate=validateExamForExport(exam,'full_pack',variant.code);
    const findings=auditV6WholeExam(variant.questions,variant.gradingGuide,args.slots,args.config),blocking=findings.filter(f=>f.blocking);
    for(const f of findings.filter(f=>!f.blocking)) if(!exam.qualityCheck.notes.includes(f.message))exam.qualityCheck.notes.push(f.message);
    if(!gate.canExport||blocking.length){
      passed=false;
      lastAuditError=Object.assign(new Error(`Mã đề ${variant.code} chưa vượt cổng kiểm định: ${[...gate.blockingErrors,...blocking.map(f=>f.message)].join('; ')}`),{detail:{code:'V6_APP_AUDIT_FAILED',examCode:variant.code,errors:[...gate.blockingErrors,...blocking.map(f=>f.message)]}});
      for(const q of variant.questions as QuestionItem[]) if((gate.offendingQuestionOrders.includes(q.order)||blocking.some(f=>f.orders.includes(q.order)))&&q.v6BankFingerprint) excluded.add(q.v6BankFingerprint);
    }
  }
  if(passed)return {exam,result};
  }
  throw lastAuditError??new Error('Không tìm được đề đáp ứng cổng kiểm định ứng dụng.');
}

/** Atomic specification revision: either every code and grading guide passes or no change is saved. */
export async function reviseV6Matrix(args:{exam:MathExam;matrix:MatrixRow[];userId:string;historyExams?:Array<Record<string,unknown>>;revisionConfig?:ExamConfig;forceReplaceSlotId?:string}){
  const {exam:old,matrix,userId}=args;
  if(old.userId!==userId||old.generationSource!=='v6_bank')throw new Error('Đề không thuộc tài khoản hoặc không có nguồn V6 để chỉnh sửa theo vị trí.');
  const config={...(args.revisionConfig||old.config)};
  const check=validateMatrix(matrix,config);
  if(!check.isValid)throw new Error('Ma trận chưa hợp lệ: '+check.errors.map(e=>e.message).join('; '));
  const version=(old.approvedMatrixVersion||1)+1,hash=computeMatrixIntegrityHash(matrix,config,version),now=new Date().toISOString();
  const approved={...config,approvedMatrixVersion:version,approvedMatrixHash:hash,approvedAt:now,approvedByUid:userId};
  const slots=expandMatrixToSlots(matrix,approved),bridge=await getV6Bridge();
  const structureIssues=auditV6Specification(slots,approved);
  if(structureIssues.length)throw new Error(structureIssues.join('; ')+' Chưa thay đổi đề gốc.');
  const result=await bridge.reviseForApp({exam:old,matrix,slots,config:approved,seed:randomUUID(),historyExams:args.historyExams||[],forceReplaceSlotId:args.forceReplaceSlotId});
  const root=result.versions[0];
  const exam:MathExam={...old,v6EngineRelease:V6_ENGINE_RELEASE,config:approved,matrix,matrixSpecificationTable:slots,questions:root.questions,gradingGuide:root.gradingGuide,examCodes:result.versions,activeExamCode:root.code,totalQuestions:root.questions.length,approvedMatrixVersion:version,approvedMatrixHash:hash,approvedByUid:userId,approvedAt:now,matrixApprovalStatus:'approved',workflowStatus:'Đã tạo đề – Chờ giáo viên phê duyệt',approvalStatusByCode:Object.fromEntries(result.versions.map((v:{code:string})=>[v.code,{isApproved:false}])),v6UsageHistory:result.usageHistory,updatedAt:now};
  const audit=runComprehensiveExamAudit(exam);exam.qualityAudit=audit;exam.qualityCheck={...audit,notes:[...(audit.notes||[]),...result.warnings]};
  for(const variant of result.versions){
    const gate=validateExamForExport(exam,'full_pack',variant.code),findings=auditV6WholeExam(variant.questions,variant.gradingGuide,slots,approved);
    const blocking=[...gate.blockingErrors,...findings.filter(f=>f.blocking).map(f=>f.message)];
    if(!gate.canExport||blocking.length)throw new Error(`Mã ${variant.code}: ${blocking.join('; ')}. Chưa thay đổi đề gốc.`);
    for(const f of findings.filter(f=>!f.blocking))if(!exam.qualityCheck.notes.includes(f.message))exam.qualityCheck.notes.push(f.message);
  }
  return {exam,retainedOrders:result.retainedOrders,warnings:exam.qualityCheck.notes};
}

/** Available transitions are computed from verified V6 bank records in the approved
 * period and lesson scope. A disabled choice is not guessed from a fixed UI list. */
export async function listV6QuestionRevisionOptions(args:{exam:MathExam;userId:string;slotId:string}){
 const {exam,userId,slotId}=args;
 if(exam.userId!==userId||exam.generationSource!=='v6_bank')throw new Error('Không có quyền xem đề hoặc đề không thuộc ngân hàng V6.');
 const slots=exam.matrixSpecificationTable||[],old=slots.find(s=>s.slotId===slotId);
 if(!old||old.isLocked)throw new Error('Câu này đang khóa hoặc thiếu bảng đặc tả.');
 const bridge=await getV6Bridge(),scope=policyScope(exam.config),period=configPeriod(exam.config);
 const unit=slots.find(s=>isObjectiveType(s.type)&&s.objectiveUnit)?.objectiveUnit||.5;
 const allowed:Record<string,{id:string;text:string;types:Record<string,number[]>}>={};
 const typeNames:MatrixSlotSpec['type'][]=['mcq','true_false','matching','fill_blank','short_answer','vertical_calc','essay'];
 const canPlace=(type:MatrixSlotSpec['type'])=>{
   const next=slots.map(s=>s.slotId===slotId?{...s,type}:s);
   return !next.some((s,i)=>i>0&&isObjectiveType(s.type)&&!isObjectiveType(next[i-1].type));
 };
 for(const type of typeNames){
  if(!canPlace(type))continue;
  for(const level of [1,2,3] as const){
   for(const r of bridge.questionRevisionCandidates({old,type,level,score:old.score,scope,period,unit})){
    const id=r.officialYccdId;
    if(!id)continue;
    const entry=allowed[id]??(allowed[id]={id,text:r.yccdTextFromSource||r.lessonTitle||id,types:{}});
    const levels=entry.types[type]??(entry.types[type]=[]);
    if(!levels.includes(level))levels.push(level);
   }
  }
 }
 return {slotId:old.slotId,score:old.score,current:{yccdId:old.officialYccdId||'',type:old.type,level:old.level},yccds:Object.values(allowed).sort((a,b)=>Number(b.id===old.officialYccdId)-Number(a.id===old.officialYccdId)||a.text.localeCompare(b.text,'vi'))};
}

/** Draft transaction: only explicitly selected positions may be replaced. Neither this
 * function nor its API route writes to the exam store or remembers unconfirmed usage. */
export async function previewV6QuestionRevision(args:{exam:MathExam;userId:string;change:{slotId:string;yccdId:string;type:MatrixSlotSpec['type'];level:MatrixSlotSpec['level'];score?:number;variantIndex?:number};historyExams?:Array<Record<string,unknown>>}){
 const {exam,change,userId}=args;
 if(exam.userId!==userId||exam.generationSource!=='v6_bank')throw new Error('Chỉ hỗ trợ sửa đề V6 thuộc tài khoản hiện tại.');
 const original=exam.matrixSpecificationTable||[];
 const target=original.find(s=>s.slotId===change?.slotId);
 if(!target||target.isLocked||!['mcq','true_false','matching','fill_blank','short_answer','essay','vertical_calc'].includes(change.type)||![1,2,3].includes(change.level)||typeof change.yccdId!=='string'||!change.yccdId.trim())throw new Error('YCCĐ, dạng câu, mức độ hoặc vị trí không hợp lệ / đang khóa.');
 // Changing the score would require changing another position. Deliberately unsupported.
 if(change.score!==undefined&&Math.abs(change.score-target.score)>1e-8)throw new Error('Thay một câu không được làm thay đổi tổng điểm. Vui lòng giữ điểm gốc.');
 // Keeping the three criteria unchanged is allowed: replace the *question*,
 // not its approved curriculum classification. Teacher confirmation remains mandatory.
 const options=await listV6QuestionRevisionOptions({exam,userId,slotId:target.slotId});
 const eligible=options.yccds.find(x=>x.id===change.yccdId)?.types[change.type]?.includes(change.level);
 if(!eligible)throw new Error('Tổ hợp YCCĐ, mức độ và dạng câu không khả dụng trong ngân hàng cho kỳ này.');
 const bridge=await getV6Bridge(),scope=policyScope(exam.config),period=configPeriod(exam.config);
 const unit=original.find(s=>isObjectiveType(s.type)&&s.objectiveUnit)?.objectiveUnit||.5;
 const rows=bridge.questionRevisionCandidates({old:target,type:change.type,level:change.level,score:target.score,scope,period,unit,yccdId:change.yccdId});
 let last='';
 const offset=Math.min(2,Math.max(0,Math.trunc(change.variantIndex||0)));
 for(const r of [...rows.slice(offset),...rows.slice(0,offset)].slice(0,5)){
  const candidate:MatrixSlotSpec={...target,topic:r.topic,subtopic:r.lessonTitle,learningObjective:r.yccdTextFromSource,officialYccdId:r.officialYccdId,lessonIds:r.requiredLessonIds,taskDescription:r.solutionStructure,mathType:r.solutionStructure,taskType:r.solutionStructure,type:r.type,level:change.level,assessmentSkill:r.v6.primarySkill,assessmentContent:r.solutionStructure,knowledgeFacet:r.v6.facet,requiresVisual:r.requiresVisual,objectiveUnit:isObjectiveType(change.type)?unit:undefined,objectiveItemCount:isObjectiveType(change.type)?target.score/unit:undefined,subItemSpecs:(r.subItemSpecs||[]).map((x:any)=>({...x,...(typeof x.score==='number'?{score:x.score*target.score/r.question.score}:{})})),secondaryLearningObjectives:r.additionalYccd?.map((x:any)=>x.text)||[],isCustomized:true};
  // NEVER re-sort other slots: their order and IDs must remain byte-for-byte stable.
  const slots=original.map(s=>s.slotId===target.slotId?candidate:s);
  const count=(l:number)=>slots.filter(s=>s.level===l).length,points=(l:number)=>slots.filter(s=>s.level===l).reduce((n,s)=>n+s.score,0);
  const objective=slots.filter(s=>isObjectiveType(s.type));
  const objectivePoints=objective.reduce((n,s)=>n+s.score,0);
  const config:ExamConfig={...exam.config,mcqCount:objective.length,essayCount:slots.length-objective.length,format:objective.length===slots.length?'mcq_only':objective.length?'mcq_and_essay':'essay_only',mcqTotalPoints:objectivePoints,essayTotalPoints:10-objectivePoints,levelQuestionCounts:{level1:count(1),level2:count(2),level3:count(3)},levelDistribution:{level1:exam.config.levelRatioMode==='score_points'?points(1)*10:count(1)*100/slots.length,level2:exam.config.levelRatioMode==='score_points'?points(2)*10:count(2)*100/slots.length,level3:exam.config.levelRatioMode==='score_points'?points(3)*10:count(3)*100/slots.length}};
  const matrix=deriveMatrixRowsFromSpecificationSlots(slots,exam.matrix);
  try{
   const revised=await reviseV6Matrix({exam,matrix,userId,historyExams:args.historyExams,revisionConfig:config,forceReplaceSlotId:target.slotId});
   if(revised.retainedOrders.length!==original.length-1||revised.retainedOrders.includes(target.order))throw new Error('Đề xuất sửa ngoài vị trí được chọn. Không áp dụng.');
   // Confirm all code variants retain every unrelated question AND its rubric.
   const before=exam.examCodes?.length?exam.examCodes:[{code:'101',questions:exam.questions,gradingGuide:exam.gradingGuide}];
   for(let ci=0;ci<before.length;ci++){
    const oldCode=before[ci],next=revised.exam.examCodes?.[ci];
    if(!next||oldCode.code!==next.code)throw new Error('Mã đề bị thay đổi ngoài ý muốn.');
    for(let i=0;i<oldCode.questions.length;i++){
     if(oldCode.questions[i].order===target.order)continue;
     if(JSON.stringify(oldCode.questions[i])!==JSON.stringify(next.questions[i])||JSON.stringify(oldCode.gradingGuide[i])!==JSON.stringify(next.gradingGuide[i]))throw new Error('Một câu khác hoặc đáp án của nó đã thay đổi. Đã hủy phương án.');
    }
   }
   return {...revised,baseUpdatedAt:exam.updatedAt,baseMatrixVersion:exam.approvedMatrixVersion,changedOrders:[target.order],retainedOrders:revised.retainedOrders,originalOrder:target.order};
  }catch(e){last=e instanceof Error?e.message:String(e);if(last.includes('nội dung đã sửa ngoài ngân hàng')||last.includes('Một câu khác'))throw e;}
 }
 throw new Error('Chưa tìm được câu thay thế hợp lệ mà không tác động câu khác. '+last);
}
