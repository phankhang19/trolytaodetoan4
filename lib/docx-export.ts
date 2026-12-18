import { questionDataTable, dataTableHtml, presentQuestionSvg, visualDimensions } from './visual-presentation';
import {writtenWorkExpressions, workLinesPerExpression, visibleQuestionStem, answerWorkspace, needsBlankLine, isObjectiveQuestion} from './exam-layout';
import { ExportDocumentMode, MathExam, MatrixRow, QuestionOption, QuestionItem, GradingItem } from './types';
import {
  getShuffledMatchingPresentation,
  resolveActiveExamCodeData,
  sanitizeSvgMarkup,
  validateExamForExport,
  verifyDiagramDataAgainstQuestion
} from './exam-rules';
import {
  buildWordParagraphWithOfficeMath,
  buildWordParagraphContentXml,
  formatEssaySubItemsWithLineBreaks,
  formatVietnameseDecimal,
  formatVietnameseTextForPdf,
  renderMathTextToHtml
} from './math-format';
import { sanitizeExamDisplayFields } from './text-sanitizer';
import { isExamCodeApproved } from './exam-approval';
import { apiFetch, getSavedBackendBaseUrl, isStaticHostingHostname } from './api-url';
import { normalizeDocumentFont, documentFontSize, BE_VIETNAM_FILES, TIMES_PDF_FILES, ROBOTO_PDF_FILES, getFontFileRoot, fontCssFamily } from './presentation-preferences';
import { examDocumentHeader, gradingSections, gradingPolicyNote, matrixDisplayRows, matrixDisplayHeaders, specificationDisplayRows } from './exam-document-presentation';

const MANDATORY_DRAFT_DISCLAIMER =
  'Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.';

export type ExportOptions = { exportApprovalMode?: 'draft' | 'official'; schoolYear?: string; examFont?: string; examFontSize?: number; allowPdfFontFallback?: boolean };
function activeExportView(raw: MathExam): MathExam {
  const {activeCode, questions, gradingGuide}=resolveActiveExamCodeData(raw, raw.activeExamCode);
  return {...raw,activeExamCode:activeCode,questions,gradingGuide,examCodes:undefined};
}
function isOfficialExport(options?: ExportOptions){return options?.exportApprovalMode==='official';}
export function resolveDocumentOptions(exam: MathExam, options?: ExportOptions): ExportOptions {
  return {...options, examFont:normalizeDocumentFont(options?.examFont),examFontSize:documentFontSize(options?.examFontSize),exportApprovalMode:options?.exportApprovalMode??(isExamCodeApproved(exam)?'official':'draft')};
}
function wordDocumentTypography(xml: string, options?: ExportOptions): string {
  const face=normalizeDocumentFont(options?.examFont),size=(documentFontSize(options?.examFontSize))*2;
  // Office Math uses its dedicated math font; other runs use the selected face.
  return xml.replace(/<w:rFonts\b[^>]*w:ascii="Times New Roman"[^>]*\/>/g,`<w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:eastAsia="${face}" w:cs="${face}"/>`)
    .replace(/<(w:sz|w:szCs) w:val="(\d+)"\/>/g,(_all,tag,old)=>`<${tag} w:val="${Math.max(20,Math.round(Number(old)*size/24))}"/>`);
}
function scalePdfTypography<T>(value:T,size:number):T {
  if(Array.isArray(value))return value.map(v=>scalePdfTypography(v,size)) as T;
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,k==='fontSize'&&typeof v==='number'?Math.max(10,Math.round(v*size/11*10)/10):scalePdfTypography(v,size)])) as T;
  return value;
}

type PdfMakeInstance = {
  vfs?: Record<string, string>;
  addVirtualFileSystem?: (vfs: Record<string, string>) => void;
  fonts?: Record<string, Record<string,string>>;
  addFonts?: (fonts: Record<string,Record<string,string>>) => void;
  createPdf: (def: unknown) => {
    getBuffer: (cb?: (buf: Uint8Array) => void) => Promise<Uint8Array> | void;
  };
};

let cachedPdfMake: PdfMakeInstance | null = null;

async function ensurePdfMakeLoadedAsync(): Promise<PdfMakeInstance> {
  if (cachedPdfMake) return cachedPdfMake;
  const [pdfMakeMod, pdfFontsMod] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    import('pdfmake/build/vfs_fonts')
  ]);
  const pdfMake = ((pdfMakeMod as { default?: PdfMakeInstance }).default ||
    pdfMakeMod) as PdfMakeInstance;
  const anyFonts = ((pdfFontsMod as { default?: unknown }).default || pdfFontsMod) as {
    pdfMake?: { vfs?: Record<string, string> };
  } & Record<string, string>;
  const vfs = anyFonts?.pdfMake?.vfs || anyFonts;
  if (typeof pdfMake.addVirtualFileSystem === 'function' && vfs) {
    try {
      pdfMake.addVirtualFileSystem(vfs);
    } catch {
      pdfMake.vfs = vfs;
    }
  } else if (vfs) {
    pdfMake.vfs = vfs;
  }
  cachedPdfMake = pdfMake;
  return pdfMake;
}

const bundledFontLoads = new Map<string,Promise<Uint8Array>>();
function loadBundledFont(file: string): Promise<Uint8Array> {
  let existing=bundledFontLoads.get(file);if(existing)return existing;
  existing=(async()=>{
    if(typeof window!=='undefined'){
      const response=await fetch(getFontFileRoot()+file);
      if(!response.ok)throw new Error('Không tải được phông chữ nội bộ: '+file);
      return new Uint8Array(await response.arrayBuffer());
    }
    const fs=getNodeBuiltinModule<{readFileSync:(p:string)=>Uint8Array}>('fs');
    if(!fs)throw new Error('Không truy cập được phông chữ nội bộ.');
    return new Uint8Array(fs.readFileSync(`${process.cwd()}/public/fonts/${file}`));
  })();
  bundledFontLoads.set(file,existing);void existing.catch(()=>bundledFontLoads.delete(file));return existing;
}
function fontBytesToBase64(bytes:Uint8Array):string {
  if(typeof window==='undefined')return Buffer.from(bytes).toString('base64');
  let binary='';for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));return btoa(binary);
}
const pdfFontReady=new Map<string,Promise<void>>();
async function registerDocumentPdfFont(pdf:PdfMakeInstance,font:string):Promise<void>{
  const register=(name:string,files:Record<string,string>)=>{
    if(pdf.addFonts)pdf.addFonts({[name]:files});else pdf.fonts={...pdf.fonts,[name]:files};
  };
  if(font==='Roboto'){register('Roboto',{...ROBOTO_PDF_FILES});return;}
  const files=font==='Times New Roman'?TIMES_PDF_FILES:BE_VIETNAM_FILES;
  if(!pdfFontReady.has(font))pdfFontReady.set(font,(async()=>{
    const vfs=Object.fromEntries(await Promise.all(Object.values(files).map(async file=>[file,fontBytesToBase64(await loadBundledFont(file))])));
    if(pdf.addVirtualFileSystem)pdf.addVirtualFileSystem(vfs);else pdf.vfs={...pdf.vfs,...vfs};
    register(font,{...files});
  })().catch(e=>{pdfFontReady.delete(font);if(font==='Times New Roman'||font==='Be Vietnam Pro')throw new Error(`PDF_FONT_MISSING: Thiếu phông PDF ${font}. Thầy/Cô có thể xác nhận dùng Roboto thay thế.`);throw e;}));
  await pdfFontReady.get(font);
}

function getNodeBuiltinModule<T = Record<string, unknown>>(name: string): T | null {
  try {
    const proc = process as unknown as {
      getBuiltinModule?: (id: string) => T | undefined;
    };
    if (typeof proc.getBuiltinModule === 'function') {
      return proc.getBuiltinModule(name) || null;
    }
  } catch {
    // ignore in restricted environments
  }
  return null;
}

