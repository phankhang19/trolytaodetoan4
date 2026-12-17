import {
  GEMINI_MODEL,
  getGeminiClientForUser,
  redactSecretsFromText,
  verifyFirebaseAuthHeaderAsync
} from '@/lib/gemini-server';

const U_START = '(?<![\\p{L}\\p{N}])';
const U_END = '(?![\\p{L}\\p{N}])';

const VIET_NUMBER_WORDS: Record<string, string> = {
  'không': '0',
  'một': '1',
  'mốt': '1',
  'hai': '2',
  'ba': '3',
  'bốn': '4',
  'tư': '4',
  'năm': '5',
  'lăm': '5',
  'sáu': '6',
  'bảy': '7',
  'bẩy': '7',
  'tám': '8',
  'chín': '9',
  'mười': '10',
  'mười một': '11',
  'mười hai': '12'
};

/**
 * Item 7: Chuẩn hóa thuật ngữ Toán học lớp 4, phân số và đơn vị đo từ giọng nói tiếng Việt.
 * Sử dụng ranh giới từ Unicode (?<![\p{L}\p{N}])...(?![\p{L}\p{N}]) để xử lý chính xác tiếng Việt có dấu.
 */
function normalizeVietnameseMathTranscript(rawText: string): string {
  let out = String(rawText || '').trim();
  if (!out) return '';

  // 1. Chuyển phân số đọc bằng chữ (VD: "ba phần tư" -> "3/4", "hai phần năm" -> "2/5", "một phần hai" -> "1/2")
  const numWordAlternation = Object.keys(VIET_NUMBER_WORDS)
    .sort((a, b) => b.length - a.length)
    .join('|');
  const spokenFractionRe = new RegExp(
    `${U_START}(${numWordAlternation}|\\d{1,3})\\s+phần\\s+(${numWordAlternation}|\\d{1,3})${U_END}`,
    'giu'
  );
  out = out.replace(spokenFractionRe, (_, rawNum: string, rawDen: string) => {
    const n = VIET_NUMBER_WORDS[rawNum.toLowerCase()] ?? rawNum;
    const d = VIET_NUMBER_WORDS[rawDen.toLowerCase()] ?? rawDen;
    return `${n}/${d}`;
  });

  // 2. Đơn vị diện tích & độ đo
  const replacements: Array<[RegExp, string]> = [
    [new RegExp(`${U_START}ki[-\\s]?lô[-\\s]?mét\\s+vuông${U_END}`, 'giu'), 'km²'],
    [new RegExp(`${U_START}đề[-\\s]?xi[-\\s]?mét\\s+vuông${U_END}`, 'giu'), 'dm²'],
    [new RegExp(`${U_START}xăng[-\\s]?ti[-\\s]?mét\\s+vuông${U_END}`, 'giu'), 'cm²'],
    [new RegExp(`${U_START}mi[-\\s]?li[-\\s]?mét\\s+vuông${U_END}`, 'giu'), 'mm²'],
    [new RegExp(`${U_START}mét\\s+vuông${U_END}`, 'giu'), 'm²'],
    [new RegExp(`${U_START}ki[-\\s]?lô[-\\s]?gam${U_END}`, 'giu'), 'kg'],
    [new RegExp(`${U_START}học\\s+k[ìỳ]\\s+một${U_END}`, 'giu'), 'HK1'],
    [new RegExp(`${U_START}học\\s+k[ìỳ]\\s+hai${U_END}`, 'giu'), 'HK2'],
    [new RegExp(`${U_START}giữa\\s+k[ìỳ]\\s+một${U_END}`, 'giu'), 'Giữa HK1'],
    [new RegExp(`${U_START}cuối\\s+k[ìỳ]\\s+một${U_END}`, 'giu'), 'Cuối HK1'],
    [new RegExp(`${U_START}giữa\\s+k[ìỳ]\\s+hai${U_END}`, 'giu'), 'Giữa HK2'],
    [new RegExp(`${U_START}cuối\\s+k[ìỳ]\\s+hai${U_END}`, 'giu'), 'Cuối HK2'],
    [new RegExp(`${U_START}mức\\s+một${U_END}`, 'giu'), 'Mức 1'],
    [new RegExp(`${U_START}mức\\s+hai${U_END}`, 'giu'), 'Mức 2'],
    [new RegExp(`${U_START}mức\\s+ba${U_END}`, 'giu'), 'Mức 3'],
    [new RegExp(`${U_START}phần\\s+trăm${U_END}`, 'giu'), '%'],
    [/(\d+)\s+độ\b/giu, '$1°']
  ];

  for (const [regex, replacement] of replacements) {
    out = out.replace(regex, replacement);
  }

  return out.replace(/\s{2,}/g, ' ').trim();
}

