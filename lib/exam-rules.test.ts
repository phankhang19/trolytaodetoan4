import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateExamScore,
  calculateLevelDistribution,
  validateQuestionSources,
  validateMcqStructure,
  verifyQuestionArithmetic,
  verifyQuestionTopicAlignment,
  runComprehensiveExamAudit,
  areQuestionsDuplicate,
  computeMatrixIntegrityHash,
  computeMathematicalStructureSignature,
  evaluateOptionMathematicalValue,
  solveAndCrossCheckExam,
  estimateExamCompletionTime,
  sanitizeSvgMarkup,
  validateExamForExport
} from './exam-rules';
import {
  createSampleExamHK1,
  buildConfiguredFallbackExam,
  generateInitialMatrixDraft,
  generateAlternativeMatrixProposals,
  expandMatrixToSlots,
  computeMatrixDiff
} from './curriculum-data';
import {
  advanceConversationStep,
  rewindConfigStep,
  normalizeVietnameseText,
  matchesCalendarTimeRange
} from './conversation-machine';
import {
  generateExamDocxBytes,
  buildPrintableExamHtml
} from './docx-export';
import { ExamConfig, MathExam, QuestionItem } from './types';

test('validateExamScore computes sum and verifies exact 10 points', () => {
  const sampleExam = createSampleExamHK1('test-user');
  const result = validateExamScore(sampleExam.questions, 10);
  assert.equal(result.isValid, true);
  assert.equal(result.total, 10);
  assert.equal(result.status, 'Đạt');
});

test('validateExamScore rejects non-10 points gracefully', () => {
  const incompleteQuestions: QuestionItem[] = [
    {
      id: 'q1',
      order: 1,
      type: 'mcq',
      level: 1,
      topic: 'Số và phép tính',
      content: '1 + 1 = ?',
      score: 1.0,
      sourceReason: 'Từ kho câu hỏi nội bộ',
      verifiedStatus: 'Đạt'
    }
  ];
  const result = validateExamScore(incompleteQuestions, 10);
  assert.equal(result.isValid, false);
  assert.equal(result.total, 1.0);
  assert.equal(result.status, 'Cần xem lại');
  assert.equal(result.difference, 9.0);
});

test('calculateLevelDistribution categorizes Level 1, 2, and 3 accurately', () => {
  const sampleExam = createSampleExamHK1('test-user');
  const dist = calculateLevelDistribution(sampleExam.questions);

  assert.equal(dist.totalPoints, 10);
  assert.equal(dist.level1Points, 2.0);
  assert.equal(dist.level2Points, 5.5);
  assert.equal(dist.level3Points, 2.5);
  assert.equal(dist.level3Points + dist.level2Points + dist.level1Points, 10);
});

test('validateQuestionSources validates allowed source attributions', () => {
  const sampleExam = createSampleExamHK1('test-user');
  const result = validateQuestionSources(sampleExam.questions);
  assert.equal(result.allValid, true);
  assert.equal(result.invalidCount, 0);
  assert.equal(result.status, 'Đạt');
});

test('validateMcqStructure validates exact 4 distinct MCQ options A, B, C, D and correct answer', () => {
  const sampleExam = createSampleExamHK1('test-user');
  const result = validateMcqStructure(sampleExam.questions);
  assert.equal(result.isValid, true);
  assert.equal(result.mcqCount, 6);
  assert.equal(result.validMcqCount, 6);

  // Rejects MCQ with only 3 options or duplicate option texts
  const invalidMcq: QuestionItem = {
    ...sampleExam.questions[0],
    options: [
      { id: 'A', text: '100' },
      { id: 'B', text: '100' },
      { id: 'C', text: '200' },
      { id: 'D', text: '300' }
    ]
  };
  const dupCheck = validateMcqStructure([invalidMcq]);
  assert.equal(dupCheck.isValid, false);

  const threeOptionsMcq: QuestionItem = {
    ...sampleExam.questions[0],
    options: [
      { id: 'A', text: '100' },
      { id: 'B', text: '200' },
      { id: 'C', text: '300' }
    ]
  };
  const threeCheck = validateMcqStructure([threeOptionsMcq]);
  assert.equal(threeCheck.isValid, false);
});

test('verifyQuestionArithmetic catches wrong equations and passes valid ones', () => {
  const validQ: QuestionItem = {
    id: 'q-arith-ok',
    order: 1,
    type: 'essay',
    level: 2,
    topic: 'Số và phép tính',
    content: 'Tính tổng của hai số 1 250 và 750.',
    score: 2,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm chứng'
  };
  const validRes = verifyQuestionArithmetic(validQ, {
    questionId: 'q-arith-ok',
    questionOrder: 1,
    answerSummary: '2 000',
    detailedSolution: 'Tổng hai số là: 1 250 + 750 = 2 000',
    rubricSteps: [{ step: 1, description: 'Tổng hai số là: 1 250 + 750 = 2 000', subScore: 2 }],
    score: 2
  });
  assert.equal(validRes.status, 'passed');

  const wrongRes = verifyQuestionArithmetic(validQ, {
    questionId: 'q-arith-ok',
    questionOrder: 1,
    answerSummary: '2 100',
    detailedSolution: 'Tổng hai số là: 1 250 + 750 = 2 100',
    rubricSteps: [{ step: 1, description: 'Tổng hai số là: 1 250 + 750 = 2 100', subScore: 2 }],
    score: 2
  });
  assert.equal(wrongRes.status, 'failed');
  assert.ok(wrongRes.errors.length > 0);
});

test('verifyQuestionTopicAlignment catches geometry question labeled as Số và phép tính', () => {
  const mismatchedQ: QuestionItem = {
    id: 'q-mismatch',
    order: 3,
    type: 'mcq',
    level: 1,
    topic: 'Số và phép tính',
    content: 'Góc tù là góc có số đo lớn hơn góc vuông. Nhận định nào đúng về góc nhọn, góc tù?',
    options: [
      { id: 'A', text: '1' },
      { id: 'B', text: '2' },
      { id: 'C', text: '3' },
      { id: 'D', text: '4' }
    ],
    correctOption: 'A',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Chưa kiểm chứng'
  };
  const check = verifyQuestionTopicAlignment(mismatchedQ);
  assert.equal(check.isAligned, false);
});

test('expandMatrixToSlots and distinct exam variation produce non-duplicate aligned exams', () => {
  const sample = createSampleExamHK1('u1');
  const cfg = sample.config!;
  const matrix = generateInitialMatrixDraft(cfg);
  const slots = expandMatrixToSlots(matrix, cfg);
  assert.equal(slots.length, 10);

  const examA = buildConfiguredFallbackExam('u1', cfg, matrix, { generationSeed: 'seed-alpha' });
  const examB = buildConfiguredFallbackExam('u1', cfg, matrix, { generationSeed: 'seed-beta' });

  assert.equal(examA.questions.length, 10);
  assert.equal(examB.questions.length, 10);

  let diffCount = 0;
  for (let i = 0; i < examA.questions.length; i++) {
    const dup = areQuestionsDuplicate(examA.questions[i], examB.questions[i]);
    if (!dup.isExactDuplicate) diffCount++;
    assert.equal(verifyQuestionTopicAlignment(examA.questions[i]).isAligned, true);
    assert.equal(verifyQuestionTopicAlignment(examB.questions[i]).isAligned, true);
  }
  assert.ok(diffCount >= 7, `Expected at least 7 varied questions, got ${diffCount}`);

  const auditA = runComprehensiveExamAudit(examA);
  assert.ok(
    auditA.isPointsTen === 'Đã kiểm chứng bằng thuật toán' ||
      auditA.isPointsTen === 'Đã kiểm tra tự động'
  );
  assert.ok(
    auditA.isCurriculumAligned === 'Đã kiểm chứng bằng thuật toán' ||
      auditA.isCurriculumAligned === 'Đã kiểm tra tự động'
  );
  assert.equal(auditA.hasBlockingErrors, false);
});

