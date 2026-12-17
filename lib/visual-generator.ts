import { GoogleGenAI } from '@google/genai';
import { buildAutoSvgDiagramForQuestion } from '@/lib/curriculum-data';
import {
  classifyQuestionVisualNeed,
  sanitizeSvgMarkup,
  validateVisualAnswerLeakage,
  verifyDiagramDataAgainstQuestion
} from '@/lib/exam-rules';
import {
  AiClientCandidate,
  formatFriendlyGeminiErrorMessage,
  GEMINI_IMAGE_FALLBACK_MODELS,
  GEMINI_MODEL,
  generateGeminiContentWithModelFallback,
  isGeminiQuotaExhaustedError,
  isGeminiZeroQuotaError,
  isImageModelInCooldown,
  markImageModelExhausted
} from '@/lib/gemini-server';
import { QuestionItem, SvgDiagramSpec } from '@/lib/types';

export type { AiClientCandidate };

export interface GeneratedVisualResult {
  success: boolean;
  visualType?: 'svg' | 'image';
  imageSource?: 'verified_svg' | 'gemini_image';
  svgDiagram?: SvgDiagramSpec;
  imageUrl?: string;
  modelUsed?: string;
  keySourceUsed?: 'user_key' | 'server_key';
  visualAuditStatus?: 'verified' | 'needs_review' | 'failed';
  diagramVerification?: {
    isValid: boolean;
    issues: string[];
    checkedValues?: string[];
  };
  altText?: string;
  error?: string;
  canRetry?: boolean;
  canUseFreeSvgInstead?: boolean;
  internalReason?: string;
}

const IMAGE_MODEL_TIMEOUT_MS = 50_000;
const MAX_AI_IMAGE_ATTEMPTS = 3; // 1 lần đầu + tối đa 2 lần tự tạo lại nếu kiểm định ảnh không đạt
const ALLOWED_RASTER_MIME_REGEX = /^image\/(?:png|jpeg|jpg|webp)$/i;

export function isGeometryOrDiagramQuestion(text: string, topic?: string): boolean {
  const combined = `${text} ${topic || ''}`.toLowerCase();
  return /góc\s*(vuông|nhọn|tù|bẹt|có\s*số\s*đo)|số\s*đo\s*(?:của\s*)?góc|\b\d{2,3}\s*°|hình\s*(chữ\s*nhật|vuông|bình\s*hành|thoi|tam\s*giác|tròn|khối)|song\s*song|vuông\s*góc|đoạn\s*thẳng|sơ\s*đồ|biểu\s*đồ|bảng\s*số\s*liệu|phân\s*số\s*chỉ\s*phần\s*tô\s*màu|chu\s*vi|diện\s*tích/i.test(
    combined
  );
}

export async function raceWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function parseInlineImageDataUri(
  dataUri?: string
): { mimeType: string; data: string } | null {
  if (!dataUri) return null;
  const match = String(dataUri)
    .trim()
    .match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const data = match[2].replace(/\s+/g, '');
  if (!data || data.length < 32) return null;
  return { mimeType, data };
}

