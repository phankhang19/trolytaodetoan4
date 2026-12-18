'use strict';
/** Offline source-archive verifier. No network and no npm modules required. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const required=[
  'package.json','index.html','src/main.tsx','src/App.tsx','src/index.css',
  'app/page.tsx','app/layout.tsx','components/chat-workspace.tsx',
  'components/exam-detail-view.tsx','components/teacher-settings-modal.tsx',
  'components/login-modal.tsx','lib/guest-session.ts','lib/guest-bank-server.ts',
  'lib/auth-context.tsx','lib/v6-bank-server.ts','lib/exam-rules.ts',
  'lib/api-url.ts','lib/v6-plan-client.ts','lib/bank-api-path.ts',
  'lib/v6-core-operations.ts','lib/v6-static-loader.ts','lib/v6-indexeddb.ts',
  'lib/v6-worker.ts','lib/v6-browser-engine.ts',
  'lib/docx-export.ts','server.ts','server/routes.ts','server/http-adapter.ts',
  'server/cors-policy.ts','server/v6-response.ts','server/preview-host-policy.ts',
  'server-bank/app-adapter.mjs','server-bank/position-engine.mjs',
  'server-bank/v6/app-bridge.mjs','server-bank/v6/bank.mjs',
  'server-bank/v6/flex.mjs','server-bank/v6/flex-solver.mjs',
  'server-bank/v6/history.mjs','server-bank/v6/selection.mjs',
  'server-bank/v6/validator.mjs','server-bank/v6/diversity.mjs',
  'server-bank/ngan_hang_toan4_v6.txt',
  'server-bank/matrix_library/profiles.json','runtime-data/manifest.json',
  'scripts/prepare-runtime.cjs','scripts/build-v6-static-bank.cjs',
  'public/v6-bank/manifest.json','public/startup-watchdog.js',
  'firebase-applet-config.json','firestore.rules','firestore.indexes.json'
];
const stat=rel=>{const full=path.resolve(root,rel);if(!full.startsWith(root+path.sep))throw Error('Invalid source file: '+rel);return fs.existsSync(full)?fs.statSync(full):null;};
for(const rel of required)assert.ok(stat(rel)?.isFile(),`Missing required source: ${rel}`);
for(const rel of ['_migration_backup'])assert.ok(!stat(rel),`Unused file included: ${rel}`);
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json')));
assert.ok(pkg.scripts?.dev&&pkg.scripts?.build&&pkg.scripts?.start,'Missing server scripts');
const exts=['','.ts','.tsx','.mjs','.cjs','.js','.jsx','.json','.css'];
const resolveLocal=(from,spec)=>{
 const pathname=spec.startsWith('@/')?path.resolve(root,spec.slice(2)):path.resolve(path.dirname(from),spec);
 if(!pathname.startsWith(root+path.sep))return null;
 return exts.some(ext=>fs.existsSync(pathname+ext)&&fs.statSync(pathname+ext).isFile())||exts.some(ext=>fs.existsSync(path.join(pathname,'index'+ext)));
};
let imports=0;const issues=[];
const sources=['src','app','components','hooks','lib','server','server-bank','scripts'];
function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
 const loc=path.join(dir,entry.name);
 if(entry.isDirectory()) {if(['node_modules','local-results'].includes(entry.name))continue;walk(loc);continue;}
 if(!/\.(?:mjs|cjs|ts|tsx|js|jsx)$/.test(entry.name))continue;
 const text=fs.readFileSync(loc,'utf8');
 // Scan import/export/require with literal relative paths; dynamic paths are checked by required list.
 const re=/(?:\b(?:from|import|require)\s*\(?\s*['"])((?:\.{1,2}\/|@\/)[^'"`\n]+)(?:['"])/g;
 for(const m of text.matchAll(re)){imports++;if(!resolveLocal(loc,m[1]))issues.push(path.relative(root,loc)+': '+m[1]);}
}}
for(const p of sources){const full=path.join(root,p);if(fs.existsSync(full))walk(full);}
if(issues.length)throw Error('Broken local module references:\n'+issues.join('\n'));
console.log('SOURCE_READY: '+required.length+' critical files and '+imports+' local imports verified.');