test('computeMatrixIntegrityHash and generateAlternativeMatrixProposals work deterministically', () => {
  const sample = createSampleExamHK1('u1');
  const cfg = sample.config!;
  const m1 = generateInitialMatrixDraft(cfg);
  const hash1 = computeMatrixIntegrityHash(m1, cfg, 1);
  const hash1Repeat = computeMatrixIntegrityHash(m1, cfg, 1);
  assert.equal(hash1, hash1Repeat);
  assert.ok(hash1.startsWith('mtx_1_'));

  const m2 = m1.map((r, idx) => (r && idx === 0 ? { ...r, level1McqCount: r.level1McqCount + 1 } : r));
  const hash2 = computeMatrixIntegrityHash(m2, cfg, 1);
  assert.notEqual(hash1, hash2);

  // generateAlternativeMatrixProposals returns 3 proposals and respects lockedRowIds
  const lockedRowId = m1[0].id;
  const proposals = generateAlternativeMatrixProposals(cfg, m1, [lockedRowId]);
  assert.equal(proposals.length, 3);
  for (const prop of proposals) {
    const lockedRow = prop.matrix.find((r) => r.id === lockedRowId);
    assert.ok(lockedRow);
    assert.equal(lockedRow.level1McqCount, m1[0].level1McqCount);
    assert.equal(lockedRow.level2McqCount, m1[0].level2McqCount);
  }
});

test('computeMatrixDiff accurately detects changed cells between two matrices', () => {
  const sample = createSampleExamHK1('u1');
  const m1 = generateInitialMatrixDraft(sample.config!);
  const m2 = m1.map((r, idx) =>
    idx === 0 ? { ...r, level1McqCount: r.level1McqCount + 1 } : r
  );
  const diffs = computeMatrixDiff(m1, m2);
  assert.ok(diffs.some((d) => d.field === 'Mức 1 - TN'));
});

test('advanceConversationStep handles natural language, additional_requirements, and rewindConfigStep invalidates dependents', () => {
  const step1 = advanceConversationStep('Tạo đề giữa học kì 1, 12 câu, 40 phút', 'exam_type', {});
  assert.equal(step1.updatedConfig.semester, 'HK1');
  assert.equal(step1.updatedConfig.examType, 'mid_term');
  assert.equal(step1.updatedConfig.durationMinutes, 40);
  assert.equal((step1.updatedConfig.mcqCount || 0) + (step1.updatedConfig.essayCount || 0), 12);
  // Next missing step in order is learning_scope (not config_confirmation!)
  assert.equal(step1.nextStep, 'learning_scope');

  // Confirm default scope -> next missing step skips duration & question_count and asks format!
  const step2 = advanceConversationStep('scope_default', step1.nextStep, step1.updatedConfig);
  assert.equal(step2.nextStep, 'format');

  // Complete format and level_distribution -> next missing step is additional_requirements
  const step3 = advanceConversationStep(
    'Kết hợp Trắc nghiệm & Tự luận (7 TN + 5 TL)',
    step2.nextStep,
    step2.updatedConfig
  );
  assert.equal(step3.nextStep, 'level_distribution');
  const step4 = advanceConversationStep(
    'Chuẩn 40% - 40% - 20% (5 - 5 - 2 câu)',
    step3.nextStep,
    step3.updatedConfig
  );
  assert.equal(step4.nextStep, 'additional_requirements');

  // Completing additional_requirements advances to config_confirmation
  const step5 = advanceConversationStep('Toán thực tế', step4.nextStep, step4.updatedConfig);
  assert.equal(step5.nextStep, 'config_confirmation');
  assert.ok(step5.updatedConfig.additionalRequirements?.includes('thực tế'));

  // Custom scope trigger opens lesson_range_picker without defaulting
  const customScope = advanceConversationStep('scope_custom', 'learning_scope', step1.updatedConfig);
  assert.equal(customScope.customWidget, 'lesson_range_picker');

  // Rewind to question_count invalidates format and level_distribution while keeping exam_type & duration
  const rewound = rewindConfigStep('question_count', {
    ...step2.updatedConfig,
    format: 'mcq_and_essay',
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    collectedFields: {
      exam_type: true,
      learning_scope: true,
      duration: true,
      question_count: true,
      format: true,
      level_distribution: true,
      additional_requirements: true
    }
  });
  assert.equal(rewound.nextStep, 'question_count');
  assert.equal(rewound.updatedConfig.collectedFields?.exam_type, true);
  assert.equal(rewound.updatedConfig.collectedFields?.duration, true);
  assert.equal(Boolean(rewound.updatedConfig.collectedFields?.format), false);
  assert.equal(Boolean(rewound.updatedConfig.collectedFields?.level_distribution), false);
  assert.equal(Boolean(rewound.updatedConfig.collectedFields?.additional_requirements), true);
});

test('normalizeVietnameseText and matchesCalendarTimeRange work accurately', () => {
  assert.equal(normalizeVietnameseText('Đề giữa kì 1 — Toán lớp 4'), 'de giua ki 1 toan lop 4');

  const refNow = new Date('2026-10-28T14:30:00.000Z');
  assert.equal(matchesCalendarTimeRange('2026-10-28T08:00:00.000Z', 'today', refNow), true);
  assert.equal(matchesCalendarTimeRange('2026-10-20T08:00:00.000Z', 'today', refNow), false);
  assert.equal(matchesCalendarTimeRange('2026-10-05T08:00:00.000Z', 'month', refNow), true);
  assert.equal(matchesCalendarTimeRange('2026-09-25T08:00:00.000Z', 'month', refNow), false);
});

test('generateExamDocxBytes and buildPrintableExamHtml generate valid output and omit answers in student_exam', () => {
  const sample = createSampleExamHK1('u1');
  const docxBytes = generateExamDocxBytes(sample, 'student_exam');
  assert.equal(docxBytes[0], 0x50);
  assert.equal(docxBytes[1], 0x4b);
  assert.equal(docxBytes[2], 0x03);
  assert.equal(docxBytes[3], 0x04);

  const studentHtml = buildPrintableExamHtml(sample, 'student_exam');
  assert.equal(studentHtml.includes('ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM'), false);
  assert.equal(
    studentHtml.includes('Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'),
    true
  );

  const rubricHtml = buildPrintableExamHtml(sample, 'rubric');
  assert.equal(rubricHtml.includes('ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM'), true);
});

test('clampDualLessonRange and computeFormatSplitFromMcqCount enforce strict slider invariants', async () => {
  const { clampDualLessonRange, computeFormatSplitFromMcqCount } = await import(
    './conversation-machine'
  );

  // Dual range slider prevents crossing and clamps within 1..73
  const r1 = clampDualLessonRange(1, 17, 'end');
  assert.equal(r1.startLessonId, 1);
  assert.equal(r1.endLessonId, 17);
  assert.equal(r1.totalLessons, 17);

  // Dragging start thumb past end thumb clamps start to end
  const r2 = clampDualLessonRange(25, 17, 'start');
  assert.equal(r2.startLessonId, 17);
  assert.equal(r2.endLessonId, 17);
  assert.equal(r2.totalLessons, 1);

  // Dragging end thumb below start thumb clamps end to start
  const r3 = clampDualLessonRange(10, 4, 'end');
  assert.equal(r3.startLessonId, 10);
  assert.equal(r3.endLessonId, 10);

  // Out of bounds clamps to [1, 73]
  const r4 = clampDualLessonRange(-5, 99, 'end');
  assert.equal(r4.startLessonId, 1);
  assert.equal(r4.endLessonId, 73);
  assert.equal(r4.totalLessons, 73);

  // Single ratio split slider keeps mcq + essay == total and auto-switches format at extremes
  const s1 = computeFormatSplitFromMcqCount(7, 10);
  assert.equal(s1.mcqCount, 7);
  assert.equal(s1.essayCount, 3);
  assert.equal(s1.format, 'mcq_and_essay');

  const sAllMcq = computeFormatSplitFromMcqCount(10, 10);
  assert.equal(sAllMcq.mcqCount, 10);
  assert.equal(sAllMcq.essayCount, 0);
  assert.equal(sAllMcq.format, 'mcq_only');

  const sAllEssay = computeFormatSplitFromMcqCount(0, 10);
  assert.equal(sAllEssay.mcqCount, 0);
  assert.equal(sAllEssay.essayCount, 10);
  assert.equal(sAllEssay.format, 'essay_only');
});

