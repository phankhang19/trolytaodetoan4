import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyQuestionArithmetic,
  verifyPedagogicalLevelAlignment,
  checkHistoricalDuplicates,
  areQuestionsDuplicate,
  validateExamScore,
  verifyQuestionLearningObjectiveAlignment,
  auditWholeExamDiversity,
  validateExamForExport,
  computeMatrixIntegrityHash,
  enforceExamDurationLimit,
  getShuffledMatchingPresentation,
  verifyDiagramDataAgainstQuestion
} from './exam-rules';
import { computeExamContentSignature } from './exam-context';
import {
  buildConfiguredFallbackExam,
  buildSlotQuestionVariation,
  generateInitialMatrixDraft,
  expandMatrixToSlots,
  buildAutoSvgDiagramForQuestion
} from './curriculum-data';
import { parseExcelBufferToStructuredData } from './excel-question-bank';
import { QuestionItem, GradingItem, MathExam, ExamConfig, QuestionType } from './types';

// =========================================================================
// TEST SUITE 1: Missing Charts & Geometry Visual Safeguards (Requirement 7 & 13)
// =========================================================================
test('Safeguard: flags error when question refers to a chart or diagram but has no visual', () => {
  const missingChartQuestion: QuestionItem = {
    id: 'q-chart-err',
    order: 5,
    type: 'mcq',
    level: 2,
    topic: 'Một số yếu tố Thống kê và Xác suất',
    content: 'Quan sát biểu đồ cột hình bên và cho biết lớp 4A trồng được bao nhiêu cây hoa?',
    options: [
      { id: 'A', text: '35 cây' },
      { id: 'B', text: '40 cây' },
      { id: 'C', text: '45 cây' },
      { id: 'D', text: '50 cây' }
    ],
    correctOption: 'B',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm tra'
    // Notice: no svgDiagram, no customImageUrl, no diagramSvg
  };

  const grading: GradingItem = {
    questionId: 'q-chart-err',
    questionOrder: 5,
    answerSummary: 'Chọn phương án B (40 cây)',
    detailedSolution: 'Dựa vào biểu đồ, lớp 4A trồng được 40 cây.',
    score: 0.5
  };

  const result = verifyQuestionArithmetic(missingChartQuestion, grading);
  assert.equal(result.status, 'failed');
  assert.ok(
    result.errors.some((e) => e.includes('chưa có hình ảnh/biểu đồ đính kèm')),
    `Expected missing visual error, got: ${result.errors.join('; ')}`
  );
});

test('Safeguard: flags error when geometry question requires observing a shape but has no visual', () => {
  const missingGeometryQuestion: QuestionItem = {
    id: 'q-geom-err',
    order: 3,
    type: 'mcq',
    level: 1,
    topic: 'Hình học và Đo lường',
    content: 'Quan sát hình vẽ dưới đây, góc đỉnh O cạnh OA, OB là góc gì?',
    options: [
      { id: 'A', text: 'Góc nhọn' },
      { id: 'B', text: 'Góc vuông' },
      { id: 'C', text: 'Góc tù' },
      { id: 'D', text: 'Góc bẹt' }
    ],
    correctOption: 'C',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm tra'
  };

  const grading: GradingItem = {
    questionId: 'q-geom-err',
    questionOrder: 3,
    answerSummary: 'Chọn phương án C (Góc tù)',
    detailedSolution: 'Góc đỉnh O lớn hơn góc vuông nên là góc tù.',
    score: 0.5
  };

  const result = verifyQuestionArithmetic(missingGeometryQuestion, grading);
  assert.equal(result.status, 'failed');
  assert.ok(
    result.errors.some((e) => e.includes('chưa có hình ảnh/biểu đồ đính kèm')),
    `Expected missing visual error, got: ${result.errors.join('; ')}`
  );
});

