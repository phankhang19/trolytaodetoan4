/** Stage 3: separately authored, curriculum-scoped task families.
 * Each answer is independently recomputed from the student-facing question.
 * No templated paraphrasing of an existing bank record is used.
 * These remain teacher-review drafts, not formally validated school items.
 */
import {chartSvg} from './visuals.mjs';
const range=(a,b)=>Array.from({length:b-a+1},(_,i)=>a+i);
const pairs=(a,b)=>a.flatMap(x=>b.map(y=>[x,y]));
const triples=(a,b,c)=>a.flatMap(x=>b.flatMap(y=>c.map(z=>[x,y,z])));
const written=(stem,answer,steps)=>({stem,answer,solution:steps.join('\n'),rubric:steps});
const multiple=(stem,answer,others,solution)=>({stem,answer:String(answer),options:[answer,...others].map(String),solution});
const blank=(stem,answers,steps)=>({stem,answer:answers.map(String).join('; '),blankAnswers:answers.map(String),solution:steps.join('\n')});
const nat='yccd-g4-num-02b', sumDiff='yccd-g4-num-04b', mass='yccd-g4-geo-02a';
export const stage3Patterns=[
 {
  id:'stage3_market_change',lesson:2,yccd:'yccd-g4-num-01a',type:'mcq',level:1,facet:'natural.operations',skill:'calc.money_change',skills:['calc.money_change'],method:['subtract.money','check.change'],description:'Tính tiền thừa trong tình huống mua sắm',score:[.25,.5,1],time:1,context:'school_shop',
  params:()=>pairs(range(16,39),[50,100]).filter(([price,paid])=>price<paid&&new Set([paid-price,paid+price,price,paid-price+5]).size===4),
  build:([price,paid])=>multiple(`Một hộp màu giá ${price} nghìn đồng. Bạn Lan đưa cho cửa hàng ${paid} nghìn đồng để mua một hộp màu. Cửa hàng trả lại bao nhiêu nghìn đồng?`,paid-price,[paid+price,price,paid-price+5],`Tiền trả lại: ${paid} − ${price} = ${paid-price} (nghìn đồng).`)
 },
 {
  id:'stage3_sports_medals',lesson:5,yccd:nat,type:'essay',level:2,facet:'natural.problem',skill:'problem.sports_stock',skills:['problem.three_step'],method:['multiply.packages','add.distributed','subtract.remaining'],description:'Giải bài toán ba bước về số huy hiệu hội thao',score:[1,1.5,2],time:4,context:'school_sports',
  params:()=>triples(range(4,9),range(12,19),range(10,17)),
  build:([bags,each,morning])=>{const evening=each-3,total=bags*each,used=morning+evening,left=total-used;return written(`Ban tổ chức hội thao có ${bags} túi huy hiệu, mỗi túi có ${each} chiếc. Buổi sáng phát ${morning} chiếc và buổi chiều phát ${evening} chiếc. Hỏi ban tổ chức còn lại bao nhiêu chiếc huy hiệu?`,`${left} chiếc`,[`Số huy hiệu ban đầu: ${bags} × ${each} = ${total} (chiếc).`,`Hai buổi đã phát: ${morning} + ${evening} = ${used} (chiếc).`,`Số huy hiệu còn lại: ${total} − ${used} = ${left} (chiếc). Đáp số: ${left} chiếc.`]);}
 },
 {
  id:'stage3_community_sum_diff',lesson:25,yccd:sumDiff,type:'essay',level:2,facet:'natural.problem',skill:'problem.community_attendance',skills:['problem.sum_difference'],method:['sum.difference','half.sum','recover.parts'],description:'Tìm số học sinh của hai đội từ tổng và hiệu',score:[1,1.5,2],time:4,context:'community_sports',
  params:()=>pairs(range(24,53),range(4,17)),
  build:([smaller,diff])=>{const total=2*smaller+diff,larger=smaller+diff;return written(`Trong ngày hội thể thao, hai đội Bóng đá và Cầu lông có tất cả ${total} học sinh. Đội Bóng đá nhiều hơn đội Cầu lông ${diff} học sinh. Hỏi mỗi đội có bao nhiêu học sinh?`,`${larger} học sinh; ${smaller} học sinh`,[`Đội Bóng đá có: (${total} + ${diff}) : 2 = ${larger} (học sinh).`,`Đội Cầu lông có: ${total} − ${larger} = ${smaller} (học sinh). Đáp số: ${larger} và ${smaller} học sinh.`]);}
 },
 {
  id:'stage3_community_floor',lesson:18,required:[5,18],yccd:'yccd-g4-geo-02b',type:'essay',level:2,facet:'geometry',skill:'geo.community_floor_area',skills:['geo.area','measure.area_units'],method:['rectangle.area','convert.area'],description:'Tính diện tích sàn sinh hoạt cộng đồng bằng đề-xi-mét vuông',score:[1,1.5,2],time:3,context:'community_hall',
  params:()=>pairs(range(7,18),range(3,8)).filter(([length,width])=>length>=width),
  build:([length,width])=>{const area=length*width;return written(`Sàn phòng sinh hoạt của khu phố hình chữ nhật dài ${length} m, rộng ${width} m. Hỏi diện tích sàn phòng đó bằng bao nhiêu đề-xi-mét vuông?`,`${area*100} dm²`,[`Diện tích sàn phòng: ${length} × ${width} = ${area} (m²).`,`Đổi ra đề-xi-mét vuông: ${area} × 100 = ${area*100} (dm²). Đáp số: ${area*100} dm².`]);}
 },
 {
  id:'stage3_performance_time',lesson:19,yccd:'yccd-g4-geo-02c-1',type:'fill_blank',level:2,facet:'measurement',skill:'measure.performance_duration',skills:['measure.time_total'],method:['convert.minutes.seconds','add.seconds'],description:'Đổi và cộng thời gian tiết mục văn nghệ',score:[.5,1,1.5,2],time:2,context:'school_performance',
  params:()=>triples(range(2,7),[12,19,27,36,42,51],[11,17,24,33,41,49]),
  build:([minutes,seconds,extra])=>blank(`Trong buổi biểu diễn văn nghệ, tiết mục thứ nhất dài ${minutes} phút ${seconds} giây, tiết mục thứ hai dài ${extra} giây. Điền số thích hợp vào chỗ chấm:\na) Tiết mục thứ nhất dài ... giây.\nb) Cả hai tiết mục dài ... giây.`,[minutes*60+seconds,minutes*60+seconds+extra],[`a) ${minutes} phút ${seconds} giây = ${minutes*60+seconds} giây.`,`b) ${minutes*60+seconds} + ${extra} = ${minutes*60+seconds+extra} (giây).`])
 },
 {
  id:'stage3_basketball_mean',lesson:46,yccd:'yccd-g4-num-06a-2',type:'essay',level:2,facet:'natural.problem',skill:'num.sports_mean',skills:['num.mean'],method:['sum.four.values','divide.four'],description:'Tính trung bình số điểm thi đấu bóng rổ',score:[1,1.5,2],time:3,context:'school_basketball',
  params:()=>pairs(range(14,28),range(2,4)),
  build:([mean,gap])=>{const values=[mean-2*gap,mean-gap,mean+gap,mean+2*gap],total=mean*4;return written(`Trong bốn trận giao hữu, đội bóng rổ ghi lần lượt ${values.join(', ')} điểm. Trung bình mỗi trận đội ghi được bao nhiêu điểm?`,`${mean} điểm`,[`Tổng số điểm bốn trận: ${values.join(' + ')} = ${total} (điểm).`,`Trung bình mỗi trận: ${total} : 4 = ${mean} (điểm). Đáp số: ${mean} điểm.`]);}
 },
 {
  id:'stage3_canteen_unit_rate',lesson:47,yccd:'yccd-g4-num-06b',type:'essay',level:2,facet:'natural.problem',skill:'problem.meals_unit_rate',skills:['problem.unit_rate'],method:['divide.days','multiply.days'],description:'Bài toán rút về đơn vị về lượng gạo dùng mỗi ngày',score:[1,1.5,2],time:4,context:'school_canteen',
  params:()=>triples(range(3,6),range(10,17),range(7,10)),
  build:([days,each,next])=>{const total=days*each;return written(`Bếp ăn bán trú dùng hết ${total} kg gạo trong ${days} ngày, mỗi ngày dùng lượng gạo như nhau. Hỏi trong ${next} ngày như thế, bếp ăn cần bao nhiêu ki-lô-gam gạo?`,`${each*next} kg`,[`Mỗi ngày dùng: ${total} : ${days} = ${each} (kg).`,`Trong ${next} ngày cần: ${each} × ${next} = ${each*next} (kg). Đáp số: ${each*next} kg.`]);}
 },
 {
  id:'stage3_science_seeds',lesson:65,yccd:'yccd-g4-num-09b',type:'essay',level:2,facet:'fraction.application',skill:'frac.science_remainder',skills:['frac.part','frac.remaining'],method:['fraction.of.quantity','subtract.remaining'],description:'Tìm phân số của số gói hạt giống và phần còn lại',score:[1,1.5,2],time:4,context:'science_club',
  params:()=>triples(range(3,8),range(1,5),range(6,14)).filter(([d,a])=>a<d),
  build:([d,a,k])=>{const total=d*k,used=a*k,left=total-used;return written(`Câu lạc bộ Khoa học chuẩn bị ${total} gói hạt giống. Các bạn chuyển ${a}/${d} số gói hạt giống cho lớp 4A để trồng cây. Hỏi câu lạc bộ còn bao nhiêu gói hạt giống?`,`${left} gói`,[`Số gói đã chuyển: ${total} : ${d} × ${a} = ${used} (gói).`,`Số gói còn lại: ${total} − ${used} = ${left} (gói). Đáp số: ${left} gói.`]);}
 },
 {
  id:'stage3_healthy_snacks',lesson:65,yccd:'yccd-g4-num-09b',type:'mcq',level:2,facet:'fraction.application',skill:'frac.health_part',skills:['frac.quantity'],method:['fraction.of.quantity','interpret.units'],description:'Tìm số suất ăn nhẹ theo phân số cho trước',score:[.25,.5,1],time:1.5,context:'health_sports',
  params:()=>triples(range(3,8),range(1,5),range(6,16)).filter(([d,a,k])=>a<d&&new Set([a*k,a*d*k,d*k-a*k,k]).size===4),
  build:([d,a,k])=>{const total=d*k,part=a*k;return multiple(`Một đội bóng chuẩn bị ${total} suất ăn nhẹ. Đội đã dùng ${a}/${d} số suất ăn nhẹ đó. Đội đã dùng bao nhiêu suất ăn nhẹ?`,part,[a*total,total-part,k],`Số suất ăn nhẹ đã dùng: ${total} : ${d} × ${a} = ${part} (suất).`);}
 },
 {
  id:'stage3_tree_planting_chart',lesson:50,yccd:'yccd-g4-stat-01a-2',type:'short_answer',level:2,facet:'data',skill:'data.tree_range',skills:['data.chart_compare'],method:['read.four.bars','find.extremes','subtract.extremes'],description:'Đọc biểu đồ và so sánh số cây trồng giữa các lớp',score:[.5,.75,1],time:2.5,context:'tree_planting',visual:true,chart:true,
  params:()=>triples(range(1,4),range(2,5),range(3,6)).filter(([a,b,c])=>new Set([a,b,c,7]).size===4),
  build:([a,b,c])=>{const values=[a*5,b*5,c*5,35],answer=(Math.max(...values)-Math.min(...values));return {stem:'Quan sát biểu đồ cột về số cây các lớp 4A, 4B, 4C và 4D đã trồng. Lớp trồng nhiều cây nhất hơn lớp trồng ít cây nhất bao nhiêu cây?',answer:`${answer} cây`,solution:`Đọc biểu đồ: các lớp lần lượt trồng ${values.join(', ')} cây. Nhiều nhất ${Math.max(...values)} cây; ít nhất ${Math.min(...values)} cây. Hiệu là ${Math.max(...values)} − ${Math.min(...values)} = ${answer} (cây).`,visual:{kind:'chart',data:{values},svg:chartSvg({values,unit:'cây',title:'Số cây các lớp đã trồng'})}};}
 }
].map(pattern=>({...pattern,version:'6.1.2'}));
function match(s,re,id){const m=s.match(re);if(!m)throw Error(`Không đọc được dữ kiện mẫu ${id}`);return m.slice(1).map(Number);}
/** Recompute from question text/SVG, independently of generator parameter arrays. */
export function solveStage3Pattern(id,q){
 if(!id.startsWith('stage3_'))return null;
 const s=q.content;let answer,intermediate=[],visual=null;
 switch(id){
  case 'stage3_market_change':{const [price,paid]=match(s,/giá (\d+) nghìn đồng.*?đưa cho cửa hàng (\d+) nghìn đồng/,id);if(price>=paid)throw Error('Số tiền không hợp lý');answer=String(paid-price);break;}
  case 'stage3_sports_medals':{const [bags,each,morning,evening]=match(s,/có (\d+) túi huy hiệu, mỗi túi có (\d+) chiếc.*?phát (\d+) chiếc.*?phát (\d+) chiếc/,id);const total=bags*each,used=morning+evening;if(used>=total)throw Error('Huy hiệu đã phát không hợp lệ');answer=`${total-used} chiếc`;intermediate=[total,used];break;}
  case 'stage3_community_sum_diff':{const [total,diff]=match(s,/có tất cả (\d+) học sinh.*?nhiều hơn.*? (\d+) học sinh/,id);if(total<=diff||(total-diff)%2)throw Error('Tổng hiệu sai');answer=`${(total+diff)/2} học sinh; ${(total-diff)/2} học sinh`;break;}
  case 'stage3_community_floor':{const [length,width]=match(s,/dài (\d+) m, rộng (\d+) m/,id);if(width<=0||length<width)throw Error('Kích thước phòng sai');answer=`${length*width*100} dm²`;intermediate=[length*width];break;}
  case 'stage3_performance_time':{const [m,sec,other]=match(s,/dài (\d+) phút (\d+) giây, tiết mục thứ hai dài (\d+) giây/,id);if(sec>=60||other>=60)throw Error('Thời gian sai');answer=`${m*60+sec}; ${m*60+sec+other}`;break;}
  case 'stage3_basketball_mean':{const nums=match(s,/lần lượt (\d+), (\d+), (\d+), (\d+) điểm/,id),total=nums.reduce((a,b)=>a+b,0);if(total%4)throw Error('Trung bình không nguyên');answer=`${total/4} điểm`;intermediate=[total];break;}
  case 'stage3_canteen_unit_rate':{const [kg,days,next]=match(s,/dùng hết (\d+) kg gạo trong (\d+) ngày.*?trong (\d+) ngày như thế/,id);if(!days||kg%days||days===next)throw Error('Dữ kiện rút về đơn vị không hợp lệ');answer=`${kg/days*next} kg`;intermediate=[kg/days];break;}
  case 'stage3_science_seeds':{const [total,n,d]=match(s,/chuẩn bị (\d+) gói hạt giống.*?chuyển (\d+)\/(\d+) số gói/,id);if(!d||n>=d||total%d)throw Error('Phân số số gói sai');answer=`${total-total/d*n} gói`;intermediate=[total/d*n];break;}
  case 'stage3_healthy_snacks':{const [total,n,d]=match(s,/chuẩn bị (\d+) suất ăn nhẹ.*?dùng (\d+)\/(\d+) số suất/,id);if(!d||n>=d||total%d)throw Error('Phân số suất ăn sai');answer=String(total/d*n);break;}
  case 'stage3_tree_planting_chart':{const svg=q.diagramSvg||'',ticks=[...svg.matchAll(/data-tick="(\d+)"[^>]*y="([\d.]+)"/g)],bars=[...svg.matchAll(/data-bar="\d+"[^>]*height="([\d.]+)"/g)];if(ticks.length<2||bars.length!==4)throw Error('Biểu đồ thiếu dữ liệu');const scale=(Number(ticks[0][2])-Number(ticks[1][2]))/(Number(ticks[1][1])-Number(ticks[0][1]));if(!(scale>0))throw Error('Trục biểu đồ sai');const values=bars.map(b=>Math.round(+b[1]/scale));if(values.some(v=>v<0||v>60))throw Error('Giá trị cột sai');visual={kind:'chart',data:{values}};answer=`${Math.max(...values)-Math.min(...values)} cây`;break;}
  default:throw Error('Mẫu giai đoạn 3 thiếu bộ giải độc lập: '+id);
 }
 return {answer,visual,intermediate};
}
