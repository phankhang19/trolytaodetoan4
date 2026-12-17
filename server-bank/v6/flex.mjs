/** Teacher-facing API. Draft request -> feasibility -> immutable plan -> reviewed exam drafts.
 * No AI, no filesystem writes, no hidden relaxation. The caller owns authorization/approval. */
import {hash,canonical,clone,fail,periods,TN,rank} from './common.mjs';
import {loadBank,createBankSnapshot,groupIndex,bankDigest,queryBank} from './bank.mjs';
import {createPlan,assembleFromPlan} from '../position-engine.mjs';
import {normalizeProfile,recordEligible,objectiveItems,uniformObjectiveScore,isBareFill,equivalenceKey,isRealWorld,matches,buildPolicy,measureCoverage,candidatePools,professionalEligible} from './selection.mjs';
import {listTemplates} from './templates.mjs';
import {solveFlexible} from './flex-solver.mjs';
import {prepareHistory,matrixFingerprint,newKnowledgeAfter} from './history.mjs';
import {diversityKeys} from './diversity.mjs';
import {rankMatrixProfilesForRequest} from './matrix-library.mjs';
import {coreScopeComplete,policyContext,objectiveMixRules,broadCoverageRules,periodicStructureIssues} from '../../lib/v6-periodic-policy.mjs';
const sum=a=>a.reduce((x,y)=>x+y,0),range=(a,b)=>Array.from({length:b-a+1},(_,i)=>i+a),uniq=a=>[...new Set(a)];
const types=new Set([...TN,'essay','word_problem','vertical_calc']);
const ntext=s=>String(s??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/đ/g,'d').toLowerCase().replace(/\s+/g,' ').trim();
const topicName=s=>{const t=ntext(s);return /hoat dong thuc hanh|trai nghiem/.test(t)?'Hoạt động thực hành và trải nghiệm':/thong ke|xac suat/.test(t)?'Thống kê và Xác suất':/hinh hoc|do luong|dai luong/.test(t)?'Hình học và Đo lường':/so va phep tinh/.test(t)?'Số và phép tính':null;};
const scoreUnits=(x,name)=>{if(!Number.isFinite(x)||!Number.isInteger(x*4)||x<0)fail(`${name} phải theo bước 0,25 điểm`,{code:'INVALID_SCORE',field:name,value:x});return x*4;};
const demand=(ok,msg,detail={})=>{if(!ok)fail(msg,detail);};
export function periodOf(config){if(config.period){demand(!!periods[config.period],'Kỳ kiểm tra không hợp lệ');return config.period;}const h=config.semester==='HK2'?'hk2':'hk1';return `${config.examType==='mid_term'?'mid_term':'final_term'}_${h}`;}
export function normalizeRequest(request){const c=clone(request.config??request);const period=periodOf(c),end=periods[period],scope=c.selectedLessonIds?.length?uniq(c.selectedLessonIds).sort((a,b)=>a-b):range(c.startLessonId??1,c.endLessonId??end);demand(scope.length&&scope.every(l=>Number.isInteger(l)&&l>=1&&l<=end),'Phạm vi vượt giới hạn kỳ kiểm tra của danh mục; cần xác nhận phạm vi thực học hợp lệ',{code:'INVALID_SCOPE',period,scope});
 const slots=request.slots??c.slots;const n=slots?.length??(Number(c.mcqCount??0)+Number(c.essayCount??0));demand(Number.isInteger(n)&&n>=1&&n<=40,'Với thang 10 và bước điểm 0,25, hỗ trợ 1–40 câu chính. Có thể dùng câu có nhiều ý.',{code:'QUESTION_COUNT',n});
 const mcq=slots?slots.filter(x=>TN.has(x.type)).length:Number(c.mcqCount??0),essay=n-mcq;demand(Number.isInteger(mcq)&&mcq>=0&&mcq<=n,'Số câu TN/TL không hợp lệ');if(slots){demand(slots.every(s=>types.has(s.type)&&[1,2,3].includes(s.level)&&s.score>0&&Number.isInteger(s.score*4)),'Đặc tả có dạng câu, mức hoặc điểm không hợp lệ');demand(sum(slots.map(s=>s.score))===10,'Tổng điểm từng vị trí đặc tả phải đúng 10');if(c.mcqCount!==undefined)demand(c.mcqCount===mcq,'Số câu TN lệch cấu hình đã duyệt');if(c.essayCount!==undefined)demand(c.essayCount===essay,'Số câu TL lệch cấu hình đã duyệt');}
 const duration=Number(c.durationMinutes??40);demand(Number.isFinite(duration)&&duration>=10&&duration<=120,'Thời lượng phải trong 10–120 phút');demand(c.totalPoints===undefined||c.totalPoints===10,'Đề kiểm tra hỗ trợ thang điểm 10');
 const codeCount=Number(request.codeCount??c.codeCount??1);demand(Number.isInteger(codeCount)&&codeCount>=1&&codeCount<=12,'Hỗ trợ tối đa 12 mã trong một lượt lập phương án; từng mã phải có biến thể đủ tương đương',{code:'CODE_COUNT',codeCount});
 const purpose=request.purpose??(['review','custom','15_min'].includes(c.examType)?'practice':'periodic');demand(['periodic','practice'].includes(purpose),'Mục đích không hợp lệ');
 const mode=c.levelRatioMode??'question_count';demand(['question_count','score_points'].includes(mode),'Chế độ mức độ không hợp lệ');
 const dist=c.levelDistribution??{level1:40,level2:40,level3:20};const pct=[dist.level1,dist.level2,dist.level3];demand(pct.every(x=>Number.isFinite(x)&&x>=0)&&Math.abs(sum(pct)-100)<1e-8,'Tỷ lệ ba mức phải cộng thành 100%');
 let countTargets=null,pointTargets=null;const warnings=[];if(mode==='score_points')pointTargets=pct.map((x,i)=>scoreUnits(x/10,`Mức ${i+1}`));else if(c.levelQuestionCounts){countTargets=[c.levelQuestionCounts.level1,c.levelQuestionCounts.level2,c.levelQuestionCounts.level3];demand(countTargets.every(x=>Number.isInteger(x)&&x>=0)&&sum(countTargets)===n,'Số câu theo ba mức không khớp tổng');}else{const raw=pct.map(x=>n*x/100);countTargets=raw.map(Math.floor);const idx=[0,1,2].sort((i,j)=>(raw[j]-countTargets[j])-(raw[i]-countTargets[i])||i-j);const missing=n-sum(countTargets);for(let i=0;i<missing;i++)countTargets[idx[i]]++;}
 if(mode==='question_count'&&!c.levelQuestionCounts&&countTargets.some((x,i)=>x!==n*pct[i]/100))warnings.push('Tỷ lệ theo số câu không chia hết; sử dụng phân bổ phần dư lớn nhất. Giáo viên cần duyệt số câu cụ thể.');
 if(slots){const counts=[1,2,3].map(l=>slots.filter(s=>s.level===l).length),points=[1,2,3].map(l=>sum(slots.filter(s=>s.level===l).map(s=>s.score*4)));if(c.levelRatioMode||c.levelQuestionCounts){if(mode==='score_points')demand(points.every((x,i)=>x===pointTargets[i]),'Điểm theo mức của đặc tả lệch cấu hình',{code:'LEVEL_SCORE_MISMATCH',actual:points.map(x=>x/4),expected:pointTargets.map(x=>x/4)});else demand(counts.every((x,i)=>x===countTargets[i]),'Số câu theo mức của đặc tả lệch cấu hình',{code:'LEVEL_COUNT_MISMATCH',actual:counts,expected:countTargets});}countTargets=counts;pointTargets=points;}
 const actualTN=slots?sum(slots.filter(s=>TN.has(s.type)).map(s=>s.score)):null;
 let tnUnits=c.mcqTotalPoints!==undefined?scoreUnits(c.mcqTotalPoints,'Điểm TN'):c.essayTotalPoints!==undefined?40-scoreUnits(c.essayTotalPoints,'Điểm TL'):purpose==='periodic'&&mcq===6&&essay===4?16:slots?actualTN*4:mcq===6&&essay===4?16:mcq===0?0:essay===0?40:Math.max(mcq,Math.min(40-essay,Math.round(40*mcq/(mcq+2*essay))));
 if(c.essayTotalPoints!==undefined)demand(tnUnits+scoreUnits(c.essayTotalPoints,'Điểm TL')===40,'Tổng điểm TN/TL phải bằng 10');demand(tnUnits>=mcq&&40-tnUnits>=essay&&(!mcq?tnUnits===0:true)&&(!essay?tnUnits===40:true),'Điểm từng phần không đủ cho số câu với bước 0,25',{code:'SECTION_SCORE',tnUnits,mcq,essay});if(slots)demand(actualTN*4===tnUnits,'Điểm TN/TL của đặc tả lệch cấu hình. Hãy lập lại ma trận từ cấu hình đã xác nhận; mặc định 6 TN + 4 TL là 4/6 điểm');
 for(const k of ['minVisualQuestions','minRealWorldQuestions'])if(request[k]!==undefined)demand(Number.isInteger(request[k])&&request[k]>=0&&request[k]<=n,`Chỉ tiêu ${k} không hợp lệ`);
 return {period,scope,n,mcq,essay,duration,codeCount,purpose,mode,pct,countTargets,pointTargets,tnUnits,slots,config:c,warnings,request:clone(request)};
}
const knownSkills={60:['frac.add'],61:['frac.subtract','frac.sub'],63:['frac.multiply','frac.mul'],64:['frac.divide','frac.div']};
const skillHint=(slot,bank)=>{if(slot.primarySkill)return [slot.primarySkill];if(slot.primarySkills?.length)return slot.primarySkills;const t=ntext(slot.assessmentContent??slot.mathType??'');const ids=slot.lessonIds??[];if(ids.length===1&&knownSkills[ids[0]]){const a=knownSkills[ids[0]],exact=bank.coreQuestions.filter(q=>q.lessonId===ids[0]&&a.includes(q.v6.primarySkill));if(exact.length)return a;}
 if(/rut gon phan so/.test(t)&&!/quy dong|so sanh/.test(t))return ['frac.reduce'];if(/quy dong mau so/.test(t)&&!/rut gon|so sanh/.test(t))return ['frac.common_denominator'];if(/so sanh phan so/.test(t)&&!/rut gon|quy dong/.test(t))return ['frac.compare','frac.interval_choice'];return null;};
