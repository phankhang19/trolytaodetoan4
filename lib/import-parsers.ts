import {
  AttachmentUploadKind,
  GradingItem,
  ImportCellValidationError,
  ImportConfidenceLevel,
  ImportNumberingDiagnostics,
  MatrixRow,
  MatrixSlotSpec,
  PersonalQuestionBankItem,
  QuestionItem,
  QuestionLevel,
  QuestionOption,
  QuestionType
} from './types';
import { GRADE_4_LESSONS } from './curriculum-data';

export interface SplitQuestionBlock {
  order: number;
  explicitNumber: number | null;
  explicitScore?: number;
  rawBlock: string;
}

export interface ParsedMatrixResult {
  rows: MatrixRow[];
  totalQuestions: number;
  totalScore: number;
  confidenceSummary: Record<ImportConfidenceLevel, number>;
  validationErrors: ImportCellValidationError[];
  detectedSummary: string;
  unreadableWarning?: string;
}

export interface ParsedSpecificationResult {
  slots: MatrixSlotSpec[];
  rows: MatrixRow[];
  totalQuestions: number;
  totalScore: number;
  confidenceSummary: Record<ImportConfidenceLevel, number>;
  validationErrors: ImportCellValidationError[];
  detectedSummary: string;
  unreadableWarning?: string;
}

export interface ParsedQuestionBankResult {
  questions: QuestionItem[];
  gradingGuide: GradingItem[];
  questionBankItems: PersonalQuestionBankItem[];
  numberingDiagnostics: ImportNumberingDiagnostics;
  confidenceSummary: Record<ImportConfidenceLevel, number>;
  detectedSummary: string;
  unreadableWarning?: string;
}

function emptyConfidenceSummary(): Record<ImportConfidenceLevel, number> {
  return {
    'Chắc chắn': 0,
    'Cần kiểm tra': 0,
    'Không đọc được': 0
  };
}

function hasGarbledChars(text: string): boolean {
  if (!text) return true;
  if (text.includes('\uFFFD')) return true;
  const controlMatches = text.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g);
  return Boolean(controlMatches && controlMatches.length > 2);
}

/**
 * Phát hiện nhảy số / thiếu số / trùng số thứ tự câu hỏi (VD: 1, 2, 3, 5, 6, 10, 10).
 */
export function detectNumberingDiagnostics(rawText: string): ImportNumberingDiagnostics {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n');
  const observedNumbers: number[] = [];
  const headerRegex = /(?:^|\n)\s*(?:Câu|Bài)\s*(\d{1,3})\s*(?:\([\d.,]+\s*(?:điểm|đ)\))?\s*[:.)\-]/gi;

  for (const m of cleaned.matchAll(headerRegex)) {
    const num = parseInt(m[1], 10);
    if (Number.isFinite(num) && num > 0 && num <= 200) {
      observedNumbers.push(num);
    }
  }

  if (observedNumbers.length === 0) {
    return {
      observedNumbers: [],
      missingNumbers: [],
      duplicateNumbers: [],
      warnings: []
    };
  }

  const seen = new Set<number>();
  const duplicateSet = new Set<number>();
  for (const n of observedNumbers) {
    if (seen.has(n)) duplicateSet.add(n);
    seen.add(n);
  }
  const duplicateNumbers = Array.from(duplicateSet).sort((a, b) => a - b);

  const minNum = Math.min(...observedNumbers);
  const maxNum = Math.max(...observedNumbers);
  const expectedStart = minNum === 1 ? 1 : minNum;
  const missingNumbers: number[] = [];
  for (let i = expectedStart; i <= maxNum; i++) {
    if (!seen.has(i)) {
      missingNumbers.push(i);
    }
  }

  const warnings: string[] = [];
  if (missingNumbers.length > 0) {
    warnings.push(
      `Phát hiện thiếu hoặc nhảy số thứ tự câu: ${missingNumbers.join(', ')} (dãy số đọc được: ${observedNumbers.join(', ')}).`
    );
  }
  if (duplicateNumbers.length > 0) {
    warnings.push(
      `Phát hiện trùng số thứ tự câu: ${duplicateNumbers.join(', ')}. Thầy/Cô vui lòng kiểm tra lại tệp gốc.`
    );
  }

  return {
    observedNumbers,
    missingNumbers,
    duplicateNumbers,
    warnings
  };
}

/**
 * Tách câu hỏi ở cấp "Câu N" / "Bài N" và giữ nguyên các ý nhỏ a), b), c) bên trong cùng một câu hỏi.
 */
export function splitPreservingSubItems(rawText: string): SplitQuestionBlock[] {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  const topHeaderRegex =
    /(?:^|\n)\s*(?:Câu|Bài)\s*(\d{1,3})\s*(?:\(([\d.,]+)\s*(?:điểm|đ)\))?\s*[:.)\-]?\s*([\s\S]*?)(?=(?:\n\s*(?:Câu|Bài)\s*\d{1,3}\s*(?:\([\d.,]+\s*(?:điểm|đ)\))?\s*[:.)\-])|$)/gi;

  const matches = [...cleaned.matchAll(topHeaderRegex)];
  if (matches.length > 0) {
    return matches.map((m, idx) => {
      const explicitNumber = parseInt(m[1], 10);
      const explicitScore = m[2] ? parseFloat(m[2].replace(',', '.')) : undefined;
      const body = String(m[3] || '').trim();
      return {
        order: idx + 1,
        explicitNumber: Number.isFinite(explicitNumber) ? explicitNumber : null,
        explicitScore:
          typeof explicitScore === 'number' && Number.isFinite(explicitScore) && explicitScore > 0
            ? explicitScore
            : undefined,
        rawBlock: body
      };
    });
  }

  // Fallback by double newline ONLY if paragraphs are not sub-items a), b), c) belonging to the previous block
  const rawChunks = cleaned
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 4);

  const mergedBlocks: string[] = [];
  for (const chunk of rawChunks) {
    const isSubItemOnly = /^[a-dA-D][\.\)]\s+/.test(chunk) && !/^(?:Câu|Bài)\s*\d+/i.test(chunk);
    if (isSubItemOnly && mergedBlocks.length > 0) {
      mergedBlocks[mergedBlocks.length - 1] = `${mergedBlocks[mergedBlocks.length - 1]}\n${chunk}`;
    } else {
      mergedBlocks.push(chunk);
    }
  }

  return mergedBlocks.map((block, idx) => ({
    order: idx + 1,
    explicitNumber: null,
    explicitScore: undefined,
    rawBlock: block
  }));
}

