// Preserve isolation between legacy test files after switching the app to ESM.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');const path=require('node:path');
process.chdir(path.resolve(__dirname,'..'));
let failed=false;
for(const name of fs.readdirSync('lib').filter(n=>n.endsWith('.test.ts')).sort()){
 const filename=path.resolve('lib',name);
 const r=spawnSync(process.execPath,['--require','./qa-v6/register-ts.cjs','-e',`require(${JSON.stringify(filename)})`],{stdio:'inherit',env:process.env});
 if(r.error)throw r.error;if(r.status!==0)failed=true;
}
process.exitCode=failed?1:0;
