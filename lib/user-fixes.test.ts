import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  encodeParsedFileToRequestText,
  extractDocxTextWithFallback,
  extractLegacyDocText,
  extractXmlTextFromDocxZip
} from './file-parser';
import {
  buildWordParagraphWithOfficeMath,
  formatEssaySubItemsWithLineBreaks,
  renderMathTextToHtml
} from './math-format';
import {
  ensureVisualsForQuestionsRequiringDiagrams,
  sanitizeSvgMarkup,
  validateExamForExport,
  verifyDiagramDataAgainstQuestion
} from './exam-rules';
import {
  buildAutoSvgDiagramForQuestion,
  createSampleExamHK1
} from './curriculum-data';
import {
  buildPrintableExamHtml,
  generateDirectPdfBytes,
  generateExamDocxBytesAsync
} from './docx-export';
import { QuestionItem } from './types';

function buildMinimalZipBuffer(
  entries: Array<{ name: string; content: Buffer; deflate?: boolean }>
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const method = entry.deflate ? 8 : 0;
    const payload = entry.deflate ? zlib.deflateRawSync(entry.content) : entry.content;

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(entry.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, payload);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(entry.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

test('File parser extracts deflated DOCX XML tables/paragraphs & legacy DOC streams, then encodes to editable request text', async () => {
  const xmlDoc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:body>
      <w:p><w:r><w:t>KẾ HOẠCH GIÁO DỤC TUẦN 13 - MÔN TOÁN LỚP 4</w:t></w:r></w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p><w:r><w:t>Bài 28: Tìm số trung bình cộng</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Bài 29: Hai đường thẳng song song</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    </w:body>
  </w:document>`;

  const deflatedZip = buildMinimalZipBuffer([
    { name: 'word/document.xml', content: Buffer.from(xmlDoc, 'utf8'), deflate: true }
  ]);
  const xmlText = extractXmlTextFromDocxZip(deflatedZip);
  assert.ok(xmlText.includes('KẾ HOẠCH GIÁO DỤC TUẦN 13'));
  assert.ok(xmlText.includes('Bài 28: Tìm số trung bình cộng'));
  assert.ok(xmlText.includes('Bài 29: Hai đường thẳng song song'));

  const docxText = await extractDocxTextWithFallback(deflatedZip);
  assert.ok(docxText.includes('Tìm số trung bình cộng'));

  // Legacy Word 97-2003 UTF-16LE buffer with binary header padding
  const binaryPad = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
  const utf16Text = Buffer.from(
    'Kế hoạch giảng dạy Tuần 13 môn Toán lớp 4: Phép chia cho số có hai chữ số và biểu đồ cột.',
    'utf16le'
  );
  const legacyText = extractLegacyDocText(Buffer.concat([binaryPad, utf16Text, binaryPad]));
  assert.ok(legacyText.includes('Tuần 13'));
  assert.ok(legacyText.includes('biểu đồ cột'));

  // Legacy RTF saved with .doc extension
  const rtfDoc = Buffer.from(
    '{\\rtf1\\ansi{\\fonttbl{\\f0 Times New Roman;}} \\par Kế hoạch Tuần 13: Tìm hai số khi biết tổng và hiệu của hai số đó}',
    'utf8'
  );
  const rtfParsed = extractLegacyDocText(rtfDoc);
  assert.ok(rtfParsed.includes('Tìm hai số khi biết tổng và hiệu'));

  // Encoded request text
  const encoded = encodeParsedFileToRequestText({
    fileName: 'KHGD-TUAN-13.doc',
    detectedType: 'teaching_plan',
    extractedText: legacyText,
    learningScopeText: 'Từ Bài 25 đến Bài 30',
    suggestedTopics: ['Tìm số trung bình cộng', 'Phép chia cho số có hai chữ số']
  });
  assert.ok(encoded.includes('KHGD-TUAN-13.doc'));
  assert.ok(encoded.includes('Từ Bài 25 đến Bài 30'));
  assert.ok(encoded.includes('Nội dung đã đọc và mã hóa thành văn bản yêu cầu'));
});

test('SVG sanitizer guarantees explicit width/height (prevents 0px collapse) and auto bar-chart builder uses real prompt values', () => {
  const collapsedSvg =
    '<svg viewBox="0 0 380 175" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg"><rect x="10" y="10" width="50" height="50"/></svg>';
  const fixed = sanitizeSvgMarkup(collapsedSvg);
  assert.ok(fixed.includes('width="380"'));
  assert.ok(fixed.includes('height="175"'));
  assert.ok(!fixed.includes('width="100%"'));

  const qBarChart: QuestionItem = {
    id: 'q6-test',
    order: 6,
    type: 'mcq',
    level: 2,
    topic: 'Một số yếu tố thống kê và xác suất',
    content:
      'Quan sát biểu đồ cột (hình minh họa) ghi lại số quyển truyện mà bốn tổ của lớp 4A đã quyên góp cho tủ sách lớp học: Tổ 1 góp 18 quyển, Tổ 2 góp 24 quyển, Tổ 3 góp 21 quyển, Tổ 4 góp 25 quyển. Hỏi trung bình mỗi tổ quyên góp được bao nhiêu quyển truyện?',
    options: [
      { id: 'A', text: '24 quyển' },
      { id: 'B', text: '22 quyển' },
      { id: 'C', text: '23 quyển' },
      { id: 'D', text: '21 quyển' }
    ],
    correctOption: 'B',
    score: 0.75,
    sourceReason: 'Tham chiếu yêu cầu cần đạt',
    verifiedStatus: 'Cần xem lại'
  };

  const diag = buildAutoSvgDiagramForQuestion(qBarChart);
  assert.ok(diag && diag.svgMarkup);
  assert.ok(diag.svgMarkup.includes('Tổ 1'));
  assert.ok(diag.svgMarkup.includes('Tổ 4'));
  assert.ok(diag.svgMarkup.includes('>18<'));
  assert.ok(diag.svgMarkup.includes('>24<'));
  assert.ok(diag.svgMarkup.includes('>21<'));
  assert.ok(diag.svgMarkup.includes('>25<'));
  assert.match(diag.svgMarkup, /width="\d+"/);
  assert.match(diag.svgMarkup, /height="\d+"/);

  const [enriched] = ensureVisualsForQuestionsRequiringDiagrams([qBarChart]);
  assert.ok(enriched.svgDiagram?.svgMarkup);
  assert.ok(enriched.diagramSvg);

  // Explicit forceGenerate for explicit teacher click on angle question (no answer spoiler)
  const qAngle: QuestionItem = {
    id: 'q4-angle-test',
    order: 4,
    type: 'mcq',
    level: 1,
    topic: 'Hình học và Đo lường',
    content: 'Góc có số đo bằng 120° thuộc loại góc nào dưới đây?',
    score: 0.5,
    sourceReason: 'Tham chiếu yêu cầu cần đạt',
    verifiedStatus: 'Đạt'
  };
  const angleDiag = buildAutoSvgDiagramForQuestion(qAngle, true);
  assert.ok(angleDiag && angleDiag.svgMarkup);
  assert.ok(!angleDiag.svgMarkup.toLowerCase().includes('góc tù'));
  const angleCheck = verifyDiagramDataAgainstQuestion(qAngle, angleDiag.svgMarkup);
  assert.equal(angleCheck.isValid, true);
});

test('Essay multi-part a, b, c items break onto separate lines across plain text, HTML print, and Word OpenXML', () => {
  const inlineEssay =
    'Tính bằng cách thuận tiện nhất: a) 125 × 24 × 4 b) 365 × 47 + 365 × 53 c) 1/2 + 3/4 - 1/4';
  const formatted = formatEssaySubItemsWithLineBreaks(inlineEssay);
  const lines = formatted.split('\n');
  assert.equal(lines.length, 4);
  assert.equal(lines[0], 'Tính bằng cách thuận tiện nhất:');
  assert.ok(lines[1].startsWith('a) 125'));
  assert.ok(lines[2].startsWith('b) 365'));
  assert.ok(lines[3].startsWith('c) 1/2 + 3/4'));

  // Must NOT falsely break inline phrases like "ý a)" or "phần b)"
  const inlineRef = 'Ở ý a) học sinh tính tổng, còn ở câu b) tính hiệu.';
  assert.equal(formatEssaySubItemsWithLineBreaks(inlineRef), inlineRef);

  // HTML render uses <br/>
  const html = renderMathTextToHtml(formatted);
  assert.ok(html.includes('<br/>a)'));
  assert.ok(html.includes('<br/>b)'));
  assert.ok(html.includes('<br/>c)'));

  // Word OpenXML emits separate indented <w:p> paragraphs
  const wordXml = buildWordParagraphWithOfficeMath(`Câu 7 (2 điểm): ${formatted}`, {
    bold: true,
    sizeHalfPt: 24
  });
  const paragraphCount = (wordXml.match(/<w:p>/g) || []).length;
  assert.equal(paragraphCount, 4);
  assert.ok(wordXml.includes('<w:ind w:left="360"/>'));
});

test('Strict Pre-Export Quality Gate blocks Word, PDF, and HTML when blockers exist and succeeds once resolved', async () => {
  const sample = createSampleExamHK1('teacher-gate-test');
  const qWithPendingDiagram: QuestionItem = {
    ...sample.questions[3],
    topic: 'Hình học và Đo lường',
    content: 'Quan sát hình vẽ góc dưới đây có số đo bằng 120° và cho biết góc đó thuộc loại góc nào?'
  };
  const enrichedQs = ensureVisualsForQuestionsRequiringDiagrams(
    sample.questions.map((q, idx) =>
      idx === 3
        ? qWithPendingDiagram
        : idx === sample.questions.length - 1
          ? {
              ...q,
              type: 'essay',
              content: 'Đặt tính rồi tính: a) 45 210 + 18 395 b) 76 400 - 29 150 c) 245 × 12'
            }
          : q
    )
  );
  // Confirm pending approval flag is true (teacher has not approved diagram yet)
  assert.equal(enrichedQs[3].imagePendingTeacherApproval, true);

  const examPendingApproval = {
    ...sample,
    questions: enrichedQs
  };

  // Quality Gate MUST block when imagePendingTeacherApproval === true
  const blockedGate = validateExamForExport(examPendingApproval, 'student_exam');
  assert.equal(blockedGate.canExport, false);
  assert.ok(blockedGate.blockers.length > 0);
  await assert.rejects(() => generateExamDocxBytesAsync(examPendingApproval, 'student_exam'));
  await assert.rejects(() => generateDirectPdfBytes(examPendingApproval, 'student_exam'));
  assert.throws(() => buildPrintableExamHtml(examPendingApproval, 'student_exam'));

  // Once teacher approves the diagram (and all other checks pass), export succeeds!
  const approvedExam = {
    ...examPendingApproval,
    questions: examPendingApproval.questions.map((q) => ({
      ...q,
      imagePendingTeacherApproval: false
    }))
  };
  const passedGate = validateExamForExport(approvedExam, 'student_exam');
  assert.equal(passedGate.canExport, true);
  assert.equal(passedGate.blockers.length, 0);

  const docxBytes = await generateExamDocxBytesAsync(approvedExam, 'student_exam');
  assert.ok(docxBytes.length > 500);

  const pdfBytes = await generateDirectPdfBytes(approvedExam, 'student_exam');
  assert.ok(pdfBytes.length > 1000);
  const pdfHeader = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
  assert.equal(pdfHeader, '%PDF-');

  const html = buildPrintableExamHtml(approvedExam, 'student_exam');
  assert.ok(html.includes('<svg'));
  assert.ok(html.includes('<br/>a) 45 210'));
  assert.ok(html.includes('<br/>b) 76 400'));
  assert.ok(html.includes('<br/>c) 245'));
});
