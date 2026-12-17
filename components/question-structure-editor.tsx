'use client';
import React, {useEffect, useMemo, useState} from 'react';
import type {MathExam,QuestionItem,QuestionLevel,QuestionType} from '@/lib/types';
import {MathText} from './math-text';
import {QuestionVisual} from './question-visual';
import {AlertCircle,CheckCircle2,RefreshCw,Table2} from 'lucide-react';

export type StructureChange={slotId:string;yccdId:string;type:QuestionType;level:QuestionLevel;score?:number;variantIndex?:number};
export type StructurePreview={exam:MathExam;baseUpdatedAt:string;baseMatrixVersion?:number;retainedOrders:number[];changedOrders:number[];originalOrder:number;warnings?:string[]};
export type RevisionOptions={slotId:string;score:number;current:{yccdId:string;type:QuestionType;level:QuestionLevel};yccds:Array<{id:string;text:string;types:Record<string,number[]>}>};
const labels:Record<string,string>={mcq:'Trắc nghiệm',true_false:'Đúng – sai',matching:'Nối',fill_blank:'Điền khuyết',short_answer:'Trả lời ngắn',vertical_calc:'Đặt tính',essay:'Tự luận',word_problem:'Bài toán có lời văn'};
const fmt=(n:number)=>n.toLocaleString('vi-VN',{maximumFractionDigits:2});

