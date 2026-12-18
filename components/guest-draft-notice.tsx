'use client';
import React from 'react';
import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { useExam } from '@/lib/exam-context';
import { canPersistGuestHistory } from '@/lib/guest-session';

/** Small recovery banner shared by desktop and mobile, never a second app header. */
export function GuestDraftNotice() {
  const { guestDraftAvailable, guestDraftStatus, guestDraftError, restoreGuestDraft, discardGuestDraft, currentExam } = useExam();
  const [checking, setChecking] = React.useState(false);
  const [historyAvailable, setHistoryAvailable] = React.useState(canPersistGuestHistory);
  React.useEffect(() => {
    const refresh = () => setHistoryAvailable(canPersistGuestHistory());
    window.addEventListener('toan4:guest-history-storage-failed', refresh);
    return () => window.removeEventListener('toan4:guest-history-storage-failed', refresh);
  }, []);
  const hasCurrentDraft = Boolean(
    currentExam?.questions?.length ||
      currentExam?.matrix?.length ||
      (currentExam?.conversationHistory && currentExam.conversationHistory.length > 1)
  );
  if (!guestDraftAvailable && !guestDraftError && historyAvailable) return null;
  return (
    <div role="status" aria-live="polite" className="mx-2 mt-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 flex flex-wrap items-center gap-2 print:hidden">
      <AlertTriangle size={15} className="shrink-0 text-amber-700" />
      <span className="flex-1 min-w-[140px]">
        {guestDraftAvailable ? (hasCurrentDraft ? 'Có bản nháp khách cũ. Phiên mới chưa được lưu tạm; Thầy/Cô hãy chọn Khôi phục hoặc Xóa bản nháp cũ.' : 'Có bản nháp khách từ lần truy cập trước. Thầy/Cô muốn khôi phục?') :
          guestDraftError || 'Bộ nhớ chống trùng của trình duyệt không khả dụng. Hãy tránh chế độ ẩn danh và xuất đề trước khi thoát.'}
      </span>
      {guestDraftAvailable && (
        <>
          <button disabled={checking || guestDraftStatus === 'checking'} type="button" onClick={async()=>{setChecking(true);try{await restoreGuestDraft();}finally{setChecking(false);}}} className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-amber-300 px-3 py-2 min-h-[36px] font-semibold hover:bg-amber-100"><RotateCcw size={13}/> Khôi phục</button>
          <button disabled={checking} type="button" onClick={async()=>{setChecking(true);try{await discardGuestDraft();}finally{setChecking(false);}}} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 min-h-[36px] font-semibold text-amber-800 hover:bg-amber-100"><Trash2 size={13}/> Xóa bản nháp</button>
        </>
      )}
    </div>
  );
}
