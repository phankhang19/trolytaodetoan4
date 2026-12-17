import {questionReviewSignature} from './question-review';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQuestionSlotBlueprints,
  runComprehensiveExamAudit,
  validateExamForExport,
  compareDualExamCodesEquivalence,
  recalculateQuestionScoreFromSubItems,
  ensureVisualsForQuestionsRequiringDiagrams,
  OBJECTIVE_QUESTION_TYPES
} from './exam-rules';
import {
  createSampleExamHK1,
  buildConfiguredFallbackExam,
  generateInitialMatrixDraft,
  expandMatrixToSlots
} from './curriculum-data';
import {
  formatVietnameseDecimal,
  formatVietnameseScore,
  normalizeVietnameseDecimalsInText,
  formatVietnameseTextForPdf
} from './math-format';
import { buildPrintableExamHtml, generateExamDocxBytes } from './docx-export';
import { ExamConfig, GradingItem, MathExam, QuestionItem } from './types';

test('Matrix slot expansion and blueprints populate full slot metadata without undefined slot errors', () => {
  const config: ExamConfig = {
    semester: 'HK1',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    mcqCount: 6,
    essayCount: 4,
    startLessonId: 1,
    endLessonId: 17,
    learningScope: 'Từ Bài 1 đến Bài 17',
    levelDistribution: { level1: 40, level2: 40, level3: 20 }
  };

  const matrix = generateInitialMatrixDraft(config);
  const slots = expandMatrixToSlots(matrix, config);
  assert.equal(slots.length, 10);
  for (const s of slots) {
    assert.ok((s.order ?? s.positionOrder ?? 0) >= 1);
    assert.ok(s.topic.length > 0);
    assert.ok([1, 2, 3].includes(s.level));
    assert.ok(s.score > 0);
  }

  const blueprints = buildQuestionSlotBlueprints(slots, config);
  assert.equal(blueprints.length, 10);
  for (const bp of blueprints) {
    assert.ok(bp.slotOrder >= 1);
    assert.ok(bp.topic.length > 0);
    assert.ok(bp.learningObjective.length > 0);
  }

  const fallbackExam = buildConfiguredFallbackExam('unit-test-user', config, matrix, {
    generationSeed: 'slot-test-seed'
  });
  assert.equal(fallbackExam.questions.length, 10);
  assert.equal(fallbackExam.gradingGuide.length, 10);
  assert.ok(!fallbackExam.questions.some((q) => q.slotFailed));
});

test('recalculateQuestionScoreFromSubItems sums sub-item scores for true_false, fill_blank, matching, and essay', () => {
  const baseQ: QuestionItem = {
    id: 'q-tf-1',
    order: 1,
    type: 'true_false',
    level: 2,
    topic: 'Số và phép tính',
    content: 'Đúng ghi Đ, sai ghi S:',
    score: 1,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đã kiểm chứng bằng thuật toán'
  };
  const baseG: GradingItem = {
    questionId: 'q-tf-1',
    questionOrder: 1,
    answerSummary: 'a-Đ, b-S, c-Đ, d-S',
    detailedSolution: 'Chi tiết Đúng/Sai',
    score: 1,
    trueFalseGrading: [
      { id: 'a', answer: 'Đ', score: 0.25 },
      { id: 'b', answer: 'S', score: 0.5 },
      { id: 'c', answer: 'Đ', score: 0.25 },
      { id: 'd', answer: 'S', score: 0.5 }
    ]
  };

  const tfResult = recalculateQuestionScoreFromSubItems({
    question: baseQ,
    grading: baseG
  });
  assert.equal(tfResult.questionScore, 1.5);
  assert.equal(tfResult.updatedQuestion.score, 1.5);
  assert.equal(tfResult.updatedGrading?.score, 1.5);

  const essayResult = recalculateQuestionScoreFromSubItems({
    question: { ...baseQ, id: 'q-essay-1', type: 'essay' },
    grading: {
      ...baseG,
      questionId: 'q-essay-1',
      trueFalseGrading: undefined,
      rubricSteps: [
        { step: 1, description: 'Tìm chiều rộng', subScore: 0.75 },
        { step: 2, description: 'Tính diện tích', subScore: 1.0 },
        { step: 3, description: 'Đáp số đúng', subScore: 0.25 }
      ]
    }
  });
  assert.equal(essayResult.questionScore, 2);
});

