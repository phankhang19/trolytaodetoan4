import { Type } from '@google/genai';
import {
  getGeminiClientForUser,
  GEMINI_MODEL,
  generateGeminiContentWithModelFallback,
  verifyFirebaseAuthHeaderAsync,
  buildGeminiErrorResponse
} from '@/lib/gemini-server';
import { SYSTEM_PROMPT_MASCOS_AI } from '@/lib/curriculum-data';
import { ExtractedImageProblem } from '@/lib/types';

const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BASE64_LENGTH = 11_500_000; // ~8MB binary

export async function POST(req: Request) {
  try {
    const authInfo = await verifyFirebaseAuthHeaderAsync(req);
    if (!authInfo.authenticated) {
      return Response.json(
        { error: authInfo.authError || 'Phiên làm việc không hợp lệ.' },
        { status: 401 }
      );
    }
    const body = await req.json();
    const { base64Image, imageBase64, mimeType, promptText, customPrompt } = body;

    const rawImage = typeof base64Image === 'string' && base64Image.trim()
      ? base64Image.trim()
      : typeof imageBase64 === 'string' && imageBase64.trim()
        ? imageBase64.trim()
        : '';

    if (!rawImage) {
      return Response.json(
        { error: 'Chưa có dữ liệu ảnh hợp lệ để phân tích.' },
        { status: 400 }
      );
    }

    let detectedMime = mimeType || 'image/jpeg';
    const dataUrlMatch = rawImage.match(/^data:([^;]+);base64,(.+)$/i);
    const cleanBase64 = dataUrlMatch ? dataUrlMatch[2].trim() : rawImage;
    if (dataUrlMatch && dataUrlMatch[1]) {
      detectedMime = dataUrlMatch[1].toLowerCase();
    }

    const effectiveMime = detectedMime || 'image/jpeg';
    if (!ALLOWED_MIMES.includes(effectiveMime)) {
      return Response.json(
        {
          error:
            'Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh định dạng JPG, PNG hoặc WEBP.'
        },
        { status: 400 }
      );
    }

    if (cleanBase64.length > MAX_BASE64_LENGTH) {
      return Response.json(
        {
          error:
            'Dung lượng ảnh vượt quá giới hạn 8MB. Vui lòng chọn ảnh nhỏ hơn hoặc cắt gọn vùng bài toán.'
        },
        { status: 400 }
      );
    }

    const ai = await getGeminiClientForUser(authInfo);
    if (!ai) {
      return Response.json(
        {
          error:
            'Chưa có kết nối Gemini API Key cá nhân hợp lệ. Thầy/Cô vui lòng kiểm tra API Key trong mục Cài đặt rồi thử lại.',
          canRetry: true
        },
        { status: 503 }
      );
    }

    const imagePart = {
      inlineData: {
        mimeType: effectiveMime,
        data: cleanBase64
      }
    };

    const effectivePrompt = promptText || customPrompt || 'Trích xuất đề bài, lời giải chi tiết và gợi ý phân loại bài học theo Chương trình Toán 4 GDPT 2018';

    const textPart = {
      text: `
Hãy nhận diện (OCR) và phân tích bài toán lớp 4 trong hình ảnh đính kèm.
Yêu cầu của giáo viên: "${effectivePrompt}".

QUY TẮC BẮT BUỘC:
1. Tách riêng hoàn toàn:
   - problemStem: Nguyên văn câu hỏi / đề bài dành cho học sinh (KHÔNG lẫn lời giải hay nhận xét vào đây).
   - pedagogicalNotes: Nhận xét sư phạm, mức độ phù hợp với chương trình Toán 4.
   - solutionSteps: Mảng các bước giải chi tiết.
   - finalAnswer: Đáp số cuối cùng.
   - suggestedTopic: Một trong 3 mạch ("Số và phép tính", "Hình học và Đo lường", "Một số yếu tố Thống kê và Xác suất").
   - suggestedLessonId: Số thứ tự bài học từ 1 đến 73 trong chương trình Toán 4.
   - suggestedLevel: Mức độ 1, 2 hoặc 3 theo Thông tư 27.
   - suggestedType: "mcq" hoặc "essay".
2. Nếu ảnh bị mờ, mất góc, không đọc được chữ hoặc không chứa bài toán, phải đặt isUnreadable = true và ghi rõ phần không đọc được trong unreadableReason, TUYỆT ĐỐI KHÔNG tự suy đoán hay tự điền đề bài bị thiếu.
`
    };

    const response = await generateGeminiContentWithModelFallback(ai, {
      model: GEMINI_MODEL,
      contents: { parts: [imagePart, textPart] },
      config: {
        systemInstruction: SYSTEM_PROMPT_MASCOS_AI,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            problemStem: { type: Type.STRING },
            pedagogicalNotes: { type: Type.STRING },
            solutionSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
            finalAnswer: { type: Type.STRING },
            unit: { type: Type.STRING },
            suggestedTopic: {
              type: Type.STRING,
              enum: [
                'Số và phép tính',
                'Hình học và Đo lường',
                'Một số yếu tố Thống kê và Xác suất'
              ]
            },
            suggestedLessonId: { type: Type.INTEGER },
            suggestedLevel: { type: Type.INTEGER },
            suggestedType: { type: Type.STRING, enum: ['mcq', 'essay'] },
            suggestedScore: { type: Type.NUMBER },
            isUnreadable: { type: Type.BOOLEAN },
            unreadableReason: { type: Type.STRING }
          },
          required: [
            'problemStem',
            'pedagogicalNotes',
            'solutionSteps',
            'finalAnswer',
            'suggestedTopic',
            'suggestedLessonId',
            'suggestedLevel',
            'suggestedType',
            'suggestedScore',
            'isUnreadable'
          ]
        }
      }
    });

    const parsed = JSON.parse(response.text || '{}') as ExtractedImageProblem;
    if (parsed.isUnreadable || !parsed.problemStem?.trim()) {
      return Response.json(
        {
          error:
            parsed.unreadableReason ||
            'Hình ảnh không rõ chữ hoặc bị khuất dữ kiện. Hệ thống không tự động suy đoán nội dung thiếu; Thầy/Cô vui lòng chụp lại rõ nét hơn.',
          isUnreadable: true,
          canRetry: true
        },
        { status: 422 }
      );
    }

    return Response.json({
      extracted: {
        problemStem: parsed.problemStem.trim(),
        pedagogicalNotes: parsed.pedagogicalNotes || 'Phù hợp chương trình Toán lớp 4 (GDPT 2018).',
        solutionSteps: Array.isArray(parsed.solutionSteps) ? parsed.solutionSteps : [],
        finalAnswer: parsed.finalAnswer || '',
        unit: parsed.unit || '',
        suggestedTopic: parsed.suggestedTopic || 'Số và phép tính',
        suggestedLessonId: Math.max(1, Math.min(73, Number(parsed.suggestedLessonId) || 1)),
        suggestedLevel: ([1, 2, 3].includes(Number(parsed.suggestedLevel))
          ? Number(parsed.suggestedLevel)
          : 2) as 1 | 2 | 3,
        suggestedType: parsed.suggestedType === 'mcq' ? 'mcq' : 'essay',
        suggestedScore: Number(parsed.suggestedScore) || 1.0,
        isUnreadable: false
      } satisfies ExtractedImageProblem
    });
  } catch (error: unknown) {
    return buildGeminiErrorResponse(error, {
      canRetry: true
    });
  }
}
