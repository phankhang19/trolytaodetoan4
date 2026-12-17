'use client';

import React, { useState, useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookOpen,
  Search,
  Sparkles,
  Pin,
  FileText,
  Trash2,
  Copy,
  Edit3,
  CheckCircle2,
  Eye,
  PanelLeft,
  X,
  MoreVertical
} from 'lucide-react';
import { useExam } from '@/lib/exam-context';
import { useAuth } from '@/lib/auth-context';
import { MathExam } from '@/lib/types';
import { formatVietnameseDecimal } from '@/lib/math-format';
import { useToast } from './ui-shared';

export function ExamLibraryView() {
  const {
    allExams,
    setCurrentExam,
    setActiveView,
    openExamDetailTab,
    startNewCreation,
    togglePinExam,
    deleteExam,
    deleteMultipleExams,
    duplicateExam,
    saveExam,
    toggleSidebar
  } = useExam();
  const { teacherProfile, user } = useAuth();
  const { showToast } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSemester, setSelectedSemester] = useState<'all' | 'HK1' | 'HK2'>('all');
  const [selectedStatus, setSelectedStatus] = useState<'all' | 'draft' | 'approved' | 'pinned'>('all');
  const [sortBy, setSortBy] = useState<'updatedAt' | 'createdAt'>('updatedAt');
  const [pageSize, setPageSize] = useState(8);

  const [openMenuExamId, setOpenMenuExamId] = useState<string | null>(null);
  const [examToRename, setExamToRename] = useState<MathExam | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
  const [selectedExamIds, setSelectedExamIds] = useState<string[]>([]);
  const [isBatchDeleteDialogOpen, setIsBatchDeleteDialogOpen] = useState(false);

  const filteredMyExams = useMemo(() => {
    let list = allExams;
    if (selectedSemester !== 'all') {
      list = list.filter((ex) => ex.semester === selectedSemester);
    }
    if (selectedStatus === 'pinned') {
      list = list.filter((ex) => ex.isPinned);
    } else if (selectedStatus === 'approved') {
      list = list.filter((ex) => ex.workflowStatus === 'Đã duyệt' || ex.workflowStatus === 'Đã được giáo viên phê duyệt');
    } else if (selectedStatus === 'draft') {
      list = list.filter((ex) => !ex.workflowStatus || ex.workflowStatus === 'Đề nháp');
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (ex) =>
          ex.title?.toLowerCase().includes(q) ||
          ex.examType?.toLowerCase().includes(q) ||
          ex.learningScope?.toLowerCase().includes(q)
      );
    }
    return [...list].sort((a, b) => {
      const timeA = new Date(a[sortBy] || a.updatedAt || Date.now()).getTime();
      const timeB = new Date(b[sortBy] || b.updatedAt || Date.now()).getTime();
      return timeB - timeA;
    });
  }, [allExams, selectedSemester, selectedStatus, searchQuery, sortBy]);

  const visibleMyExams = filteredMyExams.slice(0, pageSize);

  const handleConfirmRename = async () => {
    if (!examToRename || !renameInput.trim()) return;
    await saveExam({ ...examToRename, title: renameInput.trim() }, { skipSnapshot: true });
    setExamToRename(null);
    setRenameInput('');
    showToast({ type: 'success', title: 'Đã đổi tên đề kiểm tra thành công.' });
  };

  const handleBatchDelete = async () => {
    if (selectedExamIds.length === 0) return;
    await deleteMultipleExams(selectedExamIds);
    setSelectedExamIds([]);
    setIsMultiSelectMode(false);
    setIsBatchDeleteDialogOpen(false);
    showToast({ type: 'info', title: `Đã xóa ${selectedExamIds.length} đề kiểm tra.` });
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[#FBFCFF] overflow-hidden">
      {/* Compact Single Top Toolbar */}
      <div className="bg-white border-b border-indigo-100 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label="Mở menu"
            className="p-1.5 text-slate-500 hover:text-[#6366F1] hover:bg-indigo-50 rounded-xl transition-colors md:hidden cursor-pointer"
          >
            <PanelLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#6366F1] to-[#3B82F6] flex items-center justify-center text-white shadow-xs">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-extrabold text-[#0F172A] text-sm sm:text-base tracking-tight">
                Thư viện đề kiểm tra của tôi
              </h2>
              <p className="text-[11px] font-semibold text-slate-500">
                Tổng số: {filteredMyExams.length} đề kiểm tra cá nhân
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => startNewCreation()}
          className="px-4 py-2 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] hover:from-[#4F46E5] hover:to-[#2563EB] text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
          <span>Tạo đề kiểm tra mới</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white/90 border-b border-indigo-50 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex-1 min-w-[220px] sm:max-w-md relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm kiếm đề kiểm tra của tôi..."
            className="w-full pl-9 pr-8 py-1.5 bg-[#F8FAFF] border border-indigo-100 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#6366F1]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1 bg-[#F8FAFF] p-1 rounded-xl border border-indigo-100">
            <span className="text-[11px] font-bold text-slate-400 px-1">Kì:</span>
            {(['all', 'HK1', 'HK2'] as const).map((sem) => (
              <button
                key={sem}
                type="button"
                onClick={() => setSelectedSemester(sem)}
                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition-colors cursor-pointer ${
                  selectedSemester === sem ? 'bg-[#6366F1] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {sem === 'all' ? 'Tất cả' : sem}
              </button>
            ))}
          </div>

          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value as any)}
            className="px-2.5 py-1.5 rounded-xl bg-[#F8FAFF] border border-indigo-100 font-bold text-xs text-slate-700 focus:outline-none focus:border-[#6366F1]"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="draft">Đề nháp</option>
            <option value="approved">Đã duyệt</option>
            <option value="pinned">Đã ghim</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            className="px-2.5 py-1.5 rounded-xl bg-[#F8FAFF] border border-indigo-100 font-bold text-xs text-slate-700 focus:outline-none focus:border-[#6366F1]"
          >
            <option value="updatedAt">Mới cập nhật</option>
            <option value="createdAt">Mới tạo</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setIsMultiSelectMode((prev) => {
                if (prev) setSelectedExamIds([]);
                return !prev;
              });
            }}
            className={`px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 border transition-colors cursor-pointer ${
              isMultiSelectMode
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-[#F8FAFF] hover:bg-indigo-50 text-indigo-700 border-indigo-100'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{isMultiSelectMode ? 'Đang chọn nhiều' : 'Chọn nhiều'}</span>
          </button>
        </div>
      </div>

      {/* Multi-Select Action Bar */}
      {isMultiSelectMode && filteredMyExams.length > 0 && (
        <div className="bg-indigo-50/90 border-b border-indigo-200 px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                const allIds = filteredMyExams.map((ex) => ex.id);
                const allSelected = allIds.every((id) => selectedExamIds.includes(id));
                setSelectedExamIds(allSelected ? [] : allIds);
              }}
              className="px-3 py-1 rounded-xl bg-white text-indigo-800 border border-indigo-200 font-bold cursor-pointer"
            >
              {filteredMyExams.every((ex) => selectedExamIds.includes(ex.id)) ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
            </button>
            <span className="font-bold text-indigo-950">Đã chọn: {selectedExamIds.length} / {filteredMyExams.length} đề</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedExamIds.length === 0}
              onClick={() => setIsBatchDeleteDialogOpen(true)}
              className="px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-bold flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa đã chọn ({selectedExamIds.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsMultiSelectMode(false);
                setSelectedExamIds([]);
              }}
              className="px-3 py-1 rounded-xl bg-white text-slate-600 border border-slate-200 font-semibold cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {/* Exams Grid */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        {filteredMyExams.length === 0 ? (
          <div className="max-w-md mx-auto text-center py-20 space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-400">
              <FileText className="w-7 h-7" />
            </div>
            <h3 className="font-extrabold text-slate-900 text-base">Chưa có đề kiểm tra nào</h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Thầy/Cô chưa có đề kiểm tra nào khớp với bộ lọc hoặc chưa tạo đề. Hãy bắt đầu tạo đề mới cùng Trợ lý AI!
            </p>
            <button
              type="button"
              onClick={() => startNewCreation()}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#3B82F6] text-white font-bold text-xs shadow-sm cursor-pointer"
            >
              Tạo đề kiểm tra mới
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {visibleMyExams.map((exam) => {
              const isSelected = selectedExamIds.includes(exam.id);
              const isMenuOpen = openMenuExamId === exam.id;

              return (
                <div
                  key={exam.id}
                  onClick={() => {
                    if (isMultiSelectMode) {
                      setSelectedExamIds((prev) =>
                        prev.includes(exam.id) ? prev.filter((id) => id !== exam.id) : [...prev, exam.id]
                      );
                    } else {
                      setCurrentExam(exam);
                      setActiveView('chat');
                    }
                  }}
                  className={`bg-white rounded-2xl border transition-all flex flex-col justify-between overflow-hidden cursor-pointer relative group ${
                    isSelected
                      ? 'border-[#6366F1] ring-2 ring-[#6366F1]/20 shadow-md'
                      : 'border-indigo-100 hover:border-indigo-300 shadow-2xs hover:shadow-md'
                  }`}
                >
                  <div className="p-4 bg-gradient-to-br from-[#F8FAFF] to-[#EEF4FF] border-b border-indigo-100/70">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-indigo-100 text-[#4F46E5]">
                          {exam.semester} • {exam.durationMinutes} phút
                        </span>
                        {exam.isPinned && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">
                            📌 Đã ghim
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => togglePinExam(exam.id)}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                            exam.isPinned ? 'text-amber-500 bg-amber-50' : 'text-slate-400 hover:text-amber-500'
                          }`}
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setOpenMenuExamId(isMenuOpen ? null : exam.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                          {isMenuOpen && (
                            <div className="absolute right-0 top-full mt-1 w-40 bg-white rounded-xl border border-indigo-100 shadow-xl py-1 z-20 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuExamId(null);
                                  openExamDetailTab('student_exam', exam);
                                }}
                                className="w-full px-3 py-1.5 text-left hover:bg-indigo-50 text-slate-700 flex items-center gap-2 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Mở đề A4</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuExamId(null);
                                  setExamToRename(exam);
                                  setRenameInput(exam.title);
                                }}
                                className="w-full px-3 py-1.5 text-left hover:bg-indigo-50 text-slate-700 flex items-center gap-2 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                                <span>Đổi tên</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuExamId(null);
                                  duplicateExam(exam.id);
                                }}
                                className="w-full px-3 py-1.5 text-left hover:bg-indigo-50 text-slate-700 flex items-center gap-2 cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5 text-blue-600" />
                                <span>Nhân bản</span>
                              </button>
                              <div className="my-1 border-t border-slate-100" />
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuExamId(null);
                                  deleteExam(exam.id);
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

                    <h3 className="font-extrabold text-slate-900 text-sm leading-snug line-clamp-2">
                      {exam.title}
                    </h3>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between space-y-3 text-xs">
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-600">
                        {exam.questions?.length || 0} câu hỏi • Tổng {formatVietnameseDecimal(exam.totalPoints || 10)} điểm
                      </p>
                      <p className="text-slate-500 line-clamp-2 text-[11px]">
                        {exam.learningScope || 'Bám sát Chương trình GDPT 2018'}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => openExamDetailTab('student_exam', exam)}
                        className="flex-1 py-1.5 px-2.5 rounded-xl bg-indigo-50 hover:bg-[#6366F1] text-[#4F46E5] hover:text-white font-bold text-xs flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Mở đề</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentExam(exam);
                          setActiveView('chat');
                        }}
                        className="py-1.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                      >
                        Hội thoại
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Rename Modal */}
      <AnimatePresence>
        {examToRename && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md bg-white rounded-2xl border border-indigo-100 shadow-2xl p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-slate-900 text-sm">Đổi tên đề kiểm tra</h3>
                <button
                  type="button"
                  onClick={() => setExamToRename(null)}
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="text"
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                placeholder="Nhập tên đề kiểm tra..."
                className="w-full px-3.5 py-2 rounded-xl border border-indigo-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-indigo-500"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setExamToRename(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmRename()}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer"
                >
                  Lưu tên mới
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Batch Delete Confirmation Modal */}
      <AnimatePresence>
        {isBatchDeleteDialogOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md bg-white rounded-2xl border border-rose-100 shadow-2xl p-6 space-y-4 text-xs"
            >
              <h3 className="font-extrabold text-rose-600 text-base">Xác nhận xóa các đề đã chọn</h3>
              <p className="text-slate-600 leading-relaxed">
                Thầy/Cô có chắc chắn muốn xóa vĩnh viễn {selectedExamIds.length} đề kiểm tra đã chọn không? Thao tác này không thể hoàn tác.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsBatchDeleteDialogOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => void handleBatchDelete()}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                >
                  Xóa {selectedExamIds.length} đề
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