test('Safeguard: passes when chart or geometry question includes valid SVG diagram', () => {
  const validChartQuestion: QuestionItem = {
    id: 'q-chart-ok',
    order: 5,
    type: 'mcq',
    level: 2,
    topic: 'Một số yếu tố Thống kê và Xác suất',
    content: 'Quan sát biểu đồ cột dưới đây và cho biết lớp 4A trồng được bao nhiêu cây?',
    options: [
      { id: 'A', text: '35 cây' },
      { id: 'B', text: '40 cây' },
      { id: 'C', text: '45 cây' },
      { id: 'D', text: '50 cây' }
    ],
    correctOption: 'B',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt',
    svgDiagram: {
      category: 'bar_chart',
      caption: 'Biểu đồ số cây trồng của khối lớp 4',
      svgMarkup: '<svg viewBox="0 0 280 150"><rect x="50" y="20" width="30" height="100"/></svg>'
    }
  };

  const validChartGrading: GradingItem = {
    questionId: 'q-chart-ok',
    questionOrder: 5,
    answerSummary: 'Chọn phương án B (40 cây)',
    detailedSolution: 'Dựa vào biểu đồ cột, số cây lớp 4A trồng được là 40 cây.',
    score: 0.5
  };

  const result = verifyQuestionArithmetic(validChartQuestion, validChartGrading);
  assert.notEqual(result.status, 'failed');
});

// =========================================================================
// TEST SUITE 2: Diagram Answer Spoiler Safeguard (Requirement 7 & 13)
// =========================================================================
test('Safeguard: flags error when diagram SVG contains answer spoiler or solution text', () => {
  const spoilerQuestion: QuestionItem = {
    id: 'q-spoiler',
    order: 4,
    type: 'mcq',
    level: 1,
    topic: 'Hình học và Đo lường',
    content: 'Hình vẽ bên dưới là hình gì?',
    options: [
      { id: 'A', text: 'Hình bình hành' },
      { id: 'B', text: 'Hình chữ nhật' },
      { id: 'C', text: 'Hình thoi' },
      { id: 'D', text: 'Hình thang' }
    ],
    correctOption: 'C',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm tra',
    svgDiagram: {
      category: 'geometry',
      caption: 'Hình minh họa',
      // Leaking the answer inside the SVG!
      svgMarkup: '<svg><polygon points="50,10 90,50 50,90 10,50"/><text>Đáp án là Hình thoi</text></svg>'
    }
  };

  const grading: GradingItem = {
    questionId: 'q-spoiler',
    questionOrder: 4,
    answerSummary: 'Chọn phương án C (Hình thoi)',
    detailedSolution: 'Hình đã cho là hình thoi.',
    score: 0.5
  };

  const result = verifyQuestionArithmetic(spoilerQuestion, grading);
  assert.equal(result.status, 'failed');
  assert.ok(
    result.errors.some((e) => e.includes('tiết lộ đáp án')),
    `Expected spoiler error, got: ${result.errors.join('; ')}`
  );
});

// =========================================================================
// TEST SUITE 3: Sequence Repetition / Erratic Anomaly Detection (Requirement 13)
// =========================================================================
test('Safeguard: catches erratic sequences like 12, 15, 14, 19 with abnormal jumps', () => {
  const erraticSeqQuestion: QuestionItem = {
    id: 'q-seq-err',
    order: 2,
    type: 'mcq',
    level: 2,
    topic: 'Số và phép tính',
    content: 'Cho dãy số cách đều: 12, 15, 14, 19. Số tiếp theo là số nào?',
    options: [
      { id: 'A', text: '20' },
      { id: 'B', text: '21' },
      { id: 'C', text: '22' },
      { id: 'D', text: '23' }
    ],
    correctOption: 'B',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm tra'
  };

  const grading: GradingItem = {
    questionId: 'q-seq-err',
    questionOrder: 2,
    answerSummary: 'Chọn phương án B (21)',
    detailedSolution: 'Số cần tìm là 21.',
    score: 0.5
  };

  const result = verifyQuestionArithmetic(erraticSeqQuestion, grading);
  assert.equal(result.status, 'failed');
  assert.ok(
    result.errors.some((e) => e.includes('biến động không đồng nhất')),
    `Expected sequence anomaly error, got: ${result.errors.join('; ')}`
  );
});