export function slotToPosition(slot,bank){const f=clone(slot.filters??{});if(!types.has(slot.type))fail('Dạng câu chưa hỗ trợ',{slot});const section=TN.has(slot.type)?'TN':'TL';f.types=slot.type==='word_problem'?['essay','word_problem']:[slot.type];if(slot.type==='word_problem')f.realWorld=true;
 if(slot.lessonIds?.length)f.lessonIds=uniq(slot.lessonIds);if(slot.officialYccdId)f.yccdIds=[slot.officialYccdId];if(slot.topic){const t=topicName(slot.topic);if(t)f.topics=t==='Thống kê và Xác suất'?[t,'Một số yếu tố Thống kê và Xác suất']:[t];else if(ntext(slot.topic)!=='')fail('Mạch kiến thức chưa được ánh xạ',{code:'UNKNOWN_TOPIC',topic:slot.topic,slotId:slot.slotId});}
 const hint=skillHint(slot,bank);if(hint?.length)f.primarySkills=hint;if(slot.assessmentSkill)f.primarySkills=[slot.assessmentSkill];if(slot.assessmentSkill==='frac.operations'&&slot.subItemSpecs?.length===4&&slot.secondaryLearningObjectives?.length)f.taskFamilies=['exam_fraction_four'];if(slot.requiresVisual!==undefined)f.requiresVisual=!!slot.requiresVisual;if(slot.realWorld!==undefined)f.realWorld=!!slot.realWorld;if(slot.lockedGroupId)f.variantGroupIds=[slot.lockedGroupId];if(slot.lockedQuestionId)f.questionIds=[slot.lockedQuestionId];if(slot.equivalentSignature)f.equivalentSignature=slot.equivalentSignature;
 return {section,level:slot.level,score:slot.score,filters:f,teacherSlotId:slot.slotId,teacherRowId:slot.rowId,objectiveItemCount:slot.objectiveItemCount,objectiveUnit:slot.objectiveUnit,professionalProfile:slot.professionalProfile};}
