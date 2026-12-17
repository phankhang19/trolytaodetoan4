import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import sharp from 'sharp';
import {
  decryptPersonalApiKey,
  encryptPersonalApiKey,
  getApiKeyLast4,
  maskApiKey
} from './api-key-crypto';
import {
  sanitizeDisplayText,
  sanitizeExamDisplayFields,
  sanitizeQuestionDisplayFields
} from './text-sanitizer';
import {
  buildVerifiedBankExamFromSlots,
  selectVerifiedBankQuestionForSlot
} from './exam-fallback-engine';
import {
  expandMatrixToSlots,
  generateInitialMatrixDraft,
  resolveExamLessonRange
} from './curriculum-data';
import {
  classifyQuestionVisualNeed,
  runComprehensiveExamAudit
} from './exam-rules';
import { validateQuestionAppropriatenessForExamPeriod } from './exam-period-scope';
import { extractDocxTablesOnly } from './file-parser';
import {
  parseMatrixDocument,
  parseSpecificationDocument
} from './import-parsers';
import { generateExamDocxBytesAsync } from './docx-export';
import type { ExamConfig } from './types';

test('AES-256-GCM personal API key encryption, decryption, and masking never expose plaintext', () => {
  const sampleKey = 'AIzaSyDemoKeyValue1234567890ABCD';
  const enc1 = encryptPersonalApiKey(sampleKey);
  const enc2 = encryptPersonalApiKey(sampleKey);

  assert.notEqual(enc1, enc2, 'Each encryption should use a fresh random IV');
  assert.ok(enc1.startsWith('v2:'), 'Envelope should use v2 prefix');
  assert.ok(!enc1.includes(sampleKey), 'Encrypted envelope must not contain plaintext API key');
  const last4 = getApiKeyLast4(sampleKey);
  assert.equal(last4, 'ABCD');
  assert.equal(maskApiKey(last4), 'AIza••••••••ABCD');
  assert.ok(!maskApiKey(last4).includes('AIzaSy'));

  const decrypted = decryptPersonalApiKey(enc1);
  assert.equal(decrypted, sampleKey);
});

test('sanitizeDisplayText strips <br>, HTML tags, code fences, undefined, null, [object Object] while preserving math < and >', () => {
  assert.equal(sanitizeDisplayText(undefined), '');
  assert.equal(sanitizeDisplayText(null), '');
  assert.equal(sanitizeDisplayText('undefined'), '');
  assert.equal(sanitizeDisplayText('null'), '');
  assert.equal(sanitizeDisplayText('[object Object]'), '');

  const htmlInput =
    '<p>Tính giá trị biểu thức:<br>a) 245 + 155<br/>b) 3 < 5<br />c) 8 > 2</p> [object Object]';
  const cleaned = sanitizeDisplayText(htmlInput);
  assert.ok(!cleaned.includes('<p>'));
  assert.ok(!cleaned.includes('<br'));
  assert.ok(!cleaned.includes('[object Object]'));
  assert.ok(cleaned.includes('a) 245 + 155\nb) 3 < 5\nc) 8 > 2'));

  const qCleaned = sanitizeQuestionDisplayFields({
    id: 'q1',
    order: 1,
    type: 'essay',
    level: 2,
    topic: 'Số và phép tính',
    content: '<div>Tính:<br/>a) 12 + 8<br />b) 20 - 5</div>',
    score: 1,
    sourceReason: 'Tham chiếu yêu cầu cần đạt',
    verifiedStatus: 'Cần xem lại'
  });
  assert.equal(qCleaned.content, 'Tính:\na) 12 + 8\nb) 20 - 5');
});

test('Verified bank fallback builds a complete 10-point exam matching matrix & spec when AI is unavailable', () => {
  const config: ExamConfig = {
    semester: 'HK1',
    examType: 'final_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    aiTone: 'friendly',
    startLessonId: 1,
    endLessonId: 35,
    learningScope: 'Từ Bài 1 đến Bài 35',
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4
  };

  const range = resolveExamLessonRange(config);
  const matrix = generateInitialMatrixDraft(config);
  const slots = expandMatrixToSlots(matrix, config);
  assert.ok(slots.length >= 8);

  const exam = buildVerifiedBankExamFromSlots({
    userId: 'teacher-uid-test',
    normalizedConfig: config,
    approvedMatrix: matrix,
    slots,
    startLessonId: range.startLessonId,
    endLessonId: range.endLessonId,
    seedOffset: 4242
  });

  const sanitized = sanitizeExamDisplayFields(exam);
  assert.equal(sanitized.questions.length, slots.length);
  assert.equal(sanitized.gradingGuide.length, slots.length);
  assert.equal(sanitized.workflowStatus, 'Đã tạo đề – Chờ giáo viên phê duyệt');

  const audit = runComprehensiveExamAudit(sanitized);
  assert.equal(audit.hasBlockingErrors, false, `Audit blocking issues: ${audit.notes.join('; ')}`);
  const failedSlots = audit.questionAudits.filter((qa) => qa.status === 'Phát hiện lỗi');
  assert.equal(failedSlots.length, 0);

  for (let i = 0; i < slots.length; i++) {
    const q = sanitized.questions[i];
    const g = sanitized.gradingGuide[i];
    assert.equal(q.type, slots[i].type);
    assert.equal(q.level, slots[i].level);
    assert.equal(q.score, slots[i].score);
    assert.ok(g.answerSummary.trim().length > 0);
    assert.ok(g.detailedSolution.trim().length > 0);
  }

  // Test single-slot fallback substitution directly
  const replacement = selectVerifiedBankQuestionForSlot({
    slot: slots[0],
    slotIndex: 0,
    startLessonId: range.startLessonId,
    endLessonId: range.endLessonId,
    existingQuestions: sanitized.questions.slice(1),
    seedOffset: 9191
  });
  assert.equal(replacement.isVerified, true);
  assert.equal(replacement.question.type, slots[0].type);
  assert.equal(replacement.question.level, slots[0].level);
});