// =========================================================================
// TEST SUITE 4: Rubric Answer Contradiction Checks (Requirement 8, 10 & 13)
// =========================================================================
test('Safeguard: detects contradiction between MCQ correct option and grading guide', () => {
  const mcqQuestion: QuestionItem = {
    id: 'q-contra',
    order: 1,
    type: 'mcq',
    level: 1,
    topic: 'Số và phép tính',
    content: 'Số chẵn liền sau số 98 là số nào?',
    options: [
      { id: 'A', text: '99' },
      { id: 'B', text: '100' },
      { id: 'C', text: '101' },
      { id: 'D', text: '102' }
    ],
    correctOption: 'B', // Correct is B
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm tra'
  };

  const contradictoryGrading: GradingItem = {
    questionId: 'q-contra',
    questionOrder: 1,
    answerSummary: 'Chọn phương án C (101)', // Contradicts B!
    detailedSolution: 'Số 101 là số cần chọn.',
    score: 0.5
  };

  const result = verifyQuestionArithmetic(mcqQuestion, contradictoryGrading);
  assert.equal(result.status, 'failed');
  assert.ok(
    result.errors.some((e) => e.includes('lệch với Hướng dẫn chấm')),
    `Expected rubric contradiction error, got: ${result.errors.join('; ')}`
  );
});

test('Safeguard: evaluates True/False sub-item statements mathematically against isCorrect', () => {
  const tfQuestion: QuestionItem = {
    id: 'q-tf',
    order: 6,
    type: 'true_false',
    level: 2,
    topic: 'Số và phép tính',
    content: 'Ghi Đ (Đúng) hoặc S (Sai) vào ô trống sau mỗi phép tính:',
    score: 1.0,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm tra',
    trueFalseItems: [
      { id: 'a', statement: '125 × 4 = 500', isCorrect: true, score: 0.25 },
      // 240 : 6 = 40 in reality, but assigned isCorrect: true (math error!)
      { id: 'b', statement: '240 : 6 = 30', isCorrect: true, score: 0.25 },
      { id: 'c', statement: '1 200 + 800 = 2 000', isCorrect: true, score: 0.25 },
      { id: 'd', statement: '5 000 - 1 500 = 3 000', isCorrect: false, score: 0.25 }
    ]
  };

  const grading: GradingItem = {
    questionId: 'q-tf',
    questionOrder: 6,
    answerSummary: 'a) Đ; b) S; c) Đ; d) S',
    detailedSolution: 'a) 125 × 4 = 500 (Đ)\nb) 240 : 6 = 40 khác 30 (S)\nc) 1200 + 800 = 2000 (Đ)\nd) 5000 - 1500 = 3500 khác 3000 (S)',
    score: 1.0
  };

  const result = verifyQuestionArithmetic(tfQuestion, grading);
  assert.equal(result.status, 'failed');
  assert.ok(
    result.errors.some((e) => e.includes('ý b') && e.includes('sai')),
    `Expected True/False math contradiction on item b, got: ${result.errors.join('; ')}`
  );
});

// =========================================================================
// TEST SUITE 5: Level Mismatches per Circular 27/2020 (Requirement 6 & 13)
// =========================================================================
test('Safeguard: rejects trivial direct calculations labeled as Level 3 (Vận dụng)', () => {
  const trivialLevel3Question: QuestionItem = {
    id: 'q-level-mismatch',
    order: 7,
    type: 'essay',
    level: 3, // Incorrectly labeled Level 3 for simple direct calculation
    topic: 'Số và phép tính',
    content: 'Đặt tính rồi tính:\n34 526 + 42 351',
    score: 1.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm tra'
  };

  const check = verifyPedagogicalLevelAlignment(trivialLevel3Question);
  assert.equal(check.isAligned, false);
  assert.equal(check.inferredLevel, 1);
  assert.ok(check.reason?.includes('Mức 3'));
});