async function resolveInlineImageForEditing(
  imageUrl?: string
): Promise<{ mimeType: string; data: string } | null> {
  const direct = parseInlineImageDataUri(imageUrl);
  if (direct) return direct;
  const trimmed = String(imageUrl || '').trim();
  if (!trimmed.startsWith('https://')) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(trimmed, { signal: controller.signal });
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') || 'image/png').split(';')[0].trim();
      if (!ALLOWED_RASTER_MIME_REGEX.test(contentType)) return null;
      const arrBuf = await res.arrayBuffer();
      if (!arrBuf || arrBuf.byteLength < 64) return null;
      return {
        mimeType: contentType,
        data: Buffer.from(arrBuf).toString('base64')
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

/**
 * Xây dựng prompt giàu ngữ cảnh cho model tạo ảnh / chỉnh ảnh Gemini & Nano Banana:
 * - Bám sát ngữ cảnh thực tế, nhân vật, đồ vật, số lượng (nếu trực quan) trong câu hỏi.
 * - Phong cách sách giáo khoa Toán tiểu học Việt Nam hiện đại, sáng rõ, thân thiện.
 * - Tuyệt đối không chứa đáp án, phép giải, chữ rác hoặc số liệu sai lệch.
 */
export function buildEducationalImagePrompt(params: {
  question: QuestionItem;
  customAdjustment?: string;
  isEditMode?: boolean;
  extraCorrection?: string;
}): string {
  const { question, customAdjustment, isEditMode, extraCorrection } = params;
  const rawPrompt = String(question.content || '').trim();
  const topicText = question.topic || 'Toán thực tế lớp 4';
  const adjustmentText = String(customAdjustment || '').trim();

  if (isEditMode && adjustmentText) {
    return `You are editing an existing educational illustration for a Vietnamese Grade 4 primary school math problem.
Original math problem context: "${rawPrompt}" (Topic: ${topicText}).
TEACHER EDIT REQUEST (apply directly to the attached image while keeping its friendly primary-school textbook style consistent): "${adjustmentText}".
${extraCorrection ? `MANDATORY AUDIT FIX: ${extraCorrection}\n` : ''}CRITICAL RULES:
- Preserve the existing scene structure and apply the requested edit accurately and naturally.
- Bright, clear, modern 2D Vietnamese primary school textbook illustration style, age-appropriate for 9-10 year-old students.
- ABSOLUTELY NO answers, NO solutions, NO calculation formulas, NO gibberish text or unintended numbers.`;
  }

  const correctionLine = extraCorrection
    ? `\nMANDATORY QUALITY CORRECTION FROM AUDIT: ${extraCorrection}`
    : '';
  const teacherRequestLine = adjustmentText
    ? `\nTeacher illustration preference: ${adjustmentText}`
    : '';

  return `Create a bright, crisp, warm 2D flat/vector children's textbook illustration for a Vietnamese Grade 4 primary school math problem (students aged 9-10).
Math problem context to illustrate accurately: "${rawPrompt}"
Curriculum strand: ${topicText}.${teacherRequestLine}${correctionLine}

Visual & Pedagogical Guidelines:
1. Faithfully depict the authentic Vietnamese primary-school real-world setting from the problem (e.g., bookstore, school library, schoolyard, garden, classroom, market stall, farm, fruit basket, delivery vehicle, water tank, measuring scale/activity) with friendly, warm proportions.
2. Clean, uncluttered composition with a bright white or soft pastel background suitable for printing on A4 exam paper.
3. STRICT MATH SAFETY RULES:
   - ABSOLUTELY NO answer numbers, NO final solution, NO equations, NO hint arrows showing the result.
   - Do NOT invent extra numbers, random words, gibberish labels, or messy text overlays.
   - If objects are clearly countable in small groups matching the prompt, keep each item distinct and visually neat.`;
}

/**
 * Uses Gemini Vision (GEMINI_MODEL) to audit a generated raster illustration before insertion:
 * checks context match, objects/counts where applicable, zero leaked answers, zero distorted text/numbers, Grade-4 appropriateness.
 */
export async function verifyGeneratedImageWithAi(
  ai: GoogleGenAI,
  base64Data: string,
  mimeType: string,
  questionContent: string,
  topic?: string
): Promise<{
  passed: boolean;
  status: 'verified' | 'needs_review' | 'failed';
  issues: string[];
}> {
  try {
    const promptText = `Bạn là chuyên gia kiểm định hình ảnh giáo dục môn Toán lớp 4 (Việt Nam).
Hãy đối chiếu bức ảnh đính kèm với đề bài sau:
Đề bài: "${questionContent}"
Mạch kiến thức: "${topic || 'Toán lớp 4'}"

Trả về DUY NHẤT JSON hợp lệ:
{"passed": true/false, "issues": ["lý do cụ thể nếu không đạt"]}

Tiêu chí BẮT BUỘC:
1. Ảnh KHÔNG được lộ đáp án, kết quả phép tính, lời giải hoặc công thức giải.
2. Ảnh KHÔNG có chữ viết sai chính tả, ký tự rác (gibberish) hoặc con số sai lệch so với đề bài.
3. Ngữ cảnh, đồ vật, con vật/nhân vật phù hợp nội dung đề bài và thẩm mỹ học sinh lớp 4 (trong sáng, rõ nét).
4. Nếu bài toán có số lượng nhỏ mang tính trực quan trên hình, kiểm tra không bị sai lệch rõ rệt.
Chỉ đặt "passed": true khi ảnh đạt toàn bộ các tiêu chí trên.`;

    const res = await raceWithTimeout(
      generateGeminiContentWithModelFallback(ai, {
        model: GEMINI_MODEL,
        contents: {
          parts: [
            { inlineData: { mimeType, data: base64Data } },
            { text: promptText }
          ]
        },
        config: {
          responseMimeType: 'application/json'
        }
      }),
      15_000,
      'Hết thời gian kiểm định ảnh bằng AI.'
    );

    const raw = (res.text || '').trim();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return {
        passed: false,
        status: 'needs_review',
        issues: ['Phản hồi kiểm định ảnh không đúng định dạng JSON, cần giáo viên kiểm tra thủ công.']
      };
    }
    const parsed = JSON.parse(jsonMatch[0]) as { passed?: unknown; issues?: unknown };
    const issues = Array.isArray(parsed.issues)
      ? parsed.issues.map((i) => String(i)).filter(Boolean)
      : [];
    if (parsed.passed === true) {
      return { passed: true, status: 'verified', issues };
    }
    if (parsed.passed === false) {
      return {
        passed: false,
        status: 'failed',
        issues: issues.length > 0 ? issues : ['Ảnh chưa đạt kiểm định nội dung hoặc có dấu hiệu lộ dữ kiện.']
      };
    }
    return {
      passed: false,
      status: 'needs_review',
      issues: issues.length > 0 ? issues : ['Kết quả kiểm định ảnh chưa rõ ràng, cần giáo viên rà soát.']
    };
  } catch (err) {
    console.info('[verifyGeneratedImageWithAi] verification unavailable:', err);
    return {
      passed: false,
      status: 'needs_review',
      issues: ['Chưa thể hoàn tất kiểm định ảnh tự động (lỗi kết nối hoặc quá thời gian chờ).']
    };
  }
}

async function generateSvgDiagramPath(params: {
  ai: GoogleGenAI | null;
  question: QuestionItem;
  rawPrompt: string;
  customAdjustment?: string;
}): Promise<GeneratedVisualResult> {
  const { ai, question, rawPrompt, customAdjustment } = params;

  if (!customAdjustment) {
    const deterministicSvg = buildAutoSvgDiagramForQuestion(question, true);
    if (deterministicSvg && deterministicSvg.svgMarkup) {
      const cleanSvg = sanitizeSvgMarkup(deterministicSvg.svgMarkup);
      const verification = verifyDiagramDataAgainstQuestion(question, cleanSvg);
      const leakage = validateVisualAnswerLeakage(question, {
        svgMarkup: cleanSvg,
        altText: deterministicSvg.altText
      });
      if (verification.isValid && leakage.isSafe) {
        return {
          success: true,
          visualType: 'svg',
          imageSource: 'verified_svg',
          svgDiagram: {
            ...deterministicSvg,
            svgMarkup: cleanSvg,
            visualAuditStatus: 'verified',
            visualAuditIssues: []
          },
          diagramVerification: verification,
          altText:
            deterministicSvg.altText || `Sơ đồ toán học SVG cho Câu ${question.order}`
        };
      }
    }
  }

  if (ai) {
    try {
      const svgGenRes = await raceWithTimeout(
        generateGeminiContentWithModelFallback(ai, {
          model: GEMINI_MODEL,
          contents: `Hãy phân tích kỹ dữ kiện toán học của câu hỏi lớp 4 dưới đây và tạo mã nguồn SVG chuẩn xác (<svg xmlns="http://www.w3.org/2000/svg" width="380" height="175" viewBox="0 0 380 175">...</svg>):
Đề bài: "${rawPrompt}"
Mạch kiến thức: "${question.topic || 'Hình học và Đo lường'}"
${customAdjustment ? `Yêu cầu điều chỉnh của giáo viên: "${customAdjustment}"` : ''}

QUY TẮC BẮT BUỘC:
1. Chỉ trả về duy nhất khối mã <svg ...>...</svg>, không bọc trong markdown.
2. Hình vẽ phải khớp chính xác 100% với đối tượng, tính chất hình học (hình thoi 4 cạnh bằng nhau, hình bình hành cặp cạnh đối song song và bằng nhau, hình vuông 4 cạnh bằng nhau), số lượng cột biểu đồ và các số liệu cho sẵn trong đề bài.
3. TUYỆT ĐỐI KHÔNG ghi sẵn đáp án, không ghi công thức giải, không làm lộ kết quả cần tìm (dùng dấu "?" cho đại lượng học sinh phải tính).`
        }),
        14_000,
        'Hết thời gian chờ khi sinh sơ đồ SVG bằng AI.'
      );
      const rawText = (svgGenRes.text || '').trim();
      const svgMatch = rawText.match(/<svg[\s\S]*?<\/svg>/i);
      if (svgMatch) {
        const cleanSvg = sanitizeSvgMarkup(svgMatch[0]);
        const verification = verifyDiagramDataAgainstQuestion(question, cleanSvg);
        const leakage = validateVisualAnswerLeakage(question, { svgMarkup: cleanSvg });
        if (verification.isValid && leakage.isSafe) {
          return {
            success: true,
            visualType: 'svg',
            imageSource: 'verified_svg',
            svgDiagram: {
              category: /biểu\s*đồ/i.test(rawPrompt)
                ? 'bar_chart'
                : /tổng.*hiệu|sơ\s*đồ\s*đoạn/i.test(rawPrompt)
                  ? 'bar_model'
                  : 'geometry',
              caption: `Sơ đồ toán học SVG cho Câu ${question.order}`,
              altText: `Sơ đồ toán học SVG cho Câu ${question.order}`,
              svgMarkup: cleanSvg,
              visualAuditStatus: 'verified',
              visualAuditIssues: []
            },
            diagramVerification: verification,
            altText: `Sơ đồ toán học SVG cho Câu ${question.order}`
          };
        }
      }
    } catch (svgAiErr) {
      const reasonMsg =
        svgAiErr instanceof Error ? svgAiErr.message : String(svgAiErr || 'AI SVG unavailable');
      console.info(
        `[generateSvgDiagramPath] using deterministic SVG builder (${reasonMsg.replace(/^Error:\s*/i, '')})`
      );
    }
  }

  const fallbackDeterministic = buildAutoSvgDiagramForQuestion(question, true);
  if (fallbackDeterministic && fallbackDeterministic.svgMarkup) {
    const cleanSvg = sanitizeSvgMarkup(fallbackDeterministic.svgMarkup);
    const verification = verifyDiagramDataAgainstQuestion(question, cleanSvg);
    const leakage = validateVisualAnswerLeakage(question, {
      svgMarkup: cleanSvg,
      altText: fallbackDeterministic.altText
    });
    if (verification.isValid && leakage.isSafe) {
      return {
        success: true,
        visualType: 'svg',
        imageSource: 'verified_svg',
        svgDiagram: {
          ...fallbackDeterministic,
          svgMarkup: cleanSvg,
          visualAuditStatus: 'verified',
          visualAuditIssues: []
        },
        diagramVerification: verification,
        altText:
          fallbackDeterministic.altText || `Sơ đồ toán học SVG cho Câu ${question.order}`
      };
    }
  }

  return {
    success: false,
    error:
      'Chưa thể tạo sơ đồ toán học SVG đạt kiểm định cho câu hỏi này. Thầy/Cô vui lòng bổ sung thông số hình học rõ ràng hơn.',
    canRetry: true
  };
}

export async function generateVerifiedVisualForQuestion(params: {
  ai: GoogleGenAI | null;
  aiClients?: AiClientCandidate[];
  question: QuestionItem;
  visualMode?: 'auto' | 'ai_image' | 'svg_diagram';
  customAdjustment?: string;
  currentImageUrl?: string;
}): Promise<GeneratedVisualResult> {
  const {
    ai,
    aiClients,
    question,
    visualMode = 'auto',
    customAdjustment,
    currentImageUrl
  } = params;

  const rawPrompt = String(question.content || '').trim();
  if (!rawPrompt) {
    return {
      success: false,
      error: 'Chưa có mô tả hoặc nội dung câu hỏi để tạo hình minh họa.'
    };
  }

  const rawPool: AiClientCandidate[] =
    aiClients && aiClients.length > 0
      ? aiClients
      : ai
        ? [{ ai, client: ai, source: 'user_key', clientId: 'user_key:direct' }]
        : [];
  const clientPool = rawPool
    .map((c, idx) => ({
      ...c,
      ai: c.ai || c.client!,
      clientId: c.clientId || `${c.source}:${idx}`
    }))
    .filter((c) => Boolean(c.ai));

  const visualNeed = classifyQuestionVisualNeed(question);

  // Tách bạch hoàn toàn hai luồng:
  // - visualMode === 'svg_diagram' HOẶC (visualMode === 'auto' && visualNeed === 'exact_math_diagram') -> Sơ đồ SVG chuẩn xác.
  // - visualMode === 'ai_image' HOẶC (visualMode === 'auto' && visualNeed !== 'exact_math_diagram') -> Ảnh minh họa thật từ Gemini/Nano Banana.
  const shouldUseSvgDiagram =
    visualMode === 'svg_diagram' ||
    (visualMode === 'auto' && visualNeed === 'exact_math_diagram');

  if (shouldUseSvgDiagram) {
    return generateSvgDiagramPath({
      ai: clientPool[0]?.ai || ai,
      question,
      rawPrompt,
      customAdjustment
    });
  }

  // Real Gemini / Nano Banana AI Illustration Generation / Editing Path
  if (clientPool.length === 0) {
    return {
      success: false,
      error:
        'Chưa có khóa Gemini API hợp lệ để gọi mô hình tạo ảnh AI. Thầy/Cô vui lòng kiểm tra lại kết nối Gemini hoặc chọn "Tạo sơ đồ toán học".',
      canUseFreeSvgInstead: false,
      canRetry: true,
      internalReason: 'NO_GEMINI_IMAGE_CLIENT'
    };
  }

  const parsedCurrentImg = customAdjustment
    ? await resolveInlineImageForEditing(currentImageUrl)
    : null;
  const isEditMode = Boolean(parsedCurrentImg && customAdjustment);

  const imageModelsToTry = Array.from(new Set(GEMINI_IMAGE_FALLBACK_MODELS));
  const exhaustedPairs = new Set<string>();
  let lastError: unknown = null;
  let lastAuditFeedback: string | undefined;
  let sawQuotaFailure = false;

  for (let attempt = 0; attempt < MAX_AI_IMAGE_ATTEMPTS; attempt++) {
    const correctionNote =
      attempt === 0
        ? undefined
        : lastAuditFeedback ||
          'Ensure ZERO answer numbers, ZERO solution equations, crisp Grade-4 objects matching problem quantities cleanly.';
    lastAuditFeedback = undefined;

    const promptText = buildEducationalImagePrompt({
      question,
      customAdjustment,
      isEditMode,
      extraCorrection: correctionNote
    });

    let triedAnyPairThisAttempt = false;

    for (const candidateClient of clientPool) {
      const clientId = candidateClient.clientId || candidateClient.source;
      for (const modelName of imageModelsToTry) {
        const pairKey = `${clientId}::${modelName}`;
        if (exhaustedPairs.has(pairKey) || isImageModelInCooldown(clientId, modelName)) {
          continue;
        }
        triedAnyPairThisAttempt = true;

        for (const includeImageSize of [true, false]) {
          try {
            const requestParts: Array<
              { text: string } | { inlineData: { mimeType: string; data: string } }
            > = [];
            if (isEditMode && parsedCurrentImg) {
              requestParts.push({ inlineData: parsedCurrentImg });
            }
            requestParts.push({ text: promptText });

            const imgResp = await raceWithTimeout(
              candidateClient.ai.models.generateContent({
                model: modelName,
                contents: { parts: requestParts },
                config: {
                  responseModalities: ['IMAGE'],
                  imageConfig: includeImageSize
                    ? { aspectRatio: '4:3', imageSize: '1K' }
                    : { aspectRatio: '4:3' }
                }
              }),
              IMAGE_MODEL_TIMEOUT_MS,
              `Hết thời gian chờ khi gọi mô hình tạo ảnh ${modelName}.`
            );

            const parts = imgResp.candidates?.[0]?.content?.parts || [];
            let foundRasterInResponse = false;

            for (const part of parts) {
              if (part.thought) continue;
              const inlineMime = String(part.inlineData?.mimeType || 'image/png').toLowerCase();
              const inlineB64 = part.inlineData?.data;
              if (
                inlineB64 &&
                inlineB64.length >= 128 &&
                ALLOWED_RASTER_MIME_REGEX.test(inlineMime)
              ) {
                foundRasterInResponse = true;
                const audit = await verifyGeneratedImageWithAi(
                  candidateClient.ai,
                  inlineB64,
                  inlineMime,
                  rawPrompt,
                  question.topic
                );
                const leakageCheck = validateVisualAnswerLeakage(question, {
                  imageUrl: `data:${inlineMime};base64,${inlineB64}`,
                  auditIssues: audit.issues
                });
                if (audit.status === 'failed' || leakageCheck.hasLeakage) {
                  lastAuditFeedback =
                    leakageCheck.reasons[0] ||
                    audit.issues[0] ||
                    'Ảnh chứa dữ kiện chưa khớp hoặc làm lộ kết quả; cần vẽ lại sạch hơn.';
                  lastError = new Error(lastAuditFeedback);
                  console.info(
                    `[visual-generator] Audit rejected on attempt ${attempt + 1}/${MAX_AI_IMAGE_ATTEMPTS} (${modelName}): ${lastAuditFeedback}`
                  );
                  break;
                }

                const normalizedMime = inlineMime === 'image/jpg' ? 'image/jpeg' : inlineMime;
                const dataUri = `data:${normalizedMime};base64,${inlineB64}`;
                const isStrictlyVerified = audit.passed && audit.status === 'verified';
                return {
                  success: true,
                  visualType: 'image',
                  imageSource: 'gemini_image',
                  imageUrl: dataUri,
                  modelUsed: modelName,
                  keySourceUsed: candidateClient.source,
                  visualAuditStatus: isStrictlyVerified ? 'verified' : 'needs_review',
                  diagramVerification: {
                    isValid: isStrictlyVerified,
                    issues: audit.issues,
                    checkedValues: isStrictlyVerified
                      ? [
                          isEditMode
                            ? 'Đã chỉnh sửa ảnh trực tiếp bằng Gemini AI và kiểm định an toàn dữ kiện'
                            : 'Đã tạo ảnh bằng Gemini AI và kiểm định không lộ đáp án'
                        ]
                      : []
                  },
                  altText: `Ảnh minh họa AI cho Câu ${question.order}`
                };
              }
            }

            // Nếu đã nhận được ảnh từ model này nhưng fail audit, không lặp lại variant `includeImageSize: false` cùng prompt
            if (foundRasterInResponse) {
              break;
            }
            // Nếu model trả phản hồi thành công nhưng KHÔNG có ảnh raster, không được coi là thành công -> thử model/client tiếp theo
            lastError = new Error('Mô hình AI chưa trả về dữ liệu hình ảnh hợp lệ.');
            exhaustedPairs.add(pairKey);
            break;
          } catch (imgErr: unknown) {
            lastError = imgErr;
            const errMsg = (imgErr instanceof Error ? imgErr.message : String(imgErr)).toLowerCase();

            // 429 RESOURCE_EXHAUSTED (đặc biệt limit: 0): đánh dấu cạn hạn mức ngay, tuyệt đối KHÔNG retry cùng (client, model)
            if (isGeminiQuotaExhaustedError(imgErr)) {
              sawQuotaFailure = true;
              exhaustedPairs.add(pairKey);
              markImageModelExhausted(clientId, modelName, isGeminiZeroQuotaError(imgErr));
              break;
            }

            // Lỗi quyền / key / model không tồn tại: chuyển ngay sang (client, model) tiếp theo
            const isPermanentPairFailure =
              errMsg.includes('api_key_invalid') ||
              errMsg.includes('api key not valid') ||
              errMsg.includes('permission_denied') ||
              errMsg.includes('not found') ||
              errMsg.includes('not supported') ||
              errMsg.includes('401') ||
              errMsg.includes('403') ||
              errMsg.includes('404');
            if (isPermanentPairFailure) {
              exhaustedPairs.add(pairKey);
              break;
            }

            // Chỉ thử bỏ `imageSize` nếu model báo lỗi tham số imageSize
            const isImageSizeError =
              includeImageSize &&
              (errMsg.includes('imagesize') ||
                errMsg.includes('image_size') ||
                errMsg.includes('invalid_argument') ||
                errMsg.includes('invalid argument'));
            if (!isImageSizeError) {
              break;
            }
          }
        }
        if (lastAuditFeedback) {
          break;
        }
      }
      if (lastAuditFeedback) {
        break;
      }
    }

    // Nếu không còn cặp (client, model) nào khả dụng (đều đã 429/cooldown/lỗi cứng), dừng vòng retry ngay
    if (!triedAnyPairThisAttempt || (!lastAuditFeedback && exhaustedPairs.size >= clientPool.length * imageModelsToTry.length)) {
      break;
    }
  }

  return {
    success: false,
    error: lastError
      ? formatFriendlyGeminiErrorMessage(lastError)
      : 'Chưa thể tạo ảnh minh họa AI đạt kiểm định lúc này. Thầy/Cô có thể bấm "Thử lại" hoặc chọn "Tạo sơ đồ toán học".',
    canUseFreeSvgInstead: visualNeed !== 'none',
    canRetry: !sawQuotaFailure,
    internalReason: sawQuotaFailure ? 'GEMINI_IMAGE_QUOTA_EXCEEDED' : 'GEMINI_IMAGE_GENERATION_FAILED'
  };
}
