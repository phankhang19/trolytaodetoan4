'use client';
import React,{useEffect,useRef} from 'react';
import { useAuth } from '@/lib/auth-context';
import { DOCUMENT_FONTS, SYSTEM_FONTS, type DocumentFont, type SystemFont, type ThemeMode } from '@/lib/presentation-preferences';

/** Guests can change readability and print settings without creating a teacher profile. */
export function GuestPresentationModal({isOpen,onClose}:{isOpen:boolean;onClose:()=>void}){
  const {presentationPreferences:p,updateGuestPresentation:update}=useAuth();
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;if(!dialog)return;if(isOpen&&!dialog.open)dialog.showModal();else if(!isOpen&&dialog.open)dialog.close();},[isOpen]);
  return <dialog ref={ref} onCancel={e=>{e.preventDefault();onClose();}} aria-labelledby="guest-presentation-title" className="w-[calc(100%-24px)] max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-indigo-200 bg-white text-slate-900 p-5 shadow-xl backdrop:bg-slate-950/40">
    <div className="space-y-4 min-w-0">
      <h2 id="guest-presentation-title" className="text-lg font-bold">Cài đặt trình bày – Tài khoản khách</h2>
      <p className="text-xs text-slate-600">Thay đổi áp dụng ngay cho phiên hiện tại và tệp xuất. Không lưu hồ sơ hoặc lịch sử đề.</p>
      <label className="block text-sm font-semibold">Phông chữ đề kiểm tra<select className="mt-1 block w-full rounded-lg border border-slate-300 p-2" value={p.examFont} onChange={e=>update({examFont:e.target.value as DocumentFont})}>{DOCUMENT_FONTS.map(f=><option key={f}>{f}</option>)}</select></label>
      <label className="block text-sm font-semibold">Cỡ chữ đề ({p.examFontSize} pt)<input className="mt-2 block w-full" type="range" min={11} max={16} value={p.examFontSize} onChange={e=>update({examFontSize:Number(e.target.value)})}/></label>
      <div className="document-paper rounded-lg border border-slate-200 bg-white p-3">Câu 1. Tính giá trị của biểu thức: 125 + 375.</div>
      {p.examFont==='Times New Roman'&&<p className="text-xs text-amber-800">Word sử dụng Times New Roman. PDF trực tiếp cần tệp phông được cấp phép; có thể dùng In / Lưu PDF trên máy đã cài phông.</p>}
      <label className="block text-sm font-semibold">Phông chữ giao diện<select className="mt-1 block w-full rounded-lg border border-slate-300 p-2" value={p.systemFont} onChange={e=>update({systemFont:e.target.value as SystemFont})}>{SYSTEM_FONTS.map(f=><option key={f}>{f}</option>)}</select></label>
      <label className="block text-sm font-semibold">Cỡ chữ giao diện ({p.systemFontSize} px)<input className="mt-2 block w-full" type="range" min={12} max={20} value={p.systemFontSize} onChange={e=>update({systemFontSize:Number(e.target.value)})}/></label>
      <label className="block text-sm font-semibold">Giao diện<select className="mt-1 block w-full rounded-lg border border-slate-300 p-2" value={p.themeMode} onChange={e=>update({themeMode:e.target.value as ThemeMode})}><option value="system">Theo hệ thống</option><option value="light">Sáng</option><option value="dark">Tối</option></select></label>
      <button type="button" onClick={onClose} className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white">Xong</button>
    </div>
  </dialog>;
}