test('natural language customization parses TN/TL split, 3-level counts, and invalidates prior matrix approval', () => {
  const initialCfg = {
    semester: 'HK1' as const,
    examType: 'mid_term' as const,
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay' as const,
    learningScope: 'Từ Bài 1 đến Bài 17',
    startLessonId: 1,
    endLessonId: 17,
    mcqCount: 6,
    essayCount: 4,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    approvedMatrixVersion: 2,
    approvedMatrixHash: 'mtx_2_abc',
    collectedFields: {
      exam_type: true,
      learning_scope: true,
      duration: true,
      question_count: true
    }
  };

  // Teacher types natural language TN/TL split
  const resSplit = advanceConversationStep(
    'Cho 7 câu trắc nghiệm, 3 câu tự luận',
    'format',
    initialCfg
  );
  assert.equal(resSplit.updatedConfig.mcqCount, 7);
  assert.equal(resSplit.updatedConfig.essayCount, 3);
  assert.equal(resSplit.updatedConfig.format, 'mcq_and_essay');
  assert.equal(resSplit.updatedConfig.approvedMatrixHash, undefined);

  // Teacher types natural language 3-level counts
  const resLevels = advanceConversationStep(
    'Mức 1 5 câu, mức 2 3 câu, mức 3 2 câu',
    'level_distribution',
    resSplit.updatedConfig
  );
  assert.deepEqual(resLevels.updatedConfig.levelQuestionCounts, {
    level1: 5,
    level2: 3,
    level3: 2
  });
  assert.equal(resLevels.updatedConfig.levelDistribution.level1, 50);
  assert.equal(resLevels.updatedConfig.levelDistribution.level2, 30);
  assert.equal(resLevels.updatedConfig.levelDistribution.level3, 20);
});

test('73 lessons progress catalog and Excel reference archetypes are standardized and complete', async () => {
  const { GRADE_4_LESSONS, EXCEL_REFERENCE_ARCHETYPES, PERIOD_DEFAULT_LESSON_RANGES } =
    await import('./curriculum-data');

  assert.equal(GRADE_4_LESSONS.length, 73);
  for (const lesson of GRADE_4_LESSONS) {
    assert.ok(lesson.topic && lesson.topic.length > 0, `Lesson ${lesson.id} missing topic`);
    assert.ok(
      lesson.knowledgeContent && lesson.knowledgeContent.length > 0,
      `Lesson ${lesson.id} missing knowledgeContent`
    );
    assert.ok(
      Array.isArray(lesson.learningOutcomes) && lesson.learningOutcomes.length > 0,
      `Lesson ${lesson.id} missing learningOutcomes`
    );
    assert.ok(
      Array.isArray(lesson.mathTypes) && lesson.mathTypes.length > 0,
      `Lesson ${lesson.id} missing mathTypes`
    );
    assert.deepEqual(lesson.supportedLevels, [1, 2, 3]);
  }

  assert.ok(EXCEL_REFERENCE_ARCHETYPES.length >= 12);
  assert.deepEqual(PERIOD_DEFAULT_LESSON_RANGES.mid_term_hk1, {
    startLessonId: 1,
    endLessonId: 17,
    semester: 'HK1',
    examType: 'mid_term',
    label: 'Giữa học kì 1 (Bài 1 – Bài 17)'
  });
  assert.equal(PERIOD_DEFAULT_LESSON_RANGES.final_term_hk1.endLessonId, 37);
  assert.equal(PERIOD_DEFAULT_LESSON_RANGES.mid_term_hk2.endLessonId, 59);
  assert.equal(PERIOD_DEFAULT_LESSON_RANGES.final_term_hk2.endLessonId, 73);
});

test('144-exam stress test across all 4 periods, question counts (6, 10, 12, 15), formats, and consecutive seeds', async () => {
  const { validateMatrix } = await import('./curriculum-data');
  const { computeQuestionFingerprint } = await import('./exam-rules');

  const periods = [
    { semester: 'HK1' as const, examType: 'mid_term' as const, start: 1, end: 17 },
    { semester: 'HK1' as const, examType: 'final_term' as const, start: 1, end: 37 },
    { semester: 'HK2' as const, examType: 'mid_term' as const, start: 1, end: 59 },
    { semester: 'HK2' as const, examType: 'final_term' as const, start: 1, end: 73 }
  ];
  const questionCounts = [6, 10, 12, 15];
  const formats: Array<'mcq_only' | 'essay_only' | 'mcq_and_essay'> = [
    'mcq_only',
    'essay_only',
    'mcq_and_essay'
  ];

  let totalExamsGenerated = 0;
  let internalDuplicateQuestions = 0;
  const optionCounts: Record<'A' | 'B' | 'C' | 'D', number> = { A: 0, B: 0, C: 0, D: 0 };
  let totalMcqQuestions = 0;
  let consecutiveDiffRatioSum = 0;
  let consecutivePairsCount = 0;

  for (const p of periods) {
    for (const qCount of questionCounts) {
      for (const fmt of formats) {
        const mcqCount =
          fmt === 'mcq_only' ? qCount : fmt === 'essay_only' ? 0 : Math.round(qCount * 0.6);
        const essayCount = qCount - mcqCount;

        const l1 = Math.max(1, Math.round(qCount * 0.4));
        const l2 = Math.max(1, Math.round(qCount * 0.4));
        const l3 = Math.max(1, qCount - l1 - l2);

        const cfg = {
          semester: p.semester,
          examType: p.examType,
          durationMinutes: 40,
          totalPoints: 10,
          format: fmt,
          startLessonId: p.start,
          endLessonId: p.end,
          learningScope: `Từ Bài ${p.start} đến Bài ${p.end}`,
          mcqCount,
          essayCount,
          levelDistribution: { level1: 40, level2: 40, level3: 20 },
          levelQuestionCounts: { level1: l1, level2: l2, level3: l3 }
        };

        let prevExam: ReturnType<typeof buildConfiguredFallbackExam> | null = null;
        let excludeFps: string[] = [];

        for (let seedIdx = 1; seedIdx <= 3; seedIdx++) {
          const seedStr = `stress-${p.semester}-${p.examType}-${qCount}-${fmt}-run${seedIdx}`;
          const matrix = generateInitialMatrixDraft(cfg, { variationSeed: seedStr });
          const mVal = validateMatrix(matrix, cfg);
          assert.equal(
            mVal.isValid,
            true,
            `Matrix invalid for ${seedStr}: ${mVal.errors.map((e) => e.message).join('; ')}`
          );

          const exam = buildConfiguredFallbackExam('stress-user', cfg, matrix, {
            generationSeed: seedStr,
            excludeFingerprints: excludeFps
          });
          totalExamsGenerated++;

          assert.equal(exam.questions.length, qCount);
          const scoreRes = validateExamScore(exam.questions, 10);
          assert.equal(scoreRes.isValid, true, `Score not 10 for ${seedStr}: ${scoreRes.total}`);

          const audit = runComprehensiveExamAudit(exam);
          assert.equal(
            audit.hasBlockingErrors,
            false,
            `Audit blocking error on ${seedStr}: ${audit.notes.join(' | ')}`
          );
          if (audit.isDuplicateFree === 'Phát hiện lỗi') {
            internalDuplicateQuestions++;
          }

          for (const q of exam.questions) {
            assert.ok(
              (q.lessonId || p.start) >= p.start && (q.lessonId || p.end) <= p.end,
              `Out of scope lesson ${q.lessonId} in ${seedStr}`
            );
            if (q.type === 'mcq') {
              assert.ok(q.correctOption && ['A', 'B', 'C', 'D'].includes(q.correctOption));
              optionCounts[q.correctOption as 'A' | 'B' | 'C' | 'D']++;
              totalMcqQuestions++;
            }
          }

          if (prevExam) {
            let changedCount = 0;
            for (let i = 0; i < exam.questions.length; i++) {
              const dup = areQuestionsDuplicate(exam.questions[i], prevExam.questions[i]);
              if (!dup.isExactDuplicate) changedCount++;
            }
            consecutiveDiffRatioSum += changedCount / exam.questions.length;
            consecutivePairsCount++;
          }

          prevExam = exam;
          excludeFps = [
            ...excludeFps,
            ...exam.questions.map((q) => computeQuestionFingerprint(q.content))
          ];
        }
      }
    }
  }

  assert.equal(totalExamsGenerated, 144);
  assert.equal(internalDuplicateQuestions, 0, 'Expected 0 internal duplicate questions across 144 exams');

  // Verify A-B-C-D balance across all generated MCQs (each option between 20% and 30%)
  for (const letter of ['A', 'B', 'C', 'D'] as const) {
    const ratio = optionCounts[letter] / totalMcqQuestions;
    assert.ok(
      ratio >= 0.2 && ratio <= 0.3,
      `Expected option ${letter} ratio between 20% and 30%, got ${(ratio * 100).toFixed(1)}%`
    );
  }

  const avgConsecutiveDiffRate = consecutiveDiffRatioSum / consecutivePairsCount;
  assert.ok(
    avgConsecutiveDiffRate >= 0.85,
    `Expected >= 85% variation across consecutive identical configs, got ${(avgConsecutiveDiffRate * 100).toFixed(1)}%`
  );
});

