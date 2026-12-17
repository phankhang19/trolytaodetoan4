'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Pin,
  Trash2,
  Copy,
  FileText,
  LogIn,
  Settings,
  X,
  MoreHorizontal,
  Edit3,
  Check,
  Cloud,
  CloudOff,
  RefreshCw,
  MessageSquare,
  Eye,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  UserCheck,
  Sparkles,
  BookOpen,
  SlidersHorizontal
} from 'lucide-react';
import { useExams } from '@/lib/exam-context';
import { useAuth } from '@/lib/auth-context';
import { MathExam } from '@/lib/types';
import { MarqueeTitle } from './marquee-title';
import { BrandLogo } from './ui-shared';

interface SidebarProps {
  onOpenLogin?: (featureTitle?: string) => void;
  onOpenAuth?: (featureTitle?: string) => void;
  onOpenSettings: () => void;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
}

export function Sidebar({
  onOpenLogin,
  onOpenAuth,
  onOpenSettings,
  isOpenMobile,
  onCloseMobile
}: SidebarProps) {
  const {
    exams,
    currentExam,
    setCurrentExam,
    saveExam,
    deleteExam,
    togglePinExam,
    duplicateExam,
    activeView,
    setActiveView,
    openExamDetailTab,
    startNewCreation,
    cloudSyncStatus,
    retrySyncExams,
    isSidebarCollapsed,
    isMobileDrawerOpen,
    toggleSidebar,
    closeMobileSidebar
  } = useExams();

  const { user, teacherProfile, isAuthenticated, isGoogleAuthenticated, isGuest, signOutUser } = useAuth();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [collapsedMenuPos, setCollapsedMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  const [visibleRecentLimit, setVisibleRecentLimit] = useState<number>(5);
  const [isFilterOpen, setIsFilterOpen] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const accountPortalRef = useRef<HTMLDivElement>(null);

  const handleCloseMobile = () => {
    if (onCloseMobile) {
      onCloseMobile();
    } else {
      closeMobileSidebar();
    }
  };

  const handleOpenAuthModal = (featureTitle?: string) => {
    if (onOpenLogin) onOpenLogin(featureTitle);
    else if (onOpenAuth) onOpenAuth(featureTitle);
  };

  const updateCollapsedMenuPosition = useCallback(() => {
    if (!isSidebarCollapsed || !accountTriggerRef.current || typeof window === 'undefined') {
      setCollapsedMenuPos(null);
      return;
    }
    const rect = accountTriggerRef.current.getBoundingClientRect();
    const left = Math.min(rect.right + 10, window.innerWidth - 268);
    const bottom = Math.max(12, window.innerHeight - rect.bottom);
    setCollapsedMenuPos({ left, bottom });
  }, [isSidebarCollapsed]);

  useEffect(() => {
    if (!showAccountMenu || !isSidebarCollapsed) {
      setCollapsedMenuPos(null);
      return;
    }
    updateCollapsedMenuPosition();
    window.addEventListener('resize', updateCollapsedMenuPosition);
    window.addEventListener('scroll', updateCollapsedMenuPosition, true);
    return () => {
      window.removeEventListener('resize', updateCollapsedMenuPosition);
      window.removeEventListener('scroll', updateCollapsedMenuPosition, true);
    };
  }, [showAccountMenu, isSidebarCollapsed, updateCollapsedMenuPosition]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) {
        setOpenMenuId(null);
      }
      const insideTriggerArea = accountMenuRef.current?.contains(target);
      const insidePortalMenu = accountPortalRef.current?.contains(target);
      if (!insideTriggerArea && !insidePortalMenu) {
        setShowAccountMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAccountMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleSelectExamConversation = (exam: MathExam) => {
    if (!isAuthenticated) {
      handleOpenAuthModal();
      return;
    }
    setCurrentExam(exam);
    setActiveView('chat');
    setOpenMenuId(null);
    handleCloseMobile();
  };

  const handleOpenExamDetail = (exam: MathExam, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!isAuthenticated) {
      handleOpenAuthModal();
      return;
    }
    openExamDetailTab('student_exam', exam);
    setOpenMenuId(null);
    handleCloseMobile();
  };

  const handleStartNew = () => {
    if (!isAuthenticated && !isGuest) {
      handleOpenAuthModal();
      return;
    }
    startNewCreation();
    handleCloseMobile();
  };

  const handleOpenLibrary = () => {
    if (!isAuthenticated) {
      handleOpenAuthModal(isGuest ? 'thư viện đề đã lưu trên Google' : undefined);
      return;
    }
    setActiveView('library');
    handleCloseMobile();
  };

  const handleStartRename = (exam: MathExam, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingId(exam.id);
    setRenameText(exam.title);
    setOpenMenuId(null);
  };

  const handleConfirmRename = async (exam: MathExam, e: React.MouseEvent | React.FormEvent) => {
    e.stopPropagation();
    if (renameText.trim()) {
      await saveExam({ ...exam, title: renameText.trim() });
    }
    setRenamingId(null);
  };

  const isDrawerOpen = isOpenMobile !== undefined ? isOpenMobile : isMobileDrawerOpen;
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [sidebarFilter, setSidebarFilter] = useState<'all' | 'GK1' | 'HK1' | 'GK2' | 'HK2' | 'pinned'>('all');

  const filteredRecentExams = React.useMemo(() => {
    let list = exams;
    if (sidebarFilter === 'pinned') {
      list = list.filter((ex) => ex.isPinned);
    } else if (sidebarFilter !== 'all') {
      list = list.filter((ex) => {
        const text = `${ex.semester} ${ex.examType} ${ex.title}`.toUpperCase();
        if (sidebarFilter === 'GK1') return text.includes('GK1') || text.includes('GIỮA HỌC KÌ I') || text.includes('GIỮA KÌ 1');
        if (sidebarFilter === 'HK1') return (text.includes('HK1') || text.includes('HỌC KÌ I') || text.includes('KÌ 1')) && !text.includes('GIỮA');
        if (sidebarFilter === 'GK2') return text.includes('GK2') || text.includes('GIỮA HỌC KÌ II') || text.includes('GIỮA KÌ 2');
        if (sidebarFilter === 'HK2') return (text.includes('HK2') || text.includes('HỌC KÌ II') || text.includes('KÌ 2')) && !text.includes('GIỮA');
        return true;
      });
    }
    if (sidebarSearch.trim()) {
      const q = sidebarSearch.trim().toLowerCase();
      list = list.filter((ex) => ex.title?.toLowerCase().includes(q));
    }
    return isAuthenticated ? list.slice(0, visibleRecentLimit) : [];
  }, [exams, sidebarFilter, sidebarSearch, isAuthenticated, visibleRecentLimit]);

  const recentExams = filteredRecentExams;
  const hasMoreRecentExams = isAuthenticated && exams.length > visibleRecentLimit;
  const canCollapseRecentExams = isAuthenticated && visibleRecentLimit > 5 && exams.length > 5;

  return (
    <>
      {isDrawerOpen && (
        <div
          className="fixed inset-0 bg-slate-900/35 backdrop-blur-xs z-40 md:hidden"
          onClick={handleCloseMobile}
        />
      )}

      <aside
        aria-label="Thanh điều hướng và danh sách đề gần đây"
        className={`app-sidebar fixed md:static inset-y-0 left-0 z-50 bg-gradient-to-b from-[#EEF4FF] via-[#F5F8FF] to-[#F8FAFF] text-slate-800 border-r border-indigo-100/90 shadow-[2px_0_20px_-8px_rgba(99,102,241,0.08)] flex flex-col transition-[width,transform] duration-200 ease-out shrink-0 ${
          isDrawerOpen ? 'translate-x-0 w-[264px]' : '-translate-x-full md:translate-x-0'
        } ${isSidebarCollapsed ? 'md:w-[64px]' : 'md:w-[264px]'}`}
      >
        {/* Brand Header & Collapse Toggle */}
        <div
          className={`sidebar-brand-row px-3 pt-3 pb-2 flex items-center ${
            isSidebarCollapsed ? 'md:justify-center' : 'justify-between'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setActiveView('chat');
              handleCloseMobile();
            }}
            title="Trợ lý tạo đề Toán 4"
            className={`sidebar-brand flex min-w-0 items-center gap-2.5 text-left group cursor-pointer focus:outline-none ${
              isSidebarCollapsed ? 'md:hidden' : ''
            }`}
          >
            <BrandLogo size="md" />
            <div className="min-w-0">
              <h1 className="font-extrabold text-[#0F172A] text-[13px] tracking-tight leading-tight truncate">
                Trợ lý tạo đề Toán 4
              </h1>
              <p className="text-[11px] font-medium text-[#6366F1] mt-0.5 truncate">
                GDPT 2018 · Thông tư 27
              </p>
            </div>
          </button>

          {/* Desktop Collapse / Expand Button */}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={isSidebarCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            title={isSidebarCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            className="hidden md:inline-flex p-1.5 text-slate-500 hover:text-[#6366F1] hover:bg-indigo-100/70 rounded-xl transition-colors cursor-pointer shrink-0"
          >
            {isSidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4 text-[#6366F1]" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>

          {/* Mobile Drawer Close Button */}
          <button
            type="button"
            onClick={handleCloseMobile}
            aria-label="Đóng thanh bên"
            className="md:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-xl hover:bg-indigo-100/60 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Top Header: Tạo đề kiểm tra mới (left) + Thư viện Icon (right) */}
        <div className={`px-3 py-2 flex items-center gap-2 border-b border-indigo-100/80 ${isSidebarCollapsed ? 'md:px-2 md:justify-center' : ''}`}>
          <button
            type="button"
            onClick={handleStartNew}
            title="Tạo đề kiểm tra mới cùng Trợ lý AI"
            className={`sidebar-create flex-1 min-w-0 py-2.5 bg-gradient-to-r from-[#6366F1] via-[#5850EC] to-[#3B82F6] hover:from-[#4F46E5] hover:to-[#2563EB] text-white font-bold text-xs rounded-xl shadow-[0_6px_16px_-4px_rgba(99,102,241,0.38)] flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap btn-interactive ${
              isSidebarCollapsed ? 'md:hidden' : 'px-3'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-300 fill-amber-300/30 shrink-0" />
            <span>Tạo đề kiểm tra mới</span>
          </button>

          <button
            type="button"
            onClick={handleOpenLibrary}
            title="Thư viện đề kiểm tra"
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
              activeView === 'library' || activeView === 'history'
                ? 'bg-[#EEF4FF] text-[#1E40AF] font-bold border-2 border-[#3B82F6] shadow-2xs'
                : 'bg-white/90 hover:bg-white text-slate-700 hover:text-[#4F46E5] border border-indigo-100'
            } ${isSidebarCollapsed ? 'md:mx-auto' : 'shrink-0'}`}
          >
            <BookOpen className="w-4 h-4 text-[#3B82F6]" />
          </button>
        </div>

        {/* 3–5 Recent Exams List */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 pt-2.5 pb-6 space-y-1.5">
          {!isSidebarCollapsed && (
            <div className="px-1.5 pb-2 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Đề gần đây
                </span>
                {isAuthenticated && exams.length > 5 && (
                  <button
                    type="button"
                    onClick={handleOpenLibrary}
                    className="text-[11px] font-semibold text-[#6366F1] hover:underline cursor-pointer"
                  >
                    Xem tất cả ({exams.length})
                  </button>
                )}
              </div>

              {/* Quick Search & Filter Popover */}
              <div className="relative space-y-1.5">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={sidebarSearch}
                    onFocus={() => {
                      if (!isAuthenticated && !isGuest) {
                        handleOpenAuthModal();
                      }
                    }}
                    onChange={(e) => {
                      if (!isAuthenticated && !isGuest) {
                        handleOpenAuthModal();
                        return;
                      }
                      setSidebarSearch(e.target.value);
                    }}
                    placeholder="Tìm nhanh đề..."
                    className="flex-1 px-2.5 py-1.5 bg-white border border-indigo-100/90 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500 shadow-2xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!isAuthenticated && !isGuest) {
                        handleOpenAuthModal();
                        return;
                      }
                      setIsFilterOpen((prev) => !prev);
                    }}
                    title="Lọc danh sách đề"
                    aria-label="Lọc danh sách đề"
                    className={`p-1.5 rounded-xl border transition-colors cursor-pointer shrink-0 ${
                      sidebarFilter !== 'all'
                        ? 'bg-[#6366F1] text-white border-[#6366F1]'
                        : 'bg-white text-slate-600 border-indigo-100 hover:bg-indigo-50'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                </div>

                {isFilterOpen && (
                  <div className="absolute right-0 top-full mt-1 w-44 bg-white border border-indigo-100 rounded-xl shadow-xl p-1.5 z-50 space-y-1 text-xs">
                    <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Lọc theo loại đề
                    </div>
                    {(['all', 'GK1', 'HK1', 'GK2', 'HK2', 'pinned'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => {
                          setSidebarFilter(f);
                          setIsFilterOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-left font-semibold flex items-center justify-between cursor-pointer ${
                          sidebarFilter === f
                            ? 'bg-indigo-50 text-[#6366F1] font-bold'
                            : 'hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <span>
                          {f === 'all' ? 'Tất cả' : f === 'pinned' ? '📌 Đã ghim' : f}
                        </span>
                        {sidebarFilter === f && <Check className="w-3.5 h-3.5 text-[#6366F1]" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {!isAuthenticated ? (
            <div className={`py-4 px-2.5 space-y-2.5 ${isSidebarCollapsed ? 'md:hidden' : ''}`}>
              <div className="text-center py-3 px-1">
                <FileText className="w-5 h-5 text-indigo-300 mx-auto mb-1.5" />
                <p className="text-xs text-slate-500 leading-relaxed">
                  Chế độ khách không lưu lịch sử đề. Đăng nhập Google để lưu và đồng bộ.
                </p>
              </div>
            </div>
          ) : recentExams.length === 0 ? (
            <div className={`text-center py-6 px-2 ${isSidebarCollapsed ? 'md:hidden' : ''}`}>
              <FileText className="w-5 h-5 text-indigo-300 mx-auto mb-1.5" />
              <p className="text-xs text-slate-500">Chưa có đề kiểm tra nào</p>
            </div>
          ) : (
            recentExams.map((exam, idx) => {
              const isSelected = currentExam?.id === exam.id;
              const isConfirmingDelete = confirmDeleteId === exam.id;
              const isRenaming = renamingId === exam.id;
              const isMenuOpen = openMenuId === exam.id;
              const openMenuUpwards = recentExams.length >= 4 && idx >= recentExams.length - 2;

              if (isSidebarCollapsed) {
                return (
                  <button
                    key={exam.id}
                    type="button"
                    onClick={() => handleSelectExamConversation(exam)}
                    title={`${exam.title} (${exam.semester} · ${exam.questions?.length || 0} câu)`}
                    className={`hidden md:flex w-9 h-9 mx-auto rounded-xl items-center justify-center transition-all cursor-pointer relative ${
                      isSelected
                        ? 'bg-[#6366F1] text-white shadow-sm'
                        : 'bg-white/80 hover:bg-white text-slate-600 hover:text-[#6366F1] border border-indigo-100/80'
                    }`}
                  >
                    <FileText className="w-4 h-4" />
                    {exam.isPinned && (
                      <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#F97316] border border-white" />
                    )}
                  </button>
                );
              }

              return (
                <div
                  key={exam.id}
                  onClick={() => handleSelectExamConversation(exam)}
                  className={`group relative rounded-xl px-2.5 py-2 transition-all cursor-pointer border ${
                    isSelected
                      ? 'bg-white border-[#6366F1]/50 text-slate-900 shadow-xs'
                      : 'bg-white/60 hover:bg-white border-indigo-100/70 hover:border-indigo-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex-1 min-w-0">
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => handleConfirmRename(exam, e)}
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center gap-1"
                        >
                          <input
                            type="text"
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            autoFocus
                            className="w-full px-2 py-0.5 text-xs bg-white border border-[#6366F1] rounded-lg text-slate-900 focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="p-1 text-emerald-600 hover:bg-emerald-50 rounded-lg cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-1.5 min-w-0">
                          {exam.isPinned && (
                            <Pin className="w-3 h-3 text-[#F97316] fill-[#F97316] shrink-0" />
                          )}
                          <div className="flex-1 min-w-0">
                            <MarqueeTitle
                              title={exam.title}
                              className={`text-xs font-bold ${
                                isSelected
                                  ? 'text-[#4F46E5]'
                                  : 'text-slate-800 group-hover:text-[#4F46E5]'
                              }`}
                            />
                          </div>
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 mt-1 text-[11px] text-slate-500 truncate">
                        <span
                          className={`px-1.5 py-0.5 rounded font-semibold text-[10px] ${
                            exam.semester === 'HK1'
                              ? 'bg-indigo-50 text-[#6366F1]'
                              : 'bg-emerald-50 text-[#10B981]'
                          }`}
                        >
                          {exam.semester}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{exam.questions?.length || 0} câu</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{exam.workflowStatus || 'Đề nháp'}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {exam.questions && exam.questions.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => handleOpenExamDetail(exam, e)}
                          title="Mở đề kiểm tra"
                          className="px-1.5 py-0.5 rounded-lg text-[10px] font-bold text-[#4F46E5] bg-indigo-50/90 hover:bg-[#6366F1] hover:text-white transition-colors cursor-pointer"
                        >
                          Mở đề
                        </button>
                      )}

                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setOpenMenuId(isMenuOpen ? null : exam.id)}
                          aria-label={`Tùy chọn cho ${exam.title}`}
                          className="p-1 rounded-lg text-slate-500 hover:text-[#6366F1] hover:bg-indigo-50 transition-opacity cursor-pointer"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>

                        {isMenuOpen && (
                          <div
                            ref={menuRef}
                            className={`absolute right-0 ${
                              openMenuUpwards ? 'bottom-7' : 'top-7'
                            } w-44 bg-white border border-indigo-100 rounded-2xl shadow-lg py-1.5 z-50 text-xs text-slate-700`}
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectExamConversation(exam)}
                              className="w-full px-3 py-1.5 text-left hover:bg-indigo-50/80 flex items-center gap-2 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5 text-[#6366F1]" />
                              <span>Tiếp tục hội thoại</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleOpenExamDetail(exam, e)}
                              className="w-full px-3 py-1.5 text-left hover:bg-indigo-50/80 flex items-center gap-2 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5 text-[#10B981]" />
                              <span>Mở đề A4</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleStartRename(exam, e)}
                              className="w-full px-3 py-1.5 text-left hover:bg-indigo-50/80 flex items-center gap-2 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                              <span>Đổi tên</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                togglePinExam(exam.id);
                                setOpenMenuId(null);
                              }}
                              className="w-full px-3 py-1.5 text-left hover:bg-indigo-50/80 flex items-center gap-2 cursor-pointer"
                            >
                              <Pin className="w-3.5 h-3.5 text-[#F97316]" />
                              <span>{exam.isPinned ? 'Bỏ ghim' : 'Ghim'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                duplicateExam(exam.id);
                                setOpenMenuId(null);
                              }}
                              className="w-full px-3 py-1.5 text-left hover:bg-indigo-50/80 flex items-center gap-2 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5 text-[#3B82F6]" />
                              <span>Nhân bản</span>
                            </button>
                            <div className="my-1 border-t border-slate-100" />
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(exam.id);
                                setOpenMenuId(null);
                              }}
                              className="w-full px-3 py-1.5 text-left hover:bg-rose-50 text-rose-600 flex items-center gap-2 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Xóa</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {isConfirmingDelete && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-2 pt-2 border-t border-indigo-100 flex items-center justify-between text-[11px]"
                    >
                      <span className="text-rose-600 font-semibold">Xóa đề này?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            deleteExam(exam.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2 py-0.5 bg-rose-600 text-white rounded-lg font-semibold hover:bg-rose-500 cursor-pointer"
                        >
                          Xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {!isSidebarCollapsed && (hasMoreRecentExams || canCollapseRecentExams) && (
            <div className="pt-1 px-1 flex items-center justify-between gap-2">
              {hasMoreRecentExams && (
                <button
                  type="button"
                  data-testid="sidebar-recent-show-more-btn"
                  onClick={() => setVisibleRecentLimit((prev) => Math.min(exams.length, prev + 5))}
                  className="flex-1 py-1.5 px-2.5 rounded-xl bg-white/80 hover:bg-white border border-indigo-100 text-[11px] font-bold text-[#4F46E5] transition-colors cursor-pointer"
                >
                  Hiển thị thêm ({exams.length - visibleRecentLimit})
                </button>
              )}
              {canCollapseRecentExams && (
                <button
                  type="button"
                  data-testid="sidebar-recent-collapse-btn"
                  onClick={() => setVisibleRecentLimit(5)}
                  className="py-1.5 px-2.5 rounded-xl bg-slate-100/80 hover:bg-slate-200/70 text-[11px] font-semibold text-slate-600 transition-colors cursor-pointer"
                >
                  Thu gọn
                </button>
              )}
            </div>
          )}
        </div>

        {/* Account & Cloud Sync Footer */}
        <div
          ref={accountMenuRef}
          className="p-2.5 border-t border-indigo-100/90 bg-white/85 backdrop-blur-xs relative"
        >
          {showAccountMenu && isAuthenticated && (() => {
            const menuContent = (
              <div
                ref={isSidebarCollapsed ? accountPortalRef : undefined}
                style={
                  isSidebarCollapsed && collapsedMenuPos
                    ? { left: `${collapsedMenuPos.left}px`, bottom: `${collapsedMenuPos.bottom}px` }
                    : undefined
                }
                className={`${
                  isSidebarCollapsed
                    ? 'fixed w-64 z-[120]'
                    : 'absolute bottom-full left-2.5 right-2.5 mb-2 z-50'
                } bg-white border border-indigo-100 rounded-2xl shadow-[0_18px_40px_-10px_rgba(15,23,42,0.18)] p-2 text-xs space-y-1`}
              >
                <div className="px-2.5 py-2 border-b border-slate-100">
                  <p className="font-bold text-slate-900 truncate">
                    {teacherProfile?.displayName || user?.displayName || 'Giáo viên'}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                    {user?.email || teacherProfile?.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowAccountMenu(false);
                    onOpenSettings();
                  }}
                  className="w-full px-2.5 py-2 rounded-xl text-left hover:bg-indigo-50/80 text-slate-700 font-medium flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Settings className="w-3.5 h-3.5 text-[#6366F1] shrink-0" />
                  <span>Cài đặt hồ sơ giảng dạy</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAccountMenu(false);
                    handleOpenAuthModal();
                  }}
                  className="w-full px-2.5 py-2 rounded-xl text-left hover:bg-indigo-50/80 text-slate-700 font-medium flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <UserCheck className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />
                  <span>{isGoogleAuthenticated ? 'Thông tin tài khoản Google' : 'Đăng nhập Google'}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setShowAccountMenu(false);
                    await signOutUser();
                  }}
                  className="w-full px-2.5 py-2 rounded-xl text-left hover:bg-rose-50 text-rose-600 font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span>Đăng xuất</span>
                </button>
              </div>
            );

            if (isSidebarCollapsed && typeof document !== 'undefined') {
              return createPortal(menuContent, document.body);
            }
            return menuContent;
          })()}

          {isAuthenticated && user ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  ref={accountTriggerRef}
                  type="button"
                  onClick={() => setShowAccountMenu((p) => !p)}
                  title={`${teacherProfile?.displayName || user.displayName || 'Giáo viên'}`}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left hover:bg-indigo-50/60 p-1 rounded-xl transition-colors cursor-pointer"
                >
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Avatar'}
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 rounded-xl object-cover border border-indigo-200 shrink-0"
                    />
                  ) : (
                    <div className="w-7 h-7 rounded-xl bg-gradient-to-tr from-[#6366F1] to-[#3B82F6] text-white font-bold text-xs flex items-center justify-center shrink-0">
                      {(teacherProfile?.displayName || user.displayName || 'G').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className={`min-w-0 ${isSidebarCollapsed ? 'md:hidden' : ''}`}>
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {teacherProfile?.displayName || user.displayName || 'Giáo viên'}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  aria-label="Cài đặt tài khoản giáo viên"
                  className={`p-1.5 text-slate-500 hover:text-[#6366F1] hover:bg-indigo-50 rounded-xl transition-colors cursor-pointer shrink-0 ${
                    isSidebarCollapsed ? 'md:hidden' : ''
                  }`}
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>

              {!isSidebarCollapsed && (
                <div className="flex items-center justify-between text-[11px] text-slate-500 px-1 pt-1 border-t border-indigo-100/70">
                  {!isGoogleAuthenticated ? (
                    <span className="flex items-center gap-1.5 text-slate-600 font-medium">
                      <span>Lưu trên thiết bị này</span>
                    </span>
                  ) : cloudSyncStatus === 'synced' ? (
                    <span className="flex items-center gap-1.5 text-[#10B981] font-semibold">
                      <Cloud className="w-3.5 h-3.5" />
                      <span>Đã đồng bộ</span>
                    </span>
                  ) : cloudSyncStatus === 'syncing' ? (
                    <span className="flex items-center gap-1.5 text-[#6366F1] font-semibold">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Đang lưu...</span>
                    </span>
                  ) : (
                    <div className="flex items-center justify-between w-full">
                      <span className="flex items-center gap-1 text-[#F97316] font-semibold">
                        <CloudOff className="w-3.5 h-3.5" />
                        <span>Chưa đồng bộ</span>
                      </span>
                      <button
                        type="button"
                        onClick={retrySyncExams}
                        className="text-[#6366F1] hover:underline font-semibold cursor-pointer"
                      >
                        Thử lại
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => handleOpenAuthModal()}
              title="Đăng nhập với Google"
              className={`w-full py-2 bg-white hover:bg-indigo-50/60 text-[#4F46E5] border border-indigo-200/90 rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-2xs transition-all cursor-pointer btn-interactive ${
                isSidebarCollapsed ? 'md:px-0 md:h-9' : 'px-3'
              }`}
            >
              <LogIn className="w-4 h-4 text-[#6366F1] shrink-0" />
              <span className={isSidebarCollapsed ? 'md:hidden' : ''}>Đăng nhập với Google</span>
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