test('classifyQuestionVisualNeed separates none, contextual ai_illustration, and exact_math_diagram', () => {
  assert.equal(
    classifyQuestionVisualNeed({
      type: 'mcq',
      level: 1,
      topic: 'Số và phép tính',
      content: 'Phân số nào bằng 3/4?'
    }),
    'none'
  );

  assert.equal(
    classifyQuestionVisualNeed({
      type: 'essay',
      level: 2,
      topic: 'Số và phép tính',
      content:
        'Một cửa hàng trái cây buổi sáng bán được 45 kg cam, buổi chiều bán được nhiều hơn buổi sáng 15 kg cam. Hỏi cả hai buổi cửa hàng bán được bao nhiêu ki-lô-gam cam?'
    }),
    'ai_illustration'
  );

  assert.equal(
    classifyQuestionVisualNeed({
      type: 'mcq',
      level: 2,
      topic: 'Hình học và Đo lường',
      content:
        'Quan sát hình vẽ hình chữ nhật ABCD có chiều dài 12 cm, chiều rộng 5 cm. Hãy cho biết cặp cạnh song song với cạnh AB.'
    }),
    'exact_math_diagram'
  );
});

test('validateQuestionAppropriatenessForExamPeriod rejects stale bare natural arithmetic in Cuoi HK2 while passing contextual HK2 problems', () => {
  const bareNaturalHk2 = validateQuestionAppropriatenessForExamPeriod({
    question: {
      content: 'Kết quả của phép nhân 29 × 19 là:',
      topic: 'Số và phép tính',
      level: 1,
      type: 'mcq'
    },
    config: { semester: 'HK2', examType: 'final_term', startLessonId: 1, endLessonId: 73 }
  });
  assert.equal(bareNaturalHk2.isAppropriate, false);
  assert.ok(bareNaturalHk2.reasons.length > 0);

  const fractionHk2 = validateQuestionAppropriatenessForExamPeriod({
    question: {
      content:
        'Một mảnh vườn hình chữ nhật được dành 3/5 diện tích để trồng hoa và 1/5 diện tích để trồng rau. Hỏi tổng diện tích trồng hoa và rau bằng mấy phần diện tích mảnh vườn?',
      topic: 'Phân số và phép tính phân số',
      level: 2,
      type: 'essay'
    },
    config: { semester: 'HK2', examType: 'final_term', startLessonId: 1, endLessonId: 73 }
  });
  assert.equal(fractionHk2.isAppropriate, true, fractionHk2.reasons.join('; '));
});

test('Cuoi HK2 verified bank exam achieves 10.0 points and passes runComprehensiveExamAudit cleanly', () => {
  const config: ExamConfig = {
    semester: 'HK2',
    examType: 'final_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    aiTone: 'friendly',
    startLessonId: 1,
    endLessonId: 73,
    learningScope: 'Từ Bài 1 đến Bài 73',
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4
  };
  const range = resolveExamLessonRange(config);
  const matrix = generateInitialMatrixDraft(config);
  const slots = expandMatrixToSlots(matrix, config);
  const exam = buildVerifiedBankExamFromSlots({
    userId: 'teacher-uid-hk2',
    normalizedConfig: config,
    approvedMatrix: matrix,
    slots,
    startLessonId: range.startLessonId,
    endLessonId: range.endLessonId,
    seedOffset: 7373
  });
  const sanitized = sanitizeExamDisplayFields(exam);
  const audit = runComprehensiveExamAudit(sanitized);
  assert.equal(audit.hasBlockingErrors, false, `Cuoi HK2 audit issues: ${audit.notes.join('; ')}`);
  assert.equal(audit.questionAudits.filter((qa) => qa.status === 'Phát hiện lỗi').length, 0);
});