test('compareDualExamCodesEquivalence detects matching equivalent codes and catches score/content mismatches', () => {
  const examA = createSampleExamHK1('user-1');
  const examB = buildConfiguredFallbackExam('user-1', examA.config!, examA.matrix, {
    generationSeed: 'distinct-code-102',
    excludeFingerprints: examA.questions.map((q) => q.content.toLowerCase().replace(/\s+/g, ' '))
  });

  const eq = compareDualExamCodesEquivalence(examA.questions, examB.questions);
  assert.equal(eq.questionCountMatched, true);
  assert.equal(eq.scoreMatched, true);
  assert.equal(eq.levelMatched, true);
  assert.equal(eq.topicMatched, true);
  assert.equal(eq.isEquivalent, true);

  const tamperedB = examB.questions.map((q, idx) =>
    idx === 0 ? { ...q, score: q.score + 0.5, level: ((q.level % 3) + 1) as 1 | 2 | 3 } : q
  );
  const mismatched = compareDualExamCodesEquivalence(examA.questions, tamperedB);
  assert.equal(mismatched.scoreMatched, false);
  assert.equal(mismatched.levelMatched, false);
  assert.equal(mismatched.isEquivalent, false);
  assert.ok(mismatched.issues.length >= 2);
});

test('Vietnamese decimal and PDF math formatting strips LaTeX fractions and uses commas cleanly', () => {
  assert.equal(formatVietnameseDecimal(1.25), '1,25');
  assert.equal(formatVietnameseDecimal(2), '2');
  assert.equal(formatVietnameseScore(0.5), '0,5 điểm');
  assert.equal(
    normalizeVietnameseDecimalsInText('Câu này được 1.25 điểm và 0.75 điểm.'),
    'Câu này được 1,25 điểm và 0,75 điểm.'
  );
  const cleaned = formatVietnameseTextForPdf('Tính \\frac{3}{4} + \\frac{1}{2} và 12.5 m^2.');
  assert.ok(!cleaned.includes('\\frac'));
  assert.ok(cleaned.includes('3/4'));
  assert.ok(cleaned.includes('1/2'));
  assert.ok(cleaned.includes('12,5'));
  assert.ok(cleaned.includes('m²'));
});

test('runComprehensiveExamAudit computes 4-state auditSummaryCounts and timeEstimate breakdown', () => {
  const sample = createSampleExamHK1('user-audit');
  const audit = runComprehensiveExamAudit(sample);

  assert.ok(audit.auditSummaryCounts);
  const sum =
    audit.auditSummaryCounts.verifiedCount +
    audit.auditSummaryCounts.needsConfirmationCount +
    audit.auditSummaryCounts.errorCount +
    audit.auditSummaryCounts.uncheckedCount;
  assert.equal(sum, sample.questions.length);

  assert.ok(audit.timeEstimate);
  assert.equal(audit.timeEstimate.perQuestion.length, sample.questions.length);
  assert.ok(audit.timeEstimate.totalEstimatedMinutes > 0);
});

