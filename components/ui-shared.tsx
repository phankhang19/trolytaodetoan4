'use client';

import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Info,
  X
} from 'lucide-react';

import { MascotRobotState } from '@/lib/types';

/**
 * 1. BrandLogo: Biểu tượng cuốn sách mở, yếu tố Toán học (+, 4) và ngôi sao AI
 * Sử dụng Indigo (#6366F1) – Lavender (#A78BFA) – Blue (#3B82F6).
 */
export function BrandLogo({
  size = 'md',
  className = ''
}: {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const dims =
    size === 'sm' ? 'w-8 h-8 rounded-xl' : size === 'lg' ? 'w-12 h-12 rounded-2xl' : 'w-9 h-9 rounded-xl';
  const svgSize = size === 'sm' ? 18 : size === 'lg' ? 26 : 22;

  return (
    <div
      className={`relative inline-flex items-center justify-center bg-gradient-to-tr from-[#6366F1] via-[#8B5CF6] to-[#3B82F6] text-white shadow-[0_6px_16px_-3px_rgba(99,102,241,0.4)] shrink-0 select-none ${dims} ${className}`}
      aria-hidden="true"
    >
      <svg
        width={svgSize}
        height={svgSize}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M4 8.5C4 7.39543 4.89543 6.5 6 6.5H11.5C12.8807 6.5 14 7.61929 14 9V21.5C14 20.6716 13.3284 20 12.5 20H6C4.89543 20 4 19.1046 4 18V8.5Z"
          fill="white"
          fillOpacity="0.96"
        />
        <path
          d="M24 8.5C24 7.39543 23.1046 6.5 22 6.5H16.5C15.1193 6.5 14 7.61929 14 9V21.5C14 20.6716 14.6716 20 15.5 20H22C23.1046 20 24 19.1046 24 18V8.5Z"
          fill="white"
          fillOpacity="0.82"
        />
        <path
          d="M8.75 11.25V15.25M6.75 13.25H10.75"
          stroke="#6366F1"
          strokeWidth="1.85"
          strokeLinecap="round"
        />
        <path
          d="M19.25 11.25L17.25 14.5H20.5M19.25 11.25V15.75"
          stroke="#4F46E5"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M21.5 2.2L22.35 4.7L24.85 5.55L22.35 6.4L21.5 8.9L20.65 6.4L18.15 5.55L20.65 4.7L21.5 2.2Z"
          fill="#F9A8D4"
        />
      </svg>
    </div>
  );
}

/**
 * 2. AIAvatar / 3D Light Aurora Robot Mascot:
 * Phản hồi đúng trạng thái thực của hệ thống: 'idle' | 'thinking' | 'responding' | 'completed'.
 */
export function AIAvatar({
  size = 'md',
  animated = true,
  pulse = false,
  isThinking = false,
  robotState,
  className = ''
}: {
  size?: 'sm' | 'md' | 'lg' | 'hero';
  animated?: boolean;
  pulse?: boolean;
  isThinking?: boolean;
  robotState?: MascotRobotState;
  className?: string;
}) {
  const effectiveState: MascotRobotState =
    robotState || (isThinking || pulse ? 'thinking' : 'idle');

  const sizeMap = {
    sm: 'w-8 h-8 rounded-xl',
    md: 'w-9 h-9 rounded-2xl',
    lg: 'w-11 h-11 rounded-2xl',
    hero: 'w-16 h-16 md:w-[72px] md:h-[72px] rounded-[24px]'
  };

  const svgSizeMap = {
    sm: 24,
    md: 28,
    lg: 34,
    hero: 54
  };

  const stateClass =
    !animated
      ? ''
      : effectiveState === 'thinking'
      ? 'animate-mascot-thinking'
      : 'animate-mascot-float';

  const auraGradient =
    effectiveState === 'thinking'
      ? 'from-[#6366F1] via-[#A78BFA] to-[#3B82F6] shadow-[0_0_22px_rgba(99,102,241,0.48)]'
      : effectiveState === 'completed'
      ? 'from-[#10B981] via-[#3B82F6] to-[#6366F1] shadow-[0_0_20px_rgba(16,185,129,0.45)]'
      : 'from-[#6366F1] via-[#A78BFA] to-[#3B82F6] shadow-[0_6px_18px_-4px_rgba(99,102,241,0.32)]';

  return (
    <div
      className={`mascot-3d-stage relative inline-flex items-center justify-center bg-gradient-to-tr ${auraGradient} p-[2px] shrink-0 select-none ${sizeMap[size]} ${stateClass} ${className}`}
      aria-hidden="true"
    >
      <div className="mascot-3d-body w-full h-full rounded-[inherit] bg-gradient-to-b from-[#FFFFFF] via-[#F5F8FF] to-[#E6EEFF] flex items-center justify-center relative overflow-hidden">
        {/* Specular 3D Highlight */}
        <div className="absolute -top-2 -left-2 w-7 h-7 rounded-full bg-white/90 blur-[2px] pointer-events-none" />
        <div
          className={`absolute -bottom-3 -right-3 w-8 h-8 rounded-full blur-md pointer-events-none transition-colors duration-300 ${
            effectiveState === 'completed'
              ? 'bg-emerald-400/35'
              : effectiveState === 'thinking'
              ? 'bg-purple-500/35 animate-pulse'
              : 'bg-indigo-400/25'
          }`}
        />

        <svg
          width={svgSizeMap[size]}
          height={svgSizeMap[size]}
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* 3D Antenna with glowing orb */}
          <path
            d="M32 6V12"
            stroke="#6366F1"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <circle
            cx="32"
            cy="5.5"
            r="3"
            fill={effectiveState === 'completed' ? '#10B981' : '#6366F1'}
          />

          {/* 3D Porcelain Head Shell */}
          <rect
            x="9"
            y="12"
            width="46"
            height="39"
            rx="16"
            fill="url(#aurora-head-shell)"
            stroke="#C7D2FE"
            strokeWidth="1.5"
          />

          {/* Deep Visor Screen */}
          <rect
            x="14"
            y="17.5"
            width="36"
            height="27"
            rx="11.5"
            fill="#1E1B4B"
            stroke="url(#aurora-visor-rim)"
            strokeWidth="1.8"
          />

          {/* State-Driven Eyes */}
          <g className={animated && effectiveState === 'idle' ? 'animate-mascot-blink' : ''}>
            {effectiveState === 'thinking' ? (
              <>
                <circle cx="24" cy="29" r="4" fill="#A78BFA" />
                <circle cx="25.2" cy="27.8" r="1.4" fill="#FFFFFF" />
                <circle cx="40" cy="29" r="4" fill="#38BDF8" />
                <circle cx="41.2" cy="27.8" r="1.4" fill="#FFFFFF" />
              </>
            ) : effectiveState === 'completed' ? (
              <>
                <path
                  d="M20.5 30L23.5 26.5L27.5 30"
                  stroke="#34D399"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M36.5 30L39.5 26.5L43.5 30"
                  stroke="#34D399"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            ) : (
              <>
                <rect x="20.5" y="24" width="6.8" height="9" rx="3.4" fill="#38BDF8" />
                <circle cx="24.8" cy="26.5" r="1.5" fill="#FFFFFF" />
                <rect x="36.7" y="24" width="6.8" height="9" rx="3.4" fill="#38BDF8" />
                <circle cx="41" cy="26.5" r="1.5" fill="#FFFFFF" />
              </>
            )}
          </g>

          {/* Pastel Pink Cheeks */}
          <ellipse cx="18.5" cy="35" rx="2.4" ry="1.3" fill="#F9A8D4" fillOpacity="0.65" />
          <ellipse cx="45.5" cy="35" rx="2.4" ry="1.3" fill="#F9A8D4" fillOpacity="0.65" />

          {/* Mouth Expression */}
          {effectiveState === 'thinking' ? (
            <circle cx="32" cy="37.5" r="2.3" stroke="#A78BFA" strokeWidth="2" />
          ) : effectiveState === 'responding' ? (
            <rect x="28" y="35.5" width="8" height="4" rx="2" fill="#38BDF8" />
          ) : (
            <path
              d="M27 36.2C28.8 39 35.2 39 37 36.2"
              stroke={effectiveState === 'completed' ? '#34D399' : '#67E8F9'}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          )}

          <defs>
            <linearGradient id="aurora-head-shell" x1="9" y1="12" x2="55" y2="51" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FFFFFF" />
              <stop offset="0.65" stopColor="#EEF4FF" />
              <stop offset="1" stopColor="#DBEAFE" />
            </linearGradient>
            <linearGradient id="aurora-visor-rim" x1="14" y1="17" x2="50" y2="44" gradientUnits="userSpaceOnUse">
              <stop stopColor="#6366F1" />
              <stop offset="0.5" stopColor="#A78BFA" />
              <stop offset="1" stopColor="#3B82F6" />
            </linearGradient>
          </defs>
        </svg>
      </div>
    </div>
  );
}

