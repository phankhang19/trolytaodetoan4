/** Independent solvers read visible stems and SVG, never parameters/cached answers. */
import {fmt,fractionText,fail} from './common.mjs';
const read=(s,re)=>{let m=s.match(re);if(!m)fail('Câu dẫn không đúng mẫu kiểm định mới',{stem:s});return m.slice(1).map(x=>Number(x.replaceAll(' ','')))};
const req=(v,s)=>{if(!v)fail(s)};
export function solveExtra(t,q){let s=q.content,answer,visual=null,intermediate=[];
 switch(t){
 case 'budget_pair_mcq':{let [cap,a,b,c]=read(s,/Mai có (\d+) nghìn đồng.*?bút giá (\d+) nghìn đồng, vở giá (\d+) nghìn đồng, hộp màu giá (\d+) nghìn đồng/);let opts=[[a+b,'Bút và vở'],[a+c,'Bút và hộp màu'],[b+c,'Vở và hộp màu']].filter(x=>x[0]<=cap).sort((x,y)=>y[0]-x[0]);req(opts.length&&(!opts[1]||opts[0][0]>opts[1][0]),'Phương án không duy nhất');answer=opts[0][1];break;}
 case 'fraction_cards_mcq':{let f=[...s.matchAll(/(\d+)\/(\d+)/g)].map(x=>[+x[1],+x[2]]);req(f.length===6,'Thiếu phân số');let [lo,hi]=f.slice(4);let inside=f.slice(0,4).map((x,i)=>[x,i]).filter(([x])=>x[0]*lo[1]>lo[0]*x[1]&&x[0]*hi[1]<hi[0]*x[1]);req(inside.length===1,'Không duy nhất');answer=['Nam','Hoa','Minh','Lan'][inside[0][1]];break;}

 case 'natural_add_written':case 'natural_sub_written':{let [a,b]=read(s,/Tính: ([\d ]+) [ +−] ([\d ]+)\./);answer=fmt(t==='natural_add_written'?a+b:a-b);break;}
 case 'even_written':{let [a]=read(s,/Số ([\d ]+) là số chẵn hay số lẻ\?/);answer=a%2?'Số lẻ':'Số chẵn';break;}
 case 'expression_written':{let [a,b,c]=read(s,/biểu thức (\d+) × m \+ (\d+) với m = (\d+)\./);answer=String(a*c+b);break;}
 case 'natural_round_written':{let [a]=read(s,/Làm tròn số ([\d ]+) đến hàng trăm nghìn/);answer=fmt(Math.floor((a+50000)/100000)*100000);break;}
 case 'mass_written':{let [a,b]=read(s,/Đổi (\d+) tạ (\d+) yến ra ki-lô-gam/);answer=`${100*a+10*b} kg`;break;}
 case 'fraction_strip_written':{const parts=[...q.diagramSvg.matchAll(/<rect\s+data-part="\d+"[^>]*fill="([^"]+)"[^>]*>/g)];let d=parts.length,n=parts.filter(x=>x[1]!=='#ffffff').length;req(n>0&&n<d,'Hình phân số sai');answer=`${n}/${d}`;visual={kind:'strip',data:{denominator:d,shaded:n}};break;}
 case 'fraction_add_written':case 'fraction_sub_written':case 'fraction_mul_written':case 'fraction_div_written':{let [a,b,c,d]=read(s,/Tính: (\d+)\/(\d+) [+:×−] (\d+)\/(\d+)\./);if(/add|sub/.test(t))req(b%d===0||d%b===0,'Mẫu số không phù hợp lớp 4');let [n,m]=t.includes('_add')?[a*d+c*b,b*d]:t.includes('_sub')?[a*d-c*b,b*d]:t.includes('_mul')?[a*c,b*d]:[a*d,b*c];req(n>=0&&m>0,'Phân số không hợp lệ');answer=fractionText(n,m);break;}
 case 'mean_written':{let [a,b,c]=read(s,/ba số (\d+), (\d+) và (\d+)/);req((a+b+c)%3===0,'Trung bình không nguyên');answer=String((a+b+c)/3);break;}
 case 'garden_area_mcq':{let [l]=read(q.diagramSvg,/data-label="length"[^>]*>(\d+) m/),[w]=read(q.diagramSvg,/data-label="width"[^>]*>(\d+) m/);answer=`${100*l*w} dm²`;visual={kind:'garden',data:{length:l,width:w}};break;}
 case 'chart_total_mcq':{let ticks=[...q.diagramSvg.matchAll(/data-tick="(\d+)"[^>]*y="([\d.]+)"/g)];req(ticks.length>=2,'Thiếu vạch biểu đồ');let k=(+ticks[0][2]-+ticks[1][2])/(+ticks[1][1]-+ticks[0][1]);let values=[...q.diagramSvg.matchAll(/data-bar="\d+"[^>]*height="([\d.]+)"/g)].map(x=>Math.round(+x[1]/k));req(values.length===4,'Thiếu cột');answer=`${values.reduce((a,b)=>a+b)} quyển`;visual={kind:'chart',data:{values}};break;}
 case 'round_ticket_mcq':{let [lo,c]=read(s,/lớn hơn ([\d ]+) mà khi làm tròn đến hàng trăm nghìn được ([\d ]+)/);let n=Math.max(lo+1,c-50000);if(n%2)n++;req(n<c+50000,'Không có số hợp lệ');answer=fmt(n);break;}
 case 'bus_seats_mcq':{let [n,k,a,b]=read(s,/Có (\d+) học sinh đi tham quan\. Nhà trường có (\d+) xe lớn, mỗi xe chở được nhiều nhất (\d+) học sinh, và đủ xe nhỏ, mỗi xe chở được nhiều nhất (\d+) học sinh/);let best=Infinity;for(let i=0;i<=k;i++)for(let j=0;j<=Math.ceil(n/b);j++)if(i*a+j*b>=n)best=Math.min(best,i+j);answer=`${best} xe`;break;}
 case 'mass_limit_mcq':{let [cap,a,b,c]=read(s,/nhiều nhất (\d+) kg\. Có ba bao gạo nặng lần lượt (\d+) yến, (\d+) kg và (\d+) kg/);let v=[10*a,b,c],pairs=[];for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)if(v[i]+v[j]<=cap)pairs.push([v[i],v[j],v[i]+v[j]]);pairs.sort((x,y)=>y[2]-x[2]);req(pairs.length&&(!pairs[1]||pairs[0][2]>pairs[1][2]),'Không duy nhất');answer=`${pairs[0][0]} kg và ${pairs[0][1]} kg`;break;}
 case 'garden_best_mcq':{let [p,a,b,c,d]=read(s,/Có (\d+) m hàng rào.*?chiều rộng (\d+) m, (\d+) m, (\d+) m và (\d+) m/);let vals=[a,b,c,d].map(w=>[w,w*(p/2-w)]).sort((x,y)=>y[1]-x[1]);req(vals[0][1]>vals[1][1]&&vals[0][0]>0,'Không có đáp án duy nhất');answer=`${vals[0][0]} m`;break;}
 case 'mean_goal_mcq':{let [a,b,m]=read(s,/thu gom được (\d+) kg và (\d+) kg giấy vụn.*?ít nhất (\d+) kg mỗi ngày/);answer=`${3*m-a-b} kg`;break;}
 case 'fraction_budget_mcq':{let [n,z]=read(s,/có (\d+) quyển truyện.*?giữ lại ít nhất (\d+) quyển/);req(n%12===0&&s.includes('1/4 số truyện ban đầu')&&s.includes('1/3 số truyện ban đầu'),'Giả thiết phân số sai');answer=`${n-n/4-n/3-z} quyển`;break;}
 default:return null;
 }return {answer,visual,intermediate};
}