/** A compact filter inside the existing right-side preview panel. No AI or image editor. */
export function QuestionStructureEditor({exam,question,activeCode,onLoad,onPreview,onConfirm}:{exam:MathExam;question:QuestionItem;activeCode:string;onLoad:(slotId:string)=>Promise<RevisionOptions>;onPreview:(change:StructureChange)=>Promise<StructurePreview>;onConfirm:(preview:StructurePreview)=>Promise<void>}){
 const slot=exam.matrixSpecificationTable?.find(s=>s.slotId===question.matrixSlotId)||exam.matrixSpecificationTable?.find(s=>s.order===question.order);
 const [options,setOptions]=useState<RevisionOptions|null>(null);
 const [yccd,setYccd]=useState('');const [type,setType]=useState<QuestionType>(question.type);const [level,setLevel]=useState<QuestionLevel>(question.level);
 const [preview,setPreview]=useState<StructurePreview|null>(null);const [accepted,setAccepted]=useState(false);
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [variant,setVariant]=useState(0);
 useEffect(()=>{let alive=true;setOptions(null);setPreview(null);setError('');setAccepted(false);if(!slot)return;
  onLoad(slot.slotId).then(o=>{if(!alive)return;setOptions(o);const id=o.yccds.some(x=>x.id===o.current.yccdId)?o.current.yccdId:o.yccds[0]?.id||'';setYccd(id);const types=o.yccds.find(x=>x.id===id)?.types||{};const t=types[o.current.type]?.length?o.current.type:Object.keys(types)[0] as QuestionType||o.current.type;setType(t);setLevel(types[t]?.includes(o.current.level)?o.current.level:types[t]?.[0] as QuestionLevel||o.current.level);}).catch(e=>{if(alive)setError(e instanceof Error?e.message:'Không đọc được ngân hàng câu hỏi.');});
  return()=>{alive=false};
 },[exam.id,exam.approvedMatrixVersion,exam.updatedAt,question.id,slot?.slotId]);
 const chosen=useMemo(()=>options?.yccds.find(y=>y.id===yccd),[options,yccd]);
 const types=chosen?.types||{};
 const possibleLevels=types[type]||[];
 const allTypes=['mcq','true_false','matching','fill_blank','short_answer','vertical_calc','essay'];
 const clear=()=>{setPreview(null);setAccepted(false);setError('');setVariant(0)};
 const selectYccd=(next:string)=>{const tps=options?.yccds.find(x=>x.id===next)?.types||{};const newType=tps[type]?.length?type:Object.keys(tps)[0] as QuestionType||type;setYccd(next);setType(newType);setLevel(tps[newType]?.includes(level)?level:tps[newType]?.[0] as QuestionLevel||level);clear()};
 const selectType=(next:QuestionType)=>{setType(next);setLevel(types[next]?.includes(level)?level:types[next]?.[0] as QuestionLevel||level);clear()};
 const selectedCode=preview?.exam.examCodes?.find(c=>c.code===activeCode)||preview?.exam.examCodes?.[0];
 const newQ=selectedCode?.questions.find(q=>q.order===question.order)||preview?.exam.questions.find(q=>q.order===question.order);
 const newG=selectedCode?.gradingGuide.find(g=>g.questionId===newQ?.id)||selectedCode?.gradingGuide.find(g=>g.questionOrder===question.order);
 const codeCount=preview?.exam.examCodes?.length||1;
 const request=async(index:number)=>{if(!slot||!yccd||!possibleLevels.includes(level))return;setBusy(true);setError('');setPreview(null);setAccepted(false);try{const p=await onPreview({slotId:slot.slotId,yccdId:yccd,type,level,score:slot.score,variantIndex:index});setPreview(p);setVariant(index)}catch(e){setError(e instanceof Error?e.message:'Không tìm được câu thay thế hợp lệ.');}finally{setBusy(false)}};
 return <section className="question-structure-panel rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-3" aria-label="Tùy chọn thay câu theo yêu cầu cần đạt, mức độ và dạng câu">
  <div className="flex items-center gap-2"><Table2 className="w-4 h-4 text-indigo-600 shrink-0"/><div><h3 className="font-semibold text-slate-900 text-sm">Tùy chọn thay câu</h3><p className="text-xs text-slate-500">Giữ nguyên {fmt(question.score)} điểm và mọi câu khác.</p></div></div>
  {(!options&&!error)&&<p className="text-xs text-slate-600">Đang kiểm tra các lựa chọn phù hợp với kỳ kiểm tra…</p>}
  {options&&<div className="space-y-2">
    <label className="block text-xs font-medium text-slate-700">Yêu cầu cần đạt<select aria-label="Yêu cầu cần đạt" value={yccd} onChange={e=>selectYccd(e.target.value)} disabled={busy} className="mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-xs">{options.yccds.map(y=><option value={y.id} key={y.id}>{y.text}</option>)}</select></label>
    <div className="grid grid-cols-2 gap-2">
     <label className="text-xs font-medium text-slate-700">Mức độ<select aria-label="Mức độ câu thay thế" value={level} onChange={e=>{setLevel(Number(e.target.value) as QuestionLevel);clear()}} disabled={busy} className="mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-xs">{[1,2,3].map(l=><option key={l} value={l} disabled={!possibleLevels.includes(l)}>{`Mức ${l}${possibleLevels.includes(l)?'':' (không khả dụng)'}`}</option>)}</select></label>
     <label className="text-xs font-medium text-slate-700">Dạng câu<select aria-label="Dạng câu thay thế" value={type} onChange={e=>selectType(e.target.value as QuestionType)} disabled={busy} className="mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-xs">{allTypes.map(t=><option key={t} value={t} disabled={!types[t]?.length}>{labels[t]}{types[t]?.length?'':' (không khả dụng)'}</option>)}</select></label>
    </div>
    <p className="text-[11px] text-slate-500">Có thể giữ nguyên cả ba điều kiện để thay bằng câu khác cùng đặc tả. Các lựa chọn bị khóa không có câu V6 phù hợp.</p>
    <button type="button" className="w-full rounded-lg bg-indigo-600 px-3 py-2.5 font-semibold text-white text-xs disabled:opacity-40" disabled={busy||!possibleLevels.includes(level)} onClick={()=>void request(0)}>{busy?'Đang kiểm định…':'Xem trước câu thay thế & ma trận'}</button>
   </div>}
  {error&&<div role="alert" className="flex gap-2 text-xs rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-amber-900"><AlertCircle className="w-4 h-4 shrink-0"/>{error} Đề gốc chưa thay đổi.</div>}
  {options&&!options.yccds.length&&<p className="text-xs text-amber-800">Chưa có tổ hợp câu phù hợp. Không thể tự thay câu hoặc ma trận.</p>}
  {preview&&newQ&&<div className="space-y-3 rounded-lg bg-white border border-indigo-200 p-3" aria-live="polite">
   <div className="flex items-center gap-2 font-semibold text-sm text-slate-900"><CheckCircle2 className="w-4 h-4 text-emerald-700"/>Bản xem trước – chờ xác nhận</div>
   <div className="grid grid-cols-1 gap-2 text-xs"><div className="rounded-lg bg-slate-50 p-2"><p className="font-semibold text-slate-500 mb-1">Câu {question.order} trước</p><MathText text={question.content}/>{(question.svgDiagram?.svgMarkup||question.diagramSvg)&&<div className="mt-2 rounded-lg bg-white border p-2"><QuestionVisual question={question}/></div>}</div><div className="rounded-lg bg-indigo-50 p-2"><p className="font-semibold text-indigo-800 mb-1">Câu {question.order} đề xuất · {labels[newQ.type]} · Mức {newQ.level}</p><MathText text={newQ.content}/>{newQ.options?.map(o=><p key={o.id}>{o.id}. <MathText text={o.text}/></p>)}
    {newQ.trueFalseItems?.map(x=><p key={x.id}>{x.id}) <MathText text={x.statement}/> — ☐ Đúng ☐ Sai</p>)}
    {!!newQ.matchingPairs?.length&&<div className="mt-1 grid grid-cols-2 gap-2"><div><strong>Cột A</strong>{newQ.matchingPairs.map(x=><p key={x.id}>{x.id}. <MathText text={x.leftText}/></p>)}</div><div><strong>Cột B</strong>{newQ.matchingPairs.map((x,i)=><p key={x.id}>{i+1}. <MathText text={x.rightText}/></p>)}</div></div>}
    {newQ.type==='fill_blank'&&newQ.fillBlankItems?.length>0&&<p className="text-slate-500 italic">Các ô trống được thể hiện trong lời dẫn phía trên.</p>}
    {(newQ.svgDiagram?.svgMarkup||newQ.diagramSvg)&&<div className="mt-2 rounded-lg border border-slate-200 bg-white p-2"><QuestionVisual question={newQ}/></div>}{newQ.requiresVisual&&!newQ.svgDiagram?.svgMarkup&&!newQ.diagramSvg&&!newQ.customImageUrl&&<p role="alert" className="font-semibold text-rose-700 mt-1">Thiếu hình dữ kiện. Không áp dụng câu này.</p>}</div></div>
   <div className="rounded-lg border border-slate-200 p-2 text-xs"><p className="font-semibold">Đáp án và hướng dẫn chấm mới</p><p className="mt-1"><MathText text={newG?.answerSummary||newQ.correctOption||''}/></p>{newG?.detailedSolution&&<p className="mt-1 whitespace-pre-wrap"><MathText text={newG.detailedSolution}/></p>}</div>
   <div className="rounded-lg border border-slate-200 p-2 text-xs"><p className="font-semibold">Ảnh hưởng ma trận</p><p>YCCĐ: {options.current.yccdId||'Chưa ghi'} → {yccd}</p><p>Mức {question.level} → {newQ.level} · {labels[question.type]} → {labels[newQ.type]}</p><p>Điểm Câu {question.order}: <strong>{fmt(question.score)} (không đổi)</strong>; tổng điểm đề: <strong>{fmt(preview.exam.questions.reduce((n,q)=>n+q.score,0))}</strong>.</p><p>{codeCount>1?`Chỉ vị trí Câu ${question.order} trong ${codeCount} mã đề cùng ma trận được thay; các vị trí khác giữ nguyên.`:`Chỉ Câu ${question.order} được thay; các câu khác giữ nguyên.`}</p></div>
   <label className="flex gap-2 text-xs items-start"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} className="mt-0.5"/><span>Tôi đã xem và xác nhận cập nhật ma trận, đáp án, lời giải và biểu điểm của Câu {question.order}{codeCount>1?` trên ${codeCount} mã đề`:''}.</span></label>
   <div className="grid grid-cols-2 gap-2"><button type="button" className="rounded-lg bg-slate-100 text-slate-700 px-2 py-2 text-xs font-semibold disabled:opacity-40" disabled={busy||variant>=2} onClick={()=>void request(variant+1)}>Đề xuất khác ({variant+1}/3)</button><button type="button" className="rounded-lg bg-emerald-700 text-white px-2 py-2 text-xs font-semibold disabled:opacity-40" disabled={busy||!accepted||Boolean(newQ.requiresVisual&&!newQ.svgDiagram?.svgMarkup&&!newQ.diagramSvg&&!newQ.customImageUrl)} onClick={async()=>{setBusy(true);setError('');try{await onConfirm(preview);setPreview(null);setAccepted(false)}catch(e){setError(e instanceof Error?e.message:'Chưa thể lưu phương án.')}finally{setBusy(false)}}}>Xác nhận cập nhật</button></div>
   <button type="button" className="w-full text-xs text-slate-500" disabled={busy} onClick={clear}>Hủy – giữ nguyên đề</button>
  </div>}
 </section>;
}