// =========================================================================
// TEST SUITE 6: Matrix Slot 1-to-1 Alignment & Score Verification (Requirement 2 & 9)
// =========================================================================
test('Matrix alignment: confirms generated questions match matrix specification exactly', () => {
  const config: ExamConfig = {
    semester: 'HK1',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    learningScope: 'Từ Bài 1 đến Bài 17',
    startLessonId: 1,
    endLessonId: 17,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4
  };
  const matrix = generateInitialMatrixDraft(config);
  const exam = buildConfiguredFallbackExam(config, 'teacher-test', matrix);
  const slots = expandMatrixToSlots(exam.matrix, exam.config);

  assert.equal(exam.questions.length, slots.length);
  assert.equal(validateExamScore(exam.questions, 10).isValid, true);

  for (let i = 0; i < exam.questions.length; i++) {
    const q = exam.questions[i];
    const s = slots[i];
    const qTypeNorm = q.type === 'word_problem' || q.type === 'vertical_calc' ? 'essay' : q.type;
    const sTypeNorm = s.type === 'word_problem' || s.type === 'vertical_calc' ? 'essay' : s.type;
    assert.equal(qTypeNorm, sTypeNorm, `Question ${q.order} type mismatch with slot`);
    assert.equal(q.level, s.level, `Question ${q.order} level mismatch with slot`);
    assert.ok(Math.abs(q.score - s.score) < 0.01, `Question ${q.order} score mismatch`);
  }
});

// =========================================================================
// TEST SUITE 7: Cross-Exam Historical Duplication & Multi-run Diversity (Requirement 4 & 12)
// =========================================================================
test('Historical duplicates: detects identical algebraic structure even with changed numbers', () => {
  const qA: QuestionItem = {
    id: 'qa',
    order: 1,
    type: 'essay',
    level: 3,
    topic: 'Số và phép tính',
    content: 'Tính giá trị bằng cách thuận tiện nhất: 25 × 4 + 25 × 6',
    score: 1.0,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };

  const qB: QuestionItem = {
    id: 'qb',
    order: 1,
    type: 'essay',
    level: 3,
    topic: 'Số và phép tính',
    content: 'Tính giá trị bằng cách thuận tiện nhất: 36 × 3 + 36 × 7',
    score: 1.0,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };

  const dup = areQuestionsDuplicate(qA, qB);
  assert.equal(dup.isStructuralDuplicate, true);
  assert.equal(dup.structureSignature, 'ALGEBRA:A*B+A*C');

  const historyCheck = checkHistoricalDuplicates(qB, [
    {
      id: 'prior-exam',
      title: 'Đề kiểm tra Giữa kì 1 Năm trước',
      questions: [qA]
    } as unknown as MathExam
  ]);

  assert.equal(historyCheck.hasDuplicate, true);
  assert.equal(historyCheck.duplicateType, 'structural');
  assert.ok(historyCheck.message?.includes('ALGEBRA:A*B+A*C'));
});