export function capability(bank,scope,period){const list=queryBank(bank,{period,lessonIds:scope}),groups=new Map();for(const q of list){const k=[q.lessonId,q.officialYccdId,q.v6.primarySkill,q.type,q.level].join('|');let o=groups.get(k);if(!o){o={lessonId:q.lessonId,yccdId:q.officialYccdId,skill:q.v6.primarySkill,type:q.type,level:q.level,records:0,families:new Set(),visual:0,realWorld:0,scores:new Set()};groups.set(k,o);}o.records++;o.families.add(q.variantGroupId);o.visual+=Number(q.requiresVisual);o.realWorld+=Number(isRealWorld(q));q.allowedScores.forEach(s=>o.scores.add(s));}return [...groups.values()].map(o=>({...o,families:o.families.size,scores:[...o.scores].sort((a,b)=>a-b)}));}
/** Integer dynamic programming in quarter points; counts and scores remain separate. */
function standardShape(norm){return !norm.slots&&norm.purpose==='periodic'&&norm.mcq===6&&norm.essay===4&&norm.tnUnits===16&&norm.mode==='question_count'&&norm.countTargets.join(',')==='4,4,2'&&coreScopeComplete(norm.period,norm.scope)&&(!norm.request.objectiveUnit||norm.request.objectiveUnit===.5)&&!Object.keys(norm.request.filters??{}).length&&!norm.request.policy?.rules;}
function standardPositions(norm){const late=norm.period==='final_term_hk2',hk2=norm.period.endsWith('hk2'),newMath=norm.period!=='mid_term_hk1';const make=(section,level,score,filters)=>({section,level,score,objectiveUnit:section==='TN'?.5:undefined,professionalLayout:true,professionalProfile:'balanced-grade4-v2',filters});const tn=(l,s,f)=>make('TN',l,s,f),tl=(l,s,f)=>make('TL',l,s,f);
 const number=late?{primarySkills:['frac.reduce','frac.equivalent','frac.common_denominator'],types:['mcq']}:hk2?{facetPrefixes:['fraction.'],types:['mcq']}:{facets:['natural.structure'],types:['mcq']};
 const second=hk2?{types:['fill_blank','true_false'],facets:['fraction.compare','fraction.equivalence','measurement','natural.structure']}:{types:['fill_blank','true_false'],facets:['measurement','natural.structure']};
 const double=hk2?{types:['fill_blank','true_false'],facets:['measurement','natural.operations']}:{types:['fill_blank','true_false'],facets:['natural.operations','measurement']};
 const written=late?{types:['essay'],calculationBundle:true,facets:['fraction.operations'],taskFamilies:['exam_fraction_four']}:{types:['vertical_calc']};
 // The second written slot may assess calculation or a measurement/geometry procedure.
 // A whole-exam coverage rule guarantees a meaningful written measurement/geometry task.
 const calc={types:['essay'],facets:late?['fraction.operations','natural.operations','geometry','measurement']:['natural.operations','geometry','measurement']};
 const word=late?{types:['essay','word_problem'],facets:['fraction.application'],realWorld:true}:{types:['essay','word_problem'],realWorld:true,facets:['natural.problem','geometry','measurement']};
 return [tn(1,.5,number),tn(1,.5,{types:['mcq'],actualGeometry:true}),tn(1,1,second),tn(2,.5,hk2?{types:['mcq'],facets:['data']}:{types:['mcq'],facetPrefixes:['natural.','measurement','geometry']}),tn(2,1,double),tn(3,.5,{types:['mcq'],realWorld:true}),tl(1,2,written),tl(2,1,calc),tl(2,2,word),tl(3,1,{types:['essay','word_problem'],realWorld:true,requiresVisual:true})];}
