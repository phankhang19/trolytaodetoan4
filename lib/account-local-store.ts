/** Device-local, account-scoped durable cache. No auth token/API key is stored here.
 * IndexedDB is preferred over localStorage's small quota. Failures are surfaced
 * instead of pretending that an in-memory write is durable.
 */
const DB_NAME = 'toan4-account-data-v1';
const STORE = 'records';
const PREFIX = 'toan4_local_v1:';
let database: Promise<IDBDatabase> | undefined;
const chains = new Map<string, Promise<unknown>>();
function keyFor(uid: string, kind: string): string {
  if (!uid || !kind) throw new Error('Thiếu tài khoản hoặc loại dữ liệu cục bộ.');
  return `${encodeURIComponent(uid)}:${kind}`;
}
function openDatabase(): Promise<IDBDatabase> {
  if (!database) database = new Promise<IDBDatabase>((resolve,reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); database = undefined; }; resolve(req.result); };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  }).catch(e => { database = undefined; throw e; });
  return database;
}
async function idbRead<T>(key: string): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise((resolve,reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error);
  });
}
async function idbWrite<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve,reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
type Envelope<T> = { value: T; updatedAt: number };
async function readRaw<T>(key: string): Promise<T | undefined> {
  let fromDb: Envelope<T> | undefined, fromLocal: Envelope<T> | undefined;
  try { fromDb = await idbRead<Envelope<T>>(key); } catch { /* fallback below */ }
  try { const raw = localStorage.getItem(PREFIX + key); if (raw) fromLocal = JSON.parse(raw); } catch { /* unavailable */ }
  return (!fromDb || (fromLocal && fromLocal.updatedAt >= fromDb.updatedAt) ? fromLocal : fromDb)?.value;
}
async function writeRaw<T>(key: string, value: T): Promise<void> {
  const record = { value: JSON.parse(JSON.stringify(value)), updatedAt: Date.now() };
  try { await idbWrite(key, record); try { localStorage.removeItem(PREFIX + key); } catch {} return; } catch { /* fallback */ }
  try { localStorage.setItem(PREFIX + key, JSON.stringify(record)); return; } catch { throw new Error('Không lưu được dữ liệu trên thiết bị. Hãy kiểm tra dung lượng lưu trữ của trình duyệt trước khi tiếp tục.'); }
}
export function readAccountLocal<T>(uid: string, kind: string): Promise<T | undefined> { return readRaw<T>(keyFor(uid,kind)); }
/** Serialize read/modify/write operations per account and collection. */
export function updateAccountLocal<T>(uid: string, kind: string, update: (previous: T | undefined) => T): Promise<T> {
  const key = keyFor(uid,kind);
  const task = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const value = update(await readRaw<T>(key));
    await writeRaw(key,value);
    return value;
  });
  chains.set(key,task);
  void task.finally(() => { if (chains.get(key) === task) chains.delete(key); }).catch(() => undefined);
  return task;
}
export async function writeAccountLocal<T>(uid: string, kind: string, value: T): Promise<void> { await updateAccountLocal<T>(uid,kind,() => value); }

/** Account-scoped size estimate includes IndexedDB records and fallback storage.
 * Counts serialized payload bytes, not the browser database's internal overhead. */
export async function inspectAccountLocalStorage(uid:string):Promise<{keysCount:number;approxKb:number;pendingSyncCount:number}> {
  const prefix=keyFor(uid,'_').slice(0,-1);
  const entries=new Map<string,Envelope<unknown>>();
  try{
    const db=await openDatabase();
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(STORE,'readonly');
      const req=tx.objectStore(STORE).openCursor();
      req.onsuccess=()=>{const cursor=req.result;if(!cursor)return;const key=String(cursor.key);if(key.startsWith(prefix))entries.set(key,cursor.value);cursor.continue();};
      req.onerror=()=>reject(req.error);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
    });
  }catch{/* unavailable; use account-scoped fallback */}
  let legacyBytes=0,legacyKeys=0;
  const bytes=(s:string)=>new TextEncoder().encode(s).length;
  try{for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i)||'';
    if(key.startsWith(PREFIX+prefix)){
      const record=JSON.parse(localStorage.getItem(key)||'null') as Envelope<unknown>|null;
      const shortKey=key.slice(PREFIX.length);const current=entries.get(shortKey);
      if(record&&(!current||record.updatedAt>=current.updatedAt))entries.set(shortKey,record);
    }else if(key===`tro_ly_toan4_exams_v2_${uid}`||key===`mascos_chat_draft_${uid}`||key===`mascos_active_chat_${uid}`){legacyKeys++;legacyBytes+=bytes(key)+bytes(localStorage.getItem(key)||'');}
  }}catch{/* storage unavailable */}
  let total=legacyBytes;
  for(const [key,value] of entries)total+=bytes(key)+bytes(JSON.stringify(value));
  const library=entries.get(keyFor(uid,'exam-library'))?.value as {exams?:Array<{syncPending?:boolean}>;deleted?:string[]}|undefined;
  const profile=entries.get(keyFor(uid,'profile'))?.value as {pending?:boolean}|undefined;
  const bank=entries.get(keyFor(uid,'personal-bank'))?.value as {pending?:Record<string,unknown>;deleted?:string[]}|undefined;
  const approvals=entries.get(keyFor(uid,'pending-approvals'))?.value as Record<string,unknown>|undefined;
  return {keysCount:entries.size+legacyKeys,approxKb:Math.ceil(total/1024),pendingSyncCount:(library?.exams||[]).filter(e=>e.syncPending).length+(library?.deleted?.length||0)+(profile?.pending?1:0)+Object.keys(bank?.pending||{}).length+(bank?.deleted?.length||0)+Object.keys(approvals||{}).length};
}