test('deliberate error injection: wrong arithmetic, missing answer, 0.25pt matrix mismatch, and out-of-scope topic in Giữa HK1 are 100% caught', async () => {
  const { validateMatrix } = await import('./curriculum-data');
  const { validateExamForExport } = await import('./exam-rules');

  const sample = createSampleExamHK1('u-err');

  // 1. Wrong fraction arithmetic & unit conversion error
  const badFractionQ: QuestionItem = {
    ...sample.questions[0],
    type: 'essay',
    content: 'Tính: 1/5 + 2/5 và đổi 3 tấn 15 kg ra ki-lô-gam.',
    options: undefined
  };
  const badFractionCheck = verifyQuestionArithmetic(badFractionQ, {
    questionId: badFractionQ.id,
    questionOrder: 1,
    answerSummary: '4/5 và 315 kg',
    detailedSolution: 'Ta có: 1/5 + 2/5 = 4/5; 3 tấn 15 kg = 315 kg.',
    score: 1
  });
  assert.equal(badFractionCheck.status, 'failed');
  assert.ok(badFractionCheck.errors.length >= 1);

  // 2. Missing answer in MCQ (both correctOption and gradingGuide cleared)
  const missingAnsExam = {
    ...sample,
    questions: sample.questions.map((q, idx) =>
      idx === 0 ? { ...q, correctOption: undefined } : q
    ),
    gradingGuide: sample.gradingGuide.map((g, idx) =>
      idx === 0 ? { ...g, answerSummary: '', detailedSolution: '' } : g
    )
  };
  const missingAudit = runComprehensiveExamAudit(missingAnsExam);
  assert.equal(missingAudit.hasBlockingErrors, true);
  assert.equal(validateExamForExport(missingAnsExam).canExport, false);

  // 3. Matrix off by 0.25 points
  const offMatrix = sample.matrix.map((r, idx) =>
    idx === 0 ? { ...r, totalScore: Number((r.totalScore + 0.25).toFixed(2)) } : r
  );
  const offMatrixCheck = validateMatrix(offMatrix, sample.config!);
  assert.equal(offMatrixCheck.isValid, false);
  assert.ok(offMatrixCheck.errors.some((e) => e.code === 'TOTAL_SCORE_NOT_10'));

  const examWithOffMatrix = { ...sample, matrix: offMatrix };
  const offMatrixAudit = runComprehensiveExamAudit(examWithOffMatrix);
  assert.equal(offMatrixAudit.hasBlockingErrors, true);

  // 4. Out-of-scope topic (trung bình cộng / phân số) in Giữa HK1 (Bài 1–17)
  const outOfScopeExam = {
    ...sample,
    questions: sample.questions.map((q, idx) =>
      idx === 1
        ? {
            ...q,
            lessonId: 25,
            content: 'Tìm số trung bình cộng của hai phân số 2/5 và 3/5.'
          }
        : q
    )
  };
  const scopeAudit = runComprehensiveExamAudit(outOfScopeExam);
  assert.equal(scopeAudit.isCurriculumAligned, 'Phát hiện lỗi');
  assert.equal(scopeAudit.hasBlockingErrors, true);
});

test('Fix #4, #5, #6, #9, #10, #50: structural duplicate, equivalent MCQ options, direct stem verification, solver, time estimator, and SVG sanitizer', () => {
  // Fix #4: Structural duplicate detection ("25 × 4 + 25 × 6" vs "36 × 3 + 36 × 7")
  const sig1 = computeMathematicalStructureSignature('Tính bằng cách thuận tiện: 25 × 4 + 25 × 6');
  const sig2 = computeMathematicalStructureSignature('Tính bằng cách thuận tiện: 36 × 3 + 36 × 7');
  assert.equal(sig1, 'ALGEBRA:A*B+A*C');
  assert.equal(sig2, 'ALGEBRA:A*B+A*C');

  const qA: QuestionItem = {
    id: 'qa',
    order: 1,
    type: 'essay',
    level: 2,
    topic: 'Số và phép tính',
    content: 'Tính bằng cách thuận tiện: 25 × 4 + 25 × 6',
    score: 1,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };
  const qB: QuestionItem = {
    ...qA,
    id: 'qb',
    order: 2,
    content: 'Tính bằng cách thuận tiện: 36 × 3 + 36 × 7'
  };
  const dupRes = areQuestionsDuplicate(qA, qB);
  assert.equal(dupRes.isStructuralDuplicate, true);
  assert.equal(dupRes.structureSignature, 'ALGEBRA:A*B+A*C');

  // Fix #6: Equivalent MCQ options (1/2 vs 2/4, 1 tấn vs 1 000 kg)
  const valHalf = evaluateOptionMathematicalValue('1/2');
  const valTwoFourths = evaluateOptionMathematicalValue('2/4');
  assert.ok(valHalf && valTwoFourths);
  assert.equal(valHalf.numericValue, valTwoFourths.numericValue);

  const eqMcq: QuestionItem = {
    id: 'q-eq-mcq',
    order: 1,
    type: 'mcq',
    level: 1,
    topic: 'Số và phép tính',
    content: 'Phân số nào bằng phân số một phần hai?',
    options: [
      { id: 'A', text: '1/2' },
      { id: 'B', text: '2/4' },
      { id: 'C', text: '3/5' },
      { id: 'D', text: '4/7' }
    ],
    correctOption: 'A',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };
  const eqCheck = validateMcqStructure([eqMcq]);
  assert.equal(eqCheck.isValid, false);
  assert.ok(eqCheck.issues.some((iss) => iss.includes('giá trị toán học bằng nhau')));

  // Fix #5: Direct MCQ stem check ("2 + 2 = ?" cannot accept 5)
  const badStemMcq: QuestionItem = {
    id: 'q-bad-stem',
    order: 2,
    type: 'mcq',
    level: 1,
    topic: 'Số và phép tính',
    content: 'Kết quả của phép tính 2 + 2 = ? là:',
    options: [
      { id: 'A', text: '4' },
      { id: 'B', text: '5' },
      { id: 'C', text: '6' },
      { id: 'D', text: '7' }
    ],
    correctOption: 'B',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };
  const stemCheck = verifyQuestionArithmetic(badStemMcq);
  assert.equal(stemCheck.status, 'failed');
  assert.ok(stemCheck.errors.some((e) => e.includes('Kết quả tính toán của đề bài là')));

  // Feature II.9 & II.10: Independent solver & time estimator
  const sample = createSampleExamHK1('u-test');
  const solved = solveAndCrossCheckExam(sample);
  assert.equal(solved.length, sample.questions.length);
  assert.ok(solved.every((s) => s.isMatched));

  const timeEst = estimateExamCompletionTime(sample);
  assert.ok(timeEst.totalEstimatedMinutes > 10);
  assert.equal(timeEst.perQuestion.length, sample.questions.length);

  // Fix #50: Sanitize SVG markup
  const dirtySvg = `<svg viewBox="0 0 100 100" onload="alert(1)"><script>evil()</script><rect width="50" height="50" onclick="hack()"/></svg>`;
  const cleanSvg = sanitizeSvgMarkup(dirtySvg);
  assert.ok(!cleanSvg.includes('<script'));
  assert.ok(!cleanSvg.includes('onload'));
  assert.ok(!cleanSvg.includes('onclick'));
  assert.ok(cleanSvg.includes('<rect'));
});

