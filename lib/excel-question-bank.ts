import * as XLSX from 'xlsx';
import {
  GradingItem,
  ImportConfidenceLevel,
  PersonalQuestionBankItem,
  QuestionItem,
  QuestionLevel,
  QuestionOption,
  QuestionType
} from './types';
import { GRADE_4_LESSONS } from './curriculum-data';

export interface ParsedExcelWorkbookResult {
  sheetNames: string[];
  sheetTables: string[][][];
  rawText: string;
  rowCount: number;
  detectedType: 'question_bank' | 'teaching_plan' | 'exam_text' | 'unknown';
  questionBankItems: PersonalQuestionBankItem[];
  extractedLessonNumbers: number[];
  extractedTopics: string[];
  confidenceSummary: Record<ImportConfidenceLevel, number>;
}

function normalizeHeaderKey(key: string): string {
  return String(key || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
}

function parseLevelValue(raw: unknown): { level: QuestionLevel; explicit: boolean } {
  const s = String(raw || '').toLowerCase().trim();
  if (!s) return { level: 1, explicit: false };
  if (s.includes('3') || s.includes('m3') || s.includes('van dung') || s.includes('vận dụng')) {
    return { level: 3, explicit: true };
  }
  if (
    s.includes('2') ||
    s.includes('m2') ||
    s.includes('ket noi') ||
    s.includes('kết nối') ||
    s.includes('thong hieu') ||
    s.includes('thông hiểu')
  ) {
    return { level: 2, explicit: true };
  }
  if (s.includes('1') || s.includes('m1') || s.includes('nhan biet') || s.includes('nhận biết')) {
    return { level: 1, explicit: true };
  }
  return { level: 1, explicit: false };
}

function parseQuestionTypeValue(raw: unknown, hasOptions: boolean): QuestionType {
  const s = String(raw || '').toLowerCase();
  if ((s.includes('dung') && s.includes('sai')) || s.includes('true_false') || s.includes('đúng')) {
    return 'true_false';
  }
  if (s.includes('noi') || s.includes('nối') || s.includes('matching')) return 'matching';
  if (s.includes('dien') || s.includes('điền') || s.includes('khuyet') || s.includes('fill')) {
    return 'fill_blank';
  }
  if (s.includes('tra loi ngan') || s.includes('trả lời ngắn') || s.includes('short')) {
    return 'short_answer';
  }
  if (s.includes('dat tinh') || s.includes('đặt tính') || s.includes('vertical')) {
    return 'vertical_calc';
  }
  if (s.includes('tu luan') || s.includes('tự luận') || s.includes('essay') || s.includes('loi van') || s.trim() === 'tl') {
    return 'essay';
  }
  if (s.includes('trac nghiem') || s.includes('trắc nghiệm') || s.includes('mcq') || s.trim() === 'tn' || hasOptions) {
    return 'mcq';
  }
  return hasOptions ? 'mcq' : 'essay';
}

function parseLessonIdValue(raw: unknown, contentFallback: string): number | undefined {
  const combined = `${String(raw || '')} ${contentFallback}`;
  const match = combined.match(/bài\s*(\d{1,2})/i) || String(raw || '').trim().match(/^(\d{1,2})$/);
  if (match) {
    const id = parseInt(match[1], 10);
    if (id >= 1 && id <= 73) return id;
  }
  return undefined;
}

export function parseExcelBufferToStructuredData(
  buffer: ArrayBuffer | Buffer,
  fileName: string = 'workbook.xlsx'
): ParsedExcelWorkbookResult {
  const isCsv = fileName.toLowerCase().endsWith('.csv');
  const nodeBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const workbook = isCsv
    ? XLSX.read(nodeBuf.toString('utf-8'), { type: 'string' })
    : XLSX.read(nodeBuf, { type: 'buffer' });
  const sheetNames = workbook.SheetNames || [];
  const sheetTables: string[][][] = [];
  const textBlocks: string[] = [];
  const questionBankItems: PersonalQuestionBankItem[] = [];
  const lessonSet = new Set<number>();
  const topicSet = new Set<string>();
  const confidenceSummary: Record<ImportConfidenceLevel, number> = {
    'Chắc chắn': 0,
    'Cần kiểm tra': 0,
    'Không đọc được': 0
  };
  let totalRows = 0;

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: ''
    });
    const matrixRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: ''
    });

    const tableRows: string[][] = [];
    for (const r of matrixRows) {
      if (!Array.isArray(r)) continue;
      const cells = r.map((cell) => String(cell ?? '').replace(/\|/g, '/').trim());
      if (cells.some((c) => c.length > 0)) {
        // Trim trailing empty cells while keeping intermediate empty cells so column indices stay intact
        let lastNonEmpty = cells.length - 1;
        while (lastNonEmpty >= 0 && !cells[lastNonEmpty]) lastNonEmpty--;
        const trimmedRow = cells.slice(0, lastNonEmpty + 1);
        tableRows.push(trimmedRow);
        const line = trimmedRow.join(' | ');
        totalRows += 1;
        textBlocks.push(line);
        const lessonMatches = line.matchAll(/bài\s*(\d{1,2})/gi);
        for (const m of lessonMatches) {
          const num = parseInt(m[1], 10);
          if (num >= 1 && num <= 73) lessonSet.add(num);
        }
      }
    }
    if (tableRows.length > 0) {
      sheetTables.push(tableRows);
    }

    jsonRows.forEach((rowObj, idx) => {
      const normMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(rowObj)) {
        normMap[normalizeHeaderKey(k)] = String(v ?? '').trim();
      }

      const content =
        normMap['noidung'] ||
        normMap['cauhoi'] ||
        normMap['debai'] ||
        normMap['noidungcauhoi'] ||
        normMap['question'] ||
        normMap['stem'] ||
        '';

      // Skip blank or corrupt rows cleanly
      if (!content || content.length < 5 || content.includes('\uFFFD')) return;

      const optA = normMap['a'] || normMap['dapana'] || normMap['phuongana'] || normMap['optiona'] || '';
      const optB = normMap['b'] || normMap['dapanb'] || normMap['phuonganb'] || normMap['optionb'] || '';
      const optC = normMap['c'] || normMap['dapanc'] || normMap['phuonganc'] || normMap['optionc'] || '';
      const optD = normMap['d'] || normMap['dapand'] || normMap['phuongand'] || normMap['optiond'] || '';
      const hasOptions = Boolean(optA && optB);

      const rawType = normMap['dangcau'] || normMap['loaicau'] || normMap['hinhthuc'] || normMap['type'] || '';
      const qType = parseQuestionTypeValue(rawType, hasOptions);
      const levelParsed = parseLevelValue(normMap['mucdo'] || normMap['muc'] || normMap['level']);
      const unitSubtopic = normMap['donvikienthuc'] || normMap['bai'] || normMap['baihoc'] || '';
      const lessonId = parseLessonIdValue(
        normMap['bai'] || normMap['baihoc'] || normMap['lesson'] || normMap['lessonid'] || unitSubtopic,
        content
      );
      if (typeof lessonId === 'number') {
        lessonSet.add(lessonId);
      }

      const matchedLesson =
        typeof lessonId === 'number'
          ? GRADE_4_LESSONS.find((l) => l.id === lessonId)
          : undefined;
      const explicitTopic = normMap['machkienthuc'] || normMap['chude'] || normMap['topic'] || '';
      const topic = explicitTopic || matchedLesson?.topic || 'Chưa xác định';
      if (topic !== 'Chưa xác định') {
        topicSet.add(topic);
      }

      const learningObjective =
        normMap['yccd'] ||
        normMap['yeucaucandat'] ||
        normMap['muctieu'] ||
        normMap['objective'] ||
        '';

      const solutionStructure =
        normMap['cautrucloigiai'] ||
        normMap['phuongphapgiai'] ||
        normMap['dangtoan'] ||
        unitSubtopic ||
        matchedLesson?.mathTypes?.[0] ||
        '';

      const rawAnswer =
        normMap['dapan'] ||
        normMap['dapandung'] ||
        normMap['ketqua'] ||
        normMap['answer'] ||
        '';

      const detailedSolution =
        normMap['loigiaihdc'] ||
        normMap['loigiai'] ||
        normMap['huongdancham'] ||
        normMap['hdc'] ||
        normMap['giaichitiet'] ||
        normMap['solution'] ||
        (rawAnswer ? `Đáp án ghi nhận từ tệp: ${rawAnswer}` : 'Chưa có lời giải chi tiết trong tệp Excel.');

      const rawScore = parseFloat((normMap['diem'] || normMap['score'] || '').replace(',', '.'));
      const scoreNum = Number.isFinite(rawScore) && rawScore > 0 ? rawScore : 0;

      const options: QuestionOption[] | undefined = hasOptions
        ? ([
            { id: 'A' as const, text: optA.replace(/^[A-D][\.\)\:]\s*/i, '') },
            { id: 'B' as const, text: optB.replace(/^[A-D][\.\)\:]\s*/i, '') },
            optC ? { id: 'C' as const, text: optC.replace(/^[A-D][\.\)\:]\s*/i, '') } : null,
            optD ? { id: 'D' as const, text: optD.replace(/^[A-D][\.\)\:]\s*/i, '') } : null
          ].filter(Boolean) as QuestionOption[])
        : undefined;

      const cleanCorrectOpt = (['A', 'B', 'C', 'D'].find((letter) =>
        rawAnswer.toUpperCase().trim().startsWith(letter)
      ) || undefined) as 'A' | 'B' | 'C' | 'D' | undefined;

      const missingReasons: string[] = [];
      if (qType === 'mcq' && !cleanCorrectOpt) missingReasons.push('thiếu đáp án đúng (A/B/C/D)');
      if (qType !== 'mcq' && !rawAnswer && !normMap['loigiai'] && !normMap['huongdancham'] && !normMap['loigiaihdc']) {
        missingReasons.push('thiếu đáp án/hướng dẫn chấm');
      }
      if (scoreNum <= 0) missingReasons.push('thiếu điểm số');
      if (!levelParsed.explicit) missingReasons.push('chưa ghi rõ mức độ');
      if (typeof lessonId !== 'number' && !unitSubtopic) missingReasons.push('chưa ghi rõ đơn vị kiến thức/bài học');

      const importConfidence: ImportConfidenceLevel = missingReasons.length === 0 ? 'Chắc chắn' : 'Cần kiểm tra';
      confidenceSummary[importConfidence] += 1;

      const confidenceNote =
        missingReasons.length > 0 ? `Cần kiểm tra: ${missingReasons.join(', ')}.` : undefined;

      const explicitId = normMap['id'] || '';
      const qId = explicitId || `excel-q-${Date.now()}-${idx + 1}`;
      const examPeriodMeta = normMap['kykiemtra'] || '';
      const rowStatusMeta = normMap['trangthai'] || '';
      const questionItem: QuestionItem = {
        id: qId,
        order: questionBankItems.length + 1,
        type: qType,
        level: levelParsed.level,
        topic,
        subtopic: unitSubtopic || matchedLesson?.title || (lessonId ? `Bài ${lessonId}` : 'Chưa gán bài'),
        learningObjective,
        lessonId,
        mathType: solutionStructure || undefined,
        content,
        options,
        correctOption: qType === 'mcq' ? cleanCorrectOpt : undefined,
        shortAnswerExpected: qType === 'short_answer' && rawAnswer ? rawAnswer : undefined,
        score: scoreNum,
        sourceReason: 'Từ kho câu hỏi nội bộ',
        verifiedStatus:
          importConfidence === 'Chắc chắn' ? 'Cần xem lại' : 'Cần giáo viên xác nhận',
        importConfidence,
        importConfidenceNote: [confidenceNote, examPeriodMeta && `Kỳ: ${examPeriodMeta}`, rowStatusMeta && `Trạng thái: ${rowStatusMeta}`].filter(Boolean).join(' | ') || undefined
      };

      const gradingItem: GradingItem = {
        questionId: qId,
        questionOrder: questionBankItems.length + 1,
        answerSummary:
          qType === 'mcq'
            ? cleanCorrectOpt
              ? `Chọn ${cleanCorrectOpt}`
              : 'Chưa xác định đáp án đúng – Cần giáo viên xác nhận'
            : rawAnswer || 'Chưa có đáp án trong tệp – Cần giáo viên xác nhận',
        detailedSolution,
        score: scoreNum
      };

      questionBankItems.push({
        id: `bank-excel-${Date.now()}-${idx + 1}`,
        savedAt: new Date().toISOString(),
        sourceFileName: fileName,
        topic,
        lessonId,
        learningObjective,
        level: levelParsed.level,
        type: qType,
        solutionStructure: solutionStructure || undefined,
        importConfidence,
        importConfidenceNote: confidenceNote,
        question: questionItem,
        grading: gradingItem,
        tags: [
          lessonId ? `Bài ${lessonId}` : 'Chưa gán bài',
          levelParsed.explicit ? `Mức ${levelParsed.level}` : 'Chưa rõ mức độ',
          topic,
          qType === 'mcq' ? 'Trắc nghiệm' : 'Tự luận',
          importConfidence
        ]
      });
    });
  }

  const rawText = textBlocks.join('\n').trim();
  const extractedLessonNumbers = Array.from(lessonSet).sort((a, b) => a - b);

  let detectedType: 'question_bank' | 'teaching_plan' | 'exam_text' | 'unknown' = 'unknown';
  if (questionBankItems.length > 0) {
    detectedType = 'question_bank';
  } else if (/tuần\s*\d+|kế\s*hoạch\s*dạy\s*học|phân\s*phối\s*chương\s*trình|tiết\s*\d+/i.test(rawText)) {
    detectedType = 'teaching_plan';
  } else if (/câu\s*\d+|đề\s*kiểm\s*tra|trắc\s*nghiệm|tự\s*luận/i.test(rawText)) {
    detectedType = 'exam_text';
  }

  return {
    sheetNames,
    sheetTables,
    rawText,
    rowCount: totalRows,
    detectedType,
    questionBankItems,
    extractedLessonNumbers,
    extractedTopics: Array.from(topicSet),
    confidenceSummary
  };
}
