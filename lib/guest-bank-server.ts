import { createHash, randomUUID } from 'node:crypto';
import { guestUid, mergeGuestUsage, sanitizeGuestUsage, type GuestUsageEntry } from './guest-session';
import { verifyFirebaseAuthHeaderAsync, type FirebaseAuthVerificationResult } from './firebase-server-auth';
import type { MathExam } from './types';
/** Explicitly scoped admission; never use for account APIs or Firestore. */
export async function verifyBankAccess(req:Request):Promise<FirebaseAuthVerificationResult & {isGuest:boolean}> {
  const token=req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  const uid=guestUid(token);
  if(uid)return {authenticated:true,uid,isGuest:true};
  return {...await verifyFirebaseAuthHeaderAsync(req),isGuest:false};
}
const cache=new Map<string,{time:number;entries:GuestUsageEntry[]}>();
const locks=new Map<string,Promise<unknown>>();
const MAX=300, TTL=24*60*60*1000;
function key(uid:string){return createHash('sha256').update(uid).digest('hex');}
function prune(){for(const [k,v] of cache)if(Date.now()-v.time>TTL)cache.delete(k);while(cache.size>MAX)cache.delete(cache.keys().next().value!);}
export function guestHistory(uid:string,provided:unknown=[]):GuestUsageEntry[]{prune();return mergeGuestUsage(cache.get(key(uid))?.entries,provided);}
export function rememberGuestExam(uid:string,exam:MathExam,provided:unknown=[]):GuestUsageEntry[]{
  const usage=sanitizeGuestUsage(exam.v6UsageHistory);
  const entries=mergeGuestUsage(guestHistory(uid,provided),usage?[{id:randomUUID(),updatedAt:new Date().toISOString(),v6UsageHistory:usage}]:[]);
  const k=key(uid);cache.delete(k);cache.set(k,{time:Date.now(),entries});prune();return entries;
}
/** Serialize generation and committed revisions per device, not globally. */
export async function withGuestLock<T>(uid:string,action:()=>Promise<T>):Promise<T>{
  const k=key(uid),prev=locks.get(k)||Promise.resolve();
  const next=prev.catch(()=>{}).then(action);locks.set(k,next);
  try{return await next;}finally{if(locks.get(k)===next)locks.delete(k);}
}

// Bounded rate control for anonymous resource-intensive endpoints, per token and globally.
const requestWindows=new Map<string,{start:number;count:number}>();
export function allowGuestRequest(uid:string,path:string):boolean {
  const now=Date.now(), bucket=path.endsWith('generate-exam')?'gen':path.endsWith('parse-file')?'upload':'other';
  for(const [k,v] of requestWindows)if(now-v.start>=60_000)requestWindows.delete(k);
  const ids=[`global:${bucket}`,`${key(uid)}:${bucket}`];
  const limits=bucket==='gen'?[80,12]:bucket==='upload'?[30,5]:[240,50];
  if(ids.some((id,i)=>(requestWindows.get(id)?.count||0)>=limits[i]))return false;
  for(const id of ids){const v=requestWindows.get(id);requestWindows.set(id,v?{...v,count:v.count+1}:{start:now,count:1});}
  return true;
}