function parseExplicitLevel(text: string): QuestionLevel | undefined {
  const lower = text.toLowerCase();
  if (/mức\s*3|mức\s*độ\s*3|vận\s*dụng/i.test(lower)) return 3;
  if (/mức\s*2|mức\s*độ\s*2|kết\s*nối|thông\s*hiểu/i.test(lower)) return 2;
  if (/mức\s*1|mức\s*độ\s*1|nhận\s*biết/i.test(lower)) return 1;
  return undefined;
}

function parseExplicitTopic(text: string): string | undefined {
  const lower = text.toLowerCase();
  if (/thống\s*kê|xác\s*suất/i.test(lower)) return 'Một số yếu tố Thống kê và Xác suất';
  if (/hình\s*học|đo\s*lường/i.test(lower)) return 'Hình học và Đo lường';
  if (/số\s*và\s*phép\s*tính/i.test(lower)) return 'Số và phép tính';
  return undefined;
}

function parseExplicitLessonId(text: string): number | undefined {
  const m = text.match(/bài\s*(?:học\s*)?(?:số\s*)?(\d{1,2})\b/i);
  if (m) {
    const id = parseInt(m[1], 10);
    if (id >= 1 && id <= 73 && GRADE_4_LESSONS.some((l) => l.id === id)) {
      return id;
    }
  }
  return undefined;
}

function parseExplicitMcqOptions(body: string): {
  stem: string;
  options: QuestionOption[] | undefined;
} {
  const optRegex =
    /(?:^|\n|\s)([A-D])[\.\)\:]\s+([\s\S]*?)(?=(?:\n|\s)[A-D][\.\)\:]\s+|\n\s*(?:Đáp\s*án|Lời\s*giải|Hướng\s*dẫn)|$)/g;
  const optMatches = [...body.matchAll(optRegex)];
  const byLetter = new Map<string, string>();
  for (const om of optMatches) {
    const letter = om[1].toUpperCase();
    const text = String(om[2] || '').replace(/\s+/g, ' ').trim();
    if (text && !byLetter.has(letter)) {
      byLetter.set(letter, text);
    }
  }
  if (byLetter.has('A') && byLetter.has('B')) {
    const firstOptIdx = body.search(/(?:^|\n|\s)A[\.\)\:]\s+/);
    const stem = firstOptIdx > 0 ? body.slice(0, firstOptIdx).trim() : body;
    const options: QuestionOption[] = (['A', 'B', 'C', 'D'] as const)
      .filter((id) => byLetter.has(id))
      .map((id) => ({ id, text: byLetter.get(id)! }));
    return { stem, options };
  }
  return { stem: body, options: undefined };
}

function parseExplicitAnswer(body: string): {
  explicitCorrectOption?: 'A' | 'B' | 'C' | 'D';
  explicitAnswerText?: string;
} {
  const mcqAns = body.match(
    /(?:đáp\s*án(?:\s*đúng)?|chọn\s*phương\s*án|phương\s*án\s*đúng)\s*[:\-]?\s*([A-D])\b/i
  );
  if (mcqAns) {
    return {
      explicitCorrectOption: mcqAns[1].toUpperCase() as 'A' | 'B' | 'C' | 'D',
      explicitAnswerText: mcqAns[1].toUpperCase()
    };
  }
  const textAns = body.match(/(?:đáp\s*số|đáp\s*án|kết\s*quả)\s*[:\-]\s*([^\n]+)/i);
  if (textAns && textAns[1]?.trim()) {
    return {
      explicitAnswerText: textAns[1].trim()
    };
  }
  return {};
}

function normalizeColHeader(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
}

function parseNumericCellStrict(cell: string | undefined): number {
  const s = String(cell || '').trim();
  if (!s) return 0;
  const cleaned = s.replace(/đ|điểm|diem/gi, '').trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return 0;
  const val = parseFloat(cleaned);
  return Number.isFinite(val) ? val : 0;
}

/**
 * Item 9: Kiểm tra ô số nguyên không âm KHÔNG ép kiểu âm thầm (-1 -> 0 hoặc 2.5 -> 2).
 */
function parseStrictNonNegativeIntCell(
  rawCell: string | undefined,
  rowIndex: number,
  columnName: string,
  validationErrors: ImportCellValidationError[]
): number {
  const s = String(rawCell || '').trim();
  if (!s || s === '-' || s === '—') return 0;
  const normalized = s.replace(',', '.');
  if (/^-\d/.test(normalized)) {
    validationErrors.push({
      rowIndex,
      columnName,
      rawValue: s,
      message: `Hàng ${rowIndex + 1}, cột "${columnName}": Giá trị "${s}" là số âm (không hợp lệ cho số câu hỏi).`,
      severity: 'error'
    });
    return 0;
  }
  if (/^\d+\.\d+$/.test(normalized)) {
    validationErrors.push({
      rowIndex,
      columnName,
      rawValue: s,
      message: `Hàng ${rowIndex + 1}, cột "${columnName}": Số câu hỏi "${s}" phải là số nguyên, không được là số thập phân.`,
      severity: 'error'
    });
    return 0;
  }
  if (!/^\d+$/.test(normalized)) {
    validationErrors.push({
      rowIndex,
      columnName,
      rawValue: s,
      message: `Hàng ${rowIndex + 1}, cột "${columnName}": Giá trị "${s}" không phải số nguyên hợp lệ.`,
      severity: 'error'
    });
    return 0;
  }
  return parseInt(normalized, 10);
}

/**
 * Item 9: Kiểm tra ô điểm số KHÔNG âm thầm bỏ qua số âm hoặc chữ sai định dạng.
 */
