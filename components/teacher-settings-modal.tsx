'use client';

import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Settings,
  X,
  Save,
  User,
  Palette,
  Sliders,
  Bot,
  Shield,
  Database,
  Plus,
  Trash2,
  BookmarkCheck,
  Lock,
  Download,
  Upload,
  RotateCcw
} from 'lucide-react';
import { useAuth, normalizeTeacherGender, resolveTeacherTitle } from '@/lib/auth-context';
import { useExam } from '@/lib/exam-context';
import { SavedExamTemplate, TeacherGender, MathExam, TeacherProfile } from '@/lib/types';
import { GeminiConnectCard } from './gemini-connect-card';
import { useToast } from './ui-shared';
import { createAccountBackup, parseAccountBackup, makeRestoredExam, restoreBackupBank, type AccountBackup } from '@/lib/account-backup';
import { inspectAccountLocalStorage } from '@/lib/account-local-store';
import { normalizePresentation, fontCssFamily, SYSTEM_FONTS, DOCUMENT_FONTS, type SystemFont, type DocumentFont } from '@/lib/presentation-preferences';

interface TeacherSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function TeacherSettingsModal({
  isOpen,
  onClose
}: TeacherSettingsModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <TeacherSettingsDialogContent onClose={onClose} />
      )}
    </AnimatePresence>
  );
}

