'use client';

import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Send,
  RefreshCw,
  Edit3,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import {
  useAuth,
  resolveOnboardingResumeStep,
  normalizeTeacherGender,
  resolveTeacherTitle
} from '@/lib/auth-context';
import { TeacherGender, TeacherProfile } from '@/lib/types';
import { AIAvatar, useToast } from './ui-shared';

interface TeacherOnboardingModalProps {
  isOpen: boolean;
  onClose?: () => void;
}

const TOTAL_STEPS = 5;

const POPULAR_SCHOOLS = [
  'Trường Tiểu học Chu Văn An',
  'Trường Tiểu học Kim Đồng',
  'Trường Tiểu học Lê Văn Tám',
  'Trường Tiểu học Thăng Long',
  'Trường Tiểu học Nguyễn Du'
];

const SCHOOL_YEAR_OPTIONS = ['2025 - 2026', '2026 - 2027', '2027 - 2028'];

export function TeacherOnboardingModal({ isOpen, onClose }: TeacherOnboardingModalProps) {
  const {
    user,
    teacherProfile,
    isProfileLoaded,
    saveOnboardingStep,
    completeOnboarding
  } = useAuth();
  const { showToast } = useToast();

  const [step, setStep] = useState<number>(() => resolveOnboardingResumeStep(teacherProfile));
  const [hasSyncedInitialProfile, setHasSyncedInitialProfile] = useState(false);

  const [displayName, setDisplayName] = useState(
    () => teacherProfile?.displayName || user?.displayName || ''
  );
  const [gender, setGender] = useState<TeacherGender>(() =>
    normalizeTeacherGender(teacherProfile?.gender)
  );
  const [schoolName, setSchoolName] = useState(
    () => teacherProfile?.schoolName || ''
  );
  const [schoolYear, setSchoolYear] = useState(
    () => teacherProfile?.schoolYear || '2026 - 2027'
  );
  const [defaultDuration, setDefaultDuration] = useState<number>(
    () => teacherProfile?.defaultDuration || 40
  );

  const [isSavingStep, setIsSavingStep] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingRetryPayload, setPendingRetryPayload] = useState<{
    partial: Partial<TeacherProfile>;
    nextStep: number;
  } | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const honorific = resolveTeacherTitle(gender);

  if (isProfileLoaded && teacherProfile && !hasSyncedInitialProfile) {
    setHasSyncedInitialProfile(true);
    if (teacherProfile.displayName) setDisplayName(teacherProfile.displayName);
    setGender(normalizeTeacherGender(teacherProfile.gender));
    if (teacherProfile.schoolName) setSchoolName(teacherProfile.schoolName);
    if (teacherProfile.schoolYear) setSchoolYear(teacherProfile.schoolYear);
    if (teacherProfile.defaultDuration) setDefaultDuration(teacherProfile.defaultDuration);
    setStep(resolveOnboardingResumeStep(teacherProfile));
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [step, saveError]);

  const advanceWithSave = async (partial: Partial<TeacherProfile>, nextStep: number) => {
    setSaveError(null);
    setPendingRetryPayload(null);
    setIsSavingStep(true);
    try {
      await saveOnboardingStep(partial, nextStep);
      setStep(nextStep);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể lưu câu trả lời lên máy chủ. Vui lòng kiểm tra kết nối và bấm Thử lưu lại.';
      setSaveError(msg);
      setPendingRetryPayload({ partial, nextStep });
      showToast({
        type: 'error',
        title: 'Chưa lưu được bước hiện tại',
        description: 'Câu trả lời của Thầy/Cô đã được giữ nguyên. Vui lòng bấm Thử lưu lại.'
      });
    } finally {
      setIsSavingStep(false);
    }
  };

  const handleSubmitStep1 = async () => {
    const clean = displayName.trim();
    if (!clean) {
      showToast({
        type: 'warning',
        title: 'Thầy/Cô vui lòng nhập họ và tên để trợ lý ghi nhận.'
      });
      return;
    }
    await advanceWithSave({ displayName: clean }, 2);
  };

  const handleSelectGender = async (selected: TeacherGender) => {
    const derivedTitle = resolveTeacherTitle(selected);
    setGender(selected);
    await advanceWithSave({ gender: selected, honorific: derivedTitle }, 3);
  };

  const handleSubmitSchool = async (customSchool?: string) => {
    const clean = (customSchool ?? schoolName).trim();
    if (!clean) {
      showToast({
        type: 'warning',
        title: 'Thầy/Cô vui lòng nhập hoặc chọn tên trường tiểu học.'
      });
      return;
    }
    setSchoolName(clean);
    await advanceWithSave({ schoolName: clean }, 4);
  };

  const handleSubmitStep4 = async () => {
    await advanceWithSave({ schoolYear, defaultDuration }, 5);
  };

  const handleFinish = async () => {
    const cleanName = displayName.trim();
    const cleanSchool = schoolName.trim();

    if (!cleanName) {
      setStep(1);
      showToast({
        type: 'warning',
        title: 'Thầy/Cô vui lòng nhập họ và tên trước khi hoàn tất.'
      });
      return;
    }
    if (!cleanSchool) {
      setStep(3);
      showToast({
        type: 'warning',
        title: 'Thầy/Cô vui lòng nhập tên trường tiểu học trước khi hoàn tất.'
      });
      return;
    }

    const derivedTitle = resolveTeacherTitle(gender);
    setSaveError(null);
    setIsSubmitting(true);
    try {
      const dataToSave: Partial<TeacherProfile> = {
        displayName: cleanName,
        gender,
        honorific: derivedTitle,
        schoolName: cleanSchool,
        defaultDuration,
        schoolYear,
        grade: 'Lớp 4',
        isOnboarded: true,
        onboardingStep: 5
      };
      await completeOnboarding(dataToSave);
      showToast({
        type: 'success',
        title: `Chào mừng ${derivedTitle} ${cleanName}! Hồ sơ giảng dạy đã được lưu.`
      });
      if (onClose) onClose();
    } catch (e: unknown) {
      const errMsg =
        e instanceof Error
          ? e.message
          : 'Không thể lưu hồ sơ lên máy chủ lúc này. Dữ liệu đã nhập vẫn được giữ nguyên, vui lòng bấm Thử lưu lại.';
      setSaveError(errMsg);
      showToast({
        type: 'error',
        title: 'Chưa thể lưu hồ sơ',
        description: 'Vui lòng kiểm tra kết nối và bấm Thử lưu lại.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen || !isProfileLoaded) return null;

  const progressPercent = Math.min(100, Math.round((Math.min(step, TOTAL_STEPS) / TOTAL_STEPS) * 100));

  return (
    <div
      data-testid="teacher-onboarding-chatbot-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/45 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="w-full max-w-xl bg-gradient-to-b from-white to-[#F8FAFF] rounded-[24px] border border-indigo-100 shadow-[0_20px_50px_-12px_rgba(99,102,241,0.25)] overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Top Header */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#6366F1] via-[#3B82F6] to-[#10B981]" />
        <div className="px-5 py-3.5 border-b border-indigo-50 bg-white/90 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <AIAvatar size="sm" />
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-extrabold text-[#4F46E5]">
                  Trợ lý AI Toán 4
                </span>
                <span className="text-[11px] bg-indigo-50 text-indigo-700 font-semibold px-2 py-0.5 rounded-full border border-indigo-100">
                  Thiết lập hồ sơ lần đầu
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Thiết lập nhanh thông tin giảng dạy để chuẩn hóa tiêu đề đề kiểm tra
              </p>
            </div>
          </div>

          <div className="text-right shrink-0">
            <span className="text-xs font-bold text-[#6366F1] tabular-nums">
              {`Bước ${Math.min(step, TOTAL_STEPS)}/${TOTAL_STEPS}`}
            </span>
            <div className="w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
              <div
                className="h-full bg-gradient-to-r from-[#6366F1] to-[#3B82F6] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </div>

        {/* Conversational Thread */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5 text-[13px]">
          <div className="flex items-start gap-2.5">
            <AIAvatar size="sm" className="mt-0.5 shrink-0" />
            <div className="bg-white border border-indigo-100 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-slate-700 shadow-2xs max-w-[88%]">
              Chào mừng Thầy/Cô đến với <strong>Trợ lý tạo đề Toán 4</strong>! Trợ lý xin phép ghi nhận vài thông tin cơ bản để chuẩn hóa tiêu đề đề kiểm tra và cách xưng hô phù hợp nhé.
            </div>
          </div>

          {/* Step 1: Họ và tên */}
          <div className="flex items-start gap-2.5">
            <AIAvatar size="sm" className="mt-0.5 shrink-0" />
            <div className="bg-white border border-indigo-100 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-slate-800 shadow-2xs max-w-[88%]">
              <p className="font-semibold">1. Họ và tên của Thầy/Cô là gì?</p>
            </div>
          </div>
          {step > 1 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="bg-[#EEF2FF] hover:bg-indigo-100/80 text-[#3730A3] border border-indigo-200/70 rounded-2xl rounded-tr-sm px-3.5 py-2 font-semibold flex items-center gap-2 transition-colors"
                title="Bấm để sửa lại họ tên"
              >
                <span>{displayName}</span>
                <Edit3 className="w-3 h-3 opacity-60" />
              </button>
            </div>
          )}

          {/* Step 2: Giới tính (tự suy ra xưng hô) */}
          {step >= 2 && (
            <>
              <div className="flex items-start gap-2.5">
                <AIAvatar size="sm" className="mt-0.5 shrink-0" />
                <div className="bg-white border border-indigo-100 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-slate-800 shadow-2xs max-w-[88%]">
                  <p className="font-semibold">2. Giới tính của Thầy/Cô?</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Hệ thống tự động xưng hô phù hợp (Nam: Thầy, Nữ: Cô, Không chia sẻ: Thầy/Cô).
                  </p>
                </div>
              </div>
              {step > 2 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="bg-[#EEF2FF] hover:bg-indigo-100/80 text-[#3730A3] border border-indigo-200/70 rounded-2xl rounded-tr-sm px-3.5 py-2 font-semibold flex items-center gap-2 transition-colors"
                  >
                    <span>
                      {gender} (Xưng hô: {honorific})
                    </span>
                    <Edit3 className="w-3 h-3 opacity-60" />
                  </button>
                </div>
              )}
            </>
          )}

          {/* Step 3: Trường */}
          {step >= 3 && (
            <>
              <div className="flex items-start gap-2.5">
                <AIAvatar size="sm" className="mt-0.5 shrink-0" />
                <div className="bg-white border border-indigo-100 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-slate-800 shadow-2xs max-w-[88%]">
                  <p className="font-semibold">
                    3. {honorific} đang giảng dạy tại trường tiểu học nào?
                  </p>
                </div>
              </div>
              {step > 3 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="bg-[#EEF2FF] hover:bg-indigo-100/80 text-[#3730A3] border border-indigo-200/70 rounded-2xl rounded-tr-sm px-3.5 py-2 font-semibold flex items-center gap-2 transition-colors"
                  >
                    <span>{schoolName}</span>
                    <Edit3 className="w-3 h-3 opacity-60" />
                  </button>
                </div>
              )}
            </>
          )}

          {/* Step 4: Năm học & thời lượng mặc định */}
          {step >= 4 && (
            <>
              <div className="flex items-start gap-2.5">
                <AIAvatar size="sm" className="mt-0.5 shrink-0" />
                <div className="bg-white border border-indigo-100 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-slate-800 shadow-2xs max-w-[88%]">
                  <p className="font-semibold">
                    4. Năm học hiện tại và thời lượng làm bài định kì mặc định?
                  </p>
                </div>
              </div>
              {step > 4 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(4)}
                    className="bg-[#EEF2FF] hover:bg-indigo-100/80 text-[#3730A3] border border-indigo-200/70 rounded-2xl rounded-tr-sm px-3.5 py-2 font-semibold flex items-center gap-2 transition-colors"
                  >
                    <span>
                      {schoolYear} • {defaultDuration} phút
                    </span>
                    <Edit3 className="w-3 h-3 opacity-60" />
                  </button>
                </div>
              )}
            </>
          )}

          {/* Step 5: Xác nhận */}
          {step >= 5 && (
            <div className="flex items-start gap-2.5">
              <AIAvatar size="sm" className="mt-0.5 shrink-0" />
              <div className="bg-white border border-emerald-200 rounded-2xl rounded-tl-sm p-4 text-slate-800 shadow-xs w-full space-y-3">
                <div className="flex items-center gap-2 text-emerald-700 font-bold text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>5. Xác nhận hồ sơ giảng dạy của {honorific}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50/80 p-3 rounded-xl border border-slate-200/70">
                  <div>
                    <span className="text-slate-400 block">Giáo viên:</span>
                    <strong className="text-slate-900">
                      {honorific} {displayName}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Giới tính:</span>
                    <strong className="text-slate-900">{gender}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Trường:</span>
                    <strong className="text-slate-900">{schoolName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Năm học & Thời lượng:</span>
                    <strong className="text-slate-900">
                      {schoolYear} ({defaultDuration} phút)
                    </strong>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {honorific} có thể bấm vào từng câu trả lời phía trên để sửa, hoặc bấm <strong>Xác nhận hoàn tất</strong> bên dưới.
                </p>
              </div>
            </div>
          )}

          {saveError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{saveError}</span>
              </div>
              {pendingRetryPayload && (
                <button
                  type="button"
                  disabled={isSavingStep}
                  onClick={() =>
                    void advanceWithSave(
                      pendingRetryPayload.partial,
                      pendingRetryPayload.nextStep
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] shrink-0 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${isSavingStep ? 'animate-spin' : ''}`} />
                  <span>Thử lưu lại</span>
                </button>
              )}
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Active Step Input Area at Bottom */}
        <div className="p-4 bg-white border-t border-indigo-100/80 shrink-0">
          {step === 1 && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSubmitStep1();
                }}
                placeholder="Nhập họ và tên của Thầy/Cô..."
                autoFocus
                className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-indigo-200 focus:border-[#6366F1] focus:bg-white rounded-xl text-xs sm:text-sm font-semibold text-slate-900 focus:outline-none"
              />
              <button
                type="button"
                disabled={isSavingStep}
                onClick={() => void handleSubmitStep1()}
                className="px-4 py-2.5 bg-[#6366F1] hover:bg-[#4F46E5] text-white font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                <span>{isSavingStep ? 'Đang lưu...' : 'Tiếp tục'}</span>
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {step === 2 && (
            <div className="grid grid-cols-3 gap-2">
              {(['Nam', 'Nữ', 'Không chia sẻ'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  disabled={isSavingStep}
                  onClick={() => void handleSelectGender(opt)}
                  className="px-3.5 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50/50 hover:bg-[#6366F1] hover:text-white text-slate-800 font-semibold text-xs transition-all cursor-pointer disabled:opacity-60"
                >
                  {opt}
                </button>
              ))}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {POPULAR_SCHOOLS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={isSavingStep}
                    onClick={() => void handleSubmitSchool(s)}
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 transition-colors border border-slate-200/70 cursor-pointer"
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSubmitSchool();
                  }}
                  placeholder="Nhập tên trường tiểu học..."
                  autoFocus
                  className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-indigo-200 focus:border-[#6366F1] focus:bg-white rounded-xl text-xs sm:text-sm font-semibold text-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={isSavingStep}
                  onClick={() => void handleSubmitSchool()}
                  className="px-4 py-2.5 bg-[#6366F1] hover:bg-[#4F46E5] text-white font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <span>{isSavingStep ? 'Đang lưu...' : 'Tiếp tục'}</span>
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-600">Năm học:</span>
                  {SCHOOL_YEAR_OPTIONS.map((yr) => (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => setSchoolYear(yr)}
                      className={`px-2.5 py-1 rounded-lg font-bold border transition-colors ${
                        schoolYear === yr
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {yr}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-600">Thời lượng:</span>
                  {[35, 40, 45].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setDefaultDuration(mins)}
                      className={`px-2.5 py-1 rounded-lg font-bold border transition-colors ${
                        defaultDuration === mins
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {mins}p
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isSavingStep}
                  onClick={() => void handleSubmitStep4()}
                  className="px-4 py-2 bg-[#6366F1] hover:bg-[#4F46E5] text-white font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <span>{isSavingStep ? 'Đang lưu...' : 'Xem xác nhận hồ sơ'}</span>
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {step >= 5 && (
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 font-semibold text-xs transition-colors"
              >
                Chỉnh sửa lại
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleFinish()}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#10B981] to-[#059669] hover:from-[#059669] hover:to-[#047857] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-60 cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang lưu hồ sơ...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>{saveError ? 'Thử lưu lại' : 'Xác nhận hoàn tất'}</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
