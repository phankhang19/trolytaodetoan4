/**
 * Phạm vi kiến thức theo 4 kỳ kiểm tra Toán 4.
 *
 * Mục đích:
 * - Dùng lại các `unitKey` đang tồn tại trong KNOWLEDGE_UNIT_TEMPLATES.
 * - Không lặp lại YCCĐ nguyên văn. YCCĐ phải tiếp tục resolve từ
 *   OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG + YCCD_LESSON_MAPPING.
 * - Phạm vi kỳ kiểm tra chỉ là lớp lọc vận hành; phạm vi thực học của giáo viên
 *   (startLessonId/endLessonId/selectedLessonIds) luôn được áp dụng trước.
 */

export type Grade4ExamPeriodKey =
  | 'mid_term_hk1'
  | 'final_term_hk1'
  | 'mid_term_hk2'
  | 'final_term_hk2';

export type ExamScopeStatus = 'core' | 'conditional' | 'cumulative' | 'excluded';

export interface PeriodScopePolicy {
  key: Grade4ExamPeriodKey;
  /** Số hàng kiến thức mặc định nên dùng khi hệ thống tự dựng ma trận. */
  targetMatrixRows: number;
  /** Thứ tự ưu tiên khi hệ thống tự chọn hàng ma trận. */
  preferredUnitKeys: string[];
  /** Trạng thái của từng đơn vị kiến thức đã có trong curriculum-data.ts. */
  unitStatus: Record<string, ExamScopeStatus>;
  /** Các nhóm cần được phủ khi đủ dữ liệu và số hàng ma trận cho phép. */
  coverageGroups: Array<{ id: string; unitKeys: string[]; minRows: number }>;
}

const HK1_UNIT_KEYS = [
  'hk1_rev_100k',
  'hk1_expr_3step',
  'hk1_angles',
  'hk1_millions_read_write',
  'hk1_millions_compare_round',
  'hk1_mass_units',
  'hk1_area_time_units',
  'hk1_add_sub_multi_digit',
  'hk1_sum_diff_problem',
  'hk1_perp_parallel_shapes'
] as const;

const HK2_UNIT_KEYS = [
  'hk2_mul_div_natural',
  'hk2_avg_unit_rate',
  'hk2_stats_prob',
  'hk2_fraction_concepts',
  'hk2_fraction_add_sub',
  'hk2_fraction_mul_div_find'
] as const;

function statusMap(
  core: readonly string[],
  conditional: readonly string[],
  cumulative: readonly string[],
  excluded: readonly string[]
): Record<string, ExamScopeStatus> {
  const result: Record<string, ExamScopeStatus> = {};
  core.forEach((key) => (result[key] = 'core'));
  conditional.forEach((key) => (result[key] = 'conditional'));
  cumulative.forEach((key) => (result[key] = 'cumulative'));
  excluded.forEach((key) => (result[key] = 'excluded'));
  return result;
}