test('validateExamForExport and buildPrintableExamHtml enforce Draft vs Official gating cleanly', () => {
  const sample = createSampleExamHK1('user-export');
  const unapprovedExam: MathExam = {
    ...sample,
    workflowStatus: 'Đề nháp',
    approvedAt: undefined,
    approvalStatusByCode: undefined
  };

  const draftGate = validateExamForExport(unapprovedExam, 'student_exam', '101', {
    exportApprovalMode: 'draft'
  });
  assert.equal(draftGate.canExport, true);

  const officialBlockedGate = validateExamForExport(unapprovedExam, 'student_exam', '101', {
    exportApprovalMode: 'official'
  });
  assert.equal(officialBlockedGate.canExport, false);
  assert.ok(officialBlockedGate.blockers.some((b) => b.includes('Phê duyệt')));

  const draftHtml = buildPrintableExamHtml(unapprovedExam, 'student_exam', {
    exportApprovalMode: 'draft'
  });
  assert.ok(draftHtml.includes('BẢN NHÁP'));

  const approvedExam: MathExam = {
    ...unapprovedExam,
    workflowStatus: 'Đã duyệt',
    approvedAt: new Date().toISOString(),
    approvalStatusByCode: {
      '101': { isApproved: true, approvedAt: new Date().toISOString() }
    },
    questions: unapprovedExam.questions.map((q) => ({
      ...q,
      imagePendingTeacherApproval: false,
      isDuplicateCopy: false,
      verifiedStatus: 'Đã kiểm chứng bằng thuật toán'
    }))
  };

  for(const q of approvedExam.questions){const g=approvedExam.gradingGuide.find(x=>x.questionId===q.id||x.questionOrder===q.order);q.teacherReview={signature:questionReviewSignature(q,g),reviewedAt:new Date().toISOString(),reviewedBy:approvedExam.userId};}
  const officialAllowedGate = validateExamForExport(approvedExam, 'student_exam', '101', {
    exportApprovalMode: 'official'
  });
  assert.equal(officialAllowedGate.canExport, true);

  const officialHtml = buildPrintableExamHtml(approvedExam, 'student_exam', {
    exportApprovalMode: 'official'
  });
  assert.ok(!officialHtml.includes('BẢN NHÁP – CHƯA PHÊ DUYỆT'));
  assert.ok(!officialHtml.includes('Đây là bản nháp do AI hỗ trợ'));

  const matrixOnlyGate = validateExamForExport(
    { ...unapprovedExam, workflowStatus: 'Chưa tạo hoàn tất' },
    'matrix',
    '101',
    { exportApprovalMode: 'draft' }
  );
  assert.equal(matrixOnlyGate.canExport, true);

  const docxBytes = generateExamDocxBytes(approvedExam, 'student_exam', undefined, {
    exportApprovalMode: 'official'
  });
  assert.ok(docxBytes.byteLength > 1000);
});

test('OBJECTIVE_QUESTION_TYPES includes short_answer and ensureVisualsForQuestionsRequiringDiagrams generates print-safe SVG', () => {
  assert.ok((OBJECTIVE_QUESTION_TYPES as readonly string[]).includes('short_answer'));

  const chartQ: QuestionItem = {
    id: 'q-chart-1',
    order: 1,
    type: 'mcq',
    level: 2,
    topic: 'Một số yếu tố thống kê và xác suất',
    content: 'Quan sát biểu đồ cột dưới đây về số cây của Tổ 1 (15 cây), Tổ 2 (20 cây), Tổ 3 (10 cây). Hỏi Tổ 2 trồng nhiều hơn Tổ 3 bao nhiêu cây?',
    options: [
      { id: 'A', text: '5 cây' },
      { id: 'B', text: '10 cây' },
      { id: 'C', text: '15 cây' },
      { id: 'D', text: '25 cây' }
    ],
    correctOption: 'B',
    score: 1,
    chartData: {
      labels: ['Tổ 1', 'Tổ 2', 'Tổ 3'],
      values: [15, 20, 10],
      unit: 'cây',
      yAxisTitle: 'Số cây'
    },
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đã kiểm chứng bằng thuật toán'
  };

  const enhanced = ensureVisualsForQuestionsRequiringDiagrams([chartQ]);
  const svg = enhanced[0].svgDiagram?.svgMarkup || enhanced[0].diagramSvg || '';
  assert.ok(svg.includes('<svg'));
  assert.ok(!svg.includes('Đáp án'));
});
