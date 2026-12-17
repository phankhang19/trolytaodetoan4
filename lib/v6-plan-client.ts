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
  return data as V6PlanResult;
}

export function isCurrentV6Exam(exam: Partial<MathExam> | null | undefined): boolean {
  return exam?.generationSource === 'v6_bank' && exam.v6EngineRelease === V6_ENGINE_RELEASE;
}
