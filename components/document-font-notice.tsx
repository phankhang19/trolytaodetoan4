import React,{useEffect,useState} from 'react';
export function DocumentFontNotice({font}:{font:string}){
 const [missing,setMissing]=useState(false);
 useEffect(()=>{let live=true;setMissing(false);if(font==='Times New Roman'&&typeof FontFace!=='undefined')new FontFace('DocumentFontProbe','local("Times New Roman")').load().catch(()=>{if(live)setMissing(true);});return()=>{live=false;};},[font]);
 return missing?<p role="status" className="no-print ui-surface border p-2 text-sm">Thiết bị chưa có Times New Roman. Bản xem và hình dùng phông thay thế Noto Serif. Hãy cài phông hợp pháp hoặc chọn Be Vietnam Pro / Roboto. PDF trực tiếp sẽ hỏi xác nhận nếu phải đổi sang Roboto; không tự đổi phông.</p>:null;
}