function professionalContext(norm){return policyContext({...norm.config,mcqCount:norm.mcq,essayCount:norm.essay,mcqTotalPoints:norm.tnUnits/4},norm.scope,norm.period,norm.purpose);}
export function planPositions(bank,norm){
 if(norm.slots){const issues=periodicStructureIssues(norm.slots,professionalContext(norm));if(issues.length)fail('Bảng đặc tả chưa đạt cấu trúc đề kiểm tra định kỳ. '+issues.join(' '),{code:'PERIODIC_STRUCTURE_INVALID',issues});}
 if(standardShape(norm))return standardPositions(norm);
 const units=norm.request.objectiveUnit?[norm.request.objectiveUnit]:norm.slots?.some(s=>s.objectiveUnit)?[norm.slots.find(s=>s.objectiveUnit).objectiveUnit]:norm.mcq?[.5,.25,.75,1,1.25,1.5,2,2.5,5,10].filter(u=>Number.isInteger(norm.tnUnits/(u*4))&&norm.tnUnits/(u*4)>=norm.mcq):[null];
 let last;for(const unit of units){try{return allocatePositions(bank,norm,unit);}catch(e){if(!['NO_SCORE_ALLOCATION','ALLOCATION_SEARCH_LIMIT','TN_UNIT_INCOMPATIBLE'].includes(e.detail?.code))throw e;last=e;}}
 throw last??new Error('Không thể chia điểm trắc nghiệm thành đơn vị bằng nhau');
}
function allocatePositions(bank,norm,unit){if(norm.slots){const positions=norm.slots.map(s=>({...slotToPosition(s,bank),objectiveUnit:unit,professionalLayout:true}));const missing=positions.filter(p=>!bank.coreQuestions.some(q=>recordEligible(q,p,norm.scope,norm.period)));if(missing.length)fail('Chưa có ứng viên hợp lệ cho đặc tả với đơn vị điểm TN thống nhất',{code:'TN_UNIT_INCOMPATIBLE',unit,missing});return positions;}const {mcq,essay,tnUnits,mode,countTargets,pointTargets,period,scope,n,request}=norm;
 const candidates=queryBank(bank,{period,lessonIds:scope}),sc=new Map();for(const q of candidates){if(isBareFill(q)||!matches(q,request.filters??{}))continue;const key=q.section+q.level;let m=sc.get(key);if(!m){m=new Map();sc.set(key,m);}for(const s of q.allowedScores){if(!professionalEligible(q,s))continue;if(q.section==='TN'&&!uniformObjectiveScore(q,s,unit))continue;const u=s*4;let o=m.get(u)||{preferred:0,total:0};o.total++;if(q.v6.scorePolicy.preferred.includes(s))o.preferred++;m.set(u,o);}}
 // Report impossible score allocations before search. Do not enlarge allowed scores.
 for (const [section,count,points] of [['TN',mcq,tnUnits],['TL',essay,40-tnUnits]]) {
   if(!count) continue;
   const scores=[1,2,3].flatMap(level=>[...(sc.get(section+level)?.keys()??[])]);
   if(!scores.length) fail(`Không có câu hỏi ${section} phù hợp trong phạm vi đã chọn`,{code:'NO_SCORE_ALLOCATION',section,count,points:points/4});
   const min=Math.min(...scores),max=Math.max(...scores);
   if(points<count*min||points>count*max) fail(`Phần ${section} có ${count} câu, yêu cầu ${points/4} điểm nhưng ngân hàng chỉ đáp ứng từ ${count*min/4} đến ${count*max/4} điểm. Hãy chỉnh số câu hoặc điểm từng phần.`,{code:'NO_SCORE_ALLOCATION',section,count,points:points/4,minPerQuestion:min/4,maxPerQuestion:max/4,minTotal:count*min/4,maxTotal:count*max/4});
 }
 const reserveVertical=essay>0&&scope.includes(2)&&period!=='final_term_hk2'&&(mode==='question_count'?countTargets[0]>0:pointTargets[0]>=2)&&(!request.filters||!Object.keys(request.filters).length)&&candidates.some(q=>q.type==='vertical_calc'&&q.level===1);
 const sections=[...Array(mcq).fill('TN'),...Array(essay).fill('TL')];const totalBySection={TN:tnUnits,TL:40-tnUnits},countBySection={TN:mcq,TL:essay};let visits=0;const seen=new Set();
 const dfs=(i,leftTN,leftTL,remaining)=>{if(++visits>180000)return null;if(i===n)return leftTN===0&&leftTL===0&&remaining.every(x=>x===0)?[]:null;const key=[i,leftTN,leftTL,...remaining].join(',');if(seen.has(key))return null;seen.add(key);const section=sections[i],left=section==='TN'?leftTN:leftTL,sectionLeft=section==='TN'?mcq-i:n-i;if(left<sectionLeft)return null;const average=left/sectionLeft;let opts=[];for(let l=1;l<=3;l++){if(remaining[l-1]<=0||(reserveVertical&&i===mcq&&l!==1))continue;for(const [u,stats] of sc.get(section+l)??[]){if((reserveVertical&&i===mcq&&!candidates.some(q=>q.type==='vertical_calc'&&q.level===1&&q.allowedScores.includes(u/4)))||u<=0||u>left-sectionLeft+1||(mode==='score_points'&&u>remaining[l-1]))continue;opts.push({l,u,cost:Math.abs(u-average)*2+(stats.preferred?0:2)-Math.log(1+stats.total)*.12 + (request.allocationVariant?((parseInt(hash([String(request.seed??''),i,l,u]).slice(0,8),16)/0xffffffff)-.5)*3:0) +(section==='TN'?(l===1?-3:l===2?-.6:1.2):(l===3?-3:l===2?-1:1)) + (mode==='score_points'&&section==='TL'&&l===3&&remaining[l-1]-u>0&&remaining[l-1]-u<4?4:0) + (section==='TL'&&l===3&&u<4?3:0)});}}opts.sort((a,b)=>a.cost-b.cost||a.l-b.l||a.u-b.u);for(const o of opts){let r=[...remaining];r[o.l-1]-=mode==='score_points'?o.u:1;let a=leftTN-(section==='TN'?o.u:0),b=leftTL-(section==='TL'?o.u:0);if(a<0||b<0)continue;const result=dfs(i+1,a,b,r);if(result)return [{section,level:o.l,score:o.u/4,objectiveUnit:section==='TN'?unit:undefined,professionalLayout:true,filters:reserveVertical&&i===mcq?{types:['vertical_calc']}:clone(request.filters??{})},...result];}return null;};
 const positions=dfs(0,tnUnits,40-tnUnits,[...(mode==='score_points'?pointTargets:countTargets)]);if(!positions)fail('Không phân bổ được điểm và mức độ trong cấu hình đã yêu cầu',{code:visits>180000?'ALLOCATION_SEARCH_LIMIT':'NO_SCORE_ALLOCATION',visits,tnUnits,mode,countTargets,pointTargets});return positions.sort((a,b)=>(a.section===b.section?0:a.section==='TN'?-1:1)||a.level-b.level);}
