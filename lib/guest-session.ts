/** Guest access is not Firebase authentication. Only the bank routes accept this token. */
import type { V6UsageHistory } from './types';
export const GUEST_KEY = 'toan4_guest_device_v2';
export const GUEST_HISTORY_LIMIT = 20;
export const GUEST_TTL = 30 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const guestUid = (token?: string | null): string | null => {
  const id=token?.startsWith('guest:')?token.slice(6):'';
  return UUID.test(id)?`guest:${id}`:null;
};
export function newGuestId():string {
  if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
let memoryToken: string | null=null;
export function getGuestToken(): string {
  if(memoryToken)return memoryToken;
  try { const old=localStorage.getItem(GUEST_KEY); if(guestUid(old))return memoryToken=old!; } catch {}
  const token=`guest:${newGuestId()}`;
  try {localStorage.setItem(GUEST_KEY,token);}catch{}
  return memoryToken=token;
}
const keys=['questionFingerprints','contentKeys','stemHashes','matrixFingerprints','templateHashes','conceptHashes','objectiveHashes','facetHashes','contextHashes','strategyHashes','ideaHashes'] as const;
export interface GuestUsageEntry { id:string; updatedAt:string; v6UsageHistory:V6UsageHistory }
export function sanitizeGuestUsage(value: unknown): V6UsageHistory | undefined {
  if(!value||typeof value!=='object')return;
  const v=value as Record<string,unknown>;
  const result=Object.fromEntries(keys.map(k=>[k,[...new Set((Array.isArray(v[k])?(v[k] as unknown[]).slice(0,600):[]).filter((x):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)))]])) as unknown as V6UsageHistory;
  return result.questionFingerprints.length||result.contentKeys.length||result.stemHashes.length||result.templateHashes?.length||result.conceptHashes?.length?result:undefined;
}
export function mergeGuestUsage(...groups:unknown[]):GuestUsageEntry[] {
  const entries=new Map<string,GuestUsageEntry>();
  for(const group of groups){if(!Array.isArray(group))continue;for(const raw of group.slice(0,60)){
    if(!raw||typeof raw!=='object')continue;
    const {id,updatedAt,v6UsageHistory}=raw as GuestUsageEntry;
    const usage=sanitizeGuestUsage(v6UsageHistory),time=Date.parse(updatedAt);
    if(typeof id!=='string'||!/^[a-zA-Z0-9:_-]{1,100}$/.test(id)||!usage||!Number.isFinite(time)||time<Date.now()-GUEST_TTL||time>Date.now()+60000)continue;
    const old=entries.get(id);
    const merged=Object.fromEntries(keys.map(k=>[k,[...new Set([...(old?.v6UsageHistory[k]||[]),...usage[k]])].slice(-600)])) as unknown as V6UsageHistory;
    entries.set(id,{id,updatedAt:old&&old.updatedAt>updatedAt?old.updatedAt:updatedAt,v6UsageHistory:merged});
  }}
  return [...entries.values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,GUEST_HISTORY_LIMIT);
}
const memory=new Map<string,GuestUsageEntry[]>();
let failedToPersistHistory = false;

export function readGuestUsage(token:string):GuestUsageEntry[] {
  let disk:unknown=[];try{disk=JSON.parse(localStorage.getItem(`${GUEST_KEY}:usage:${token}`)||'[]');}catch{}
  return mergeGuestUsage(disk,memory.get(token));
}
export function recordGuestUsage(token:string, entries:unknown):void {
  const next=mergeGuestUsage(readGuestUsage(token),entries);memory.set(token,next);
  try{
    localStorage.setItem(`${GUEST_KEY}:usage:${token}`,JSON.stringify(next));
    failedToPersistHistory = false;
  } catch {
    failedToPersistHistory = true;
    try { window.dispatchEvent(new Event('toan4:guest-history-storage-failed')); } catch { /* tests and SSR */ }
  }
}

/** Browser-level persistence is best effort; no cloud history for guests. */
export function canPersistGuestHistory(): boolean {
  try {
    if (typeof localStorage === 'undefined' || failedToPersistHistory) return false;
    const probe = `${GUEST_KEY}:probe`;
    localStorage.setItem(probe, '1');
    const ok = localStorage.getItem(probe) === '1';
    localStorage.removeItem(probe);
    return ok;
  } catch { return false; }
}
