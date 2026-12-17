// Offline QA only: transpile original TypeScript to native ESM using the real TS compiler.
// This is not the production tsx/Vite loader, and does not mock external dependencies.
const { registerHooks, createRequire } = require('node:module');
const { fileURLToPath, pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
registerHooks({
  resolve(specifier, context, nextResolve) {
    // Never rewrite CommonJS require resolution (including native sharp internals).
    if (Array.from(context.conditions || []).includes('require')) return nextResolve(specifier, context);
    if (specifier.startsWith('@/') || (context.parentURL?.startsWith('file:') && specifier.startsWith('.'))) {
      const target = specifier.startsWith('@/') ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
      for (const p of [target,target+'.ts',target+'.tsx',target+'.js',target+'.mjs',path.join(target,'index.ts'),path.join(target,'index.tsx')]) {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) return nextResolve(pathToFileURL(p).href, context);
      }
    }
    try { return nextResolve(specifier,context); }
    catch (e) {
      if (e.code!=='ERR_MODULE_NOT_FOUND' || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('@/') || specifier.startsWith('file:') || !context.parentURL?.startsWith('file:')) throw e;
      // Resolve packages already installed in the offline QA environment (e.g. actual sharp).
      const filename=createRequire(context.parentURL).resolve(specifier);
      return nextResolve(pathToFileURL(filename).href,context);
    }
  },
  load(url,context,nextLoad) {
    if (url.startsWith('file:') && /\.tsx?$/.test(fileURLToPath(url)) && !url.includes('/node_modules/')) {
      const file=fileURLToPath(url);
      const result=ts.transpileModule(fs.readFileSync(file,'utf8'), {fileName:file,compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});
      return {format:'module',source:result.outputText,shortCircuit:true};
    }
    return nextLoad(url,context);
  },
});
