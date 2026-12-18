/** Audited, deterministic migration OVER the checksum-verified source bank.
 * Original bank IDs/fingerprints remain aliases, so recent-use exclusions survive.
 * Never fabricate input data or change the expected mathematical answer. */
import {finalDataSvg} from './visual-final-patterns.mjs';

// Preserve each original fraction rectangle and its mathematical value; add a
// hatch so the shaded pieces are identifiable on monochrome photocopies.
function hatchFractionParts(svg){
 return svg.replace(/<rect\b[^>]*\bfill="#(?:78AFCC|63A8CF)"[^>]*\/>/gi,tag=>{
  const get=k=>Number(tag.match(new RegExp('\\b'+k+'="([0-9.]+)"'))?.[1]);
  const x=get('x'),y=get('y'),w=get('width'),h=get('height');
  if(![x,y,w,h].every(Number.isFinite)||w<10||h<10)return tag;
  const lineCount=Math.max(2,Math.min(5,Math.floor(w/10)));
  const marks=Array.from({length:lineCount},(_,i)=>{const dx=(i+1)*w/(lineCount+1);return `M${(x+dx-4).toFixed(3)} ${(y+5).toFixed(3)} l8 ${(h-10).toFixed(3)}`;}).join(' ');
  return tag+`<path data-monochrome-hatch="true" d="${marks}" stroke="#263c46" stroke-width="1.2" fill="none"/>`;
 });
}

export function repairLegacyVisuals(bank){
 const report={scanned:0,decorativeRemoved:0,nativeTables:0,rectangleAssumptions:0,fontInheritance:0,monochromeFractions:0};
 for(const r of bank.coreQuestions){const q=r.question;let svg=q.diagramSvg||q.svgDiagram?.svgMarkup||'';if(!svg)continue;report.scanned++;
  // Repeated library vignette: does not encode ANY of the quantities in these tasks.
  if(!r.requiresVisual&&!q.requiresVisual&&/viewBox="0 0 450 190"/.test(svg)&&svg.includes('#F6F3EA')&&!/<text\b/.test(svg)){
    delete q.diagramSvg;delete q.svgDiagram;report.decorativeRemoved++;continue;
  }
  // Original horizontal table with six variants. Read only its existing proof data.
  if(r.mathProof?.kind==='chart_read'&&/viewBox="0 0 460 150"/.test(svg)&&/bảng/iu.test(q.content)){
    svg=finalDataSvg({title:'Số sách quyên góp (quyển)',labels:['Lớp 4A','Lớp 4B','Lớp 4C','Lớp 4D'],values:r.mathProof.values});report.nativeTables++;
  }
  if(['dien-tich-hcn','chu-vi-hcn','dien-tich-phan-so-chieu-rong'].includes(r.familyId)&&!/hình chữ nhật/iu.test(q.content)){
    q.content=q.content.replace(/mảnh vườn/iu,m=>m+' hình chữ nhật');report.rectangleAssumptions++;
  }
  // Existing print tasks should not depend on identifying a particular hue.
  if(r.familyId==='phan-so-tu-hinh'||r.mathProof?.kind==='fraction_visual'){q.content=q.content.replace('tô màu xanh','tô màu');const patched=hatchFractionParts(svg);if(patched!==svg){svg=patched;report.monochromeFractions++;}}
  if(/font-family=/.test(svg)){svg=svg.replace(/font-family="[^"]*"/g,'font-family="inherit"');report.fontInheritance++;}
  q.diagramSvg=svg;if(q.svgDiagram)q.svgDiagram={...q.svgDiagram,svgMarkup:svg};
 }
 bank.visualRepairReport={version:'2026-12-16',...report};return bank;
}
