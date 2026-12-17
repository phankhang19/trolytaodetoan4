import sharp from 'sharp';
import { sanitizeSvgMarkup } from '@/lib/exam-rules';

const MAX_SVG_BYTES = 512 * 1024; // 512 KB hard cap

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const rawSvg = typeof body?.svgMarkup === 'string' ? body.svgMarkup.trim() : '';
    const questionOrder = Number(body?.questionOrder || 0);

    if (!rawSvg || !rawSvg.includes('<svg') || !rawSvg.includes('</svg>')) {
      return Response.json(
        {
          error: `Câu ${questionOrder || '?'}: Mã SVG hình minh họa không hợp lệ hoặc bị rỗng. Đã dừng xuất tài liệu.`,
        },
        { status: 400 }
      );
    }

    if (Buffer.byteLength(rawSvg, 'utf8') > MAX_SVG_BYTES) {
      return Response.json(
        {
          error: `Câu ${questionOrder || '?'}: Hình SVG vượt quá kích thước cho phép (512 KB).`,
        },
        { status: 413 }
      );
    }

    // Strict SVG sanitization: strip scripts, event handlers, foreignObject, and remote external hrefs
    const svgMarkup = sanitizeSvgMarkup(rawSvg)
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+(?:xlink:)?href\s*=\s*["']\s*(?:https?:|javascript:|file:|\/\/)[^"']*["']/gi, '');

    if (!svgMarkup.includes('<svg') || !svgMarkup.includes('</svg>')) {
      return Response.json(
        {
          error: `Câu ${questionOrder || '?'}: Nội dung SVG không hợp lệ sau khi lọc an toàn.`,
        },
        { status: 400 }
      );
    }

    const viewBoxMatch = svgMarkup.match(/viewBox\s*=\s*["']\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*["']/i);
    const widthAttrMatch = svgMarkup.match(/\bwidth\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i);
    const heightAttrMatch = svgMarkup.match(/\bheight\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i);

    const rawW = viewBoxMatch ? parseFloat(viewBoxMatch[3]) : widthAttrMatch ? parseFloat(widthAttrMatch[1]) : 440;
    const rawH = viewBoxMatch ? parseFloat(viewBoxMatch[4]) : heightAttrMatch ? parseFloat(heightAttrMatch[1]) : 250;
    const aspect = rawW > 0 && rawH > 0 ? rawW / rawH : 440 / 250;
    const targetW = 660;
    const targetH = Math.max(180, Math.min(660, Math.round(targetW / aspect)));

    let normalizedSvg = svgMarkup;
    if (!/\bxmlns\s*=/i.test(normalizedSvg)) {
      normalizedSvg = normalizedSvg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }

    const pngBuffer = await sharp(Buffer.from(normalizedSvg, 'utf-8'), { density: 150 })
      .resize(targetW, targetH, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .png()
      .toBuffer();

    if (!pngBuffer || pngBuffer.length < 64) {
      return Response.json(
        {
          error: `Câu ${questionOrder || '?'}: Không thể chuyển đổi hình SVG sang PNG chính xác. Đã dừng xuất tài liệu.`,
        },
        { status: 422 }
      );
    }

    return Response.json({
      pngBase64: pngBuffer.toString('base64'),
      width: targetW,
      height: targetH,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Lỗi chuyển đổi SVG sang PNG';
    return Response.json(
      {
        error: `Không thể chuyển đổi hình minh họa sang Word: ${message}`,
      },
      { status: 500 }
    );
  }
}
