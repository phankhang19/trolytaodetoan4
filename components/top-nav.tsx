'use client';

import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Settings,
  HelpCircle,
  X,
  CheckCircle2,
  BookOpen,
  PanelLeft,
  RefreshCw,
  AlertCircle,
  History,
  FileCheck
} from 'lucide-react';
import { useAuth, resolveTeacherTitle } from '@/lib/auth-context';
import { useExam } from '@/lib/exam-context';

interface TopNavProps {
  onOpenSettings: () => void;
  onOpenAuth?: (featureTitle?: string) => void;
}

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  time: string;
  unread: boolean;
  type: 'system' | 'curriculum' | 'cloud';
}

export function TopNav({ onOpenSettings, onOpenAuth }: TopNavProps) {
  const { teacherProfile, isAuthenticated, isGuest } = useAuth();
  const {
    activeView,
    setActiveView,
    activeExam,
    openExamDetailTab,
    toggleSidebar,
    cloudSyncStatus,
    isHeaderHidden,
    setIsHeaderHidden,
    isAnyModalOpen
  } = useExam();

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifPopover, setShowNotifPopover] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);

  const notifRef = useRef<HTMLDivElement>(null);
  const lastScrollTopMapRef = useRef<WeakMap<EventTarget, number>>(new WeakMap());

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setShowNotifPopover(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const lastToggleTimestampRef = useRef<number>(0);

  // Smooth auto-hide on downward scroll in non-detail views with hysteresis & cooldown
  useEffect(() => {
    if (activeView === 'detail') return;

    const handleCaptureScroll = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.scrollTop !== 'number') return;
      if (target.closest('aside') || target.closest('[role="dialog"]')) return;
      if (target.clientHeight < 260) return;

      const now = Date.now();
      if (now - lastToggleTimestampRef.current < 260) return;

      const currentTop = target.scrollTop;
      const prevTop = lastScrollTopMapRef.current.get(target) ?? currentTop;
      const delta = currentTop - prevTop;
      lastScrollTopMapRef.current.set(target, currentTop);

      if (currentTop <= 36 || delta < -14) {
        lastToggleTimestampRef.current = now;
        setIsHeaderHidden(false);
      } else if (currentTop > 96 && delta > 18) {
        lastToggleTimestampRef.current = now;
        setIsHeaderHidden(true);
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (e.clientY <= 28) {
        setIsHeaderHidden(false);
      }
    };

    window.addEventListener('scroll', handleCaptureScroll, { capture: true, passive: true });
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleCaptureScroll, { capture: true });
      window.removeEventListener('mousemove', handleMouseMove);
    };
  }, [activeView, setIsHeaderHidden]);

  // Exam detail view has its own single unified toolbar (smart-a4-top-toolbar)
  if (activeView === 'detail') {
    return null;
  }

  const unreadCount = notifications.filter((n) => n.unread).length;

  const markAllAsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  };

  const getGreeting = () => {
    if(isGuest)return 'Tài khoản khách';
    if (!isAuthenticated || !teacherProfile) {
      return '👋 Chào mừng Thầy/Cô!';
    }
    const honorific = resolveTeacherTitle(teacherProfile.gender);
    const name = teacherProfile.displayName || '';
    return `👋 Chào ${honorific} ${name}!`.trim();
  };

  const isMenuDropdownOpen = showNotifPopover || showHelpModal;
  const shouldHideHeader = isHeaderHidden && !isAnyModalOpen && !isMenuDropdownOpen;

  return (
    <>
      {shouldHideHeader && (
        <div
          onMouseEnter={() => setIsHeaderHidden(false)}
          className="fixed top-0 inset-x-0 h-3 z-40 cursor-pointer"
          title="Rê chuột lên mép trên để hiện thanh điều hướng"
        />
      )}
      <header
        data-testid="top-navigation-bar"
        data-hidden={shouldHideHeader ? 'true' : 'false'}
        onMouseEnter={() => {
          if (isHeaderHidden) setIsHeaderHidden(false);
        }}
        className={`app-topbar bg-white/95 backdrop-blur-md px-3 sm:px-5 flex items-center justify-between gap-2 shrink-0 select-none z-30 transition-all duration-200 ease-out ${
          shouldHideHeader
            ? 'h-0 min-h-0 -translate-y-full opacity-0 overflow-hidden border-b-0 py-0 pointer-events-none'
            : 'h-[48px] sm:h-[50px] translate-y-0 opacity-100 border-b border-indigo-100/80 shadow-[0_2px_10px_-4px_rgba(99,102,241,0.06)]'
        }`}
      >
        {/* ================= LEFT SECTION ================= */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={toggleSidebar}
            title="Đóng / mở danh mục đề kiểm tra"
            aria-label="Đóng mở danh mục"
            className="p-1.5 text-slate-500 hover:text-[#6366F1] hover:bg-indigo-50 rounded-lg transition-colors md:hidden shrink-0"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          {/* Greeting & Sync Status Pill */}
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-extrabold text-[#0F172A] text-xs sm:text-[13px] tracking-tight truncate">
              {getGreeting()}
            </span>

            {/* Cloud Sync Status Indicator */}
            <div className="hidden sm:flex items-center gap-1 text-[11px] font-semibold">
              {isGuest ? <span className="text-amber-700" title="Đề khách chỉ tự lưu bản nháp trên thiết bị, không đồng bộ Google">Bản nháp trên thiết bị</span> : cloudSyncStatus === 'syncing' ? (
                <span className="inline-flex items-center gap-1 text-indigo-600">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  <span>Đang lưu</span>
                </span>
              ) : cloudSyncStatus === 'synced' ? (
                <span className="inline-flex items-center gap-1 text-emerald-600">
                  <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                  <span className="text-[10px] text-slate-400 font-normal">Đã đồng bộ</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-600" title="Chưa đồng bộ lên đám mây">
                  <AlertCircle className="w-3 h-3" />
                  <span className="text-[10px] text-slate-400 font-normal">Lưu cục bộ</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* ================= RIGHT SECTION ================= */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {activeExam && activeExam.questions && activeExam.questions.length > 0 && (
            <button
              type="button"
              onClick={() => openExamDetailTab('student_exam', activeExam)}
              className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
              title="Mở trình soạn thảo đề kiểm tra A4"
            >
              <FileCheck className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Xem đề</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (!isAuthenticated) {
                onOpenAuth?.(isGuest ? 'lịch sử đề đã lưu trên Google' : undefined);
                return;
              }
              setActiveView('history');
            }}
            className="px-2 py-1 text-slate-600 hover:text-[#0F172A] hover:bg-indigo-50/70 border border-slate-200/80 rounded-xl text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
            title="Thư viện lịch sử đề kiểm tra"
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden lg:inline">Lịch sử</span>
          </button>

          {/* 1. Notifications Popover */}
          <div ref={notifRef} className="relative">
            <button
              type="button"
              onClick={() => {
                if (!isAuthenticated && !isGuest) {
                  onOpenAuth?.();
                  return;
                }
                setShowNotifPopover((prev) => !prev);
              }}
              title="Thông báo hệ thống"
              aria-label="Thông báo"
              className={`relative w-8 h-8 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                showNotifPopover
                  ? 'bg-indigo-100 text-[#4F46E5]'
                  : 'bg-[#F8FAFF] hover:bg-indigo-50 text-slate-600 hover:text-[#4F46E5] border border-indigo-100/80'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 w-2 h-2 bg-rose-500 rounded-full ring-2 ring-white animate-pulse" />
              )}
            </button>

            <AnimatePresence>
              {showNotifPopover && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 4 }}
                  transition={{ duration: 0.16 }}
                  className="topbar-notification-popover absolute right-0 top-full mt-2 w-80 sm:w-96 bg-white rounded-2xl border border-indigo-100 shadow-[0_12px_36px_-6px_rgba(99,102,241,0.2)] p-4 z-50 text-xs"
                >
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-slate-900 text-xs sm:text-sm">Thông báo hệ thống</span>
                      {unreadCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold text-[10px]">
                          {unreadCount} mới
                        </span>
                      )}
                    </div>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllAsRead}
                        className="text-[11px] font-semibold text-[#6366F1] hover:underline"
                      >
                        Đánh dấu đã đọc
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto my-1">
                    {notifications.length === 0 ? (
                      <div className="py-6 text-center text-slate-400 text-xs">
                        Chưa có thông báo mới. Thông báo sẽ xuất hiện khi Thầy/Cô tạo, lưu hoặc xuất đề kiểm tra.
                      </div>
                    ) : (
                      notifications.map((item) => (
                        <div
                          key={item.id}
                          className={`py-2 px-2 rounded-xl transition-colors ${
                            item.unread ? 'bg-indigo-50/50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="font-bold text-slate-900 text-xs">{item.title}</h4>
                            <span className="text-[10px] text-slate-400 whitespace-nowrap">{item.time}</span>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed mt-0.5">{item.message}</p>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 text-center">
                    <span className="text-[10px] text-slate-400 font-medium">
                      Bám sát Chương trình GDPT 2018 môn Toán & TT 27/2020/TT-BGDĐT
                    </span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* 2. Help Info Button */}
          <button
            type="button"
            onClick={() => {
              if (!isAuthenticated && !isGuest) {
                onOpenAuth?.();
                return;
              }
              setShowHelpModal(true);
            }}
            title="Hướng dẫn & Tiêu chuẩn sư phạm"
            aria-label="Hướng dẫn"
            className="w-8 h-8 rounded-full bg-[#F8FAFF] hover:bg-indigo-50 text-slate-600 hover:text-[#4F46E5] border border-indigo-100/80 flex items-center justify-center transition-all cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          {/* 3. Settings Modal Trigger */}
          <button
            type="button"
            onClick={onOpenSettings}
            title="Cài đặt thông tin giáo viên & trường học"
            aria-label="Cài đặt"
            className="w-8 h-8 rounded-full bg-[#F8FAFF] hover:bg-indigo-50 text-slate-600 hover:text-[#4F46E5] border border-indigo-100/80 flex items-center justify-center transition-all cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Help Modal */}
      <AnimatePresence>
        {showHelpModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-lg bg-white rounded-3xl border border-indigo-100 shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-indigo-50 text-[#6366F1] flex items-center justify-center">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-slate-900 text-sm">Tiêu chuẩn sư phạm Toán 4</h3>
                    <p className="text-[11px] text-slate-500">Thông tư 27/2020/TT-BGDĐT & CT GDPT 2018</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHelpModal(false)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-slate-700 leading-relaxed max-h-[60vh] overflow-y-auto pr-1">
                <div className="p-3 rounded-2xl bg-indigo-50/70 border border-indigo-100 space-y-1">
                  <h4 className="font-bold text-[#4F46E5]">3 Mức độ đánh giá học sinh tiểu học:</h4>
                  <ul className="space-y-1 pl-4 list-disc text-[11px]">
                    <li><strong>Mức 1 (Nhận biết):</strong> Nhắc lại, mô tả trực tiếp kiến thức trong tình huống quen thuộc.</li>
                    <li><strong>Mức 2 (Kết nối):</strong> Vận dụng một số nội dung đã học để giải quyết vấn đề tương tự.</li>
                    <li><strong>Mức 3 (Vận dụng):</strong> Giải quyết vấn đề mới, đưa ra phản hồi hợp lý trong học tập và cuộc sống.</li>
                  </ul>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1 text-[11px]">
                  <h4 className="font-bold text-slate-900">Quy tắc chống trùng lặp & kiểm định độc lập:</h4>
                  <p>Mỗi đề kiểm tra được giải lại bằng máy giải độc lập để đảm bảo số liệu, đáp án và thang điểm đồng bộ 100%.</p>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowHelpModal(false)}
                  className="px-4 py-2 bg-[#6366F1] hover:bg-[#4F46E5] text-white font-bold rounded-xl text-xs transition-colors"
                >
                  Đã hiểu
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