/**
 * 3. StatusBadge: Nhãn trạng thái hệ thống chuẩn hóa
 */
export function StatusBadge({
  variant = 'info',
  children,
  icon,
  pulse = false,
  className = ''
}: {
  variant?: 'info' | 'success' | 'warning' | 'error' | 'violet' | 'neutral';
  children: React.ReactNode;
  icon?: React.ReactNode;
  pulse?: boolean;
  className?: string;
}) {
  const styles: Record<string, string> = {
    info: 'bg-[#6155EE]/10 text-[#6155EE] border-[#6155EE]/20',
    success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    warning: 'bg-amber-50 text-amber-800 border-amber-200',
    error: 'bg-rose-50 text-rose-700 border-rose-200',
    violet: 'bg-purple-50 text-purple-700 border-purple-200',
    neutral: 'bg-slate-100 text-slate-600 border-slate-200'
  };

  const dotColors: Record<string, string> = {
    info: 'bg-[#6155EE]',
    success: 'bg-emerald-500',
    warning: 'bg-amber-500',
    error: 'bg-rose-500',
    violet: 'bg-purple-600',
    neutral: 'bg-slate-400'
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${styles[variant]} ${className}`}
    >
      {icon ? (
        icon
      ) : pulse ? (
        <span className={`w-1.5 h-1.5 rounded-full ${dotColors[variant]} animate-pulse`} />
      ) : null}
      {children}
    </span>
  );
}

/**
 * 4. ConfirmDialog: Hộp thoại xác nhận thay thế hoàn toàn window.confirm()
 */
export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel = 'Xác nhận xóa',
  cancelLabel = 'Hủy bỏ',
  variant = 'danger',
  onConfirm,
  onCancel
}: {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onCancel]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[2px]"
          onClick={onCancel}
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-slate-200 rounded-[22px] shadow-xl p-6 space-y-4"
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  variant === 'danger'
                    ? 'bg-rose-50 text-rose-600 border border-rose-200'
                    : 'bg-[#6155EE]/10 text-[#6155EE] border border-[#6155EE]/20'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="flex-1 space-y-1">
                <h3 id="confirm-dialog-title" className="text-base font-bold text-slate-900">
                  {title}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">{description}</p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors btn-interactive"
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                onClick={() => {
                  onConfirm();
                  onCancel();
                }}
                className={`px-4 py-2 rounded-xl text-sm font-semibold text-white shadow-sm transition-colors btn-interactive ${
                  variant === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                    : 'bg-[#6155EE] hover:bg-[#5044E0] shadow-[#6155EE]/20'
                }`}
              >
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/**
 * 5. Toast System: Hệ thống thông báo phản hồi nhẹ nhàng (Success, Warning, Error, Info)
 */
export interface ToastItem {
  id: string;
  type: 'success' | 'warning' | 'error' | 'info';
  title: string;
  description?: string;
}

interface ToastContextValue {
  showToast: (toast: Omit<ToastItem, 'id'>) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {}
});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      const duration = toast.type === 'error' ? 7000 : 3400;
      setTimeout(() => {
        dismissToast(id);
      }, duration);
    },
    [dismissToast]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        <AnimatePresence>
          {toasts.map((t) => {
            const iconMap = {
              success: <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />,
              warning: <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />,
              error: <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />,
              info: <Info className="w-4 h-4 text-[#6155EE] shrink-0" />
            };
            const borderMap = {
              success: 'border-emerald-200 bg-white/95',
              warning: 'border-amber-200 bg-white/95',
              error: 'border-rose-200 bg-white/95',
              info: 'border-[#6155EE]/25 bg-white/95'
            };

            return (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className={`pointer-events-auto flex items-start gap-3 p-3.5 rounded-2xl border shadow-lg backdrop-blur-md ${borderMap[t.type]}`}
              >
                <div className="mt-0.5">{iconMap[t.type]}</div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-slate-900">{t.title}</p>
                  {t.description && (
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{t.description}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  aria-label="Đóng thông báo"
                  className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
