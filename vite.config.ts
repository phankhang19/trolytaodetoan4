import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve, relative, isAbsolute } from 'node:path';
import { explicitViteHosts } from './server/preview-host-policy';

const root = process.cwd();
const privateDirs = ['server-bank','runtime-data','server','app/api','qa-v6','qa-release','scripts','_original_zip18','_migration_backup','.aistudio','.next','.next-dev'];
const privateFiles = ['server.ts','lib/gemini-server.ts','lib/api-key-crypto.ts','lib/v6-bank-server.ts','lib/guest-bank-server.ts','lib/firebase-server-auth.ts','lib/exam-fallback-engine.ts','lib/file-parser.ts','lib/visual-generator.ts','ngan_hang_toan4_v5.txt','firestore.rules','firebase-blueprint.json'];
const deny = ['.env','.env.*','*.{crt,pem,key}','**/.git/**','**/node_modules/.cache/**',...privateDirs.map(p=>`**/${p}/**`),...privateFiles.map(p=>`**/${p}`),'**/xem_*.html','**/QA_*.md','**/*.original.txt'];

function privateModule(id: string) {
  const absolute = id.split('?')[0];
  if (!isAbsolute(absolute)) return false;
  const p = relative(root,absolute).replace(/\\/g,'/');
  return privateDirs.some(dir=>p===dir||p.startsWith(dir+'/')) || privateFiles.includes(p) || /^xem_.*\.html$/.test(p) || /^\.env(?:\.|$)/.test(p) || p.startsWith('QA_');
}

function protectServerModules(): Plugin {
  return {
    name:'protect-private-server-source', enforce:'pre',
    load(id, options) {
      if (!options?.ssr && privateModule(id)) throw new Error('Server-only module cannot be loaded by the browser.');
    },
  };
}

function resolveViteBasePath(): string {
  const raw = process.env.VITE_BASE_PATH?.trim();
  if (raw) {
    const withLeading = raw.startsWith('/') ? raw : `/${raw}`;
    return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
  }
  return process.env.GITHUB_ACTIONS === 'true' ? '/trolytaodetoan4/' : '/';
}

export default defineConfig({
  base: resolveViteBasePath(),
  plugins: [protectServerModules(),react()],
  resolve:{alias:{'@':resolve(root)}},
  // Only explicitly public VITE_PUBLIC_ variables are exposed to the client.
  envPrefix:'VITE_PUBLIC_',
  publicDir:'public',
  optimizeDeps:{entries:['index.html']},
  build:{target:'es2022',outDir:'dist',sourcemap:false,emptyOutDir:true,rollupOptions:{input:resolve(root,'index.html')}},
  server:{host:'0.0.0.0',port:3000,strictPort:true,
    // In the integrated server Express validates Host first, including AI Studio's
    // dynamic ais-dev-* preview URL. Standalone `vite` keeps its own exact-host gate.
    allowedHosts:process.env.TOAN4_INTEGRATED_VITE === '1' ? true : explicitViteHosts(),fs:{strict:true,allow:[root],deny},watch:{ignored:['**/server-bank/**','**/runtime-data/**','**/_migration_backup/**','**/_original_zip18/**','**/.aistudio/**','**/qa-v6/**','**/app/applet/**','**/xem_*.html','**/ngan_hang_toan4_v5.txt']}},
});