function parseStrictScoreCell(
  rawCell: string | undefined,
  rowIndex: number,
  columnName: string,
  validationErrors: ImportCellValidationError[]
): number {
  const s = String(rawCell || '').trim();
  if (!s || s === '-' || s === '—') return 0;
  const cleaned = s.replace(/đ|điểm|diem/gi, '').trim().replace(',', '.');
  if (/^-\d/.test(cleaned)) {
    validationErrors.push({
      rowIndex,
      columnName,
      rawValue: s,
      message: `Hàng ${rowIndex + 1}, cột "${columnName}": Điểm số "${s}" không được là số âm.`,
      severity: 'error'
    });
    return 0;
  }
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
    validationErrors.push({
      rowIndex,
      columnName,
      rawValue: s,
      message: `Hàng ${rowIndex + 1}, cột "${columnName}": Điểm số "${s}" không đúng định dạng số.`,
      severity: 'error'
    });
    return 0;
  }
  const val = parseFloat(cleaned);
  return Number.isFinite(val) ? Number(val.toFixed(2)) : 0;
}

/**
 * Ghép tiêu đề 2 dòng gộp ô (VD: Dòng 1: "Mức 1 | | Mức 2 | | Mức 3 | | Tổng điểm",
 * Dòng 2: "TN | TL | TN | TL | TN | TL | ") thành danh sách tên cột chuẩn.
 */
function combineMultiRowHeaders(row1: string[], row2: string[]): string[] {
  const len = Math.max(row1.length, row2.length);
  const combined: string[] = [];
  let carriedParent = '';
  for (let i = 0; i < len; i++) {
    const c1 = String(row1[i] || '').trim();
    const c2 = String(row2[i] || '').trim();
    if (c1) {
      carriedParent = c1;
    }
    const parentForSub =
      !c1 && c2 && /^(?:tn|tl|trắc\s*nghiệm|tự\s*luận)$/i.test(c2) ? carriedParent : c1;
    if (parentForSub && c2 && parentForSub.toLowerCase() !== c2.toLowerCase()) {
      combined.push(`${parentForSub}_${c2}`);
    } else {
      combined.push(c1 || c2);
    }
  }
  return combined;
}

function countMatrixLevelColumns(map: Record<string, number> | null): number {
  if (!map) return 0;
  return [map.l1Mcq, map.l1Essay, map.l2Mcq, map.l2Essay, map.l3Mcq, map.l3Essay].filter(
    (v) => typeof v === 'number'
  ).length;
}

function detectMatrixHeaderMap(row: string[]): Record<string, number> | null {
  const map: Record<string, number> = {};
  row.forEach((cell, idx) => {
    const key = normalizeColHeader(cell);
    if (!key) return;
    if (key === 'machkienthuc' || key === 'chude' || key === 'topic') map.topic = idx;
    else if (key === 'donvikienthuc' || key === 'noidungkienthuc' || key === 'subtopic' || key === 'baihoc') {
      map.subtopic = idx;
    } else if (key === 'yccd' || key === 'yeucaucandat' || key === 'objective') map.lo = idx;
    else if (key === 'm1tn' || key === 'muc1tn' || key === 'nb_tn' || key === 'nbtn' || key === 'muc1tracnghiem' || key === 'nhanbiettn') map.l1Mcq = idx;
    else if (key === 'm1tl' || key === 'muc1tl' || key === 'nb_tl' || key === 'nbtl' || key === 'muc1tuluan' || key === 'nhanbiettl') map.l1Essay = idx;
    else if (key === 'm2tn' || key === 'muc2tn' || key === 'th_tn' || key === 'thtn' || key === 'muc2tracnghiem' || key === 'ketnoitn' || key === 'thonghieutn') map.l2Mcq = idx;
    else if (key === 'm2tl' || key === 'muc2tl' || key === 'th_tl' || key === 'thtl' || key === 'muc2tuluan' || key === 'ketnoitl' || key === 'thonghieutl') map.l2Essay = idx;
    else if (key === 'm3tn' || key === 'muc3tn' || key === 'vd_tn' || key === 'vdtn' || key === 'muc3tracnghiem' || key === 'vandungtn') map.l3Mcq = idx;
    else if (key === 'm3tl' || key === 'muc3tl' || key === 'vd_tl' || key === 'vdtl' || key === 'muc3tuluan' || key === 'vandungtl') map.l3Essay = idx;
    else if (key === 'tongdiem' || key === 'diem' || key === 'totalscore') map.score = idx;
    else if (key === 'tongcau' || key === 'socau') map.totalQ = idx;
  });
  const countCols = countMatrixLevelColumns(map);
  if (countCols >= 2 || (typeof map.topic === 'number' && typeof map.score === 'number')) {
    return map;
  }
  return null;
}

function detectSpecHeaderMap(row: string[]): Record<string, number> | null {
  const map: Record<string, number> = {};
  row.forEach((cell, idx) => {
    const key = normalizeColHeader(cell);
    if (!key) return;
    if (key === 'cau' || key === 'vitri' || key === 'cauvitri' || key === 'vitricau' || key === 'stt' || key === 'tt') {
      map.order = idx;
    } else if (key === 'machkienthuc' || key === 'chude' || key === 'topic') map.topic = idx;
    else if (key === 'donvikienthuc' || key === 'noidungkienthuc' || key === 'subtopic' || key === 'baihoc') {
      map.subtopic = idx;
    } else if (key === 'yccd' || key === 'yeucaucandat' || key === 'objective') map.lo = idx;
    else if (key === 'mucdo' || key === 'muc' || key === 'level') map.level = idx;
    else if (key === 'dangcau' || key === 'loaicau' || key === 'hinhthuc' || key === 'type') map.type = idx;
    else if (key === 'diem' || key === 'score') map.score = idx;
  });
  if (typeof map.level === 'number' || typeof map.lo === 'number' || typeof map.type === 'number') {
    return map;
  }
  return null;
}

