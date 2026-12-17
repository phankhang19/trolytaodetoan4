/** Additional Grade 4 task grammars. Each task is independently solved from its
 * student-visible text (and, for a diagram, the rendered labels). These are
 * original assessment items, not copied school exams. Teacher review is required. */
import {fractionText} from './common.mjs';
import {gardenFenceSvg,routeStopsSvg,marketBasketsSvg} from './visuals.mjs';
const range=(a,b)=>Array.from({length:b-a+1},(_,i)=>a+i);
const pairs=(a,b)=>a.flatMap(x=>b.map(y=>[x,y]));
const massY='yccd-g4-geo-02a', timeY='yccd-g4-geo-02c-1', areaY='yccd-g4-geo-02b';
const massParams=()=>pairs(range(2,15),range(3,38));
function blankResult(stem,answers,solution){return {stem,answer:answers.join('; '),blankAnswers:answers.map(String),solution};}
const massTotal={
 id:'quality_mass_total_pair',lesson:17,yccd:massY,type:'fill_blank',level:2,facet:'measurement',
 skill:'measure.mass_total',skills:['measure.mass_total'],method:['convert.mass.total','add.mass'],
 description:'Đổi đơn vị khối lượng rồi tính tổng',score:[.5,1,1.5,2],time:2,context:'vegetable_harvest',params:massParams,
 build:([a,b])=>{const kg=a*100,total=kg+b*10;return blankResult(`Buổi sáng nông trại thu hoạch ${a} tạ rau, buổi chiều thu hoạch ${b} yến rau. Điền số thích hợp vào chỗ chấm:\na) Buổi sáng thu hoạch ... kg rau.\nb) Cả hai buổi thu hoạch ... kg rau.`,[kg,total],`a) ${a} tạ = ${kg} kg.\nb) ${kg} + ${b*10} = ${total} (kg).`);}
};
const massDifference={
 id:'quality_mass_compare_pair',lesson:17,yccd:massY,type:'fill_blank',level:2,facet:'measurement',
 skill:'measure.mass_compare',skills:['measure.mass_compare'],method:['convert.mass.two','compare.mass'],
 description:'So sánh hai số đo khối lượng',score:[.5,1,1.5,2],time:2,context:'paper_collection',params:()=>pairs(range(3,18),range(1,20)).filter(([a,b])=>a*100>b*10),
 build:([a,b])=>blankResult(`Lớp 4A thu gom ${a} tạ giấy, lớp 4B thu gom ${b} yến giấy. Điền số thích hợp vào chỗ chấm:\na) Lớp 4B thu gom ... kg giấy.\nb) Lớp 4A thu gom nhiều hơn lớp 4B ... kg giấy.`,[b*10,a*100-b*10],`a) ${b} yến = ${b*10} kg.\nb) ${a*100} − ${b*10} = ${a*100-b*10} (kg).`)
};
const massWritten={
 id:'quality_mass_packages',lesson:17,required:[5,17],yccd:massY,type:'essay',level:2,facet:'measurement',
 skill:'measure.mass_packages',skills:['measure.mass_packages'],method:['multiply.mass','convert.mass.sum'],description:'Tính khối lượng các kiện hàng',score:[1,1.5,2],time:4,context:'seed_delivery',params:()=>pairs(range(3,15),range(2,21)),
 build:([a,b])=>{const y=b+2,k=a*b*10,total=k+y*100,rubric=[`${a} bao hạt giống nặng: ${a} × ${b*10} = ${k} (kg).`,`Tổng khối lượng: ${k} + ${y*100} = ${total} (kg). Đáp số: ${total} kg.`];return {stem:`Một kho nhận ${a} bao hạt giống, mỗi bao nặng ${b} yến, và thêm ${y} tạ phân bón. Hỏi kho nhận tổng cộng bao nhiêu ki-lô-gam hàng?`,answer:`${total} kg`,solution:rubric.join('\n'),rubric};}
};
const rectangleTiles={
 id:'quality_rectangle_tiles',lesson:18,required:[5,18],yccd:areaY,subYccd:[areaY,'yccd-g4-geo-02c-2'],subLessons:[18,18],type:'essay',level:2,facet:'geometry',
 skill:'geo.area_tiles',skills:['geo.area_tiles'],method:['rectangle.area','convert.area','divide.tiles'],description:'Tính số viên gạch lát nền',score:[1,1.5,2],time:4,context:'classroom_tiles',params:()=>pairs(range(4,18),range(2,9)).filter(([l,w])=>l>=w),
 build:([length,width])=>{const total=length*width*100,n=total/4;const rubric=[`Diện tích nền: ${length} × ${width} = ${length*width} (m²) = ${total} dm².`,`Số viên gạch: ${total} : 4 = ${n} (viên). Đáp số: ${n} viên.`];return {stem:`Nền phòng học hình chữ nhật dài ${length} m, rộng ${width} m. Người ta lát kín nền bằng gạch hình vuông diện tích 4 dm², không để khe hở, không cắt gạch. Hỏi cần bao nhiêu viên gạch?`,answer:`${n} viên`,solution:rubric.join('\n'),rubric};}
};
const gardenPerimeter={
 id:'quality_garden_fence',lesson:18,required:[5,18],yccd:'yccd-g4-geo-02c-2',type:'essay',level:2,facet:'geometry',skill:'geo.perimeter_gate',skills:['geo.perimeter_gate'],method:['rectangle.perimeter','subtract.gate'],description:'Tính chiều dài hàng rào theo sơ đồ',score:[1,1.5,2],time:3,context:'garden_fence',visual:true,
 params:()=>pairs(range(8,29),range(3,12)).filter(([l,w])=>l>=w),
 build:([length,width])=>{const gate=2,p=2*(length+width),n=p-gate,rubric=[`Chu vi mảnh vườn: (${length} + ${width}) × 2 = ${p} (m).`,`Chiều dài hàng rào: ${p} − ${gate} = ${n} (m). Đáp số: ${n} m.`];return {stem:'Quan sát sơ đồ mảnh vườn hình chữ nhật. Người ta rào xung quanh vườn, chừa một lối vào rộng 2 m. Hỏi cần bao nhiêu mét hàng rào?',answer:`${n} m`,solution:rubric.join('\n'),rubric,visual:{kind:'garden_fence',data:{length,width,gate},svg:gardenFenceSvg({length,width,gate})}};}
};
/** Two real-world picture families; labels are the only numeric facts in the art. */
const routeRoundTrip={
 id:'quality_route_round_trip',lesson:5,yccd:'yccd-g4-num-02b',type:'essay',level:2,facet:'natural.problem',
 skill:'problem.route_round_trip',skills:['problem.route_round_trip'],method:['add.route.segments','multiply.return.trip'],
 description:'Đọc sơ đồ tuyến đường và tính quãng đường đi về',score:[1,1.5,2],time:3,context:'school_route',visual:true,
 params:()=>pairs(range(8,25),range(5,19)).map(([a,b])=>[a*20,b*20]),
 build:([homePark,parkSchool])=>{const oneWay=homePark+parkSchool,roundTrip=oneWay*2,rubric=[`Một chiều: ${homePark} + ${parkSchool} = ${oneWay} (m).`,`Cả đi và về: ${oneWay} × 2 = ${roundTrip} (m).`];return {stem:'Quan sát sơ đồ đường từ nhà qua công viên đến trường. Bạn Lan đi từ nhà đến trường và trở về nhà theo đúng đường cũ. Hỏi cả đi và về bạn đi bao nhiêu mét?',answer:`${roundTrip} m`,solution:rubric.join('\n'),rubric,visual:{kind:'route_stops',data:{homePark,parkSchool},svg:routeStopsSvg({homePark,parkSchool})}};}
};
// The task is a two-step add/subtract story problem with kilogram labels; it does not assess conversion of mass units.
const marketBaskets={
 id:'quality_market_baskets',lesson:5,required:[5],yccd:'yccd-g4-num-02b',type:'essay',level:2,facet:'natural.problem',
 skill:'measure.basket_remaining',skills:['measure.basket_remaining'],method:['add.basket.masses','subtract.sold.mass'],
 description:'Tính khối lượng còn lại từ hình hai sọt',score:[1,1.5,2],time:3,context:'fruit_market',visual:true,
 params:()=>pairs(range(9,26),range(5,19)).map(([a,b])=>[a,b,Math.max(2,Math.floor(a/3))]),
 build:([basketA,basketB,sold])=>{const total=basketA+basketB,left=total-sold,rubric=[`Lúc đầu hai sọt có: ${basketA} + ${basketB} = ${total} (kg).`,`Sau khi bán: ${total} − ${sold} = ${left} (kg).`];return {stem:`Quan sát hình hai sọt trái cây tại cửa hàng. Người bán lấy ${sold} kg trái cây từ sọt A, không lấy từ sọt B. Hỏi hai sọt còn lại tổng cộng bao nhiêu ki-lô-gam?`,answer:`${left} kg`,solution:rubric.join('\n'),rubric,visual:{kind:'market_baskets',data:{basketA,basketB},svg:marketBasketsSvg({basketA,basketB})}};}
};
const timePair={
 id:'quality_time_pair',lesson:19,yccd:timeY,type:'fill_blank',level:2,facet:'measurement',skill:'measure.time_total',skills:['measure.time_total'],method:['convert.minutes.seconds','add.duration'],description:'Đổi và tính thời gian',score:[.5,1,1.5,2],time:2,context:'sports_training',params:()=>pairs(range(2,22),range(11,58)),
 build:([a,b])=>blankResult(`Một bạn nhảy dây trong ${a} phút rồi chạy tại chỗ trong ${b} giây. Điền số thích hợp vào chỗ chấm:\na) Thời gian nhảy dây là ... giây.\nb) Tổng thời gian hai hoạt động là ... giây.`,[a*60,a*60+b],`a) ${a} phút = ${a*60} giây.\nb) ${a*60} + ${b} = ${a*60+b} (giây).`)
};
function fractionWritten(id,lesson,yccd,op,skill){
 const calc=(a,b,c,d)=>op==='+'?fractionText(a*d+c*b,b*d):op==='−'?fractionText(a*d-c*b,b*d):op==='×'?fractionText(a*c,b*d):fractionText(a*d,b*c);
 return {id,lesson,yccd,type:'essay',level:1,facet:'fraction.operations',skill,skills:[skill],method:[skill,'simplify.result'],description:`Thực hiện hai phép tính ${op==='+'?'cộng':op==='−'?'trừ':op==='×'?'nhân':'chia'} phân số`,score:[.5,1,1.5,2],time:3,params:()=>pairs(range(3,16),range(1,20)),build:([d,k])=>{const a=1+k%(d-1),c=1+(k+2)%(d-1),rows=op==='−'?[[d+a,d,c,2*d],[d+c,d,a,d]]:[[a,d,c,2*d],[c,d+1,a,2*(d+1)]];const expressions=rows.map(([a,b,c,d])=>`${a}/${b} ${op} ${c}/${d}`),answers=rows.map(row=>calc(...row)),rubric=expressions.map((e,i)=>`${'ab'[i]}) ${e} = ${answers[i]}. Thực hiện đúng phép tính.`);return {stem:'Tính:\n'+expressions.map((e,i)=>`${'ab'[i]}) ${e}`).join('\n'),answer:answers.map((a,i)=>`${'ab'[i]}) ${a}`).join('; '),solution:rubric.join('\n'),rubric};}};
}
const fractionWrittenPatterns=[fractionWritten('quality_frac_add_written',60,'yccd-g4-num-08','+','frac.add'),fractionWritten('quality_frac_sub_written',61,'yccd-g4-num-08','−','frac.subtract'),fractionWritten('quality_frac_mul_written',63,'yccd-g4-num-09a','×','frac.multiply'),fractionWritten('quality_frac_div_written',64,'yccd-g4-num-09a',':','frac.divide')];
export const assessmentExtensions=[massTotal,massDifference,massWritten,rectangleTiles,gardenPerimeter,routeRoundTrip,marketBaskets,timePair,...fractionWrittenPatterns];
function match(s,re){const m=s.match(re);if(!m)throw Error('Câu dẫn không khớp mẫu kiểm định mở rộng');return m.slice(1).map(Number);}
/** Independent solver: no cached answer or generator parameters are consulted. */
export function solveAssessmentExtension(id,q){
 if(!id.startsWith('quality_'))return null;
 const s=q.content;let answer,visual=null,intermediate=[];
 switch(id){
 case 'quality_mass_total_pair': {const [a,b]=match(s,/thu hoạch (\d+) tạ rau, buổi chiều thu hoạch (\d+) yến rau/);answer=`${a*100}; ${a*100+b*10}`;break;}
 case 'quality_mass_compare_pair': {const [a,b]=match(s,/thu gom (\d+) tạ giấy, lớp 4B thu gom (\d+) yến giấy/);if(a*100<=b*10)throw Error('Khối lượng không hợp lệ');answer=`${b*10}; ${a*100-b*10}`;break;}
 case 'quality_mass_packages': {const [a,b,c]=match(s,/nhận (\d+) bao hạt giống, mỗi bao nặng (\d+) yến, và thêm (\d+) tạ/);answer=`${a*b*10+c*100} kg`;intermediate=[a*b*10];break;}
 case 'quality_rectangle_tiles': {const [a,b]=match(s,/dài (\d+) m, rộng (\d+) m/);if(a<b||!b)throw Error('Kích thước sai');answer=`${a*b*25} viên`;intermediate=[a*b,a*b*100];break;}
 case 'quality_garden_fence': {const [gate]=match(s,/lối vào rộng (\d+) m/);const length=Number(q.diagramSvg?.match(/data-label="length"[^>]*>(\d+) m</)?.[1]),width=Number(q.diagramSvg?.match(/data-label="width"[^>]*>(\d+) m</)?.[1]);if(!(length>=width&&width>gate))throw Error('Dữ kiện sơ đồ sai');answer=`${2*(length+width)-gate} m`;visual={kind:'garden_fence',data:{length,width,gate}};intermediate=[2*(length+width)];break;}
 case 'quality_route_round_trip': {
  if(!s.includes('trở về nhà theo đúng đường cũ'))throw Error('Thiếu đường về');
  const tags=[...q.diagramSvg.matchAll(/<text data-distance="([01])"[^>]*>(\d+) m<\/text>/g)];
  if(tags.length!==2||tags.map(t=>t[1]).join(',')!=='0,1')throw Error('Thiếu hai đoạn đường trên hình');
  const homePark=+tags[0][2],parkSchool=+tags[1][2];answer=`${(homePark+parkSchool)*2} m`;
  visual={kind:'route_stops',data:{homePark,parkSchool}};intermediate=[homePark+parkSchool];break;
 }
 case 'quality_market_baskets': {
  const [sold]=match(s,/lấy (\d+) kg trái cây từ sọt A/);
  const tags=[...q.diagramSvg.matchAll(/<text data-weight="([AB])"[^>]*>Sọt [AB]: (\d+) kg<\/text>/g)];
  if(tags.length!==2||tags.map(t=>t[1]).join(',')!=='A,B')throw Error('Thiếu khối lượng hai sọt');
  const basketA=+tags[0][2],basketB=+tags[1][2];if(sold>=basketA)throw Error('Bán quá số hàng');
  answer=`${basketA+basketB-sold} kg`;visual={kind:'market_baskets',data:{basketA,basketB}};intermediate=[basketA+basketB];break;
 }
 case 'quality_time_pair': {const [a,b]=match(s,/trong (\d+) phút rồi chạy tại chỗ trong (\d+) giây/);answer=`${a*60}; ${a*60+b}`;break;}
 default: {
   if(!id.startsWith('quality_frac_'))throw Error('Mẫu mở rộng chưa có bộ giải');
   const expectedOp={quality_frac_add_written:'+',quality_frac_sub_written:'−',quality_frac_mul_written:'×',quality_frac_div_written:':'}[id];
   const rows=[...s.matchAll(/^([ab])\) (\d+)\/(\d+) ([+−×:]) (\d+)\/(\d+)$/gm)];
   if(rows.length!==2||rows.some(r=>r[4]!==expectedOp))throw Error('Thiếu phép tính phân số');
   answer=rows.map(r=>{const a=+r[2],b=+r[3],c=+r[5],d=+r[6],op=r[4];if(!b||!d||!c||(['+','−'].includes(op)&&b%d&&d%b))throw Error('Dữ kiện phân số sai');const n=op==='+'?a*d+c*b:op==='−'?a*d-c*b:op==='×'?a*c:a*d,den=op===':'?b*c:b*d;if(n<0)throw Error('Kết quả âm');return `${r[1]}) ${fractionText(n,den)}`;}).join('; ');
 }
 }
 return {answer,visual,intermediate};
}
