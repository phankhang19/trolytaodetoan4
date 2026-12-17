import {esc,fail} from './common.mjs';
import {finalDataSvg} from "./visual-final-patterns.mjs";
const wrap=(w,h,s)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="white"/><g font-family="inherit" fill="#203344">${s}</g></svg>`;
/** Two rays with a shared vertex; geometry, not a decorative illustration. */
export function angleSvg({degrees,label}) {
 if(!Number.isInteger(degrees)||degrees<20||degrees>160||!['ABC','MNP','XYZ'].includes(label))fail('Góc không hợp lệ');
 const radians=degrees*Math.PI/180,x=130+95*Math.cos(radians),y=115-95*Math.sin(radians);
 const arcX=130+24*Math.cos(radians),arcY=115-24*Math.sin(radians);
 return wrap(260,145,`<path d="M225 115 L130 115 L${x} ${y}" stroke="#203344" stroke-width="2.8" fill="none"/><path data-angle-arc="true" d="M154 115 A24 24 0 0 0 ${arcX} ${arcY}" fill="none" stroke="#557f93" stroke-width="1.7"/><line data-ray="first" x1="130" y1="115" x2="225" y2="115" stroke="#203344"/><line data-ray="second" x1="130" y1="115" x2="${x}" y2="${y}" stroke="#203344"/><text data-vertex="true" x="130" y="137" font-size="14">${label[1]}</text><text x="232" y="120" font-size="14">${label[2]}</text><text x="${x-7}" y="${y-5}" font-size="14">${label[0]}</text>`);
}
export function readAngleSvg(svg) {
 const lines=[...String(svg).matchAll(/<line data-ray="(?:first|second)" x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"/g)];
 if(lines.length!==2||lines[0][1]!==lines[1][1]||lines[0][2]!==lines[1][2])fail('Hai tia phải có chung đỉnh');
 const rays=lines.map(v=>[+v[3]-+v[1],+v[4]-+v[2]]),a=rays[0],b=rays[1],len=Math.hypot(...a)*Math.hypot(...b);
 if(!len)fail('Tia có độ dài bằng 0');
 return Math.round(Math.acos(Math.max(-1,Math.min(1,(a[0]*b[0]+a[1]*b[1])/len)))*180/Math.PI);
}
export function stripSvg({denominator,shaded}){
 if(!Number.isInteger(denominator)||denominator<2||denominator>12||!Number.isInteger(shaded)||shaded<1||shaded>=denominator)fail('Dữ liệu hình phân số sai');
 const w=30;
 // Hatching is intentionally redundant with colour: photocopies must preserve the answer.
 return wrap(denominator*w+20,70,Array.from({length:denominator},(_,i)=>{
  const x=10+i*w,filled=i<shaded;
  return `<rect data-part="${i}" x="${x}" y="15" width="${w}" height="40" fill="${filled?'#d9e7d9':'#ffffff'}" stroke="#203344" stroke-width="1.4"/>`+
   (filled?`<path data-shaded-part="${i}" d="M${x+3} 15 l-3 3 m12 -3 l-12 12 m21 -12 l-21 21 m30 -21 l-30 30 m30 -21 l-21 21 m21 -12 l-12 12 m12 -3 l-3 3" stroke="#37554a" stroke-width="1.1" fill="none"/>`:'');
 }).join(''));
}
export function gardenSvg({length,width}){if(!Number.isInteger(length)||!Number.isInteger(width)||width<=0||length<width)fail('Kích thước vườn sai');const k=Math.min(224/length,112/width),w=length*k,h=width*k,x=32,y=33;return wrap(320,Math.ceil(h+52),`<rect data-garden="true" x="${x}" y="${y}" width="${w}" height="${h}" fill="#d6e8c6" stroke="#456c4c" stroke-width="1.8"/>`+Array.from({length:5},(_,i)=>`<path d="M${x+w*(i+.5)/5} ${y+8} V${y+h-8}" stroke="#82a66a" stroke-width="3" stroke-dasharray="4 4"/>`).join('')+`<path d="M${x} 24 H${x+w} M${x} 20 V28 M${x+w} 20 V28 M${x+w+8} ${y} V${y+h} M${x+w+4} ${y} h8 M${x+w+4} ${y+h} h8" fill="none" stroke="#203344"/><text data-label="length" x="${x+w/2}" y="16" text-anchor="middle" font-size="15">${length} m</text><text data-label="width" x="${x+w+16}" y="${y+h/2+4}" font-size="14">${width} m</text>`);}
/** Fence diagram has a measured physical opening, not a closed rectangle. */
export function gardenFenceSvg({length,width,gate=2}){
 if(!Number.isInteger(length)||!Number.isInteger(width)||!Number.isInteger(gate)||length<width||width<=gate||gate<=0||gate>=length)fail('Kích thước hàng rào hoặc lối vào không hợp lệ');
 const k=Math.min(224/length,112/width),w=length*k,h=width*k,gap=gate*k,x=32,y=38,end=y+h,middle=x+w/2,left=middle-gap/2,right=middle+gap/2;
 return wrap(330,Math.ceil(h+92),`<rect data-garden="true" x="${x}" y="${y}" width="${w}" height="${h}" fill="#f2f7ee" stroke="none"/><path data-fence="three-sides" d="M${x} ${end} V${y} H${x+w} V${end}" fill="none" stroke="#244b31" stroke-width="3"/><line data-fence="bottom-left" x1="${x}" y1="${end}" x2="${left}" y2="${end}" stroke="#244b31" stroke-width="3"/><line data-fence="bottom-right" x1="${right}" y1="${end}" x2="${x+w}" y2="${end}" stroke="#244b31" stroke-width="3"/><path data-gate-mark="true" d="M${left} ${end-5} v10 M${right} ${end-5} v10" stroke="#111" stroke-width="1.5"/><text data-label="gate" x="${middle}" y="${end+19}" text-anchor="middle" font-size="14">Lối vào ${gate} m</text><path d="M${x} 25 H${x+w} M${x} 20 V30 M${x+w} 20 V30 M${x+w+8} ${y} V${end} M${x+w+4} ${y} h8 M${x+w+4} ${end} h8" stroke="#111" fill="none"/><text data-label="length" x="${middle}" y="17" text-anchor="middle" font-size="15">${length} m</text><text data-label="width" x="${x+w+16}" y="${y+h/2+4}" font-size="14">${width} m</text><text x="${middle}" y="${end+38}" text-anchor="middle" font-size="13">Khoảng hở không lắp hàng rào</text>`);
}
export function chartSvg({values,unit='quyển',title='Số sách quyên góp'}){if(values.length!==4||values.some(v=>!Number.isInteger(v)||v<0||v>60))fail('Số liệu biểu đồ sai');const top=Math.ceil(Math.max(...values)/10)*10||10,scale=132/top,base=174;return wrap(330,206,`<text x="165" y="14" text-anchor="middle" font-size="15" font-weight="bold">${esc(title)}</text><text x="12" y="28" font-size="14">(${esc(unit)})</text>`+Array.from({length:top/10+1},(_,i)=>`<path d="M38 ${base-10*i*scale} H315" stroke="#c8d2d8"/><text data-tick="${10*i}" x="31" y="${base-10*i*scale+3}" text-anchor="end" font-size="14">${10*i}</text>`).join('')+`<path d="M38 42 V174 H315" fill="none" stroke="#203344"/>`+values.map((v,i)=>`<rect data-bar="${i}" x="${55+65*i}" y="${base-v*scale}" width="35" height="${v*scale}" fill="${['#6a9fc2','#e0ab61','#73a77c','#a58dc0'][i]}" stroke="#203344"/><text x="${72.5+65*i}" y="191" font-size="14" text-anchor="middle">4${'ABCD'[i]}</text>`).join(''));}
export function boxSvg({large,small}){if(!Number.isInteger(large)||!Number.isInteger(small)||large<=small||small<=0)fail('Sức chứa không đúng');return wrap(320,125,`<text x="80" y="15" text-anchor="middle" font-size="14">Hộp lớn</text><text x="240" y="15" text-anchor="middle" font-size="14">Hộp nhỏ</text><rect data-object="large" x="30" y="32" width="100" height="64" rx="3" fill="#8cb9d5" stroke="#203344"/><path d="M30 44 H130" stroke="#203344"/><rect data-object="small" x="205" y="56" width="70" height="40" rx="3" fill="#e8be77" stroke="#203344"/><path d="M205 65 H275" stroke="#203344"/><text x="80" y="114" text-anchor="middle" font-size="14">Tối đa ${large} chiếc</text><text x="240" y="114" text-anchor="middle" font-size="14">Tối đa ${small} chiếc</text>`);}
/** Authored context diagrams: exact measurements, semantic labels, no image AI.
 * Objects depict locations/containers, NOT quantities of books or fruit. */
export function routeStopsSvg({homePark,parkSchool}){
 if(!Number.isInteger(homePark)||!Number.isInteger(parkSchool)||homePark<=0||parkSchool<=0)fail('Quãng đường không hợp lệ');
 return wrap(560,190,`<text x="280" y="20" font-size="17" text-anchor="middle" font-weight="bold">Đường đến trường qua công viên</text>
 <line data-route="1" x1="76" y1="98" x2="275" y2="98" stroke="#1d3543" stroke-width="4" stroke-dasharray="10 5"/>
 <line data-route="2" x1="275" y1="98" x2="478" y2="98" stroke="#1d3543" stroke-width="4" stroke-dasharray="10 5"/>
 <circle data-stop="home" cx="76" cy="98" r="5" fill="#111"/><circle data-stop="park" cx="275" cy="98" r="5" fill="#111"/><circle data-stop="school" cx="478" cy="98" r="5" fill="#111"/>
 <g stroke="#1d3543" fill="#f3efe8" stroke-width="2"><path d="M44 86 L76 60 L108 86 Z"/><rect x="55" y="86" width="42" height="34"/><rect x="73" y="100" width="12" height="20" fill="white"/>
 <path d="M257 79 Q275 40 293 79 Q276 92 257 79 Z" fill="#dcebd9"/><path d="M275 77 V113"/>
 <rect x="451" y="67" width="54" height="53" fill="#eef3f9"/><path d="M447 68 L478 48 L509 68" fill="none"/><rect x="472" y="93" width="12" height="27" fill="white"/></g>
 <text data-distance="0" x="174" y="82" text-anchor="middle" font-size="16" font-weight="bold">${homePark} m</text>
 <text data-distance="1" x="376" y="82" text-anchor="middle" font-size="16" font-weight="bold">${parkSchool} m</text>
 <text x="76" y="141" text-anchor="middle" font-size="15">Nhà</text><text x="275" y="141" text-anchor="middle" font-size="15">Công viên</text><text x="478" y="141" text-anchor="middle" font-size="15">Trường</text>
 <text x="280" y="175" font-size="13" text-anchor="middle">Sơ đồ không theo tỉ lệ; chỉ sử dụng số đo đã ghi.</text>`);
}
export function marketBasketsSvg({basketA,basketB}){
 if(!Number.isInteger(basketA)||!Number.isInteger(basketB)||basketA<=0||basketB<=0)fail('Số đo sọt không hợp lệ');
 return wrap(470,176,`<text x="235" y="20" text-anchor="middle" font-size="17" font-weight="bold">Khối lượng trái cây trong hai sọt</text>
 <g stroke="#243746" stroke-width="2" fill="none"><path d="M80 75 Q116 53 150 75"/><path d="M318 75 Q352 53 389 75"/>
 <path data-basket="A" d="M65 85 L80 128 H163 L178 85 Z" fill="#f1e7d8"/><path data-basket="B" d="M302 85 L317 128 H401 L416 85 Z" fill="#f1e7d8"/>
 <path d="M83 94 H160 M91 109 H151 M320 94 H397 M327 109 H389" stroke="#776e5f" stroke-width="1"/>
 <circle cx="100" cy="79" r="12" fill="#e6dfd3"/><circle cx="337" cy="79" r="12" fill="#e6dfd3"/>
 <path d="M100 67 l2 -6 M337 67 l2 -6" stroke="#243746"/></g>
 <text data-weight="A" x="120" y="49" text-anchor="middle" font-size="17" font-weight="bold">Sọt A: ${basketA} kg</text>
 <text data-weight="B" x="360" y="49" text-anchor="middle" font-size="17" font-weight="bold">Sọt B: ${basketB} kg</text>
 <text x="235" y="158" text-anchor="middle" font-size="13">Số ghi trên sọt là khối lượng, không phải số quả.</text>`);
}
// Geometry-specific validators independent of generator dimensions; reject labels that disagree.
const attrs=s=>Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map(x=>[x[1],x[2]]));
const elements=(svg,tag)=>[...svg.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))].map(x=>attrs(x[0]));
const near=(a,b)=>Math.abs(a-b)<1e-6;
export function validateVisual(kind,svg,expected){if(typeof svg!=='string'||!svg.startsWith('<svg ')||!svg.includes('viewBox=')||/<(?:script|foreignObject|image)\b|\son\w+=|(?:href|xlink:href)=/i.test(svg))fail('SVG không an toàn hoặc thiếu cấu trúc');const rect=elements(svg,'rect');
 if(kind==='strip'){const parts=rect.filter(r=>r['data-part']!==undefined);if(parts.length!==expected.denominator||parts.filter(r=>r.fill!=='#ffffff').length!==expected.shaded||elements(svg,'path').filter(r=>r['data-shaded-part']!==undefined).length!==expected.shaded||parts.some((r,i)=>+r['data-part']!==i||!near(+r.width,+parts[0].width)||!near(+r.height,+parts[0].height)||!near(+r.y,+parts[0].y)||!near(+r.x,+parts[0].x+i*+r.width)))fail('Hình phân số không chia thành các phần bằng nhau hoặc sai số phần');}
 else if(kind==='angle'){if(readAngleSvg(svg)!==expected.degrees||!svg.includes(`>${expected.label[1]}</text>`)||!svg.includes(`>${expected.label[0]}</text>`)||!svg.includes(`>${expected.label[2]}</text>`))fail('Hình góc sai số đo hoặc nhãn');}
 else if(kind==='garden'){const r=rect.find(x=>x['data-garden']);if(!r||!near(+r.width/+r.height,expected.length/expected.width)||!svg.includes(`data-label="length"`)||!svg.includes(`>${expected.length} m</text>`)||!svg.includes(`>${expected.width} m</text>`))fail('Sơ đồ vườn sai dữ kiện/tỉ lệ');}
 else if(kind==='garden_fence'){
  const r=rect.find(x=>x['data-garden']);const left=elements(svg,'line').find(x=>x['data-fence']==='bottom-left'),right=elements(svg,'line').find(x=>x['data-fence']==='bottom-right');
  const gate=expected.gate;
  if(!r||!left||!right||!svg.includes('data-label="gate"')||!svg.includes(`Lối vào ${gate} m</text>`)||!svg.includes(`>${expected.length} m</text>`)||!svg.includes(`>${expected.width} m</text>`)||!near(+r.width/+r.height,expected.length/expected.width)||!near(+right.x1-+left.x2,(+r.width)*gate/expected.length)||!near(+left.x1,+r.x)||!near(+right.x2,+r.x+ +r.width)||!near(+left.y1,+r.y+ +r.height)||!near(+right.y2,+r.y+ +r.height))fail('Hình hàng rào chưa thể hiện đúng khoảng hở lối vào');
 }
 else if(kind==='chart'){const bars=rect.filter(r=>r['data-bar']!==undefined),ticks=[...svg.matchAll(/data-tick="(\d+)"[^>]*y="([\d.]+)"[^>]*>(\d+)<\/text>/g)];if(bars.length!==4||ticks.length<2||ticks.some(x=>x[1]!==x[3]))fail('Thiếu cột hoặc nhãn trục');const base=+ticks[0][2]-3,scale=(+ticks[0][2]-+ticks[1][2])/10;if(scale<=0||ticks.some(x=>!near(+x[2],base+3-+x[1]*scale))||bars.some((r,i)=>+r['data-bar']!==i||!near(+r.height,expected.values[i]*scale)||!near(+r.y+ +r.height,base)))fail('Biểu đồ sai tỉ lệ/vạch chia');}
 else if(kind==='route_stops'){
  const segments=elements(svg,'line').filter(x=>x['data-route']),stops=elements(svg,'circle').filter(x=>x['data-stop']);
  if(segments.length!==2||segments.map(x=>x['data-route']).join(',')!=='1,2'||stops.map(x=>x['data-stop']).join(',')!=='home,park,school'||!near(+segments[0].x2,+segments[1].x1)||!near(+segments[0].x1,+stops[0].cx)||!near(+segments[0].x2,+stops[1].cx)||!near(+segments[1].x2,+stops[2].cx)||!svg.includes(`data-distance="0"`)||!svg.includes(`data-distance="1"`)||!svg.includes(`>${expected.homePark} m</text>`)||!svg.includes(`>${expected.parkSchool} m</text>`)||!svg.includes('không theo tỉ lệ'))fail('Tuyến đường không khớp vị trí, số đo hoặc nhãn');
 }
 else if(kind==='market_baskets'){
  const baskets=elements(svg,'path').filter(x=>x['data-basket']);
  if(baskets.length!==2||baskets.map(x=>x['data-basket']).join(',')!=='A,B'||!svg.includes(`data-weight="A"`)||!svg.includes(`data-weight="B"`)||!svg.includes(`>Sọt A: ${expected.basketA} kg</text>`)||!svg.includes(`>Sọt B: ${expected.basketB} kg</text>`)||!svg.includes('không phải số quả'))fail('Sọt hàng không khớp khối lượng/nhãn');
 }
 else if(kind==='boxes'){const a=rect.find(r=>r['data-object']==='large'),b=rect.find(r=>r['data-object']==='small');if(!a||!b||+a.width<=+b.width||+a.height<=+b.height||!svg.includes(`Tối đa ${expected.large} chiếc`)||!svg.includes(`Tối đa ${expected.small} chiếc`))fail('Hộp lớn/nhỏ hoặc số liệu sai');}
 else if(kind==='final_data'){if(svg.includes('data-visual-kind="planted-garden"')){const garden=rect.find(r=>r['data-garden']),planted=rect.find(r=>r['data-planted']);if(!garden||!planted||!near(+garden.width/+garden.height,expected.values[0]/expected.values[1])||!near(+planted.width/+garden.width,expected.values[2]/(expected.values[0]*expected.values[1])))fail('Planted garden geometry mismatch');}if(svg!==finalDataSvg(expected))fail('Nhãn hoặc giá trị hình dữ liệu không khớp');}
 else fail('Không có bộ kiểm tra ngữ nghĩa cho hình '+kind);return true;}
