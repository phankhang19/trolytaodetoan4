'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { apiFetch } from '@/lib/api-url';

export type VoiceAssistantStatus = 'idle' | 'recording' | 'transcribing' | 'error';

interface UseVoiceAssistantOptions {
  contextHint?: string;
  onTranscriptReady: (text: string) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results?: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

/**
 * Item 7: Hook trợ lý giọng nói sử dụng Gemini Live Audio (/api/gemini/live)
 * ưu tiên ghi âm thật qua MediaRecorder + chuẩn hóa thuật ngữ Toán lớp 4,
 * tự động dự phòng sang Web SpeechRecognition khi chưa kết nối API Key hoặc hết hạn mức.
 */
export function useVoiceAssistant({
  contextHint,
  onTranscriptReady
}: UseVoiceAssistantOptions) {
  const { getIdToken, geminiKeyStatus } = useAuth();
  const [status, setStatus] = useState<VoiceAssistantStatus>('idle');
  const [statusLabel, setStatusLabel] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [engineMode, setEngineMode] = useState<'gemini_live' | 'browser_speech'>('gemini_live');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);

  const stopTracks = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  const startBrowserFallback = useCallback(() => {
    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRecCtor) {
      setStatus('error');
      setErrorMessage('Trình duyệt hiện tại chưa hỗ trợ micro ghi âm.');
      return;
    }

    try {
      const rec = new SpeechRecCtor();
      rec.lang = 'vi-VN';
      rec.interimResults = false;
      rec.continuous = false;
      speechRecRef.current = rec;
      setEngineMode('browser_speech');
      setStatus('recording');
      setStatusLabel('Đang nghe giọng nói tiếng Việt...');
      setErrorMessage(null);

      rec.onresult = async (ev: SpeechRecognitionEventLike) => {
        const raw = ev?.results?.[0]?.[0]?.transcript || '';
        if (!raw.trim()) return;
        setStatus('transcribing');
        setStatusLabel('Đang chuẩn hóa thuật ngữ Toán 4...');
        try {
          const token = await getIdToken();
          if (token) {
            const resp = await apiFetch('/api/gemini/live', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
              },
              body: JSON.stringify({ fallbackTranscript: raw, contextHint })
            });
            const data = await resp.json().catch(() => ({}));
            onTranscriptReady(data?.transcript || raw);
          } else {
            onTranscriptReady(raw);
          }
        } catch {
          onTranscriptReady(raw);
        } finally {
          setStatus('idle');
          setStatusLabel('');
        }
      };

      rec.onerror = () => {
        setStatus('error');
        setStatusLabel('');
        setErrorMessage('Không nhận diện được giọng nói. Thầy/Cô có thể thử nói lại hoặc gõ trực tiếp.');
      };

      rec.onend = () => {
        speechRecRef.current = null;
        setStatus((prev) => (prev === 'recording' ? 'idle' : prev));
        setStatusLabel('');
      };

      rec.start();
    } catch {
      setStatus('error');
      setErrorMessage('Không thể khởi động micro trình duyệt.');
    }
  }, [contextHint, getIdToken, onTranscriptReady]);

  const stopRecording = useCallback(() => {
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
      setStatus('idle');
      setStatusLabel('');
      return;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        stopTracks();
        setStatus('idle');
      }
    } else {
      stopTracks();
      setStatus('idle');
      setStatusLabel('');
    }
  }, [stopTracks]);

  const toggleRecording = useCallback(async () => {
    if (status === 'recording') {
      stopRecording();
      return;
    }
    if (status === 'transcribing') return;

    setErrorMessage(null);

    // Nếu giáo viên chưa kết nối Gemini API Key hoặc thiết bị không hỗ trợ MediaRecorder, dùng trực tiếp trình duyệt + chuẩn hóa Toán 4
    const canUseMediaRecorder =
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';

    if (!geminiKeyStatus.connected || !canUseMediaRecorder) {
      startBrowserFallback();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      setEngineMode('gemini_live');
      setStatus('recording');
      setStatusLabel('Đang ghi âm Gemini Live... (nhấn lại để dừng)');

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stopTracks();
        const blob = new Blob(audioChunksRef.current, { type: mimeType || 'audio/webm' });
        audioChunksRef.current = [];

        if (blob.size < 200) {
          setStatus('idle');
          setStatusLabel('');
          return;
        }

        setStatus('transcribing');
        setStatusLabel('Đang chuyển giọng nói sang văn bản Toán 4...');
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Không đọc được đoạn ghi âm.'));
            reader.readAsDataURL(blob);
          });

          const token = await getIdToken();
          if (!token) {
            throw new Error('Phiên đăng nhập đã hết hạn.');
          }

          const res = await apiFetch('/api/gemini/live', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: mimeType || 'audio/webm',
              contextHint
            })
          });

          const data = await res.json().catch(() => ({}));
          if (data?.ok && data?.transcript) {
            onTranscriptReady(String(data.transcript));
            setStatus('idle');
            setStatusLabel('');
            return;
          }

          if (data?.fallbackToBrowserSpeech) {
            setErrorMessage(data?.error || 'Đang chuyển sang nhận diện trình duyệt.');
            setStatus('idle');
            setStatusLabel('');
            startBrowserFallback();
            return;
          }

          throw new Error(data?.error || 'Không nhận diện được đoạn ghi âm.');
        } catch (err) {
          setStatus('error');
          setStatusLabel('');
          setErrorMessage(
            err instanceof Error ? err.message : 'Không thể chuyển giọng nói thành văn bản.'
          );
        }
      };

      recorder.start();
    } catch {
      stopTracks();
      startBrowserFallback();
    }
  }, [
    contextHint,
    geminiKeyStatus.connected,
    getIdToken,
    onTranscriptReady,
    startBrowserFallback,
    status,
    stopRecording,
    stopTracks
  ]);

  useEffect(() => {
    return () => {
      stopTracks();
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [stopTracks]);

  return {
    status,
    isRecording: status === 'recording',
    isTranscribing: status === 'transcribing',
    statusLabel,
    errorMessage,
    engineMode,
    toggleRecording,
    stopRecording,
    clearError: () => setErrorMessage(null)
  };
}
