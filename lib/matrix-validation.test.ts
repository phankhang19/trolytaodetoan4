import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LESSON_RANGES,
  SUGGESTED_SCOPES_BY_EXAM_TYPE,
  allocateIntegerCountsByPercentage,
  buildConfiguredFallbackExam,
  generateInitialMatrixDraft,
  resolveExamLessonRange,
  validateMatrix
} from './curriculum-data';
import { ExamConfig } from './types';

function createBaseConfig(overrides?: Partial<ExamConfig>): ExamConfig {
  return {
    semester: 'HK1',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    startLessonId: 1,
    endLessonId: 17,
    learningScope: SUGGESTED_SCOPES_BY_EXAM_TYPE.mid_term_hk1,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4,
    ...overrides
  };
}

test('1. Phạm vi mặc định chuẩn cho 4 đợt kiểm tra Toán 4 (Chương trình GDPT 2018)', () => {
  const midHk1 = resolveExamLessonRange({ semester: 'HK1', examType: 'mid_term' });
  assert.equal(midHk1.startLessonId, 1);
  assert.equal(midHk1.endLessonId, 17);

  const finalHk1 = resolveExamLessonRange({ semester: 'HK1', examType: 'final_term' });
  assert.equal(finalHk1.startLessonId, 1);
  assert.equal(finalHk1.endLessonId, 37);

  const midHk2 = resolveExamLessonRange({ semester: 'HK2', examType: 'mid_term' });
  assert.equal(midHk2.startLessonId, 1);
  assert.equal(midHk2.endLessonId, 59);

  const finalHk2 = resolveExamLessonRange({ semester: 'HK2', examType: 'final_term' });
  assert.equal(finalHk2.startLessonId, 1);
  assert.equal(finalHk2.endLessonId, 73);
});

test('2. Kiểm tra nghiêm ngặt nội dung 4 loại đề không vượt phạm vi bài học', () => {
  // Giữa HK1: Bài 1–17
  const cfgMidHk1 = createBaseConfig({
    semester: 'HK1',
    examType: 'mid_term',
    startLessonId: 1,
    endLessonId: DEFAULT_LESSON_RANGES.mid_term_hk1.endLessonId
  });
  const matrixMidHk1 = generateInitialMatrixDraft(cfgMidHk1);
  const valMidHk1 = validateMatrix(matrixMidHk1, cfgMidHk1);
  assert.equal(valMidHk1.isValid, true, valMidHk1.errors.map((e) => e.message).join('; '));

  const combinedMidHk1 = matrixMidHk1
    .map((r) => `${r.topic} ${r.subtopic} ${r.learningObjective}`)
    .join(' ');
  assert.equal(/giây|thế\s*k[ỉỷ]/i.test(combinedMidHk1), false, 'Giữa HK1 không được có giây, thế kỉ');
  assert.equal(/tổng\s+và\s+hiệu/i.test(combinedMidHk1), false, 'Giữa HK1 không được có bài toán tổng - hiệu');
  assert.equal(/vuông\s+góc|song\s+song/i.test(combinedMidHk1), false, 'Giữa HK1 không được có vuông góc/song song');
  assert.equal(/trung\s+bình\s+cộng/i.test(combinedMidHk1), false, 'Giữa HK1 không được có số trung bình cộng');
  assert.equal(/phân\s+số/i.test(combinedMidHk1), false, 'Giữa HK1 không được có phân số');

  // Cuối HK1: Bài 1–37 (Bài 33–37 là ôn tập)
  const cfgFinalHk1 = createBaseConfig({
    semester: 'HK1',
    examType: 'final_term',
    startLessonId: 1,
    endLessonId: DEFAULT_LESSON_RANGES.final_term_hk1.endLessonId
  });
  const matrixFinalHk1 = generateInitialMatrixDraft(cfgFinalHk1);
  const valFinalHk1 = validateMatrix(matrixFinalHk1, cfgFinalHk1);
  assert.equal(valFinalHk1.isValid, true, valFinalHk1.errors.map((e) => e.message).join('; '));

  const combinedFinalHk1 = matrixFinalHk1
    .map((r) => `${r.topic} ${r.subtopic} ${r.learningObjective}`)
    .join(' ');
  assert.equal(/nhân.*hai\s+chữ\s+số|chia.*hai\s+chữ\s+số/i.test(combinedFinalHk1), false);
  assert.equal(/trung\s+bình\s+cộng|rút\s+về\s+đơn\s+vị|biểu\s+đồ\s+cột|phân\s+số/i.test(combinedFinalHk1), false);

  // Giữa HK2: Bài 1–59 (Không có phép tính phân số Bài 60–65)
  const cfgMidHk2 = createBaseConfig({
    semester: 'HK2',
    examType: 'mid_term',
    startLessonId: 1,
    endLessonId: DEFAULT_LESSON_RANGES.mid_term_hk2.endLessonId
  });
  const matrixMidHk2 = generateInitialMatrixDraft(cfgMidHk2);
  const valMidHk2 = validateMatrix(matrixMidHk2, cfgMidHk2);
  assert.equal(valMidHk2.isValid, true, valMidHk2.errors.map((e) => e.message).join('; '));

  const combinedMidHk2 = matrixMidHk2
    .map((r) => `${r.topic} ${r.subtopic} ${r.learningObjective}`)
    .join(' ');
  assert.equal(
    /cộng\s+phân\s+số|trừ\s+phân\s+số|nhân\s+phân\s+số|chia\s+phân\s+số|tìm\s+phân\s+số\s+của\s+một\s+số/i.test(
      combinedMidHk2
    ),
    false,
    'Giữa HK2 không được có phép tính phân số thuộc Bài 60–65'
  );

  // Cuối năm: Bài 1–73
  const cfgFinalHk2 = createBaseConfig({
    semester: 'HK2',
    examType: 'final_term',
    startLessonId: 1,
    endLessonId: DEFAULT_LESSON_RANGES.final_term_hk2.endLessonId
  });
  const matrixFinalHk2 = generateInitialMatrixDraft(cfgFinalHk2);
  const valFinalHk2 = validateMatrix(matrixFinalHk2, cfgFinalHk2);
  assert.equal(valFinalHk2.isValid, true, valFinalHk2.errors.map((e) => e.message).join('; '));
});