/**
 * Chuyển văn bản hoặc bảng ma trận thành MatrixRow[] KHÔNG tự đoán dữ liệu thiếu.
 * Giữ nguyên ô trống để bảo toàn vị trí cột (M1_TN, M1_TL, M2_TN, M2_TL, M3_TN, M3_TL, Tổng điểm).
 */
export function parseMatrixDocument(
  rawText: string,
  fileName: string = 'ma-tran.docx',
  structuredTables?: string[][][]
): ParsedMatrixResult {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  const confidenceSummary = emptyConfidenceSummary();
  const validationErrors: ImportCellValidationError[] = [];
  const rawTableRows: string[][] =
    structuredTables && structuredTables.length > 0
      ? structuredTables.flat()
      : cleaned
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.length >= 4 && (l.includes('|') || l.includes('\t')))
          .map((line) =>
            (line.includes('|') ? line.split('|') : line.split('\t')).map((c) => c.trim())
          );

  if (rawTableRows.length === 0) {
    return {
      rows: [],
      totalQuestions: 0,
      totalScore: 0,
      confidenceSummary,
      validationErrors,
      detectedSummary: `Không phát hiện hàng bảng ma trận nào trong tệp "${fileName}".`,
      unreadableWarning: `Tệp "${fileName}" trống hoặc không chứa bảng ma trận đúng cấu trúc.`
    };
  }

  let headerMap: Record<string, number> | null = null;
  let lastCarriedTopic = '';
  const rows: MatrixRow[] = [];

  for (let rowIdx = 0; rowIdx < rawTableRows.length; rowIdx++) {
    const cells = rawTableRows[rowIdx];
    if (cells.length < 3) continue;

    // Kiểm tra tiêu đề 2 dòng gộp ô TRƯỚC KHI chốt tiêu đề 1 dòng thiếu cột M1/M2/M3
    const singleHdr = detectMatrixHeaderMap(cells);
    const singleCountCols = countMatrixLevelColumns(singleHdr);
    if (singleCountCols < 2 && rowIdx + 1 < rawTableRows.length) {
      const mergedHeaderCells = combineMultiRowHeaders(cells, rawTableRows[rowIdx + 1]);
      const mergedHdr = detectMatrixHeaderMap(mergedHeaderCells);
      if (countMatrixLevelColumns(mergedHdr) >= 2) {
        headerMap = mergedHdr;
        rowIdx += 1; // Bỏ qua luôn dòng tiêu đề con (TN/TL)
        continue;
      }
    }
    if (singleHdr) {
      headerMap = singleHdr;
      continue;
    }

    const firstLower = (cells[0] || '').toLowerCase();
    const joined = cells.join(' ');
    if (/^(?:tt|stt|mạch\s*kiến\s*thức|chủ\s*đề)$/i.test(firstLower)) continue;
    if (/^(?:tổng\s*cộng|tổng\s*điểm|cộng)$/i.test(firstLower) || /^\s*tổng\s*cộng\b/i.test(joined)) {
      continue;
    }
    if (cells.filter(Boolean).length < 2) continue;

    if (hasGarbledChars(joined)) {
      confidenceSummary['Không đọc được'] += 1;
      validationErrors.push({
        rowIndex: rowIdx,
        columnName: 'Cả hàng',
        rawValue: joined.slice(0, 60),
        message: `Hàng ${rowIdx + 1}: Dữ liệu bị lỗi mã hóa ký tự, không đọc được.`,
        severity: 'error'
      });
      continue;
    }

    let topicRaw = '';
    let subtopic = '';
    let learningObjective = '';
    let l1Mcq = 0;
    let l1Essay = 0;
    let l2Mcq = 0;
    let l2Essay = 0;
    let l3Mcq = 0;
    let l3Essay = 0;
    let rowScore = 0;
    let hasExplicitScoreOrCounts = false;
    const errorsBeforeRow = validationErrors.length;

    if (headerMap) {
      topicRaw = typeof headerMap.topic === 'number' ? cells[headerMap.topic] || '' : '';
      subtopic = typeof headerMap.subtopic === 'number' ? cells[headerMap.subtopic] || '' : '';
      learningObjective = typeof headerMap.lo === 'number' ? cells[headerMap.lo] || '' : '';
      l1Mcq = typeof headerMap.l1Mcq === 'number' ? parseStrictNonNegativeIntCell(cells[headerMap.l1Mcq], rowIdx, 'M1_TN', validationErrors) : 0;
      l1Essay = typeof headerMap.l1Essay === 'number' ? parseStrictNonNegativeIntCell(cells[headerMap.l1Essay], rowIdx, 'M1_TL', validationErrors) : 0;
      l2Mcq = typeof headerMap.l2Mcq === 'number' ? parseStrictNonNegativeIntCell(cells[headerMap.l2Mcq], rowIdx, 'M2_TN', validationErrors) : 0;
      l2Essay = typeof headerMap.l2Essay === 'number' ? parseStrictNonNegativeIntCell(cells[headerMap.l2Essay], rowIdx, 'M2_TL', validationErrors) : 0;
      l3Mcq = typeof headerMap.l3Mcq === 'number' ? parseStrictNonNegativeIntCell(cells[headerMap.l3Mcq], rowIdx, 'M3_TN', validationErrors) : 0;
      l3Essay = typeof headerMap.l3Essay === 'number' ? parseStrictNonNegativeIntCell(cells[headerMap.l3Essay], rowIdx, 'M3_TL', validationErrors) : 0;
      rowScore = typeof headerMap.score === 'number' ? parseStrictScoreCell(cells[headerMap.score], rowIdx, 'Tổng điểm', validationErrors) : 0;
      hasExplicitScoreOrCounts =
        l1Mcq + l1Essay + l2Mcq + l2Essay + l3Mcq + l3Essay > 0 || rowScore > 0;
    } else {
      const hasLeadingIndex = /^\d{1,2}$/.test(cells[0] || '') && cells.length >= 10;
      const offset = hasLeadingIndex ? 1 : 0;
      topicRaw = cells[offset] || '';
      subtopic = cells[offset + 1] || '';
      learningObjective = cells[offset + 2] || '';

      if (cells.length >= offset + 9) {
        l1Mcq = parseStrictNonNegativeIntCell(cells[offset + 3], rowIdx, 'M1_TN', validationErrors);
        l1Essay = parseStrictNonNegativeIntCell(cells[offset + 4], rowIdx, 'M1_TL', validationErrors);
        l2Mcq = parseStrictNonNegativeIntCell(cells[offset + 5], rowIdx, 'M2_TN', validationErrors);
        l2Essay = parseStrictNonNegativeIntCell(cells[offset + 6], rowIdx, 'M2_TL', validationErrors);
        l3Mcq = parseStrictNonNegativeIntCell(cells[offset + 7], rowIdx, 'M3_TN', validationErrors);
        l3Essay = parseStrictNonNegativeIntCell(cells[offset + 8], rowIdx, 'M3_TL', validationErrors);
        rowScore = cells[offset + 9] ? parseStrictScoreCell(cells[offset + 9], rowIdx, 'Tổng điểm', validationErrors) : 0;
        hasExplicitScoreOrCounts =
          l1Mcq + l1Essay + l2Mcq + l2Essay + l3Mcq + l3Essay > 0 || rowScore > 0;
      } else {
        const numericCells = cells
          .slice(offset)
          .filter((c) => /^-?\d+(?:[.,]\d+)?$/.test(c));
        if (numericCells.length >= 6) {
          l1Mcq = parseStrictNonNegativeIntCell(numericCells[0], rowIdx, 'M1_TN', validationErrors);
          l1Essay = parseStrictNonNegativeIntCell(numericCells[1], rowIdx, 'M1_TL', validationErrors);
          l2Mcq = parseStrictNonNegativeIntCell(numericCells[2], rowIdx, 'M2_TN', validationErrors);
          l2Essay = parseStrictNonNegativeIntCell(numericCells[3], rowIdx, 'M2_TL', validationErrors);
          l3Mcq = parseStrictNonNegativeIntCell(numericCells[4], rowIdx, 'M3_TN', validationErrors);
          l3Essay = parseStrictNonNegativeIntCell(numericCells[5], rowIdx, 'M3_TL', validationErrors);
          rowScore = numericCells.length >= 7 ? parseStrictScoreCell(numericCells[6], rowIdx, 'Tổng điểm', validationErrors) : 0;
          hasExplicitScoreOrCounts = true;
        }
      }
    }

    // Kế thừa mạch kiến thức từ hàng trên khi ô Mạch kiến thức bị gộp dọc (vertically merged cell)
    if (topicRaw.trim()) {
      lastCarriedTopic = topicRaw.trim();
    } else if (lastCarriedTopic && (subtopic.trim() || learningObjective.trim())) {
      topicRaw = lastCarriedTopic;
    }

    const explicitTopic = parseExplicitTopic(`${topicRaw} ${subtopic}`);
    const rowQCount = l1Mcq + l1Essay + l2Mcq + l2Essay + l3Mcq + l3Essay;
    const rowHadCellError = validationErrors.length > errorsBeforeRow;
    if (!subtopic && !topicRaw && rowQCount === 0 && !rowHadCellError) {
      confidenceSummary['Không đọc được'] += 1;
      continue;
    }

    const isConfident = Boolean(
      !rowHadCellError &&
        (explicitTopic || topicRaw) &&
        subtopic &&
        learningObjective &&
        hasExplicitScoreOrCounts &&
        rowQCount > 0 &&
        rowScore > 0
    );
    const rowConfidence: ImportConfidenceLevel = isConfident ? 'Chắc chắn' : 'Cần kiểm tra';
    const lessonId = parseExplicitLessonId(joined);
    confidenceSummary[rowConfidence] += 1;

    rows.push({
      id: `imp-m-${rows.length + 1}`,
      topic: explicitTopic || topicRaw || 'Chưa xác định mạch kiến thức',
      subtopic: subtopic || 'Chưa rõ đơn vị kiến thức',
      learningObjective: learningObjective || 'Chưa có YCCĐ trong tệp (Cần kiểm tra)',
      lessonIds: lessonId ? [lessonId] : [],
      level1McqCount: l1Mcq,
      level1EssayCount: l1Essay,
      level2McqCount: l2Mcq,
      level2EssayCount: l2Essay,
      level3McqCount: l3Mcq,
      level3EssayCount: l3Essay,
      totalScore: rowScore
    });
  }

  const totalQuestions = rows.reduce(
    (sum, r) =>
      sum +
      r.level1McqCount +
      r.level1EssayCount +
      r.level2McqCount +
      r.level2EssayCount +
      r.level3McqCount +
      r.level3EssayCount,
    0
  );
  const totalScore = Number(rows.reduce((sum, r) => sum + (r.totalScore || 0), 0).toFixed(2));

  const warningParts: string[] = [];
  if (rows.length === 0) {
    warningParts.push(
      `Không nhận diện được hàng bảng ma trận hợp lệ trong tệp "${fileName}". Tệp cần chứa bảng ma trận chuẩn gồm các cột kiến thức, mức độ và điểm số.`
    );
  }
  if (validationErrors.length > 0) {
    warningParts.push(
      `Phát hiện ${validationErrors.length} ô dữ liệu sai định dạng (số âm, số thập phân ở ô số câu hoặc chữ không hợp lệ). Hệ thống không tự sửa dữ liệu; Thầy/Cô vui lòng kiểm tra lại.`
    );
  } else if (confidenceSummary['Cần kiểm tra'] > 0) {
    warningParts.push(
      `Có ${confidenceSummary['Cần kiểm tra']} hàng ma trận thiếu cột số câu/điểm hoặc YCCĐ rõ ràng, hệ thống không tự đoán dữ liệu thiếu.`
    );
  }

  return {
    rows,
    totalQuestions,
    totalScore,
    confidenceSummary,
    validationErrors,
    detectedSummary:
      rows.length > 0
        ? `Phát hiện ma trận gồm ${rows.length} hàng kiến thức (${totalQuestions} câu hỏi, tổng ${totalScore} điểm).`
        : `Chưa phát hiện được hàng bảng ma trận hợp lệ từ "${fileName}".`,
    unreadableWarning: warningParts.length > 0 ? warningParts.join(' ') : undefined
  };
}