function reportPools(bank,p,scope,variants,excluded=[]){return p.positions.map(pos=>{try{const groups=candidatePools(bank,{...p,positions:[pos]},scope,{variants,excludedFingerprints:excluded})[0];return {position:pos.position,teacherSlotId:pos.teacherSlotId,score:pos.score,level:pos.level,section:pos.section,filters:pos.filters,groups:groups.length,records:groups.length*variants,methods:new Set(groups.map(g=>g[0].v6.methodFamily)).size};}catch(e){if(e.detail?.code!=='EMPTY_SLOT_POOL')throw e;return {position:pos.position,teacherSlotId:pos.teacherSlotId,score:pos.score,level:pos.level,section:pos.section,filters:pos.filters,groups:0,records:0,methods:0};}});}
function buildFlexPolicy(norm,positions){const r=norm.request,policy={...clone(r.policy??{})};const rules=clone(policy.rules??((norm.slots||norm.purpose==='practice')?[]:buildPolicy(normalizeProfile({profiles:[]},{id:'policy',period:norm.period,scope:{startLessonId:norm.scope[0],endLessonId:norm.scope.at(-1)},durationMinutes:norm.duration,positions:positions.map(x=>({...x,filters:{}}))}),norm.scope).rules));if(r.minVisualQuestions>0)rules.push({id:'teacher_min_visual',select:{requiresVisual:true},minCount:r.minVisualQuestions});if(r.minRealWorldQuestions>0)rules.push({id:'teacher_min_real_world',select:{realWorld:true},minCount:r.minRealWorldQuestions});
 // Explicit specifications and practice requests are authoritative, not forcibly matched to a reference matrix.
 if(!norm.slots&&norm.purpose==='periodic'&&norm.mcq>0&&norm.scope.some(l=>[1,2,3,4,5,10,11,12,13,14,15,22,23,53,54,55,56,57,58,60,61,63,64,65].includes(l)))rules.push({id:'number_first_tn',select:{section:'TN',facetPrefixes:['natural.','fraction.']},minCount:1});
 if(!norm.slots&&norm.purpose==='periodic'&&norm.scope.includes(2)&&norm.period!=='final_term_hk2'&&positions.some(p=>p.section==='TL'&&p.level===1&&[.5,1,1.5,2].includes(p.score)))rules.push({id:'standard_written_calculation',select:{types:['vertical_calc']},minCount:1});
 const ctx=professionalContext(norm);
 // In the standard profile, the shared project policy is sufficient; the older
 // reference profiles can otherwise require additional mutually exclusive facets.
 if(standardShape(norm)||ctx.standard){const teacherRules=rules.filter(r=>r.id.startsWith('teacher_'));rules.length=0;rules.push(...teacherRules);}
 const shared=[...objectiveMixRules(ctx),...broadCoverageRules(ctx)];
 // Grade-4 full-period automatic form: protect major curriculum strands, not
 // merely the total number of questions. These are project design safeguards,
 // NOT Ministry-mandated percentages; teacher-authored slots are unchanged.
 if(standardShape(norm)){
  const numeric={facetPrefixes:['natural.','fraction.']};
  const geo={facets:['geometry','measurement']};
  const targets={
   mid_term_hk1:{number:[5,6],geometry:[4,4]},
   final_term_hk1:{number:[5,5],geometry:[5,5]},
   mid_term_hk2:{number:[5,5],geometry:[4,4.5]},
   final_term_hk2:{number:[6,6],geometry:[3,3.5]}
  }[norm.period];
  if(targets){
   rules.push({id:'stage3_number_strand_floor',select:numeric,minCount:targets.number[0],minScore:targets.number[1]});
   rules.push({id:'stage3_geometry_strand_cap',select:geo,maxCount:targets.geometry[0],maxScore:targets.geometry[1]});
  }
 }
 // An approved custom slot list remains immutable, but cannot bypass the policy.
 for(const rule of shared){const i=rules.findIndex(r=>r.id===rule.id);if(i>=0)rules[i]=rule;else rules.push(rule);}
 if(ctx.standard){
   const rule=norm.period==='final_term_hk2'?{id:'written_fraction_four',select:{section:'TL',taskFamilies:['exam_fraction_four']},minCount:1}:{id:'standard_written_calculation',select:{section:'TL',types:['vertical_calc']},minCount:1};
   const i=rules.findIndex(r=>r.id===rule.id);if(i<0)rules.push(rule);else rules[i]=rule;
 }
 policy.rules=rules;
 if(norm.slots){const repeated=positions.flatMap(p=>p.filters?.primarySkills?.length===1?p.filters.primarySkills:[]).filter((s,i,a)=>a.indexOf(s)!==i);if(repeated.length){policy.intentionalRepeatSkills=uniq(repeated);policy.maxRepeatedMethod=norm.n;}}
 if(r.intentionalRepeatSkills?.length){policy.intentionalRepeatSkills=uniq(r.intentionalRepeatSkills);policy.maxRepeatedMethod=r.maxRepeatedMethod??norm.n;}if(r.maxCharts!==undefined)policy.maxCharts=r.maxCharts;
 if(!norm.slots&&norm.purpose==='periodic'&&newKnowledgeAfter(norm.period)!==null&&norm.scope.some(l=>l>newKnowledgeAfter(norm.period)))policy.newKnowledgeAfter=newKnowledgeAfter(norm.period);
 for(const k of ['recentContextUses','recentShapeUses','recentStrategyUses','recentPatternUses','recentConceptUses','recentObjectiveUses','recentFacetUses','recentIdeaUses','recentContextHashUses'])if(r[k])policy[k]=r[k];if(r.recentFamilyUses)policy.recentFamilyUses=r.recentFamilyUses;if(r.recentMethodUses)policy.recentMethodUses=r.recentMethodUses;if(r.recentTaskUses)policy.recentTaskUses=r.recentTaskUses;policy.maxAttempts=r.maxAttempts??policy.maxAttempts??8000;return policy;}