export const GRADE4_PERIOD_SCOPE_POLICIES: Record<Grade4ExamPeriodKey, PeriodScopePolicy> = {
  mid_term_hk1: {
    key: 'mid_term_hk1',
    targetMatrixRows: 5,
    preferredUnitKeys: [
      'hk1_millions_read_write',
      'hk1_millions_compare_round',
      'hk1_expr_3step',
      'hk1_angles',
      'hk1_mass_units',
      'hk1_rev_100k'
    ],
    unitStatus: statusMap(
      [
        'hk1_rev_100k',
        'hk1_expr_3step',
        'hk1_angles',
        'hk1_millions_read_write',
        'hk1_millions_compare_round',
        'hk1_mass_units'
      ],
      ['hk1_area_time_units', 'hk1_add_sub_multi_digit', 'hk1_sum_diff_problem', 'hk1_perp_parallel_shapes'],
      [],
      HK2_UNIT_KEYS
    ),
    coverageGroups: [
      {
        id: 'number_and_operations',
        unitKeys: ['hk1_rev_100k', 'hk1_expr_3step', 'hk1_millions_read_write', 'hk1_millions_compare_round'],
        minRows: 2
      },
      { id: 'geometry_or_measurement', unitKeys: ['hk1_angles', 'hk1_mass_units'], minRows: 1 }
    ]
  },

  final_term_hk1: {
    key: 'final_term_hk1',
    targetMatrixRows: 6,
    preferredUnitKeys: [
      'hk1_millions_compare_round',
      'hk1_add_sub_multi_digit',
      'hk1_sum_diff_problem',
      'hk1_area_time_units',
      'hk1_perp_parallel_shapes',
      'hk1_millions_read_write',
      'hk1_mass_units',
      'hk1_expr_3step',
      'hk1_angles',
      'hk1_rev_100k'
    ],
    unitStatus: statusMap(HK1_UNIT_KEYS, [], [], HK2_UNIT_KEYS),
    coverageGroups: [
      {
        id: 'number_and_operations',
        unitKeys: ['hk1_millions_read_write', 'hk1_millions_compare_round', 'hk1_add_sub_multi_digit'],
        minRows: 2
      },
      { id: 'problem_solving', unitKeys: ['hk1_expr_3step', 'hk1_sum_diff_problem'], minRows: 1 },
      {
        id: 'geometry_measurement',
        unitKeys: ['hk1_angles', 'hk1_mass_units', 'hk1_area_time_units', 'hk1_perp_parallel_shapes'],
        minRows: 1
      }
    ]
  },

  mid_term_hk2: {
    key: 'mid_term_hk2',
    targetMatrixRows: 4,
    preferredUnitKeys: [
      'hk2_fraction_concepts',
      'hk2_avg_unit_rate',
      'hk2_stats_prob',
      'hk2_mul_div_natural',
      'hk1_perp_parallel_shapes',
      'hk1_area_time_units'
    ],
    unitStatus: statusMap(
      ['hk2_mul_div_natural', 'hk2_avg_unit_rate', 'hk2_stats_prob', 'hk2_fraction_concepts'],
      ['hk2_fraction_add_sub', 'hk2_fraction_mul_div_find'],
      HK1_UNIT_KEYS,
      []
    ),
    coverageGroups: [
      { id: 'fraction', unitKeys: ['hk2_fraction_concepts'], minRows: 1 },
      { id: 'problem_solving', unitKeys: ['hk2_avg_unit_rate'], minRows: 1 },
      { id: 'statistics_probability', unitKeys: ['hk2_stats_prob'], minRows: 1 },
      { id: 'natural_operations', unitKeys: ['hk2_mul_div_natural'], minRows: 1 }
    ]
  },

  final_term_hk2: {
    key: 'final_term_hk2',
    targetMatrixRows: 6,
    preferredUnitKeys: [
      'hk2_fraction_add_sub',
      'hk2_fraction_mul_div_find',
      'hk2_fraction_concepts',
      'hk2_avg_unit_rate',
      'hk1_perp_parallel_shapes',
      'hk1_area_time_units',
      'hk2_stats_prob',
      'hk1_angles',
      'hk1_expr_3step',
      'hk2_mul_div_natural',
      'hk1_add_sub_multi_digit',
      'hk1_millions_compare_round',
      'hk1_millions_read_write',
      'hk1_mass_units',
      'hk1_sum_diff_problem',
      'hk1_rev_100k'
    ],
    unitStatus: statusMap(
      [
        'hk2_fraction_concepts',
        'hk2_fraction_add_sub',
        'hk2_fraction_mul_div_find',
        'hk2_avg_unit_rate',
        'hk2_stats_prob',
        'hk1_perp_parallel_shapes',
        'hk1_area_time_units',
        'hk1_angles'
      ],
      [],
      [
        'hk1_rev_100k',
        'hk1_expr_3step',
        'hk1_millions_read_write',
        'hk1_millions_compare_round',
        'hk1_mass_units',
        'hk1_add_sub_multi_digit',
        'hk1_sum_diff_problem',
        'hk2_mul_div_natural'
      ],
      []
    ),
    coverageGroups: [
      { id: 'fraction_concepts', unitKeys: ['hk2_fraction_concepts'], minRows: 1 },
      { id: 'fraction_operations', unitKeys: ['hk2_fraction_add_sub', 'hk2_fraction_mul_div_find'], minRows: 2 },
      { id: 'problem_solving', unitKeys: ['hk2_avg_unit_rate', 'hk1_expr_3step', 'hk1_sum_diff_problem'], minRows: 1 },
      {
        id: 'geometry_measurement',
        unitKeys: ['hk1_perp_parallel_shapes', 'hk1_area_time_units', 'hk1_angles', 'hk1_mass_units'],
        minRows: 1
      },
      { id: 'statistics_probability', unitKeys: ['hk2_stats_prob'], minRows: 1 }
    ]
  }
};


