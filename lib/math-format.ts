/**
 * Bộ định dạng biểu thức Toán học chuẩn lớp 4 (KaTeX-style stacked fractions & Office Math OMML).
 * - Chuyển đổi nhất quán mọi phân số dạng a/b (kể cả đứng trước dấu chấm, dấu phẩy như "5/12."),
 *   hỗn số (VD: "2 3/4") và công thức \frac{a}{b} sang dạng phân số đứng (tử trên, gạch ngang, mẫu dưới).
 * - Chuẩn hóa dấu phẩy thập phân tiếng Việt (VD: 1,25 điểm thay vì 1.25 điểm).
 * - Giữ đồng nhất giữa giao diện xem đề, bản in PDF/HTML và file Word (.docx).
 */
import { sanitizeDisplayText } from './text-sanitizer';

export type MathSegment =
  | {
      kind: 'text';
      type: 'text';
      value: string;
    }
  | {
      kind: 'fraction';
      type: 'fraction';
      whole?: string;
      numerator: string;
      denominator: string;
      raw: string;
    };

function escapeHtml(unsafe: string): string {
  if (!unsafe) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(unsafe: string): string {
  if (!unsafe) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Định dạng số thập phân theo chuẩn tiếng Việt (dùng dấu phẩy, bỏ số 0 thừa cuối phần thập phân).
 * Ví dụ: 1.25 -> "1,25", 0.50 -> "0,5", 2.0 -> "2".
 */
export function formatVietnameseDecimal(value: number | string, maxDecimals: number = 2): string {
  const num = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(num)) return String(value ?? '');
  const rounded = Number(num.toFixed(maxDecimals));
  const str = String(rounded);
  return str.replace('.', ',');
}

/**
 * Định dạng điểm số tiếng Việt (ví dụ: 1.25 -> "1,25 điểm", 0.5 -> "0,5 điểm").
 */
export function formatVietnameseScore(score: number | string): string {
  return `${formatVietnameseDecimal(score, 2)} điểm`;
}

/**
 * Chuyển đổi dấu chấm thập phân tiếng Anh đứng trước từ "điểm" hoặc đơn vị đo tiếng Việt sang dấu phẩy.
 * Không làm hỏng mã đề, phiên bản (v1.0) hay số phân cách hàng nghìn dạng 1.000.
 */
export function normalizeVietnameseDecimalsInText(input: string): string {
  if (!input) return '';
  return String(input).replace(
    /(?<!\d)(\d{1,3})\.(\d{1,2})(?=\s*(?:điểm|đ\b|cm|dm|m\b|km|mm|kg|g\b|lít|l\b|tấn|tạ|yến|giờ|phút|giây|%|m²|dm²|cm²|mm²))/gi,
    '$1,$2'
  );
}

/**
 * Chuẩn hóa ký hiệu đơn vị diện tích (m2 -> m², dm2 -> dm², cm2 -> cm², mm2 -> mm², km2 -> km²),
 * ký hiệu độ và các biểu thức \frac{a}{b} sang dạng chuẩn hóa trước khi phân tách.
 */
export function normalizeMathSuperscripts(input: string): string {
  if (!input) return '';
  return normalizeVietnameseDecimalsInText(
    String(input)
      .replace(/\\(?:dfrac|tfrac|frac)\s*\{\s*([\d+−\-×x*:÷()\s]{1,60})\s*\}\s*\{\s*([\d+−\-×x*:÷()\s]{1,60})\s*\}/g, (_, num: string, den: string) => `\\frac{${num.trim()}}{${den.trim()}}`)
      .replace(/\\\(([^\n]*?)\\\)|\\\[([^\n]*?)\\\]/g, (whole: string, inline: string, display: string) => {
        const body = inline ?? display ?? '';
        // Unwrap a recognized elementary arithmetic expression only. Keep other LaTeX untouched.
        const rest = body.replace(/\\frac\{[\d+−\-×x*:÷()\s]{1,60}\}\{[\d+−\-×x*:÷()\s]{1,60}\}|\\(?:times|div|le|ge|neq)\b/g, '');
        return /\\frac\{/.test(body) && /^[\d\s+\-−×x*:÷=<>≤≥≠(),.\/]*$/.test(rest) ? body.trim() : whole;
      })
      .replace(/\b(km|m|dm|cm|mm)2\b/gi, (_, unit: string) => `${unit}²`)
      .replace(/\b(km|m|dm|cm|mm)\^2\b/gi, (_, unit: string) => `${unit}²`)
      .replace(/\\times\b/g, '×')
      .replace(/\\div\b/g, ':')
      .replace(/\\le\b/g, '≤')
      .replace(/\\ge\b/g, '≥')
      .replace(/\\neq\b/g, '≠')
  );
}

export const normalizeSuperscriptUnits = normalizeMathSuperscripts;

/**
 * Chuẩn hóa xuống dòng cho các ý nhỏ (a), b), c), d) hoặc a., b., c., d.) trong câu hỏi tự luận / nhiều ý
 * để mỗi ý luôn bắt đầu trên một dòng mới trong cả giao diện xem trước, bản in PDF và file Word.
 */
export function formatEssaySubItemsWithLineBreaks(rawText: string): string {
  if (!rawText) return '';
  const text = sanitizeDisplayText(rawText);
  if (!text) return '';

  return text
    .replace(
      /([^\n])\s+(?=(?:[a-d]\)|[a-d]\.(?=\s+[\p{L}\p{N}]))\s+)/gu,
      (match, prevChar: string, offset: number, fullStr: string) => {
        const beforeContext = fullStr
          .slice(Math.max(0, offset - 16), offset + 1)
          .toLowerCase();
        if (/(?:^|\s)(?:câu|ý|phần|mục|bài)\s*$/iu.test(beforeContext)) {
          return match;
        }
        return `${prevChar}\n`;
      }
    )
    .replace(/([:;.?!])\s*(?=[a-d]\)\s+)/g, '$1\n')
    .replace(/([:;.?!])\s*(?=[a-d]\.\s+[\p{L}\p{N}])/gu, '$1\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Kiểm tra xem một cặp a/b có phải là số hiệu văn bản pháp quy hoặc ngày tháng không
 * (ví dụ: 27/2020/TT-BGDĐT, 32/2018, ngày 20/11, 10/10 điểm)
 */
function isLegalOrDateSlash(fullText: string, matchIndex: number, matchLength: number): boolean {
  const before = fullText.slice(Math.max(0, matchIndex - 20), matchIndex);
  const after = fullText.slice(matchIndex + matchLength, matchIndex + matchLength + 16);
  if (/^\s*\/\s*(?:TT|NĐ|QĐ|BGD|\d)/i.test(after)) return true;
  if (/(?:Thông\s*tư|TT|NĐ|QĐ|ngày|tháng|năm|sinh\s*ngày|mùng)\s*$/i.test(before)) return true;
  if (/\/\s*$/.test(before)) return true;
  const matchedStr = fullText.slice(matchIndex, matchIndex + matchLength);
  const parts = matchedStr.split('/').map((s) => Number(s.trim()));
  if (parts.length === 2 && parts[1] >= 1990 && parts[1] <= 2100) {
    return true;
  }
  if (parts.length === 2 && parts[1] === 10 && /^\s*điểm/i.test(after)) {
    return true;
  }
  return false;
}

/**
 * Phân tách văn bản toán học thành các đoạn văn bản thường và phân số chuẩn (tử số / mẫu số),
 * hỗ trợ đầy đủ:
 * - LaTeX `\frac{a}{b}`
 * - Hỗn số `2 3/4` (khi phần nguyên 1-2 chữ số không phải sau "câu", "bài", "lớp", "tổ", "ngày", "thứ", "số")
 * - Phân số thông thường kể cả đứng ngay trước dấu chấm/phẩy/chấm phẩy/ngoặc (VD: "5/12.", "3/4,", "(2/5)")
 */
export function tokenizeMathText(rawText: string): MathSegment[] {
  const normalized = normalizeMathSuperscripts(rawText || '');
  if (!normalized) return [];

  const segments: MathSegment[] = [];
  // Matches:
  // Group 1,2: \frac{num}{den}
  // Group 3,4,5: optional whole + space + num/den (e.g. "2 3/4" or "5/12.")
  // Note: (?![/\w]|\.\d) allows punctuation like ".", ",", ";", ")" right after denominator, while rejecting decimals like 3/4.5 or paths.
  const fractionRegex =
    /\\frac\{\s*([\d+−\-×x*:÷()\s]{1,60})\s*\}\{\s*([\d+−\-×x*:÷()\s]{1,60})\s*\}|(?<![/\w.])(?:(\d{1,2})\s+)?(\d{1,5})\s*\/\s*(\d{1,5})(?![/\w]|\.\d)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fractionRegex.exec(normalized)) !== null) {
    let matchIdx = match.index;
    let fullMatch = match[0];

    if (match[1] !== undefined && match[2] !== undefined) {
      const num = match[1].trim();
      const den = match[2].trim();
      if (Number(den) === 0) continue;
      if (matchIdx > lastIndex) {
        segments.push({ kind: 'text', type: 'text', value: normalized.slice(lastIndex, matchIdx) });
      }
      segments.push({
        kind: 'fraction',
        type: 'fraction',
        numerator: num,
        denominator: den,
        raw: fullMatch
      });
      lastIndex = matchIdx + fullMatch.length;
      continue;
    }

    let whole: string | undefined = match[3];
    const num = match[4];
    const den = match[5];

    if (Number(den) === 0) continue;

    // Kiểm tra phần nguyên của hỗn số: tránh ghép nhầm "Câu 1 3/5", "Lớp 4 2/3", "Ngày 2 3/4"
    if (whole) {
      const prefixBeforeWhole = normalized.slice(Math.max(0, matchIdx - 14), matchIdx).toLowerCase();
      const isLabelNumber =
        /(?:câu|bài|lớp|tổ|nhóm|ngày|thứ|lần|tuần|mức|phần|đề|số|năm|tháng)\s*$/iu.test(
          prefixBeforeWhole
        );
      if (isLabelNumber) {
        // Chỉ lấy phần phân số, giữ lại số phía trước làm văn bản thường
        const fracRelOffset = fullMatch.indexOf(num, whole.length);
        matchIdx += fracRelOffset;
        fullMatch = fullMatch.slice(fracRelOffset);
        whole = undefined;
      }
    }

    if (isLegalOrDateSlash(normalized, matchIdx, fullMatch.length)) {
      continue;
    }

    if (matchIdx > lastIndex) {
      segments.push({
        kind: 'text',
        type: 'text',
        value: normalized.slice(lastIndex, matchIdx)
      });
    }

    segments.push({
      kind: 'fraction',
      type: 'fraction',
      ...(whole ? { whole } : {}),
      numerator: num,
      denominator: den,
      raw: fullMatch
    });

    lastIndex = matchIdx + fullMatch.length;
  }

  if (lastIndex < normalized.length) {
    segments.push({
      kind: 'text',
      type: 'text',
      value: normalized.slice(lastIndex)
    });
  }

  return segments.length > 0 ? segments : [{ kind: 'text', type: 'text', value: normalized }];
}

