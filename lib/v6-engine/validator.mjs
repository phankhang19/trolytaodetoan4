/** Student-visible grammar solvers. Do not read mathProof.parameters or cached answer to solve. */
import {fail,fmt,frac,fractionText,gcd,canonical,hash} from './common.mjs';
import {validateVisual} from './visuals.mjs';
import {verifyLanguage} from './language.mjs';
import {solveExamPattern} from './exam-patterns.mjs';
import {solveExtra} from './extra-solver.mjs';
import {solveAssessmentExtension} from './assessment-extensions.mjs';
const nums=s=>[...s.matchAll(/\d+(?: \d{3})*/g)].map(m=>Number(m[0].replaceAll(' ','')));
const fractions=s=>[...s.matchAll(/(\d+)\/(\d+)/g)].map(m=>[+m[1],+m[2]]);
const parseVal=s=>{const m=/^\s*(\d+)(?:\/(\d+))?\s*$/.exec(s);return m?frac(+m[1],+(m[2]||1)).join('/'):null};
const req=(x,msg)=>{if(!x)fail(msg)};
const A=(s,re)=>{const m=s.match(re);if(!m)fail('Câu dẫn không khớp ngữ pháp kiểm định', {stem:s});return m.slice(1).map(x=>Number(x.replaceAll(' ','')))};
function digitsPermute(d){let found=[];function rec(prefix,rest){if(!rest.length){found.push(Number(prefix.join('')));return}rest.forEach((n,i)=>rec([...prefix,n],rest.filter((_,j)=>j!==i)))}rec([],d);return found;}
function visibleStrip(svg){const r=[...svg.matchAll(/<rect\s+data-part="\d+"[^>]*fill="([^"]+)"[^>]*>/g)];return {denominator:r.length,shaded:r.filter(m=>m[1]!=='#ffffff').length};}
function visibleGarden(svg){return {length:+(svg.match(/data-label="length"[^>]*>(\d+) m<\/text>/)||[])[1],width:+(svg.match(/data-label="width"[^>]*>(\d+) m<\/text>/)||[])[1]};}
function visibleChart(svg){let t=[...svg.matchAll(/data-tick="(\d+)"[^>]*y="([\d.]+)"/g)];req(t.length>=2,'Thiếu vạch trục');const scale=(+t[0][2]-+t[1][2])/(+t[1][1]-+t[0][1]);let bars=[...svg.matchAll(/data-bar="(\d+)"[^>]*height="([\d.]+)"/g)];req(bars.length===4&&scale>0,'Thiếu cột hoặc trục sai');return {values:bars.map(b=>Math.round(+b[2]/scale))};}
import {solveVisualFinal} from "./visual-final-patterns.mjs";
import {solveStage3Pattern} from "./stage3-patterns.mjs";
export function solveGenerated(r){const q=r.question,s=q.content,t=r.v6.origin.templateId;let answer,visual=null,intermediate=[];
 const extra=solveStage3Pattern(t,q)??solveVisualFinal(t,q)??solveAssessmentExtension(t,q)??solveExamPattern(t,q)??solveExtra(t,q);if(extra)return extra;
 switch(t){
 case 'fraction_strip':{visual={kind:'strip',data:visibleStrip(q.diagramSvg)};let {shaded:n,denominator:d}=visual.data;req(d>=2&&n>0&&n<d,'Số phần không hợp lệ');answer=`${n}/${d}`;break;}
 case 'fraction_reduce':{const [n,d]=fractions(s)[0];let a=n,b=d;while(b){[a,b]=[b,a%b]}answer=`${n/a}/${d/a}`;req(a>1,'Không có thao tác rút gọn');break;}
 case 'fraction_compare':{const [a,b]=fractions(s);req(a&&b,'Thiếu hai phân số');const sign=a[0]*b[1]-b[0]*a[1];answer=sign>0?'>':sign<0?'<':'=';break;}
 case 'fraction_add':{const [a,b]=fractions(s);req(a&&b&&(a[1]%b[1]===0||b[1]%a[1]===0),'Mẫu số ngoài phạm vi');answer=fractionText(a[0]*b[1]+b[0]*a[1],a[1]*b[1]);break;}
 case 'fraction_part':{const [total,n,d]=A(s,/có (\d+) quả cam\. Mẹ lấy (\d+)\/(\d+) số cam/);req(total%d===0&&n<d&&n>0,'Phần số đồ vật không nguyên');answer=`${total/d*n} quả`;break;}
 case 'fraction_part_add':{const [total,n,d,x]=A(s,/có (\d+) kg gạo\. Buổi sáng bán (\d+)\/(\d+) số gạo ban đầu, buổi chiều bán thêm (\d+) kg/);req(total%d===0&&n<d&&n>0&&total/d*n+x<=total,'Dữ kiện bán hàng không hợp lý');answer=`${total/d*n+x} kg`;intermediate=[total/d*n];break;}
 case 'area_convert_visual':{visual={kind:'garden',data:visibleGarden(q.diagramSvg)};let {length:l,width:w}=visual.data;req(l>=w&&w>0,'Kích thước hình sai');answer=`${l*w*100} dm²`;intermediate=[l*w];break;}
 case 'chart_sum_difference':{visual={kind:'chart',data:visibleChart(q.diagramSvg)};let v=visual.data.values;const a=v[0]+v[1],b=v[2]+v[3];req(s.includes(a>b?'4A và 4B quyên góp nhiều hơn hai lớp 4C và 4D':'4C và 4D quyên góp nhiều hơn hai lớp 4A và 4B'),'Chiều so sánh không khớp biểu đồ');answer=`${Math.abs(a-b)} quyển`;intermediate=[a,b];break;}
 case 'mass_delivery':{let [t,y,x]=A(s,/Xe chở (\d+) tạ (\d+) yến gạo\. Xe giao cho cửa hàng (\d+) kg/);req(y<10&&100*t+10*y>=x,'Khối lượng không hợp lý');answer=`${100*t+10*y-x} kg`;intermediate=[100*t+10*y];break;}
 case 'unit_rate':{const [a,n,b]=A(s,/mua (\d+) hộp bút chì, mỗi hộp có số bút chì bằng nhau\. Tổng cộng có (\d+) chiếc bút chì\. Hỏi (\d+) hộp/);req(a>0&&n%a===0&&b!==a,'Chia không hết hoặc nhiệm vụ tầm thường');answer=`${n/a*b} chiếc`;intermediate=[n/a];break;}
 case 'digit_limit':{let [a,b,c,d,limit]=A(s,/chữ số (\d), (\d), (\d), (\d), lập số chẵn lớn nhất có bốn chữ số khác nhau và bé hơn ([\d ]+)\./);req(new Set([a,b,c,d]).size===4,'Chữ số lặp');const cand=digitsPermute([a,b,c,d]).filter(n=>n>=1000&&n%2===0&&n<limit);req(cand.length,'Không có số thỏa mãn');answer=fmt(Math.max(...cand));break;}
 case 'round_boundary':{let [a,b,c]=A(s,/từ ([\d ]+) đến ([\d ]+) mà khi làm tròn đến hàng trăm nghìn được ([\d ]+)\./);req(b-a<=25&&c%100000===0,'Khoảng không phù hợp');let out=[];for(let n=a;n<=b;n++)if(n%2===0&&Math.floor((n+50000)/100000)*100000===c)out.push(fmt(n));req(out.length,'Không có số');answer=out.join('; ');break;}
 case 'transfer_total':{const [t,d,h]=A(s,/tất cả (\d+) quả bóng, rổ A nhiều hơn rổ B (\d+) quả\..*?ít nhất (\d+) quả\?/);req(t>d&&(t+d)%2===0&&h<=t,'Dữ kiện tổng hiệu sai');let a=(t+d)/2,b=t-a,k=0;while(b-a<h&&k<=a){a--;b++;k++;}req(b-a>=h,'Không có phương án');answer=`${(t+d)/2} quả; ${k} lần`;break;}
 case 'garden_max':{const [p,a,b,c]=A(s,/hết (\d+) m hàng rào.*?là (\d+) m, (\d+) m hoặc (\d+) m\./);req(p%2===0,'Chu vi không hợp lệ');const options=[a,b,c].map(w=>({w,l:p/2-w,s:w*(p/2-w)}));req(options.every(x=>x.w<=x.l&&x.w>0),'Chiều rộng không hợp lệ');const max=Math.max(...options.map(x=>x.s)),o=options.filter(x=>x.s===max);req(o.length===1,'Tối ưu không duy nhất');answer=`${o[0].w} m; ${o[0].l} m; ${o[0].s} m²`;break;}
 case 'mean_pair':{const [m,a,b,d]=A(s,/trung bình mỗi tổ được (\d+) kg\. Tổ Một thu được (\d+) kg, tổ Hai thu được (\d+) kg\. Tổ Ba thu được nhiều hơn tổ Bốn (\d+) kg/);const sum=4*m-a-b;req(sum>d&&(sum+d)%2===0,'Dữ kiện trung bình tổng hiệu sai');answer=`${(sum+d)/2} kg; ${(sum-d)/2} kg`;intermediate=[4*m,sum];break;}
 case 'package_cost':{const [n,p4,p6]=A(s,/đúng (\d+) chiếc bút\. Cửa hàng bán gói 4 chiếc giá (\d+) nghìn đồng và gói 6 chiếc giá (\d+) nghìn đồng/);let solutions=[];for(let x=0;x<=n/4;x++)for(let y=0;y<=n/6;y++)if(4*x+6*y===n)solutions.push(x*p4+y*p6);req(solutions.length>=2,'Thiếu phương án lựa chọn');const m=Math.min(...solutions);req(solutions.filter(x=>x===m).length===1,'Tối ưu không duy nhất');answer=`${m} nghìn đồng`;break;}
 case 'fraction_equal_groups':{const [a,b]=A(s,/lần lượt (\d+) và (\d+) bạn/);const f=fractions(s);req(f.length===4&&f.every(x=>x[0]===1),'Sai danh sách phân số');let sol=[];for(const x of f)for(const y of f)if(a%x[1]===0&&b%y[1]===0&&a/x[1]===b/y[1])sol.push([x[1],y[1],a/x[1]]);req(sol.length,'Không có phương án');sol.sort((a,b)=>b[2]-a[2]);answer=`1/${sol[0][0]}; 1/${sol[0][1]}; ${sol[0][2]} bạn mỗi nhóm`;break;}
 case 'fraction_pair_optimum':{let f=fractions(s),opts=[];req(f.length===4&&new Set(f.map(x=>x.join('/'))).size===4,'Thẻ trùng');for(let i=0;i<4;i++)for(let j=i+1;j<4;j++){const n=f[i][0]*f[j][1]+f[j][0]*f[i][1],d=f[i][1]*f[j][1];if(n<=d)opts.push([i,j,n,d]);}opts.sort((x,y)=>y[2]*x[3]-x[2]*y[3]);req(opts.length>=2&&opts[0][2]*opts[1][3]>opts[1][2]*opts[0][3],'Tối ưu không duy nhất');let [i,j,n,d]=opts[0];answer=`${f[i].join('/')}; ${f[j].join('/')}; ${fractionText(n,d)}`;break;}
 case 'box_capacity':{const [n,l,a,b]=A(s,/xếp (\d+) chiếc bút.*?nhiều nhất (\d+) hộp lớn, mỗi hộp đựng được nhiều nhất (\d+) chiếc; có đủ hộp nhỏ, mỗi hộp đựng được nhiều nhất (\d+) chiếc/);req(a>b&&b>0&&l>0,'Sức chứa sai');let min=Infinity;for(let x=0;x<=l;x++)for(let y=0;y<=Math.ceil(n/b);y++)if(x*a+y*b>=n)min=Math.min(min,x+y);answer=`${min} hộp`;visual={kind:'boxes',data:{large:a,small:b}};break;}
 default:fail('Mẫu chưa có bộ giải độc lập',{template:t});
 }
 return {answer,visual,intermediate};}
export function verifyGenerated(r){verifyLanguage(r);const q=r.question,g=r.grading,result=solveGenerated(r);const {answer,visual,intermediate}=result;req(q.id===g.questionId&&q.level===r.level&&q.score===g.score&&g.score===g.maxScore,'Câu hỏi/biểu điểm không khớp');req(q.content.trim().length>=12&&g.detailedSolution.trim().length>=10,'Thiếu câu dẫn/lời giải');
 if(q.type==='mcq'){req(q.options.length===4&&new Set(q.options.map(x=>x.id)).size===4&&new Set(q.options.map(x=>x.text)).size===4,'Phương án không hợp lệ');const val=parseVal(answer);const keys=q.options.filter(o=>val?parseVal(o.text)===val:o.text===answer);req(keys.length===1&&keys[0].id===q.correctOption,'Trắc nghiệm có nhiều/không có đáp án đúng');const numeric=q.options.map(o=>parseVal(o.text)).filter(Boolean);req(new Set(numeric).size===numeric.length,'Hai phương án tương đương toán học');req(g.answerSummary===`${q.correctOption}. ${keys[0].text}`,'Hướng dẫn chấm sai khóa đáp án');}
 else{req(g.answerSummary===answer,'Đáp án sai từ câu dẫn/hình');if(q.type==='short_answer')req(q.shortAnswerExpected===answer,'Trả lời ngắn lệch đáp án');}
 if(q.fillBlankItems){req(g.fillBlankGrading?.length===q.fillBlankItems.length&&g.fillBlankGrading.every((x,i)=>x.answer===q.fillBlankItems[i].expectedAnswer&&x.score===q.fillBlankItems[i].score)&&g.fillBlankGrading.reduce((a,x)=>a+x.score,0)===g.score,'Biểu điểm điền khuyết sai');}
 if(g.rubricSteps){req(g.rubricSteps.every(x=>x.subScore>0&&Number.isInteger(x.subScore*4)&&x.description.length>5)&&g.rubricSteps.reduce((a,x)=>a+x.subScore,0)===g.score,'Biểu điểm thành phần sai');for(const v of intermediate)req(nums(g.detailedSolution).includes(v),'Thiếu kết quả trung gian trong lời giải');}
 if(visual){req(r.requiresVisual&&r.visualSpec?.kind===visual.kind&&canonical(r.visualSpec.data)===canonical(visual.data),'Dữ liệu hình không khớp nội dung hiển thị');validateVisual(visual.kind,q.diagramSvg,visual.data);req(q.svgDiagram?.svgMarkup===q.diagramSvg,'Hai biểu diễn hình khác nhau');}else req(!r.requiresVisual&&!q.diagramSvg,'Hình không có bộ kiểm định');
 return result;
}