function professionalReferencePolicy(norm,positions){
 const clean=positions.map(x=>({section:x.section,level:x.level,score:x.score,filters:{}}));
 return buildPolicy(normalizeProfile({profiles:[]},{id:'reference-policy',period:norm.period,scope:{startLessonId:norm.scope[0],endLessonId:norm.scope.at(-1)},durationMinutes:norm.duration,preserveOrder:!!norm.slots,positions:clean}),norm.scope);
}
function createFlexiblePlanOnce(bank,request,reference=null){const norm=normalizeRequest(request);let positions=planPositions(bank,norm),matrixReference=null;
 if(reference&&!norm.slots&&!Object.keys(request.filters??{}).length){
   const ref=reference.entry, available=clone(ref.profile.positions);
   {
     let reused=0;
     positions=positions.map(pos=>{if(pos.filters?.types?.includes('vertical_calc'))return pos;const j=available.findIndex(x=>x.section===pos.section&&x.level===pos.level&&x.score===pos.score);if(j<0)return pos;const [match]=available.splice(j,1);reused++;return {...pos,filters:{...pos.filters,...clone(match.filters??{})},roleId:match.roleId};});
     if(!reused)fail('Ma trận tham chiếu không có vị trí tương thích',{code:'REFERENCE_NO_MATCH'});
     matrixReference={id:ref.id,mode:'adapted',reusedPositions:reused,adjustedPositions:positions.length-reused,validation:ref.validation.status,approvalStatus:ref.approvalStatus};
   }
 }
 const p={id:request.id??'flex-'+hash([request.config??request,norm.scope]).slice(0,12),period:norm.period,scope:{startLessonId:norm.scope[0],endLessonId:norm.scope.at(-1)},durationMinutes:norm.duration,preserveOrder:!!norm.slots,sortQuestions:!norm.slots,positions};const profile=normalizeProfile(bank,p),policy=buildFlexPolicy(norm,matrixReference?positions.map(x=>({...x,filters:{}})):positions),seed=String(request.seed??'flex-default'),excluded=[...(request.excludedFingerprints??[])],blocks=[],diagnostics=[];let remain=norm.codeCount;
 for(let block=0;remain>0;block++){const variants=Math.min(3,remain);let custom=clone(p);if(block){custom.id=p.id+'-set-'+(block+1);custom.sortQuestions=false;custom.positions=blocks[0].profile.positions.map((pos,i)=>{const first=blocks[0].contracts[i],q=bank.coreQuestions.find(x=>x.id===first.allowedQuestionIds[0]);const filters={...pos.filters,equivalentSignature:equivalenceKey(q)};delete filters.variantGroupIds;delete filters.questionIds;return {...pos,filters};});}
 const normalized=normalizeProfile(bank,custom);const pool=reportPools(bank,normalized,norm.scope,variants,excluded);diagnostics.push(pool);const missing=pool.filter(x=>x.groups===0);if(missing.length)fail('Một hoặc nhiều vị trí chưa có câu hỏi đã kiểm định phù hợp',{code:'EMPTY_SLOT_POOL',block:block+1,missing,slots:pool});
 const plan=createPlan(bank,custom,{selectedLessonIds:norm.scope,variants,seed:seed+':'+block,policy,excludedFingerprints:excluded,solver:solveFlexible});diagnostics[diagnostics.length-1]=plan.profile.positions.map((x,i)=>({...pool.find(y=>y.teacherSlotId&&y.teacherSlotId===x.teacherSlotId||y.position===normalized.positions.find(z=>z.roleId===x.roleId)?.position),position:i+1}));blocks.push(plan);excluded.push(...plan.contracts.flatMap(c=>c.expectedFingerprints));remain-=variants;}
 const first=blocks[0],counts=[1,2,3].map(l=>positions.filter(p=>p.level===l).length),pointDist=[1,2,3].map(l=>sum(positions.filter(p=>p.level===l).map(p=>p.score)));const config={...first.config,...norm.config,semester:first.config.semester,examType:norm.config.examType??first.config.examType,format:norm.mcq&&norm.essay?'mcq_and_essay':norm.mcq?'mcq_only':'essay_only',totalPoints:10,mcqCount:norm.mcq,essayCount:norm.essay,mcqTotalPoints:norm.tnUnits/4,essayTotalPoints:10-norm.tnUnits/4,selectedLessonIds:norm.scope,startLessonId:norm.scope[0],endLessonId:norm.scope.at(-1),durationMinutes:norm.duration,codeCount:norm.codeCount,levelRatioMode:norm.mode,levelDistribution:{level1:norm.mode==='score_points'?pointDist[0]*10:counts[0]/norm.n*100,level2:norm.mode==='score_points'?pointDist[1]*10:counts[1]/norm.n*100,level3:norm.mode==='score_points'?pointDist[2]*10:counts[2]/norm.n*100},levelQuestionCounts:{level1:counts[0],level2:counts[1],level3:counts[2]}};
 const professionalWarnings=[];
 if(norm.slots&&norm.purpose==='periodic'){
   const referencePolicy=professionalReferencePolicy(norm,positions),lookup=new Map(bank.coreQuestions.map(q=>[q.id,q]));
   for(const b of blocks){const selected=b.contracts.map(c=>c.allowedQuestionIds.map(id=>lookup.get(id)));const review=measureCoverage(selected,b.profile.positions,{...referencePolicy,period:norm.period});
     professionalWarnings.push(...review.rules.filter(x=>!x.pass).map(x=>`Khuyến nghị chuyên môn chưa đạt: ${x.id} (${x.count} câu, ${x.score} điểm). Không tự thay đặc tả đã duyệt.`));
   }
 }
 const draft={version:'6.1.1',matrixReference,matrixFingerprint:matrixFingerprint(first.matrixSpecificationTable),bankHash:bankDigest(bank),seed,codeCount:norm.codeCount,config,teacherSlots:norm.slots??null,blocks,diagnostics,warnings:[...norm.warnings,...new Set(professionalWarnings),...(norm.slots?['Đặc tả giáo viên là ràng buộc chính; đối chiếu tính đại diện và thời lượng trước khi duyệt.']:[]),...blocks.flatMap(b=>b.coverage.advisory??[])],matrix:first.matrix,matrixSpecificationTable:first.matrixSpecificationTable};return {...draft,approvalHash:hash(draft)};}
/** Compare complete candidate examinations by conceptual novelty, not only by a
 * seed or a visible wording hash. The approved matrix/strand constraints are
 * already verified independently by createFlexiblePlanOnce.
 */