export function containsMathematicalFraction(text: string): boolean {
  return tokenizeMathText(text).some((seg) => seg.kind === 'fraction');
}

/**
 * Kết xuất HTML chuẩn với phân số thẳng đứng (tử số trên, gạch ngang giữa, mẫu số dưới)
 * dùng cho bản in HTML/PDF và xem trước.
 * Giữ nguyên cấu trúc `<span class="num">...</span><span class="den">...</span>` sạch để tương thích stylesheet và kiểm thử.
 */
export function renderTextWithHtmlFractions(rawText: string): string {
  const sanitized = sanitizeDisplayText(rawText);
  const lines = sanitized ? sanitized.split('\n') : [''];
  return lines
    .map((line) =>
      tokenizeMathText(line)
        .map((seg) => {
          if (seg.kind === 'text') {
            return escapeHtml(seg.value);
          }
          const wholeHtml = seg.whole
            ? `<span class="math-whole" style="font-weight:600;margin-right:0.12em;">${escapeHtml(seg.whole)}</span>`
            : '';
          const ariaPrefix = seg.whole ? `hỗn số ${escapeHtml(seg.whole)} và ` : 'phân số ';
          return `${wholeHtml}<span class="math-frac katex-fraction" role="math" aria-label="${ariaPrefix}${escapeHtml(seg.numerator)} phần ${escapeHtml(seg.denominator)}" style="display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 0.16em;line-height:1.05;font-size:0.9em;font-weight:600;"><span class="num">${escapeHtml(seg.numerator)}</span><span class="den">${escapeHtml(seg.denominator)}</span></span>`;
        })
        .join('')
    )
    .join('<br/>');
}

