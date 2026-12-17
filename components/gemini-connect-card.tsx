'use client';

import React, { useState } from 'react';
import {
  KeyRound,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Eye,
  EyeOff,
  Trash2,
  ShieldCheck,
  Sparkles,
  ExternalLink,
  Image as ImageIcon,
  Mic,
  Search,
  FileText,
  ScanEye,
  AlertTriangle
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { apiFetch } from '@/lib/api-url';
import { AIAvatar, useToast } from './ui-shared';

interface CapabilityProbeItem {
  status:
    | 'available'
    | 'invalid_key'
    | 'quota_exceeded'
    | 'billing_required'
    | 'model_unsupported'
    | 'not_tested'
    | 'error';
  message: string;
  fallbackNote?: string;
}

interface GeminiCapabilitiesMatrix {
  text: CapabilityProbeItem;
  vision: CapabilityProbeItem;
  imageGen: CapabilityProbeItem;
  embedding: CapabilityProbeItem;
  live: CapabilityProbeItem;
}

interface GeminiConnectCardProps {
  variant?: 'onboarding_modal' | 'settings';
  onConnected?: () => void;
  onSkipToStart?: () => void;
}

const STATUS_BADGE_MAP: Record<
  CapabilityProbeItem['status'],
  { label: string; cls: string }
> = {
  available: { label: 'Sẵn sàng', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  not_tested: { label: 'Chưa kiểm tra (tránh phát sinh phí)', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  quota_exceeded: { label: 'Hết hạn mức (dùng dự phòng)', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  billing_required: { label: 'Cần gói trả phí (dùng dự phòng)', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  model_unsupported: { label: 'Chưa hỗ trợ model', cls: 'bg-orange-100 text-orange-800 border-orange-200' },
  invalid_key: { label: 'API Key không hợp lệ', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  error: { label: 'Tạm thời lỗi', cls: 'bg-rose-100 text-rose-800 border-rose-200' }
};

export function GeminiConnectCard({
  variant = 'settings',
  onConnected,
  onSkipToStart
}: GeminiConnectCardProps) {
  const { getIdToken, geminiKeyStatus, refreshGeminiKeyStatus, updateProfile } = useAuth();
  const { showToast } = useToast();

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isTestingImage, setIsTestingImage] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showReplaceForm, setShowReplaceForm] = useState(false);
  const [capabilities, setCapabilities] = useState<GeminiCapabilitiesMatrix | null>(null);

  const handleVerifyAndSaveKey = async () => {
    const clean = apiKeyInput.trim();
    if (!clean) {
      setErrorMsg('Thầy/Cô vui lòng dán Gemini API Key trước khi kiểm tra.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setIsTesting(true);
    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Phiên đăng nhập Google đã hết hạn. Vui lòng đăng nhập lại.');
      }

      const res = await apiFetch('/api/teacher/gemini-key', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ apiKey: clean, testImageGen: false })
      });

      const data = await res.json().catch(() => ({}));
      if (data?.capabilities) {
        setCapabilities(data.capabilities as GeminiCapabilitiesMatrix);
      }
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Không thể xác thực Gemini API Key lúc này.');
      }

      setApiKeyInput('');
      setShowKeyInput(false);
      setShowReplaceForm(false);
      setSuccessMsg(data?.message || 'Đã xác thực và kết nối thành công Gemini AI.');

      await refreshGeminiKeyStatus();
      await updateProfile({
        hasCompletedGeminiConnect: true,
        onboardingChoice: 'connect_gemini'
      });

      showToast({
        type: 'success',
        title: 'Kết nối Gemini AI thành công',
        description: data?.maskedKey
          ? `Khóa cá nhân (${data.maskedKey}) đã được mã hóa an toàn theo tài khoản của Thầy/Cô.`
          : 'Khóa cá nhân đã được mã hóa an toàn trên máy chủ.'
      });

      if (onConnected) {
        onConnected();
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi kiểm tra API Key.');
    } finally {
      setIsTesting(false);
    }
  };

  const handleTestStoredKey = async (includeImageGen: boolean = false) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (includeImageGen) setIsTestingImage(true);
    else setIsTesting(true);
    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Phiên đăng nhập Google đã hết hạn.');
      }

      const res = await apiFetch('/api/teacher/gemini-key', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ action: 'test_stored', testImageGen: includeImageGen })
      });

      const data = await res.json().catch(() => ({}));
      if (data?.capabilities) {
        setCapabilities(data.capabilities as GeminiCapabilitiesMatrix);
      }
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'API Key hiện tại không hoạt động.');
      }

      setSuccessMsg(data?.message || 'Đã hoàn tất kiểm tra các dịch vụ Gemini AI.');
      await refreshGeminiKeyStatus();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể kiểm tra API Key.');
    } finally {
      setIsTesting(false);
      setIsTestingImage(false);
    }
  };

  const handleDeleteKey = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsDeleting(true);
    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Phiên đăng nhập Google đã hết hạn.');
      }

      const res = await apiFetch('/api/teacher/gemini-key', {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Chưa thể xóa API Key.');
      }

      setApiKeyInput('');
      setCapabilities(null);
      setShowReplaceForm(false);
      await refreshGeminiKeyStatus();
      showToast({
        type: 'info',
        title: 'Đã xóa Gemini API Key khỏi tài khoản',
        description: 'Hệ thống sẽ dùng kho câu hỏi nội bộ và sơ đồ SVG sẵn có cho đến khi Thầy/Cô kết nối key mới.'
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa API Key.');
    } finally {
      setIsDeleting(false);
    }
  };

  const isConnected = geminiKeyStatus.connected;
  const shouldShowInputForm = !isConnected || showReplaceForm || variant === 'onboarding_modal';

  const serviceRows: Array<{
    key: keyof GeminiCapabilitiesMatrix;
    label: string;
    icon: React.ReactNode;
  }> = [
    { key: 'text', label: 'AI Văn bản (tạo đề, kiểm định, gợi ý)', icon: <FileText className="w-3.5 h-3.5 text-indigo-600" /> },
    { key: 'vision', label: 'Phân tích ảnh & Tài liệu PDF', icon: <ScanEye className="w-3.5 h-3.5 text-blue-600" /> },
    { key: 'imageGen', label: 'Tạo hình minh họa AI', icon: <ImageIcon className="w-3.5 h-3.5 text-violet-600" /> },
    { key: 'embedding', label: 'Tìm kiếm ngữ nghĩa & chống trùng câu', icon: <Search className="w-3.5 h-3.5 text-emerald-600" /> },
    { key: 'live', label: 'Nhận giọng nói Toán học (Gemini Live)', icon: <Mic className="w-3.5 h-3.5 text-rose-600" /> }
  ];

  const content = (
    <div className="space-y-4">
      {variant === 'settings' && (
        <div
          className={`p-3.5 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
            isConnected
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-amber-50/80 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <KeyRound
              className={`w-4 h-4 shrink-0 ${
                isConnected ? 'text-emerald-600' : 'text-amber-600'
              }`}
            />
            <div className="min-w-0">
              <div className="font-bold text-xs flex items-center gap-2">
                <span>Kết nối Gemini AI</span>
                <span
                  data-testid="gemini-key-status-badge"
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    isConnected
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {isConnected ? 'Đã kết nối' : 'Chưa kết nối'}
                </span>
              </div>
              <p className="text-[11px] opacity-85 mt-0.5 font-mono">
                {isConnected
                  ? `API Key cá nhân: ${geminiKeyStatus.maskedKey || '••••••••'}${geminiKeyStatus.cachedDuringOutage ? ' · đang dùng bộ nhớ tạm' : ''}`
                  : 'Chưa lưu API Key cá nhân. Hệ thống đang dùng kho dữ liệu nội bộ và sơ đồ SVG.'}
              </p>
            </div>
          </div>

          {isConnected && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isTesting || isTestingImage}
                onClick={() => void handleTestStoredKey(false)}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-emerald-200 hover:bg-emerald-50 text-emerald-800 font-semibold text-[11px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isTesting ? 'animate-spin' : ''}`} />
                <span>Kiểm tra dịch vụ</span>
              </button>
              <button
                type="button"
                disabled={isTesting || isTestingImage}
                onClick={() => void handleTestStoredKey(true)}
                title="Chủ động gửi 1 yêu cầu thử kiểm tra quyền tạo ảnh AI (có thể tính phí theo gói API của Thầy/Cô)"
                className="px-2.5 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-800 font-semibold text-[11px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <ImageIcon className={`w-3 h-3 ${isTestingImage ? 'animate-pulse' : ''}`} />
                <span>{isTestingImage ? 'Đang thử tạo ảnh...' : 'Thử tạo ảnh'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowReplaceForm((v) => !v);
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-[11px] cursor-pointer"
              >
                {showReplaceForm ? 'Hủy đổi' : 'Đổi key'}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleDeleteKey()}
                className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-semibold text-[11px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3 h-3" />
                <span>Xóa key</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Bảng kết quả kiểm tra chi tiết từng dịch vụ */}
      {capabilities && (
        <div
          data-testid="gemini-capabilities-matrix"
          className="rounded-2xl border border-indigo-100 bg-white p-3.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800">
              Trạng thái từng dịch vụ Gemini AI
            </span>
            <span className="text-[10px] text-slate-500">
              Khi 1 dịch vụ hết hạn mức, chỉ dịch vụ đó chuyển sang dự phòng
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {serviceRows.map((row) => {
              const info = capabilities[row.key];
              const badge = STATUS_BADGE_MAP[info.status] || STATUS_BADGE_MAP.error;
              return (
                <div key={row.key} className="py-2 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                      {row.icon}
                      <span>{row.label}</span>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 pl-5">{info.message}</p>
                  {info.fallbackNote && (
                    <p className="text-[10.5px] text-amber-800 bg-amber-50/70 rounded-lg px-2 py-1 ml-5 flex items-start gap-1.5">
                      <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                      <span>{info.fallbackNote}</span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {shouldShowInputForm && (
        <div className="space-y-3.5">
          <div>
            <label
              htmlFor="teacher-gemini-api-key-input"
              className="font-bold text-slate-800 text-xs block mb-1.5"
            >
              Gemini API Key
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  id="teacher-gemini-api-key-input"
                  data-testid="gemini-api-key-input"
                  type={showKeyInput ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => {
                    setApiKeyInput(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleVerifyAndSaveKey();
                    }
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Dán Gemini API Key của Thầy/Cô (bắt đầu bằng AIza...)..."
                  className="w-full pl-3.5 pr-9 py-2.5 bg-slate-50 border border-indigo-200 focus:border-[#6366F1] focus:bg-white rounded-xl text-xs font-mono text-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKeyInput((v) => !v)}
                  aria-label={showKeyInput ? 'Ẩn API Key' : 'Hiện API Key'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showKeyInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="button"
                data-testid="verify-gemini-key-btn"
                disabled={isTesting}
                onClick={() => void handleVerifyAndSaveKey()}
                className="px-4 py-2.5 bg-gradient-to-r from-[#6366F1] to-[#3B82F6] hover:from-[#4F46E5] hover:to-[#2563EB] disabled:opacity-60 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm shrink-0 cursor-pointer"
              >
                {isTesting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang kiểm tra...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Kiểm tra & Lưu</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="p-3.5 rounded-2xl bg-[#F8FAFF] border border-indigo-100 space-y-2 text-[11px] text-slate-700">
            <div className="font-bold text-indigo-900 flex items-center justify-between gap-2">
              <span>Hướng dẫn lấy Gemini API Key (3 bước):</span>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 font-semibold underline"
              >
                <span>Mở Google AI Studio</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <ol className="list-decimal list-inside space-y-1 text-slate-600 leading-relaxed">
              <li>
                Truy cập <strong>Google AI Studio</strong> bằng tài khoản Google của Thầy/Cô.
              </li>
              <li>
                Chọn mục <strong>Get API key</strong> ở thanh bên trái.
              </li>
              <li>
                Nhấn <strong>Create API key</strong>, sao chép mã khóa và dán vào ô phía trên.
              </li>
            </ol>
            <div className="pt-1.5 border-t border-indigo-100/80 text-slate-500 flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
              <span>
                <strong>Bảo mật & Minh bạch chi phí:</strong> Khóa được mã hóa trên máy chủ theo tài khoản Google và không lưu ở trình duyệt. Hệ thống không tự chạy lệnh thử tạo ảnh trả phí nếu Thầy/Cô chưa bấm nút <em>Thử tạo ảnh</em>.
              </span>
            </div>
          </div>

          {onSkipToStart && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={onSkipToStart}
                className="text-xs font-semibold text-slate-500 hover:text-indigo-700 underline cursor-pointer"
              >
                Bỏ qua lúc này, dùng kho dữ liệu nội bộ ngay →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (variant === 'settings') {
    return content;
  }

  return (
    <div
      data-testid="gemini-connect-onboarding-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/45 backdrop-blur-sm"
    >
      <div className="w-full max-w-xl bg-gradient-to-b from-white to-[#F8FAFF] rounded-[24px] border border-indigo-100 shadow-[0_20px_50px_-12px_rgba(99,102,241,0.25)] overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#6366F1] via-[#3B82F6] to-[#10B981]" />
        <div className="px-5 py-4 border-b border-indigo-50 bg-white flex items-center gap-3">
          <AIAvatar size="sm" />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-extrabold text-slate-900">Kết nối Gemini AI</h2>
              <span className="text-[11px] bg-indigo-50 text-indigo-700 font-semibold px-2 py-0.5 rounded-full border border-indigo-100">
                Tùy chọn nâng cao
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Kiểm tra riêng từng dịch vụ AI văn bản, phân tích ảnh, tạo ảnh, tìm kiếm ngữ nghĩa và giọng nói.
            </p>
          </div>
        </div>
        <div className="p-5 sm:p-6 max-h-[78vh] overflow-y-auto">{content}</div>
      </div>
    </div>
  );
}