test('Multi-run diversity: Codes 101 and 102 share approved matrix but have distinct questions', () => {
  const config: ExamConfig = {
    semester: 'HK1',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    learningScope: 'Từ Bài 1 đến Bài 17',
    startLessonId: 1,
    endLessonId: 17,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4
  };

  const matrix = generateInitialMatrixDraft(config, { variationSeed: 101 });

  const exam101 = buildConfiguredFallbackExam(config, 'teacher-test', matrix, {
    generationSeed: 'seed-code-101'
  });

  const fps101 = exam101.questions.map((q) => q.content.slice(0, 30));

  const exam102 = buildConfiguredFallbackExam(config, 'teacher-test', matrix, {
    generationSeed: 'seed-code-102',
    excludeFingerprints: fps101
  });

  assert.equal(exam101.questions.length, exam102.questions.length);

  // Check that questions are meaningfully different
  let identicalCount = 0;
  for (let i = 0; i < exam101.questions.length; i++) {
    const q1 = exam101.questions[i];
    const q2 = exam102.questions[i];
    if (q1.content.trim() === q2.content.trim()) {
      identicalCount++;
    }
  }

  // Not identical
  assert.ok(identicalCount < exam101.questions.length * 0.5, 'Expected code 101 and 102 to have diverse questions');
});

// =========================================================================
// TEST SUITE 8: Learning Objective Alignment, Whole-Exam Diversity, & Export Gate (Items 25, 26, 27)
// =========================================================================

test('Learning objective alignment: detects topic mismatch with matrix slot', () => {
  const wrongTopicQ: QuestionItem = {
    id: 'q-wrong-lo',
    order: 3,
    type: 'mcq',
    level: 1,
    topic: 'Số và phép tính',
    content: 'Kết quả của phép tính 245 + 155 là bao nhiêu?',
    options: [
      { id: 'A', text: '300' },
      { id: 'B', text: '400' },
      { id: 'C', text: '500' },
      { id: 'D', text: '600' }
    ],
    correctOption: 'B',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };

  const alignment = verifyQuestionLearningObjectiveAlignment(wrongTopicQ, {
    topic: 'Một số yếu tố Thống kê và Xác suất',
    subtopic: 'Biểu đồ cột',
    learningObjective: 'Đọc và mô tả được các số liệu ở dạng biểu đồ cột.',
    lessonIds: [33]
  });

  assert.equal(alignment.isAligned, false);
  assert.ok(alignment.reason?.includes('Thống kê') || alignment.reason?.includes('Mạch kiến thức'));
});

test('Auto SVG generation: generates accurate SVG diagram when question requires observing a shape/chart', () => {
  const chartQ: QuestionItem = {
    id: 'q-auto-svg',
    order: 5,
    type: 'mcq',
    level: 2,
    topic: 'Một số yếu tố Thống kê và Xác suất',
    content: 'Quan sát biểu đồ cột dưới đây cho biết số cây hoa của khối 4: 35, 40, 45.',
    options: [
      { id: 'A', text: '35' },
      { id: 'B', text: '40' },
      { id: 'C', text: '45' },
      { id: 'D', text: '50' }
    ],
    correctOption: 'C',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm tra'
  };

  const svg = buildAutoSvgDiagramForQuestion(chartQ);
  assert.ok(svg, 'Expected auto SVG diagram to be generated');
  assert.equal(svg?.category, 'bar_chart');
  assert.ok(svg?.svgMarkup.includes('<svg'), 'Expected valid SVG markup');
});

test('Matching column derangement: Column B is deterministically shuffled so no pair sits on the same row', () => {
  const pairs = [
    { id: '1', leftText: '3 yến 5 kg', rightText: '35 kg', score: 0.25 },
    { id: '2', leftText: '4 tạ 2 yến', rightText: '420 kg', score: 0.25 },
    { id: '3', leftText: '2 tấn 5 tạ', rightText: '2 500 kg', score: 0.25 },
    { id: '4', leftText: '6 000 g', rightText: '6 kg', score: 0.25 }
  ];
  const pres = getShuffledMatchingPresentation(pairs, 'q-matching-4');
  assert.equal(pres.leftItems.length, 4);
  assert.equal(pres.rightItems.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.notEqual(
      pres.rightItems[i].originalPairId,
      pres.leftItems[i].pairId,
      `Row ${i + 1} must not have the matching pair directly across on the same row`
    );
  }
  assert.ok(pres.answerSummary.includes('A nối với'));
});

