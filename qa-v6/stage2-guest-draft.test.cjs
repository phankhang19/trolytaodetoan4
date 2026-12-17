'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
require('./register-ts.cjs');
const { readGuestDraft, writeGuestDraft, clearGuestDraft, GUEST_DRAFT_MAX_BYTES } = require('../lib/guest-draft.ts');

const rows = new Map();
const mockDB = {
 objectStoreNames: {contains: () => true},
 createObjectStore() {},
 close() {},
 transaction(name, mode) {
  const tx = {oncomplete:null,onerror:null,onabort:null};
  tx.objectStore = () => ({
   get(key) { return schedule(() => rows.get(key)); },
   put(value,key) { return schedule(() => {rows.set(key, value);}); },
   delete(key) { return schedule(() => {rows.delete(key);}); }
  });
  function schedule(operation) {
   const req={result:undefined,onsuccess:null,onerror:null};
   setImmediate(() => {
    try {req.result=operation();req.onsuccess?.();setImmediate(()=>tx.oncomplete?.());}
    catch(e) {req.error=e;req.onerror?.();tx.onerror?.();}
   });
   return req;
  }
  return tx;
 }
};
globalThis.indexedDB = {open() {
 const req={result:mockDB,onsuccess:null,onerror:null,onupgradeneeded:null};
 setImmediate(()=>{req.onupgradeneeded?.();req.onsuccess?.();});
 return req;
}};
const alice='guest:12345678-1234-4234-9234-123456789abc';
const bob='guest:11111111-1111-4111-8111-111111111111';
function exam(owner,text='Cau hoi') {return {id:'example',userId:owner,questions:[{content:text}],versionHistory:[{id:'old'}],conversationHistory:Array.from({length:80},(_,i)=>({id:i}))};}

test('guest keeps one device-scoped working draft, no history and no cloud flags',async()=>{
 await writeGuestDraft(alice,exam(alice));
 const record=await readGuestDraft(alice);
 assert.equal(record.exam.questions[0].content,'Cau hoi');
 assert.equal(record.exam.isGuestTrial,true);
 assert.equal(record.exam.syncPending,false);
 assert.deepEqual(record.exam.versionHistory,[]);
 assert.equal(record.exam.conversationHistory.length,50);
 assert.equal(await readGuestDraft(bob),null);
});

test('guest serialized overwrites and deletes prevent stale drafts from coming back',async()=>{
 await Promise.all([writeGuestDraft(alice,exam(alice,'old')),writeGuestDraft(alice,exam(alice,'new'))]);
 assert.equal((await readGuestDraft(alice)).exam.questions[0].content,'new');
 await Promise.all([writeGuestDraft(alice,exam(alice,'intermediate')),clearGuestDraft(alice)]);
 assert.equal(await readGuestDraft(alice),null);
});

test('guest draft validates ownership, expiry and maximum storage size',async()=>{
 await assert.rejects(writeGuestDraft(alice,exam(bob)));
 await assert.rejects(writeGuestDraft('guest:invalid',exam('guest:invalid')));
 assert.ok(GUEST_DRAFT_MAX_BYTES>1024);
 await assert.rejects(writeGuestDraft(alice,exam(alice,'x'.repeat(GUEST_DRAFT_MAX_BYTES))));
 await writeGuestDraft(alice,exam(alice));
 rows.set(alice,{...rows.get(alice),updatedAt:'2001-01-01T00:00:00.000Z'});
 assert.equal(await readGuestDraft(alice),null);
 assert.equal(rows.has(alice),false);
});