test('extractDocxTablesOnly parses <w:tbl> XML tables strictly and ignores paragraphs outside tables', async () => {
  const zip = new JSZip();
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Đoạn văn ngoài bảng không được đưa vào ma trận giả</w:t></w:r></w:p>
        <w:tbl>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Mạch kiến thức</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>M1 TN</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>M2 TL</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>Tổng điểm</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Phân số</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>4.0</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body>
    </w:document>`;
  zip.file('word/document.xml', docXml);
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });

  const { tables, tableText } = extractDocxTablesOnly(bytes);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].length, 2);
  assert.equal(tables[0][0][0], 'Mạch kiến thức');
  assert.equal(tables[0][1][1], '2');
  assert.equal(tables[0][1][2], '', 'Empty cells inside XML table must stay empty rather than shifting columns');
  assert.equal(tables[0][1][3], '4.0');
  assert.ok(!tableText.includes('Đoạn văn ngoài bảng'));
});

test('parseMatrixDocument and parseSpecificationDocument use strict header mapping without shifting blank columns', () => {
  const matrixTable = [
    ['TT', 'Mạch kiến thức', 'M1 TN', 'M1 TL', 'M2 TN', 'M2 TL', 'M3 TN', 'M3 TL', 'Tổng câu', 'Tổng điểm'],
    ['1', 'Số và phép tính', '2', '', '2', '1', '', '1', '6', '6,0'],
    ['2', 'Hình học và Đo lường', '2', '', '', '1', '', '1', '4', '4,0']
  ];
  const parsedMatrix = parseMatrixDocument('', undefined, [matrixTable]);
  assert.equal(parsedMatrix.rows.length, 2);
  assert.equal(parsedMatrix.rows[0].level1McqCount, 2);
  assert.equal(parsedMatrix.rows[0].level1EssayCount, 0);
  assert.equal(parsedMatrix.rows[0].level2McqCount, 2);
  assert.equal(parsedMatrix.rows[0].level2EssayCount, 1);
  assert.equal(parsedMatrix.rows[0].level3McqCount, 0);
  assert.equal(parsedMatrix.rows[0].level3EssayCount, 1);
  assert.equal(parsedMatrix.totalScore, 10);

  const specTable = [
    ['Mạch kiến thức', 'Yêu cầu cần đạt', 'M1 TN', 'M2 TL', 'Điểm'],
    ['Phân số', 'Thực hiện được phép cộng, trừ hai phân số khác mẫu số', '2', '1', '3,5']
  ];
  const parsedSpec = parseSpecificationDocument('', undefined, [specTable]);
  assert.ok(parsedSpec.slots.length >= 1);
  assert.equal(parsedSpec.slots[0].topic, 'Phân số');
  assert.ok(parsedSpec.slots[0].learningObjective.includes('phân số'));
});

test('generateExamDocxBytesAsync embeds both JPEG raster AI illustration and SVG math diagram cleanly', async () => {
  const jpegBuf = await sharp({
    create: { width: 120, height: 90, channels: 3, background: { r: 220, g: 240, b: 255 } }
  })
    .jpeg()
    .toBuffer();
  const jpegDataUrl = `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;

  const config: ExamConfig = {
    semester: 'HK2',
    examType: 'final_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    aiTone: 'friendly',
    startLessonId: 1,
    endLessonId: 73,
    learningScope: 'Từ Bài 1 đến Bài 73',
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4
  };
  const matrix = generateInitialMatrixDraft(config);
  const slots = expandMatrixToSlots(matrix, config);
  const exam = buildVerifiedBankExamFromSlots({
    userId: 'teacher-docx-test',
    normalizedConfig: config,
    approvedMatrix: matrix,
    slots,
    startLessonId: 1,
    endLessonId: 73,
    seedOffset: 1010
  });
  exam.questions[0].customImageUrl = jpegDataUrl;
  exam.questions[1].svgDiagram = {
    category: 'geometry',
    altText: 'Hình chữ nhật minh họa',
    svgMarkup:
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140"><rect x="20" y="20" width="200" height="100" fill="none" stroke="#1e293b" stroke-width="2"/></svg>'
  };
  exam.questions.forEach((q) => {
    q.imagePendingTeacherApproval = false;
  });

  const docxBytes = await generateExamDocxBytesAsync(exam, 'student_exam');
  assert.ok(docxBytes.byteLength > 2000, 'Generated DOCX must contain binary package content');
  const zip = await JSZip.loadAsync(docxBytes);
  const mediaFiles = Object.keys(zip.files).filter((k) => k.startsWith('word/media/'));
  assert.ok(mediaFiles.length >= 2, `Expected embedded raster/SVG media inside DOCX, got ${mediaFiles.length}`);
});