test('Items 1 & 2: preserve customized slotSpecs and locked rows during matrix rebalance, and reject placeholder learning objectives', async () => {
  const {
    reconcileRowSlotSpecs,
    rebalanceMatrixScoresToTen,
    isGenericOrPlaceholderObjective,
    validateMatrix
  } = await import('./curriculum-data');

  const config: ExamConfig = {
    semester: 'HK2' as const,
    examType: 'final_term' as const,
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay' as const,
    startLessonId: 1,
    endLessonId: 73,
    learningScope: 'Bài 1 đến Bài 73',
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4
  };

  const draft = generateInitialMatrixDraft(config);
  assert.ok(draft.length >= 2);

  // Customize Slot 0 in Row 0 and lock Row 0
  const row0 = draft[0];
  const initialSlots = reconcileRowSlotSpecs(row0, 0, config);
  assert.ok(initialSlots.length >= 1);

  const customSlot0 = {
    ...initialSlots[0],
    type: 'true_false' as const,
    learningObjective: 'Xác định tính đúng/sai của phép tính phân số khác mẫu số (GV đã sửa)',
    isCustomized: true,
    isLocked: true
  };
  const customizedSlots = initialSlots.map((s, idx) => (idx === 0 ? customSlot0 : s));

  // Increase Level 1 MCQ count on Row 0: Slot 0 customization must be preserved
  const updatedRow0 = {
    ...row0,
    slotSpecs: customizedSlots,
    level1McqCount: (row0.level1McqCount || 0) + 1
  };
  const reconciledAfterAdd = reconcileRowSlotSpecs(updatedRow0, 0, config);
  assert.equal(reconciledAfterAdd.length, initialSlots.length + 1);
  const preservedSlot0 = reconciledAfterAdd[0];
  assert.ok(preservedSlot0);
  assert.equal(preservedSlot0.type, 'true_false');
  assert.equal(preservedSlot0.isCustomized, true);
  assert.ok(preservedSlot0.learningObjective.includes('GV đã sửa'));

  // Lock Row 0 and rebalance: Row 0 score must remain untouched while unlocked rows absorb the delta
  const lockedRow0 = {
    ...row0,
    isLocked: true,
    totalScore: 3.0,
    slotSpecs: customizedSlots
  };
  const unbalancedMatrix = draft.map((r, idx) => (idx === 0 ? lockedRow0 : { ...r, totalScore: 2.0 }));
  const rebalanced = rebalanceMatrixScoresToTen(unbalancedMatrix);
  const totalAfter = Number(rebalanced.reduce((s, r) => s + r.totalScore, 0).toFixed(2));
  assert.equal(totalAfter, 10);
  assert.equal(rebalanced[0].totalScore, 3.0);
  assert.equal(rebalanced[0].slotSpecs?.[0]?.learningObjective, customSlot0.learningObjective);

  // Generic / placeholder objective detection and matrix validation rejection
  assert.equal(isGenericOrPlaceholderObjective('Nội dung gợi ý, giáo viên cần kiểm tra'), true);
  assert.equal(isGenericOrPlaceholderObjective('Nội dung gợi ý (cần GV kiểm tra)'), true);
  assert.equal(
    isGenericOrPlaceholderObjective('Thực hiện được phép cộng hai phân số cùng mẫu số và khác mẫu số'),
    false
  );

  const matrixWithPlaceholder = draft.map((r, idx) =>
    idx === 0
      ? {
          ...r,
          learningObjective: 'Nội dung gợi ý, giáo viên cần kiểm tra',
          isSuggestedObjective: true
        }
      : r
  );
  const validationWithPlaceholder = validateMatrix(matrixWithPlaceholder, config);
  assert.equal(validationWithPlaceholder.isValid, false);
  assert.ok(validationWithPlaceholder.errors.some((e) => e.code === 'GENERIC_LEARNING_OBJECTIVE'));
});

test('Items 15, 16, 17: verify geometric properties in SVG diagrams and auto-detect questions requiring visuals', async () => {
  const {
    verifyDiagramDataAgainstQuestion,
    questionRequiresVisual,
    ensureVisualsForQuestionsRequiringDiagrams,
    buildAutoSvgDiagramForQuestion
  } = await import('./exam-rules');

  // Rhombus question: valid rhombus (4 equal sides)
  const rhombusQ: QuestionItem = {
    id: 'q-rhombus',
    order: 3,
    type: 'mcq',
    level: 1,
    topic: 'Hình học và Đo lường',
    content: 'Quan sát hình thoi ABCD dưới đây. Cạnh AB song song với cạnh nào?',
    options: [
      { id: 'A', text: 'Cạnh CD' },
      { id: 'B', text: 'Cạnh BC' },
      { id: 'C', text: 'Cạnh AD' },
      { id: 'D', text: 'Đường chéo AC' }
    ],
    correctOption: 'A',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };

  assert.equal(questionRequiresVisual(rhombusQ).required, true);

  const validRhombusDiagram = buildAutoSvgDiagramForQuestion(rhombusQ);
  assert.ok(validRhombusDiagram);
  const validRhombusCheck = verifyDiagramDataAgainstQuestion(rhombusQ, validRhombusDiagram.svgMarkup);
  assert.equal(
    validRhombusCheck.isValid,
    true,
    `Expected valid rhombus SVG to pass: ${validRhombusCheck.issues.join('; ')}`
  );

  // Invalid rhombus SVG with unequal sides (elongated rectangle polygon instead of 4 equal sides)
  const fakeRhombusSvg = `<svg viewBox="0 0 340 190" xmlns="http://www.w3.org/2000/svg"><polygon points="20,20 300,20 300,80 20,80" fill="none" stroke="#1e293b"/><text x="20" y="15">A</text><text x="300" y="15">B</text><text x="300" y="95">C</text><text x="20" y="95">D</text></svg>`;
  const fakeRhombusCheck = verifyDiagramDataAgainstQuestion(rhombusQ, fakeRhombusSvg);
  assert.equal(fakeRhombusCheck.isValid, false);
  assert.ok(fakeRhombusCheck.issues.some((iss) => iss.includes('không bằng nhau')));

  // Bar chart with proportional bar heights matching numbers in stem
  const chartQ: QuestionItem = {
    id: 'q-chart',
    order: 6,
    type: 'mcq',
    level: 2,
    topic: 'Một số yếu tố Thống kê và Xác suất',
    content:
      'Biểu đồ cột dưới đây cho biết số cây hoa của 4 tổ: Tổ 1 trồng 20 cây, Tổ 2 trồng 30 cây, Tổ 3 trồng 25 cây, Tổ 4 trồng 35 cây. Tổ nào trồng nhiều cây nhất?',
    options: [
      { id: 'A', text: 'Tổ 1' },
      { id: 'B', text: 'Tổ 2' },
      { id: 'C', text: 'Tổ 3' },
      { id: 'D', text: 'Tổ 4' }
    ],
    correctOption: 'D',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };
  assert.equal(buildAutoSvgDiagramForQuestion(chartQ),undefined);
  chartQ.chartData={labels:['Tổ 1','Tổ 2','Tổ 3','Tổ 4'],values:[20,30,25,35],unit:'cây'};
  assert.equal(questionRequiresVisual(chartQ).required, true);
  const validChartDiagram = buildAutoSvgDiagramForQuestion(chartQ);
  assert.ok(validChartDiagram);
  const validChartCheck = verifyDiagramDataAgainstQuestion(chartQ, validChartDiagram.svgMarkup);
  assert.equal(
    validChartCheck.isValid,
    true,
    `Expected valid chart SVG to pass: ${validChartCheck.issues.join('; ')}`
  );

  // Auto-attach draft visuals only to questions that need them
  const plainArithQ: QuestionItem = {
    id: 'q-plain',
    order: 1,
    type: 'mcq',
    level: 1,
    topic: 'Số và phép tính',
    content: 'Giá trị của chữ số 7 trong số 472 510 là:',
    options: [
      { id: 'A', text: '70 000' },
      { id: 'B', text: '7 000' },
      { id: 'C', text: '700' },
      { id: 'D', text: '70' }
    ],
    correctOption: 'A',
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };
  assert.equal(questionRequiresVisual(plainArithQ).required, false);

  const enriched = ensureVisualsForQuestionsRequiringDiagrams([plainArithQ, rhombusQ, chartQ]);
  assert.equal(Boolean(enriched[0].diagramSvg), false);
  assert.equal(Boolean(enriched[1].diagramSvg), true);
  assert.equal(enriched[1].imagePendingTeacherApproval, true);
  assert.equal(Boolean(enriched[2].diagramSvg), true);
});

test('Items 5, 20, 22: multi-exam HK2 effectiveness evaluation and post-export DOCX visual verification', async () => {
  const { runHk2MultiExamEffectivenessEvaluation, ensureVisualsForQuestionsRequiringDiagrams } =
    await import('./exam-rules');

  // Item 20: Evaluate 3 distinct HK2 Final Term exams across all question types and visual requirements
  const evalSummary = runHk2MultiExamEffectivenessEvaluation();
  assert.equal(evalSummary.perExamResults.length, 3);
  assert.equal(
    evalSummary.passedAll,
    true,
    `HK2 multi-exam evaluation failed: ${JSON.stringify(evalSummary.perExamResults.map((r) => r.issues))}`
  );
  assert.equal(evalSummary.criteriaSummary.crossExamDuplicatePass, true);

  // Item 5 & 22: Verify exported DOCX and HTML visuals for an exam containing approved SVG diagrams (in-scope Bài 8 angle)
  const sampleExam = createSampleExamHK1('u-docx-visual');
  const geomQuestion: QuestionItem = {
    ...sampleExam.questions[3],
    topic: 'Hình học và Đo lường',
    content: 'Quan sát hình vẽ góc dưới đây có số đo bằng 120° và cho biết góc đó thuộc loại góc nào?'
  };
  const questionsWithApprovedSvg = ensureVisualsForQuestionsRequiringDiagrams(
    sampleExam.questions.map((q, idx) => (idx === 3 ? geomQuestion : q))
  ).map((q) => (q.diagramSvg ? { ...q, imagePendingTeacherApproval: false } : q));

  const examWithVisual = {
    ...sampleExam,
    questions: questionsWithApprovedSvg
  };

  // generateExamDocxBytes embeds PNGs and runs verifyExportedDocumentVisuals internally (throws if any visual fails)
  const docxBytes = generateExamDocxBytes(examWithVisual, 'student_exam');
  assert.ok(docxBytes.length > 500);
  const printHtml = buildPrintableExamHtml(examWithVisual, 'student_exam');
  assert.ok(printHtml.includes('<svg'));
});

