/** Browser/Isomorphic V6 integration surface (35), mirror of server-bank/v6/app-bridge.mjs. */
import {loadFlexibleBank,inspectFeasibility,createFlexiblePlan,assembleFlexible} from './flex.mjs';
import {equivalenceKey,recordEligible,isRealWorld} from './selection.mjs';
import {fail,clone} from './common.mjs';
import {usageForExam,mergeUsage,matrixFingerprint,questionContentKey} from './history.mjs';
import {setV6StaticData,hasV6StaticData,clearV6StaticData} from './runtime-data.mjs';

let bank;
export function initBrowserV6Runtime(staticPayload) {
  setV6StaticData(staticPayload);
  bank = undefined;
  return getRuntimeBank();
}
export function isBrowserV6RuntimeReady() {
  return Boolean(bank && hasV6StaticData());
}
export function resetRuntimeBank() {
  bank = undefined;
  clearV6StaticData();
}
export const getRuntimeBank=()=>bank??(bank=loadFlexibleBank());
const norm=s=>String(s??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/đ/g,'d').toLowerCase();
export function parseSupportedPreferences(config,slots){
 const text=norm(config.additionalRequirements),n=(config.mcqCount??0)+(config.essayCount??0),warnings=[];const request={};
 const words={mot:1,hai:2,ba:3,bon:4,nam:5,sau:6,bay:7,tam:8,chin:9,muoi:10};
 const number=x=>/^\d+$/.test(x)?Number(x):words[x];
 const count='(\\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)';
 // Keep separate visual/real-world quotas (including a second unnumbered request).
 const clauses=text.replace(/\bva\s+(?=(?:(?:\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s*(?:cau|bai|ma de)\b|(?:khong|uu tien|bo sung|them|can|muon)\b|(?:cau hoi |bai toan |cau )?(?:thuc te|thuc tien)\b))/g,'; ').split(/[;,.!?\n]+/).map(x=>x.trim()).filter(Boolean);
 const negativeVisual=clauses.some(c=>/\b(?:khong|bo|loai bo) (?:can |them |co |dung |chen |su dung )?(?:hinh anh|hinh ve|hinh minh hoa|minh hoa|so do|bieu do)/.test(c));
 const negativeReal=clauses.some(c=>/\bkhong (?:can |them |co |dung )?(?:cau hoi |bai toan |cau )?(?:thuc te|thuc tien)/.test(c));
 const real=/thuc te|thuc tien|gan (?:voi )?(?:doi song|cuoc song)|tinh huong (?:doi song|cuoc song)/;
 const image=/hinh anh|hinh ve|hinh minh hoa|minh hoa|so do|bieu do/;
 const ask=c=>/them|bo sung|uu tien|tang|nhieu|can|muon|co |it nhat|yeu cau/.test(c)||new RegExp(count+'\\s*cau').test(c)||/^(?:cau hoi |bai toan |cau )?(?:thuc te|thuc tien)$/.test(c);
 for(const clause of clauses){
  const codes=clause.match(new RegExp('\\b'+count+'\\s*ma\\s*de\\b'));if(codes)request.codeCount=number(codes[1]);
  const explicit=clause.match(new RegExp('(?:it nhat\\s*)?'+count+'\\s*(?:cau(?: hoi)?|bai(?: toan)?)'));
  const qty=explicit?number(explicit[1]):undefined;
  if(!/\bkhong\b/.test(clause)&&ask(clause)){
   if(image.test(clause)){const min=qty??Math.min(n,2);request.minVisualQuestions=Math.max(request.minVisualQuestions??0,min);if(qty===undefined)warnings.push(`Ưu tiên ít nhất ${min} câu có hình phục vụ nhiệm vụ toán học.`);}
   if(real.test(clause)){const min=qty??Math.min(n,/nhieu|tang/.test(clause)?Math.ceil(n/2):3);request.minRealWorldQuestions=Math.max(request.minRealWorldQuestions??0,min);if(qty===undefined)warnings.push(`Ưu tiên ít nhất ${min} câu gắn với thực tiễn.`);}
  }
 }
 if(negativeVisual){if(request.minVisualQuestions)fail('Yêu cầu vừa thêm hình vừa không có hình; cần xác nhận lại.',{code:'VISUAL_CONFLICT'});request.filters={...request.filters,requiresVisual:false};if(slots){if(slots.some(s=>s.requiresVisual===true))fail('Yêu cầu không hình mâu thuẫn đặc tả đã chọn hình.',{code:'VISUAL_CONFLICT'});slots=slots.map(s=>({...s,requiresVisual:false}));}}
 if(negativeReal){if(request.minRealWorldQuestions)fail('Yêu cầu về bài toán thực tế mâu thuẫn.',{code:'REAL_WORLD_CONFLICT'});request.filters={...request.filters,realWorld:false};if(slots){if(slots.some(s=>s.realWorld===true))fail('Yêu cầu không thực tế mâu thuẫn đặc tả.',{code:'REAL_WORLD_CONFLICT'});slots=slots.map(s=>({...s,realWorld:false}));}}
 if(/sua anh|sua hinh|doi anh|doi hinh/.test(text))warnings.push('Sửa hình cụ thể trong trang sửa câu hỏi; dữ kiện hình phải được kiểm định lại.');
 if(text.trim()&&!/^(khong them|khong|none)$/.test(text.trim()))warnings.push('Đối chiếu các yêu cầu tự do còn lại trước khi duyệt đặc tả.');
 return {request,slots,warnings:[...new Set(warnings)]};
}
export function makeBankRequest({config,slots,seed,codeCount,extra={},history=[],historyExams=[],existingCodeQuestions=[]}){const b=getRuntimeBank(),c=clone(config);let ss=slots?clone(slots):undefined;const prefs=parseSupportedPreferences(c,ss);ss=prefs.slots;const req={...prefs.request,...extra,config:c,slots:ss,seed:String(seed??'app35'),codeCount:codeCount??extra.codeCount??prefs.request.codeCount??c.codeCount??1,history:[...history,...existingCodeQuestions],historyExams};
 if(existingCodeQuestions.length){if(!ss||existingCodeQuestions.length<ss.length)fail('Thiếu mã gốc để sinh mã tương đương',{code:'MISSING_ORIGINAL_CODE'});const ids=new Map(b.coreQuestions.map(q=>[q.id,q])),byFp=new Map(b.coreQuestions.map(q=>[q.contentFingerprint,q]));const original=existingCodeQuestions.slice(0,ss.length);ss=ss.map((s,i)=>{const q=original[i];let source=ids.get(q.id)||byFp.get(q.v6BankFingerprint)||byFp.get(q.contentFingerprint);if(!source){const hits=b.coreQuestions.filter(x=>questionContentKey(x.question)===questionContentKey(q));if(hits.length===1)source=hits[0];}if(!source)fail('Mã gốc không truy xuất được về ngân hàng V6; cần tạo lại theo đặc tả hoặc giáo viên thẩm định mã tương đương riêng',{code:'UNTRACEABLE_CODE',position:i+1});return {...s,equivalentSignature:equivalenceKey(source)};});req.slots=ss;req.codeCount=1;}
 return {req,warnings:prefs.warnings};}
export function planForApp(input,{solve=true}={}){const {req,warnings}=makeBankRequest(input),result=inspectFeasibility(getRuntimeBank(),req,{solve});if(!result.plan)return {...result,warnings:[...(result.warnings??[]),...warnings]};const p=result.plan;
 // Do not return the bank, answer keys, or candidate IDs to the browser.
 return {status:result.status,config:p.config,matrix:clone(p.matrix),matrixSpecificationTable:clone(p.matrixSpecificationTable),slots:result.slots.map(({position,teacherSlotId,groups,records,methods,filters,score,level,section})=>({position,teacherSlotId,groups,records,methods,filters,score,level,section})),warnings:[...result.warnings,...warnings],coverage:p.blocks[0].coverage,matrixReference:p.matrixReference,matrixFingerprint:p.matrixFingerprint};}
export function generateForApp(input){const {req,warnings}=makeBankRequest(input),bank=getRuntimeBank(),p=createFlexiblePlan(bank,req),result=assembleFlexible(bank,p,{approvedHash:p.approvalHash,history:req.history,historyExams:req.historyExams,excludedFingerprints:req.excludedFingerprints});const slots=input.slots??p.matrixSpecificationTable;
 const versions=result.versions.map(v=>{const q=v.questions.map((q,i)=>({...q,order:i+1,slotId:slots[i].slotId,matrixSlotId:slots[i].slotId,matrixRowId:slots[i].rowId}));const g=v.grading.map((g,i)=>({...g,questionId:q[i].id,questionOrder:i+1}));return {code:v.code,questions:q,gradingGuide:g,isApproved:false};});
 const previous=(input.historyExams??[]).filter(e=>input.examId&&e.id===input.examId).map(e=>usageForExam(bank,e));const usageHistory=mergeUsage(...previous,usageForExam(bank,{questions:versions[0].questions,examCodes:versions,matrixSpecificationTable:slots}),{matrixFingerprints:[p.matrixFingerprint]});
 const c=p.config;return {usageHistory,matrixFingerprint:matrixFingerprint(slots)??p.matrixFingerprint,config:c,matrix:input.matrix??p.matrix,matrixSpecificationTable:slots,versions,coverage:p.blocks[0].coverage,diagnostics:p.diagnostics[0],warnings:[...p.warnings,...warnings],bankVersion:p.version,planHash:p.approvalHash};}

/** Re-plan only changed specification slots. Never relabel existing mathematical tasks.
 * Kept bank identities are explicitly locked, and all old questions remain excluded
 * from replacement slots. Every parallel code is solved independently with shared
 * equivalence signatures for replacements; no partially revised exam is returned. */
export async function reviseForApp({exam,matrix,slots,config,historyExams=[],seed,forceReplaceSlotId}){
 const {prepareHistory}=await import('./history.mjs');
 const {canonical}=await import('./common.mjs');
 const bank=getRuntimeBank(),byFp=new Map(bank.coreQuestions.map(q=>[q.contentFingerprint,q]));
 const oldSlots=exam.matrixSpecificationTable??[],oldVersions=Array.isArray(exam.examCodes)&&exam.examCodes.length?exam.examCodes:[{code:'101',questions:exam.questions,gradingGuide:exam.gradingGuide}];
 if(!oldSlots.length)fail('Thiếu bảng đặc tả gốc, không thể xác định vị trí cần thay an toàn.');
 const semantic=s=>canonical(Object.fromEntries(Object.entries(s).filter(([k])=>!['rowId','rowIndex','slotId','order','positionOrder','questionTypeName','isCustomized','isLocked','officialYccdCitation'].includes(k))));
 // A teacher may request a different verified V6 question while keeping the
 // same YCCD/level/type. Reserve this original slot so semantic fallback can
 // never move its previous question into another position.
 const used=new Set(),retained=slots.map((s,i)=>{
  if(forceReplaceSlotId&&s.slotId===forceReplaceSlotId)return -1;
  let j=oldSlots.findIndex((o,k)=>!used.has(k)&&o.slotId!==forceReplaceSlotId&&o.slotId===s.slotId&&semantic(o)===semantic(s));
  if(j<0)j=oldSlots.findIndex((o,k)=>!used.has(k)&&o.slotId!==forceReplaceSlotId&&semantic(o)===semantic(s));
  if(j>=0)used.add(j);return j;
 });
 const prepared=prepareHistory(bank,{historyExams:[...historyExams,exam]});
 const blocked=new Set(prepared.excludedFingerprints),versions=[],signatures=new Map();let warnings=[],lastResult;
 for(const previous of oldVersions){
  const keep=new Map(),exclude=new Set(blocked);
  const constrained=slots.map((s,i)=>{const j=retained[i];if(j<0)return {...s,...(signatures.has(i)?{equivalentSignature:signatures.get(i)}:{})};const q=previous.questions.find(q=>q.matrixSlotId===oldSlots[j].slotId)||previous.questions[j];const r=byFp.get(q?.v6BankFingerprint);const g=previous.gradingGuide.find(g=>g.questionId===q?.id)||previous.gradingGuide[j];
   if(!r||!g||questionContentKey(q)!==questionContentKey(r.question))fail(`Câu ${j+1}, mã ${previous.code}: nội dung đã sửa ngoài ngân hàng. Cần thẩm định riêng trước khi đổi đặc tả; hệ thống không tự ý thay câu không liên quan.`,{code:'RETAINED_QUESTION_UNTRACEABLE'});
   keep.set(i,{q,g});exclude.delete(r.contentFingerprint);return {...s,lockedQuestionId:r.id};});
  // The usage index may include another record with identical visible content.
  // Remove aliases of kept identities only; in-exam conflict checks still protect them.
  const keys=new Set([...keep.values()].map(x=>questionContentKey(byFp.get(x.q.v6BankFingerprint).question)));
  for(const fp of [...exclude]){const r=byFp.get(fp);if(r&&keys.has(questionContentKey(r.question)))exclude.delete(fp);}
  lastResult=generateForApp({config:{...config,codeCount:1},matrix,slots:constrained,seed:`${seed}:${previous.code}`,codeCount:1,extra:{maxAttempts:5000,excludedFingerprints:[...exclude],recentTaskUses:prepared.recentTaskUses,recentMethodUses:prepared.recentMethodUses}});
  const v=lastResult.versions[0];
  const questions=v.questions.map((q,i)=>{const old=keep.get(i);if(old&&q.v6BankFingerprint!==old.q.v6BankFingerprint)fail('Câu giữ nguyên bị thay đổi.',{code:'RETAINED_QUESTION_CHANGED'});if(!old){const r=byFp.get(q.v6BankFingerprint);if(!r)fail('Thiếu truy xuất nguồn câu thay thế.');signatures.set(i,equivalenceKey(r));blocked.add(r.contentFingerprint);}return {...(old?.q??q),order:i+1,slotId:slots[i].slotId,matrixSlotId:slots[i].slotId,matrixRowId:slots[i].rowId};});
  const gradingGuide=v.gradingGuide.map((g,i)=>({...keep.get(i)?.g??g,questionId:questions[i].id,questionOrder:i+1}));
  versions.push({code:previous.code,questions,gradingGuide,isApproved:false});warnings.push(...lastResult.warnings);
 }
 const visible=new Set();for(const v of versions)for(const q of v.questions){const k=questionContentKey(q);if(visible.has(k))fail('Trùng câu giữa các mã đề sau điều chỉnh.');visible.add(k);}
 return {...lastResult,config,matrix,matrixSpecificationTable:slots,versions,warnings:[...new Set(warnings)],usageHistory:mergeUsage(usageForExam(bank,exam),usageForExam(bank,{questions:versions[0].questions,examCodes:versions,matrixSpecificationTable:slots})),retainedOrders:retained.flatMap((j,i)=>j>=0?[i+1]:[])};
}

/** Return distinct actual curriculum/skill specifications, not arbitrary relabels. */
export function questionRevisionCandidates({old,type,level,score,scope,period,unit,exact,yccdId}){
 const groups=new Map();const objective=['mcq','true_false','matching','fill_blank','short_answer'].includes(type);
 for(const r of getRuntimeBank().coreQuestions){
  if(r.topic!==old.topic||r.type!==type||(yccdId&&r.officialYccdId!==yccdId)||old.realWorld===true&&!isRealWorld(r)||exact&&(r.officialYccdId!==old.officialYccdId||r.requiresVisual!==old.requiresVisual))continue;
  if(!recordEligible(r,{section:objective?'TN':'TL',level,score,professionalLayout:true,objectiveUnit:objective?unit:undefined,filters:{}},scope,period))continue;
  const k=JSON.stringify([r.officialYccdId,r.requiredLessonIds,r.v6.primarySkill,r.requiresVisual,r.subItemSpecs?.length||0,r.solutionStructure]);
  if(!groups.has(k))groups.set(k,r);
 }
 const rank=r=>Number(r.officialYccdId===old.officialYccdId)*12+Number(r.v6.primarySkill===old.assessmentSkill)*8+Number(r.requiredLessonIds.some(l=>old.lessonIds.includes(l)))*4+Number(r.requiresVisual===old.requiresVisual)*2;
 return [...groups.values()].sort((a,b)=>rank(b)-rank(a));
}