/**
 * Chuyển văn bản hoặc bảng đặc tả thành danh sách vị trí câu (MatrixSlotSpec[]) KHÔNG tự đoán.
 */
export function parseSpecificationDocument(
  rawText: string,
  fileName: string = 'bang-dac-ta.docx',
  structuredTables?: string[][][]
): ParsedSpecificationResult {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  const confidenceSummary = emptyConfidenceSummary();
  const validationErrors: ImportCellValidationError[] = [];
  const rawTableRows: string[][] =
    structuredTables && structuredTables.length > 0
      ? structuredTables.flat()
      : cleaned
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.length >= 4 && (l.includes('|') || l.includes('\t')))
          .map((line) =>
            (line.includes('|') ? line.split('|') : line.split('\t')).map((c) => c.trim())
          );

  if (rawTableRows.length === 0) {
    return {
      slots: [],
      rows: [],
      totalQuestions: 0,
      totalScore: 0,
      confidenceSummary,
      validationErrors,
      detectedSummary: `Không phát hiện bảng đặc tả trong tệp "${fileName}".`,
      unreadableWarning: `Tệp "${fileName}" trống hoặc không chứa bảng đặc tả hợp lệ.`
    };
  }

  let headerMap: Record<string, number> | null = null;
  let lastCarriedTopic = '';
  const slots: MatrixSlotSpec[] = [];

  for (let rowIdx = 0; rowIdx < rawTableRows.length; rowIdx++) {
    const cells = rawTableRows[rowIdx];
    if (cells.length < 3) continue;
    const detectedHdr = detectSpecHeaderMap(cells);
    const looksLikeHeaderRow =
      detectedHdr &&
      cells.some((c) =>
        /^(?:tt|stt|câu\s*\/?\s*vị\s*trí|vị\s*trí|mạch\s*kiến\s*thức|mức\s*độ|dạng\s*câu|điểm)$/i.test(
          c.trim()
        )
      );
    if (looksLikeHeaderRow) {
      headerMap = detectedHdr;
      continue;
    }

    const joined = cells.join(' ');
    if (hasGarbledChars(joined)) {
      confidenceSummary['Không đọc được'] += 1;
      validationErrors.push({
        rowIndex: rowIdx,
        columnName: 'Cả hàng',
        rawValue: joined.slice(0, 60),
        message: `Hàng ${rowIdx + 1}: Dữ liệu bị lỗi ký tự, không đọc được.`,
        severity: 'error'
      });
      continue;
    }

    const firstLower = (cells[0] || '').toLowerCase();
    if (/^(?:tổng\s*cộng|tổng\s*điểm)$/i.test(firstLower)) continue;

    let orderCell = '';
    let topicCell = '';
    let subtopic = '';
    let learningObjective = '';
    let levelCell = '';
    let typeCell = '';
    let parsedScore = 0;
    const errorsBeforeRow = validationErrors.length;

    if (headerMap) {
      orderCell = typeof headerMap.order === 'number' ? cells[headerMap.order] || '' : '';
      topicCell = typeof headerMap.topic === 'number' ? cells[headerMap.topic] || '' : '';
      subtopic = typeof headerMap.subtopic === 'number' ? cells[headerMap.subtopic] || '' : '';
      learningObjective = typeof headerMap.lo === 'number' ? cells[headerMap.lo] || '' : '';
      levelCell = typeof headerMap.level === 'number' ? cells[headerMap.level] || '' : '';
      typeCell = typeof headerMap.type === 'number' ? cells[headerMap.type] || '' : '';
      parsedScore =
        typeof headerMap.score === 'number'
          ? parseStrictScoreCell(cells[headerMap.score], rowIdx, 'Điểm', validationErrors)
          : 0;
    } else if (cells.length >= 7) {
      orderCell = cells[0] || '';
      topicCell = cells[1] || '';
      subtopic = cells[2] || '';
      learningObjective = cells[3] || '';
      levelCell = cells[4] || '';
      typeCell = cells[5] || '';
      parsedScore = parseStrictScoreCell(cells[6], rowIdx, 'Điểm', validationErrors);
    } else {
      const scoreCandidate = cells.find(
        (c) => /^-?\d+(?:[.,]\d+)?\s*(?:đ|điểm)?$/i.test(c) && parseNumericCellStrict(c) <= 5
      );
      parsedScore = scoreCandidate
        ? parseStrictScoreCell(scoreCandidate, rowIdx, 'Điểm', validationErrors)
        : 0;
      const textCells = cells.filter((c) => c && c !== scoreCandidate);
      subtopic = textCells[1] || textCells[0] || '';
      learningObjective = textCells.find((c) => c.length >= 15 && c !== subtopic) || '';
    }

    if (topicCell.trim()) {
      lastCarriedTopic = topicCell.trim();
    } else if (lastCarriedTopic && (subtopic.trim() || learningObjective.trim())) {
      topicCell = lastCarriedTopic;
    }

    const explicitTopic = parseExplicitTopic(`${topicCell} ${joined}`);
    const explicitLevel = parseExplicitLevel(`${levelCell} ${joined}`);
    const lessonId = parseExplicitLessonId(joined);

    if (!explicitLevel) {
      validationErrors.push({
        rowIndex: rowIdx,
        columnName: 'Mức độ',
        rawValue: levelCell || '(trống)',
        message: `Hàng ${rowIdx + 1}: Thiếu hoặc không xác định được Mức độ (Mức 1/2/3). Hệ thống không tự gán mức độ mặc định; Thầy/Cô cần xác nhận.`,
        severity: 'error'
      });
    }

    const typeTarget = typeCell || joined;
    const isEssay = /tự\s*luận|essay|viết\s*lời\s*giải|trình\s*bày|^tl$/i.test(typeTarget.trim());
    const isMcq = /trắc\s*nghiệm|mcq|khoanh|^tn$/i.test(typeTarget.trim());
    const type: QuestionType = isEssay && !isMcq ? 'essay' : 'mcq';

    const orderNumMatch = orderCell.match(/(\d{1,2})/);
    const explicitOrder = orderNumMatch ? parseInt(orderNumMatch[1], 10) : slots.length + 1;
    const order = explicitOrder > 0 ? explicitOrder : slots.length + 1;

    const rowHadError = validationErrors.length > errorsBeforeRow;
    const isConfident = Boolean(
      !rowHadError && explicitTopic && explicitLevel && learningObjective && parsedScore > 0
    );
    const conf: ImportConfidenceLevel = isConfident ? 'Chắc chắn' : 'Cần kiểm tra';
    confidenceSummary[conf] += 1;

    slots.push({
      slotId: `imp-slot-${order}`,
      positionOrder: order,
      order,
      rowId: `imp-spec-row-${order}`,
      rowIndex: order - 1,
      topic: explicitTopic || topicCell || 'Chưa xác định mạch kiến thức',
      subtopic: subtopic || `Nội dung đặc tả ${order}`,
      learningObjective: learningObjective || 'Chưa có YCCĐ trong tệp (Cần kiểm tra)',
      lessonIds: lessonId ? [lessonId] : [],
      level: explicitLevel || (1 as QuestionLevel),
      type,
      score: parsedScore
    });
  }

  const rowMap = new Map<string, MatrixRow>();
  slots.forEach((slot) => {
    const key = `${slot.topic}__${slot.subtopic}`;
    const existing = rowMap.get(key) || {
      id: `imp-row-${rowMap.size + 1}`,
      topic: slot.topic,
      subtopic: slot.subtopic,
      learningObjective: slot.learningObjective,
      lessonIds: [...slot.lessonIds],
      level1McqCount: 0,
      level1EssayCount: 0,
      level2McqCount: 0,
      level2EssayCount: 0,
      level3McqCount: 0,
      level3EssayCount: 0,
      totalScore: 0,
      slotSpecs: []
    };
    const isObj = slot.type !== 'essay' && slot.type !== 'word_problem' && slot.type !== 'vertical_calc';
    if (slot.level === 1) {
      if (isObj) existing.level1McqCount += 1;
      else existing.level1EssayCount += 1;
    } else if (slot.level === 2) {
      if (isObj) existing.level2McqCount += 1;
      else existing.level2EssayCount += 1;
    } else {
      if (isObj) existing.level3McqCount += 1;
      else existing.level3EssayCount += 1;
    }
    existing.totalScore = Number((existing.totalScore + (slot.score || 0)).toFixed(2));
    existing.slotSpecs = [...(existing.slotSpecs || []), slot];
    rowMap.set(key, existing);
  });

  const rows = Array.from(rowMap.values());
  const totalScore = Number(slots.reduce((sum, s) => sum + (s.score || 0), 0).toFixed(2));
  const warningParts: string[] = [];
  if (slots.length === 0) {
    warningParts.push(`Chưa đọc được dòng bảng đặc tả câu hỏi hợp lệ từ tệp "${fileName}".`);
  }
  if (validationErrors.length > 0) {
    warningParts.push(
      `Phát hiện ${validationErrors.length} lỗi ô dữ liệu (thiếu mức độ hoặc điểm không hợp lệ). Thầy/Cô vui lòng rà soát trước khi áp dụng.`
    );
  } else if (confidenceSummary['Cần kiểm tra'] > 0) {
    warningParts.push(
      `Có ${confidenceSummary['Cần kiểm tra']} vị trí đặc tả thiếu mức độ, điểm hoặc YCCĐ rõ ràng (hệ thống không tự đoán).`
    );
  }

  return {
    slots,
    rows,
    totalQuestions: slots.length,
    totalScore,
    confidenceSummary,
    validationErrors,
    detectedSummary:
      slots.length > 0
        ? `Phát hiện bảng đặc tả gồm ${slots.length} vị trí câu hỏi (tổng ${totalScore} điểm).`
        : `Chưa phát hiện dòng đặc tả nào từ "${fileName}".`,
    unreadableWarning: warningParts.length > 0 ? warningParts.join(' ') : undefined
  };
}