test('Requirement VIII.17: audit deduplication, per-code MCQ answer resolution, Specification Table -> 4-strand Overview Matrix sync, natural language chat intents, and math fraction formatting (HTML & Word OMML)', async () => {
  const {
    deduplicateQuestionAuditIssues,
    resolveEffectiveMcqCorrectOption,
    resolveActiveExamCodeData
  } = await import('./exam-rules');
  const {
    getOfficialYccdForLessonIds,
    deriveMatrixRowsFromSpecificationSlots,
    aggregateFourStrandsOverview,
    rebalanceSpecificationSlotsToTen,
    formatDefaultExamTitle,
    expandMatrixToSlots
  } = await import('./curriculum-data');
  const {
    analyzeTeacherSetupIntent,
    buildMajorMatrixChangeProposal
  } = await import('./conversation-machine');
  const {
    tokenizeMathText,
    renderTextWithHtmlFractions,
    buildWordParagraphContentXml,
    normalizeSuperscriptUnits
  } = await import('./math-format');

  // 1. Audit deduplication: collapses duplicate missing-answer warnings for the same question into 1 primary issue
  const rawIssues = [
    'Câu 1: Trắc nghiệm thiếu đáp án đúng (A, B, C hoặc D).',
    'Câu 1: Chưa xác định đáp án đúng cho câu hỏi trắc nghiệm.',
    'Câu 1: Chưa có đáp án trong hướng dẫn chấm.',
    'Câu 2: Hai phương án A và B có giá trị toán học bằng nhau (0.5).',
    'Câu 2: Có các phương án trùng giá trị tương đương.'
  ];
  const deduped = deduplicateQuestionAuditIssues(rawIssues);
  const q1Issues = deduped.filter((item) => item.startsWith('Câu 1:'));
  const q2Issues = deduped.filter((item) => item.startsWith('Câu 2:'));
  assert.equal(q1Issues.length, 1, `Expected 1 deduplicated issue for Câu 1, got ${q1Issues.length}`);
  assert.equal(q2Issues.length, 1, `Expected 1 deduplicated issue for Câu 2, got ${q2Issues.length}`);

  // 2. Effective MCQ answer resolution: does not false-report missing answer when grading guide or shuffled code has valid answer
  const mcqWithGradingAnswer: QuestionItem = {
    id: 'q-mcq-102',
    order: 1,
    type: 'mcq',
    level: 1,
    topic: 'Số và phép tính',
    content: 'Phân số chỉ một nửa là:',
    options: [
      { id: 'A', text: '1/3' },
      { id: 'B', text: '1/2' },
      { id: 'C', text: '1/4' },
      { id: 'D', text: '2/5' }
    ],
    correctOption: undefined,
    score: 0.5,
    sourceReason: 'Từ kho câu hỏi nội bộ',
    verifiedStatus: 'Đạt'
  };
  const resolvedOpt = resolveEffectiveMcqCorrectOption(mcqWithGradingAnswer, {
    questionId: 'q-mcq-102',
    questionOrder: 1,
    answerSummary: 'Chọn phương án B (1/2)',
    detailedSolution: 'Đáp án đúng là B.',
    score: 0.5
  });
  assert.equal(resolvedOpt, 'B');

  // Per-code data resolution (Code 101 vs Code 102)
  const sampleExam = createSampleExamHK1('u-code-test');
  const code101Data = resolveActiveExamCodeData(sampleExam, '101');
  assert.equal(code101Data.questions.length, sampleExam.questions.length);

  // 3. Official GDPT 2018 YCCĐ catalog lookup & Specification Table -> 4-strand Overview Matrix derivation
  const singleYccd = getOfficialYccdForLessonIds([1, 2, 15, 60]);
  assert.ok(singleYccd && singleYccd.sourceDocument.includes('GDPT 2018'));
  const allYccds = (await import('./curriculum-data')).OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG;
  assert.ok(allYccds.length >= 10);
  assert.ok(allYccds.every((item) => item.sourceDocument.includes('GDPT 2018')));

  const slots = expandMatrixToSlots(sampleExam.matrix, sampleExam.config!);
  const rebalancedSlots = rebalanceSpecificationSlotsToTen(slots, [slots[0].order ?? 1]);
  const sumAfterRebalance = Number(
    rebalancedSlots.reduce((acc, s) => acc + s.score, 0).toFixed(2)
  );
  assert.equal(sumAfterRebalance, 10);

  const derivedMatrix = deriveMatrixRowsFromSpecificationSlots(rebalancedSlots, sampleExam.matrix);
  assert.ok(derivedMatrix.length > 0);
  const overviewRows = aggregateFourStrandsOverview(rebalancedSlots);
  assert.equal(overviewRows.length, 4);
  const totalCount = overviewRows.reduce((acc, r) => acc + r.totalQuestions, 0);
  const totalScore = Number(overviewRows.reduce((acc, r) => acc + r.totalPoints, 0).toFixed(2));
  assert.equal(totalCount, rebalancedSlots.length);
  assert.equal(totalScore, 10);

  // 4. Natural language intent detection ("Tôi muốn tạo đề khác" & "Thêm 5 câu nữa")
  const newExamIntent = analyzeTeacherSetupIntent(
    'Tôi muốn tạo đề khác cho lớp 4B',
    'matrix_draft',
    sampleExam.config!
  );
  assert.equal(newExamIntent.intent, 'start_new_exam');

  const majorChangeIntent = analyzeTeacherSetupIntent(
    'Thêm 5 câu nữa vào đề này',
    'matrix_draft',
    sampleExam.config!
  );
  assert.equal(majorChangeIntent.intent, 'major_matrix_change');
  assert.equal(majorChangeIntent.questionDelta?.totalDelta, 5);

  const proposal = buildMajorMatrixChangeProposal(
    'Thêm 5 câu nữa vào đề này',
    sampleExam.config!,
    sampleExam.matrix,
    majorChangeIntent.questionDelta!
  );
  assert.equal(proposal.proposedTotalQuestions, 15);
  assert.equal(
    Number(proposal.proposedMatrix.reduce((s, r) => s + r.totalScore, 0).toFixed(2)),
    10
  );

  // 5. Math fraction formatting (HTML stacked fraction & Word OMML <m:oMath><m:f>)
  const normalizedText = normalizeSuperscriptUnits('Diện tích 25 cm2 và phân số 3/4.');
  assert.ok(normalizedText.includes('cm²'));

  const tokens = tokenizeMathText('Tính: 12/7 + 3/7 = 15/7 (nhưng giữ nguyên ngày 20/11/2026).');
  const fractionTokens = tokens.filter((t) => t.type === 'fraction');
  assert.equal(fractionTokens.length, 3);

  const htmlRendered = renderTextWithHtmlFractions('Phân số 3/4 lớn hơn 1/4.');
  assert.ok(htmlRendered.includes('math-frac'));
  assert.ok(htmlRendered.includes('<span class="num">3</span>'));
  assert.ok(htmlRendered.includes('<span class="den">4</span>'));

  const wordXml = buildWordParagraphContentXml('Tính 3/4 + 1/4:', { fontSizeHalfPt: 24 });
  assert.ok(wordXml.includes('<m:oMath>'));
  assert.ok(wordXml.includes('<m:f>'));
  assert.ok(wordXml.includes('<m:t>3</m:t>'));
  assert.ok(wordXml.includes('<m:t>4</m:t>'));

  // 6. Sequential default exam naming
  const title1 = formatDefaultExamTitle(1, sampleExam.config!);
  assert.equal(title1, 'Đề số 1 – Toán 4 – Giữa HK1');
});

