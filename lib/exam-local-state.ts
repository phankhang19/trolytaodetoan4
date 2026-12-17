import type { MathExam } from './types';
import { readAccountLocal, updateAccountLocal } from './account-local-store';
export type ExamDeviceState = {
  exams: MathExam[];
  deleted: string[];
  forceOverwrite: string[];
  cursor?: string;
  cloudComplete?: boolean;
  fetchedAt?: number;
  cloudConfirmed?: boolean;
};
export function emptyExamDeviceState(): ExamDeviceState { return {exams:[],deleted:[],forceOverwrite:[]}; }
export function sortDeviceExams(exams: MathExam[]): MathExam[] {return [...exams].sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')));}
export function mergeRemoteExamPage(state: ExamDeviceState, remote: MathExam[], uid: string): ExamDeviceState {
  const map=new Map(state.exams.filter(e=>e.userId===uid&&!state.deleted.includes(e.id)).map(e=>[e.id,e]));
  for(const exam of remote){
    if(exam.userId!==uid||state.deleted.includes(exam.id))continue;
    const local=map.get(exam.id);
    if(local?.syncPending)continue;
    if(local&&Number(local.serverVersion||0)>Number(exam.serverVersion||0))continue;
    // Keep full local snapshots and images when the cloud has only their metadata.
    if(local){
      const versions=new Map((local.versionHistory||[]).map(v=>[v.versionId,v]));
      const versionHistory=(exam.versionHistory||[]).map(v=>v.questions?.length?v:versions.get(v.versionId)?.questions?.length?{...v,...versions.get(v.versionId)}:v);
      map.set(exam.id,{...exam,versionHistory});
    }else map.set(exam.id,exam);
  }
  return {...state,exams:sortDeviceExams([...map.values()])};
}
export async function loadExamDeviceState(uid:string):Promise<ExamDeviceState>{
  const cached=await readAccountLocal<ExamDeviceState>(uid,'exam-library');
  if(cached)return {...emptyExamDeviceState(),...cached,exams:cached.exams.filter(e=>e.userId===uid)};
  let old: MathExam[]=[];
  try{const raw=localStorage.getItem('tro_ly_toan4_exams_v2_'+uid);const arr=raw?JSON.parse(raw):[];if(Array.isArray(arr))old=arr.filter(e=>e&&e.userId===uid);}catch{}
  return updateAccountLocal<ExamDeviceState>(uid,'exam-library',prev=>prev||{...emptyExamDeviceState(),exams:sortDeviceExams(old)});
}
export function mutateExamDeviceState(uid:string,update:(state:ExamDeviceState)=>ExamDeviceState):Promise<ExamDeviceState>{return updateAccountLocal<ExamDeviceState>(uid,'exam-library',prev=>update(prev||emptyExamDeviceState()));}