/**
 * Phân tích ngân hàng câu hỏi / đề nhập văn bản với nguyên tắc CHỐNG SUY ĐOÁN:
 * - Không tự gán correctOption = 'A' khi thiếu đáp án.
 * - Không tự gán lessonId = 1 khi thiếu bài học.
 * - Không tự chia lại tổng điểm về 10.
 * - Giữ nguyên Bài 1 kèm các ý a), b), c) là một câu hỏi duy nhất.
 */
export function parseQuestionBankDocument(
  rawText: string,
  fileName: string = 'ngan-hang-cau-hoi.docx'
): ParsedQuestionBankResult {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  const confidenceSummary = emptyConfidenceSummary();
  const numberingDiagnostics = detectNumberingDiagnostics(cleaned);

  if (!cleaned) {
    return {
      questions: [],
      gradingGuide: [],
      questionBankItems: [],
      numberingDiagnostics,
      confidenceSummary,
      detectedSummary: `Không phát hiện câu hỏi nào trong tệp "${fileName}".`,
      unreadableWarning: `Tệp "${fileName}" trống hoặc không có văn bản đọc được.`
    };
  }

  const blocks = splitPreservingSubItems(cleaned);
  const questions: QuestionItem[] = [];
  const gradingGuide: GradingItem[] = [];
  const questionBankItems: PersonalQuestionBankItem[] = [];

  blocks.forEach((blk, idx) => {
    const order = blk.explicitNumber ?? idx + 1;
    const qId = `imp-q-${idx + 1}-${Date.now().toString(36)}`;
    const body = blk.rawBlock;

    if (!body || body.trim().length < 5 || hasGarbledChars(body)) {
      confidenceSummary['Không đọc được'] += 1;
      const unreadableQ: QuestionItem = {
        id: qId,
        order,
        type: 'essay',
        level: 1,
        topic: 'Chưa xác định',
        learningObjective: '',
        content: body || '[Nội dung không đọc được]',
        score: blk.explicitScore ?? 0,
        sourceReason: 'Giáo viên tự nhập',
        verifiedStatus: 'Cần giáo viên xác nhận',
        importConfidence: 'Không đọc được',
        slotFailureReason: 'Đoạn văn bản bị trống hoặc chứa ký tự lỗi không đọc được.'
      };
      questions.push(unreadableQ);
      gradingGuide.push({
        questionId: qId,
        questionOrder: order,
        answerSummary: 'Chưa đọc được nội dung – Cần giáo viên kiểm tra lại tệp gốc',
        detailedSolution: 'Chưa đọc được dữ liệu từ tệp.',
        score: unreadableQ.score
      });
      return;
    }

    const { stem, options } = parseExplicitMcqOptions(body);
    const isMcq = Boolean(options && options.length >= 2);
    const type: QuestionType = isMcq ? 'mcq' : 'essay';
    const { explicitCorrectOption, explicitAnswerText } = parseExplicitAnswer(body);
    const explicitLevel = parseExplicitLevel(body);
    const explicitTopic = parseExplicitTopic(body);
    const explicitLessonId = parseExplicitLessonId(body);

    const hasExplicitScore = typeof blk.explicitScore === 'number' && blk.explicitScore > 0;
    const score = hasExplicitScore ? blk.explicitScore! : 0;

    const missingParts: string[] = [];
    if (isMcq && !explicitCorrectOption) missingParts.push('thiếu đáp án đúng (A/B/C/D)');
    if (!isMcq && !explicitAnswerText) missingParts.push('thiếu đáp án/hướng dẫn chấm');
    if (!hasExplicitScore) missingParts.push('thiếu điểm câu hỏi');
    if (!explicitLevel) missingParts.push('chưa ghi rõ mức độ (Mức 1/2/3)');

    const importConfidence: ImportConfidenceLevel =
      missingParts.length === 0 ? 'Chắc chắn' : 'Cần kiểm tra';
    confidenceSummary[importConfidence] += 1;

    const questionItem: QuestionItem = {
      id: qId,
      order,
      type,
      level: explicitLevel || 1,
      topic: explicitTopic || 'Chưa xác định',
      lessonId: explicitLessonId,
      learningObjective: '',
      content: stem || body,
      options,
      correctOption: isMcq ? explicitCorrectOption : undefined,
      score,
      sourceReason: 'Giáo viên tự nhập',
      verifiedStatus:
        importConfidence === 'Chắc chắn' ? 'Cần xem lại' : 'Cần giáo viên xác nhận',
      importConfidence,
      slotFailureReason:
        missingParts.length > 0
          ? `Cần kiểm tra: ${missingParts.join(', ')}.`
          : undefined
    };

    const gradingItem: GradingItem = {
      questionId: qId,
      questionOrder: order,
      answerSummary: isMcq
        ? explicitCorrectOption
          ? `Chọn ${explicitCorrectOption}`
          : 'Chưa xác định đáp án đúng – Cần giáo viên xác nhận'
        : explicitAnswerText || 'Chưa có đáp án trong tệp – Cần giáo viên xác nhận',
      detailedSolution: explicitAnswerText
        ? `Theo tài liệu nhập: ${explicitAnswerText}`
        : 'Chưa có lời giải chi tiết trong tệp nhập. Giáo viên vui lòng bổ sung trước khi xuất.',
      rubricSteps:
        !isMcq && score > 0
          ? [
              {
                step: 1,
                description: 'Lời giải, phép tính và đáp số đúng theo hướng dẫn giáo viên xác nhận',
                subScore: score
              }
            ]
          : undefined,
      score
    };

    questions.push(questionItem);
    gradingGuide.push(gradingItem);

    questionBankItems.push({
      id: `imp-bank-${idx + 1}-${Date.now().toString(36)}`,
      savedAt: new Date().toISOString(),
      sourceFileName: fileName,
      solutionStructure: isMcq ? 'Trắc nghiệm khách quan' : 'Tự luận',
      importConfidence,
      question: questionItem,
      grading: gradingItem,
      tags: [
        explicitLessonId ? `Bài ${explicitLessonId}` : 'Chưa gán bài',
        explicitLevel ? `Mức ${explicitLevel}` : 'Chưa rõ mức độ',
        explicitTopic || 'Chưa phân mạch',
        importConfidence
      ]
    });
  });

  const mcqCount = questions.filter((q) => q.type === 'mcq').length;
  const essayCount = questions.filter((q) => q.type !== 'mcq').length;
  const totalExplicitScore = Number(
    questions.reduce((acc, q) => acc + (Number(q.score) || 0), 0).toFixed(2)
  );

  const detectedSummary =
    questions.length > 0
      ? `Phát hiện ${questions.length} câu hỏi (${mcqCount} trắc nghiệm, ${essayCount} tự luận${
          totalExplicitScore > 0 ? `, tổng điểm ghi nhận ${totalExplicitScore}đ` : ''
        }).`
      : `Chưa phát hiện được câu hỏi nào từ "${fileName}".`;

  const warnings: string[] = [...numberingDiagnostics.warnings];
  if (confidenceSummary['Không đọc được'] > 0) {
    warnings.push(
      `Có ${confidenceSummary['Không đọc được']} mục không đọc được nội dung rõ ràng.`
    );
  }
  if (confidenceSummary['Cần kiểm tra'] > 0) {
    warnings.push(
      `Có ${confidenceSummary['Cần kiểm tra']} câu hỏi thiếu đáp án, điểm hoặc mức độ (hệ thống giữ trống để Thầy/Cô xác nhận, không tự suy đoán).`
    );
  }

  return {
    questions,
    gradingGuide,
    questionBankItems,
    numberingDiagnostics,
    confidenceSummary,
    detectedSummary,
    unreadableWarning: warnings.length > 0 ? warnings.join(' ') : undefined
  };
}

export function getUploadKindLabel(kind?: AttachmentUploadKind): string {
  if (kind === 'matrix') return 'Ma trận đề';
  if (kind === 'specification') return 'Bảng đặc tả';
  if (kind === 'question_bank') return 'Ngân hàng câu hỏi';
  return 'Tài liệu đính kèm';
}