export const renderMathTextToHtml = renderTextWithHtmlFractions;

/**
 * Tạo XML nội dung (runs và Office Math elements) bên trong đoạn văn Word OpenXML.
 */
export function buildWordParagraphContentXml(
  text: string,
  opts?: {
    bold?: boolean;
    italic?: boolean;
    sizeHalfPt?: number;
    fontSizeHalfPt?: number;
  }
): string {
  const boldTag = opts?.bold ? '<w:b/>' : '';
  const italicTag = opts?.italic ? '<w:i/>' : '';
  const sizeVal = opts?.fontSizeHalfPt ?? opts?.sizeHalfPt ?? 24;
  const sizeTag = `<w:sz w:val="${sizeVal}"/><w:szCs w:val="${sizeVal}"/>`;
  const rPrXml = `<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>${boldTag}${italicTag}${sizeTag}</w:rPr>`;
  const mathRPrXml = `<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/>${boldTag}${sizeTag}</w:rPr>`;

  const segments = tokenizeMathText(text || '');
  return segments
    .map((seg) => {
      if (seg.kind === 'text') {
        return `<w:r>${rPrXml}<w:t xml:space="preserve">${escapeXml(seg.value)}</w:t></w:r>`;
      }
      const wholePrefix = seg.whole
        ? `<w:r>${rPrXml}<w:t xml:space="preserve">${escapeXml(seg.whole)} </w:t></w:r>`
        : '';
      return `${wholePrefix}<m:oMath><m:f><m:fPr><m:type m:val="bar"/></m:fPr><m:num><m:r>${mathRPrXml}<m:t>${escapeXml(
        seg.numerator
      )}</m:t></m:r></m:num><m:den><m:r>${mathRPrXml}<m:t>${escapeXml(
        seg.denominator
      )}</m:t></m:r></m:den></m:f></m:oMath>`;
    })
    .join('');
}

