import type { QuestionItem } from './types';
import { fontCssFamily, normalizeDocumentFont, documentFontSize } from './presentation-preferences';

export interface QuestionDataTable { title: string; rows: Array<[string,string]> }
const unescapeXml=(text:string)=>text.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
const escapeXml=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
/** Only explicitly tagged, trusted table diagrams become native tables. */
export function questionDataTable(q: Pick<QuestionItem,'diagramSvg'|'svgDiagram'>): QuestionDataTable | null {
 const svg=q.svgDiagram?.svgMarkup||q.diagramSvg||'';
 if(!/data-visual-kind="data-table"/.test(svg))return null;
 const labels=[...svg.matchAll(/<text data-label="(\d+)"[^>]*>([^<]*)<\/text>/g)];
 const values=[...svg.matchAll(/<text data-value="(\d+)"[^>]*>([^<]*)<\/text>/g)];
 if(!labels.length||labels.length!==values.length||labels.some((m,i)=>+m[1]!==i||+values[i][1]!==i))return null;
 return {title:unescapeXml(svg.match(/<title>([^<]*)<\/title>/)?.[1]||''),rows:labels.map((m,i)=>[unescapeXml(m[2]),unescapeXml(values[i][2])])};
}
export function dataTableHtml(table:QuestionDataTable):string {
 return `<table class="question-data-table"><caption>${escapeXml(table.title)}</caption><thead><tr><th scope="col">Dữ kiện</th><th scope="col">Giá trị</th></tr></thead><tbody>${table.rows.map(([label,value])=>`<tr><th scope="row">${escapeXml(label)}</th><td>${escapeXml(value)}</td></tr>`).join('')}</tbody></table>`;
}
export function visualDimensions(svg:string):{width:number;height:number}{
 const vb=svg.match(/viewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)/i);
 const w=Number(svg.match(/<svg[^>]*\bwidth="([\d.]+)"/i)?.[1]||vb?.[1]||360);
 const h=Number(svg.match(/<svg[^>]*\bheight="([\d.]+)"/i)?.[1]||vb?.[2]||180);
 return {width:w>0?w:360,height:h>0?h:180};
}
/** Change typography/presentation only. Mathematical coordinates and labels stay untouched. */
export function presentQuestionSvg(svg:string,font?:string,size?:number):string {
 const face=fontCssFamily(normalizeDocumentFont(font));
 const box=svg.match(/viewBox=["']\s*([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)["']/i);
 const dims=box?{width:+box[3],height:+box[4]}:visualDimensions(svg);
 const pad=10, vbWidth=dims.width+2*pad,vbHeight=dims.height+2*pad;
 const fonts=[...svg.matchAll(/font-size="([\d.]+)(?:px)?"/g)].map(x=>+x[1]);
 const smallest=Math.min(...fonts.filter(n=>n>0),16);
 const target=Math.max(12,documentFontSize(size)-1)*4/3;
 const width=Math.min(650,Math.max(300,vbWidth*target/smallest));
 const height=width*vbHeight/vbWidth;
 // A width ceiling alone is insufficient: increase tiny labels inside their viewBox.
 // Padding protects Vietnamese diacritics at the top and bottom of the diagram.
 const fontFloor=target*vbWidth/width;
 let out=svg.replace(/\sfont-family="[^"]*"/gi,'').replace(/font-family\s*:[^;}"']+[;]?/gi,'')
   .replace(/font-size="([\d.]+)(?:px)?"/g,(_all,n)=>`font-size="${Math.max(+n,fontFloor).toFixed(2)}"`);
 out=out.replace(/<svg\b([^>]*)>/i,(_all,attrs:string)=>`<svg ${attrs.replace(/\s(?:class|width|height|viewBox|font-size)="[^"]*"/gi,'')} viewBox="${(box?+box[1]:0)-pad} ${(box?+box[2]:0)-pad} ${vbWidth} ${vbHeight}" width="${Math.round(width)}" height="${Math.round(height)}" font-size="${fontFloor.toFixed(2)}" font-family="${escapeXml(face)}">`);
 return out;
}
export function visualPresentationIssues(q:QuestionItem):string[]{
 const svg=q.svgDiagram?.svgMarkup||q.diagramSvg||'';if(!svg)return [];
 const issues:string[]=[];
 if(/data-visual-kind="data-table"/.test(svg)&&/quan sát hình|như hình/iu.test(q.content))issues.push('Bảng số liệu nhưng lời dẫn gọi là hình.');
 if(/Kích thước khu vườn/u.test(svg)&&!/hình chữ nhật/iu.test(q.content))issues.push('Thiếu giả thiết mảnh vườn hình chữ nhật.');
 if(/<text[^>]*>[^<]*(?:đáp án|đáp số|bài giải)/iu.test(svg))issues.push('Hình có thể lộ đáp án; cần kiểm tra.');
 return issues;
}
