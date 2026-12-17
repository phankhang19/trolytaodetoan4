import type {MathExam,PersonalQuestionBankItem,TeacherProfile} from './types';
import {auth,readCloudAccountBackup,readLocalBankBackup,saveQuestionBankItemsToFirestore,readPersonalQuestionBankLocal} from './firebase';
import {readAccountLocal} from './account-local-store';
import {loadExamDeviceState,sortDeviceExams} from './exam-local-state';
import {normalizePresentation} from './presentation-preferences';
import {sanitizeSvgMarkup} from './exam-rules';

export interface AccountBackup {
  schema:'toan4-account-backup-v2'; exportedAt:string; user:string;
  scope:'account'|'device'|'partial'; issues:string[];
  profile:Partial<TeacherProfile>|null; exams:MathExam[]; personalQuestionBank:PersonalQuestionBankItem[];
}
const PROFILE_FIELDS = ['displayName','gender','honorific','schoolName','className','defaultClassName','schoolYear','aiTone','preferredAiTone','defaultDuration','taughtUpToLessonId','savedTemplates','savedIllustrations','grade','themeMode','systemFont','systemFontSize','examFont','examFontSize','hasSeenQuickGuide'] as const;
function record(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function nonEmpty(v:unknown):v is string{return typeof v==='string'&&v.trim().length>0;}
function finite(v:unknown):v is number{return typeof v==='number'&&Number.isFinite(v);}
function assertUid(uid:string){if(!uid||auth.currentUser?.uid!==uid)throw new Error('Tài khoản đã thay đổi. Vui lòng đăng nhập lại trước khi thao tác dữ liệu.');}
/** Only teacher-editable settings travel in a backup; never credentials, roles,
 * authentication state, server-owned counters or tokens. */
export function exportProfileSettings(input:unknown):Partial<TeacherProfile>|null {
  if(!record(input))return null;
  const out:Record<string,unknown>={};
  for(const field of PROFILE_FIELDS){const value=input[field];if(value===undefined)continue;
    if(field==='savedTemplates'){if(Array.isArray(value))out[field]=value.filter(v=>record(v)&&nonEmpty(v.id)&&nonEmpty(v.name)&&finite(v.durationMinutes)&&v.durationMinutes>0&&finite(v.mcqCount)&&v.mcqCount>=0&&finite(v.essayCount)&&v.essayCount>=0&&finite(v.startLessonId)&&finite(v.endLessonId)&&v.startLessonId>=1&&v.endLessonId<=73&&v.startLessonId<=v.endLessonId&&record(v.levelDistribution)&&['level1','level2','level3'].every(k=>finite((v.levelDistribution as Record<string,unknown>)[k])));continue;}
    if(field==='savedIllustrations'){if(Array.isArray(value))out[field]=value.filter(v=>record(v)&&nonEmpty(v.id)&&nonEmpty(v.title));continue;}
    if(field==='defaultDuration'||field==='taughtUpToLessonId'||field==='systemFontSize'||field==='examFontSize'){if(finite(value))out[field]=value;continue;}
    if(field==='hasSeenQuickGuide'){if(typeof value==='boolean')out[field]=value;continue;}
    if(typeof value==='string')out[field]=value.slice(0,field==='displayName'?128:500);
  }
  if(out.defaultDuration!==undefined)out.defaultDuration=Math.min(180,Math.max(1,Math.round(Number(out.defaultDuration))));
  if(out.taughtUpToLessonId!==undefined)out.taughtUpToLessonId=Math.min(73,Math.max(1,Math.round(Number(out.taughtUpToLessonId))));
  if(out.gender!==undefined&&!['Nam','Nữ','Không chia sẻ'].includes(String(out.gender)))delete out.gender;
  for(const f of ['aiTone','preferredAiTone'])if(out[f]!==undefined&&!['academic','friendly'].includes(String(out[f])))delete out[f];
  const normalized=normalizePresentation(out as Partial<TeacherProfile>);
  for(const f of ['themeMode','systemFont','systemFontSize','examFont','examFontSize'] as const)if(out[f]!==undefined)out[f]=normalized[f];
  return out as Partial<TeacherProfile>;
}
function bankKey(item:PersonalQuestionBankItem):string{
  const q=item.question;return JSON.stringify([q.content?.normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase(),q.type,q.options,q.trueFalseItems,q.matchingPairs,q.fillBlankItems,q.verticalExpressions,q.subItems,q.diagramSvg||q.svgDiagram?.svgMarkup]);
}
function mergeBank(items:PersonalQuestionBankItem[]):PersonalQuestionBankItem[]{const map=new Map<string,PersonalQuestionBankItem>();for(const q of items)if(q?.question?.content?.trim())map.set(bankKey(q),q);return [...map.values()];}
export function mergeBackupExams(remote:MathExam[],local:MathExam[],uid:string,deleted:string[]=[]):MathExam[]{
  const records=new Map<string,MathExam>();const tombstones=new Set(deleted);
  for(const e of [...remote,...local]){
    if(e.userId!==uid||tombstones.has(e.id))continue;
    const old=records.get(e.id);
    if(!old){records.set(e.id,e);continue;}
    const chooseLocal=!!e.syncPending||(!old.syncPending&&(Number(e.serverVersion||0)>Number(old.serverVersion||0)||(Number(e.serverVersion||0)===Number(old.serverVersion||0)&&String(e.updatedAt||'')>=String(old.updatedAt||''))));
    const versions=new Map((old.versionHistory||[]).map(v=>[v.versionId,v]));
    for(const v of e.versionHistory||[])if(!versions.has(v.versionId)||v.questions?.length)versions.set(v.versionId,v);
    records.set(e.id,{...(chooseLocal?e:old),versionHistory:[...versions.values()].sort((a,b)=>String(b.savedAt||b.createdAt||'').localeCompare(String(a.savedAt||a.createdAt||'')))});
  }
  return sortDeviceExams([...records.values()]);
}
/** The cloud read is opt-in and paginated. A failed page never becomes a claim
 * of a full backup. Re-read the device after the scan to capture pending edits. */
export async function createAccountBackup(uid:string,currentProfile:TeacherProfile|null,visibleExams:MathExam[],includeCloud:boolean):Promise<AccountBackup>{
  assertUid(uid);
  const cloud=includeCloud?await readCloudAccountBackup(uid):{exams:[],bank:[],profile:null,issues:[]};
  assertUid(uid);
  const [device,bank,profileState]=await Promise.all([loadExamDeviceState(uid),readLocalBankBackup(uid),readAccountLocal<{profile:TeacherProfile;pending:boolean}>(uid,'profile')]);
  assertUid(uid);
  const profile=profileState?.pending?profileState.profile:(cloud.profile&&String(cloud.profile.updatedAt||'')>String((profileState?.profile||currentProfile)?.updatedAt||'')?cloud.profile:profileState?.profile||currentProfile||cloud.profile);
  const local=mergeBackupExams(visibleExams,device.exams,uid,device.deleted);
  const exams=mergeBackupExams(cloud.exams,local,uid,device.deleted);
  const deleted=new Set(bank.deleted),deletedKeys=new Set(bank.deletedKeys);
  const allBank=mergeBank([...(cloud.profile?.personalQuestionBank||[]),...cloud.bank,...bank.items].filter(item=>(!item.userId||item.userId===uid)&&!deleted.has(item.id)&&!deletedKeys.has(bankKey(item))));
  const issues=[...cloud.issues];
  if(!includeCloud)issues.push('Bản sao lưu chỉ chứa dữ liệu đã lưu trên thiết bị; không bao gồm dữ liệu đám mây chưa tải.');
  if(exams.some(e=>e.versionHistory?.some(v=>v.storedInSubcollection&&!v.questions?.length&&Number(v.questionsCount||v.totalQuestions||0)>0)))issues.push('Một số phiên bản đề chỉ có thông tin tóm tắt.');
  if(exams.some(e=>[...e.questions,...(e.examCodes||[]).flatMap(c=>c.questions||[]),...(e.versionHistory||[]).flatMap(v=>v.questions||[])].some(q=>q.imageSyncPending||q.customImageUrl?.startsWith('__ASSET_REF__:')||(q.customImageAssetId&&!q.customImageUrl))))issues.push('Một số ảnh chưa đồng bộ hoặc chưa tải được.');
  return {schema:'toan4-account-backup-v2',exportedAt:new Date().toISOString(),user:uid,scope:includeCloud?(issues.length?'partial':'account'):'device',issues:[...new Set(issues)],profile:exportProfileSettings(scrubImages(profile)),exams:scrubImages(exams),personalQuestionBank:scrubImages(allBank)};
}
function safeTree(value:unknown,depth=0):void{
  if(depth>100)throw new Error('Cấu trúc sao lưu quá sâu.');
  if(Array.isArray(value)){for(const x of value)safeTree(x,depth+1);return;}
  if(record(value)){for(const [k,v] of Object.entries(value)){if(['__proto__','constructor','prototype'].includes(k))throw new Error('Tệp chứa trường dữ liệu không an toàn.');safeTree(v,depth+1);}}
}
const VALID_TYPES=new Set(['mcq','true_false','matching','fill_blank','short_answer','essay','word_problem','vertical_calc']);
function validateQuestion(q:unknown){if(!record(q)||!nonEmpty(q.id)||!nonEmpty(q.content)||!finite(q.score)||q.score<0||!finite(q.order)||q.order<1||!VALID_TYPES.has(String(q.type)))throw new Error('Tệp sao lưu chứa câu hỏi không hợp lệ.');}
function validateGrading(g:unknown){if(!record(g)||!nonEmpty(g.questionId)||!finite(g.questionOrder)||!finite(g.score)||typeof g.answerSummary!=='string')throw new Error('Tệp sao lưu chứa đáp án không hợp lệ.');}
function validateExam(e:unknown,uid:string):asserts e is MathExam {
  if(!record(e)||!nonEmpty(e.id)||!nonEmpty(e.title)||e.userId!==uid||!Array.isArray(e.questions)||!Array.isArray(e.gradingGuide)||!Array.isArray(e.matrix)||!record(e.config))throw new Error('Tệp sao lưu chứa đề không hợp lệ hoặc không thuộc tài khoản hiện tại.');
  for(const q of e.questions)validateQuestion(q);for(const g of e.gradingGuide)validateGrading(g);
  if(e.examCodes!==undefined){if(!Array.isArray(e.examCodes))throw new Error('Danh sách mã đề không hợp lệ.');for(const c of e.examCodes){if(!record(c)||!nonEmpty(c.code)||!Array.isArray(c.questions)||!Array.isArray(c.gradingGuide))throw new Error('Mã đề không hợp lệ.');c.questions.forEach(validateQuestion);c.gradingGuide.forEach(validateGrading);}}
  if(e.versionHistory!==undefined){if(!Array.isArray(e.versionHistory))throw new Error('Lịch sử phiên bản không hợp lệ.');for(const v of e.versionHistory){if(!record(v)||!nonEmpty(v.versionId))throw new Error('Phiên bản đề không hợp lệ.');if(v.questions!==undefined){if(!Array.isArray(v.questions))throw new Error('Dữ liệu phiên bản không hợp lệ.');v.questions.forEach(validateQuestion);}if(v.gradingGuide!==undefined){if(!Array.isArray(v.gradingGuide))throw new Error('Đáp án phiên bản không hợp lệ.');v.gradingGuide.forEach(validateGrading);}}}
}
function scrubImages<T>(value:T):T{
  if(Array.isArray(value))return value.map(v=>scrubImages(v)) as T;
  if(!record(value))return value;
  const out:Record<string,unknown>={};
  for(const [key,v] of Object.entries(value)){
    if(/^(apiKey|encryptedApiKey|idToken|refreshToken|accessToken|role|isAdmin)$/i.test(key))continue;
    if((key==='diagramSvg'||key==='svgMarkup')&&typeof v==='string'){out[key]=sanitizeSvgMarkup(v);continue;}
    if((key==='customImageUrl'||key==='imageUrl')&&typeof v==='string'&&!/^(https:\/\/|data:image\/(png|jpeg|jpg|webp);base64,|__ASSET_REF__:|__UNSYNCED_IMAGE__:)/i.test(v))continue;
    out[key]=scrubImages(v);
  }
  return out as T;
}
export function parseAccountBackup(text:string,uid:string):AccountBackup{
  const input:unknown=JSON.parse(text);safeTree(input);
  if(!record(input)||input.user!==uid||!Array.isArray(input.exams))throw new Error('Chỉ khôi phục tệp sao lưu hợp lệ của chính tài khoản Google đang đăng nhập.');
  if(input.schema!==undefined&&input.schema!=='toan4-account-backup-v2')throw new Error('Phiên bản sao lưu không được hỗ trợ.');
  const exams:MathExam[]=[];const seen=new Set<string>();
  for(const e of input.exams){validateExam(e,uid);if(seen.has(e.id))throw new Error('Tệp chứa mã đề trùng nhau.');seen.add(e.id);exams.push(scrubImages(e));}
  const rawProfile=record(input.profile)?input.profile:null;
  const rawBank=input.personalQuestionBank??rawProfile?.personalQuestionBank??[];
  if(!Array.isArray(rawBank))throw new Error('Ngân hàng cá nhân không hợp lệ.');
  const bank:PersonalQuestionBankItem[]=[];
  for(const item of rawBank){if(!record(item)||!nonEmpty(item.id)||(item.userId!==undefined&&item.userId!==uid))throw new Error('Câu hỏi cá nhân không thuộc tài khoản hiện tại.');validateQuestion(item.question);validateGrading(item.grading);bank.push(scrubImages({...item,userId:uid} as unknown as PersonalQuestionBankItem));}
  const profile=exportProfileSettings(scrubImages(rawProfile));
  const scope=input.scope==='account'||input.scope==='device'||input.scope==='partial'?input.scope:'device';
  return {schema:'toan4-account-backup-v2',user:uid,scope,issues:Array.isArray(input.issues)?input.issues.filter((s):s is string=>typeof s==='string'):[],exportedAt:typeof input.exportedAt==='string'?input.exportedAt:'',profile,exams,personalQuestionBank:mergeBank(bank)};
}
/** Imports are new drafts; never transfer approval to a different restored revision
 * or overwrite an unseen cloud document by default. */
export function makeRestoredExam(raw:MathExam,uid:string,targetId:string,copy:boolean):MathExam {
  return {...raw,id:targetId,userId:uid,title:copy?`${raw.title} (Khôi phục)`:raw.title,workflowStatus:raw.questions.length?'Đề nháp':raw.workflowStatus==='Chưa tạo hoàn tất'?'Chưa tạo hoàn tất':'Đang chỉnh ma trận',approvedAt:undefined,approvedByUid:undefined,approvalStatusByCode:{},examCodes:raw.examCodes?.map(c=>({...c,isApproved:false,approvedAt:undefined,approvedByUid:undefined})),serverVersion:undefined,syncPending:true,updatedAt:new Date().toISOString()};
}
export async function restoreBackupBank(uid:string,items:PersonalQuestionBankItem[]){assertUid(uid);if(items.length)await saveQuestionBankItemsToFirestore(uid,items);return readPersonalQuestionBankLocal(uid);}