function TeacherSettingsDialogContent({
  onClose
}: {
  onClose: () => void;
}) {
  const { teacherProfile, updateProfile, user, isGoogleAuthenticated } = useAuth();
  const { allExams, currentExam, saveExam } = useExam();
  const { showToast } = useToast();

  const backupFileInputRef = React.useRef<HTMLInputElement>(null);
  const [backupPreview, setBackupPreview] = useState<{fileName:string; data:AccountBackup; restoreSettings:boolean; strategy:'copy'|'skip_existing'} | null>(null);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isImportingBackup, setIsImportingBackup] = useState(false);
  const [localCacheSummary, setLocalCacheSummary] = useState<{
    keysCount: number;
    approxKb: number;
    pendingSyncCount: number;
  }>({ keysCount: 0, approxKb: 0, pendingSyncCount: 0 });

  // Active Tab State
  const [activeTab, setActiveTab] = useState<'appearance' | 'exam_config' | 'ai_options' | 'security' | 'backup'>('appearance');

  // Profile State
  const [displayName, setDisplayName] = useState(teacherProfile?.displayName || '');
  const [gender, setGender] = useState<TeacherGender>(() =>
    normalizeTeacherGender(teacherProfile?.gender)
  );
  const derivedHonorific = resolveTeacherTitle(gender);
  const [schoolName, setSchoolName] = useState(
    teacherProfile?.schoolName || 'Trường Tiểu học'
  );
  const [className, setClassName] = useState(teacherProfile?.className || '4A');
  const [schoolYear, setSchoolYear] = useState(
    teacherProfile?.schoolYear || '2026 - 2027'
  );
  const [taughtUpToLessonId, setTaughtUpToLessonId] = useState<number>(
    teacherProfile?.taughtUpToLessonId || currentExam?.config?.endLessonId || 17
  );

  // The same normalized settings are used by preview, storage and all exports.
  const presentation = normalizePresentation(teacherProfile);
  const [themeMode, setThemeMode] = useState(presentation.themeMode);
  const [systemFont, setSystemFont] = useState<SystemFont>(presentation.systemFont);
  const [systemFontSize, setSystemFontSize] = useState(presentation.systemFontSize);
  const [examFont, setExamFont] = useState<DocumentFont>(presentation.examFont);
  const [examFontSize, setExamFontSize] = useState(presentation.examFontSize);

  // Exam Generation Settings State
  const [defaultDuration, setDefaultDuration] = useState(
    currentExam?.config?.durationMinutes || teacherProfile?.defaultDuration || 40
  );
  const [tplFormat, setTplFormat] = useState<'mcq_and_essay' | 'mcq_only' | 'essay_only'>(
    currentExam?.config?.format || 'mcq_and_essay'
  );
  const [tplMcqCount, setTplMcqCount] = useState<number>(
    typeof currentExam?.config?.mcqCount === 'number' ? currentExam.config.mcqCount : 6
  );
  const [tplEssayCount, setTplEssayCount] = useState<number>(
    typeof currentExam?.config?.essayCount === 'number' ? currentExam.config.essayCount : 4
  );
  const [tplTotalPoints, setTplTotalPoints] = useState<number>(
    currentExam?.config?.totalPoints || 10
  );
  const [tplLevel1, setTplLevel1] = useState<number>(
    currentExam?.config?.levelDistribution?.level1 ?? 40
  );
  const [tplLevel2, setTplLevel2] = useState<number>(
    currentExam?.config?.levelDistribution?.level2 ?? 40
  );
  const [tplLevel3, setTplLevel3] = useState<number>(
    currentExam?.config?.levelDistribution?.level3 ?? 20
  );

  const [savedTemplates, setSavedTemplates] = useState<SavedExamTemplate[]>(
    teacherProfile?.savedTemplates || [
      {
        id: 'tpl-mid-hk1',
        name: 'Mẫu Giữa HK1 (10 câu • 40 phút)',
        examType: 'mid_term',
        semester: 'HK1',
        durationMinutes: 40,
        totalPoints: 10,
        format: 'mcq_and_essay',
        mcqCount: 6,
        essayCount: 4,
        startLessonId: 1,
        endLessonId: 17,
        levelDistribution: { level1: 40, level2: 40, level3: 20 }
      }
    ]
  );
  const [newTplName, setNewTplName] = useState('');

  // AI Assistant Options State
  const [pedagogicalTone, setPedagogicalTone] = useState<'academic' | 'friendly'>(
    teacherProfile?.aiTone || currentExam?.config?.aiTone || 'friendly'
  );

  const [isSaving, setIsSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  const handleAddTemplate = () => {
    const trimmed = newTplName.trim();
    if (!trimmed) {
      showToast({
        type: 'warning',
        title: 'Vui lòng nhập tên mẫu đề trước khi lưu.'
      });
      return;
    }
    const effectiveMcq =
      tplFormat === 'essay_only' ? 0 : Math.max(0, Math.round(Number(tplMcqCount) || 0));
    const effectiveEssay =
      tplFormat === 'mcq_only' ? 0 : Math.max(0, Math.round(Number(tplEssayCount) || 0));
    if (effectiveMcq + effectiveEssay <= 0) {
      showToast({
        type: 'warning',
        title: 'Tổng số câu hỏi của mẫu đề phải lớn hơn 0.'
      });
      return;
    }
    const sumLevel = (Number(tplLevel1) || 0) + (Number(tplLevel2) || 0) + (Number(tplLevel3) || 0);
    const normL1 = sumLevel > 0 ? Math.round(((Number(tplLevel1) || 0) / sumLevel) * 100) : 40;
    const normL2 = sumLevel > 0 ? Math.round(((Number(tplLevel2) || 0) / sumLevel) * 100) : 40;
    const normL3 = Math.max(0, 100 - normL1 - normL2);

    const activeTypes = currentExam?.questions?.length
      ? Array.from(new Set(currentExam.questions.map((q) => q.type)))
      : effectiveMcq > 0 && effectiveEssay > 0
        ? (['mcq', 'essay'] as const)
        : effectiveMcq > 0
          ? (['mcq'] as const)
          : (['essay'] as const);

    const newTpl: SavedExamTemplate = {
      id: `tpl-${Date.now().toString(36)}`,
      name: trimmed,
      examType:
        currentExam?.config?.examType ||
        (taughtUpToLessonId <= 17 || (taughtUpToLessonId > 37 && taughtUpToLessonId <= 59)
          ? 'mid_term'
          : 'final_term'),
      semester:
        currentExam?.config?.semester || (taughtUpToLessonId <= 37 ? 'HK1' : 'HK2'),
      durationMinutes: defaultDuration,
      totalPoints: Number(tplTotalPoints) || 10,
      format: tplFormat,
      mcqCount: effectiveMcq,
      essayCount: effectiveEssay,
      questionTypes: [...activeTypes],
      startLessonId: currentExam?.config?.startLessonId || 1,
      endLessonId: taughtUpToLessonId,
      levelDistribution: { level1: normL1, level2: normL2, level3: normL3 }
    };
    setSavedTemplates((prev) => [newTpl, ...prev]);
    setNewTplName('');
    showToast({
      type: 'success',
      title: `Đã lưu mẫu "${trimmed}" (${effectiveMcq + effectiveEssay} câu • ${newTpl.totalPoints} điểm)`
    });
  };

  const handleDeleteTemplate = (id: string) => {
    setSavedTemplates((prev) => prev.filter((t) => t.id !== id));
  };

  const refreshLocalCacheSummary = React.useCallback(async () => {
    if (!user?.uid) return;
    try { setLocalCacheSummary(await inspectAccountLocalStorage(user.uid)); } catch { /* keep last successful measurement */ }
  }, [user?.uid]);
  useEffect(() => { void refreshLocalCacheSummary(); }, [refreshLocalCacheSummary, allExams]);

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file || !user?.uid) return;
    try {
      const data = parseAccountBackup(await file.text(), user.uid);
      setBackupPreview({fileName:file.name,data,restoreSettings:true,strategy:'copy'});
    } catch (error) {
      showToast({type:'error',title:'Không thể đọc tệp sao lưu',description:error instanceof Error?error.message:'Tệp không hợp lệ.'});
    }
  };

  const handleConfirmImportBackup = async () => {
    if (!backupPreview || !user?.uid) return;
    const uid=user.uid;
    setIsImportingBackup(true);
    let importedCount=0;
    try {
      const {data,strategy,restoreSettings}=backupPreview;
      // Copies cannot overwrite documents that have not yet been downloaded.
      const existingIds = new Set(allExams.map(ex=>ex.id));
      for (const exam of data.exams) {
        if(strategy==='skip_existing'&&existingIds.has(exam.id)) continue;
        const id = `exam-imp-${crypto.randomUUID()}`;
        await saveExam(makeRestoredExam(exam,uid,id,true),{skipSnapshot:true});
        importedCount++;
      }
      const bank = await restoreBackupBank(uid,data.personalQuestionBank);
      await updateProfile({...(restoreSettings?data.profile||{}:{}),personalQuestionBank:bank});
      showToast({type:'success',title:`Đã khôi phục ${importedCount} đề và dữ liệu cá nhân`,description:'Đề khôi phục là bản sao nháp, không ghi đè kho đề gốc. Dữ liệu đám mây được đồng bộ khi khả dụng.'});
      setBackupPreview(null); void refreshLocalCacheSummary();
      // Close to avoid saving stale form values over restored preferences.
      onClose();
    } catch (error) {
      showToast({type:'error',title:`Khôi phục chưa hoàn tất (${importedCount} đề đã lưu)`,description:error instanceof Error?error.message:'Hãy kiểm tra dữ liệu và thử lại.'});
    } finally { setIsImportingBackup(false); }
  };

  const handleExportDataBackup = async (includeCloud:boolean) => {
    if(!user?.uid||isBackingUp)return;
    setIsBackingUp(true);
    try {
      const data=await createAccountBackup(user.uid,teacherProfile,allExams,includeCloud);
      const blob=new Blob([JSON.stringify(data)],{type:'application/json'});
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download=`sao-luu-toan4-${data.scope}-${data.exportedAt.slice(0,10)}.json`;
      document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      showToast({type:data.scope==='account'?'success':'warning',title:data.scope==='account'?'Đã xuất bản sao lưu toàn tài khoản':data.scope==='device'?'Đã sao lưu dữ liệu thiết bị':'Đã sao lưu phần dữ liệu đọc được',description:data.issues.join(' ')||`${data.exams.length} đề, ${data.personalQuestionBank.length} câu hỏi cá nhân.`});
    } catch(error) {showToast({type:'error',title:'Không thể sao lưu',description:error instanceof Error?error.message:'Vui lòng thử lại.'});}
    finally {setIsBackingUp(false);}
  };

  const handleSave = async () => {
    if (!displayName.trim()) {
      setNameError('Vui lòng nhập họ và tên giáo viên.');
      return;
    }
    setNameError(null);
    setIsSaving(true);
    try {
      await updateProfile({
        displayName: displayName.trim(),
        honorific: derivedHonorific,
        gender,
        schoolName: schoolName.trim() || 'Trường Tiểu học',
        className: className.trim() || '4A',
        schoolYear: schoolYear.trim() || '2026 - 2027',
        aiTone: pedagogicalTone,
        taughtUpToLessonId,
        defaultDuration,
        savedTemplates,
        themeMode,
        systemFont,
        systemFontSize,
        examFont,
        examFontSize
      });
      showToast({
        type: 'success',
        title: 'Đã lưu cài đặt giáo viên thành công'
      });
      onClose();
    } catch(error) {
      showToast({type:'error',title:'Chưa lưu được cài đặt',description:error instanceof Error?error.message:'Vui lòng thử lại.'});
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 4 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 4 }}
        transition={{ duration: 0.15, ease: 'easeOut' }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl w-full settings-shell max-w-4xl max-h-[90vh] overflow-hidden shadow-xl flex flex-col text-xs"
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#6366F1] text-white flex items-center justify-center shadow-xs">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 id="settings-modal-title" className="text-sm font-bold text-slate-900">
                Cài đặt hệ thống & Cá nhân hóa
              </h3>
              <p className="text-[11px] text-slate-500">
                Quản lý thông tin giảng dạy, giao diện, phông chữ và mẫu đề
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ cài đặt"
            className="w-7 h-7 rounded-lg hover:bg-slate-200/60 flex items-center justify-center text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {/* TOP BLOCK: HỒ SƠ GIÁO VIÊN & THÔNG TIN GIẢNG DẠY (Always fully visible) */}
          <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-200 space-y-3">
            <div className="flex items-center gap-2 text-slate-900 font-bold text-xs">
              <User className="w-4 h-4 text-[#6366F1]" />
              <span>Hồ sơ giáo viên & Thông tin giảng dạy</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="font-semibold text-slate-700 block mb-1">
                  Họ và tên giáo viên <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    if (nameError) setNameError(null);
                  }}
                  placeholder="VD: Nguyễn Mai Lan"
                  className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                />
                {nameError && <p className="text-[11px] text-rose-600 mt-1">{nameError}</p>}
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Giới tính</label>
                <select
                  data-testid="settings-gender-select"
                  value={gender}
                  onChange={(e) => setGender(normalizeTeacherGender(e.target.value))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                >
                  <option value="Nam">Nam</option>
                  <option value="Nữ">Nữ</option>
                  <option value="Không chia sẻ">Không chia sẻ</option>
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Xưng hô: <strong className="text-slate-900">{derivedHonorific}</strong>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Trường tiểu học</label>
                <input
                  type="text"
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                  placeholder="VD: Trường Tiểu học Chu Văn An"
                  className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Lớp phụ trách</label>
                <input
                  type="text"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="VD: 4A"
                  className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Năm học</label>
                <input
                  type="text"
                  value={schoolYear}
                  onChange={(e) => setSchoolYear(e.target.value)}
                  placeholder="2026 - 2027"
                  className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* TAB BUTTONS BAR (Uniform, compact, no text truncation) */}
          <div className="settings-tablist grid grid-cols-2 lg:grid-cols-5 gap-2 p-2 bg-slate-100 rounded-xl border border-slate-200" role="group" aria-label="Nhóm cài đặt">
            <button
              type="button"
              onClick={() => setActiveTab('appearance')} aria-pressed={activeTab === 'appearance'}
              className={`settings-tab flex items-center justify-center gap-2 py-3 px-2 rounded-lg font-medium text-xs transition-all cursor-pointer ${
                activeTab === 'appearance'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Palette className="w-3.5 h-3.5 text-[#6366F1]" />
              <span>Giao diện & Phông chữ</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('exam_config')} aria-pressed={activeTab === 'exam_config'}
              className={`settings-tab flex items-center justify-center gap-2 py-3 px-2 rounded-lg font-medium text-xs transition-all cursor-pointer ${
                activeTab === 'exam_config'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 text-[#6366F1]" />
              <span>Thiết lập & Mẫu đề</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ai_options')} aria-pressed={activeTab === 'ai_options'}
              className={`settings-tab flex items-center justify-center gap-2 py-3 px-2 rounded-lg font-medium text-xs transition-all cursor-pointer ${
                activeTab === 'ai_options'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Bot className="w-3.5 h-3.5 text-[#6366F1]" />
              <span>Trợ lý AI</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('security')} aria-pressed={activeTab === 'security'}
              className={`settings-tab flex items-center justify-center gap-2 py-3 px-2 rounded-lg font-medium text-xs transition-all cursor-pointer ${
                activeTab === 'security'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Shield className="w-3.5 h-3.5 text-[#6366F1]" />
              <span>Bảo mật</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('backup')} aria-pressed={activeTab === 'backup'}
              className={`settings-tab flex items-center justify-center gap-2 py-3 px-2 rounded-lg font-medium text-xs transition-all cursor-pointer col-span-2 lg:col-span-1 ${
                activeTab === 'backup'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Database className="w-3.5 h-3.5 text-[#6366F1]" />
              <span>Sao lưu</span>
            </button>
          </div>

          {/* SHARED VIEW AREA FOR SELECTED TAB CONTENT */}
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.12 }}
            >
              {activeTab === 'appearance' && (
                <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                      <Palette className="w-4 h-4 text-[#6366F1]" />
                      <span>Giao diện hệ thống & Định dạng đề kiểm tra</span>
                    </span>
                  </div>

                  {/* Group 1: Giao diện hệ thống */}
                  <div className="p-3.5 bg-white rounded-xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800 text-xs">1. Giao diện hệ thống (System Interface)</span>
                      <button
                        type="button"
                        onClick={() => {
                          setThemeMode('system');
                          setSystemFont('Be Vietnam Pro');
                          setSystemFontSize(14);
                          showToast({ type: 'info', title: 'Đã khôi phục mặc định giao diện hệ thống' });
                        }}
                        className="text-[11px] text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Mặc định</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Chế độ hiển thị</label>
                        <select
                          value={themeMode}
                          onChange={(e) => setThemeMode(e.target.value as 'light' | 'dark' | 'system')}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-[#6366F1]"
                        >
                          <option value="system">Theo thiết bị (System)</option>
                          <option value="light">Sáng (Light Mode)</option>
                          <option value="dark">Tối (Dark Mode)</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Phông chữ hệ thống</label>
                        <select
                          value={systemFont}
                          onChange={(e) => setSystemFont(e.target.value as SystemFont)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-[#6366F1]"
                        >
                          {SYSTEM_FONTS.map(font=><option key={font} value={font}>{font}</option>)}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Cỡ chữ hệ thống ({systemFontSize}px)</label>
                        <input
                          type="range"
                          min={12}
                          max={20}
                          step={1}
                          value={systemFontSize}
                          onChange={(e) => setSystemFontSize(Number(e.target.value))}
                          className="w-full accent-[#6366F1] mt-2 cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="settings-preview rounded-xl border border-slate-200 p-4" style={{fontFamily:fontCssFamily(systemFont),fontSize:`${systemFontSize}px`,background:themeMode==='dark'||(themeMode==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'#172033':'#ffffff',color:themeMode==='dark'||(themeMode==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'#e2e8f0':'#0f172a'}}><strong>Xem trước giao diện</strong><p className="mt-2">Chào Thầy/Cô! Tôi có thể hỗ trợ tạo đề kiểm tra Toán lớp 4.</p><span className="inline-block mt-2 rounded-lg px-3 py-1.5 bg-[#6366F1] text-white">Tạo đề mới</span></div>
                  {/* Group 2: Định dạng đề kiểm tra */}
                  <div className="p-3.5 bg-white rounded-xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800 text-xs">2. Định dạng đề kiểm tra (Exam Format)</span>
                      <button
                        type="button"
                        onClick={() => {
                          setExamFont('Times New Roman');
                          setExamFontSize(13);
                          showToast({ type: 'info', title: 'Đã khôi phục định dạng đề mặc định (Times New Roman 13pt)' });
                        }}
                        className="text-[11px] text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Mặc định (Times New Roman 13pt)</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Phông chữ đề kiểm tra</label>
                        <select
                          value={examFont}
                          onChange={(e) => setExamFont(e.target.value as DocumentFont)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-[#6366F1]"
                        >
                          {DOCUMENT_FONTS.map(font=><option key={font} value={font}>{font}</option>)}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Cỡ chữ đề kiểm tra ({examFontSize}pt)</label>
                        <select
                          value={examFontSize}
                          onChange={(e) => setExamFontSize(Number(e.target.value))}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-[#6366F1]"
                        >
                          <option value={11}>11 pt</option>
                          <option value={12}>12 pt</option>
                          <option value={13}>13 pt (Tiêu chuẩn)</option>
                          <option value={14}>14 pt</option>
                          <option value={15}>15 pt</option>
                          <option value={16}>16 pt</option>
                        </select>
                      </div>
                    </div>

                    {examFont==='Times New Roman' && <p className="text-xs text-slate-600 leading-relaxed">Word và bản in dùng Times New Roman nếu thiết bị có phông. PDF trực tiếp cần phông Times New Roman được cấp phép; khi chưa có, hệ thống sẽ hỏi Thầy/Cô có đồng ý sử dụng Roboto thay thế hay không. Có thể In / Lưu PDF trên thiết bị có Times New Roman. Xem trước có phông serif dự phòng.</p>}
                    {/* Live Preview Box */}
                    <div className="mt-2.5 p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                      <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Xem trước định dạng đề</span>
                      <div
                        className="document-paper p-3 bg-white rounded-lg border border-slate-200 text-slate-900"
                        style={{ fontFamily: fontCssFamily(examFont), fontSize: `${examFontSize}pt`, lineHeight: 1.5 }}
                      >
                        <div className="text-center font-bold">TRƯỜNG TIỂU HỌC CHU VĂN AN</div>
                        <div className="text-center font-bold">KIỂM TRA ĐỊNH KÌ - MÔN TOÁN LỚP 4</div>
                        <p className="mt-2">Bài 1: Tính giá trị của biểu thức: 4562 + 1234 × 2 = ?</p>
                        <p>Bài 2: Một hình chữ nhật có chiều dài 24cm, chiều rộng bằng <span>1/3</span> chiều dài. Tính diện tích.</p>
                      </div>
                      <p className="text-[10px] text-slate-500 italic">
                        Lưu ý: Chế độ tối áp dụng cho giao diện phần mềm, nhưng bản in và xuất tệp đề kiểm tra luôn giữ nền trắng tinh khiết chuẩn sư phạm.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'exam_config' && (
                <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200 space-y-3">
                  <div className="flex items-center gap-2 text-slate-900 font-bold text-xs">
                    <Sliders className="w-4 h-4 text-[#6366F1]" />
                    <span>Thiết lập tạo đề & Mẫu cấu hình đề</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="font-semibold text-slate-700 block mb-1">Thời lượng làm bài</label>
                      <select
                        value={defaultDuration}
                        onChange={(e) => setDefaultDuration(Number(e.target.value))}
                        className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                      >
                        <option value={35}>35 phút</option>
                        <option value={40}>40 phút (Chuẩn TT 27)</option>
                        <option value={45}>45 phút</option>
                      </select>
                    </div>

                    <div>
                      <label className="font-semibold text-slate-700 block mb-1">Hình thức đề</label>
                      <select
                        value={tplFormat}
                        onChange={(e) =>
                          setTplFormat(e.target.value as 'mcq_and_essay' | 'mcq_only' | 'essay_only')
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                      >
                        <option value="mcq_and_essay">Trắc nghiệm + Tự luận</option>
                        <option value="mcq_only">Chỉ Trắc nghiệm</option>
                        <option value="essay_only">Chỉ Tự luận</option>
                      </select>
                    </div>

                    <div>
                      <label className="font-semibold text-slate-700 block mb-1">Đã học đến bài (1–73)</label>
                      <input
                        type="number"
                        min={1}
                        max={73}
                        value={taughtUpToLessonId}
                        onChange={(e) =>
                          setTaughtUpToLessonId(Math.min(73, Math.max(1, Number(e.target.value) || 1)))
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Mẫu đề đã lưu */}
                  <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 flex items-center gap-1.5 text-xs">
                        <BookmarkCheck className="w-3.5 h-3.5 text-[#6366F1]" />
                        <span>Mẫu đề cá nhân ({savedTemplates.length})</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newTplName}
                        onChange={(e) => setNewTplName(e.target.value)}
                        placeholder="Tên mẫu mới (VD: Mẫu kiểm tra 10 câu)..."
                        className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:border-[#6366F1]"
                      />
                      <button
                        type="button"
                        data-testid="save-template-btn"
                        onClick={handleAddTemplate}
                        className="px-3 py-1.5 bg-[#6366F1] hover:bg-[#4F46E5] text-white font-semibold rounded-xl text-xs flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Lưu mẫu</span>
                      </button>
                    </div>

                    {savedTemplates.length > 0 && (
                      <div className="space-y-1.5 max-h-28 overflow-y-auto">
                        {savedTemplates.map((tpl) => (
                          <div
                            key={tpl.id}
                            className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                          >
                            <div>
                              <span className="font-semibold text-slate-900">{tpl.name}</span>
                              <span className="text-[10px] text-slate-500 block">
                                {tpl.mcqCount} TN + {tpl.essayCount} TL ({tpl.totalPoints || 10}đ) • Bài {tpl.startLessonId}–{tpl.endLessonId}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteTemplate(tpl.id)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'ai_options' && (
                <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200 space-y-3">
                  <div className="flex items-center gap-2 text-slate-900 font-bold text-xs">
                    <Bot className="w-4 h-4 text-[#6366F1]" />
                    <span>Tùy chọn trợ lý AI & Khóa API cá nhân</span>
                  </div>

                  {isGoogleAuthenticated ? <GeminiConnectCard variant="settings" /> : <p className="text-xs text-slate-600">Vui lòng đăng nhập Google để kết nối Gemini và đồng bộ dữ liệu.</p>}

                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Giọng văn phản hồi của Trợ lý AI
                    </label>
                    <select
                      data-testid="settings-ai-tone-select"
                      value={pedagogicalTone}
                      onChange={(e) => setPedagogicalTone(e.target.value as 'academic' | 'friendly')}
                      className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-[#6366F1] rounded-xl text-xs font-medium text-slate-900 focus:outline-none"
                    >
                      <option value="academic">
                        Chuẩn sư phạm tiểu học, trung lập, hành chính (Theo văn bản Bộ GD&ĐT)
                      </option>
                      <option value="friendly">
                        Thân thiện, ấm áp, gợi mở và đồng hành cùng giáo viên
                      </option>
                    </select>
                  </div>
                </div>
              )}

              {activeTab === 'security' && (
                <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200 space-y-2.5">
                  <div className="flex items-center gap-2 text-slate-900 font-bold text-xs">
                    <Lock className="w-4 h-4 text-[#6366F1]" />
                    <span>Quyền riêng tư & Bảo mật đám mây</span>
                  </div>
                  <div className="space-y-3 leading-relaxed text-slate-700">
                    <p><strong>Thông báo quyền riêng tư.</strong> Ứng dụng cần đăng nhập Google để xác định tài khoản và phân quyền truy cập. Thông tin nhận từ đăng nhập gồm mã tài khoản, email và tên hiển thị; thông tin giảng dạy do Thầy/Cô cung cấp được dùng để định dạng đề và lưu tùy chọn.</p>
                    <p><strong>Dữ liệu nghiệp vụ.</strong> Đề, ma trận, hội thoại, mẫu đề, câu hỏi cá nhân, hình ảnh và thiết lập được lưu theo tài khoản trong thiết bị và Firestore khi kết nối khả dụng. Dữ liệu chưa đồng bộ có thể chỉ tồn tại trên trình duyệt này.</p>
                    <p><strong>Dịch vụ AI.</strong> Khi sử dụng chức năng Gemini, nội dung yêu cầu và dữ liệu cần thiết để xử lý yêu cầu có thể được gửi tới dịch vụ Gemini. Không nhập thông tin nhận dạng học sinh hoặc nội dung bí mật không cần thiết. Khóa cá nhân được quản lý qua máy chủ; tệp sao lưu không chứa khóa hay mã đăng nhập.</p>
                    <p><strong>Quản lý dữ liệu.</strong> Thầy/Cô có thể chỉnh sửa hồ sơ, xóa đề, ngắt kết nối Gemini, xuất sao lưu và lựa chọn chia sẻ tài liệu. Việc xóa hoặc đăng xuất không mặc nhiên xóa bản sao trên thiết bị khác, dữ liệu đã chia sẻ hoặc bản sao lưu. Dữ liệu chưa đồng bộ được giữ lại theo tài khoản để tránh mất đề.</p>
                    <p><strong>Bảo mật và giới hạn.</strong> Ứng dụng sử dụng xác thực Google, phân quyền theo UID và truyền dữ liệu qua dịch vụ đã cấu hình. Không lưu bản sao lưu trên thiết bị dùng chung. Khi mất hạn mức hoặc kết nối, dữ liệu đám mây chưa tải có thể chưa truy cập được. Không có cơ chế nào bảo đảm an toàn tuyệt đối.</p>
                    <p><strong>Yêu cầu về dữ liệu.</strong> Liên hệ đơn vị quản lý triển khai ứng dụng để yêu cầu hỗ trợ truy cập, chỉnh sửa hoặc xóa dữ liệu ngoài các chức năng có sẵn.</p>
                  </div>
                </div>
              )}

              {activeTab === 'backup' && (
                <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200 space-y-3">
                  <div className="flex items-center gap-2 text-slate-900 font-bold text-xs">
                    <Database className="w-4 h-4 text-[#6366F1]" />
                    <span>Dữ liệu của tôi & Sao lưu / Khôi phục</span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200 text-center">
                      <span className="text-lg font-bold text-[#6366F1]">{allExams.length}</span>
                      <span className="text-[11px] text-slate-600 block">Đề đã tải</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200 text-center">
                      <span className="text-lg font-bold text-slate-800">{savedTemplates.length}</span>
                      <span className="text-[11px] text-slate-600 block">Mẫu đề</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200 text-center">
                      <span className="text-lg font-bold text-slate-800">{localCacheSummary.pendingSyncCount}</span>
                      <span className="text-[11px] text-slate-600 block">Chờ đồng bộ</span>
                    </div>
                  </div>

                  <p className="text-slate-600">Dữ liệu trên thiết bị: khoảng {localCacheSummary.approxKb.toLocaleString('vi-VN')} KB · {localCacheSummary.keysCount} mục lưu trữ (IndexedDB và localStorage).</p>
                  <p className="text-slate-600">Sao lưu toàn tài khoản đọc cả dữ liệu trên đám mây. Nếu không đọc đủ, tệp được đánh dấu sao lưu một phần.</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBackingUp || isImportingBackup}
                      data-testid="export-json-backup-btn"
                      onClick={()=>void handleExportDataBackup(true)}
                      className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl font-semibold text-xs flex items-center gap-1.5 transition-colors text-slate-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-[#6366F1]" />
                      <span>{isBackingUp ? "Đang sao lưu…" : "Sao lưu toàn tài khoản"}</span>
                    </button>

                    <button type="button" disabled={isBackingUp||isImportingBackup} onClick={()=>void handleExportDataBackup(false)} className="px-3 py-2 bg-white border border-slate-200 rounded-xl font-medium text-slate-700">Sao lưu thiết bị</button>
                    <input
                      ref={backupFileInputRef}
                      type="file"
                      accept="application/json,.json"
                      onChange={handleSelectBackupFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      data-testid="import-json-backup-btn"
                      onClick={() => backupFileInputRef.current?.click()}
                      className="px-3 py-2 bg-indigo-50/80 hover:bg-indigo-100 border border-indigo-200 rounded-xl font-semibold text-xs flex items-center gap-1.5 transition-colors text-[#6366F1] cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Nhập sao lưu (.json)</span>
                    </button>
                  </div>

                  {backupPreview && (
                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900 truncate">Tệp: {backupPreview.fileName}</span>
                        <button type="button" onClick={() => setBackupPreview(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">Hủy</button>
                      </div>
                      <p className="text-slate-600">{backupPreview.data.exams.length} đề · {backupPreview.data.personalQuestionBank.length} câu hỏi cá nhân · {backupPreview.data.scope==='account'?'Toàn tài khoản':'Dữ liệu một phần hoặc thiết bị'}</p>
                      {backupPreview.data.issues.length>0&&<p className="text-amber-700">{backupPreview.data.issues.join(' ')}</p>}
                      <label className="flex items-center gap-2"><input type="checkbox" checked={backupPreview.restoreSettings} onChange={e=>setBackupPreview({...backupPreview,restoreSettings:e.target.checked})}/> Khôi phục hồ sơ, mẫu đề và cài đặt cá nhân</label>
                      <label className="block">Xử lý đề đã có<select className="w-full mt-1 p-2 rounded-lg border border-slate-200 bg-white" value={backupPreview.strategy} onChange={e=>setBackupPreview({...backupPreview,strategy:e.target.value as 'copy'|'skip_existing'})}><option value="copy">Tạo bản sao, không ghi đè</option><option value="skip_existing">Bỏ qua mã đã tải, sao chép đề khác</option></select></label>
                      <button
                        type="button"
                        data-testid="confirm-import-backup-btn"
                        disabled={isImportingBackup}
                        onClick={handleConfirmImportBackup}
                        className="w-full py-2 rounded-xl bg-[#6366F1] hover:bg-[#4F46E5] text-white font-semibold text-xs cursor-pointer"
                      >
                        {isImportingBackup ? 'Đang khôi phục...' : 'Xác nhận khôi phục dữ liệu'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Footer */}
        <div className="p-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold text-xs hover:bg-slate-100 transition-colors cursor-pointer"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={handleSave}
            className="px-5 py-2 bg-[#6366F1] hover:bg-[#4F46E5] text-white rounded-xl font-semibold text-xs shadow-xs flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Đang lưu...' : 'Lưu toàn bộ cài đặt'}</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}
