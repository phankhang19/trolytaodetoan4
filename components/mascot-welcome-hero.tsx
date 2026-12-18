'use client';

import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import {
  Sparkles,
  FileSpreadsheet,
  Compass,
  Award,
  ArrowUpRight,
  BookOpen,
  ArrowRight,
  Clock,
  FileText
} from 'lucide-react';
import { MascotRobotState } from '@/lib/types';
import { useExam } from '@/lib/exam-context';
import { useAuth } from '@/lib/auth-context';

export type QuickExamPeriodKey =
  | 'mid_term_hk1'
  | 'final_term_hk1'
  | 'mid_term_hk2'
  | 'final_term_hk2';

export const EXAM_PERIOD_CARDS: Array<{
  key: QuickExamPeriodKey;
  id: string;
  title: string;
  shortTitle: string;
  badge: string;
  shortRange: string;
  subtitle: string;
  prompt: string;
  icon: typeof Sparkles;
  iconBgClass: string;
  cardBg: string;
  borderClass: string;
  badgeClass: string;
  accentBarClass: string;
  shadowColor: string;
}> = [
  {
    key: 'mid_term_hk1',
    id: 'mid-hk1',
    title: 'Giữa học kì 1',
    shortTitle: 'Đề giữa kì 1',
    badge: 'Bài 1 – Bài 17',
    shortRange: 'Bài 1 – Bài 17',
    subtitle: 'Số đến lớp triệu, góc, yến – tạ – tấn',
    prompt: 'Giữa học kì 1',
    icon: Sparkles,
    iconBgClass:
      'bg-gradient-to-br from-[#6366F1] to-[#A78BFA] text-white shadow-[0_6px_14px_-3px_rgba(99,102,241,0.45)]',
    cardBg: 'from-white via-[#F8F9FF] to-[#EEF2FF]',
    borderClass: 'border-indigo-200/80 hover:border-[#6366F1]',
    badgeClass: 'bg-indigo-100/90 text-[#4F46E5] border-indigo-200/70',
    accentBarClass: 'from-[#6366F1] to-[#A78BFA]',
    shadowColor: 'shadow-indigo-500/10'
  },
  {
    key: 'final_term_hk1',
    id: 'final-hk1',
    title: 'Cuối học kì 1',
    shortTitle: 'Đề cuối kì 1',
    badge: 'Bài 1 – Bài 37',
    shortRange: 'Bài 1 – Bài 37',
    subtitle: 'Cộng trừ số lớn, tổng – hiệu, hình học',
    prompt: 'Cuối học kì 1',
    icon: FileSpreadsheet,
    iconBgClass:
      'bg-gradient-to-br from-[#3B82F6] to-[#6366F1] text-white shadow-[0_6px_14px_-3px_rgba(59,130,246,0.45)]',
    cardBg: 'from-white via-[#F5FAFF] to-[#EBF4FF]',
    borderClass: 'border-blue-200/80 hover:border-[#3B82F6]',
    badgeClass: 'bg-blue-100/90 text-[#2563EB] border-blue-200/70',
    accentBarClass: 'from-[#3B82F6] to-[#60A5FA]',
    shadowColor: 'shadow-blue-500/10'
  },
  {
    key: 'mid_term_hk2',
    id: 'mid-hk2',
    title: 'Giữa học kì 2',
    shortTitle: 'Đề giữa kì 2',
    badge: 'Bài 1 – Bài 59',
    shortRange: 'Bài 1 – Bài 59',
    subtitle: 'Nhân chia, trung bình cộng, phân số',
    prompt: 'Giữa học kì 2',
    icon: Compass,
    iconBgClass:
      'bg-gradient-to-br from-[#10B981] to-[#059669] text-white shadow-[0_6px_14px_-3px_rgba(16,185,129,0.42)]',
    cardBg: 'from-white via-[#F4FDF9] to-[#E6FBF2]',
    borderClass: 'border-emerald-200/80 hover:border-[#10B981]',
    badgeClass: 'bg-emerald-100/90 text-[#059669] border-emerald-200/70',
    accentBarClass: 'from-[#10B981] to-[#34D399]',
    shadowColor: 'shadow-emerald-500/10'
  },
  {
    key: 'final_term_hk2',
    id: 'final-hk2',
    title: 'Cuối năm học',
    shortTitle: 'Đề cuối kì 2',
    badge: 'Bài 1 – Bài 73',
    shortRange: 'Bài 1 – Bài 73',
    subtitle: 'Tổng hợp cả năm & 4 phép tính phân số',
    prompt: 'Cuối năm học',
    icon: Award,
    iconBgClass:
      'bg-gradient-to-br from-[#F97316] to-[#F472B6] text-white shadow-[0_6px_14px_-3px_rgba(249,115,22,0.42)]',
    cardBg: 'from-white via-[#FFF9F5] to-[#FFF0EB]',
    borderClass: 'border-orange-200/80 hover:border-[#F97316]',
    badgeClass: 'bg-orange-100/90 text-[#EA580C] border-orange-200/70',
    accentBarClass: 'from-[#F97316] to-[#F9A8D4]',
    shadowColor: 'shadow-orange-500/10'
  }
];