export function getExamPeriodKeyFromConfig(config?: {
  semester?: 'HK1' | 'HK2';
  examType?: 'mid_term' | 'final_term' | string;
}): Grade4ExamPeriodKey {
  const semester = config?.semester === 'HK2' ? 'HK2' : 'HK1';
  const isFinal = config?.examType === 'final_term';
  if (semester === 'HK1') return isFinal ? 'final_term_hk1' : 'mid_term_hk1';
  return isFinal ? 'final_term_hk2' : 'mid_term_hk2';
}

export function getPeriodScopePolicy(periodKey: Grade4ExamPeriodKey): PeriodScopePolicy {
  return GRADE4_PERIOD_SCOPE_POLICIES[periodKey];
}

export function getUnitScopeStatus(
  periodKey: Grade4ExamPeriodKey,
  unitKey: string
): ExamScopeStatus {
  return GRADE4_PERIOD_SCOPE_POLICIES[periodKey].unitStatus[unitKey] ?? 'conditional';
}

export interface ScopeKnowledgeRowLike {
  unitKey: string;
  lessonIds: number[];
}

function seededRank(unitKey: string, seed: number): number {
  let hash = 2166136261 ^ (seed >>> 0);
  for (let i = 0; i < unitKey.length; i += 1) {
    hash ^= unitKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Lọc và xếp hạng các đơn vị kiến thức cho kỳ kiểm tra.
 * Dữ liệu đầu vào phải đã được lọc theo phạm vi bài học thực tế trước đó.
 */
export function selectKnowledgeRowsForPeriod<T extends ScopeKnowledgeRowLike>(params: {
  periodKey: Grade4ExamPeriodKey;
  rows: T[];
  variationSeed?: number;
  targetRows?: number;
}): T[] {
  const { periodKey, rows, variationSeed = 0 } = params;
  const policy = GRADE4_PERIOD_SCOPE_POLICIES[periodKey];
  const targetRows = Math.max(1, params.targetRows ?? policy.targetMatrixRows);

  const eligible = rows.filter((row) => getUnitScopeStatus(periodKey, row.unitKey) !== 'excluded');
  if (eligible.length <= targetRows) return eligible;

  const preferredIndex = new Map(policy.preferredUnitKeys.map((key, index) => [key, index]));
  const statusWeight: Record<ExamScopeStatus, number> = {
    core: 0,
    conditional: 100,
    cumulative: 200,
    excluded: 999
  };
  const allowCumulativeMix =
    variationSeed !== 0 &&
    periodKey === 'final_term_hk2' &&
    Math.abs(variationSeed) % 3 === 1;

  const getEffectiveWeight = (unitKey: string) => {
    const status = getUnitScopeStatus(periodKey, unitKey);
    if (allowCumulativeMix && status === 'cumulative') {
      return 20;
    }
    return statusWeight[status];
  };

  const sorted = [...eligible].sort((a, b) => {
    const weightDiff = getEffectiveWeight(a.unitKey) - getEffectiveWeight(b.unitKey);
    if (weightDiff !== 0) return weightDiff;

    if (variationSeed === 0) {
      const pa = preferredIndex.get(a.unitKey) ?? 999;
      const pb = preferredIndex.get(b.unitKey) ?? 999;
      if (pa !== pb) return pa - pb;
    }

    return seededRank(a.unitKey, variationSeed) - seededRank(b.unitKey, variationSeed);
  });

  const picked: T[] = [];
  const pickedKeys = new Set<string>();

  // Bảo đảm các mạch quan trọng có đại diện trước khi lấp phần còn lại,
  // nhưng xoay vòng ứng viên trong từng nhóm khi variationSeed != 0 để ma trận đa dạng thực sự.
  policy.coverageGroups.forEach((group, groupIdx) => {
    const groupCandidates = eligible.filter(
      (row) => group.unitKeys.includes(row.unitKey) && !pickedKeys.has(row.unitKey)
    );
    const orderedCandidates =
      variationSeed === 0
        ? group.unitKeys
            .map((key) => groupCandidates.find((row) => row.unitKey === key))
            .filter((row): row is T => Boolean(row))
        : [...groupCandidates].sort((a, b) => {
            const weightDiff = getEffectiveWeight(a.unitKey) - getEffectiveWeight(b.unitKey);
            if (weightDiff !== 0) return weightDiff;
            return (
              seededRank(a.unitKey, variationSeed + groupIdx * 131 + 17) -
              seededRank(b.unitKey, variationSeed + groupIdx * 131 + 17)
            );
          });

    let count = 0;
    for (const found of orderedCandidates) {
      if (picked.length >= targetRows || count >= group.minRows) break;
      if (pickedKeys.has(found.unitKey)) continue;
      picked.push(found);
      pickedKeys.add(found.unitKey);
      count += 1;
    }
  });

  for (const row of sorted) {
    if (picked.length >= targetRows) break;
    if (pickedKeys.has(row.unitKey)) continue;
    picked.push(row);
    pickedKeys.add(row.unitKey);
  }

  if (variationSeed !== 0 && picked.length > 1) {
    const shift = Math.abs(variationSeed) % picked.length;
    return [...picked.slice(shift), ...picked.slice(0, shift)];
  }

  return picked;
}

/**
 * Cuối HKII: phép tính số tự nhiên một bước, không ngữ cảnh có giá trị đánh giá thấp.
 * Không được dùng làm câu fallback/M1 cuối năm học.
 */
export function isLowValueStandaloneNaturalArithmetic(content: string): boolean {
  const text = String(content || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!text) return false;

  // Không áp dụng cho bài toán có ngữ cảnh, tính chất biểu thức hoặc phân số / nhiều ý a), b)
  const hasContextOrFraction =
    /bài toán|mua|bán|cửa hàng|nhà máy|lớp|học sinh|mảnh|vườn|quãng đường|thời gian|trung bình|diện tích|chu vi|thực tế|tất cả|mỗi|còn lại|nhiều hơn|ít hơn|phân số|tử số|mẫu số|rút gọn|quy đồng|biểu thức|tính chất|giao hoán|kết hợp|hai vế|bằng nhau|điền vào chỗ chấm|\.\.\.|\ba\)|\bb\)|\d+\s*\/\s*\d+/i.test(
      text
    );
  if (hasContextOrFraction) return false;

  // Dạng: "Kết quả của phép nhân 29 × 19 là" hoặc "864 : 24 = ?".
  const binaryExpression = /\b\d{1,9}(?:[ .]\d{3})*\s*(?:×|x|\*|:|÷|\+|-)\s*\d{1,9}(?:[ .]\d{3})*\b/i;
  const operatorPositions = text.match(/(?=\d\s*(?:×|x|\*|:|÷|\+|-)\s*\d)/gi) || [];

  return binaryExpression.test(text) && operatorPositions.length === 1;
}

