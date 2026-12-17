import zlib from 'zlib';
import mammoth from 'mammoth';

import type { AttachmentUploadKind } from './types';

export type ParsedUploadDocType =
  | 'matrix'
  | 'specification'
  | 'teaching_plan'
  | 'exam_document'
  | 'question_bank_excel'
  | 'general_reference';

export interface EncodeParsedFileRequestInput {
  fileName: string;
  detectedType: ParsedUploadDocType;
  uploadKind?: AttachmentUploadKind;
  summary?: string;
  extractedText: string;
  learningScopeText?: string;
  suggestedTopics?: string[];
  questionBankCount?: number;
}

export function normalizeExtractedText(raw: string): string {
  if (!raw) return '';
  return String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function decodeXmlEntities(xmlText: string): string {
  return xmlText
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function extractReadableTextFromWordXml(xml: string): string {
  if (!xml) return '';
  // Convert paragraph, table row, table cell, tab, and line break tags before extracting <w:t>
  const structured = xml
    .replace(/<w:br\b[^>]*\/?>/gi, '\n')
    .replace(/<w:cr\b[^>]*\/?>/gi, '\n')
    .replace(/<w:tab\b[^>]*\/?>/gi, ' ')
    .replace(/<\/w:tc>/gi, ' | ')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n');

  // Collect text inside paragraphs/rows without XML tags
  const withoutTags = structured.replace(/<[^>]+>/g, '');
  const decoded = decodeXmlEntities(withoutTags);
  return decoded
    .split('\n')
    .map((line) => line.replace(/^\s*\|\s*|\s*\|\s*$/g, '').replace(/\s*\|\s*/g, ' | ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Pure Node ZIP parser (End of Central Directory / Central Directory / Local File Header)
 * to extract text directly from word/*.xml inside .docx archives whenever mammoth misses tables/textboxes.
 */
export function extractXmlTextFromDocxZip(buf: Buffer): string {
  if (!buf || buf.length < 30) return '';

  // Find End of Central Directory signature (PK\x05\x06) scanning backwards from end
  let eocdOffset = -1;
  const minScan = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minScan; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  const extractedParts: string[] = [];
  const targetXmlRegex = /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i;

  if (eocdOffset >= 0) {
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);
    let cursor = cdOffset;
    const cdEnd = Math.min(buf.length, cdOffset + cdSize);

    while (cursor + 46 <= cdEnd) {
      if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
      const compressionMethod = buf.readUInt16LE(cursor + 10);
      const compressedSize = buf.readUInt32LE(cursor + 20);
      const nameLen = buf.readUInt16LE(cursor + 28);
      const extraLen = buf.readUInt16LE(cursor + 30);
      const commentLen = buf.readUInt16LE(cursor + 32);
      const localHeaderOffset = buf.readUInt32LE(cursor + 42);
      const fileName = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
      cursor += 46 + nameLen + extraLen + commentLen;

      if (!targetXmlRegex.test(fileName)) continue;
      if (localHeaderOffset + 30 > buf.length) continue;
      if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

      const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      const dataEnd = Math.min(buf.length, dataStart + compressedSize);
      if (dataEnd <= dataStart) continue;

      const payload = buf.subarray(dataStart, dataEnd);
      try {
        const rawXmlBuf =
          compressionMethod === 8
            ? zlib.inflateRawSync(payload)
            : compressionMethod === 0
              ? payload
              : null;
        if (rawXmlBuf) {
          const text = extractReadableTextFromWordXml(rawXmlBuf.toString('utf8'));
          if (text) extractedParts.push(text);
        }
      } catch {
        // Ignore corrupt individual ZIP entries and keep reading others
      }
    }
  }

  return normalizeExtractedText(extractedParts.join('\n\n'));
}

export async function extractDocxTextWithFallback(buf: Buffer): Promise<string> {
  let mammothText = '';
  try {
    const mammothResult = await mammoth.extractRawText({ buffer: buf });
    mammothText = normalizeExtractedText(mammothResult.value || '');
  } catch {
    mammothText = '';
  }

  // Always check direct XML extraction if mammoth failed or got short text (e.g. textboxes/drawings)
  if (mammothText.length >= 60) {
    return mammothText;
  }

  const xmlText = extractXmlTextFromDocxZip(buf);
  if (xmlText.length > mammothText.length) {
    return xmlText;
  }
  return mammothText || xmlText;
}

function extractTablesFromWordXml(xml: string): string[][][] {
  if (!xml) return [];
  const tables: string[][][] = [];
  const tableMatches = xml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/gi);

  for (const tblMatch of tableMatches) {
    const tblXml = tblMatch[0];
    const rows: string[][] = [];
    const rowMatches = tblXml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/gi);

    for (const trMatch of rowMatches) {
      const trXml = trMatch[0];
      const cells: string[] = [];
      const cellMatches = trXml.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/gi);

      for (const tcMatch of cellMatches) {
        const tcXml = tcMatch[0];
        const cellTextRaw = tcXml
          .replace(/<w:br\b[^>]*\/?>/gi, '\n')
          .replace(/<w:cr\b[^>]*\/?>/gi, '\n')
          .replace(/<w:tab\b[^>]*\/?>/gi, ' ')
          .replace(/<\/w:p>/gi, '\n')
          .replace(/<[^>]+>/g, '');
        const cleanCell = decodeXmlEntities(cellTextRaw)
          .split('\n')
          .map((s) => s.replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join(' ')
          .trim();
        cells.push(cleanCell);
      }

      if (cells.some((c) => c.length > 0)) {
        rows.push(cells);
      }
    }

    if (rows.length > 0) {
      tables.push(rows);
    }
  }

  return tables;
}

/**
 * Chỉ trích xuất nội dung các bảng (<w:tbl>) bên trong tệp Word (.docx),
 * tuyệt đối không đọc hay suy đoán từ đoạn văn tự do nằm ngoài bảng.
 */
export function extractDocxTablesOnly(buf: Buffer): {
  tables: string[][][];
  tableText: string;
} {
  if (!buf || buf.length < 30) {
    return { tables: [], tableText: '' };
  }

  let eocdOffset = -1;
  const minScan = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minScan; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  const allTables: string[][][] = [];
  const targetXmlRegex = /^word\/document\.xml$/i;

  if (eocdOffset >= 0) {
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);
    let cursor = cdOffset;
    const cdEnd = Math.min(buf.length, cdOffset + cdSize);

    while (cursor + 46 <= cdEnd) {
      if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
      const compressionMethod = buf.readUInt16LE(cursor + 10);
      const compressedSize = buf.readUInt32LE(cursor + 20);
      const nameLen = buf.readUInt16LE(cursor + 28);
      const extraLen = buf.readUInt16LE(cursor + 30);
      const commentLen = buf.readUInt16LE(cursor + 32);
      const localHeaderOffset = buf.readUInt32LE(cursor + 42);
      const fileName = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
      cursor += 46 + nameLen + extraLen + commentLen;

      if (!targetXmlRegex.test(fileName)) continue;
      if (localHeaderOffset + 30 > buf.length) continue;
      if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

      const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      const dataEnd = Math.min(buf.length, dataStart + compressedSize);
      if (dataEnd <= dataStart) continue;

      const payload = buf.subarray(dataStart, dataEnd);
      try {
        const rawXmlBuf =
          compressionMethod === 8
            ? zlib.inflateRawSync(payload)
            : compressionMethod === 0
              ? payload
              : null;
        if (rawXmlBuf) {
          allTables.push(...extractTablesFromWordXml(rawXmlBuf.toString('utf8')));
        }
      } catch {
        // Ignore corrupt individual ZIP entries
      }
    }
  }

  const tableLines = allTables.flatMap((tbl) =>
    tbl.map((row) => row.map((cell) => cell.replace(/\|/g, '/').trim()).join(' | '))
  );

  return {
    tables: allTables,
    tableText: normalizeExtractedText(tableLines.join('\n'))
  };
}

const OLE_METADATA_NOISE_REGEX =
  /^(?:WordDocument|Microsoft Word|Root Entry|SummaryInformation|DocumentSummaryInformation|CompObj|1Table|0Table|Data|ObjectPool|MsoDataStore|Normal\.dotm?|Times New Roman|Calibri|Arial|Cambria|Tahoma|Heading\s*\d+|HYPERLINK|TOC\b|PAGEREF|MERGEFORMAT|bjbj)/i;

function isMeaningfulVietnameseOrMathLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 3) return false;
  if (OLE_METADATA_NOISE_REGEX.test(trimmed)) return false;
  // Require at least 2 letter/digit tokens and reasonable ratio of readable characters
  const readableMatches = trimmed.match(/[\p{L}\p{N}]/gu) || [];
  if (readableMatches.length < 3) return false;
  const ratio = readableMatches.length / trimmed.length;
  return ratio >= 0.35;
}