test('CSV Question Bank parser: parses real CSV rows into structured PersonalQuestionBankItem[]', () => {
  const csvContent = [
    'Bài,Chủ đề,Yêu cầu cần đạt,Mức độ,Dạng câu,Điểm,Nội dung,A,B,C,D,Đáp án,Lời giải',
    '12,Số và phép tính,Đọc viết số tự nhiên nhiều chữ số,1,TN,0.5,"Số gồm 5 triệu, 3 trăm nghìn viết là:",5 300 000,5 030 000,5 003 000,5 300 00,A,Chọn phương án A (5 300 000)'
  ].join('\n');

  const parsed = parseExcelBufferToStructuredData(Buffer.from(csvContent, 'utf-8'), 'ngan-hang.csv');
  assert.equal(parsed.questionBankItems.length, 1);
  assert.equal(parsed.questionBankItems[0].question.lessonId, 12);
  assert.equal(parsed.questionBankItems[0].question.level, 1);
  assert.equal(parsed.questionBankItems[0].question.correctOption, 'A');
});

test('Export validation & Content signature: tracks offending questions and detects answer/rubric edits', () => {
  const config: ExamConfig = {
    semester: 'HK1',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    learningScope: 'Từ Bài 1 đến Bài 17',
    startLessonId: 1,
    endLessonId: 17,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4
  };
  const exam = buildConfiguredFallbackExam(config, 'teacher-test');
  const sig1 = computeExamContentSignature(
    exam.questions,
    exam.matrix,
    exam.workflowStatus,
    exam.gradingGuide
  );

  // Modify only the grading guide answer summary -> signature must change!
  const modifiedExam: MathExam = {
    ...exam,
    gradingGuide: exam.gradingGuide.map((g, i) =>
      i === 0 ? { ...g, answerSummary: 'Đáp án mới thay đổi' } : g
    )
  };
  const sig2 = computeExamContentSignature(
    modifiedExam.questions,
    modifiedExam.matrix,
    modifiedExam.workflowStatus,
    modifiedExam.gradingGuide
  );
  assert.notEqual(sig1, sig2, 'Expected signature to change when grading rubric changes');

  // Whole exam diversity audit
  const diversity = auditWholeExamDiversity(exam);
  assert.equal(typeof diversity.isDiverse, 'boolean');

  // Export validation
  const expVal = validateExamForExport(exam);
  assert.ok(Array.isArray(expVal.offendingQuestionOrders));
});

test('Matrix slotSpecs: supports all 7 question types per slot and binds them into integrity hash', () => {
  const allTypes: QuestionType[] = [
    'mcq',
    'true_false',
    'matching',
    'fill_blank',
    'short_answer',
    'vertical_calc',
    'essay'
  ];

  const config: ExamConfig = {
    semester: 'HK1',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    learningScope: 'Từ Bài 1 đến Bài 17',
    startLessonId: 1,
    endLessonId: 17,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 5,
    essayCount: 2
  };

  const baseMatrix = generateInitialMatrixDraft(config);
  let slotCursor = 0;
  const customMatrix = baseMatrix.map((row) => ({
    ...row,
    slotSpecs: (row.slotSpecs || []).map((spec) => {
      const assignedType = allTypes[slotCursor % allTypes.length];
      const idx = slotCursor + 1;
      slotCursor += 1;
      return {
        ...spec,
        type: assignedType,
        learningObjective: `Yêu cầu cần đạt câu ${idx}`
      };
    })
  }));

  const slots = expandMatrixToSlots(customMatrix, config);
  assert.equal(slots.length, 7);
  const slotTypesSet = new Set(slots.map((s) => s.type));
  for (const t of allTypes) {
    assert.equal(slotTypesSet.has(t), true, `Expected slot type ${t} to be preserved`);
  }

  const hash1 = computeMatrixIntegrityHash(customMatrix, config, 1);
  const modifiedMatrix = customMatrix.map((r, rIdx) =>
    rIdx === 0 && r.slotSpecs && r.slotSpecs.length > 0
      ? {
          ...r,
          slotSpecs: r.slotSpecs.map((s, sIdx) =>
            sIdx === 0 ? { ...s, type: 'matching' as QuestionType } : s
          )
        }
      : r
  );
  const hash2 = computeMatrixIntegrityHash(modifiedMatrix, config, 1);
  assert.notEqual(hash1, hash2, 'Integrity hash must change when any slot type changes');
});