export interface PeriodAppropriatenessInput {
  content: string;
  level?: 1 | 2 | 3 | number;
  type?: string;
  topic?: string;
  subtopic?: string;
  lessonId?: number;
  learningObjective?: string;
  options?: Array<{ id: string; text: string }>;
  correctOption?: string;
  score?: number;
}

export interface PeriodValidationConfig {
  semester?: 'HK1' | 'HK2';
  examType?: 'mid_term' | 'final_term' | string;
  startLessonId?: number;
  endLessonId?: number;
  selectedLessonIds?: number[];
}

export interface PeriodSlotConstraint {
  level?: 1 | 2 | 3 | number;
  topic?: string;
  lessonIds?: number[];
  learningObjective?: string;
}

export interface PeriodAppropriatenessResult {
  isAppropriate: boolean;
  periodKey: Grade4ExamPeriodKey;
  reasons: string[];
}

const DEFAULT_END_BY_PERIOD: Record<Grade4ExamPeriodKey, number> = {
  mid_term_hk1: 17,
  final_term_hk1: 37,
  mid_term_hk2: 59,
  final_term_hk2: 73
};

/**
 * Kiểm định tính phù hợp toàn diện của câu hỏi theo kỳ kiểm tra, phạm vi bài học thực tế,
 * mức độ nhận thức M1/M2/M3 và chất lượng sư phạm Toán lớp 4.
 */
