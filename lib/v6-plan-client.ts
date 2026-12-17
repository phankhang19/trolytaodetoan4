import type { ExamConfig, MatrixRow, MathExam } from './types';
import { bankApiPath, bankFetch } from './bank-api-path';
import { V6_ENGINE_RELEASE } from './v6-periodic-policy.mjs';

export interface V6PlanResult {
  status: 'feasible';
  config: ExamConfig;
  matrix: MatrixRow[];
  engineRelease: string;
  warnings?: string[];
  matrixFingerprint?: string;
  repairedDraft?: boolean;
  historyPending?: boolean;
}

/** Only a successful, version-matched V6 reservation may be presented as a checked plan. */
export async function requestV6Plan(config: ExamConfig, token: string | null | undefined, options: {matrix?: MatrixRow[]; historyExams?: unknown[]; repairDraft?: boolean} = {}): Promise<V6PlanResult> {
  if (!token) throw new Error('Vui lòng xác nhận chế độ khách hoặc đăng nhập Google.');
  const response = await bankFetch(bankApiPath(undefined, 'plan'), {
    method: 'POST', cache: 'no-store',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-V6-Engine-Release': V6_ENGINE_RELEASE},
    body: JSON.stringify({config, matrix: options.matrix, repairDraft: options.repairDraft === true, solve: true, historyExams: options.historyExams || []})
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error('Phiên truy cập không hợp lệ. Vui lòng xác nhận lại chế độ khách hoặc đăng nhập Google.');
  if (data.engineRelease !== V6_ENGINE_RELEASE) throw new Error('Phiên bản máy chủ và giao diện không khớp. Hãy khởi động lại ứng dụng, tải lại trang và lập ma trận mới.');
  if (!response.ok || data.status !== 'feasible' || !Array.isArray(data.matrix) || !data.matrix.length || !data.config) {
    const missing = (data.detail?.missing || []).map((x: {position:number;groups:number}) => `Câu ${x.position}: ${x.groups} nhóm phù hợp`).join('; ');
    throw new Error([data.message || data.error || 'Chưa tìm được tổ hợp đúng yêu cầu.', missing].filter(Boolean).join(' '));
  }
  return data as V6PlanResult;
}

export function isCurrentV6Exam(exam: Partial<MathExam> | null | undefined): boolean {
  return exam?.generationSource === 'v6_bank' && exam.v6EngineRelease === V6_ENGINE_RELEASE;
}
