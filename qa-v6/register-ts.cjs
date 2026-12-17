// Test-only TypeScript loader. No application modules or external services are mocked.
const fs=require('node:fs'),ts=require('typescript'),Module=require('node:module'),path=require('node:path');
const old=Module._resolveFilename;
Module._resolveFilename=function(name,...args){if(name.startsWith('@/'))name=path.resolve(__dirname,'..',name.slice(2));return old.call(this,name,...args);};
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>{
 const out=ts.transpileModule(fs.readFileSync(f,'utf8'),{fileName:f,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});
 m._compile(out.outputText,f);
};