export function validateQuestionAppropriatenessForExamPeriod(params: {
  question: PeriodAppropriatenessInput;
  config?: PeriodValidationConfig;
  slot?: PeriodSlotConstraint;
}): PeriodAppropriatenessResult {
  const { question, config, slot } = params;
  const periodKey = getExamPeriodKeyFromConfig(config);
  const reasons: string[] = [];

  const text = String(question?.content || '').trim();
  if (text.length < 8) {
    reasons.push('Nội dung câu hỏi quá ngắn hoặc bị trống.');
  }

  const startLessonId = Math.max(1, Number(config?.startLessonId) || 1);
  const defaultEnd = DEFAULT_END_BY_PERIOD[periodKey];
  const endLessonId = Math.min(73, Number(config?.endLessonId) || defaultEnd);
  const selectedSet =
    Array.isArray(config?.selectedLessonIds) && config.selectedLessonIds.length > 0
      ? new Set(config.selectedLessonIds)
      : null;

  if (typeof question.lessonId === 'number' && Number.isFinite(question.lessonId)) {
    if (question.lessonId < startLessonId || question.lessonId > endLessonId) {
      reasons.push(
        `Bài ${question.lessonId} nằm ngoài phạm vi đã học (Bài ${startLessonId}–${endLessonId}).`
      );
    }
    if (selectedSet && !selectedSet.has(question.lessonId)) {
      reasons.push(`Bài ${question.lessonId} không nằm trong danh sách bài giáo viên đã dạy.`);
    }
    if ((periodKey === 'mid_term_hk1' || periodKey === 'final_term_hk1') && question.lessonId >= 38) {
      reasons.push(`Kiến thức HK2 (Bài ${question.lessonId}) vượt phạm vi kiểm tra HK1.`);
    }
  }

  // Kiểm tra câu tính số tự nhiên một bước đơn giản theo quy tắc từng kỳ:
  // - Cuối HK2: luôn từ chối phép tính số tự nhiên 1 bước trơ không ngữ cảnh.
  // - Giữa HK2: cho phép câu M1 nhân/chia số có 2 chữ số nếu thuộc đúng phạm vi Bài 38–45 và YCCĐ.
  if (isLowValueStandaloneNaturalArithmetic(text)) {
    const qLevel = Number(question.level || slot?.level || 1);
    if (qLevel >= 2) {
      reasons.push(
        `Câu tính số tự nhiên 1 bước không đạt yêu cầu nhận thức Mức ${qLevel} (không được tăng độ khó chỉ bằng số lớn).`
      );
    } else if (periodKey === 'final_term_hk2') {
      reasons.push(
        'Câu tính số tự nhiên một bước không ngữ cảnh quá nông so với phạm vi Cuối HK2.'
      );
    }
  }

  // Kiểm tra mức M3 nếu câu chỉ là phép tính trơ không có vận dụng/suy luận/giải quyết vấn đề
  const effectiveLevel = Number(question.level || slot?.level || 1);
  const hasM3ReasoningCue =
    /hỏi|tính bằng cách thuận tiện|tính nhanh|tìm\s*(?:x|y|m|a|b|số|hai\s*số|giá\s*trị)|biểu\s*thức|nhận\s*giá\s*trị|biết\s*rằng|vì\s*sao|tại\s*sao|chứng\s*minh|giải\s*thích|bao\s*nhiêu|gấp|nhiều\s*hơn|ít\s*hơn|ít\s*nhất|nhiều\s*nhất|trung\s*bình|diện\s*tích|chu\s*vi|tỉ\s*số|phân\s*số\s*của|lớn\s*nhất|bé\s*nhất|khác\s*nhau|tổng\s*(?:của|số)|hiệu\s*của|cả\s*hai|còn\s*lại|thanh\s*toán|phải\s*trả|nhà\s*trường|lớp\s*học|cửa\s*hàng|mua|bán|chiếm|đồng\s*hồ|tạo\s*thành|góc\s*gì|thuộc\s*loại\s*góc|song\s*song|vuông\s*góc|sau\s*khi|nếu\s+.*thì|chia\s*hết|sắp\s*xếp|\ba\)|\bb\)/i.test(
      text
    );
  if (effectiveLevel === 3 && !hasM3ReasoningCue) {
    reasons.push('Câu hỏi Mức 3 cần bối cảnh vận dụng hoặc tình huống giải quyết vấn đề rõ ràng.');
  }

  // Kiểm tra khớp mức độ với slot nếu có
  if (slot && typeof slot.level === 'number' && typeof question.level === 'number') {
    if (question.level !== slot.level) {
      reasons.push(`Mức độ câu (Mức ${question.level}) chưa khớp vị trí đặc tả (Mức ${slot.level}).`);
    }
  }

  return {
    isAppropriate: reasons.length === 0,
    periodKey,
    reasons
  };
}

