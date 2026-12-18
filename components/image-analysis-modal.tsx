'use client';

import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Upload,
  Image as ImageIcon,
  Sparkles,
  RefreshCw,
  X,
  CheckCircle2,
  AlertCircle,
  Plus,
  Wand2
} from 'lucide-react';
import { useExam } from '@/lib/exam-context';
import { useAuth } from '@/lib/auth-context';
import { apiFetch, isBackendConnectionError } from '@/lib/api-url';
import {
  ExtractedImageProblem,
  GradingItem,
  QuestionItem,
  QuestionLevel,
  QuestionType
} from '@/lib/types';
import { GRADE_4_LESSONS } from '@/lib/curriculum-data';
import { runComprehensiveExamAudit } from '@/lib/exam-rules';
import { StatusBadge, useToast } from './ui-shared';

interface ImageAnalysisModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8MB

export function ImageAnalysisModal({ isOpen, onClose }: ImageAnalysisModalProps) {
  const { activeExam, saveExam, openExamDetailTab } = useExam();
  const { getIdToken } = useAuth();
  const { showToast } = useToast();

  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState('image/jpeg');
  const [isDragging, setIsDragging] = useState(false);
  const [promptText, setPromptText] = useState(
    'Nhận diện nguyên văn đề bài Toán 4 trong ảnh, tách riêng lời giải và gợi ý mức độ Thông tư 27.'
  );

  const [extracted, setExtracted] = useState<ExtractedImageProblem | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Editable fields before inserting into the exam
  const [editableStem, setEditableStem] = useState('');
  const [editableAnswer, setEditableAnswer] = useState('');
  const [editableSolution, setEditableSolution] = useState('');
  const [editableTopic, setEditableTopic] = useState('Số và phép tính');
  const [editableLessonId, setEditableLessonId] = useState<number>(1);
  const [editableLevel, setEditableLevel] = useState<QuestionLevel>(2);
  const [editableType, setEditableType] = useState<QuestionType>('essay');
  const [editableScore, setEditableScore] = useState<number>(1.0);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const processFile = (file: File) => {
    setAnalysisError(null);
    setExtracted(null);

    if (!ALLOWED_MIMES.includes(file.type)) {
      setAnalysisError(
        'Định dạng tệp không hợp lệ. Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP.'
      );
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setAnalysisError(
        `Dung lượng ảnh vượt quá giới hạn 8MB (Tệp hiện tại: ${(file.size / (1024 * 1024)).toFixed(1)}MB). Vui lòng chọn ảnh nhỏ hơn.`
      );
      return;
    }

    setMimeType(file.type);
    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  const handleAnalyze = async () => {
    if (!imagePreview) return;
    setIsLoading(true);
    setAnalysisError(null);
    setExtracted(null);

    try {
      const token = await getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await apiFetch('/api/gemini/analyze-image', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageBase64: imagePreview,
          mimeType,
          promptText
        })
      });

      const rawText = await res.text();
      if (!rawText || rawText.trim().startsWith('<')) {
        setAnalysisError(
          res.status === 404
            ? 'Tính năng phân tích ảnh bằng AI cần kết nối máy chủ AI bên ngoài. Hệ thống lập ma trận và sinh đề V6 trong trình duyệt vẫn hoạt động bình thường.'
            : 'Máy chủ phản hồi quá thời gian chờ khi phân tích ảnh. Thầy/Cô vui lòng bấm Thử lại.'
        );
        return;
      }

      const data = JSON.parse(rawText);
      if (!res.ok || data.error) {
        setAnalysisError(
          data.error ||
            'Không thể nhận diện rõ văn bản bài toán trong ảnh. Vui lòng chụp rõ nét hơn và thử lại.'
        );
        return;
      }

      const item = data.extracted as ExtractedImageProblem | undefined;
      if (!item || item.isUnreadable || item.isReadable === false || !item.problemStem?.trim()) {
        setAnalysisError(
          item?.unreadableReason ||
            item?.unreadableWarning ||
            'Ảnh bị mờ hoặc không chứa đề bài Toán 4 đọc được. Vui lòng chọn ảnh rõ hơn và thử lại.'
        );
        return;
      }

      setExtracted(item);
      setEditableStem(item.problemStem);
      setEditableAnswer(item.finalAnswer || '');
      setEditableSolution((item.solutionSteps || []).join('\n'));
      setEditableTopic(item.suggestedTopic || 'Số và phép tính');
      setEditableLessonId(item.suggestedLessonId || activeExam?.config?.startLessonId || 1);
      setEditableLevel(item.suggestedLevel || 2);
      setEditableType(item.suggestedType || 'essay');
      setEditableScore(item.suggestedScore || 1.0);
    } catch (e) {
      console.warn('Image analysis error:', e);
      if (isBackendConnectionError(e)) {
        setAnalysisError(
          'Tính năng phân tích ảnh bằng AI cần kết nối máy chủ AI bên ngoài (không khả dụng trên bản web tĩnh). Quy trình lập ma trận và tạo đề V6 vẫn hoạt động trực tiếp trên trình duyệt.'
        );
      } else {
        setAnalysisError(
          'Đã xảy ra lỗi kết nối khi phân tích ảnh. Thầy/Cô vui lòng kiểm tra mạng và bấm Thử lại!'
        );
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddExtractedAsQuestion = async () => {
    if (!extracted || !editableStem.trim() || !activeExam) return;

    const newOrder = activeExam.questions.length + 1;
    const newId = `q-img-${Date.now()}`;

    const newQ: QuestionItem = {
      id: newId,
      order: newOrder,
      type: editableType,
      level: editableLevel,
      topic: editableTopic,
      lessonId: editableLessonId,
      content: editableStem.trim(),
      options:
        editableType === 'mcq' && extracted.options?.length === 4
          ? extracted.options
          : undefined,
      correctOption: editableType === 'mcq' ? extracted.correctOption : undefined,
      score: editableScore,
      sourceReason: 'Tham chiếu cấu trúc đề mẫu',
      verifiedStatus:
        editableType === 'mcq' && !extracted.correctOption
          ? 'Cần giáo viên xác nhận'
          : 'Cần giáo viên thẩm định',
      importConfidence:
        editableType === 'mcq' && !extracted.correctOption ? 'Cần kiểm tra' : 'Chắc chắn'
    };

    const newGrading: GradingItem = {
      questionId: newId,
      questionOrder: newOrder,
      answerSummary:
        editableType === 'mcq'
          ? newQ.correctOption
            ? `Chọn phương án ${newQ.correctOption}`
            : 'Chưa xác định đáp án đúng – Cần giáo viên xác nhận'
          : editableAnswer.trim() || 'Chưa có đáp số – Cần giáo viên xác nhận',
      detailedSolution:
        editableSolution.trim() || 'Chưa có lời giải chi tiết. Giáo viên vui lòng bổ sung trước khi xuất.',
      score: editableScore
    };

    const nextQuestions = [...activeExam.questions, newQ];
    const nextGrading = [...activeExam.gradingGuide, newGrading];

    const updatedExam = {
      ...activeExam,
      questions: nextQuestions,
      gradingGuide: nextGrading,
      totalQuestions: nextQuestions.length,
      workflowStatus: 'Cần điều chỉnh ma trận' as const,
      updatedAt: new Date().toISOString()
    };
    updatedExam.qualityAudit = runComprehensiveExamAudit(updatedExam);

    await saveExam(updatedExam);
    showToast({
      type: 'success',
      title: `Đã thêm Câu ${newOrder} từ ảnh vào đề kiểm tra`,
      description: 'Thầy/Cô vui lòng kiểm tra lại tổng điểm và ma trận trong trang Chi tiết đề.'
    });
    onClose();
    openExamDetailTab('student_exam', updatedExam);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="image-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.19, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-[#E2E8F0] rounded-[22px] w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-5 text-xs"
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-[#6155EE] border border-indigo-200 flex items-center justify-center">
                  <ImageIcon className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="image-modal-title" className="text-base font-bold text-[#0F172A]">
                    Tải & Phân tích ảnh bài tập Toán 4
                  </h3>
                  <p className="text-xs text-[#64748B]">
                    Nhận diện tách biệt đề bài, lời giải và nhận xét sư phạm (Hỗ trợ JPG, PNG, WEBP tối đa 8MB)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng cửa sổ phân tích ảnh"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Section 1: Input Exercise OCR Upload Card */}
            {!imagePreview ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-[20px] p-8 text-center cursor-pointer transition-all ${
                  isDragging
                    ? 'border-[#6155EE] bg-indigo-50/60 scale-[1.01]'
                    : 'border-indigo-300 hover:border-[#6155EE] bg-[#F8F9FD] hover:bg-indigo-50/30'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-indigo-100/80 text-[#6155EE] flex items-center justify-center mx-auto mb-3">
                  <Upload className="w-6 h-6" />
                </div>
                <p className="font-bold text-[#0F172A] text-sm">
                  Kéo và thả ảnh bài tập vào đây, hoặc nhấn để chọn ảnh
                </p>
                <p className="text-slate-500 text-xs mt-1">
                  Định dạng hỗ trợ: JPG, PNG, WEBP • Dung lượng tối đa: 8MB
                </p>
                <p className="text-[11px] text-amber-800 bg-amber-50/90 border border-amber-200 rounded-xl px-3 py-1.5 mt-2.5 inline-block">
                  Lưu ý bảo mật: Vui lòng che tên, số điện thoại học sinh trên ảnh trước khi tải lên.
                </p>
                <div>
                  <button
                    type="button"
                    className="mt-3 px-4 py-2 bg-[#6155EE] hover:bg-[#5044E0] text-white font-semibold rounded-xl text-xs shadow-xs btn-interactive"
                  >
                    Chọn ảnh từ thiết bị
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
            ) : (
              <div className="space-y-3.5">
                <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-900/5 max-h-56 flex items-center justify-center p-2">
                  
                  <img
                    src={imagePreview}
                    alt="Ảnh bài tập đã chọn"
                    className="max-h-52 object-contain rounded-lg"
                  />
                  <div className="absolute top-3 right-3 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1.5 bg-white/95 hover:bg-white text-slate-800 border border-slate-200 rounded-xl text-xs font-semibold shadow-sm"
                    >
                      Thay ảnh
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setImagePreview(null);
                        setExtracted(null);
                        setAnalysisError(null);
                      }}
                      aria-label="Xóa ảnh"
                      className="p-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl shadow-sm"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="text"
                    value={promptText}
                    onChange={(e) => setPromptText(e.target.value)}
                    aria-label="Yêu cầu nhận diện bài tập"
                    className="flex-1 min-w-[220px] p-2.5 border border-slate-300 rounded-xl text-xs text-[#0F172A] focus:outline-none focus:border-[#6155EE]"
                  />

                  <button
                    type="button"
                    onClick={handleAnalyze}
                    disabled={isLoading}
                    className="px-5 py-2.5 bg-[#6155EE] hover:bg-[#5044E0] disabled:bg-slate-300 text-white font-bold rounded-xl text-xs flex items-center gap-2 shadow-sm btn-interactive shrink-0"
                  >
                    {isLoading ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Đang phân tích...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>Phân tích</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Error State (Strict: Only error + Retry, NEVER allow adding error text into exam) */}
            {analysisError && (
              <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl space-y-3 text-rose-900">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold text-sm">Chưa thể trích xuất bài toán từ ảnh</p>
                    <p className="text-xs text-rose-800 leading-relaxed">{analysisError}</p>
                  </div>
                </div>
                {imagePreview && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleAnalyze}
                      disabled={isLoading}
                      className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Thử lại</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Structured Extraction Output (Separated Problem Stem, Pedagogical Notes, Solution Steps & Metadata) */}
            {extracted && !analysisError && (
              <div className="p-4 bg-[#F8F9FD] border border-indigo-200 rounded-2xl space-y-4">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#0F172A] flex items-center gap-1.5 text-sm">
                    <CheckCircle2 className="w-4 h-4 text-[#059669]" />
                    <span>Kết quả bóc tách bài toán (Có thể chỉnh sửa trước khi thêm)</span>
                  </span>
                  <StatusBadge variant="success">Đã tách đề & lời giải</StatusBadge>
                </div>

                {/* 1. Editable Problem Stem */}
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    1. Đề bài nhận diện (Chỉ phần câu hỏi đưa vào đề):
                  </label>
                  <textarea
                    rows={3}
                    value={editableStem}
                    onChange={(e) => setEditableStem(e.target.value)}
                    className="w-full p-3 bg-white border border-slate-300 rounded-xl text-xs sm:text-sm text-[#0F172A] focus:outline-none focus:border-[#6155EE]"
                  />
                </div>

                {/* 2. Separated Pedagogical Notes (Read-only reference, not inserted into exam stem) */}
                {extracted.pedagogicalNotes && (
                  <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-xl space-y-1">
                    <span className="font-bold text-[#6155EE] block text-[11px] uppercase tracking-wider">
                      2. Nhận xét sư phạm (Không chèn vào đề học sinh):
                    </span>
                    <p className="text-slate-700 leading-relaxed">{extracted.pedagogicalNotes}</p>
                  </div>
                )}

                {/* 3. Editable Solution & Final Answer (Inserted into Grading Guide) */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="font-bold text-slate-700 block mb-1">
                      3. Các bước giải chi tiết (Đưa vào Hướng dẫn chấm):
                    </label>
                    <textarea
                      rows={3}
                      value={editableSolution}
                      onChange={(e) => setEditableSolution(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-xs text-[#0F172A]"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Đáp số:</label>
                    <input
                      type="text"
                      value={editableAnswer}
                      onChange={(e) => setEditableAnswer(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-emerald-700"
                    />
                  </div>
                </div>

                {/* 4. Classification Metadata Selectors */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200/80">
                  <div>
                    <label className="font-semibold text-slate-600 block mb-1">Bài học (Tiến độ)</label>
                    <select
                      value={editableLessonId}
                      onChange={(e) => {
                        const lId = Number(e.target.value);
                        const lObj = GRADE_4_LESSONS.find((l) => l.id === lId);
                        setEditableLessonId(lId);
                        if (lObj?.topic) setEditableTopic(lObj.topic);
                      }}
                      className="w-full p-2 bg-white border border-slate-300 rounded-xl text-xs"
                    >
                      {GRADE_4_LESSONS.map((l) => (
                        <option key={l.id} value={l.id}>
                          Bài {l.id}: {l.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-600 block mb-1">Mức độ</label>
                    <select
                      value={editableLevel}
                      onChange={(e) => setEditableLevel(Number(e.target.value) as QuestionLevel)}
                      className="w-full p-2 bg-white border border-slate-300 rounded-xl text-xs"
                    >
                      <option value={1}>Mức 1 (Nhận biết)</option>
                      <option value={2}>Mức 2 (Kết nối)</option>
                      <option value={3}>Mức 3 (Vận dụng)</option>
                    </select>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-600 block mb-1">Hình thức</label>
                    <select
                      value={editableType}
                      onChange={(e) => setEditableType(e.target.value as QuestionType)}
                      className="w-full p-2 bg-white border border-slate-300 rounded-xl text-xs"
                    >
                      <option value="essay">Tự luận</option>
                      <option value="mcq">Trắc nghiệm</option>
                    </select>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-600 block mb-1">Điểm số</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0.25"
                      max="5"
                      value={editableScore}
                      onChange={(e) => setEditableScore(parseFloat(e.target.value) || 1.0)}
                      className="w-full p-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-[#6155EE]"
                    />
                  </div>
                </div>

                {activeExam ? (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      disabled={!editableStem.trim()}
                      onClick={handleAddExtractedAsQuestion}
                      className="px-4 py-2.5 bg-[#059669] hover:bg-emerald-700 disabled:bg-slate-300 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-xs btn-interactive"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Thêm vào đề kiểm tra hiện tại</span>
                    </button>
                  </div>
                ) : (
                  <p className="text-amber-700 font-medium text-[11px]">
                    Thầy/Cô vui lòng tạo hoặc mở một đề kiểm tra trước khi thêm câu hỏi này vào đề.
                  </p>
                )}
              </div>
            )}

            {/* Section 2: Future Illustration Generation Notice */}
            <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-violet-100 text-[#7C3AED] flex items-center justify-center shrink-0">
                  <Wand2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-slate-800 text-xs">
                    Tạo hình minh họa cho câu hỏi Toán 4
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    Tự động vẽ hình học, biểu đồ cột và sơ đồ đoạn thẳng cho câu hỏi trong đề
                  </p>
                </div>
              </div>
              <StatusBadge variant="violet" className="shrink-0">
                Sắp ra mắt
              </StatusBadge>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