/**
 * Extracts readable Vietnamese/ASCII/Math text runs from legacy .doc (Word 97-2003 OLE2 binary)
 * or unknown binary document formats without requiring external OS binaries.
 */
export function extractLegacyDocText(buf: Buffer): string {
  if (!buf || buf.length < 16) return '';

  // Some ".doc" files from schools are actually RTF or HTML saved with .doc extension!
  const headAscii = buf.subarray(0, Math.min(256, buf.length)).toString('utf8').trimStart();
  if (headAscii.startsWith('{\\rtf')) {
    const strippedRtf = buf
      .toString('utf8')
      .replace(/\\par\b|\\line\b/g, '\n')
      .replace(/\\tab\b/g, ' ')
      .replace(/\\u(-?\d+)[? ]?/g, (_m, decStr: string) => {
        const rawCode = Number(decStr);
        const code = rawCode < 0 ? 65536 + rawCode : rawCode;
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
      })
      .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\{\\[^{}]*\}/g, ' ')
      .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
      .replace(/[{}]/g, '');
    const normalizedRtf = normalizeExtractedText(strippedRtf);
    if (normalizedRtf.length >= 10) return normalizedRtf;
  }
  if (/<html\b|<body\b|<!DOCTYPE html/i.test(headAscii)) {
    const strippedHtml = buf
      .toString('utf8')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<\/(?:p|div|tr|li|h[1-6]|br)\s*>/gi, '\n')
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(/<[^>]+>/g, '');
    const normHtml = normalizeExtractedText(decodeXmlEntities(strippedHtml));
    if (normHtml.length >= 10) return normHtml;
  }

  // ZIP signature PK\x03\x04 saved with .doc extension
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    const zipText = extractXmlTextFromDocxZip(buf);
    if (zipText.length >= 10) return zipText;
  }

  // Extract UTF-16LE runs (Word 97-2003 stores Unicode Vietnamese in UTF-16LE)
  const utf16Chunks: string[] = [];
  let currentChars: string[] = [];
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const code = buf.readUInt16LE(i);
    const isLineBreak = code === 0x000d || code === 0x000a || code === 0x0007;
    const isTab = code === 0x0009;
    const isPrintableAscii = code >= 0x0020 && code <= 0x007e;
    const isVietnameseOrMathUnicode =
      (code >= 0x00c0 && code <= 0x024f) ||
      (code >= 0x1e00 && code <= 0x1eff) ||
      (code >= 0x2000 && code <= 0x22ff);

    if (isLineBreak) {
      if (currentChars.length >= 4) {
        utf16Chunks.push(currentChars.join(''));
      }
      currentChars = [];
    } else if (isTab) {
      currentChars.push(' ');
    } else if (isPrintableAscii || isVietnameseOrMathUnicode) {
      currentChars.push(String.fromCharCode(code));
    } else {
      if (currentChars.length >= 6) {
        utf16Chunks.push(currentChars.join(''));
      }
      currentChars = [];
    }
  }
  if (currentChars.length >= 6) {
    utf16Chunks.push(currentChars.join(''));
  }

  // Also scan UTF-8 / ANSI chunks in case parts are single-byte encoded
  const utf8Raw = buf.toString('utf8');
  const asciiChunks = utf8Raw.match(/[A-Za-z0-9À-ỹ.,:;?!()\-\/+\s]{8,}/g) || [];

  const combinedLines = [...utf16Chunks, ...asciiChunks]
    .flatMap((chunk) => chunk.split(/[\r\n]+/))
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(isMeaningfulVietnameseOrMathLine);

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const line of combinedLines) {
    const key = line.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(line);
    }
  }

  return normalizeExtractedText(deduped.join('\n'));
}

