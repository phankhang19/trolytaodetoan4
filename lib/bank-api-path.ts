/** V6 operations are available through scoped bank API routes. */
export function bankApiPath(_uid: string | null | undefined, action: 'plan' | 'generate' | 'chat'): string {
  return action === 'plan' ? '/api/v6/plan' : action === 'generate' ? '/api/gemini/generate-exam' : '/api/gemini/chat';
}

import { guestUid, readGuestUsage, recordGuestUsage } from './guest-session';
/** Attach only compact usage hashes for guest requests; never save exam text. */
export async function bankFetch(input:string,init:RequestInit):Promise<Response>{
  const token=new Headers(init.headers).get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if(!guestUid(token)||!token)return fetch(input,init);
  const body=JSON.parse(typeof init.body==='string'?init.body:'{}');
  // Keep the current draft/explicit revision data; replace the history collection with hashes.
  body.historyExams=[];body.guestUsage=readGuestUsage(token);
  const response=await fetch(input,{...init,body:JSON.stringify(body),cache:'no-store'});
  if(response.ok&&!input.endsWith('/chat')){try{const data=await response.clone().json();if(data.guestUsage)recordGuestUsage(token,data.guestUsage);}catch{}}
  return response;
}
