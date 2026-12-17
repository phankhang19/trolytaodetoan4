const {spawnSync}=require('node:child_process');
const path=require('node:path');
process.chdir(path.resolve(__dirname,'..'));
for(const args of [
 ['scripts/prepare-runtime.cjs'],
 ['qa-v6/check-source.cjs'],
 ['--require','./qa-v6/register-ts.cjs','--test','qa-v6/core-suite.cjs'],
 ['--require','./qa-v6/register-ts.cjs','--test','qa-v6/react-migration.test.cjs'],
 ['--test','qa-v6/firebase-sync.test.cjs'],
 ['--test','qa-v6/local-first.test.cjs'],
 ['--require','./qa-v6/register-ts.cjs','--test','qa-v6/quality-upgrade.test.cjs'],
 ['--test','qa-v6/presentation-backup.test.cjs'],
 ['--test','qa-v6/visual-review-regression.test.cjs'],
 ['--require','./qa-v6/register-ts.cjs','--test','qa-v6/stage2-guest-draft.test.cjs'],
 ['qa-v6/guest-flow.cjs'],
 ['qa-v6/unified-flow.cjs'],
 ['qa-v6/question-structure-revision.cjs'],
 ['qa-v6/regression-repair.mjs'],
 ['qa-v6/smoke-ai-studio.cjs']
]) {const r=spawnSync(process.execPath,args,{stdio:'inherit',env:process.env});if(r.error)throw r.error;if(r.status!==0)process.exit(r.status??1);}