export function encodeParsedFileToRequestText(input: EncodeParsedFileRequestInput): string {
  const cleanBody = normalizeExtractedText(input.extractedText);
  const maxBodyChars = 3600;
  const clippedBody =
    cleanBody.length > maxBodyChars
      ? `${cleanBody.slice(0, maxBodyChars).trim()}\n... (đã rút gọn phần còn lại từ tổng ${cleanBody.length} ký tự)`
      : cleanBody;

  const metaLines: string[] = [];
  if (input.learningScopeText) {
    metaLines.push(`- Phạm vi nhận diện: ${input.learningScopeText}`);
  }
  if (input.suggestedTopics && input.suggestedTopics.length > 0) {
    metaLines.push(`- Chủ đề/bài học: ${input.suggestedTopics.slice(0, 6).join('; ')}`);
  }
  if (typeof input.questionBankCount === 'number' && input.questionBankCount > 0) {
    metaLines.push(`- Số câu hỏi cấu trúc nhận diện được: ${input.questionBankCount} câu`);
  }

  const effectiveType =
    input.uploadKind === 'matrix'
      ? 'matrix'
      : input.uploadKind === 'specification'
        ? 'specification'
        : input.detectedType;

  const directive =
    effectiveType === 'matrix'
      ? `Dựa trên ma trận đề từ tệp "${input.fileName}", hãy kiểm tra các hàng kiến thức, mức độ, điểm số và đề xuất bản nháp ma trận để Thầy/Cô rà soát xác nhận.`
      : effectiveType === 'specification'
        ? `Dựa trên bảng đặc tả từ tệp "${input.fileName}", hãy kiểm tra từng vị trí câu hỏi, yêu cầu cần đạt và mức độ để Thầy/Cô rà soát xác nhận.`
        : effectiveType === 'teaching_plan'
          ? `Dựa trên kế hoạch dạy học từ tệp "${input.fileName}", hãy xác nhận phạm vi kiến thức và xây dựng ma trận đề kiểm tra Toán 4 phù hợp.`
          : effectiveType === 'question_bank_excel' || input.uploadKind === 'question_bank'
            ? `Dựa trên ngân hàng câu hỏi từ tệp "${input.fileName}", hãy phân tích dạng bài, mức độ và lưu những câu hợp lệ (không tự suy đoán đáp án hoặc điểm còn thiếu).`
            : effectiveType === 'exam_document'
              ? `Dựa trên tài liệu đề tham khảo từ tệp "${input.fileName}", hãy phân tích cấu trúc, phạm vi kiến thức và đề xuất ma trận đề kiểm tra Toán 4 tương đương.`
              : `Dựa trên nội dung tệp "${input.fileName}", hãy phân tích yêu cầu/phạm vi Toán 4 và hỗ trợ lập ma trận tạo đề kiểm tra phù hợp.`;

  const metaBlock = metaLines.length > 0 ? `\n${metaLines.join('\n')}` : '';
  return `${directive}${metaBlock}\n\n[Nội dung đã đọc và mã hóa thành văn bản yêu cầu]:\n${clippedBody}`;
}
