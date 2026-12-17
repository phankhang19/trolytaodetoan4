/** Reproducible generation audit: actual V6 engine, no external API or AI. */
import {writeFileSync,mkdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {generateForApp,getRuntimeBank} from '../server-bank/v6/app-bridge.mjs';
import {diversityKeys,describeDiversity} from '../server-bank/v6/diversity.mjs';
const bank=getRuntimeBank(),byFingerprint=new Map(bank.coreQuestions.map(q=>[q.contentFingerprint,q]));
const periodConfigs=[['HK1','mid_term',17],['HK1','final_term',37],['HK2','mid_term',59],['HK2','final_term',73]];
const times=Number(process.argv[2]||2);
const all=[],report={bankRecords:bank.coreQuestions.length,periods:[],warnings:[],generatedAt:new Date().toISOString()};
for(const [semester,examType,end] of periodConfigs){
 const config={semester,examType,durationMinutes:40,totalPoints:10,format:'mcq_and_essay',startLessonId:1,endLessonId:end,selectedLessonIds:Array.from({length:end},(_,i)=>i+1),levelDistribution:{level1:40,level2:40,level3:20},levelRatioMode:'question_count',mcqCount:6,essayCount:4,mcqTotalPoints:4,essayTotalPoints:6,codeCount:1};
 const previous=[],p={period:semester+'_'+examType,exams:[],questionReuse:0,knownStemReuse:0,knownConceptReuse:0};
 const periodSet=new Set(),stemSet=new Set(),conceptSet=new Set();
 for(let i=0;i<times;i++){
  const id=`stage3-${semester}-${examType}-${i}`,start=Date.now();
  const r=generateForApp({config,seed:id,historyExams:previous});
  const qs=r.versions[0].questions,usage=r.usageHistory;
  const real=qs.map(q=>byFingerprint.get(q.v6BankFingerprint)).filter(Boolean);
  for(const x of real){const d=diversityKeys(x);if(periodSet.has(x.contentFingerprint))p.questionReuse++;periodSet.add(x.contentFingerprint);if(stemSet.has(d.stemPattern))p.knownStemReuse++;stemSet.add(d.stemPattern);if(conceptSet.has(d.concept))p.knownConceptReuse++;conceptSet.add(d.concept);}
  const item={id,questionCount:qs.length,coverage:r.coverage,strands:r.coverage.strandScores,types:qs.map(q=>q.type),yccd:[...new Set(qs.map(q=>q.officialYccdId||q.learningObjective))],diversity:describeDiversity(real),elapsedMs:Date.now()-start,warningCount:r.warnings?.length??0,templateIds:real.map(x=>x.v6.origin?.templateId??'legacy'),questions:qs.map((q,j)=>({position:j+1,content:q.content,type:q.type,score:q.score,level:q.level,v6BankFingerprint:q.v6BankFingerprint,answer:r.versions[0].gradingGuide[j]?.answerSummary}))};
  p.exams.push(item);all.push(item);
  if(qs.length!==10||Math.abs(qs.reduce((n,q)=>n+q.score,0)-10)>1e-6||!r.coverage.passed)throw Error('MA TRẬN / ĐIỂM SAI: '+id);
  if(new Set(qs.map(q=>q.v6BankFingerprint)).size!==10)throw Error('TRÙNG CÂU TRONG ĐỀ: '+id);
  if(p.questionReuse)throw Error('TRÙNG NGUYÊN CÂU GIỮA CÁC ĐỀ: '+id);
  previous.push({id,createdAt:new Date(Date.now()-i*1000).toISOString(),updatedAt:new Date(Date.now()-i*1000).toISOString(),questions:qs,examCodes:r.versions,matrixSpecificationTable:r.matrixSpecificationTable,v6UsageHistory:usage});
  console.log('PASS',id,'YCCĐ',item.yccd.length,'contexts',item.diversity.distinctContexts,'strategies',item.diversity.distinctStrategies,'ms',item.elapsedMs);
 }
 p.distinctQuestionFingerprints=periodSet.size;p.distinctStemPatterns=stemSet.size;p.distinctConcepts=conceptSet.size;report.periods.push(p);
}
const output=resolve(process.env.STAGE3_AUDIT_OUTPUT||'qa-v6/local-results/stage3-generation-audit.json');
mkdirSync(dirname(output),{recursive:true});
writeFileSync(output,JSON.stringify(report,null,2));
console.log('PASS',all.length,'actual bank exams, reused question fingerprints 0, per-period families',report.periods.map(x=>({period:x.period,distinctQuestionFingerprints:x.distinctQuestionFingerprints,stemReuse:x.knownStemReuse,conceptReuse:x.knownConceptReuse})));