test('3. Kiểm thử các cấu hình 6 / 10 / 12 / 15 câu và các hình thức chỉ TN, chỉ TL, kết hợp', () => {
  const questionTotals = [6, 10, 12, 15];
  const formats: Array<'mcq_only' | 'essay_only' | 'mcq_and_essay'> = [
    'mcq_only',
    'essay_only',
    'mcq_and_essay'
  ];
  const distributions: Array<{ level1: number; level2: number; level3: number }> = [
    { level1: 40, level2: 40, level3: 20 },
    { level1: 50, level2: 35, level3: 15 },
    { level1: 30, level2: 45, level3: 25 }
  ];

  for (const total of questionTotals) {
    for (const format of formats) {
      for (const levelDistribution of distributions) {
        const mcqCount =
          format === 'mcq_only' ? total : format === 'essay_only' ? 0 : Math.round(total * 0.6);
        const essayCount = total - mcqCount;

        const cfg = createBaseConfig({
          format,
          mcqCount,
          essayCount,
          levelDistribution
        });

        const matrix = generateInitialMatrixDraft(cfg);
        const validation = validateMatrix(matrix, cfg);

        assert.equal(
          validation.isValid,
          true,
          `Lỗi với total=${total}, format=${format}: ${validation.errors
            .map((e) => e.message)
            .join('; ')}`
        );
        assert.equal(validation.summary.totalQuestions, total);
        assert.equal(validation.summary.totalMcq, mcqCount);
        assert.equal(validation.summary.totalEssay, essayCount);
        assert.equal(validation.summary.totalScore, 10);

        const [expL1, expL2, expL3] = allocateIntegerCountsByPercentage(total, [
          levelDistribution.level1,
          levelDistribution.level2,
          levelDistribution.level3
        ]);
        assert.equal(validation.summary.level1Questions, expL1);
        assert.equal(validation.summary.level2Questions, expL2);
        assert.equal(validation.summary.level3Questions, expL3);
      }
    }
  }
});

test('4. Kiểm thử trường hợp giáo viên chọn bài cuối sớm hơn phạm vi gợi ý (VD: Bài 12 hoặc Bài 15)', () => {
  const cfgLimit12 = createBaseConfig({
    semester: 'HK1',
    examType: 'mid_term',
    startLessonId: 1,
    endLessonId: 12
  });
  const matrix12 = generateInitialMatrixDraft(cfgLimit12);
  const val12 = validateMatrix(matrix12, cfgLimit12);
  assert.equal(val12.isValid, true);

  // Mọi lessonId trong ma trận phải <= 12
  for (const row of matrix12) {
    if (row.lessonIds) {
      for (const id of row.lessonIds) {
        assert.equal(id <= 12, true, `Bài ${id} vượt quá giới hạn Bài 12`);
      }
    }
  }

  // Nếu cố tình đưa nội dung Bài 17 (Yến, tạ, tấn) vào ma trận có endLessonId = 12 -> phải báo lỗi
  const tamperedMatrix = matrix12.map((r, i) =>
    i === 0 ? { ...r, subtopic: 'Đơn vị đo khối lượng: Yến, tạ, tấn (Bài 17)', lessonIds: [17] } : r
  );
  const tamperedVal = validateMatrix(tamperedMatrix, cfgLimit12);
  assert.equal(tamperedVal.isValid, false);
  assert.equal(
    tamperedVal.errors.some((e) => e.message.includes('vượt')),
    true
  );
});