interface MascotWelcomeHeroProps {
  onSelectQuickTemplate?: (templateKey: QuickExamPeriodKey) => void;
  onSelectQuickAction?: (prompt: string) => void;
  onOpenLibrary?: () => void;
  robotState?: MascotRobotState;
  isCompact?: boolean;
  children?: React.ReactNode;
}

export function MascotWelcomeHero({
  onSelectQuickTemplate,
  onSelectQuickAction,
  onOpenLibrary,
  robotState = 'idle',
  children
}: MascotWelcomeHeroProps) {
  const { currentExam, allExams, setCurrentExam, openExamDetailTab, setActiveView } = useExam();
  const { isGoogleAuthenticated } = useAuth();
  const [mouseOffset, setMouseOffset] = useState({ x: 0, y: 0 });
  const [isBlinking, setIsBlinking] = useState(false);

  const recentIncompleteGoogleDraft = React.useMemo(() => {
    if (!isGoogleAuthenticated || currentExam) return null;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return (
      allExams.find((ex) => {
        if (ex.questions?.length) return false;
        const hasDraftProgress = Boolean(
          ex.matrix?.length || (ex.conversationHistory && ex.conversationHistory.length > 1)
        );
        if (!hasDraftProgress) return false;
        const t = Date.parse(ex.updatedAt || ex.createdAt || '');
        return Number.isFinite(t) && t >= cutoff;
      }) || null
    );
  }, [isGoogleAuthenticated, currentExam, allExams]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.matchMedia?.('(pointer: coarse)').matches) return;
    const handleMouseMove = (e: MouseEvent) => {
      const normX = (e.clientX / window.innerWidth - 0.5) * 9;
      const normY = (e.clientY / window.innerHeight - 0.5) * 7;
      setMouseOffset({ x: normX, y: normY });
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, []);

  useEffect(() => {
    const blinkInterval = setInterval(() => {
      setIsBlinking(true);
      setTimeout(() => setIsBlinking(false), 160);
    }, 4200);
    return () => clearInterval(blinkInterval);
  }, []);

  const handleCardClick = (card: (typeof EXAM_PERIOD_CARDS)[number]) => {
    if (onSelectQuickTemplate) {
      onSelectQuickTemplate(card.key);
    } else if (onSelectQuickAction) {
      onSelectQuickAction(card.prompt);
    }
  };

  const rotateYDeg =
    robotState === 'thinking' ? -8 : mouseOffset.x * 1.4;
  const rotateXDeg =
    robotState === 'thinking' ? 5 : -mouseOffset.y * 1.2;

  return (
    <div className="w-full max-w-5xl mx-auto sm:my-auto pt-0.5 pb-1 sm:py-2 px-2 sm:px-4 select-none flex flex-col justify-start sm:justify-center">
      {/* Light Aurora Hero Header */}
      <div className="flex flex-col items-center text-center mb-2 sm:mb-2.5">
        {/* 3D Perspective AI Robot Mascot */}
        <motion.div
          animate={
            robotState === 'thinking'
              ? { y: [0, -4, 0], rotateZ: [-2, 2, -2] }
              : robotState === 'completed'
              ? { scale: [1, 1.05, 1], y: [0, -3, 0] }
              : { y: [0, -3, 0] }
          }
          transition={{
            duration: robotState === 'thinking' ? 2.2 : 4.2,
            repeat: Infinity,
            ease: 'easeInOut'
          }}
          style={{ perspective: 800 }}
          className="relative w-12 h-12 sm:w-16 sm:h-16 mb-1 sm:mb-1.5 pt-0.5 flex items-center justify-center shrink-0"
        >
          {/* Multi-layered Aurora Ambient Glow */}
          <div
            className={`absolute inset-0 rounded-full blur-xl scale-115 pointer-events-none transition-all duration-500 ${
              robotState === 'thinking'
                ? 'bg-gradient-to-tr from-[#6366F1]/40 via-[#A78BFA]/35 to-[#3B82F6]/35 animate-pulse'
                : robotState === 'completed'
                ? 'bg-gradient-to-tr from-[#10B981]/35 via-[#3B82F6]/25 to-[#6366F1]/25'
                : 'bg-gradient-to-tr from-[#6366F1]/25 via-[#A78BFA]/20 to-[#F9A8D4]/25'
            }`}
          />

          <div
            style={{
              transform: `rotateX(${rotateXDeg}deg) rotateY(${rotateYDeg}deg)`,
              transformStyle: 'preserve-3d',
              transition: 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)'
            }}
            className="w-full h-full relative z-10"
          >
            <svg
              viewBox="0 0 140 140"
              className="w-full h-full drop-shadow-[0_14px_24px_rgba(99,102,241,0.22)] overflow-visible"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="auroraBody3D" x1="20" y1="15" x2="120" y2="120" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="55%" stopColor="#F5F8FF" />
                  <stop offset="100%" stopColor="#DBEAFE" />
                </linearGradient>
                <linearGradient id="auroraRimLight" x1="22" y1="22" x2="118" y2="104" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="50%" stopColor="#C7D2FE" />
                  <stop offset="100%" stopColor="#93C5FD" />
                </linearGradient>
                <linearGradient id="auroraVisor3D" x1="34" y1="38" x2="106" y2="90" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#1E1B4B" />
                  <stop offset="100%" stopColor="#0F172A" />
                </linearGradient>
                <linearGradient id="auroraAccentGrad" x1="0" y1="0" x2="140" y2="140" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#6366F1" />
                  <stop offset="50%" stopColor="#A78BFA" />
                  <stop offset="100%" stopColor="#3B82F6" />
                </linearGradient>
                <linearGradient id="auroraEyeGlow" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#67E8F9" />
                  <stop offset="100%" stopColor="#818CF8" />
                </linearGradient>
              </defs>

              {/* Soft Ground Contact Shadow */}
              <ellipse cx="70" cy="131" rx="32" ry="5" fill="#6366F1" fillOpacity="0.16" />

              {/* Antenna */}
              <line x1="70" y1="24" x2="70" y2="11" stroke="url(#auroraAccentGrad)" strokeWidth="4.5" strokeLinecap="round" />
              <circle
                cx="70"
                cy="9"
                r="6.5"
                fill={robotState === 'completed' ? '#10B981' : 'url(#auroraAccentGrad)'}
              />
              <circle cx="68" cy="7" r="2" fill="#FFFFFF" fillOpacity="0.9" />

              {/* Side Ear Capsules */}
              <rect x="13" y="52" width="11" height="26" rx="5.5" fill="url(#auroraAccentGrad)" />
              <rect x="116" y="52" width="11" height="26" rx="5.5" fill="url(#auroraAccentGrad)" />

              {/* 3D Porcelain Robot Head */}
              <rect
                x="22"
                y="23"
                width="96"
                height="81"
                rx="32"
                fill="url(#auroraBody3D)"
                stroke="url(#auroraRimLight)"
                strokeWidth="2.8"
              />
              {/* Top Specular Gloss Arc */}
              <path
                d="M42 29C55 26 85 26 98 29"
                stroke="#FFFFFF"
                strokeWidth="3"
                strokeLinecap="round"
                opacity="0.9"
              />

              {/* Deep Glass Visor */}
              <rect
                x="32"
                y="37"
                width="76"
                height="51"
                rx="21"
                fill="url(#auroraVisor3D)"
                stroke="#4338CA"
                strokeWidth="2"
              />

              {/* Parallax Eyes & Expression */}
              <g
                style={{
                  transform: `translate(${mouseOffset.x}px, ${mouseOffset.y}px)`,
                  transition: 'transform 120ms ease-out'
                }}
              >
                {robotState === 'completed' ? (
                  <>
                    <path
                      d="M46 61L53 53L60 61"
                      stroke="#34D399"
                      strokeWidth="4.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M80 61L87 53L94 61"
                      stroke="#34D399"
                      strokeWidth="4.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                ) : isBlinking ? (
                  <>
                    <path d="M47 60 H61" stroke="#38BDF8" strokeWidth="4" strokeLinecap="round" />
                    <path d="M79 60 H93" stroke="#38BDF8" strokeWidth="4" strokeLinecap="round" />
                  </>
                ) : (
                  <>
                    <rect x="47.5" y="50.5" width="13.5" height="17.5" rx="6.75" fill="url(#auroraEyeGlow)" />
                    <circle cx="52" cy="55" r="2.4" fill="#FFFFFF" />
                    <rect x="79" y="50.5" width="13.5" height="17.5" rx="6.75" fill="url(#auroraEyeGlow)" />
                    <circle cx="83.5" cy="55" r="2.4" fill="#FFFFFF" />
                  </>
                )}

                {/* Pastel Pink Cheeks */}
                <ellipse cx="42" cy="69" rx="4.2" ry="2.2" fill="#F9A8D4" fillOpacity="0.65" />
                <ellipse cx="98" cy="69" rx="4.2" ry="2.2" fill="#F9A8D4" fillOpacity="0.65" />

                {/* Mouth */}
                {robotState === 'thinking' ? (
                  <circle cx="70" cy="74" r="3.6" stroke="#A78BFA" strokeWidth="2.8" />
                ) : (
                  <path
                    d="M62 73 Q70 79 78 73"
                    stroke={robotState === 'completed' ? '#34D399' : '#67E8F9'}
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    fill="none"
                  />
                )}
              </g>

              {/* Floating Torso Base */}
              <path
                d="M46 108 C46 103 94 103 94 108 L100 122 C100 126 40 126 40 122 Z"
                fill="url(#auroraBody3D)"
                stroke="#C7D2FE"
                strokeWidth="2"
              />
              <rect x="56" y="111" width="28" height="6" rx="3" fill="url(#auroraAccentGrad)" />
            </svg>
          </div>
        </motion.div>

        {/* Main Headline & Concise Subtitle */}
        <h2 className="text-[17px] sm:text-[21px] lg:text-[23px] font-extrabold text-slate-900 tracking-tight leading-snug max-w-xl">
          Xin chào Thầy/Cô!{' '}
          <span className="bg-gradient-to-r from-[#6366F1] via-[#3B82F6] to-[#A78BFA] bg-clip-text text-transparent">
            Hôm nay ta tạo đề Toán 4 nào?
          </span>
        </h2>

        <p className="mt-0.5 text-[11px] sm:text-xs text-slate-600 max-w-lg leading-relaxed">
          Chọn nhanh kì kiểm tra bên dưới hoặc nhập yêu cầu trực tiếp vào khung hội thoại.
        </p>

        {/* 2 Hero CTA Buttons */}
        <div className="flex items-center justify-center gap-2 mt-2 sm:mt-2.5">
          <button
            type="button"
            onClick={() => {
              const textarea = document.querySelector('textarea');
              if (textarea) {
                textarea.focus();
                textarea.scrollIntoView({ behavior: 'smooth' });
              }
            }}
            className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#3B82F6] hover:from-[#4F46E5] hover:to-[#2563EB] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm shadow-indigo-500/20 transition-all btn-interactive"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            <span>Bắt đầu với AI</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onOpenLibrary) onOpenLibrary();
              else setActiveView('library');
            }}
            className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-indigo-50/70 border border-indigo-200/90 text-[#4F46E5] font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all btn-interactive"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#3B82F6]" />
            <span>Chọn từ thư viện</span>
          </button>
        </div>
      </div>

      {/* Smart Resume Card: tiếp tục đề hoặc phiên tạo đề đang dở của tài khoản Google hiện tại. */}
      {((currentExam && isGoogleAuthenticated) || recentIncompleteGoogleDraft) && (() => {
        const targetDraft = currentExam || recentIncompleteGoogleDraft!;
        const hasQuestions = Boolean(targetDraft.questions?.length);
        return (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-5xl w-full mx-auto mb-2 sm:mb-2.5 p-2 sm:p-2.5 rounded-xl border shadow-2xs flex items-center justify-between gap-2.5 bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-blue-500/10 border-emerald-200/80"
          >
            <div className="flex items-center gap-2 min-w-0">
              <div
                className="w-8 h-8 rounded-lg text-white flex items-center justify-center shadow-xs shrink-0 bg-emerald-500"
              >
                <FileText className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="text-[10px] font-bold px-1.5 py-0.2 rounded-full border bg-emerald-100 text-emerald-800 border-emerald-200"
                  >
                    {hasQuestions ? 'Tiếp tục đề đang làm' : 'Khôi phục phiên tạo đề đang dở'}
                  </span>
                  <span className="text-[10px] text-slate-500 truncate">
                    {targetDraft.durationMinutes}p • {hasQuestions ? `${targetDraft.questions?.length || 0} câu` : `${targetDraft.matrix?.length || 0} hàng ma trận`}
                  </span>
                </div>
                <h4 className="font-extrabold text-slate-900 text-xs truncate mt-0.5">
                  {targetDraft.title}
                </h4>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                if (hasQuestions) {
                  openExamDetailTab('student_exam', targetDraft);
                } else {
                  setCurrentExam(targetDraft);
                  setActiveView('chat');
                }
              }}
              className="px-3 py-1.5 min-h-[36px] rounded-lg text-white font-bold text-xs flex items-center gap-1 shadow-xs shrink-0 transition-colors cursor-pointer bg-emerald-600 hover:bg-emerald-700"
            >
              <span>{hasQuestions ? 'Tiếp tục chỉnh sửa' : 'Tiếp tục tạo đề'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        );
      })()}

      {/* 4 Light Aurora Pastel Exam Period Cards: 4 Columns on lg desktop, 2 on sm, 1 on mobile */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5 max-w-5xl w-full mx-auto">
        {EXAM_PERIOD_CARDS.map((card, idx) => {
          const IconComponent = card.icon;
          return (
            <motion.button
              key={card.id}
              type="button"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, delay: idx * 0.03 }}
              onClick={() => handleCardClick(card)}
              className={`group card-interactive relative overflow-hidden rounded-xl sm:rounded-2xl p-2.5 sm:p-3 text-left bg-gradient-to-br ${card.cardBg} border ${card.borderClass} flex flex-col justify-between min-h-[82px] sm:min-h-[96px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#6366F1]`}
            >
              {/* Subtle top gradient bar */}
              <div
                className={`absolute top-0 inset-x-0 h-1 bg-gradient-to-r ${card.accentBarClass} opacity-85 group-hover:opacity-100 transition-opacity`}
              />

              <div className="relative z-10 flex items-center justify-between gap-1.5">
                <div
                  className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg ${card.iconBgClass} flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform duration-150`}
                >
                  <IconComponent className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border ${card.badgeClass} tracking-tight whitespace-nowrap`}
                >
                  {card.shortRange}
                </span>
              </div>

              <div className="relative z-10 mt-1.5">
                <div className="flex items-center justify-between gap-1">
                  <h3 className="text-xs sm:text-[13px] font-extrabold tracking-tight text-slate-900 group-hover:text-[#4F46E5] transition-colors leading-snug">
                    {card.shortTitle}
                  </h3>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#6366F1] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
                </div>
                <p className="text-[10px] text-slate-600 font-medium leading-tight mt-0.5 line-clamp-1">
                  {card.subtitle}
                </p>
              </div>
            </motion.button>
          );
        })}
      </div>

      {/* Centered Composer Slot */}
      {children && <div className="mt-2 sm:mt-2.5 w-full">{children}</div>}
    </div>
  );
}
