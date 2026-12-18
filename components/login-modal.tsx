'use client';

import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  X,
  Shield,
  CheckCircle2,
  RefreshCw,
  ExternalLink,
  LogOut,
  AlertTriangle,
  Copy,
  Check
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { useExam } from '@/lib/exam-context';
import { detectMobileAuthEnvironment, formatFirebaseAuthError } from '@/lib/firebase';
import { AIAvatar, useToast } from './ui-shared';

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  standaloneScreen?: boolean;
  onConfirmGuest?: () => void;
  requestedFeature?: string;
}

export function LoginModal({ isOpen, onClose, standaloneScreen = false, onConfirmGuest, requestedFeature }: LoginModalProps) {
  const {
    user,
    isAuthenticated,
    isGoogleAuthenticated,
    isGuest,
    signInGoogle,
    signInGoogleRedirectFlow,
    signOutUser
  } = useAuth();
  const { showToast } = useToast();
  const { activeExam, hasActiveGuestDraft, downloadCurrentExamForGuest } = useExam();
  const hasGuestWorkToPreserve = Boolean(
    isGuest &&
      (hasActiveGuestDraft ||
        activeExam?.questions?.length ||
        activeExam?.matrix?.length ||
        (activeExam?.conversationHistory && activeExam.conversationHistory.length > 1))
  );
  const [authError, setAuthError] = useState<{
    code: string;
    message: string;
    canUseRedirect: boolean;
    domainToAuthorize?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [pendingSwitchMode, setPendingSwitchMode] = useState<'popup' | 'redirect' | null>(null);
  const mobileAuthEnv = React.useMemo(() => detectMobileAuthEnvironment(), []);

  useEffect(() => {
    if (!isOpen) setPendingSwitchMode(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || standaloneScreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, standaloneScreen, onClose]);

  const handleCopyCurrentUrl = async () => {
    if (typeof window === 'undefined') return;
    const targetUrl = window.location.href;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(targetUrl);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = targetUrl;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
      showToast({
        type: 'success',
        title: 'Đã sao chép địa chỉ website',
        description: `Thầy/Cô hãy dán vào trình duyệt ${mobileAuthEnv.isIos ? 'Safari' : 'Chrome'} để đăng nhập Google.`
      });
    } else {
      showToast({
        type: 'info',
        title: 'Địa chỉ website',
        description: targetUrl
      });
    }
  };

  const runGooglePopupLogin = async () => {
    if (loading) return;
    setPendingSwitchMode(null);
    setAuthError(null);
    setLoading(true);
    try {
      await signInGoogle();
      showToast({
        type: 'success',
        title: 'Đã đăng nhập Google thành công!'
      });
      if (!standaloneScreen) onClose();
    } catch (err: unknown) {
      const formatted = formatFirebaseAuthError(err);
      setAuthError(formatted);
    } finally {
      setLoading(false);
    }
  };

  const runGoogleRedirectLogin = async () => {
    if (loading) return;
    setPendingSwitchMode(null);
    setAuthError(null);
    setLoading(true);
    try {
      await signInGoogleRedirectFlow();
    } catch (err: unknown) {
      setAuthError(formatFirebaseAuthError(err));
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (loading) return;
    if (hasGuestWorkToPreserve) {
      setPendingSwitchMode('popup');
      return;
    }
    await runGooglePopupLogin();
  };

  const handleRedirectLogin = async () => {
    if (loading) return;
    if (hasGuestWorkToPreserve) {
      setPendingSwitchMode('redirect');
      return;
    }
    await runGoogleRedirectLogin();
  };

  const cardContent = (
    <motion.div
      initial={{ opacity: 0, scale: 0.96, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: 8 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      onClick={(e) => e.stopPropagation()}
      className="bg-gradient-to-b from-[#F8FAFF] to-white border border-indigo-100 rounded-[26px] w-full max-w-md max-h-[90dvh] overflow-y-auto shadow-[0_24px_60px_-15px_rgba(99,102,241,0.22),0_4px_16px_rgba(15,23,42,0.06)] p-5 sm:p-6 space-y-5 text-xs relative"
    >
      <div
        className="pointer-events-none absolute -top-20 -right-20 w-44 h-44 rounded-full bg-gradient-to-br from-indigo-400/15 via-blue-400/10 to-pink-300/15 blur-2xl"
        aria-hidden="true"
      />

      <div className="flex items-start justify-between gap-3 relative">
        <div className="flex items-center gap-3.5">
          <AIAvatar size="lg" pulse={!isAuthenticated} robotState={loading ? 'thinking' : 'idle'} />
          <div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-[#6366F1] font-bold text-[10px] uppercase tracking-wider border border-indigo-100 mb-1">
              Trợ lý Toán lớp 4 • GDPT 2018
            </span>
            <h3 id="login-modal-title" className="text-base font-extrabold text-[#0F172A]">
              {isGoogleAuthenticated && user
                ? 'Tài khoản Giáo viên'
                : 'Trợ lý tạo đề Toán 4'}
            </h3>
            <p className="text-xs text-[#64748B]">
              {requestedFeature ? `Đăng nhập Google để dùng ${requestedFeature}.` : 'Tạo đề ngay, không cần đăng nhập.'}
            </p>
          </div>
        </div>
        {!standaloneScreen && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ đăng nhập"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {isGoogleAuthenticated && user ? (
        <div className="space-y-4 relative">
          <div className="p-4 bg-white border border-indigo-100 rounded-2xl shadow-xs space-y-3">
            <div className="flex items-center gap-3.5">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Google Avatar'}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-2xl object-cover border border-indigo-200 shadow-xs"
                />
              ) : (
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#6366F1] to-[#3B82F6] text-white font-bold text-base flex items-center justify-center shadow-xs">
                  {user.displayName?.charAt(0) || user.email?.charAt(0)?.toUpperCase() || 'G'}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="font-bold text-[#0F172A] text-sm truncate">
                  {user.displayName || 'Giáo viên Tiểu học'}
                </p>
                <p className="text-slate-500 text-xs truncate">{user.email}</p>
                <span className="inline-flex items-center gap-1 mt-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200/70">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                  Đã xác thực Google ({user.uid.slice(0, 6)}…)
                </span>
              </div>
            </div>
            <div className="pt-2.5 border-t border-slate-100 text-xs text-slate-600 flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#6366F1] shrink-0" />
              <span>
                Dữ liệu đề kiểm tra được phân tách độc lập theo tài khoản Google của Thầy/Cô.
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={async () => {
                await signOutUser();
                showToast({
                  type: 'info',
                  title: 'Đã đăng xuất tài khoản Google'
                });
                if (!standaloneScreen) onClose();
              }}
              className="px-4 py-2.5 bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200/70 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-colors btn-interactive"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Đăng xuất tài khoản</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 bg-[#6366F1] hover:bg-[#4F46E5] text-white rounded-xl font-bold text-xs shadow-xs btn-interactive"
            >
              Tiếp tục làm việc
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 relative">
          {mobileAuthEnv.isInAppBrowser && (
            <div className="p-3.5 bg-indigo-50/90 border border-indigo-200 text-indigo-950 rounded-2xl text-xs space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-indigo-950">
                    Đang mở trong {mobileAuthEnv.inAppBrowserName || 'ứng dụng nhắn tin'}
                  </p>
                  <p className="leading-relaxed text-indigo-900">
                    Google không cho phép đăng nhập trực tiếp bên trong trình duyệt nhúng. Thầy/Cô vẫn có thể dùng chế độ khách ngay, hoặc mở liên kết bằng{' '}
                    <strong>{mobileAuthEnv.isIos ? 'Safari' : 'Chrome'}</strong> để đăng nhập Google.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyCurrentUrl}
                className="w-full min-h-[40px] py-2 px-3 bg-white hover:bg-indigo-100/70 border border-indigo-200 text-indigo-700 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUrl ? 'Đã sao chép địa chỉ website' : 'Sao chép địa chỉ website'}</span>
              </button>
            </div>
          )}
          {authError && (
            <div className="p-3.5 bg-amber-50/90 border border-amber-200 text-amber-950 rounded-2xl text-xs space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-amber-900">
                    Chưa thể hoàn tất đăng nhập ({authError.code})
                  </p>
                  <p className="leading-relaxed text-amber-800">{authError.message}</p>
                </div>
              </div>
              {authError.canUseRedirect && (
                <button
                  type="button"
                  onClick={handleRedirectLogin}
                  className="w-full py-2 px-3 bg-amber-100 hover:bg-amber-200/80 text-amber-950 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Đăng nhập bằng chuyển hướng (Redirect)</span>
                </button>
              )}
            </div>
          )}

          {pendingSwitchMode && (
            <div className="p-3.5 bg-amber-50/90 border border-amber-200 text-amber-950 rounded-2xl text-xs space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-amber-950">
                    Đang có bản nháp ở chế độ khách
                  </p>
                  <p className="leading-relaxed text-amber-900">
                    Bản nháp khách sẽ được giữ riêng trên thiết bị (không tự động chuyển sang tài khoản Google). Thầy/Cô có thể tải đề khách trước hoặc tiếp tục đăng nhập Google ngay.
                  </p>
                </div>
              </div>
              <div className="flex flex-col gap-2">
                {Boolean(activeExam?.questions?.length) && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void downloadCurrentExamForGuest()}
                    className="w-full min-h-[40px] py-2 px-3 bg-white hover:bg-amber-100/70 border border-amber-300 text-amber-900 rounded-xl font-bold text-xs"
                  >
                    Tải đề khách (.docx) trước khi đăng nhập
                  </button>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setPendingSwitchMode(null)}
                    className="flex-1 min-h-[40px] py-2 px-3 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl font-semibold text-xs"
                  >
                    Ở lại chế độ khách
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      if (pendingSwitchMode === 'redirect') void runGoogleRedirectLogin();
                      else void runGooglePopupLogin();
                    }}
                    className="flex-1 min-h-[40px] py-2 px-3 bg-[#4F46E5] hover:bg-[#4338CA] text-white rounded-xl font-bold text-xs"
                  >
                    Giữ bản nháp &amp; Đăng nhập
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Two simple access choices; account-only features explain their requirement when clicked. */}

          {onConfirmGuest && <div className="space-y-2"><button type="button" data-testid="guest-confirm-btn" disabled={loading} onClick={onConfirmGuest} className="w-full rounded-2xl border border-indigo-200 bg-white px-4 py-3.5 text-sm font-bold text-indigo-700 hover:bg-indigo-50 focus-visible:ring-2 focus-visible:ring-indigo-500">Tiếp tục với tư cách khách</button><p className="text-center text-[11px] text-slate-500">Không lưu lịch sử Google. Đề được lưu tạm trên thiết bị; hãy tải đề trước khi rời đi.</p></div>}
          <button
            type="button"
            data-testid="google-signin-btn"
            onClick={handleGoogleLogin}
            disabled={loading}
            className="w-full py-3.5 px-4 bg-gradient-to-r from-[#6366F1] via-[#4F46E5] to-[#3B82F6] hover:from-[#4F46E5] hover:to-[#2563EB] text-white rounded-2xl font-bold text-xs sm:text-sm flex items-center justify-center gap-3 shadow-[0_10px_25px_-5px_rgba(99,102,241,0.45)] transition-all btn-interactive cursor-pointer"
          >
            {loading ? (
              <RefreshCw className="w-4 h-4 animate-spin text-white" />
            ) : (
              <span className="w-6 h-6 rounded-lg bg-white flex items-center justify-center shadow-2xs">
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
              </span>
            )}
            <span>{loading ? 'Đang xác thực với Google...' : 'Đăng nhập bằng Google'}</span>
          </button>

          {!onConfirmGuest && <p className="text-center text-xs text-slate-500">Đăng nhập Google để lưu lịch sử và đồng bộ trên các thiết bị.</p>}
        </div>
      )}
    </motion.div>
  );

  if (standaloneScreen) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-modal-title"
        className="w-full flex items-center justify-center"
      >
        {cardContent}
      </div>
    );
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-900/35 backdrop-blur-xs flex items-center justify-center p-4 z-50"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="login-modal-title"
        >
          {cardContent}
        </div>
      )}
    </AnimatePresence>
  );
}
