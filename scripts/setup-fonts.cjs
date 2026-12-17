'use strict';
/** Installs fonts locally; no font binary is redistributed with the source archive.
 * Use --from /path/to/original/public/fonts for an offline, existing installation.
 * Times New Roman is never downloaded; supply licensed files yourself if needed. */
const fs=require('node:fs/promises'),path=require('node:path');
const root=path.resolve(__dirname,'..','public','fonts');
const raw='https://raw.githubusercontent.com/';
const manifest={
 'BeVietnamPro-Regular.ttf':raw+'google/fonts/main/ofl/bevietnampro/BeVietnamPro-Regular.ttf',
 'BeVietnamPro-Bold.ttf':raw+'google/fonts/main/ofl/bevietnampro/BeVietnamPro-Bold.ttf',
 'BeVietnamPro-Italic.ttf':raw+'google/fonts/main/ofl/bevietnampro/BeVietnamPro-Italic.ttf',
 'BeVietnamPro-BoldItalic.ttf':raw+'google/fonts/main/ofl/bevietnampro/BeVietnamPro-BoldItalic.ttf',
 'Inter-Variable.ttf':raw+'google/fonts/main/ofl/inter/Inter%5Bopsz,wght%5D.ttf',
 'Roboto-Variable.ttf':raw+'google/fonts/main/ofl/roboto/Roboto%5Bwdth,wght%5D.ttf',
 'NotoSerif-Regular.ttf':raw+'notofonts/noto-fonts/main/hinted/ttf/NotoSerif/NotoSerif-Regular.ttf',
 'NotoSerif-Bold.ttf':raw+'notofonts/noto-fonts/main/hinted/ttf/NotoSerif/NotoSerif-Bold.ttf',
 'NotoSerif-Italic.ttf':raw+'notofonts/noto-fonts/main/hinted/ttf/NotoSerif/NotoSerif-Italic.ttf',
 'NotoSerif-BoldItalic.ttf':raw+'notofonts/noto-fonts/main/hinted/ttf/NotoSerif/NotoSerif-BoldItalic.ttf',
 'NotoSans-Regular.ttf':raw+'notofonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Regular.ttf',
 'NotoSans-Bold.ttf':raw+'notofonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Bold.ttf',
 'NotoSans-Italic.ttf':raw+'notofonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Italic.ttf',
 'NotoSans-BoldItalic.ttf':raw+'notofonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-BoldItalic.ttf'
};
function valid(buf){return buf.length>10000&&(buf.readUInt32BE(0)===0x00010000||buf.subarray(0,4).toString()==='OTTO');}
async function download(url){const response=await fetch(url,{signal:AbortSignal.timeout(60000)});if(!response.ok)throw Error(`HTTP ${response.status}: ${url}`);return Buffer.from(await response.arrayBuffer());}
async function main(){
 const fromIndex=process.argv.indexOf('--from'),from=fromIndex>=0?process.argv[fromIndex+1]:null;
 if(fromIndex>=0&&!from)throw Error('Usage: npm run fonts:setup -- --from /path/to/public/fonts');
 await fs.mkdir(root,{recursive:true});const errors=[];
 for(const [name,url] of Object.entries(manifest)){
  const target=path.join(root,name);
  try{if(valid(await fs.readFile(target))){console.log('Present: '+name);continue;}}catch{}
  try{const data=from?await fs.readFile(path.join(path.resolve(from),name)):await download(url);if(!valid(data))throw Error('Not a valid OpenType/TrueType file');await fs.writeFile(target+'.tmp',data);await fs.rename(target+'.tmp',target);console.log('Installed: '+name);}catch(e){errors.push(name+': '+e.message);}
 }
 if(!from)for(const [name,url] of Object.entries({'OFL-BeVietnamPro.txt':raw+'google/fonts/main/ofl/bevietnampro/OFL.txt','OFL-Inter.txt':raw+'google/fonts/main/ofl/inter/OFL.txt','OFL-Roboto.txt':raw+'google/fonts/main/ofl/roboto/OFL.txt','LICENSE-Noto.txt':raw+'notofonts/noto-fonts/main/LICENSE'})){
  try{await fs.writeFile(path.join(root,name),await download(url));}catch(e){errors.push(name+': '+e.message);}
 }
 if(errors.length)throw Error(errors.join('\n')+'\nUse --from with your existing font folder when offline.');
 console.log('Fonts ready. Restart the server to refresh the font cache.');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={manifest,valid};