function resolveNodeDependencySync<T = unknown>(id: string): T {
  const modBuiltin = getNodeBuiltinModule<{
    createRequire?: (filename: string) => (modId: string) => T;
  }>('module');
  if (modBuiltin && typeof modBuiltin.createRequire === 'function') {
    const req = modBuiltin.createRequire(`${process.cwd()}/package.json`);
    return req(id);
  }
  const gReq = (globalThis as unknown as { require?: (modId: string) => T }).require;
  if (typeof gReq === 'function') {
    return gReq(id);
  }
  throw new Error(`Không thể nạp mô-đun hệ thống "${id}" trong môi trường hiện tại.`);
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

function renderOptionLabel(opt: QuestionOption | string): string {
  if (typeof opt === 'string') return opt;
  return `${opt.id}. ${opt.text}`;
}

export function computeMcqOptionColumns(options?: QuestionOption[]): 1 | 2 | 4 {
  if (!options || options.length === 0) return 2;
  const maxLen = Math.max(...options.map((o) => String(o.text || '').trim().length));
  if (maxLen <= 14) return 4;
  if (maxLen <= 34) return 2;
  return 1;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZipArchive(files: Array<{ name: string; content: string | Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const entries = files.map((f) => {
    const nameBytes = encoder.encode(f.name);
    const dataBytes = typeof f.content === 'string' ? encoder.encode(f.content) : f.content;
    const crc = crc32(dataBytes);
    return { nameBytes, dataBytes, crc };
  });

  let localHeaderTotal = 0;
  let centralDirTotal = 0;
  for (const e of entries) {
    localHeaderTotal += 30 + e.nameBytes.length + e.dataBytes.length;
    centralDirTotal += 46 + e.nameBytes.length;
  }

  const totalSize = localHeaderTotal + centralDirTotal + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  let offset = 0;
  const localOffsets: number[] = [];

  for (const e of entries) {
    localOffsets.push(offset);
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 0x0800, true);
    view.setUint16(offset + 8, 0, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, 0x21, true);
    view.setUint32(offset + 14, e.crc, true);
    view.setUint32(offset + 18, e.dataBytes.length, true);
    view.setUint32(offset + 22, e.dataBytes.length, true);
    view.setUint16(offset + 26, e.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    offset += 30;

    out.set(e.nameBytes, offset);
    offset += e.nameBytes.length;

    out.set(e.dataBytes, offset);
    offset += e.dataBytes.length;
  }

  const centralDirStart = offset;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, 0, true);
    view.setUint16(offset + 14, 0x21, true);
    view.setUint32(offset + 16, e.crc, true);
    view.setUint32(offset + 20, e.dataBytes.length, true);
    view.setUint32(offset + 24, e.dataBytes.length, true);
    view.setUint16(offset + 28, e.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, localOffsets[i], true);
    offset += 46;

    out.set(e.nameBytes, offset);
    offset += e.nameBytes.length;
  }

  const centralDirSize = offset - centralDirStart;
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, entries.length, true);
  view.setUint16(offset + 10, entries.length, true);
  view.setUint32(offset + 12, centralDirSize, true);
  view.setUint32(offset + 16, centralDirStart, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

function parseSvgDimensions(svgMarkup: string): { width: number; height: number } {
  const vbMatch = svgMarkup.match(/viewBox\s*=\s*["']\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  if (vbMatch) {
    const vbW = Number(vbMatch[3]);
    const vbH = Number(vbMatch[4]);
    if (vbW > 20 && vbH > 20) {
      return { width: Math.round(vbW), height: Math.round(vbH) };
    }
  }
  const wMatch = svgMarkup.match(/\bwidth\s*=\s*["'](\d+)(?:px)?["']/i);
  const hMatch = svgMarkup.match(/\bheight\s*=\s*["'](\d+)(?:px)?["']/i);
  const w = wMatch ? Number(wMatch[1]) : 360;
  const h = hMatch ? Number(hMatch[1]) : 160;
  return {
    width: Math.max(120, Math.min(800, w || 360)),
    height: Math.max(80, Math.min(600, h || 160))
  };
}

function normalizeSvgForCanvasRasterization(svgMarkup: string): {
  normalizedSvg: string;
  width: number;
  height: number;
} {
  const cleaned = sanitizeSvgMarkup(svgMarkup).trim();
  const dims = parseSvgDimensions(cleaned);
  const targetW = 560;
  const targetH = Math.max(160, Math.round((dims.height / Math.max(1, dims.width)) * targetW));

  let tagUpdated = cleaned;
  if (!/xmlns\s*=/i.test(tagUpdated)) {
    tagUpdated = tagUpdated.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  // Ensure explicit pixel width and height on <svg> so browser Image() never renders 0x0 for width="100%"
  tagUpdated = tagUpdated.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    const stripped = attrs
      .replace(/\bwidth\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\bheight\s*=\s*["'][^"']*["']/gi, '');
    return `<svg width="${targetW}" height="${targetH}" ${stripped.trim()}>`;
  });

  return {
    normalizedSvg: tagUpdated,
    width: targetW,
    height: targetH
  };
}

/**
 * Chuyển đổi chuẩn SVG sang PNG bằng thư viện sharp (giữ nguyên nhãn chữ số, đường cong, tỉ lệ khung hình).
 * Nếu SVG bị lỗi hoặc không thể chuyển đổi, báo đúng số thứ tự câu hỏi và dừng xuất tài liệu ngay lập tức,
 * tuyệt đối không tự vẽ đoạn thẳng thủ công hay thay bằng hình khác (Mục V.36).
 */
export function convertSvgToPngWithSharpSync(
  svgMarkup: string,
  questionOrder: number | string = 1
): Uint8Array {
  const normalized = normalizeSvgForCanvasRasterization(svgMarkup);
  if (
    !normalized.normalizedSvg ||
    !normalized.normalizedSvg.includes('<svg') ||
    !normalized.normalizedSvg.includes('</svg>')
  ) {
    throw new Error(
      `Câu ${questionOrder}: Hình minh họa SVG không hợp lệ hoặc bị hỏng cấu trúc. Đã dừng xuất Word.`
    );
  }
  if (typeof window !== 'undefined') {
    throw new Error(
      `Câu ${questionOrder}: Cần chuyển đổi SVG sang PNG thông qua bộ chuyển đổi chuẩn trước khi đóng gói Word.`
    );
  }
  try {
    const cp = getNodeBuiltinModule<{
      execFileSync: (
        cmd: string,
        args: string[],
        opts: { input: string; maxBuffer: number }
      ) => Buffer;
    }>('child_process');
    if (!cp || typeof cp.execFileSync !== 'function') {
      throw new Error('Không hỗ trợ child_process.execFileSync trong môi trường hiện tại.');
    }
    const script = `
      const sharp = require('sharp');
      let svg = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', d => svg += d);
      process.stdin.on('end', async () => {
        try {
          const buf = await sharp(Buffer.from(svg, 'utf8'), { density: 150 })
            .resize(${normalized.width}, ${normalized.height}, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
            .flatten({ background: { r: 255, g: 255, b: 255 } })
            .png()
            .toBuffer();
          process.stdout.write(buf);
        } catch (e) {
          process.stderr.write(String(e && e.message || e));
          process.exit(1);
        }
      });
    `;
    const stdoutBuf = cp.execFileSync(process.execPath, ['-e', script], {
      input: normalized.normalizedSvg,
      maxBuffer: 15 * 1024 * 1024
    });
    const pngBytes = new Uint8Array(stdoutBuf);
    if (!hasValidPngSignature(pngBytes)) {
      throw new Error('Dữ liệu đầu ra không phải định dạng PNG hợp lệ.');
    }
    return pngBytes;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Câu ${questionOrder}: Không thể chuyển đổi hình minh họa sang Word (${detail}). Đã dừng xuất tài liệu.`
    );
  }
}

async function convertSvgToPngWithSharpAsync(
  svgMarkup: string,
  questionOrder: number
): Promise<Uint8Array> {
  const normalized = normalizeSvgForCanvasRasterization(svgMarkup);
  if (
    !normalized.normalizedSvg ||
    !normalized.normalizedSvg.includes('<svg') ||
    !normalized.normalizedSvg.includes('</svg>')
  ) {
    throw new Error(
      `Câu ${questionOrder}: Hình minh họa SVG không hợp lệ hoặc bị hỏng cấu trúc. Đã dừng xuất Word.`
    );
  }
  try {
    type SharpFn = (
      input: Buffer,
      opts?: { density?: number }
    ) => {
      resize: (
        w: number,
        h: number,
        opts: Record<string, unknown>
      ) => {
        flatten: (opts: Record<string, unknown>) => {
          png: () => { toBuffer: () => Promise<Buffer> };
        };
      };
    };
    const sharpLib = resolveNodeDependencySync<SharpFn>('sharp');
    const outBuf = await sharpLib(Buffer.from(normalized.normalizedSvg, 'utf-8'), {
      density: 150
    })
      .resize(normalized.width, normalized.height, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 }
      })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .png()
      .toBuffer();
    const bytes = new Uint8Array(outBuf);
    if (!hasValidPngSignature(bytes)) {
      throw new Error('Dữ liệu PNG sau chuyển đổi không hợp lệ.');
    }
    return bytes;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Câu ${questionOrder}: Không thể chuyển đổi hình minh họa sang Word (${detail}). Đã dừng xuất tài liệu.`
    );
  }
}

function convertRasterDataUrlToPngWithSharpSync(
  dataUrl: string
): Uint8Array | null {
  try {
    const rawBytes = dataUrlToUint8Array(dataUrl);
    if (!rawBytes || rawBytes.length < 32) return null;
    if (hasValidPngSignature(rawBytes)) return rawBytes;

    const cp = getNodeBuiltinModule<{
      execFileSync: (
        cmd: string,
        args: string[],
        opts: { input: Buffer; maxBuffer: number }
      ) => Buffer;
    }>('child_process');
    if (!cp || typeof cp.execFileSync !== 'function') return null;
    const script = `
      const sharp = require('sharp');
      const chunks = [];
      process.stdin.on('data', d => chunks.push(d));
      process.stdin.on('end', async () => {
        try {
          const input = Buffer.concat(chunks);
          const buf = await sharp(input).flatten({ background: { r: 255, g: 255, b: 255 } }).png().toBuffer();
          process.stdout.write(buf);
        } catch (e) {
          process.stderr.write(String(e && e.message || e));
          process.exit(1);
        }
      });
    `;
    const stdoutBuf = cp.execFileSync(process.execPath, ['-e', script], {
      input: Buffer.from(rawBytes),
      maxBuffer: 15 * 1024 * 1024
    });
    const pngBytes = new Uint8Array(stdoutBuf);
    return hasValidPngSignature(pngBytes) ? pngBytes : null;
  } catch {
    return null;
  }
}

async function convertRasterDataUrlToPngWithSharpAsync(
  dataUrl: string
): Promise<Uint8Array | null> {
  try {
    const rawBytes = dataUrlToUint8Array(dataUrl);
    if (!rawBytes || rawBytes.length < 32) return null;
    if (hasValidPngSignature(rawBytes)) return rawBytes;

    type SharpRasterFn = (input: Buffer) => {
      flatten: (opts: Record<string, unknown>) => {
        png: () => { toBuffer: () => Promise<Buffer> };
      };
    };
    const sharpLib = resolveNodeDependencySync<SharpRasterFn>('sharp');
    const outBuf = await sharpLib(Buffer.from(rawBytes))
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .png()
      .toBuffer();
    const bytes = new Uint8Array(outBuf);
    return hasValidPngSignature(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  try {
    const base64Index = dataUrl.indexOf(';base64,');
    if (base64Index === -1) return null;
    const b64 = dataUrl.slice(base64Index + 8);
    if (typeof window !== 'undefined' && typeof window.atob === 'function') {
      const bin = window.atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return bytes;
    }
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Chuyển đổi SVG hoặc ảnh minh họa sang PNG bằng bộ chuyển đổi chuẩn (/api/export/svg-to-png với sharp
 * hoặc HTML5 Canvas độ phân giải cao trong trình duyệt) (Mục V.36).
 */
async function svgWithEmbeddedBrowserFont(svg:string):Promise<string>{
  const face=svg.includes('Times New Roman')?'Times New Roman':svg.includes('Roboto')?'Roboto':'Be Vietnam Pro';
  if(face==='Times New Roman'&&typeof FontFace!=='undefined'){
    try{await new FontFace('DiagramFontProbe','local("Times New Roman")').load();return svg;}catch{/* Explicit fallback is shown in the document font notice. */}
  }
  const files:Record<string,string>=face==='Times New Roman'?{normal:'NotoSerif-Regular.ttf',bold:'NotoSerif-Bold.ttf'}:face==='Roboto'?{normal:'Roboto-Variable.ttf',bold:'Roboto-Variable.ttf'}:BE_VIETNAM_FILES;
  const name=face==='Times New Roman'?'Noto Serif':face;
  // Do not make export fail just because an optional local font file was not
  // provided. Word retains its requested font name; image rasterisation uses
  // the browser's Unicode font fallback (font licensing is user-managed).
  const css=(await Promise.all(Object.entries(files).map(async([style,file])=>{
    try { return `@font-face{font-family:'${name}';font-style:${style.includes('italics')?'italic':'normal'};font-weight:${style.includes('bold')?700:400};src:url(data:font/ttf;base64,${fontBytesToBase64(await loadBundledFont(file))}) format('truetype');}`; }
    catch { return ''; }
  }))).join('');
  return svg.replace(/(<svg\b[^>]*>)/i,'$1<defs><style>'+css+'</style></defs>');
}

export async function rasterizeQuestionVisualToPng(
  svgMarkup?: string,
  customImageUrl?: string,
  questionOrder?: number
): Promise<Uint8Array | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    if (svgMarkup) {
      return await convertSvgToPngWithSharpAsync(svgMarkup, questionOrder || 0);
    }
    return null;
  }

  let sourceUrl: string | undefined;
  let explicitWidth = 560;
  let explicitHeight = 240;
  let isBlob = false;

  if (svgMarkup) {
    const normalized = normalizeSvgForCanvasRasterization(svgMarkup);
    explicitWidth = normalized.width;
    explicitHeight = normalized.height;

    const skipRemoteRaster =
      isStaticHostingHostname(window.location?.hostname) && !getSavedBackendBaseUrl();
    if (!skipRemoteRaster) {
      // Ưu tiên gọi bộ chuyển đổi chuẩn sharp trên server (/api/export/svg-to-png) khi có máy chủ
      try {
        const { auth } = await import('./firebase');
        const token = await auth.currentUser?.getIdToken() || (await import('./guest-session')).getGuestToken();
        const apiRes = await apiFetch('/api/export/svg-to-png', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            svgMarkup: normalized.normalizedSvg,
            questionOrder: questionOrder || 0
          })
        });
        if (apiRes.ok) {
          const apiData = (await apiRes.json()) as { pngBase64?: string };
          if (apiData.pngBase64) {
            const decoded = dataUrlToUint8Array(`data:image/png;base64,${apiData.pngBase64}`);
            if (hasValidPngSignature(decoded)) {
              return decoded;
            }
          }
        }
      } catch {
        // Nếu mất kết nối tạm thời tới route server, tiếp tục dùng trình kết xuất SVG chuẩn của trình duyệt bên dưới
      }
    }

    try {
      const blob = new Blob([await svgWithEmbeddedBrowserFont(normalized.normalizedSvg)], {
        type: 'image/svg+xml;charset=utf-8'
      });
      sourceUrl = URL.createObjectURL(blob);
      isBlob = true;
    } catch {
      sourceUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized.normalizedSvg)}`;
    }
  } else if (customImageUrl) {
    sourceUrl = customImageUrl;
  }

  if (!sourceUrl) return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const targetW = Math.max(280, explicitWidth || 560);
        const aspect =
          img.naturalWidth > 0 && img.naturalHeight > 0
            ? img.naturalHeight / img.naturalWidth
            : explicitHeight / Math.max(1, targetW);
        const targetH = Math.max(160, Math.round(targetW * aspect));

        // High DPI 2x scale for print sharpness in Word documents
        const dpr = 2;
        canvas.width = targetW * dpr;
        canvas.height = targetH * dpr;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          if (isBlob && sourceUrl) URL.revokeObjectURL(sourceUrl);
          resolve(null);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(dpr, dpr);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        if (isBlob && sourceUrl) {
          URL.revokeObjectURL(sourceUrl);
        }

        const pngDataUrl = canvas.toDataURL('image/png');
        resolve(dataUrlToUint8Array(pngDataUrl));
      } catch (err) {
        if (isBlob && sourceUrl) {
          URL.revokeObjectURL(sourceUrl);
        }
        console.warn('SVG/Image canvas rasterization error:', err);
        resolve(null);
      }
    };
    img.onerror = (err) => {
      if (isBlob && sourceUrl) {
        URL.revokeObjectURL(sourceUrl);
      }
      console.warn('SVG/Image load error during rasterization:', err);
      resolve(null);
    };
    img.src = sourceUrl;
  });
}

function wParagraph(
  text: string,
  opts?: {
    bold?: boolean;
    italic?: boolean;
    align?: 'left' | 'center' | 'right';
    sizeHalfPt?: number;
    spacingAfter?: number;
  }
): string {
  return buildWordParagraphWithOfficeMath(text, opts);
}

/**
 * Creates an OpenXML <w:drawing> paragraph embedding an image relationship ID (Fix #37).
 */
function wAnswerLine(): string {
  // A paragraph border follows its container width even at 16pt; literal dots wrap.
  const border='<w:pBdr><w:bottom w:val="dotted" w:sz="4" w:space="1" w:color="666666"/><w:between w:val="dotted" w:sz="4" w:space="1" w:color="666666"/></w:pBdr>';
  return wParagraph(' ',{sizeHalfPt:22,spacingAfter:35}).replace('<w:pPr>','<w:pPr>'+border);
}
function wQuestionParagraph(q:QuestionItem,stem:string,mode?:string):string {
  const prefix = mode === 'student_exam' ? `Câu ${q.order}: ` : `Câu ${q.order} (${formatVietnameseDecimal(q.score)} điểm): `;
  const p=wParagraph(stem,{sizeHalfPt:24,spacingAfter:65});
  return p.replace('</w:pPr>',`</w:pPr>${buildWordParagraphContentXml(prefix,{bold:true,sizeHalfPt:24})}`);
}

function wDrawingParagraph(
  relId: string,
  docPrId: number,
  caption: string,
  cxEmu = 2857500, // ~7.5 cm width
  cyEmu = 1428750  // ~3.75 cm height
): string {
  const safeCaption = escapeXml(caption || 'Hình minh họa toán học');
  return `<w:p>
  <w:pPr><w:jc w:val="center"/><w:spacing w:after="80"/></w:pPr>
  <w:r>
    <w:drawing>
      <wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
        <wp:extent cx="${cxEmu}" cy="${cyEmu}"/>
        <wp:docPr id="${docPrId}" name="Diagram_${docPrId}" descr="${safeCaption}"/>
        <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:nvPicPr>
                <pic:cNvPr id="${docPrId}" name="diagram_${docPrId}.png" descr="${safeCaption}"/>
                <pic:cNvPicPr/>
              </pic:nvPicPr>
              <pic:blipFill>
                <a:blip r:embed="${relId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
                <a:stretch><a:fillRect/></a:stretch>
              </pic:blipFill>
              <pic:spPr>
                <a:xfrm><a:off x="0" y="0"/><a:ext cx="${cxEmu}" cy="${cyEmu}"/></a:xfrm>
                <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
              </pic:spPr>
            </pic:pic>
          </a:graphicData>
        </a:graphic>
      </wp:inline>
    </w:drawing>
  </w:r>
</w:p>`;
}

function hasValidPngSignature(bytes: Uint8Array | null | undefined): bytes is Uint8Array {
  if (!bytes || bytes.length < 32) return false;
  return (
    bytes[0] === 137 &&
    bytes[1] === 80 &&
    bytes[2] === 78 &&
    bytes[3] === 71 &&
    bytes[4] === 13 &&
    bytes[5] === 10 &&
    bytes[6] === 26 &&
    bytes[7] === 10
  );
}

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (!hasValidPngSignature(bytes) || bytes.length < 24) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = dv.getUint32(16, false);
  const height = dv.getUint32(20, false);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
}

function getQuestionSvgMarkup(q: MathExam['questions'][number], options?: ExportOptions): string {
  const raw=String(q.svgDiagram?.svgMarkup || q.diagramSvg || '').trim();
  return raw && options ? presentQuestionSvg(raw,options.examFont,options.examFontSize) : raw;
}

function checkQuestionVisualEmbeddable(q: MathExam['questions'][number]): {
  embeddable: boolean;
  reason?: string;
} {
  const rawSvg = getQuestionSvgMarkup(q);
  const hasSvg = Boolean(rawSvg);
  const hasCustom = Boolean(q.customImageUrl && typeof q.customImageUrl === 'string');
  if (!hasSvg && !hasCustom) return { embeddable: false };

  if (hasSvg) {
    const cleaned = sanitizeSvgMarkup(rawSvg).trim();
    if (!cleaned || !/<svg[\s>]/i.test(cleaned) || !/<\/svg>/i.test(cleaned)) {
      return {
        embeddable: false,
        reason: `Câu ${q.order}: Định dạng SVG chưa hợp lệ, bỏ qua khi đóng gói.`
      };
    }
    return { embeddable: true };
  }

  const rawUrl = (q.customImageUrl || '').trim();
  if (
    !rawUrl.startsWith('data:image/') &&
    !rawUrl.startsWith('http://') &&
    !rawUrl.startsWith('https://')
  ) {
    return {
      embeddable: false,
      reason: `Câu ${q.order}: Đường dẫn ảnh không hợp lệ, bỏ qua khi đóng gói.`
    };
  }
  if (rawUrl.startsWith('data:image/')) {
    const decoded = dataUrlToUint8Array(rawUrl);
    if (!decoded || decoded.length < 32) {
      return {
        embeddable: false,
        reason: `Câu ${q.order}: Dữ liệu ảnh rỗng, bỏ qua khi đóng gói.`
      };
    }
  }
  return { embeddable: true };
}

export interface EmbeddedVisualVerificationItem {
  questionOrder: number;
  questionId: string;
  widthPx: number;
  heightPx: number;
  byteLength: number;
  hasValidSignature: boolean;
  labelsVerified: boolean;
}

/**
 * Kiểm tra toàn diện tất cả hình ảnh sau khi tạo tệp Word (.docx) hoặc PDF (Item 22):
 * Đảm bảo mọi câu có hình đã duyệt đều được nhúng đúng vị trí câu hỏi, đúng kích thước,
 * đúng nhãn dữ liệu và không bị lỗi/méo hình. Nếu phát hiện lỗi, báo rõ Câu X và chặn xuất.
 */
export function verifyExportedDocumentVisuals(
  exam: MathExam,
  mode: ExportDocumentMode,
  exportedBytes: Uint8Array,
  format: 'docx' | 'pdf',
  embeddedVisuals: EmbeddedVisualVerificationItem[]
): {
  isValid: boolean;
  issues: string[];
  offendingQuestionOrders: number[];
} {
  const issues: string[] = [];
  const offendingOrders = new Set<number>();

  if (!exportedBytes || exportedBytes.length < 100) {
    issues.push(`Tệp ${format.toUpperCase()} xuất ra bị rỗng hoặc hỏng dữ liệu.`);
    return { isValid: false, issues, offendingQuestionOrders: [] };
  }

  if (mode !== 'student_exam' && mode !== 'full_pack') {
    return { isValid: true, issues: [], offendingQuestionOrders: [] };
  }

  const questionsWithVisuals = (exam.questions || []).filter(
    (q) => !questionDataTable(q) && Boolean(getQuestionSvgMarkup(q) || q.customImageUrl)
  );

  if (questionsWithVisuals.length === 0) {
    return { isValid: true, issues: [], offendingQuestionOrders: [] };
  }

  const decodedArchiveText =
    format === 'docx' ? new TextDecoder('utf-8', { fatal: false }).decode(exportedBytes) : '';

  for (const q of questionsWithVisuals) {
    const record = embeddedVisuals.find(
      (item) => item.questionOrder === q.order || item.questionId === q.id
    );
    if (!record) {
      offendingOrders.add(q.order);
      issues.push(
        `Câu ${q.order}: Hình minh họa bị thiếu trong tệp ${format.toUpperCase()} sau khi xuất.`
      );
      continue;
    }

    if (!record.hasValidSignature || record.byteLength < 64) {
      offendingOrders.add(q.order);
      issues.push(
        `Câu ${q.order}: Dữ liệu hình ảnh trong tệp ${format.toUpperCase()} bị lỗi hoặc rỗng.`
      );
    }

    if (record.widthPx < 80 || record.heightPx < 40) {
      offendingOrders.add(q.order);
      issues.push(
        `Câu ${q.order}: Kích thước hình xuất ra quá nhỏ hoặc bị co méo (${record.widthPx}x${record.heightPx}px).`
      );
    }

    const aspect = record.widthPx / Math.max(1, record.heightPx);
    if (aspect < 0.15 || aspect > 6.5) {
      offendingOrders.add(q.order);
      issues.push(
        `Câu ${q.order}: Tỉ lệ khung hình bị biến dạng sau khi xuất (${record.widthPx}x${record.heightPx}px).`
      );
    }

    if (!record.labelsVerified) {
      offendingOrders.add(q.order);
      issues.push(`Câu ${q.order}: Nhãn số liệu trên hình xuất ra không khớp với đề bài.`);
    }

    if (format === 'docx') {
      const expectedMediaName = `media/diagram_q${q.order}_`;
      if (!decodedArchiveText.includes(expectedMediaName)) {
        offendingOrders.add(q.order);
        issues.push(
          `Câu ${q.order}: Không tìm thấy tệp ảnh nhúng (${expectedMediaName}) tại đúng vị trí Câu ${q.order} trong gói Word.`
        );
      }
    }
  }

  return {
    isValid: issues.length === 0,
    issues,
    offendingQuestionOrders: Array.from(offendingOrders).sort((a, b) => a - b)
  };
}

// Keep a question stem, its illustration and answer area together when Word has room.
// Tables retain their existing pagination; the adjacent stem is kept with the next block.
function keepQuestionBlockTogether(block: string[], compact=false): string[] {
  if (block.length < 2) return block;
  if(compact){return [`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc>${block.join('')}${block.at(-1)?.endsWith('</w:tbl>')?'<w:p/>':''}</w:tc></w:tr></w:tbl>`];}
  const figure = block.findIndex(part => part.includes('<w:drawing>'));
  // Keep only the stem and its drawing together, never the entire answer area.
  if (figure >= 0 && !block.slice(0,figure+1).some(part=>part.includes('<w:tbl>'))) {
    return [`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc>${block.slice(0,figure+1).join('')}</w:tc></w:tr></w:tbl>`, ...block.slice(figure+1)];
  }
  return block.map((part,i)=>i===0&&part.startsWith('<w:p>') ? part.replace(/<w:pPr>/g,'<w:pPr><w:keepNext/><w:keepLines/>') : part);
}

function wStartNewPage(paragraph: string): string {
  return paragraph.replace('<w:pPr>', '<w:pPr><w:pageBreakBefore/>');
}

function wTableCell(
  text: string,
  opts?: { widthDxa?: number; bold?: boolean; align?: 'left' | 'center' | 'right'; shadeHex?: string; sizeHalfPt?: number }
): string {
  const wXml = opts?.widthDxa ? `<w:tcW w:w="${opts.widthDxa}" w:type="dxa"/>` : '';
  const shdXml = opts?.shadeHex ? `<w:shd w:val="clear" w:color="auto" w:fill="${opts.shadeHex}"/>` : '';
  return `<w:tc>
    <w:tcPr>${wXml}${shdXml}<w:vAlign w:val="center"/></w:tcPr>
    ${wParagraph(text, {
      bold: opts?.bold,
      align: opts?.align || 'left',
      sizeHalfPt: opts?.sizeHalfPt ?? 21,
      spacingAfter: 35
    }).replace(/w:line="300"/g,'w:line="260"')}
  </w:tc>`;
}

// Native Word tables provide stable alignment and keep fractions in Office Math runs.
function wDocumentTable(rows: string[], widths: number[], bordered = true): string {
  const borders = ['top','left','bottom','right','insideH','insideV'].map(side => `<w:${side} w:val="${bordered?'single':'nil'}" w:sz="4" w:color="444444"/>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a,b)=>a+b,0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:top w:w="45" w:type="dxa"/><w:bottom w:w="45" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(w=>`<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`;
}
function wDocumentRow(values: string[], widths: number[], header = false, centered: number[] = [], sizeHalfPt = 23): string {
  return `<w:tr><w:trPr>${header?'<w:tblHeader/>':''}<w:cantSplit/></w:trPr>${values.map((value,i)=>wTableCell(value,{widthDxa:widths[i],bold:header,align:centered.includes(i)?'center':'left',sizeHalfPt})).join('')}</w:tr>`;
}
function wScoreBox(): string {
  const widths=[1600,8100];
  return wDocumentTable([wDocumentRow(['Điểm','Nhận xét của giáo viên'],widths,true,[0,1],22),wDocumentRow(['',''],widths,false,[0],24).replace('<w:trPr>','<w:trPr><w:trHeight w:val="380" w:hRule="atLeast"/>')],widths);
}
function wHeading(text: string, sizeHalfPt=24, align: 'left'|'center'='left'): string {
  return wParagraph(text,{bold:true,align,sizeHalfPt,spacingAfter:55}).replace('<w:pPr>','<w:pPr><w:keepNext/><w:keepLines/>');
}
function wRubricTables(exam: MathExam): string[] {
  const result: string[] = [];
  const widths=[1200,7450,1050];
  for (const section of gradingSections(exam.questions,exam.gradingGuide||[])) {
    result.push(wHeading(section.title));
    const rows=[wDocumentRow(['Câu','Đáp án / Nội dung chấm','Điểm'],widths,true,[0,2])];
    for (const item of section.items) {
      const label=`${item.question.order} (${formatVietnameseDecimal(item.total)} đ)`;
      let first=true;
      if(item.solution){rows.push(wDocumentRow([label,'Bài giải tham khảo:\n'+item.solution,''],widths,false,[0,2]));first=false;}
      for(const row of item.rows){rows.push(wDocumentRow([first?label:String(item.question.order),`${row.label?row.label+' ':''}${row.text}`,row.points===null?'—':formatVietnameseDecimal(row.points)],widths,false,[0,2]));first=false;}
      if(item.issue)rows.push(wDocumentRow(['',item.issue,''],widths,false,[0,2]));
    }
    result.push(wDocumentTable(rows,widths).replace(/<w:top w:w="45"/g,'<w:top w:w="20"').replace(/<w:bottom w:w="45"/g,'<w:bottom w:w="20"'));
  }
  result.push(wParagraph(`Tổng điểm: ${formatVietnameseDecimal(exam.questions.reduce((s,q)=>s+q.score,0))} điểm`,{bold:true,align:'right',sizeHalfPt:23,spacingAfter:50}));
  result.push(wParagraph(gradingPolicyNote,{italic:true,sizeHalfPt:21,spacingAfter:40}));
  return result;
}

function wMatrixTable(rows: MatrixRow[]): string {
  const widths=[600,1700,3130,950,950,950,620,900];
  const centered=[0,3,4,5,6,7];
  const values=matrixDisplayRows(rows);
  return wDocumentTable([wDocumentRow(matrixDisplayHeaders,widths,true,centered,21),...values.map(v=>wDocumentRow(v,widths,false,centered,21))],widths);
}

/**
 * Generates a valid OpenXML (.docx) binary file for the given exam and export mode.
 * Embeds real PNG images (<w:drawing>) for questions with diagrams/illustrations (Fix #37 & Item 15).
 * Strictly omits answers & grading steps when mode === 'student_exam'.
 */
export function generateExamDocxBytes(
  rawExam: MathExam,
  mode: ExportDocumentMode,
  preRenderedPngMap?: Record<string, Uint8Array>,
  options?: ExportOptions
): Uint8Array {
  options = resolveDocumentOptions(rawExam,options);
  const gate = validateExamForExport(rawExam, mode, rawExam.activeExamCode, options);
  const exam = sanitizeExamDisplayFields(activeExportView(rawExam));
  if (!gate.canExport) {
    throw new Error(
      `Chưa đủ điều kiện xuất bản Word (.docx): ${gate.blockingErrors.slice(0, 3).join(' • ')}`
    );
  }
  const paragraphs: string[] = [];
  const mediaFiles: Array<{ name: string; content: Uint8Array; relId: string }> = [];
  const embeddedVisuals: EmbeddedVisualVerificationItem[] = [];
  let imageCounter = 1;
  const visualCount = exam.questions.filter(q => Boolean(getQuestionSvgMarkup(q,options) || q.customImageUrl)).length;
  const densePaper = visualCount >= 3 || exam.questions.filter(q => /\d+\s*\/\s*\d+/.test(q.content)).length >= 3;

  const attachQuestionVisualIfPresent = (q: MathExam['questions'][number]) => {
    const table=questionDataTable(q);
    if(table){const widths=[7000,2700];paragraphs.push(wHeading(table.title,24,'center'));paragraphs.push(wDocumentTable([wDocumentRow(['Dữ kiện','Giá trị'],widths,true,[1]),...table.rows.map(row=>wDocumentRow(row,widths,false,[1],24))],widths));return;}
    const rawSvg = getQuestionSvgMarkup(q,options);
    if (!rawSvg && !q.customImageUrl) return;
    const visualCheck = checkQuestionVisualEmbeddable(q);
    if (!visualCheck.embeddable) {
      throw new Error(visualCheck.reason || `Câu ${q.order}: Hình minh họa không hợp lệ; không xuất đề thiếu hình.`);
    }

    const uniqueKey = `${q.id}_order_${q.order}`;
    const relId = `rIdImg${imageCounter}`;
    const fileName = `media/diagram_q${q.order}_${imageCounter}.png`;
    const directCustomBytes =
      q.customImageUrl && q.customImageUrl.startsWith('data:image/png;base64,')
        ? dataUrlToUint8Array(q.customImageUrl)
        : null;

    let pngBytes: Uint8Array | null =
      preRenderedPngMap?.[uniqueKey] ||
      preRenderedPngMap?.[q.id] ||
      (hasValidPngSignature(directCustomBytes) ? directCustomBytes : null);

    if (!pngBytes && typeof window === 'undefined' && q.customImageUrl?.startsWith('data:image/')) {
      pngBytes = convertRasterDataUrlToPngWithSharpSync(q.customImageUrl);
    }

    // In Node environment, use standard sharp SVG-to-PNG converter instead of manual line segment drawing (Item 36)
    if (!pngBytes && typeof window === 'undefined' && rawSvg) {
      try {
        pngBytes = convertSvgToPngWithSharpSync(rawSvg, q.order);
      } catch (convErr) {
        console.warn(`Không thể chuyển SVG Câu ${q.order} sang PNG:`, convErr);
        pngBytes = null;
      }
    }

    if (!hasValidPngSignature(pngBytes)) {
      throw new Error(`Câu ${q.order}: Không thể nhúng hình PNG hợp lệ. Vui lòng kiểm tra hình trước khi xuất Word.`);
    }

    const pngDims = readPngDimensions(pngBytes);
    const svgDims = rawSvg ? parseSvgDimensions(rawSvg) : pngDims || { width: 360, height: 180 };
    // Fit the image within the print area without stretching a geometric figure.
    const dims = pngDims || svgDims;
    const ratio = dims.height / Math.max(1, dims.width);
    const displayWidth=rawSvg?visualDimensions(rawSvg).width:Math.min(480,dims.width);
    const cxEmu = Math.round(Math.min(6159500,displayWidth*9525));
    const cyEmu = Math.max(1, Math.round(cxEmu * ratio));

    mediaFiles.push({
      name: `word/${fileName}`,
      content: pngBytes,
      relId
    });
    embeddedVisuals.push({
      questionOrder: q.order,
      questionId: q.id,
      widthPx: pngDims?.width || svgDims.width,
      heightPx: pngDims?.height || svgDims.height,
      byteLength: pngBytes.length,
      hasValidSignature: true,
      labelsVerified: rawSvg ? verifyDiagramDataAgainstQuestion(q, rawSvg).isValid : true
    });
    const altDescription = q.svgDiagram?.altText || `Hình minh họa Câu ${q.order}`;
    paragraphs.push(wDrawingParagraph(relId, imageCounter, altDescription, cxEmu, cyEmu));
    imageCounter++;
  };

  const header = examDocumentHeader(exam, options?.schoolYear);
  const periodLabel = header.period;
  if (mode === 'student_exam' || mode === 'full_pack') {
    paragraphs.push(wParagraph(header.school,{bold:true,sizeHalfPt:23,spacingAfter:15}));
    paragraphs.push(wHeading(header.title,30,'center'));
    paragraphs.push(wParagraph(header.year,{align:'center',sizeHalfPt:23,spacingAfter:10}));
    paragraphs.push(wParagraph(header.subject,{bold:true,align:'center',sizeHalfPt:24,spacingAfter:10}));
    paragraphs.push(wParagraph(`${header.time} – ${header.code}`,{italic:true,align:'center',sizeHalfPt:21,spacingAfter:30}));
    paragraphs.push(wParagraph(`${header.student}   ${header.className}`,{sizeHalfPt:23,spacingAfter:30}));
    paragraphs.push(wScoreBox());
    const objectives = exam.questions.filter((q) => isObjectiveQuestion(q));
    const constructives = exam.questions.filter((q) => !isObjectiveQuestion(q));

    if (objectives.length > 0) {
      paragraphs.push(
        wParagraph(mode === 'student_exam' ? 'I. PHẦN TRẮC NGHIỆM' : `I. PHẦN TRẮC NGHIỆM (${formatVietnameseDecimal(objectives.reduce((s,q)=>s+q.score,0))} điểm)`, {
          bold: true,
          sizeHalfPt: 24,
          spacingAfter: 65
        }).replace('<w:pPr>', '<w:pPr><w:keepNext/><w:keepLines/>')
      );
      if(objectives.some(q=>q.type==='mcq')) paragraphs.push(wParagraph('Khoanh vào chữ cái trước đáp án đúng đối với các câu có phương án lựa chọn.',{italic:true,sizeHalfPt:22,spacingAfter:40}).replace('<w:pPr>','<w:pPr><w:keepNext/>'));
      for (const q of objectives) {
        const questionBlockStart = paragraphs.length;
        paragraphs.push(
          wQuestionParagraph(q,q.content,mode)
        );
        attachQuestionVisualIfPresent(q);

        if (q.type === 'true_false' && q.trueFalseItems && q.trueFalseItems.length > 0) {
          const widths=[7900,1000];
          paragraphs.push(wDocumentTable([
            wDocumentRow(['Phát biểu','Đ/S'],widths,true,[1],24),
            ...q.trueFalseItems.map(item=>wDocumentRow([`${item.id}) ${item.statement}`,''],widths,false,[1],24))
          ],widths));
        } else if (q.type === 'matching' && q.matchingPairs && q.matchingPairs.length > 0) {
          const shuffledMatch = getShuffledMatchingPresentation(q.matchingPairs, q.id || q.order);
          const matchRows = [`<w:tr><w:trPr><w:cantSplit/></w:trPr>${wTableCell('Cột A',{widthDxa:3900,bold:true})}${wTableCell('',{widthDxa:900})}${wTableCell('Cột B',{widthDxa:3900,bold:true})}</w:tr>`, ...shuffledMatch.rows.map(row=>`<w:tr><w:trPr><w:cantSplit/></w:trPr>${wTableCell(`${row.leftLabel}. ${row.leftText}`,{widthDxa:3900})}${wTableCell('',{widthDxa:900})}${wTableCell(`${row.rightNumber}. ${row.rightText}`,{widthDxa:3900})}</w:tr>`)];
          paragraphs.push(`<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>${matchRows.join('')}</w:tbl>`);
        } else if (q.type === 'short_answer') {
          paragraphs.push(wParagraph('Trả lời: ........................................................', {sizeHalfPt:24,spacingAfter:60}));
        } else if (q.type === 'fill_blank') {
          if(needsBlankLine(q)) paragraphs.push(
            wParagraph('    Điền số hoặc từ thích hợp vào chỗ chấm: ............................................', {
              italic: true,
              sizeHalfPt: 22,
              spacingAfter: 60
            })
          );
        } else {
          // Default MCQ 4 options
          const opts = q.options || [];
          const colMode = computeMcqOptionColumns(opts);
          if (opts.length) {
            const cols=colMode;
            const widths=Array.from({length:cols},()=>Math.floor(9700/cols));
            const rows:string[]=[];
            for(let i=0;i<opts.length;i+=cols){
              const labels=opts.slice(i,i+cols).map(renderOptionLabel);
              while(labels.length<cols) labels.push('');
              rows.push(wDocumentRow(labels,widths,false,[],24));
            }
            paragraphs.push(wDocumentTable(rows,widths,false).replace(/<w:top w:w="45"/g,'<w:top w:w="0"').replace(/<w:bottom w:w="45"/g,'<w:bottom w:w="0"'));
          }
        }
        paragraphs.splice(questionBlockStart, paragraphs.length - questionBlockStart,
          ...keepQuestionBlockTogether(paragraphs.slice(questionBlockStart).map(p=>p.replace(/w:line="300"/g,'w:line="260"').replace(/w:after="(?:50|60|65|80|90)"/g,'w:after="25"')),true));
      }
    }

    if (constructives.length > 0) {
      paragraphs.push(
        wParagraph(mode === 'student_exam' ? 'II. PHẦN TỰ LUẬN' : `II. PHẦN TỰ LUẬN (${formatVietnameseDecimal(constructives.reduce((s,q)=>s+q.score,0))} điểm)`, {
          bold: true,
          sizeHalfPt: 24,
          spacingAfter: 65
        }).replace('<w:pPr>', '<w:pPr><w:keepNext/><w:keepLines/>')
      );
      for (const q of constructives) {
        const questionBlockStart = paragraphs.length;
        const formattedStem = formatEssaySubItemsWithLineBreaks(visibleQuestionStem(q));
        paragraphs.push(
          wQuestionParagraph(q,formattedStem,mode)
        );
        attachQuestionVisualIfPresent(q);
        const matchedGrading = (exam.gradingGuide || []).find(
          (g) => g.questionId === q.id || g.questionOrder === q.order
        );
        const isVerticalCalc = q.type === 'vertical_calc' || writtenWorkExpressions(q).length>0;
        const isShortAnswer = q.type === 'short_answer';

        if (isVerticalCalc) {
          const exprs=writtenWorkExpressions(q);
          const items=exprs.length?exprs:['',''];
          for(let i=0;i<items.length;i+=2){
            const row=items.slice(i,i+2).map((expr,j)=>`<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr>${wParagraph(`${String.fromCharCode(97+i+j)}) ${expr}`,{sizeHalfPt:24,spacingAfter:40})}${Array.from({length:workLinesPerExpression(q)},()=>wAnswerLine()).join('')}</w:tc>`).join('');
            paragraphs.push(`<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr>${row}</w:tr></w:tbl>`);
          }
        } else if (isShortAnswer) {
          paragraphs.push(wParagraph('Đáp số: ........................................................................................',{sizeHalfPt:24,spacingAfter:80}));
        } else {
          const work=answerWorkspace(q,matchedGrading);
          if(work.label) paragraphs.push(wParagraph(work.label,{italic:true,sizeHalfPt:24,spacingAfter:40}).replace('<w:pPr>','<w:pPr><w:keepNext/>'));
          for(let i=0;i<work.lines;i++) paragraphs.push(wAnswerLine());
        }
        // Keep only the essay stem with its diagram. Answer lines may flow to the next A4 page.
        paragraphs.splice(questionBlockStart, paragraphs.length-questionBlockStart,...keepQuestionBlockTogether(paragraphs.slice(questionBlockStart)));
      }
    }
  }

  if (mode === 'student_exam' || mode === 'full_pack') {
    const last=paragraphs.length-1;
    if(last>=0 && paragraphs[last].startsWith('<w:p>')) paragraphs[last]=paragraphs[last].replace('<w:pPr>','<w:pPr><w:keepNext/>');
    paragraphs.push(wParagraph('— Hết —',{align:'center',italic:true,sizeHalfPt:22,spacingAfter:20}));
  }

  if (mode === 'matrix' || mode === 'full_pack') {
    const matrixHeading=wHeading(`MA TRẬN ĐỀ KIỂM TRA MÔN TOÁN LỚP 4 – ${periodLabel}`,26,'center');
    paragraphs.push(mode==='full_pack'?wStartNewPage(matrixHeading):matrixHeading);
    paragraphs.push(wParagraph(`${header.year} – ${header.code}`,{align:'center',sizeHalfPt:22,spacingAfter:60}));
    if (exam.matrix && exam.matrix.length > 0) {
      paragraphs.push(wMatrixTable(exam.matrix));
      paragraphs.push(wParagraph('', { spacingAfter: 100 }));
    }

    paragraphs.push(wStartNewPage(wHeading('BẢNG ĐẶC TẢ CHI TIẾT MA TRẬN ĐỀ KIỂM TRA',26,'center')));
    paragraphs.push(wParagraph(`${header.year} – ${header.code}`,{align:'center',sizeHalfPt:22,spacingAfter:55}));
    for(const row of specificationDisplayRows(exam.questions||[], exam.matrixSpecificationTable?.length ? exam.matrixSpecificationTable : (exam.matrix||[]).flatMap(row=>row.slotSpecs||[]))){
      paragraphs.push(...keepQuestionBlockTogether([
        wParagraph(row.title,{bold:true,sizeHalfPt:23,spacingAfter:40}),
        wParagraph(row.objective,{italic:true,sizeHalfPt:21,spacingAfter:80})
      ]));
    }
  }

  if (mode === 'rubric' || mode === 'full_pack') {
    const rubricSchool=wParagraph(header.school,{bold:true,sizeHalfPt:22,spacingAfter:30});
    paragraphs.push(mode==='full_pack'?wStartNewPage(rubricSchool):rubricSchool);
    paragraphs.push(wHeading(header.rubricTitle,26,'center'));
    paragraphs.push(wParagraph(`${header.period} – ${header.subject}`,{bold:true,align:'center',sizeHalfPt:23,spacingAfter:30}));
    paragraphs.push(wParagraph(`${header.year} – ${header.code}`,{align:'center',sizeHalfPt:22,spacingAfter:60}));
    paragraphs.push(...wRubricTables(exam));
  }

  const footerText = !isOfficialExport(options) ? `BẢN NHÁP – CHƯA PHÊ DUYỆT. ${MANDATORY_DRAFT_DISCLAIMER}` : '';
  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${footerText?wParagraph(footerText,{italic:true,sizeHalfPt:17,align:'center',spacingAfter:0}).replace(/w:line="300"/g,'w:line="225"'):''}<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="0" w:line="200" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">Trang </w:t></w:r><w:fldSimple w:instr="PAGE"><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>
    ${paragraphs.map(p => p.replace(/w:line="300"/g,'w:line="265"')).join('\n    ')}
    <w:sectPr>
      <w:footerReference w:type="default" r:id="rIdFooter"/>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="720" w:right="1000" w:bottom="850" w:left="1000" w:header="300" w:footer="260"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const wordRelsEntries = mediaFiles
    .map(
      (mf) =>
        `  <Relationship Id="${mf.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${mf.name.replace(/^word\//, '')}"/>`
    )
    .join('\n');

  const wordRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${wordRelsEntries}
  <Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
</Relationships>`;

  const archiveBytes = buildZipArchive([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: relsXml },
    { name: 'word/_rels/document.xml.rels', content: wordRelsXml },
    { name: 'word/document.xml', content: wordDocumentTypography(documentXml,options) },
    { name: 'word/footer1.xml', content: wordDocumentTypography(footerXml,options) },
    ...mediaFiles.map((mf) => ({ name: mf.name, content: mf.content }))
  ]);

  const postCheck = verifyExportedDocumentVisuals(exam, mode, archiveBytes, 'docx', embeddedVisuals);
  if (!postCheck.isValid) {
    throw new Error('Tệp Word thiếu hoặc hỏng hình: '+postCheck.issues.join(' '));
  }

  return archiveBytes;
}

/**
 * Asynchronous DOCX generator that first rasterizes any SVG diagrams or custom illustrations
 * to high-DPI PNG bytes on an HTML5 canvas before embedding them into the .docx package (Items 5 & 22).
 * Fails closed when a required visual cannot be embedded; native tables remain editable.
 */
export async function generateExamDocxBytesAsync(
  rawExam: MathExam,
  mode: ExportDocumentMode,
  options?: ExportOptions
): Promise<Uint8Array> {
  options = resolveDocumentOptions(rawExam,options);
  const gate = validateExamForExport(rawExam, mode, rawExam.activeExamCode, options);
  const exam = activeExportView(rawExam);
  if (!gate.canExport) {
    throw new Error(
      `Chưa đủ điều kiện xuất bản Word (.docx): ${gate.blockingErrors.slice(0, 3).join(' • ')}`
    );
  }
  const preRenderedPngMap: Record<string, Uint8Array> = {};
  for (const q of (mode === 'student_exam' || mode === 'full_pack') ? (exam.questions || []) : []) {
    if(questionDataTable(q))continue;
    const rawSvg = getQuestionSvgMarkup(q,options);
    if (rawSvg || q.customImageUrl) {
      const visualCheck = checkQuestionVisualEmbeddable(q);
      if (!visualCheck.embeddable) {
        throw new Error(visualCheck.reason || `Câu ${q.order}: Hình minh họa không đạt điều kiện xuất Word.`);
      }
      const uniqueKey = `${q.id}_order_${q.order}`;
      try {
        if (typeof window !== 'undefined' && typeof document !== 'undefined') {
          const pngBytes = await rasterizeQuestionVisualToPng(
            rawSvg || undefined,
            q.customImageUrl,
            q.order
          );
          const fallbackPng =
            !pngBytes && q.customImageUrl?.startsWith('data:image/png;base64,')
              ? dataUrlToUint8Array(q.customImageUrl)
              : null;
          const resolved = pngBytes || fallbackPng;
          if (hasValidPngSignature(resolved)) {
            preRenderedPngMap[uniqueKey] = resolved;
            preRenderedPngMap[q.id] = resolved;
          } else {
            throw new Error(`Câu ${q.order}: Không thể chuyển hình sang PNG. Không xuất đề thiếu hình.`);
          }
        } else if (rawSvg) {
          const distinctPng = await convertSvgToPngWithSharpAsync(rawSvg, q.order);
          if (hasValidPngSignature(distinctPng)) {
            preRenderedPngMap[uniqueKey] = distinctPng;
            preRenderedPngMap[q.id] = distinctPng;
          }
        } else if (q.customImageUrl?.startsWith('data:image/')) {
          const rasterPng = await convertRasterDataUrlToPngWithSharpAsync(q.customImageUrl);
          if (hasValidPngSignature(rasterPng)) {
            preRenderedPngMap[uniqueKey] = rasterPng;
            preRenderedPngMap[q.id] = rasterPng;
          }
        }
      } catch (err) {
        throw new Error(`Câu ${q.order}: Không thể xử lý hình minh họa để xuất Word. ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return generateExamDocxBytes(exam, mode, preRenderedPngMap, options);
}

function uint8ArrayToPngDataUrl(bytes: Uint8Array): string {
  if (typeof window !== 'undefined' && typeof window.btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return `data:image/png;base64,${window.btoa(bin)}`;
  }
  return `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
}

/**
 * Generates a real searchable, selectable vector-text PDF binary (%PDF) using pdfmake
 * with full Vietnamese Unicode font support, mathematical expressions, structured tables,
 * and crisp vector SVG / PNG diagrams (Item 14).
 * Throws a clear error if the exam is empty or if any visual fails validation.
 */
export function isPdfFontUnavailableError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('PDF_FONT_MISSING:');
}

export async function generateDirectPdfBytes(
  rawExam: MathExam,
  mode: ExportDocumentMode,
  options?: ExportOptions
): Promise<Uint8Array> {
  if (!rawExam || (!rawExam.questions?.length && !rawExam.matrix?.length)) {
    throw new Error('Không thể xuất PDF: Đề kiểm tra chưa có dữ liệu câu hỏi hoặc ma trận.');
  }
  options = resolveDocumentOptions(rawExam,options);
  const gate = validateExamForExport(rawExam, mode, rawExam.activeExamCode, options);
  const exam = sanitizeExamDisplayFields(activeExportView(rawExam));
  if (!gate.canExport) {
    throw new Error(
      `Chưa đủ điều kiện xuất bản PDF: ${gate.blockingErrors.slice(0, 3).join(' • ')}`
    );
  }

  const pdfMake = await ensurePdfMakeLoadedAsync();
  const requestedFont=normalizeDocumentFont(options?.examFont);
  let documentFont=requestedFont;
  try {
    await registerDocumentPdfFont(pdfMake,requestedFont);
  } catch (error) {
    // Only substitute with a teacher-approved fallback. Never silently change Times New Roman.
    if(requestedFont==='Roboto'||!options?.allowPdfFontFallback)throw error;
    await registerDocumentPdfFont(pdfMake,'Roboto');
    documentFont='Roboto';
  }

  const header=examDocumentHeader(exam,options?.schoolYear);
  const periodLabel=header.period;

  // Pre-validate and prepare visuals for questions
  const questionVisualNodeMap: Record<string, Record<string, unknown>> = {};
  const pdfEmbeddedVisuals: EmbeddedVisualVerificationItem[] = [];
  if (mode === 'student_exam' || mode === 'full_pack') {
    for (const q of exam.questions || []) {
      const dataTable=questionDataTable(q);
      if(dataTable){questionVisualNodeMap[q.id]={stack:[{text:dataTable.title,bold:true,alignment:'center',margin:[0,4,0,5]},{table:{headerRows:1,dontBreakRows:true,widths:['*',90],body:[[{text:'Dữ kiện',bold:true},{text:'Giá trị',bold:true}],...dataTable.rows]},margin:[0,0,0,8]}]};continue;}
      const rawSvg = getQuestionSvgMarkup(q,options);
      if (!rawSvg && !q.customImageUrl) continue;
      const visualCheck = checkQuestionVisualEmbeddable(q);
      if (!visualCheck.embeddable) {
        throw new Error(visualCheck.reason || `Câu ${q.order}: Hình minh họa không hợp lệ.`);
      }

      if (rawSvg) {
        const cleanSvg = sanitizeSvgMarkup(rawSvg);
        const svgDims = parseSvgDimensions(cleanSvg);
        const svgWithNs = cleanSvg.includes('xmlns=')
          ? cleanSvg
          : cleanSvg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
        questionVisualNodeMap[q.id] = {
          svg: svgWithNs,
          width: Math.min(487.5,visualDimensions(cleanSvg).width*.75),
          alignment: 'center',
          margin: [0, 6, 0, 8]
        };
        pdfEmbeddedVisuals.push({
          questionOrder: q.order,
          questionId: q.id,
          widthPx: svgDims.width,
          heightPx: svgDims.height,
          byteLength: svgWithNs.length,
          hasValidSignature: true,
          labelsVerified: verifyDiagramDataAgainstQuestion(q, cleanSvg).isValid
        });
      } else if (q.customImageUrl) {
        if (typeof window !== 'undefined' && typeof document !== 'undefined') {
          try {
            const pngBytes = await rasterizeQuestionVisualToPng(undefined, q.customImageUrl, q.order);
            if (hasValidPngSignature(pngBytes)) {
              const dims = readPngDimensions(pngBytes) || { width: 320, height: 180 };
              questionVisualNodeMap[q.id] = {
                image: uint8ArrayToPngDataUrl(pngBytes),
                width: 220,
                alignment: 'center',
                margin: [0, 6, 0, 8]
              };
              pdfEmbeddedVisuals.push({
                questionOrder: q.order,
                questionId: q.id,
                widthPx: dims.width,
                heightPx: dims.height,
                byteLength: pngBytes.length,
                hasValidSignature: true,
                labelsVerified: true
              });
            }
          } catch (imgErr) {
            console.warn(`Bỏ qua ảnh minh họa Câu ${q.order} khi xuất PDF:`, imgErr);
          }
        } else if (q.customImageUrl.startsWith('data:image/')) {
          const pngConverted =
            q.customImageUrl.startsWith('data:image/webp')
              ? await convertRasterDataUrlToPngWithSharpAsync(q.customImageUrl)
              : null;
          const effectiveDataUrl = pngConverted
            ? uint8ArrayToPngDataUrl(pngConverted)
            : q.customImageUrl;
          const decoded = pngConverted || dataUrlToUint8Array(q.customImageUrl);
          const dims = (decoded && readPngDimensions(decoded)) || { width: 480, height: 360 };
          questionVisualNodeMap[q.id] = {
            image: effectiveDataUrl,
            width: 220,
            alignment: 'center',
            margin: [0, 6, 0, 8]
          };
          pdfEmbeddedVisuals.push({
            questionOrder: q.order,
            questionId: q.id,
            widthPx: dims.width,
            heightPx: dims.height,
            byteLength: decoded?.length || effectiveDataUrl.length,
            hasValidSignature: Boolean(decoded && decoded.length >= 64),
            labelsVerified: true
          });
        }
      }
    }
  }

  if (mode === 'student_exam' || mode === 'full_pack') {
    for(const q of exam.questions) if((getQuestionSvgMarkup(q,options)||q.customImageUrl)&&!questionVisualNodeMap[q.id]) throw new Error(`Câu ${q.order}: Không thể nhúng hình minh họa vào PDF.`);
  }
  const content: Array<Record<string, unknown>> = [];

  // Use the same title, school year and code as Word and print HTML.
  if (mode === 'student_exam' || mode === 'full_pack') {
    content.push(
      {text:header.school,bold:true,fontSize:11,margin:[0,0,0,2]},
      {text:header.title,bold:true,fontSize:13.5,alignment:'center',margin:[0,0,0,2]},
      {text:header.year,fontSize:11,alignment:'center'},
      {text:header.subject,bold:true,fontSize:12,alignment:'center'},
      {text:`${header.time} – ${header.code}`,italics:true,fontSize:10,alignment:'center',margin:[0,0,0,4]},
      {text:`${header.student}   ${header.className}`,fontSize:11,margin:[0,0,0,4]},
      {table:{widths:[75,'*'],body:[[{text:'Điểm',bold:true,alignment:'center'},{text:'Nhận xét của giáo viên',bold:true,alignment:'center'}],['\n','\n']]},margin:[0,0,0,6]}
    );
    const objectives = (exam.questions || []).filter((q) => isObjectiveQuestion(q));
    const constructives = (exam.questions || []).filter((q) => !isObjectiveQuestion(q));

    if (objectives.length > 0) {
      const objTotal = Math.round(objectives.reduce((s, q) => s + (q.score || 0), 0) * 100) / 100;
      content.push({
        text: `I. PHẦN TRẮC NGHIỆM (${formatVietnameseDecimal(objTotal)} điểm)`,
        bold: true,
        fontSize: 12,
        margin: [0, 4, 0, 6]
      });

      if(objectives.some(q=>q.type==='mcq')) content.push({text:'Khoanh vào chữ cái trước đáp án đúng đối với các câu có phương án lựa chọn.',italics:true,fontSize:10,margin:[0,0,0,3]});
      for (const q of objectives) {
        const qStack: Array<Record<string, unknown>> = [
          {
            text: [
              { text: `Câu ${q.order} (${formatVietnameseDecimal(q.score)} điểm): `, bold: true },
              { text: formatVietnameseTextForPdf(q.content) }
            ],
            fontSize: 11,
            margin: [0, 4, 0, 4]
          }
        ];

        if (questionVisualNodeMap[q.id]) {
          qStack.push(questionVisualNodeMap[q.id]);
        }

        if (q.type === 'true_false' && q.trueFalseItems && q.trueFalseItems.length > 0) {
          qStack.push({
            table: {
              headerRows:1,dontBreakRows:true,
              widths: ['*', 65],
              body: [
                [
                  { text: 'Phát biểu', bold: true, fontSize: 11 },
                  { text: 'Đúng / Sai', bold: true, alignment: 'center', fontSize: 11 }
                ],
                ...q.trueFalseItems.map((item) => [
                  { text: `${item.id}) ${formatVietnameseTextForPdf(item.statement)}`, fontSize: 11 },
                  { text: '[      ]', alignment: 'center', fontSize: 11 }
                ])
              ]
            },
            margin: [10, 2, 0, 6]
          });
        } else if (q.type === 'matching' && q.matchingPairs && q.matchingPairs.length > 0) {
          const shuffledMatch = getShuffledMatchingPresentation(q.matchingPairs, q.id || q.order);
          qStack.push({
            table: {
              widths: ['45%', '10%', '45%'],
              body: [
                [
                  { text: 'Cột A', bold: true, fontSize: 11 },
                  { text: 'Nối', bold: true, alignment: 'center', fontSize: 11 },
                  { text: 'Cột B', bold: true, fontSize: 11 }
                ],
                ...shuffledMatch.rows.map((row) => [
                  { text: `${row.leftLabel}. ${formatVietnameseTextForPdf(row.leftText)}`, fontSize: 11 },
                  { text: '', alignment: 'center', fontSize: 11 },
                  { text: `${row.rightNumber}. ${formatVietnameseTextForPdf(row.rightText)}`, fontSize: 11 }
                ])
              ]
            },
            margin: [10, 2, 0, 4]
          });
        } else if (q.type === 'short_answer') {
          qStack.push({text:'Trả lời: ........................................................',fontSize:11,margin:[10,2,0,6]});
        } else if (q.type === 'fill_blank') {
          if(needsBlankLine(q)) qStack.push({
            text: 'Điền số hoặc từ thích hợp vào chỗ chấm: ...........................................................',
            italics: true,
            fontSize: 11,
            margin: [12, 2, 0, 6]
          });
        } else {
          const opts = q.options || [];
          const colMode = computeMcqOptionColumns(opts);
          if (colMode === 4 && opts.length === 4) {
              qStack.push({
                columns: opts.map((opt) => ({
                  width: '25%',
                  text: formatVietnameseTextForPdf(renderOptionLabel(opt)),
                  fontSize: 11
                })),
                margin: [12, 2, 0, 6]
              });
          } else if (colMode === 2 && opts.length === 4) {
            qStack.push({
              columns: [
                { width: '50%', text: formatVietnameseTextForPdf(renderOptionLabel(opts[0])), fontSize: 11 },
                { width: '50%', text: formatVietnameseTextForPdf(renderOptionLabel(opts[1])), fontSize: 11 }
              ],
              margin: [12, 2, 0, 2]
            });
            qStack.push({
              columns: [
                { width: '50%', text: formatVietnameseTextForPdf(renderOptionLabel(opts[2])), fontSize: 11 },
                { width: '50%', text: formatVietnameseTextForPdf(renderOptionLabel(opts[3])), fontSize: 11 }
              ],
              margin: [12, 0, 0, 6]
            });
          } else {
            for (const opt of opts) {
              qStack.push({
                text: formatVietnameseTextForPdf(renderOptionLabel(opt)),
                fontSize: 11,
                margin: [12, 1, 0, 2]
              });
            }
          }
        }

        const prefixCount=qStack.length;
        content.push({stack:qStack.slice(0,prefixCount),unbreakable:true},...qStack.slice(prefixCount));
      }
    }

    if (constructives.length > 0) {
      const conTotal = Math.round(constructives.reduce((s, q) => s + (q.score || 0), 0) * 100) / 100;
      content.push({
        text: `II. PHẦN TỰ LUẬN (${formatVietnameseDecimal(conTotal)} điểm)`,
        bold: true,
        fontSize: 12,
        margin: [0, 8, 0, 6]
      });

      for (const q of constructives) {
        const matchedGrading = (exam.gradingGuide || []).find(
          (g) => g.questionId === q.id || g.questionOrder === q.order
        );
        const isVerticalCalc = q.type === 'vertical_calc' || writtenWorkExpressions(q).length>0;
        const isShortAnswer = q.type === 'short_answer';
        const lineCount = Math.max(3, Math.min(7, (matchedGrading?.rubricSteps?.length || 2) * 2));

        const formattedStem = formatVietnameseTextForPdf(formatEssaySubItemsWithLineBreaks(visibleQuestionStem(q)));
        const stemLines = formattedStem.split('\n');
        const firstStemLine = stemLines[0] || '';
        const remainingStemLines = stemLines.slice(1);

        const qStack: Array<Record<string, unknown>> = [
          {
            text: [
              { text: `Câu ${q.order} (${formatVietnameseDecimal(q.score)} điểm): `, bold: true },
              { text: firstStemLine }
            ],
            fontSize: 11,
            margin: [0, 4, 0, remainingStemLines.length > 0 ? 2 : 4]
          },
          ...remainingStemLines.map((line, lIdx) => ({
            text: line,
            fontSize: 11,
            margin: [14, 1, 0, lIdx === remainingStemLines.length - 1 ? 4 : 2]
          }))
        ];

        if (questionVisualNodeMap[q.id]) {
          qStack.push(questionVisualNodeMap[q.id]);
        }

        content.push({stack:qStack,unbreakable:true});
        if (isVerticalCalc) {
          const exprs=writtenWorkExpressions(q),items=exprs.length?exprs:['',''];
          for(let i=0;i<items.length;i+=2) content.push({unbreakable:true,columns:items.slice(i,i+2).map((expr,j)=>({width:'50%',stack:[{text:formatVietnameseTextForPdf(`${String.fromCharCode(97+i+j)}) ${expr}`),margin:[8,2,0,3]},...Array.from({length:workLinesPerExpression(q)},()=>({canvas:[{type:'line',x1:0,y1:12,x2:200,y2:12,lineWidth:.5,dash:{length:1,space:2},lineColor:'#666666'}],margin:[8,2,0,3]}))]}))});
        } else if(isShortAnswer) content.push({text:'Đáp số: ........................................................................................',fontSize:11,margin:[10,2,0,6]});
        else {
          const work=answerWorkspace(q,matchedGrading);
          if(work.label)content.push({text:work.label,italics:true,margin:[10,2,0,2]});
          for(let l=0;l<work.lines;l++)content.push({canvas:[{type:'line',x1:0,y1:14,x2:475,y2:14,lineWidth:.5,dash:{length:1,space:2},lineColor:'#666666'}],margin:[10,2,0,3]});
        }
        // The stem and diagram remain together, but long answer lines may flow to the next A4 page.
        // Whole-question unbreakable blocks can exceed the page height at 14-16pt.
      }
    }
  }

  if (mode === 'student_exam' || mode === 'full_pack') content.push({text:'— Hết —',alignment:'center',italics:true,fontSize:10,margin:[0,4,0,2]});

  if (mode === 'matrix' || mode === 'full_pack') {
    content.push({
      text: `MA TRẬN ĐỀ KIỂM TRA MÔN TOÁN LỚP 4 — ${periodLabel}`,
      bold: true,
      fontSize: 13,
      alignment: 'center',
      pageBreak: mode === 'full_pack' ? 'before' : undefined,
      margin: [0, 4, 0, 10]
    });

    content.push({text:`${header.year} – ${header.code}`,alignment:'center',fontSize:10,margin:[0,0,0,7]});
    const rows=matrixDisplayRows(exam.matrix||[]);
    const cell=(text:string,i:number,bold=false)=>({text,bold,alignment:[0,3,4,5,6,7].includes(i)?'center':'left',fontSize:9.5});
    content.push({table:{headerRows:1,dontBreakRows:true,widths:[24,74,'*',39,39,39,28,40],body:[matrixDisplayHeaders.map((v,i)=>cell(v,i,true)),...rows.map((r,k)=>r.map((v,i)=>cell(v,i,k===rows.length-1)))]},margin:[0,0,0,5]});
    content.push({text:'BẢNG ĐẶC TẢ CHI TIẾT MA TRẬN ĐỀ KIỂM TRA',bold:true,fontSize:13,alignment:'center',pageBreak:'before',margin:[0,0,0,5]},{text:`${header.year} – ${header.code}`,fontSize:10,alignment:'center',margin:[0,0,0,6]});
    for(const row of specificationDisplayRows(exam.questions||[], exam.matrixSpecificationTable?.length ? exam.matrixSpecificationTable : (exam.matrix||[]).flatMap(row=>row.slotSpecs||[])))content.push({unbreakable:true,stack:[{text:row.title,bold:true,fontSize:11,margin:[0,2,0,2]},{text:row.objective,fontSize:10,margin:[0,0,0,4]}]});
  }

  if (mode === 'rubric' || mode === 'full_pack') {
    content.push(
      {text:header.school,bold:true,fontSize:11,pageBreak:mode==='full_pack'?'before':undefined},
      {text:header.rubricTitle,bold:true,fontSize:13,alignment:'center',margin:[0,2,0,2]},
      {text:`${header.period} – ${header.subject}`,bold:true,alignment:'center',fontSize:11},
      {text:`${header.year} – ${header.code}`,alignment:'center',fontSize:10,margin:[0,0,0,7]}
    );
    for(const section of gradingSections(exam.questions,exam.gradingGuide||[])){
      content.push({text:section.title,bold:true,fontSize:11,margin:[0,5,0,3]});
      const cell=(text:string,center=false,bold=false)=>({text:formatVietnameseTextForPdf(text),alignment:center?'center':'left',bold,fontSize:10.5});
      const body:Array<Array<Record<string,unknown>>>=[[cell('Câu',true,true),cell('Đáp án / Nội dung chấm',false,true),cell('Điểm',true,true)]];
      for(const item of section.items){
        const label=`${item.question.order} (${formatVietnameseDecimal(item.total)} đ)`;
        let first=true;
        if(item.solution){body.push([cell(label,true),cell('Bài giải tham khảo:\n'+item.solution),cell('')]);first=false;}
        for(const row of item.rows){body.push([cell(first?label:String(item.question.order),true),cell(`${row.label?row.label+' ':''}${row.text}`),cell(row.points===null?'—':formatVietnameseDecimal(row.points),true)]);first=false;}
        if(item.issue)body.push([cell(''),cell(item.issue),cell('')]);
      }
      content.push({table:{headerRows:1,dontBreakRows:true,keepWithHeaderRows:1,widths:[57,'*',45],body},margin:[0,0,0,5]});
    }
    content.push({text:`Tổng điểm: ${formatVietnameseDecimal(exam.questions.reduce((s,q)=>s+q.score,0))} điểm`,bold:true,alignment:'right',fontSize:11});
    content.push({text:gradingPolicyNote,italics:true,fontSize:10,margin:[0,5,0,2]});
  }

  const docDefinition = {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, isOfficialExport(options)?50:documentFont!==requestedFont?85:75],
    footer: (page: number) => ({stack:[...(!isOfficialExport(options)?[{text:`BẢN NHÁP – CHƯA PHÊ DUYỆT. ${MANDATORY_DRAFT_DISCLAIMER}`,fontSize:10,italics:true,alignment:'center'}]:[]),...(documentFont!==requestedFont?[{text:`Phông PDF: Roboto (đã xác nhận thay ${requestedFont})`,fontSize:10,italics:true,alignment:'center'}]:[]),{text:`Trang ${page}`,fontSize:10,alignment:'center'}],margin:[40,3,40,0]}),
    defaultStyle: {
      font: documentFont,
      fontSize: documentFontSize(options?.examFontSize),
      lineHeight: 1.25
    },
    content: scalePdfTypography(content,documentFontSize(options?.examFontSize))
  };

  try {
    const pdfDoc = pdfMake.createPdf(docDefinition);

    const rawBuffer = await new Promise<Uint8Array>((resolve, reject) => {
      try {
        const maybePromise = pdfDoc.getBuffer((buf: Uint8Array) => {
          if (buf) resolve(new Uint8Array(buf));
        });
        if (maybePromise && typeof (maybePromise as Promise<Uint8Array>).then === 'function') {
          (maybePromise as Promise<Uint8Array>)
            .then((buf) => resolve(new Uint8Array(buf)))
            .catch(reject);
        }
      } catch (err) {
        reject(err);
      }
    });

    if (!rawBuffer || rawBuffer.length < 100) {
      throw new Error('Tệp PDF tạo ra bị rỗng.');
    }
    const postCheck = verifyExportedDocumentVisuals(
      exam,
      mode,
      rawBuffer,
      'pdf',
      pdfEmbeddedVisuals
    );
    if (!postCheck.isValid) {
      throw new Error('Tệp PDF thiếu hoặc hỏng hình: '+postCheck.issues.join(' '));
    }
    return rawBuffer;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi kết xuất PDF.';
    throw new Error(`Không thể xuất tệp PDF: ${msg}`);
  }
}

/**
 * Generates clean printable HTML for PDF export / print preview
 * Strictly omits answers when mode === 'student_exam'.
 */
export function buildPrintableExamHtml(rawExam: MathExam, mode: ExportDocumentMode, options?: ExportOptions): string {
  options = resolveDocumentOptions(rawExam,options);
  const gate = validateExamForExport(rawExam, mode, rawExam.activeExamCode, options);
  const exam = sanitizeExamDisplayFields(activeExportView(rawExam));
  if (!gate.canExport) {
    throw new Error(
      `Chưa đủ điều kiện in / xuất HTML: ${gate.blockingErrors.slice(0, 3).join(' • ')}`
    );
  }
  const header=examDocumentHeader(exam,options?.schoolYear);
  const periodLabel=header.period;
  let bodyHtml = '';

  if (mode === 'student_exam' || mode === 'full_pack') {
    bodyHtml += `<div class="section">
      <div class="school-name">${escapeXml(header.school)}</div>
      <div class="exam-heading"><h2>${escapeXml(header.title)}</h2><div>${escapeXml(header.year)}</div>
      <strong>${escapeXml(header.subject)}</strong><div class="exam-time">${escapeXml(header.time)} – ${escapeXml(header.code)}</div></div>
      <p class="student-info">${escapeXml(header.student)} &nbsp; ${escapeXml(header.className)}</p>
      <table class="score-box"><tr><th style="width:17%">Điểm</th><th>Nhận xét của giáo viên</th></tr><tr><td style="height:27px"></td><td></td></tr></table>`;
    const objectives = exam.questions.filter((q) => isObjectiveQuestion(q));
    const constructives = exam.questions.filter((q) => !isObjectiveQuestion(q));

    if (objectives.length > 0) {
      const objTotal = Math.round(objectives.reduce((a, b) => a + (Number(b.score) || 0), 0) * 100) / 100;
      bodyHtml += `<h3>I. PHẦN TRẮC NGHIỆM (${formatVietnameseDecimal(objTotal)} điểm)</h3>`;
      if(objectives.some(q=>q.type==='mcq')) bodyHtml += '<p class="instruction">Khoanh vào chữ cái trước đáp án đúng đối với các câu có phương án lựa chọn.</p>';
      for (const q of objectives) {
        const colMode = computeMcqOptionColumns(q.options);
        const objSvg = getQuestionSvgMarkup(q,options);
        bodyHtml += `<div class="q-block objective"><div class="q-stem-with-figure"><p><strong>Câu ${q.order} (${formatVietnameseDecimal(q.score)} điểm):</strong> ${renderMathTextToHtml(q.content)}</p>`;
        if(questionDataTable(q)){bodyHtml+=dataTableHtml(questionDataTable(q)!);}
        else if (objSvg) {
          bodyHtml += `<div class="question-figure">${sanitizeSvgMarkup(objSvg)}</div>`;
        } else if (q.customImageUrl) {
          bodyHtml += `<div style="margin:8px 0;max-width:360px;"><img src="${escapeXml(q.customImageUrl)}" alt="Hình minh họa" style="max-width:100%;height:auto;"/></div>`;
        }

        bodyHtml += '</div>';
        if (q.type === 'true_false' && q.trueFalseItems && q.trueFalseItems.length > 0) {
          bodyHtml += `<table class="true-false-table"><thead><tr><th scope="col">Phát biểu</th><th scope="col">Đ/S</th></tr></thead><tbody>`;
          for (const item of q.trueFalseItems) {
            bodyHtml += `<tr><td style="padding:4px 6px;width:85%">${escapeXml(item.id)}) ${renderMathTextToHtml(item.statement)}</td><td style="padding:4px 6px;text-align:center;border:1px solid #444;width:48px">&nbsp;</td></tr>`;
          }
          bodyHtml += `</tbody></table>`;
        } else if (q.type === 'matching' && q.matchingPairs && q.matchingPairs.length > 0) {
          const shuffledMatch = getShuffledMatchingPresentation(q.matchingPairs, q.id || q.order);
          bodyHtml += `<table class="match-table" style="width:100%;border-collapse:collapse;margin:6px 0;"><thead><tr><th>Cột A</th><th></th><th>Cột B</th></tr></thead>`;
          for (const row of shuffledMatch.rows) {
            bodyHtml += `<tr><td style="padding:4px 8px;width:45%;border:1px solid #444"><strong>${escapeXml(row.leftLabel)}.</strong> ${renderMathTextToHtml(row.leftText)}</td><td style="padding:4px 8px;width:10%;text-align:center">&nbsp;</td><td style="padding:4px 8px;width:45%;border:1px solid #444"><strong>${row.rightNumber}.</strong> ${renderMathTextToHtml(row.rightText)}</td></tr>`;
          }
          bodyHtml += `</table>`;
        } else if (q.type === 'short_answer') {
          bodyHtml += '<p>Trả lời: ........................................................</p>';
        } else if (q.type === 'fill_blank') {
          if(needsBlankLine(q)) bodyHtml += `<p>Trả lời: ............................................</p>`;
        } else {
          bodyHtml += `<div class="opts cols-${colMode}">`;
          for (const opt of q.options || []) {
            bodyHtml += `<div class="opt-item">${renderMathTextToHtml(renderOptionLabel(opt))}</div>`;
          }
          bodyHtml += `</div>`;
        }
        bodyHtml += `</div>`;
      }
    }

    if (constructives.length > 0) {
      const conTotal = Math.round(constructives.reduce((a, b) => a + (Number(b.score) || 0), 0) * 100) / 100;
      bodyHtml += `<h3>II. PHẦN TỰ LUẬN (${formatVietnameseDecimal(conTotal)} điểm)</h3>`;
      for (const q of constructives) {
        const matchedGrading = (exam.gradingGuide || []).find(
          (g) => g.questionId === q.id || g.questionOrder === q.order
        );
        const isVerticalCalc = q.type === 'vertical_calc' || writtenWorkExpressions(q).length>0;
        const isShortAnswer = q.type === 'short_answer';
        const work=answerWorkspace(q,matchedGrading);
        const lineCount=work.lines;
        const dottedDivs = Array.from({ length: lineCount }, () => '<div></div>').join('');
        const conSvg = getQuestionSvgMarkup(q,options);
        bodyHtml += `<div class="q-block"><div class="q-stem-with-figure"><p><strong>Câu ${q.order} (${formatVietnameseDecimal(q.score)} điểm):</strong> ${renderMathTextToHtml(formatEssaySubItemsWithLineBreaks(visibleQuestionStem(q)))}</p>`;
        if(questionDataTable(q)){bodyHtml+=dataTableHtml(questionDataTable(q)!);}
        else if (conSvg) {
          bodyHtml += `<div class="question-figure">${sanitizeSvgMarkup(conSvg)}</div>`;
        } else if (q.customImageUrl) {
          bodyHtml += `<div style="margin:8px 0;max-width:360px;"><img src="${escapeXml(q.customImageUrl)}" alt="Hình minh họa" style="max-width:100%;height:auto;"/></div>`;
        }
        bodyHtml += '</div>';
        if (isVerticalCalc) {
          const exprs=writtenWorkExpressions(q),items=exprs.length?exprs:['',''];
          for(let i=0;i<items.length;i+=2)bodyHtml+=`<div class="calc-box-grid">${items.slice(i,i+2).map((expr,j)=>`<div class="calc-cell"><strong>${String.fromCharCode(97+i+j)}) ${renderMathTextToHtml(expr)}</strong><div class="dotted-lines">${'<div></div>'.repeat(workLinesPerExpression(q))}</div></div>`).join('')}</div>`;
        } else if (isShortAnswer) {
          bodyHtml += `<p>Đáp số: ................................................................................................</p>`;
        } else {
          bodyHtml += `${work.label?`<p><em>${work.label}</em></p>`:''}<div class="dotted-lines">${dottedDivs}</div>`;
        }
        bodyHtml += `</div>`;
      }
    }

    if (mode === 'student_exam') {
      const last = Math.max(bodyHtml.lastIndexOf('<div class="q-block">'), bodyHtml.lastIndexOf('<div class="q-block objective">'));
      const draftNotice = isOfficialExport(options) ? '' : `<div class="disclaimer">BẢN NHÁP – CHƯA PHÊ DUYỆT. ${escapeXml(MANDATORY_DRAFT_DISCLAIMER)}</div>`;
      if (last >= 0) bodyHtml = bodyHtml.slice(0,last) + '<div class="last-question-block">' + bodyHtml.slice(last) + `<p class="exam-end">— Hết —</p>${draftNotice}</div></div>`;
      else bodyHtml += `<p class="exam-end">— Hết —</p>${draftNotice}</div>`;
    } else {
    bodyHtml += `<p class="exam-end">— Hết —</p></div>`;
    }
  }

  if (mode === 'matrix' || mode === 'full_pack') {
    const rows=matrixDisplayRows(exam.matrix||[]);
    bodyHtml+=`<div class="section ${mode==='full_pack'?'page-break':''}"><h2 class="section-title">MA TRẬN ĐỀ KIỂM TRA MÔN TOÁN LỚP 4 — ${escapeXml(periodLabel)}</h2><p class="document-meta">${escapeXml(header.year+' – '+header.code)}</p><table class="matrix-table"><thead><tr>${matrixDisplayHeaders.map(v=>`<th>${escapeXml(v).replace(/\n/g,'<br/>')}</th>`).join('')}</tr></thead><tbody>${rows.map((r,k)=>`<tr class="${k===rows.length-1?'matrix-total':''}">${r.map((v,i)=>`<td class="${[0,3,4,5,6,7].includes(i)?'number':''}">${escapeXml(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    bodyHtml+=`<div class="section page-break"><h2 class="section-title">BẢNG ĐẶC TẢ CHI TIẾT MA TRẬN ĐỀ KIỂM TRA</h2><p class="document-meta">${escapeXml(header.year+' – '+header.code)}</p>${specificationDisplayRows(exam.questions||[], exam.matrixSpecificationTable?.length ? exam.matrixSpecificationTable : (exam.matrix||[]).flatMap(row=>row.slotSpecs||[])).map(row=>`<div class="spec-row"><p><strong>${escapeXml(row.title)}</strong></p><p>${escapeXml(row.objective)}</p></div>`).join('')}</div>`;
  }

  if (mode === 'rubric' || mode === 'full_pack') {
    bodyHtml += `<div class="section ${mode==='full_pack'?'page-break':''}"><div class="school-name">${escapeXml(header.school)}</div>
      <div class="exam-heading"><h2>${escapeXml(header.rubricTitle)}</h2><strong>${escapeXml(header.period+' – '+header.subject)}</strong><div>${escapeXml(header.year+' – '+header.code)}</div></div>`;
    for(const section of gradingSections(exam.questions,exam.gradingGuide||[])){
      bodyHtml += `<h3>${escapeXml(section.title)}</h3><table class="rubric-table"><colgroup><col style="width:12%"/><col/><col style="width:10%"/></colgroup><thead><tr><th>Câu</th><th>Đáp án / Nội dung chấm</th><th>Điểm</th></tr></thead><tbody>`;
      for(const item of section.items){
        const label=`${item.question.order} (${formatVietnameseDecimal(item.total)} đ)`;
        let first=true;
        if(item.solution){bodyHtml+=`<tr><td>${escapeXml(label)}</td><td>Bài giải tham khảo:<br/>${renderMathTextToHtml(item.solution)}</td><td></td></tr>`;first=false;}
        for(const row of item.rows){bodyHtml+=`<tr><td>${first?escapeXml(label):String(item.question.order)}</td><td>${renderMathTextToHtml(`${row.label?row.label+' ':''}${row.text}`)}</td><td>${row.points===null?'—':formatVietnameseDecimal(row.points)}</td></tr>`;first=false;}
        if(item.issue)bodyHtml+=`<tr><td></td><td>${escapeXml(item.issue)}</td><td></td></tr>`;
      }
      bodyHtml+='</tbody></table>';
    }
    bodyHtml+=`<p class="rubric-total">Tổng điểm: ${formatVietnameseDecimal(exam.questions.reduce((s,q)=>s+q.score,0))} điểm</p><p class="grading-note">${escapeXml(gradingPolicyNote)}</p></div>`;
  }

  const fontName = normalizeDocumentFont(options?.examFont);
  const fontSize = `${documentFontSize(options?.examFontSize)}pt`;
  const fontRoot = getFontFileRoot();
  const fontBase = typeof window!=='undefined' ? new URL(fontRoot,window.location.origin).href : fontRoot;
  const fontFaces = fontName==='Times New Roman' ? ['Regular','Bold','Italic','BoldItalic'].map(style=>`@font-face{font-family:'Noto Serif';src:url('${fontBase}NotoSerif-${style}.ttf') format('truetype');font-style:${style.includes('Italic')?'italic':'normal'};font-weight:${style.includes('Bold')?'700':'400'};font-display:swap;}`).join('') : fontName==='Be Vietnam Pro' ? Object.entries(BE_VIETNAM_FILES).map(([style,file])=>`@font-face{font-family:'Be Vietnam Pro';src:url('${fontBase}${file}') format('truetype');font-style:${style.includes('italics')?'italic':'normal'};font-weight:${style.includes('bold')?'700':'400'};font-display:swap;}`).join('') : `@font-face{font-family:'Roboto';src:url('${fontBase}Roboto-Variable.ttf') format('truetype');font-style:normal;font-weight:100 900;font-display:swap;}`;

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(exam.title)}</title>
  <style>
    ${fontFaces}
    body { font-family: ${fontCssFamily(fontName)}; font-size: ${fontSize}; line-height: 1.5; color: #111; margin: 20mm; background: #ffffff !important; }
    .school-name { font-weight:bold; font-size:0.88em; margin-bottom:2px; }
    .exam-heading { text-align:center; margin-bottom:5px; line-height:1.25; }
    .exam-heading h2 { font-size:1.23em; margin:0 0 3px; }
    .exam-heading strong { font-size:0.96em; }
    .exam-time,.instruction,.exam-end { font-size:0.85em; font-style:italic; }
    .student-info { margin:5px 0; }
    .exam-end { text-align:center; margin:5px 0; }
    .rubric-table { width:100%; border-collapse:collapse; margin:0 0 8px; table-layout:fixed; font-size:0.85em; line-height:1.25; }
    .rubric-table th,.rubric-table td { border:1px solid #444; padding:3px 6px; vertical-align:middle; overflow-wrap:break-word; }
    .rubric-table td:first-child,.rubric-table td:last-child { text-align:center; }
    .rubric-table thead { display:table-header-group; }
    .rubric-total { text-align:right; font-weight:bold; margin:5px 0; }
    .grading-note { font-size:0.81em; font-style:italic; }
    h3 { font-size:1.07em; margin:8px 0 4px; }
    p { margin:4px 0; }
    .score-box, .matrix-table { width: 100%; border-collapse: collapse; margin-bottom: 7px; }
    .score-box th, .score-box td, .matrix-table th, .matrix-table td { border: 1px solid #222; padding: 4px 7px; }
    @page { size: A4; margin: 13mm; }
    @media print { body { margin:0; line-height:1.25; } }
    .section-title,.document-meta{text-align:center;} .document-meta{font-size:.86em;} .matrix-table{font-size:.82em;line-height:1.25;table-layout:auto;} .matrix-table .number{text-align:center;} .matrix-total{font-weight:bold;} .spec-row{break-inside:avoid;page-break-inside:avoid;font-size:.94em;} .matrix-table thead{display:table-header-group;}
    .q-block { margin-bottom: 8px; break-inside:auto; page-break-inside:auto; }
    .q-block.objective,.match-table,.q-stem-with-figure,.calc-box-grid, tr { break-inside:avoid; page-break-inside:avoid; }
    .q-block:not(.objective) .dotted-lines { break-inside:auto; page-break-inside:auto; }
    h2,h3 { break-after:avoid; page-break-after:avoid; }
    .q-block svg, .q-block img { max-width:100%; height:auto; }
    .match-table td { vertical-align:middle; }
    h3 { break-after:avoid; page-break-after:avoid; }
    .math-frac { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; margin: 0 0.16em; line-height: 1.05; font-size: 0.9em; font-weight: 600; }
    .math-frac .num { padding: 0 2px 1px; border-bottom: 1px solid currentColor; }
    .math-frac .den { padding: 1px 2px 0; }
    .opts { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; margin-left: 12px; }
    .opts.cols-4 { grid-template-columns: repeat(4, 1fr); }
    .opts.cols-2 { grid-template-columns: repeat(2, 1fr); }
    .opts.cols-1 { grid-template-columns: 1fr; }
    .dotted-lines div { border-bottom: 1px dotted #666; height: 22px; }
    .calc-box-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 4px; }
    .calc-cell { min-height: 70px; padding: 3px 8px; }
    .page-break { page-break-before: always; margin-top: 0; }
    .disclaimer { margin-top: 24px; padding-top: 8px; border-top: 1px solid #ccc; font-size: 10.5pt; font-style: italic; color: #444; }
    /* A4 is fixed for layout; screen preview may zoom, never squeeze the paper. */
    @media screen { html,body{background:#eef1f5!important;} body{margin:0;padding:0;} #exam-viewport{overflow:auto;max-width:100%;padding:12px 0;box-sizing:border-box;} #exam-paper{box-sizing:border-box;width:210mm;min-width:210mm;padding:13mm;margin:0 auto;background:white;} }
    #preview-tools{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px;background:#fff;border-bottom:1px solid #ccd2dc;padding:8px;font:14px Arial,sans-serif;position:sticky;top:0;z-index:1;}
    #preview-tools button{min-height:44px;padding:6px 12px;border:1px solid #596579;background:#fff;border-radius:6px;color:#17213b;cursor:pointer;}
    #font-notice{max-width:50rem;margin:auto;font:13px Arial,sans-serif;padding:4px 12px;color:#6b4312;}
    @media print{#preview-tools,#font-notice{display:none!important;} #exam-paper{zoom:1!important;width:auto!important;padding:0!important;margin:0!important;} #exam-viewport{overflow:visible;padding:0;} }
    .question-figure{display:flex;justify-content:center;margin:10px 0;break-inside:avoid;}
    .question-data-table,.true-false-table{width:100%;border-collapse:collapse;margin:8px 0;font:inherit;}
    .question-data-table caption{font-weight:700;margin-bottom:5px;}
    .question-data-table th,.question-data-table td,.true-false-table th,.true-false-table td{border:1px solid #444;padding:6px 10px;vertical-align:middle;}
    .question-data-table tbody th{text-align:left;font-weight:400;}
    .question-data-table td,.true-false-table td:last-child{text-align:center;width:20%;}
    .question-data-table thead,.true-false-table thead{display:table-header-group;}
    .dotted-lines div{height:1.7em;break-inside:avoid;}
    .disclaimer{font-size:.88em;}
    .last-question-block{break-inside:auto;page-break-inside:auto;}

    .opts { grid-template-columns: repeat(2,minmax(0,1fr)); overflow-wrap:anywhere; }
    .opts.cols-4 { grid-template-columns: repeat(4,minmax(0,1fr)); }
    .matrix-table,.rubric-table{overflow-wrap:anywhere;}
  </style>
</head>
<body>
  <nav id="preview-tools" aria-label="Xem trước trang A4"><button type="button" id="fit-page">Vừa chiều rộng</button><button type="button" id="zoom-out" aria-label="Thu nhỏ">−</button><output id="zoom-value">100%</output><button type="button" id="zoom-in" aria-label="Phóng to">+</button><button type="button" id="print-page">In / Lưu PDF</button></nav>
  <aside id="font-notice" role="status"></aside>
  <div id="exam-viewport"><main id="exam-paper">
  ${bodyHtml}
  ${(isOfficialExport(options) || mode === 'student_exam') ? '' : `<div class="disclaimer">BẢN NHÁP – CHƯA PHÊ DUYỆT. ${escapeXml(MANDATORY_DRAFT_DISCLAIMER)}</div>`}
  </main></div>
  <script>
  (()=>{const paper=document.getElementById('exam-paper'),port=document.getElementById('exam-viewport'),value=document.getElementById('zoom-value');let zoom=1,fit=true;
    const apply=()=>{if(fit)zoom=Math.min(1,Math.max(.25,(port.clientWidth-16)/(210*96/25.4)));paper.style.zoom=String(zoom);value.textContent=Math.round(zoom*100)+'%';};
    document.getElementById('fit-page').onclick=()=>{fit=true;apply();};
    document.getElementById('zoom-out').onclick=()=>{fit=false;zoom=Math.max(.25,zoom-.1);apply();};
    document.getElementById('zoom-in').onclick=()=>{fit=false;zoom=Math.min(2,zoom+.1);apply();};
    document.getElementById('print-page').onclick=()=>window.print();window.addEventListener('resize',apply);apply();
    if(${JSON.stringify(fontName)}==='Times New Roman'&&typeof FontFace!=='undefined')new FontFace('DocumentFontProbe','local("Times New Roman")').load().catch(()=>{document.getElementById('font-notice').textContent='Máy này chưa có Times New Roman: bản xem/in sử dụng phông thay thế. Cài phông hợp pháp hoặc chọn Be Vietnam Pro / Roboto trước khi in.';});
  })();
  </script>
</body>
</html>`;
}