test('Sum-and-Difference YCCĐ alignment & SVG Diagram programmatic verification', () => {
  const sumDiffSlot = {
    slotId: 'slot-sum-diff',
    order: 8,
    rowId: 'r-sum-diff',
    topic: 'Số và phép tính',
    subtopic: 'Bài 26: Tìm hai số khi biết tổng và hiệu của hai số đó',
    learningObjective: 'Giải được bài toán thực tế tìm hai số khi biết tổng và hiệu của hai số đó',
    level: 2 as const,
    type: 'essay' as const,
    score: 2,
    lessonIds: [26]
  };
  // Even when maxLesson is 17, an explicit sum-and-difference slot must generate a real sum-and-difference question
  const generated = buildSlotQuestionVariation(sumDiffSlot, 1, 17, 1, 26);
  const alignCheck = verifyQuestionLearningObjectiveAlignment(
    generated.question,
    sumDiffSlot
  );
  assert.equal(alignCheck.isAligned, true, alignCheck.reason);

  // Verify that a plain convenient-sum question fails the sum-and-difference YCCĐ check
  const plainSumQ: QuestionItem = {
    ...generated.question,
    content: 'Tính bằng cách thuận tiện nhất: 1 250 + 3 400 + 750 + 600'
  };
  const failedAlign = verifyQuestionLearningObjectiveAlignment(
    plainSumQ,
    sumDiffSlot
  );
  assert.equal(failedAlign.isAligned, false);

  // Verify programmatic SVG diagram data check
  const validSvg = buildAutoSvgDiagramForQuestion({
    ...generated.question,
    topic: 'Một số yếu tố Thống kê và Xác suất',
    content: 'Biểu đồ cột dưới đây cho biết số quyển vở của 3 tổ: 35, 40, 45.'
  });
  assert.ok(validSvg);
  const diagCheck = verifyDiagramDataAgainstQuestion(
    {
      ...generated.question,
      content: 'Biểu đồ cột dưới đây cho biết số quyển vở của 3 tổ: 35, 40, 45.'
    },
    validSvg.svgMarkup
  );
  assert.equal(diagCheck.isValid, true, diagCheck.issues.join('; '));
});

test('Duration limit enforcement: trims multi-part sub-items when estimated completion time exceeds durationMinutes', () => {
  const config: ExamConfig = {
    semester: 'HK1',
    examType: '15_min',
    durationMinutes: 15, // Short 15-minute test
    totalPoints: 10,
    format: 'mcq_and_essay',
    learningScope: 'Từ Bài 1 đến Bài 17',
    startLessonId: 1,
    endLessonId: 17,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4
  };
  const draftExam = buildConfiguredFallbackExam(config, 'teacher-test');
  const overloadedExam: MathExam = {
    ...draftExam,
    durationMinutes: 15,
    questions: draftExam.questions.map((q) =>
      q.type === 'essay'
        ? {
            ...q,
            content: 'Bài toán:\na) Tính tổng của 24 500 và 15 500.\nb) Tính hiệu của hai số đó.'
          }
        : q
    )
  };
  const adjusted = enforceExamDurationLimit(overloadedExam);
  assert.equal(adjusted.adjusted, true);
  assert.ok(adjusted.adjustmentNotes.length > 0);
});