test('5. Kiểm thử phát hiện lỗi: sai tổng điểm, sai số câu, giá trị âm, số thập phân và ô rỗng', () => {
  const cfg = createBaseConfig({ mcqCount: 6, essayCount: 4 });
  const validMatrix = generateInitialMatrixDraft(cfg);

  // 5.1 Sai tổng điểm (9.5 điểm thay vì 10.0 điểm)
  const wrongScoreMatrix = validMatrix.map((r, i) =>
    i === 0 ? { ...r, totalScore: Number((r.totalScore - 0.5).toFixed(2)) } : r
  );
  const wrongScoreRes = validateMatrix(wrongScoreMatrix, cfg);
  assert.equal(wrongScoreRes.isValid, false);
  assert.equal(
    wrongScoreRes.errors.some((e) => e.field === 'totalScore'),
    true
  );

  // 5.2 Sai số câu (thừa 1 câu TN)
  const wrongCountMatrix = validMatrix.map((r, i) =>
    i === 0 ? { ...r, level1McqCount: r.level1McqCount + 1 } : r
  );
  const wrongCountRes = validateMatrix(wrongCountMatrix, cfg);
  assert.equal(wrongCountRes.isValid, false);
  assert.equal(
    wrongCountRes.errors.some((e) => e.field === 'totalMcq' || e.field === 'totalQuestions'),
    true
  );

  // 5.3 Giá trị âm ở ô số câu
  const negativeCellMatrix = validMatrix.map((r, i) =>
    i === 0 ? { ...r, level1McqCount: -1 } : r
  );
  const negativeRes = validateMatrix(negativeCellMatrix, cfg);
  assert.equal(negativeRes.isValid, false);
  assert.equal(
    negativeRes.errors.some(
      (e) => e.field === 'level1McqCount' && e.message.includes('số nguyên không âm')
    ),
    true
  );

  // 5.4 Số thập phân ở ô số câu
  const decimalCellMatrix = validMatrix.map((r, i) =>
    i === 0 ? { ...r, level2McqCount: 1.5 } : r
  );
  const decimalRes = validateMatrix(decimalCellMatrix, cfg);
  assert.equal(decimalRes.isValid, false);
  assert.equal(
    decimalRes.errors.some(
      (e) => e.field === 'level2McqCount' && e.message.includes('số nguyên không âm')
    ),
    true
  );

  // 5.5 Chủ đề hoặc yêu cầu cần đạt rỗng
  const emptyTextMatrix = validMatrix.map((r, i) =>
    i === 0 ? { ...r, subtopic: '   ', learningObjective: '' } : r
  );
  const emptyTextRes = validateMatrix(emptyTextMatrix, cfg);
  assert.equal(emptyTextRes.isValid, false);
  assert.equal(
    emptyTextRes.errors.some((e) => e.field === 'subtopic'),
    true
  );
  assert.equal(
    emptyTextRes.errors.some((e) => e.field === 'learningObjective'),
    true
  );
});

test('6. Kiểm thử tạo đề từ ma trận đã phê duyệt đúng số câu và tổng điểm = 10', () => {
  const cfg12 = createBaseConfig({
    semester: 'HK2',
    examType: 'mid_term',
    startLessonId: 1,
    endLessonId: 59,
    format: 'mcq_and_essay',
    mcqCount: 8,
    essayCount: 4
  });
  const approvedMatrix = generateInitialMatrixDraft(cfg12);
  const exam = buildConfiguredFallbackExam('teacher-1', cfg12, approvedMatrix);

  assert.equal(exam.questions.length, 12);
  assert.equal(exam.questions.filter((q) => q.type === 'mcq').length, 8);
  assert.equal(exam.questions.filter((q) => q.type === 'essay').length, 4);

  const sumScore = Math.round(exam.questions.reduce((acc, q) => acc + q.score, 0) * 100) / 100;
  assert.equal(sumScore, 10);
});
