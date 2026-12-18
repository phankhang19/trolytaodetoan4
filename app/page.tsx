'use client';

import React, { useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useExam } from '@/lib/exam-context';
import { TopNav } from '@/components/top-nav';
import { Sidebar } from '@/components/sidebar';
import { ChatWorkspace } from '@/components/chat-workspace';
import { ExamDetailView } from '@/components/exam-detail-view';
import { ExamLibraryView } from '@/components/exam-library-view';
import { TeacherSettingsModal } from '@/components/teacher-settings-modal';
import { LoginModal } from '@/components/login-modal';
import { TeacherOnboardingModal } from '@/components/teacher-onboarding-modal';
import { GeminiOnboardingChoiceModal } from '@/components/gemini-onboarding-choice-modal';
import { ImageAnalysisModal } from '@/components/image-analysis-modal';
import { ToastProvider } from '@/components/ui-shared';
import { GuestPresentationModal } from '@/components/guest-presentation-modal';
import { GuestDraftNotice } from '@/components/guest-draft-notice';
import { Download, AlertTriangle, CheckCircle2 } from 'lucide-react';

function MainWorkspaceContent() {
  const { isAuthenticated, isGuest, confirmGuest, needsOnboarding, setNeedsOnboarding, needsGeminiConnect } = useAuth();
  const {
    activeView,
    activeExam,
    setIsAnyModalOpen,
    showGuestNewExamModal,
    setShowGuestNewExamModal,
    downloadCurrentExamForGuest,
    confirmAndStartNewExam
  } = useExam();
  React.useEffect(()=>{if(!isGuest||!activeExam?.questions.length)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[isGuest,activeExam?.id,activeExam?.questions.length]);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState(0);
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [loginFeature, setLoginFeature] = useState<string | undefined>();
  const [isImageModalOpen, setIsImageModalOpen] = useState(false);
  const [guestDownloaded, setGuestDownloaded] = useState(false);

  React.useEffect(() => {
    if (!showGuestNewExamModal) {
      setGuestDownloaded(false);
    }
  }, [showGuestNewExamModal]);

  const openSettings = (tab = 0) => {
    if (!isAuthenticated && !isGuest) { openAuthModal(); return; }
    setSettingsInitialTab(tab);
    setIsSettingsOpen(true);
    setIsAnyModalOpen(true);
  };

  const closeSettings = () => {
    setIsSettingsOpen(false);
    setIsAnyModalOpen(false);
  };

  const openAuthModal = (featureTitle?: string) => {
    setLoginFeature(featureTitle);
    setIsLoginOpen(true);
    setIsAnyModalOpen(true);
  };

  const closeAuthModal = () => {
    setIsLoginOpen(false);
    setIsAnyModalOpen(false);
  };

  const openImageModal = () => {
    if (!isAuthenticated) {
      openAuthModal('phân tích ảnh bằng dịch vụ AI');
      return;
    }
    setIsImageModalOpen(true);
    setIsAnyModalOpen(true);
  };

  const closeImageModal = () => {
    setIsImageModalOpen(false);
    setIsAnyModalOpen(false);
  };

  return (
    <div className="app-shell h-dvh min-h-0 w-full overflow-hidden print:h-auto print:w-auto print:overflow-visible flex bg-[#F7F9FF] text-[#0F172A]">
      <Sidebar
        onOpenLogin={openAuthModal}
        onOpenAuth={openAuthModal}
        onOpenSettings={() => openSettings(0)}
      />

      <div className="app-main flex-1 flex flex-col min-w-0 h-full overflow-hidden print:h-auto print:overflow-visible">
        {activeView !== 'detail' && (
          <TopNav
            onOpenSettings={() => openSettings(0)}
            onOpenAuth={openAuthModal}
          />
        )}

        {isGuest && <GuestDraftNotice />}
        <main className="flex-1 min-h-0 overflow-hidden print:overflow-visible relative flex flex-col">
          {activeView === 'detail' ? (
            <ExamDetailView />
          ) : activeView === 'library' || activeView === 'history' ? (
            <ExamLibraryView />
          ) : (
            <ChatWorkspace
              onOpenImageModal={openImageModal}
              onOpenAuth={openAuthModal}
            />
          )}
        </main>
      </div>

      <LoginModal
        isOpen={isLoginOpen}
        onClose={closeAuthModal}
        requestedFeature={loginFeature}
        onConfirmGuest={
          !isAuthenticated && !isGuest
            ? () => {
                confirmGuest();
                closeAuthModal();
              }
            : undefined
        }
      />

      <TeacherOnboardingModal
        isOpen={Boolean(isAuthenticated && needsOnboarding)}
        onClose={() => setNeedsOnboarding(false)}
      />

      <GeminiOnboardingChoiceModal
        isOpen={Boolean(isAuthenticated && !needsOnboarding && needsGeminiConnect)}
      />

      {isGuest && <GuestPresentationModal isOpen={isSettingsOpen} onClose={closeSettings} />}
      <TeacherSettingsModal
        isOpen={isSettingsOpen && isAuthenticated}
        onClose={closeSettings}
        initialTab={settingsInitialTab}
      />

      <ImageAnalysisModal
        isOpen={isImageModalOpen}
        onClose={closeImageModal}
      />

      {showGuestNewExamModal && (() => {
        const hasGeneratedQuestions = Boolean(activeExam?.questions && activeExam.questions.length > 0);
        return (
          <div
            className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in"
            role="dialog"
            aria-modal="true"
            aria-labelledby="guest-new-exam-modal-title"
            onClick={() => setShowGuestNewExamModal(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h3 id="guest-new-exam-modal-title" className="text-base font-bold text-slate-900">
                    Xác nhận tạo đề kiểm tra mới
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {hasGeneratedQuestions
                      ? 'Phiên tạo đề hiện tại đã có nội dung đề kiểm tra và không được lưu lịch sử trên tài khoản khách. Xác nhận tạo đề mới sẽ xóa toàn bộ phiên hiện tại.'
                      : 'Phiên tạo đề hiện tại đang ở bước thiết lập/ma trận và chưa sinh đề hoàn chỉnh. Thầy/Cô có xác nhận xóa phiên tạo đề hiện tại để tạo đề kiểm tra mới không?'}
                  </p>
                </div>
              </div>

              {hasGeneratedQuestions && (
                <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-100 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900">Lưu bản đề trước khi xóa phiên</p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {guestDownloaded
                        ? 'Đã tải tệp Word đề học sinh về máy.'
                        : 'Tải về tệp Word đề kiểm tra hiện tại để không bị mất dữ liệu.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="guest-modal-download-exam-btn"
                    onClick={async () => {
                      await downloadCurrentExamForGuest();
                      setGuestDownloaded(true);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer whitespace-nowrap ${
                      guestDownloaded
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                        : 'bg-white text-[#4F46E5] border border-indigo-200 hover:bg-indigo-100/60 shadow-2xs'
                    }`}
                  >
                    {guestDownloaded ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Đã tải về</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>Tải đề về</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowGuestNewExamModal(false)}
                  className="w-full sm:w-auto px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs cursor-pointer whitespace-nowrap"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  data-testid="guest-modal-confirm-new-exam-btn"
                  onClick={() => confirmAndStartNewExam()}
                  className="w-full sm:w-auto px-4 py-2 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-bold rounded-xl text-xs shadow-xs cursor-pointer whitespace-nowrap"
                >
                  Xóa phiên & Tạo đề mới
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function GoogleAuthenticatedWorkspace() {
  const { isGoogleAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <main className="min-h-screen w-full flex items-center justify-center bg-[#F7F9FF] p-4" aria-busy="true">
        <div role="status" className="flex flex-col items-center gap-3 text-sm font-semibold text-slate-600 text-center">
          <span aria-hidden="true" className="w-9 h-9 rounded-full border-4 border-indigo-100 border-t-indigo-600 animate-spin" />
          Đang tải hệ thống...
        </div>
      </main>
    );
  }
  return <MainWorkspaceContent key={isGoogleAuthenticated?'google':'guest'} />;
}

export default function HomePage() {
  return (
    <ToastProvider>
      <GoogleAuthenticatedWorkspace />
    </ToastProvider>
  );
}