function candidateNovelty(plan,byId,history){
 const weights=[['stemPattern','recentPatternUses',28],['idea','recentIdeaUses',20],['concept','recentConceptUses',11],['reasoningStrategy','recentStrategyUses',6],['objective','recentObjectiveUses',2],['contextHash','recentContextHashUses',2],['facet','recentFacetUses',.2]];
 let score=0,stemRepeats=0,conceptRepeats=0,ideaRepeats=0;
 for(const block of plan.blocks){
  for(const contract of block.contracts){
   const r=byId.get(contract.allowedQuestionIds[0]);if(!r)continue;
   const d=diversityKeys(r);
   for(const [field,policyKey,weight] of weights){const count=history[policyKey]?.[d[field]]??0;if(count){score+=weight*Math.log2(1+count);if(field==='stemPattern')stemRepeats++;if(field==='concept')conceptRepeats++;if(field==='idea')ideaRepeats++;}}
  }
 }
 return {score,stemRepeats,conceptRepeats,ideaRepeats};
}
/** Automatic matrices must differ in assessment allocation, not just row IDs/order.
 * Explicit specifications and equivalent codes retain the teacher's matrix. */
export function createFlexiblePlan(bank,request){const req=prepareHistory(bank,request),norm=normalizeRequest(req),avoid=new Set(req.excludedMatrixFingerprints),automatic=!norm.slots&&!req.keepMatrix,attempts=automatic?6:1;let duplicate=0,lastError,lastDuplicate,recoverableSearch=false;
 if(standardShape(norm)){
  // Standard periodic forms keep the same counts, points, level distribution,
  // compulsory calculation slot and cross-strand coverage. Only auto-planned
  // YCCĐ/task allocations can rotate; approved teacher slots are immutable.
  const hasHistory=automatic&&(avoid.size>0||Object.keys(req.recentConceptUses??{}).length>0||Object.keys(req.recentPatternUses??{}).length>0);
  if(!hasHistory)return createFlexiblePlanOnce(bank,req);
  const lookup=new Map(bank.coreQuestions.map(q=>[q.id,q]));
  let winner=null,duplicateWinner=null,firstError;
  // Explore one valid matrix first. Under a dense recent history, a second
  // fully re-solved matrix can incur an extreme combinatorial search, even
  // though the first one already passes every curriculum and scoring check.
  // Select an alternative only while the recent history is still sparse or
  // when the first attempt was not feasible; never weaken the approved matrix.
  const denseHistory=Object.keys(req.recentIdeaUses??{}).length>=22;
  // A constrained matrix may exhaust the bounded DFS under one random seed.
  // Retry a small number of seed-distinct, equally strict allocations only when
  // no feasible plan has been found. Do not relax approved slots, score or scope.
  for(let i=0;i<5;i++){
   if(winner&&(denseHistory||(winner.novelty.stemRepeats===0&&winner.novelty.ideaRepeats===0)))break;
   if(i>=2&&(winner||duplicateWinner))break;
   try{
    const trial=createFlexiblePlanOnce(bank,{...req,seed:i?String(req.seed??'v6')+':novelty:'+i:req.seed});
    const novelty=candidateNovelty(trial,lookup,req);
    const value={trial,novelty};
    if(avoid.has(trial.matrixFingerprint)){
     if(!duplicateWinner||novelty.score<duplicateWinner.novelty.score)duplicateWinner=value;
    }else if(!winner||novelty.score<winner.novelty.score)winner=value;
    if(winner&&winner.novelty.stemRepeats===0&&winner.novelty.ideaRepeats===0)break;
   }catch(e){firstError??=e;if(!['SEARCH_LIMIT','NO_FEASIBLE_COMBINATION','EMPTY_SLOT_POOL'].includes(e?.detail?.code))throw e;}
  }
  const picked=winner??duplicateWinner;
  if(!picked)throw firstError??new Error('Không thể lập đề với cấu trúc đã yêu cầu');
  const {trial,novelty}=picked;
  const warnings=[];
  if(!winner)warnings.push('Kho ma trận chưa có phân bố YCCĐ mới thỏa mọi ràng buộc; giữ ma trận tương đương và ưu tiên câu khác.');
  if(novelty.ideaRepeats||novelty.stemRepeats)warnings.push(`Trong giới hạn YCCĐ và các mạch kiến thức đã duyệt, còn ${novelty.ideaRepeats} dạng suy luận gần với đề trước và ${novelty.stemRepeats} khuôn lời dẫn tương tự. Không có trùng nguyên câu; giáo viên nên xem lại các vị trí này.`);
  if(!warnings.length)return trial;
  const {approvalHash,...draft}=trial;
  draft.warnings=[...draft.warnings,...warnings];
  return {...draft,approvalHash:hash(draft)};
 }
 if(automatic&&!professionalContext(norm).broadMixed&&!Object.keys(req.filters??{}).length){
   const references=rankMatrixProfilesForRequest(norm).slice(0,2);
   for(const ref of references){
     try{const plan=createFlexiblePlanOnce(bank,{...req,seed:String(req.seed??'flex-default')+':ref:'+ref.entry.id},ref);if(avoid.has(plan.matrixFingerprint)){duplicate++;lastDuplicate=plan;continue;}return plan;}
     catch(e){if(!['EMPTY_SLOT_POOL','SEARCH_LIMIT','NO_FEASIBLE_COMBINATION','REFERENCE_NO_MATCH','TN_UNIT_INCOMPATIBLE','NO_SCORE_ALLOCATION'].includes(e?.detail?.code))throw e;lastError=e;}
   }
 }
 for(let i=0;i<attempts;i++){const candidate={...req,allocationVariant:i,seed:i?String(req.seed??'flex-default')+':matrix-novelty:'+i:req.seed};try{const plan=createFlexiblePlanOnce(bank,candidate);if(automatic&&avoid.has(plan.matrixFingerprint)){duplicate++;lastDuplicate=plan;continue;}return plan;}catch(e){lastError=e;recoverableSearch ||= ['SEARCH_LIMIT','NO_FEASIBLE_COMBINATION'].includes(e.detail?.code);if(!automatic||!['SEARCH_LIMIT','NO_FEASIBLE_COMBINATION','EMPTY_SLOT_POOL','NO_SCORE_ALLOCATION','TN_UNIT_INCOMPATIBLE'].includes(e.detail?.code))throw e;}}
 if(automatic&&!req.objectiveUnit){for(const unit of [.5,.25,1]){try{const fallback={...req,objectiveUnit:unit,seed:String(req.seed??'flex-default')+':unit:'+unit};const plan=createFlexiblePlanOnce(bank,fallback);if(avoid.has(plan.matrixFingerprint)){duplicate++;lastDuplicate=plan;continue;}const {approvalHash,...draft}=plan;draft.warnings.push('Không sử dụng được toàn bộ tỷ trọng khuyến nghị của ma trận tham chiếu; giữ nguyên cấu hình và các yêu cầu bắt buộc, cần giáo viên duyệt nội dung.');return {...draft,approvalHash:hash(draft)};}catch(e){lastError=e;recoverableSearch ||= ['SEARCH_LIMIT','NO_FEASIBLE_COMBINATION'].includes(e.detail?.code);}}}
 if(lastDuplicate){const {approvalHash,...draft}=lastDuplicate;draft.warnings.push('Giữ cấu trúc ma trận tương đương; nội dung câu hỏi vẫn được loại trùng theo lịch sử.');return {...draft,approvalHash:hash(draft)};}
 // A narrow practice scope may legitimately test the same skill through distinct
 // tasks. Never relax exact question identities, lesson range, type, score,
 // approved slots, teacher minima, or time. Report this structural concession.
 if(automatic&&norm.scope.length<=12&&!req.policy?.rules&&recoverableSearch){
   const eligible=queryBank(bank,{period:norm.period,lessonIds:norm.scope});
   const skills=uniq(eligible.map(q=>q.v6.primarySkill));
   for(const unit of req.objectiveUnit?[req.objectiveUnit]:norm.mcq?[.5,.25,1]:[undefined]){
     try{const plan=createFlexiblePlanOnce(bank,{...req,objectiveUnit:unit,intentionalRepeatSkills:skills,maxRepeatedMethod:norm.n,allocationVariant:1,seed:String(req.seed??'flex-default')+':narrow-scope:'+unit});const {approvalHash,...draft}=plan;draft.warnings.push('Phạm vi chuyên đề hẹp: một kỹ năng có thể được kiểm tra nhiều lần bằng câu hỏi khác nhau; giữ nguyên phạm vi, điểm, mức độ và lịch sử chống trùng.');return {...draft,approvalHash:hash(draft)};}catch(e){lastError=e;}
   }
 }
 throw lastError;}
