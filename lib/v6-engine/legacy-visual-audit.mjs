/** Cross-checks student-visible legacy SVG against independently stored proof data.
 * Unlike generic XML checks, the checks here verify quantities and geometry.
 * If the available diagram format cannot be safely interpreted, report 'review',
 * not an invented proof of correctness. A proven discrepancy blocks auto-selection.
 */
const attr=(tag,key)=>tag.match(new RegExp(`\\b${key}="([^"]+)"`))?.[1];
const nodes=(svg,tag)=>[...svg.matchAll(new RegExp(`<${tag}\\b[^>]*\\/?>(?:[^<]*<\\/${tag}>)?`,'g'))].map(x=>x[0]);
const num=(s)=>Number(String(s).replaceAll(' ',''));
const near=(a,b,tolerance=.18)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tolerance;
const textContent=(svg)=>[...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(x=>x[1]);
const typedProof=(record)=>record.mathProof||{};
function proofChartValues(p){
 if(Array.isArray(p.values)&&p.values.length===4)return p.values;
 if(p.kind!=='v3_expression')return null;
 const x=p.expr;if(!Array.isArray(x))return null;
 if(x[0]==='index')return x.slice(1,5);
 if(x[0]==='+'&&x.length===5&&x.slice(1).every(Number.isFinite))return x.slice(1);
 if(x[0]==='-'&&Array.isArray(x[1])&&Array.isArray(x[2])&&x[1][0]==='max'&&x[2][0]==='min')return x[1].slice(1);
 if(x[0]==='/'&&Array.isArray(x[1])&&x[1][0]==='+')return x[1].slice(1);
 return null;
}
function valuesFromBars(svg){
 const rects=nodes(svg,'rect').filter(t=>{const w=num(attr(t,'width'));return w>=30&&w<=46&&Number.isFinite(num(attr(t,'height')))&&Number.isFinite(num(attr(t,'y')))&&attr(t,'fill')&&!['white','#ffffff','#F7FAFC'].includes(attr(t,'fill'));});
 if(rects.length!==4)return null;
 const ticks=[...svg.matchAll(/<text\b([^>]+)>(\d+)<\/text>/g)].map(m=>({x:num(attr(m[1],'x')),y:num(attr(m[1],'y')),v:num(m[2])})).filter(t=>t.x>=30&&t.x<=60&&t.v<=1000).sort((a,b)=>a.v-b.v);
 if(ticks.length<2||ticks[0].v!==0||ticks[1].v<=0)return null;
 const zeroY=ticks[0].y-4,scale=(ticks[0].y-ticks[1].y)/(ticks[1].v-ticks[0].v);
 if(!(scale>0))return null;
 const values=rects.sort((a,b)=>num(attr(a,'x'))-num(attr(b,'x'))).map(t=>num(attr(t,'height'))/scale);
 const baselineOK=rects.every(t=>near(num(attr(t,'y'))+num(attr(t,'height')),zeroY,.08));
 return {values,baselineOK,ticksOK:ticks.every(t=>near(t.y,ticks[0].y-t.v*scale,.15))};
}
export function auditLegacyFigure(r,svg){
 const p=typedProof(r),family=r.familyId||'',texts=textContent(svg),tset=new Set(texts.map(t=>t.trim()));
 const result=(ok,detail)=>({status:ok?'verified':'mismatch',detail});
 if(['angle_kind','measure_angle'].includes(p.kind)){
  const path=svg.match(/<path\b[^>]*d="M\s*271\s+140\s+L\s*175\s+140\s+L\s*([\d.]+)\s+([\d.]+)"/);
  if(!path)return {status:'review',detail:'Góc chưa có hình học tọa độ đọc độc lập'};
  const observed=Math.atan2(140-Number(path[2]),Number(path[1])-175)*180/Math.PI;
  return result(near(observed,p.degrees,.1)&&['A','O','B'].every(c=>tset.has(c)),'Góc học sinh thấy phải đúng số đo trong chứng cứ và đủ A,O,B');
 }
 if(p.kind==='grid_area'){
  const tiles=nodes(svg,'rect').filter(t=>near(num(attr(t,'width')),31,.05)&&near(num(attr(t,'height')),31,.05));
  const xs=new Set(tiles.map(t=>num(attr(t,'x')).toFixed(2))),ys=new Set(tiles.map(t=>num(attr(t,'y')).toFixed(2)));
  return result(tiles.length===p.a*p.b&&[xs.size,ys.size].sort((a,b)=>a-b).join('/')===[p.a,p.b].sort((a,b)=>a-b).join('/')&&texts.some(t=>t.includes('1 cm²')),'Lưới vuông phải có đúng hàng, cột, ô 1 cm²');
 }
 if(p.kind==='fraction_visual'||family==='phan-so-tu-hinh'){
  const expected=p.kind==='fraction_visual'?[p.n,p.d]:(p.expr?.[0]==='fraction'?[p.expr[1],p.expr[2]]:[]);
  const cells=nodes(svg,'rect').filter(t=>{
   const fill=(attr(t,'fill')||'').toLowerCase();return (fill==='white'||fill==='#ffffff'||fill==='#f7fafc'||fill==='#63a8cf'||fill==='#78afcc')&&Number.isFinite(num(attr(t,'x')))&&Number.isFinite(num(attr(t,'y')))&&Number.isFinite(num(attr(t,'width')))&&num(attr(t,'width'))>10;
  });
  const filled=cells.filter(t=>['#63a8cf','#78afcc'].includes((attr(t,'fill')||'').toLowerCase()));
  if(!expected.length)return {status:'review',detail:'Chưa nhận dạng được phân số trong chứng cứ'};
  // Each shaded rectangle must have ITS OWN immediately following hatch;
  // one hatch elsewhere in the picture is not sufficient.
  const coloredSegments=[...svg.matchAll(/(<rect\b[^>]*\/>)(?:\s*(<path\b[^>]*\/>))?/g)]
   .filter(m=>['#63a8cf','#78afcc'].includes((attr(m[1],'fill')||'').toLowerCase()));
  const hatchCount=(svg.match(/data-monochrome-hatch="true"/g)||[]).length;
  return result(cells.length===expected[1]&&filled.length===expected[0]&&coloredSegments.length===filled.length&&hatchCount===filled.length&&coloredSegments.every(m=>m[2]?.includes('data-monochrome-hatch="true"')),'Số phần, phần tô và ký hiệu gạch chéo phải đúng phân số');
 }
 if(p.kind==='chart_read'||p.kind==='chart_total'||p.kind==='chart_groups'||family.endsWith('bieu-do')||family==='trung-binh-bieu-do'||family.includes('biểu đồ')){
  // SVG native-table is semantically distinct from a chart: read tagged values.
  if(svg.includes('data-visual-kind="data-table"')){
   const actual=[...svg.matchAll(/<text data-value="\d+"[^>]*>(\d+)<\/text>/g)].map(x=>num(x[1]));
   return result(Array.isArray(p.values)&&p.values.join(',')===actual.join(','),'Bảng số liệu phải khớp từng giá trị');
  }
  const expected=proofChartValues(p),actual=valuesFromBars(svg);
  if(!expected||!actual)return {status:'review',detail:'Biểu đồ chưa có các điểm đo để đối chiếu tự động'};
  return result(actual.baselineOK&&actual.ticksOK&&actual.values.every((n,i)=>near(n,expected[i],.08)),'Độ cao cột, vạch trục, các lớp và giá trị đúng chứng cứ');
 }
 // Legacy geometry drawing tasks deliberately leave the answer line undrawn;
 // verify that the printed reference line and the given point match the proof.
 if(p.kind==='drawing'){
  const path=svg.match(/<path\b[^>]*d="M\s*45\s+([\d.]+)\s+H\s*310"/);
  const circle=nodes(svg,'circle').find(t=>near(num(attr(t,'r')),2.8,.1));
  const relation=p.relation==='perpendicular'?'vuông góc':p.relation==='parallel'?'song song':null;
  return result(!!relation&&!!path&&near(+path[1],p.lineY,.08)&&!!circle&&near(num(attr(circle,'cx')),p.point?.[0],.08)&&near(num(attr(circle,'cy')),p.point?.[1],.08)&&p.point[1]!==p.lineY&&tset.has('P')&&tset.has('d')&&r.question.content.includes(relation),'Điểm P, đường d và hướng cần vẽ phải khớp chứng cứ');
 }
 // Read an analog mass scale's pointer independently from its graduation.
 // The source scale maps 0..10 kg across 180 degrees with a 48 px needle.
 if(family==='doc-can-tinh-tong'){
  const x=p.expr;
  if(p.kind!=='v3_expression'||x?.[0]!=='+'||!Number.isFinite(x[1])||!Number.isFinite(x[2]))return {status:'review',detail:'Không có chứng cứ phép cộng khối lượng'};
  const needle=svg.match(/<line\b[^>]*x1="240"\s+y1="174"\s+x2="([\d.]+)"\s+y2="([\d.]+)"[^>]*stroke="#B84337"/i);
  const reading=x[1],angle=Math.PI*(1-reading/10),px=240+48*Math.cos(angle),py=174-48*Math.sin(angle);
  const ticks=['0','2','4','6','8','10'].every(t=>tset.has(t));
  const extra=new RegExp(`(?:thêm|mua thêm)\\s+${x[2]}\\s+kg`,'iu');
  return result(!!needle&&near(+needle[1],px,.15)&&near(+needle[2],py,.15)&&ticks&&tset.has('kg')&&extra.test(r.question.content),'Kim cân, vạch chia và khối lượng mua thêm phải khớp phép cộng');
 }
 // The following illustrated mass labels are the actual operand data. Parsing
 // their units prevents a visually attractive but numerically false caption.
 const massUnits={tấn:1000,tạ:100,yến:10,kg:1};
 const massValue=(text)=>{
  const parts=[...String(text).matchAll(/(\d+)\s*(tấn|tạ|yến|kg)/giu)];
  return parts.length?parts.reduce((sum,m)=>sum+Number(m[1])*massUnits[m[2].toLowerCase()],0):NaN;
 };
 if(['doi-khoi-luong','doi-va-tru-khoi-luong','doi-tan-ta'].includes(family)){
  const expr=p.expr;
  if(p.kind!=='v3_expression'||!Array.isArray(expr))return {status:'review',detail:'Câu đổi khối lượng thiếu chứng cứ'};
  if(family==='doi-va-tru-khoi-luong'){
   if(expr[0]!=='-'||!Number.isFinite(expr[1])||!Number.isFinite(expr[2]))return {status:'review',detail:'Chứng cứ hai lô sai dạng'};
   const a=texts.indexOf('Lô A'),b=texts.indexOf('Lô B');
   return result(a>=0&&b>a&&massValue(texts[a+1]||texts[a+2])===expr[1]&&massValue(texts[b+1]||texts[b+2])===expr[2]&&expr[1]>expr[2],'Khối lượng mỗi lô phải đọc đúng từ nhãn và đúng thứ tự A/B');
  }
  let expect;
  if(family==='doi-khoi-luong'&&expr[0]==='+'&&expr[1]?.[0]==='*'&&expr[1][2]===100&&Number.isFinite(expr[2]))expect=expr[1][1]*100+expr[2];
  if(family==='doi-tan-ta'&&expr[0]==='+'&&expr[1]?.[0]==='*'&&expr[1][2]===1000&&expr[2]?.[0]==='*'&&expr[2][2]===100)expect=expr[1][1]*1000+expr[2][1]*100;
  const labels=texts.filter(t=>/\d+\s*(?:tấn|tạ|yến|kg)/u.test(t));
  return result(Number.isFinite(expect)&&labels.length===1&&massValue(labels[0])===expect&&r.question.content.includes(labels[0]),'Khối lượng trên phiếu/xe phải đúng số và đơn vị trong chứng cứ');
 }
 if(family==='toi-uu-dong-hop'){
  const x=p.expr,division=x?.[2],remain=division?.[1],big=remain?.[2];
  if(p.kind!=='v3_expression'||x?.[0]!=='+'||division?.[0]!=='ceildiv'||remain?.[0]!=='-'||big?.[0]!=='*'||big?.[1]!==x[1])return {status:'review',detail:'Chứng cứ tối ưu hộp không đọc được'};
  const total=remain[1],bigCount=x[1],bigCapacity=big[2],smallCapacity=division[2],stem=r.question.content;
  const ok=Number.isFinite(total)&&Number.isFinite(bigCount)&&Number.isFinite(bigCapacity)&&Number.isFinite(smallCapacity)&&nodes(svg,'rect').some(t=>attr(t,'data-object')==='large')&&nodes(svg,'rect').some(t=>attr(t,'data-object')==='small')&&texts.some(t=>t.startsWith(`Tối đa ${bigCapacity} `))&&texts.some(t=>t.startsWith(`Tối đa ${smallCapacity} `))&&[total,bigCount,bigCapacity,smallCapacity].every(n=>new RegExp(`\\b${n}\\b`).test(stem));
  return result(ok,'Hình hai hộp phải có sức chứa lớn/nhỏ đúng và tương ứng nội dung bài');
 }
 if(p.kind==='rectangle_relation'||['side_choice','parallel_choice'].includes(p.kind)){
  return result(nodes(svg,'rect').some(t=>+attr(t,'width')>0&&+attr(t,'height')>0)&&texts.filter(x=>/^[A-Z]$/.test(x)).length===4&&new Set(texts.filter(x=>/^[A-Z]$/.test(x))).size===4,'Hình chữ nhật và nhãn A,B,C,D');
 }
 if(p.kind==='quad_property'||p.kind==='quad_classification'){
  const poly=nodes(svg,'polygon')[0],points=attr(poly||'','points');if(!points)return {status:'review',detail:'Tứ giác chưa có polygon'};
  if(Array.isArray(p.points))return result(points.split(/\s+/).map(s=>s.replace(',',',')).join(' ')===p.points.map(x=>x.join(',')).join(' '),'Tọa độ bốn đỉnh khớp chứng cứ');
  return {status:'review',detail:'Tứ giác cần kiểm tra chuyên môn về thuộc tính'};
 }
 if(['dien-tich-hcn','chu-vi-hcn','dien-tich-con-lai','dien-tich-phan-so-chieu-rong','rectangle-area-conversion'].includes(family)){
  let length,width,strip;
  if(p.kind==='v4_area_convert'){length=p.length;width=p.width;}
  else if(p.kind==='garden'){length=p.length;width=p.width;}
  else if(p.kind==='v3_expression'){
   const ex=p.expr;
   if(family==='dien-tich-hcn'){length=ex?.[1];width=ex?.[2];}
   else if(family==='chu-vi-hcn'){length=ex?.[1]?.[1];width=ex?.[1]?.[2];}
   else if(family==='dien-tich-con-lai'){length=ex?.[1]?.[1];width=ex?.[1]?.[2];strip=ex?.[2]?.[1];}
   else if(family==='dien-tich-phan-so-chieu-rong'){length=ex?.[1];}
  }
  if(!Number.isFinite(length))return {status:'review',detail:'Kích thước chưa đọc được từ phép toán'};
  if(!tset.has(`${length} m`)||Number.isFinite(width)&&!tset.has(`${width} m`)||Number.isFinite(strip)&&!tset.has(`${strip} m`))return {status:'mismatch',detail:'Thiếu nhãn chiều dài/rộng/dải đất đúng chứng cứ'};
  if(family==='dien-tich-con-lai'){
   const rect=nodes(svg,'rect').filter(t=>+attr(t,'width')>0&&+attr(t,'height')>0&&+attr(t,'x')>=0);
   if(rect.length<2)return {status:'mismatch',detail:'Lối đi chưa có dải hình chữ nhật tách biệt'};
  }
  return {status:'verified',detail:'Nhãn kích thước và dữ kiện hình chữ nhật/diện tích khớp chứng cứ'};
 }
 return {status:'review',detail:'Hình cũ cần thẩm định sư phạm trực quan bổ sung'};
}
export function auditLegacyVisuals(bank,{blockMismatches=true}={}){
 const report={scanned:0,semanticVerified:0,teacherReviewRequired:0,mismatchBlocked:0,examples:[],families:{}};
 for(const r of bank.coreQuestions){const svg=r.question?.diagramSvg||r.question?.svgDiagram?.svgMarkup;if(!svg)continue;report.scanned++;
  const outcome=auditLegacyFigure(r,svg);const family=r.familyId||'khác';
  report.families[family]??={verified:0,review:0,mismatch:0};report.families[family][outcome.status]++;
  if(outcome.status==='verified')report.semanticVerified++;
  else if(outcome.status==='review')report.teacherReviewRequired++;
  else {report.mismatchBlocked++;if(blockMismatches)r.autoSelectionBlocked=true;}
  if(outcome.status!=='verified'&&report.examples.length<24)report.examples.push({id:r.id,family,status:outcome.status,reason:outcome.detail});
 }
 bank.legacyVisualAuditReport=report;
 return report;
}
