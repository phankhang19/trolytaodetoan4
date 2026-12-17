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

function MainWorkspaceContent() {
  const { isAuthenticated, isGuest, needsOnboarding, setNeedsOnboarding, needsGeminiConnect } = useAuth();
  const { activeView, activeExam, setIsAnyModalOpen } = useExam();
  React.useEffect(()=>{if(!isGuest||!activeExam?.questions.length)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[isGuest,activeExam?.id,activeExam?.questions.length]);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState(0);
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [loginFeature, setLoginFeature] = useState<string | undefined>();
  const [isImageModalOpen, setIsImageModalOpen] = useState(false);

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
    <div className="app-shell h-screen w-full overflow-hidden print:h-auto print:w-auto print:overflow-visible flex bg-[#F7F9FF] text-[#0F172A]">
      <Sidebar
        onOpenLogin={openAuthModal}
        onOpenAuth={openAuthModal}
        onOpenSettings={() => openSettings(0)}
      />

      <div className="app-main flex-1 flex flex-col min-w-0 h-full overflow-hidden print:h-auto print:overflow-visible">
        {activeView !== 'detail' && <TopNav onOpenSettings={() => openSettings(0)} />}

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
    </div>
  );
}

function GoogleAuthenticatedWorkspace() {
  const { isGoogleAuthenticated, isGuest, confirmGuest, loading } = useAuth();

  if (loading) {
    return (
      <main className="min-h-screen w-full flex items-center justify-center bg-[#F7F9FF] p-4" aria-busy="true">
        <div role="status" className="flex flex-col items-center gap-3 text-sm font-semibold text-slate-600 text-center">
          <span aria-hidden="true" className="w-9 h-9 rounded-full border-4 border-indigo-100 border-t-indigo-600 animate-spin" />
          Đang xác thực tài khoản Google...
        </div>
      </main>
    );
  }
  if (!isGoogleAuthenticated && !isGuest) {
    return (
      <main className="min-h-screen w-full flex items-center justify-center bg-[#F7F9FF] p-4 overflow-y-auto">
        <LoginModal isOpen standaloneScreen onClose={() => {}} onConfirmGuest={confirmGuest} />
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