export function inspectFeasibility(bank,request,{solve=true}={}){try{if(solve){const plan=createFlexiblePlan(bank,request);return {status:'feasible',plan,slots:plan.diagnostics[0],warnings:plan.warnings};}request=prepareHistory(bank,request);const norm=normalizeRequest(request),p=normalizeProfile(bank,{id:'preflight',period:norm.period,scope:{startLessonId:norm.scope[0],endLessonId:norm.scope.at(-1)},durationMinutes:norm.duration,preserveOrder:!!norm.slots,positions:planPositions(bank,norm)});const slots=reportPools(bank,p,norm.scope,Math.min(3,norm.codeCount),request.excludedFingerprints);return {status:slots.some(s=>!s.groups)?'missing_candidates':'candidate_check_only',slots,warnings:norm.warnings};}catch(e){return {status:e.detail?.code?.includes('SEARCH_LIMIT')?'search_limit':'not_satisfied',message:e.message,detail:e.detail??{}};}}
export function assembleFlexible(bank,plan,{approvedHash,history=[],historyExams=[],usageHistory,excludedFingerprints=[]}={}){const {approvalHash,...rest}=plan;demand(approvedHash===approvalHash&&hash(rest)===approvalHash&&bankDigest(bank)===plan.bankHash,'Hợp đồng linh hoạt chưa duyệt, bị thay đổi hoặc ngân hàng đã cập nhật',{code:'APPROVAL_MISMATCH'});const exclusions=prepareHistory(bank,{history,historyExams,usageHistory,excludedFingerprints}).excludedFingerprints;let versions=[];for(const b of plan.blocks){const e=assembleFromPlan(bank,b,{approvedHash:b.planHash,seed:b.seed,excludedFingerprints:exclusions});for(const v of e.versions){const code=String(101+versions.length);versions.push({...v,code,blockPlanHash:b.planHash,blockCode:v.code});}}demand(versions.length===plan.codeCount,'Thiếu mã đề');demand(new Set(versions.flatMap(v=>v.questions.map(q=>q.id))).size===sum(versions.map(v=>v.questions.length)),'Trùng mã câu giữa các mã đề');return {config:clone(plan.config),matrix:clone(plan.matrix),matrixSpecificationTable:clone(plan.matrixSpecificationTable),versions,approvedPlanHash:approvalHash,status:'draft_pending_exam_review'};}
/** Explicit locking keeps the approved family; a new plan always needs new approval. */
export function reviseFlexiblePlan(bank,oldPlan,request,{keepPositions=[]}={}){const slots=clone(request.slots??oldPlan.teacherSlots??oldPlan.matrixSpecificationTable);for(const p of keepPositions){demand(Number.isInteger(p)&&p>0&&p<=slots.length,'Vị trí khóa không hợp lệ');const old=oldPlan.blocks[0].contracts[p-1];demand(!!old,'Không tìm thấy vị trí đã duyệt');slots[p-1].lockedGroupId=old.signature.group;}return createFlexiblePlan(bank,{...request,slots});}
/** Larger in-memory candidate snapshot, not a giant list of fixed exams. */
export function loadFlexibleBank({seed='v6-flex-bank',familiesPerTemplate=1000}={}){return loadBank(undefined,{seed,familiesPerTemplate});}