/**
 * Tạo đoạn văn Word OpenXML (<w:p>) có nhúng công thức Office Math (<m:oMath><m:f>)
 * giúp phân số hiển thị đúng chuẩn toán học có gạch ngang phân số trong Microsoft Word.
 */
export function buildWordParagraphWithOfficeMath(
  text: string,
  opts?: {
    bold?: boolean;
    italic?: boolean;
    align?: 'left' | 'center' | 'right';
    sizeHalfPt?: number;
    fontSizeHalfPt?: number;
    spacingAfter?: number;
  }
): string {
  const alignTag = opts?.align ? `<w:jc w:val="${opts.align}"/>` : '';
  const sanitizedText = sanitizeDisplayText(text);
  const lines = sanitizedText ? sanitizedText.split('\n') : [''];
  if (lines.length <= 1) {
    const spacingTag = `<w:spacing w:after="${opts?.spacingAfter ?? 120}" w:line="300" w:lineRule="auto"/>`;
    const childrenXml = buildWordParagraphContentXml(lines[0] || '', opts);
    return `<w:p><w:pPr>${alignTag}${spacingTag}</w:pPr>${childrenXml}</w:p>`;
  }

  return lines
    .map((line, idx) => {
      const isLast = idx === lines.length - 1;
      const isSubItem = /^\s*[a-d][\.\)]\s+/i.test(line);
      const indTag = isSubItem ? '<w:ind w:left="360"/>' : '';
      const spacingTag = `<w:spacing w:after="${isLast ? (opts?.spacingAfter ?? 120) : 50}" w:line="300" w:lineRule="auto"/>`;
      const childrenXml = buildWordParagraphContentXml(line, {
        ...opts,
        bold: idx === 0 ? opts?.bold : isSubItem ? false : opts?.bold
      });
      return `<w:p><w:pPr>${alignTag}${indTag}${spacingTag}</w:pPr>${childrenXml}</w:p>`;
    })
    .join('\n');
}

/** Plain-text PDF fallback for a renderer without OMML/HTML fractions. */
export function formatVietnameseTextForPdf(text: string): string {
  return normalizeMathSuperscripts(text).replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1/$2');
}
