'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./register-ts.cjs');

// Exercise the real SDK-facing storage code with a deterministic quota failure.
// A rejected remote transaction must never masquerade as a successful cloud save.
test('Firestore quota failures propagate to the account-scoped pending-sync handler', async () => {
  const quota = Object.assign(new Error('Quota limit exceeded'), {code:'resource-exhausted'});
  let calls=0;
  const fail = async () => { calls++; throw quota; };
  const oldLoad = Module._load;
  const noOp = () => ({});
  const auth = {currentUser:{uid:'quota-test-google-uid',providerData:[{providerId:'google.com'}]}};
  const modules = {
    'firebase/app': {getApps:()=>[], initializeApp:noOp, getApp:noOp},
    'firebase/firestore': {
      getFirestore:noOp, doc:noOp, collection:noOp, query:noOp, where:noOp, limit:noOp,
      startAfter:noOp, getDoc:fail, getDocs:fail, setDoc:fail, runTransaction:fail
    },
    'firebase/storage': {getStorage:noOp},
    'firebase/auth': {getAuth:()=>auth, GoogleAuthProvider:class {setCustomParameters(){}}}
  };
  Module._load = function(name,...args){return Object.hasOwn(modules,name)?modules[name]:oldLoad.call(this,name,...args);};
  const target = require.resolve('../lib/firebase.ts');
  const originalError = console.error;
  try {
    console.error=()=>{};
    const client=require(target);
    await assert.rejects(()=>client.saveExamToFirestore({id:'quota-exam',userId:auth.currentUser.uid,questions:[],versionHistory:[]}),/Quota limit exceeded/);
    await assert.rejects(()=>client.getUserExamsFromFirestore(auth.currentUser.uid),/tạm dừng đồng bộ/);
    await assert.rejects(()=>client.saveUserProfileToFirestore({userId:auth.currentUser.uid}),/tạm dừng đồng bộ/);
    assert.equal(calls,1,'Quota circuit must stop further SDK requests');
  } finally {
    console.error=originalError;
    delete require.cache[target];
    Module._load=oldLoad;
  }
});
