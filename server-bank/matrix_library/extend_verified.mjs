// Additional reusable detailed matrices. Every entry must have a constructive feasibility witness.
// No question IDs or answer keys are embedded in the reusable matrix profile.
import {readFileSync,writeFileSync} from 'node:fs';
import {loadBank,validateProfile,validateSelection} from '../position-engine.mjs';
import {normalizeProfile,recordEligible,familySignature} from '../v6/selection.mjs';
import {bankDigest} from '../v6/bank.mjs';
import {canonical,hash} from '../v6/common.mjs';
const bank=loadBank(), pool=new Map(bank.coreQuestions.map(q=>[q.id,q]));
const root=new URL('./',import.meta.url), read=f=>JSON.parse(readFileSync(new URL(f,root),'utf8'));
const catalog=read('profiles.json'), sources=read('official_sources.json').sources, samples=read('../mau_de_24_khung.json');
const entries=catalog.entries.filter(x=>x.origin==='generated_validated'), seen=new Set(entries.map(x=>x.matrixSignature));
const labels={mid_term_hk1:'Giữa học kỳ I',final_term_hk1:'Cuối học kỳ I',mid_term_hk2:'Giữa học kỳ II',final_term_hk2:'Cuối học kỳ II'};
const counts={}, byBase={}, failed=[];
for(const x of entries)if(x.validation.bankHash!==bankDigest(bank))throw Error('Stale broad matrix: '+x.id);
for(const sample of samples){
 const p=sample.plan, period=p.profile.period;
 if(p.bankHash!==bankDigest(bank))throw Error('Stale witness '+p.profileId);
 const groups=p.contracts.map(c=>c.allowedQuestionIds.map(id=>pool.get(id)));
 if(groups.some((g,i)=>g.length!==3||g.some(q=>!q||canonical(familySignature(q))!==canonical(p.contracts[i].signature))))throw Error('Invalid family witness');
 const combinations=[];
 // Prioritize specifications anchoring distinct knowledge facets and different task types.
 for(let i=0;i<p.contracts.length;i++)for(let j=i+1;j<p.contracts.length;j++)if(p.contracts[i].signature.skill!==p.contracts[j].signature.skill)combinations.push([i,j]);
 combinations.sort((a,b)=>{const w=x=>Number(p.contracts[x[0]].signature.facet!==p.contracts[x[1]].signature.facet)*2+Number(p.contracts[x[0]].section!==p.contracts[x[1]].section);return w(b)-w(a)||hash([p.profileId,a]).localeCompare(hash([p.profileId,b]));});
 let n=0;
 for(const pair of combinations){if(n>=16)break;
 const positions=p.contracts.map((c,i)=>({position:i+1,section:c.section,level:c.level,score:c.score,roleId:c.roleId,filters:{...c.filters,facets:[c.signature.facet],...(pair.includes(i)?{primarySkills:[c.signature.skill]}:{})}}));
 const signature=hash([period,positions.map(c=>canonical([c.section,c.level,c.score,c.filters.facets,c.filters.primarySkills??[],!!c.filters.calculationBundle])).sort()]);
 if(seen.has(signature))continue;
 const seq=(counts[period]??0)+1,id=`mx-${period}-focus-${String(seq).padStart(3,'0')}`;
 const profile={id,period,durationMinutes:p.profile.durationMinutes,scope:p.profile.scope,title:`${labels[period]} – Ma trận có kỹ năng trọng tâm ${seq}`,sourceModel:'V6.0.2 tổng hợp, có hai yêu cầu kỹ năng bắt buộc; không phải ma trận trường ban hành.',positions};
 try{validateProfile(profile);const norm=normalizeProfile(bank,profile), scope=p.config.selectedLessonIds;
 const policy=structuredClone(p.selectionPolicy);delete policy.recentFamilyUses;delete policy.recentMethodUses;policy.maxAttempts=3000;
 for(const [i,g] of groups.entries())if(g.some(q=>!recordEligible(q,norm.positions[i],scope,period)))throw Error('Invalid focused witness');
 const cov=validateSelection(groups,norm,policy);
 const rows=p.matrixByStrand.map(r=>({topic:r.topic,totalQuestions:r.totalQuestions,totalScore:r.totalScore,cells:Object.fromEntries(Object.entries(r.cells).map(([k,c])=>[k,{count:c.count,score:c.score}]))}));
 entries.push({id,period,origin:'generated_skill_focus',approvalStatus:'pending_teacher_review',derivedFrom:p.profileId,referenceSourceIds:sources.filter(s=>s.period===period&&s.accessStatus.startsWith('read')).map(s=>s.id),matrixSignature:signature,focusSkills:pair.map(i=>({position:i+1,skill:p.contracts[i].signature.skill,facet:p.contracts[i].signature.facet,description:p.matrixSpecificationTable[i].taskDescription})),profile,policy,summary:{questionCount:positions.length,tnCount:norm.tnCount,tlCount:norm.tlCount,tnPoints:norm.tnPoints,tlPoints:norm.tlPoints,levelPoints:norm.pointDistribution,strandScores:cov.strandScores,fractionScore:cov.fractionScore},rows,validation:{status:'constructive_witness_pass',witnessBase:p.profileId,witnessPlanHash:p.planHash,bankHash:p.bankHash,checkedGroups:groups.length,scoreFitWarningCount:cov.scoreFitWarnings.length}});counts[period]=seq;seen.add(signature);n++;
 }catch(e){failed.push({id,base:p.profileId,message:e.message});}
 }
 byBase[p.profileId]=n;
}
const totalCounts=Object.fromEntries(Object.keys(labels).map(k=>[k,entries.filter(x=>x.period===k).length]));
const broad=entries.filter(x=>x.origin==='generated_validated').length;
writeFileSync(new URL('profiles.json',root),JSON.stringify({...catalog,entries},null,2));
writeFileSync(new URL('../reports/matrix_library_build.json',root),JSON.stringify({counts:totalCounts,broadIndependentResolves:broad,broadCheckedVersions:broad*3,focusedConstructiveWitnesses:entries.length-broad,distinctMatrices:entries.length,byBase,failed,definition:'Broad: distinct multiset of section/level/score/facet, independently re-solved. Focused: two additional explicit mandatory skills, checked against complete compatible A/B/C witness from a validated base plan. No duplicate by permutation, no official attribution.',limits:'First broad expansion stopped by time budget after two completed rounds. Focused matrices have a constructive witness, not a separately generated exam for every profile. They may have fewer valid combinations; all require teacher review.'},null,2));
console.log({total:entries.length,broad,focused:entries.length-broad,totalCounts,failed:failed.length});