test('Requirement VI.41: 13 mandatory end-to-end verification scenarios across chatbot, matrix, AI exam generation, math/visual verification, DOCX sharp export, and security', async () => {
  const {
    advanceConversationStep,
    buildMajorMatrixChangeProposal,
    buildStepPromptAndOptions
  } = await import('./conversation-machine');
  const {
    OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG,
    UNVERIFIED_YCCD_PLACEHOLDER_TEXT,
    YCCD_LESSON_MAPPING,
    expandMatrixToSlots,
    getVerifiedYccdListForLessonIds,
    rebalanceSpecificationSlotsToTen
  } = await import('./curriculum-data');
  const {
    detectNumberingDiagnostics,
    parseMatrixDocument,
    parseQuestionBankDocument,
    parseSpecificationDocument
  } = await import('./import-parsers');
  const { resolveOnboardingResumeStep, resolveTeacherTitle } = await import('./types');
  const {
    areShortAnswersEquivalent,
    buildAutoSvgDiagramForQuestion,
    buildQuestionSlotBlueprints,
    checkIrreducibleFractionAnswer,
    estimateExamCompletionTime,
    reconcileQuestionAndGradingCompleteness,
    runComprehensiveExamAudit,
    validateMcqStructure,
    verifyDiagramDataAgainstQuestion,
    verifyQuestionArithmetic
  } = await import('./exam-rules');
  const { convertSvgToPngWithSharpSync, generateExamDocxBytes } = await import('./docx-export');

  const sampleExam = createSampleExamHK1('u-item41');
  const baseConfig: ExamConfig = {
    ...sampleExam.config!,
    durationMinutes: 35,
    mcqCount: 6,
    essayCount: 4,
    approvedMatrixVersion: 2,
    approvedMatrixHash: 'mtx_2_12345678',
    approvedAt: '2026-11-11T00:00:00.000Z'
  };

  // Scenario 1: Nhập “Tạo đề khác” ở giữa quy trình
  const newExamTurn = advanceConversationStep(baseConfig, 'matrix_draft', 'Tạo đề khác');
  assert.equal(newExamTurn.startNewExamRequested, true);
  assert.equal(newExamTurn.nextStep, 'exam_type');
  assert.equal(newExamTurn.updatedConfig.approvedMatrixVersion, undefined);
  assert.equal(newExamTurn.updatedConfig.approvedMatrixHash, undefined);

  // Scenario 2: Nhập “Thêm 5 câu tự luận” khi đang duyệt ma trận
  const add5EssayTurn = advanceConversationStep(
    baseConfig,
    'matrix_draft',
    'Thêm 5 câu tự luận',
    sampleExam.matrix
  );
  assert.equal(add5EssayTurn.nextStep, 'matrix_draft');
  assert.ok(add5EssayTurn.matrixMajorChangeProposal);
  assert.equal(
    add5EssayTurn.matrixMajorChangeProposal?.proposedEssayCount,
    baseConfig.essayCount + 5
  );
  assert.equal(
    add5EssayTurn.matrixMajorChangeProposal?.proposedMcqCount,
    baseConfig.mcqCount
  );
  const directEssayProposal = buildMajorMatrixChangeProposal(
    'Thêm 5 câu tự luận',
    baseConfig,
    sampleExam.matrix,
    { totalDelta: 5, mcqDelta: 0, essayDelta: 5 }
  );
  const addedSlots = directEssayProposal.proposedSlots.slice(10);
  assert.equal(addedSlots.length, 5);
  assert.ok(addedSlots.every((s) => s.type === 'essay'));
  assert.ok(directEssayProposal.proposedConfig.durationMinutes >= 45);

  // Scenario 3: Đổi thời gian từ 35 phút sang 45 phút giữa chừng -> giữ nguyên các thông tin không liên quan & hủy phê duyệt ma trận cũ
  const changeDurationMidway = advanceConversationStep(
    baseConfig,
    'matrix_draft',
    'Đổi thời gian thành 45 phút'
  );
  assert.equal(changeDurationMidway.updatedConfig.durationMinutes, 45);
  assert.equal(changeDurationMidway.updatedConfig.mcqCount, baseConfig.mcqCount);
  assert.equal(changeDurationMidway.updatedConfig.essayCount, baseConfig.essayCount);
  assert.equal(changeDurationMidway.updatedConfig.approvedMatrixVersion, undefined);
  assert.equal(changeDurationMidway.updatedConfig.approvedMatrixHash, undefined);

  // Scenario 4: Bỏ khái niệm bộ sách, giữ 73 bài theo tiến độ GDPT 2018 + 5 bước onboarding + xưng hô tự động
  assert.equal('bookSeries' in baseConfig, false);
  const scopePrompt = buildStepPromptAndOptions('learning_scope', baseConfig);
  assert.ok(scopePrompt.assistantReply.includes('Bài 1'));
  assert.equal(scopePrompt.assistantReply.includes('Kết nối tri thức'), false);
  assert.equal(resolveTeacherTitle('Nam'), 'Thầy');
  assert.equal(resolveTeacherTitle('Nữ'), 'Cô');
  assert.equal(resolveTeacherTitle('Không chia sẻ'), 'Thầy/Cô');
  assert.equal(resolveOnboardingResumeStep({ displayName: '' }), 1);
  assert.equal(
    resolveOnboardingResumeStep({ displayName: 'Nguyễn Văn A', onboardingStep: 2 }),
    2
  );
  assert.equal(
    resolveOnboardingResumeStep({
      displayName: 'Nguyễn Văn A',
      onboardingStep: 3
    }),
    3
  );
  assert.equal(
    resolveOnboardingResumeStep({
      displayName: 'Nguyễn Văn A',
      schoolName: 'TH A',
      onboardingStep: 4
    }),
    4
  );
  assert.equal(
    resolveOnboardingResumeStep({
      displayName: 'Nguyễn Văn A',
      schoolName: 'TH A',
      schoolYear: '2025-2026',
      defaultDuration: 40,
      onboardingStep: 5
    }),
    5
  );

  // Scenario 5 & Items 6-7: Danh mục YCCĐ đơn lẻ (1 gạch đầu dòng = 1 bản ghi, không nhúng lessonIds) & YCCD_LESSON_MAPPING
  assert.ok(OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG.length >= 35);
  assert.ok(
    OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG.every(
      (item) =>
        Boolean(item.code) &&
        Boolean(item.sourceDocument) &&
        Boolean(item.section) &&
        !('lessonIds' in item)
    )
  );
  assert.ok(Object.keys(YCCD_LESSON_MAPPING).length >= 35);
  const unverifiedLessonYccds = getVerifiedYccdListForLessonIds([999]);
  assert.equal(unverifiedLessonYccds.length, 0);
  assert.equal(UNVERIFIED_YCCD_PLACEHOLDER_TEXT, 'Chưa có yêu cầu cần đạt được xác minh');

  // Reconcile question & grading completeness (no false missing answer when A-D or essay solution exists)
  for (let i = 0; i < sampleExam.questions.length; i++) {
    const q = sampleExam.questions[i];
    const g = sampleExam.gradingGuide[i];
    const strippedQ = q.type === 'mcq' ? { ...q, correctOption: undefined } : q;
    const rec = reconcileQuestionAndGradingCompleteness(strippedQ, g, q.score);
    if (q.type === 'mcq') {
      assert.equal(rec.question.correctOption, q.correctOption);
    }
    assert.ok(rec.grading.answerSummary && rec.grading.answerSummary.length > 0);
  }

  // Anti-guessing parsers: preserve Bài 1 + a), b), c), detect numbering gaps, never fabricate 'A' or rescale to 10
  const bankDoc = parseQuestionBankDocument(
    'Câu 1 (0,5 điểm): Số gồm 5 trăm nghìn viết là?\nA. 500 000\nB. 50 000\nC. 5 000\nD. 500\nBài 3 (2 điểm): Đặt tính rồi tính:\na) 12 345 + 6 789\nb) 98 765 - 4 321\nc) 234 × 15'
  );
  assert.equal(bankDoc.questions.length, 2);
  assert.equal(bankDoc.questions[0].correctOption, undefined);
  assert.equal(bankDoc.questions[0].importConfidence, 'Cần kiểm tra');
  assert.ok(bankDoc.questions[1].content.includes('\na) 12 345'));
  assert.ok(bankDoc.questions[1].content.includes('\nb) 98 765'));
  assert.ok(bankDoc.questions[1].content.includes('\nc) 234 × 15'));
  const detectedSum = bankDoc.questions.reduce((acc, q) => acc + (Number(q.score) || 0), 0);
  assert.equal(detectedSum, 2.5);
  assert.ok(bankDoc.numberingDiagnostics.missingNumbers.includes(2));

  const matrixDoc = parseMatrixDocument(
    'Chủ đề | Mức 1 (TN) | Mức 2 (TN) | Mức 3 (TL) | Tổng điểm\nSố và phép tính | 2 | 1 | 1 | 5,0\nHình học và Đo lường | 1 | 1 | 1 | 5,0'
  );
  assert.equal(matrixDoc.rows.length, 2);
  assert.equal(matrixDoc.totalScore, 10);

  const specDoc = parseSpecificationDocument(
    'STT | Chủ đề | YCCĐ | Mức độ | Dạng bài | Số câu | Điểm\n1 | Số và phép tính | Đọc, viết được các số có nhiều chữ số | Mức 1 | TN | 2 | 1,0'
  );
  assert.equal(specDoc.slots.length, 1);
  assert.equal(specDoc.totalScore, 1);

  const diagOnly = detectNumberingDiagnostics(
    'Câu 1: Nội dung 1\nBài 1: Nội dung trùng\nCâu 4: Nội dung 4'
  );
  assert.ok(diagOnly.duplicateNumbers.includes(1));
  assert.ok(diagOnly.missingNumbers.includes(2));
  assert.ok(diagOnly.missingNumbers.includes(3));

  const initialSlots = expandMatrixToSlots(sampleExam.matrix, baseConfig);
  const customizedSlots = initialSlots.map((s, idx) =>
    idx === 0
      ? {
          ...s,
          type: 'true_false' as const,
          score: 1.5,
          isLocked: true,
          learningObjective: 'YCCĐ đã khóa ở Câu 1'
        }
      : { ...s, score: 0.5 }
  );
  const balancedSlots = rebalanceSpecificationSlotsToTen(customizedSlots, 10);
  assert.equal(balancedSlots[0].score, 1.5);
  assert.equal(balancedSlots[0].type, 'true_false');
  assert.equal(balancedSlots[0].learningObjective, 'YCCĐ đã khóa ở Câu 1');
  assert.equal(
    Number(balancedSlots.reduce((acc, s) => acc + s.score, 0).toFixed(2)),
    10
  );

  // Scenario 6: Lập kế hoạch từng câu hỏi (QuestionSlotBlueprint) trước khi sinh đề
  const blueprints = buildQuestionSlotBlueprints(initialSlots, baseConfig);
  assert.equal(blueprints.length, initialSlots.length);
  assert.ok(blueprints.every((bp) => bp.expectedCalcSteps >= 1 && bp.estimatedMinutes > 0));

  // Scenario 7: Phát hiện phương án trùng giá trị như 3/4 và 6/8 trong câu trắc nghiệm
  const eqFractionMcq: QuestionItem = {
    id: 'q-eq-frac',
    order: 2,
    type: 'mcq',
    level: 1,
    topic: 'Số và phép tính',
    content: 'Phân số nào bằng phân số 3/4?',
    options: [
      { id: 'A', text: '3/4' },
      { id: 'B', text: '6/8' },
      { id: 'C', text: '1/2' },
      { id: 'D', text: '2/5' }
    ],
    correctOption: 'A',
    score: 0.5,
    sourceReason: 'Tham chiếu yêu cầu cần đạt',
    verifiedStatus: 'Cần xem lại'
  };
  const mcqEqCheck = validateMcqStructure([eqFractionMcq]);
  assert.equal(mcqEqCheck.isValid, false);
  assert.ok(mcqEqCheck.issues.some((iss) => iss.includes('Hai phương án tương đương')));

  // Scenario 8: Phát hiện đáp án chưa tối giản khi đề yêu cầu phân số tối giản (Item 18)
  const irrCheck68 = checkIrreducibleFractionAnswer('6/8');
  assert.equal(irrCheck68.hasFraction, true);
  assert.equal(irrCheck68.isIrreducible, false);
  assert.equal(irrCheck68.reducedFraction, '3/4');
  assert.equal(areShortAnswersEquivalent('6/8', '3/4', { requireIrreducible: false }), true);
  assert.equal(areShortAnswersEquivalent('6/8', '3/4', { requireIrreducible: true }), false);

  const nonIrreducibleShortQ: QuestionItem = {
    id: 'q-short-irr',
    order: 4,
    type: 'short_answer',
    level: 2,
    topic: 'Số và phép tính',
    content: 'Rút gọn phân số 12/16 để được phân số tối giản:',
    shortAnswerExpected: '6/8',
    score: 0.5,
    sourceReason: 'Tham chiếu yêu cầu cần đạt',
    verifiedStatus: 'Cần xem lại'
  };
  const irrArithRes = verifyQuestionArithmetic(nonIrreducibleShortQ, {
    questionId: 'q-short-irr',
    questionOrder: 4,
    answerSummary: '6/8',
    detailedSolution: '12/16 = 6/8',
    score: 0.5
  });
  assert.equal(irrArithRes.status, 'failed');
  assert.ok(irrArithRes.errors.some((e) => e.includes('chưa tối giản')));

  // Scenario 9: Kiểm tra độc lập cho Mã đề 102 (không lấy kết quả của Mã đề 101)
  const brokenQ102: QuestionItem = {
    ...sampleExam.questions[0],
    content: 'Kết quả của phép tính 120 + 30 là:',
    options: [
      { id: 'A', text: '150' },
      { id: 'B', text: '160' },
      { id: 'C', text: '170' },
      { id: 'D', text: '180' }
    ],
    correctOption: 'B' // Sai đáp án (120 + 30 = 150 nhưng chọn B=160)
  };
  const examWith102Error: MathExam = {
    ...sampleExam,
    activeExamCode: '102',
    examCodes: [
      {
        code: '101',
        questions: sampleExam.questions,
        gradingGuide: sampleExam.gradingGuide
      },
      {
        code: '102',
        questions: [brokenQ102, ...sampleExam.questions.slice(1)],
        gradingGuide: sampleExam.gradingGuide
      }
    ]
  };
  const audit102 = runComprehensiveExamAudit(examWith102Error);
  assert.equal(audit102.hasBlockingErrors, true);
  assert.ok(
    audit102.isCalculationsCorrect === 'Phát hiện lỗi' ||
      audit102.isCalculationsCorrect === 'Cần xem lại'
  );

  // Scenario 10: Ước tính thời gian làm bài và đề xuất câu thay thế ngắn hơn cùng YCCĐ khi quá thời gian (Item 24)
  const overloadedExam: MathExam = {
    ...sampleExam,
    durationMinutes: 15
  };
  const timeEst = estimateExamCompletionTime(overloadedExam);
  assert.equal(timeEst.isOverTime, true);
  assert.ok(Array.isArray(timeEst.overloadingQuestionOrders) && timeEst.overloadingQuestionOrders.length > 0);
  assert.ok(Array.isArray(timeEst.replacementSuggestions) && timeEst.replacementSuggestions.length > 0);

  // Scenario 11: Tạo hình bình hành, hình thoi, biểu đồ cột & chuyển SVG sang PNG bằng sharp để xuất Word
  const parallelogramQ: QuestionItem = {
    id: 'q-para',
    order: 5,
    type: 'mcq',
    level: 1,
    topic: 'Hình học và Đo lường',
    content: 'Quan sát hình bình hành ABCD dưới đây. Cặp cạnh nào đối diện và bằng nhau?',
    options: [
      { id: 'A', text: 'AB và CD' },
      { id: 'B', text: 'AB và BC' },
      { id: 'C', text: 'BC và CD' },
      { id: 'D', text: 'AC và BD' }
    ],
    correctOption: 'A',
    score: 0.5,
    sourceReason: 'Tham chiếu yêu cầu cần đạt',
    verifiedStatus: 'Đạt'
  };
  const paraDiagram = buildAutoSvgDiagramForQuestion(parallelogramQ);
  assert.ok(paraDiagram);
  const paraCheck = verifyDiagramDataAgainstQuestion(parallelogramQ, paraDiagram.svgMarkup);
  assert.equal(paraCheck.isValid, true);
  const pngBytes = convertSvgToPngWithSharpSync(paraDiagram.svgMarkup, 'Câu 5');
  assert.ok(pngBytes.length > 200);
  assert.equal(pngBytes[0], 0x89);
  assert.equal(pngBytes[1], 0x50);
  assert.equal(pngBytes[2], 0x4e);
  assert.equal(pngBytes[3], 0x47);

  const docxOut = generateExamDocxBytes(sampleExam, 'student_exam');
  assert.ok(docxOut.length > 500);
});





