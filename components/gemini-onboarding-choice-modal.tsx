'use client';

import React, { useState } from 'react';
import { Sparkles, ArrowRight, KeyRound, Layers, CheckCircle2, ArrowLeft } from 'lucide-react';
import { useAuth, resolveTeacherTitle } from '@/lib/auth-context';
import { GeminiConnectCard } from './gemini-connect-card';
import { AIAvatar, useToast } from './ui-shared';

interface GeminiOnboardingChoiceModalProps {
  isOpen: boolean;
}

export function GeminiOnboardingChoiceModal({ isOpen }: GeminiOnboardingChoiceModalProps) {
  const { teacherProfile, updateProfile } = useAuth();
  const { showToast } = useToast();

  const [step, setStep] = useState<'choice' | 'connect'>('choice');
  const [isSavingChoice, setIsSavingChoice] = useState(false);

  if (!isOpen) return null;

  const honorific = resolveTeacherTitle(teacherProfile?.gender);
  const greetingName = teacherProfile?.displayName
    ? `${honorific} ${teacherProfile.displayName}`
    : honorific;

  const handleStartImmediately = async () => {
    setIsSavingChoice(true);
    try {
      await updateProfile({
        hasCompletedGeminiConnect: true,
        onboardingChoice: 'start_immediately'
      });
      showToast({
        type: 'info',
        title: 'Sẵn sàng tạo đề ngay',
        description:
          'Thầy/Cô có thể tạo đề từ kho câu hỏi chuẩn GDPT 2018 và kết nối Gemini AI bất kỳ lúc nào trong Cài đặt.'
      });
    } finally {
      setIsSavingChoice(false);
    }
  };

  if (step === 'connect') {
    return (
      <div className="relative z-50">
        <GeminiConnectCard
          variant="onboarding_modal"
          onConnected={() => {
            setStep('choice');
          }}
          onSkipToStart={handleStartImmediately}
        />
        <button
          type="button"
          onClick={() => setStep('choice')}
          className="fixed top-4 left-4 z-[60] px-3 py-1.5 rounded-xl bg-white/95 hover:bg-white border border-slate-200 text-slate-700 font-semibold text-xs flex items-center gap-1.5 shadow-md cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Quay lại lựa chọn</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="gemini-onboarding-choice-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-choice-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/45 backdrop-blur-sm animate-fade-in"
    >
      <div className="w-full max-w-2xl bg-gradient-to-b from-white to-[#F8FAFF] rounded-[24px] border border-indigo-100 shadow-[0_20px_50px_-12px_rgba(99,102,241,0.25)] overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#6366F1] via-[#3B82F6] to-[#10B981]" />

        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-indigo-50 bg-white flex items-center gap-3">
          <AIAvatar size="sm" />
          <div>
            <h2 id="onboarding-choice-title" className="text-base font-extrabold text-[#0F172A]">
              Chào {greetingName}, hồ sơ giáo viên đã sẵn sàng!
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Vui lòng chọn cách bắt đầu làm việc phù hợp nhất cho lần đầu sử dụng:
            </p>
          </div>
        </div>

        {/* Two clear choices */}
        <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          {/* Option 1: Kết nối Gemini AI */}
          <div className="p-4 sm:p-5 rounded-2xl bg-white border-2 border-indigo-200 shadow-xs flex flex-col justify-between space-y-4 hover:border-indigo-400 transition-colors">
            <div className="space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-[#6366F1] flex items-center justify-center border border-indigo-100">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-[#0F172A]">Kết nối Gemini AI</h3>
                <p className="text-[11px] text-slate-600 leading-relaxed mt-1">
                  Dùng Gemini API Key cá nhân để AI soạn đề mới linh hoạt theo phạm vi bài học thực tế, phân tích ảnh/PDF và tạo hình minh họa tự động.
                </p>
              </div>
              <ul className="space-y-1 text-[11px] text-slate-600 pt-1">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Mã hóa an toàn theo tài khoản của Thầy/Cô</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Tự động dự phòng kho nội bộ khi hết hạn mức</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              data-testid="onboarding-choose-gemini-btn"
              onClick={() => setStep('connect')}
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#3B82F6] hover:from-[#4F46E5] hover:to-[#2563EB] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>Kết nối Gemini AI</span>
            </button>
          </div>

          {/* Option 2: Bắt đầu tạo đề ngay */}
          <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs flex flex-col justify-between space-y-4 hover:border-emerald-300 transition-colors">
            <div className="space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center border border-emerald-100">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-[#0F172A]">Bắt đầu tạo đề ngay</h3>
                <p className="text-[11px] text-slate-600 leading-relaxed mt-1">
                  Tạo ma trận, đề kiểm tra chuẩn Thông tư 27 và sơ đồ SVG chính xác ngay lập tức bằng kho câu hỏi nội bộ đã kiểm chứng.
                </p>
              </div>
              <ul className="space-y-1 text-[11px] text-slate-600 pt-1">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Không cần nhập khóa API ngay lúc này</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Có thể kết nối Gemini AI sau trong Cài đặt</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              data-testid="onboarding-start-now-btn"
              disabled={isSavingChoice}
              onClick={() => void handleStartImmediately()}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs cursor-pointer"
            >
              <span>{isSavingChoice ? 'Đang thiết lập...' : 'Bắt đầu tạo đề ngay'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
