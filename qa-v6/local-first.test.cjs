'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
require('./register-ts.cjs');

// Exercise the durable account-storage fallback and actual SDK-facing outbox.
// This fixture does not claim to be a real browser IndexedDB or Firebase test.
test('local-first data survives quota pause, account switch and cloud recovery',async()=>{
  const oldLoad=Module._load, originalNow=Date.now, oldError=console.error, oldWarn=console.warn;
  const storageDescriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const storage=new Map(), remote=new Map(), calls=[];
  let offset=0, unavailable=true;
  const uid='fixture-google-A';
  const auth={currentUser:{uid,providerData:[{providerId:'google.com'}]}};
  const quota=Object.assign(new Error('Quota limit exceeded'),{code:'resource-exhausted'});
  const op=async(type,key,value)=>{calls.push([type,key]);if(unavailable)throw quota;if(type==='set')remote.set(key,value);if(type==='delete')remote.delete(key);return {exists:()=>remote.has(key),data:()=>remote.get(key),docs:[]};};
  const noop=()=>({});
  const modules={
    'firebase/app':{getApps:()=>[],initializeApp:noop,getApp:noop},
    'firebase/firestore':{getFirestore:noop,doc:(_db,...p)=>p.join('/'),collection:(_db,...p)=>p.join('/'),query:(...p)=>p,where:noop,limit:noop,startAfter:noop,orderBy:noop,documentId:noop,
      setDoc:(k,v)=>op('set',k,v),deleteDoc:k=>op('delete',k),getDoc:k=>op('get',k),getDocFromServer:k=>op('get',k),getDocs:k=>op('list',k),getDocsFromServer:k=>op('list',k),runTransaction:async()=>{throw Error('Unexpected transaction in fixture');}},
    'firebase/storage':{getStorage:noop},'firebase/auth':{getAuth:()=>auth,GoogleAuthProvider:class{setCustomParameters(){}}}
  };
  Module._load=function(name,...args){return Object.hasOwn(modules,name)?modules[name]:oldLoad.call(this,name,...args);};
  Date.now=()=>originalNow()+offset;
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}});
  console.error=()=>{};console.warn=()=>{};
  try{
    const client=require('../lib/firebase.ts');
    const state=require('../lib/exam-local-state.ts');
    await client.saveUserProfileLocalFirst({userId:uid,displayName:'Teacher A',schoolName:'School A',isOnboarded:true});
    await client.flushPersonalCloudWrites(uid);
    assert.equal(calls.length,1);
    assert.equal(await client.hasPendingPersonalCloudWrites(uid),true);
    const q={id:'source-1',question:{content:'Tinh 2 + 3',type:'short_answer',topic:'numbers',level:1}};
    const bank=await client.saveQuestionBankItemsToFirestore(uid,[q,{...q,id:'source-2'}]);
    assert.equal(bank.addedCount,1);assert.equal(bank.duplicateCount,1);assert.equal(bank.syncPending,true);
    await client.saveApprovedMatrixToFirestore({examId:'exam-a',userId:uid,approvedByUid:uid,approvedMatrix:[],approvedMatrixVersion:1,approvedMatrixHash:'hash-a',approvedAt:'2026-12-15T00:00:00Z'});
    assert.equal((await client.loadUserProfileLocalFirst(uid)).personalQuestionBank.length,1);
    assert.equal(calls.length,1,'No extra cloud operations while quota pause is active');
    const original={id:'exam-a',userId:uid,title:'Local edit',syncPending:true,serverVersion:2,questions:[]};
    localStorage.setItem('tro_ly_toan4_exams_v2_'+uid,JSON.stringify([original]));
    assert.equal((await state.loadExamDeviceState(uid)).exams[0].title,'Local edit');
    await state.mutateExamDeviceState(uid,s=>state.mergeRemoteExamPage(s,[{...original,title:'Cloud old copy',syncPending:false,serverVersion:1}],uid));
    assert.equal((await state.loadExamDeviceState(uid)).exams[0].title,'Local edit');
    auth.currentUser={uid:'fixture-google-B'};
    await assert.rejects(()=>client.readPersonalQuestionBankLocal(uid),/Tài khoản Google/);
    assert.deepEqual(await client.readPersonalQuestionBankLocal('fixture-google-B'),[]);
    assert.deepEqual((await state.loadExamDeviceState('fixture-google-B')).exams,[]);
    auth.currentUser={uid};
    assert.equal((await client.readPersonalQuestionBankLocal(uid)).length,1);
    offset=6*60_000;unavailable=false;
    await client.flushPersonalCloudWrites(uid);
    assert.equal(await client.hasPendingPersonalCloudWrites(uid),false);
    assert.equal(calls.filter(([type])=>type==='list').length,0);
    assert.equal(calls.filter(([type,key])=>type==='set'&&key.startsWith('question_bank/')).length,1);
    assert.equal(remote.has('approved_matrices/exam-a'),true);
    assert.equal(remote.has('users/'+uid),true);
    const item=(await client.readPersonalQuestionBankLocal(uid))[0];
    await client.deleteQuestionBankItemFromFirestore(item.id);await client.flushPersonalCloudWrites(uid);
    assert.equal(remote.has('question_bank/'+item.id),false);
    assert.deepEqual(await client.readPersonalQuestionBankLocal(uid),[]);
  }finally{
    Module._load=oldLoad;Date.now=originalNow;console.error=oldError;console.warn=oldWarn;
    if(storageDescriptor)Object.defineProperty(globalThis,'localStorage',storageDescriptor);else delete globalThis.localStorage;
  }
});