export async function POST(req: Request) {
  try {
    const authCheck = await verifyFirebaseAuthHeaderAsync(req);
    if (!authCheck.authenticated) {
      return Response.json(
        { error: authCheck.authError || 'Yêu cầu đăng nhập để sử dụng trợ lý giọng nói.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      audioBase64?: string;
      mimeType?: string;
      fallbackTranscript?: string;
      contextHint?: string;
    };

    // Nếu client chỉ gửi transcript từ trình duyệt để chuẩn hóa thuật ngữ Toán 4
    if (!body.audioBase64 && body.fallbackTranscript) {
      return Response.json({
        ok: true,
        mode: 'browser_normalized',
        transcript: normalizeVietnameseMathTranscript(body.fallbackTranscript)
      });
    }

    if (!body.audioBase64) {
      return Response.json(
        { error: 'Không có dữ liệu âm thanh để nhận diện.' },
        { status: 400 }
      );
    }

    const client = await getGeminiClientForUser(authCheck);
    if (!client) {
      return Response.json(
        {
          ok: false,
          fallbackToBrowserSpeech: true,
          error:
            'Chưa kết nối Gemini API Key cá nhân. Hệ thống sẽ chuyển sang nhận diện giọng nói của trình duyệt.'
        },
        { status: 200 }
      );
    }

    const cleanBase64 = body.audioBase64.includes(',')
      ? body.audioBase64.split(',')[1]
      : body.audioBase64;
    const resolvedMime = body.mimeType || 'audio/webm';

    try {
      const response = await client.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: resolvedMime,
                  data: cleanBase64
                }
              },
              {
                text: `Hãy phiên âm chính xác đoạn giọng nói tiếng Việt này của giáo viên Toán lớp 4.
Quy tắc bắt buộc:
- Chỉ trả về đúng nội dung lời nói đã phiên âm, không thêm lời bình luận hay giải thích.
- Chuyển các phân số sang dạng a/b (ví dụ: "ba phần tư" -> "3/4"), chuyển đơn vị diện tích sang m², dm², cm², mm², chuyển số đo góc sang ký hiệu °, giữ nguyên các viết tắt như HK1, HK2, GK1, CK2, M1, M2, M3, TN, TL.
${body.contextHint ? `Ngữ cảnh hiện tại: ${body.contextHint}` : ''}`
              }
            ]
          }
        ]
      });

      const rawTranscript = String(response.text || '').trim();
      const normalized = normalizeVietnameseMathTranscript(rawTranscript);

      return Response.json({
        ok: true,
        mode: 'gemini_live_audio',
        transcript: normalized
      });
    } catch (err) {
      const msg = redactSecretsFromText(err instanceof Error ? err.message : String(err));
      console.warn('[POST /api/gemini/live] audio error:', msg);
      return Response.json(
        {
          ok: false,
          fallbackToBrowserSpeech: true,
          error:
            'Dịch vụ giọng nói Gemini đang tạm bận hoặc hết hạn mức. Hệ thống chuyển sang chế độ nhận diện trình duyệt.'
        },
        { status: 200 }
      );
    }
  } catch (err) {
    console.warn(
      '[POST /api/gemini/live]',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return Response.json(
      { error: 'Không thể xử lý yêu cầu giọng nói lúc này.' },
      { status: 500 }
    );
  }
}
