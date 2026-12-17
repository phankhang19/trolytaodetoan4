import {
  generateInitialMatrixDraft,
  parseTeacherScopeConstraint,
  GRADE_4_LESSONS
} from '@/lib/curriculum-data';
import { parseExcelBufferToStructuredData } from '@/lib/excel-question-bank';
import {
  encodeParsedFileToRequestText,
  extractDocxTablesOnly,
  extractDocxTextWithFallback,
  normalizeExtractedText,
  ParsedUploadDocType
} from '@/lib/file-parser';
import {
  detectNumberingDiagnostics,
  parseMatrixDocument,
  parseQuestionBankDocument,
  parseSpecificationDocument
} from '@/lib/import-parsers';
import { getGeminiClientForUser, redactSecretsFromText } from '@/lib/gemini-server';
import { verifyBankAccess } from '@/lib/guest-bank-server';
import type { AttachmentUploadKind, ImportConfidenceLevel } from '@/lib/types';

function mapToClientDetectedType(
  internalType:
    | 'matrix'
    | 'specification'
    | 'teaching_plan'
    | 'exam_text'
    | 'question_bank'
    | 'unknown',
  isExcel: boolean,
  hasQuestionBankItems: boolean,
  uploadKind?: AttachmentUploadKind
): ParsedUploadDocType {
  if (uploadKind === 'matrix' || internalType === 'matrix') return 'matrix';
  if (uploadKind === 'specification' || internalType === 'specification') return 'specification';
  if (isExcel && hasQuestionBankItems) return 'question_bank_excel';
  if (internalType === 'teaching_plan') return 'teaching_plan';
  if (internalType === 'exam_text') return 'exam_document';
  if (internalType === 'question_bank' && isExcel) return 'question_bank_excel';
  return 'general_reference';
}

function analyzeExtractedTextContent(
  rawText: string,
  uploadKind?: AttachmentUploadKind
): {
  detectedDocType:
    | 'matrix'
    | 'specification'
    | 'teaching_plan'
    | 'exam_text'
    | 'question_bank'
    | 'unknown';
  startLessonId?: number;
  endLessonId?: number;
  learningScopeText?: string;
  extractedTopics: string[];
  questionCountEstimate: number;
} {
  const clean = rawText.trim();
  if (!clean) {
    return {
      detectedDocType:
        uploadKind === 'matrix'
          ? 'matrix'
          : uploadKind === 'specification'
            ? 'specification'
            : 'unknown',
      extractedTopics: [],
      questionCountEstimate: 0
    };
  }

  const questionMatches = clean.match(/(?:^|\n)\s*(?:câu|bài)\s*\d+[\.\:\)]/gi) || [];
  const detectedDocType:
    | 'matrix'
    | 'specification'
    | 'teaching_plan'
    | 'exam_text'
    | 'question_bank'
    | 'unknown' =
    uploadKind === 'matrix'
      ? 'matrix'
      : uploadKind === 'specification'
        ? 'specification'
        : uploadKind === 'question_bank'
          ? 'question_bank'
          : /bảng\s*đặc\s*tả|đặc\s*tả\s*đề/i.test(clean)
            ? 'specification'
            : /ma\s*trận\s*đề|mạch\s*kiến\s*thức.*mức/i.test(clean)
              ? 'matrix'
              : questionMatches.length >= 1
                ? 'question_bank'
                : 'unknown';

  const lessonNums: number[] = [];
  const matches = clean.matchAll(/bài\s*(\d{1,2})\b/gi);
  for (const m of matches) {
    const id = parseInt(m[1], 10);
    if (id >= 1 && id <= 73) {
      lessonNums.push(id);
    }
  }

  const lower = clean.toLowerCase();
  const matchedLessons = GRADE_4_LESSONS.filter((l) => {
    const titleLower = l.title.toLowerCase();
    return titleLower.length > 6 && lower.includes(titleLower);
  });
  for (const ml of matchedLessons) {
    lessonNums.push(ml.id);
  }

  const extractedTopics = Array.from(
    new Set(matchedLessons.map((l) => `Bài ${l.id}: ${l.title}`).slice(0, 8))
  );

  const parsedConstraint = parseTeacherScopeConstraint(clean, 1);
  if (parsedConstraint.wasConstrained) {
    return {
      detectedDocType,
      startLessonId: parsedConstraint.startLessonId,
      endLessonId: parsedConstraint.endLessonId,
      learningScopeText: parsedConstraint.learningScopeText,
      extractedTopics,
      questionCountEstimate: questionMatches.length
    };
  }

  if (lessonNums.length > 0) {
    const minL = Math.max(1, Math.min(...lessonNums));
    const maxL = Math.min(73, Math.max(...lessonNums));
    const startObj = GRADE_4_LESSONS.find((l) => l.id === minL);
    const endObj = GRADE_4_LESSONS.find((l) => l.id === maxL);
    return {
      detectedDocType,
      startLessonId: minL,
      endLessonId: maxL,
      learningScopeText: `Từ Bài ${minL} (${startObj?.title || ''}) đến Bài ${maxL} (${endObj?.title || ''})`,
      extractedTopics,
      questionCountEstimate: questionMatches.length
    };
  }

  return {
    detectedDocType,
    extractedTopics,
    questionCountEstimate: questionMatches.length
  };
}

function buildStructuredParseExtras(
  rawText: string,
  fileName: string,
  uploadKind?: AttachmentUploadKind,
  detectedDocType?: string,
  structuredTables?: string[][][]
) {
  const effectiveKind: AttachmentUploadKind | undefined =
    uploadKind ||
    (detectedDocType === 'matrix'
      ? 'matrix'
      : detectedDocType === 'specification'
        ? 'specification'
        : detectedDocType === 'question_bank' || detectedDocType === 'exam_text'
          ? 'question_bank'
          : undefined);

  if (effectiveKind === 'matrix') {
    const parsedMatrix = parseMatrixDocument(rawText, fileName, structuredTables);
    return {
      extractedMatrixRows: parsedMatrix.rows,
      confidenceSummary: parsedMatrix.confidenceSummary,
      validationErrors: parsedMatrix.validationErrors,
      detectedExamSummary: parsedMatrix.detectedSummary,
      unreadableWarning: parsedMatrix.unreadableWarning
    };
  }

  if (effectiveKind === 'specification') {
    const parsedSpec = parseSpecificationDocument(rawText, fileName, structuredTables);
    return {
      extractedSlots: parsedSpec.slots,
      extractedMatrixRows: parsedSpec.rows,
      confidenceSummary: parsedSpec.confidenceSummary,
      validationErrors: parsedSpec.validationErrors,
      detectedExamSummary: parsedSpec.detectedSummary,
      unreadableWarning: parsedSpec.unreadableWarning
    };
  }

  if (effectiveKind === 'question_bank') {
    const parsedBank = parseQuestionBankDocument(rawText, fileName);
    return {
      questionBankItems: parsedBank.questionBankItems,
      numberingDiagnostics: parsedBank.numberingDiagnostics,
      confidenceSummary: parsedBank.confidenceSummary,
      detectedExamSummary: parsedBank.detectedSummary,
      unreadableWarning: parsedBank.unreadableWarning
    };
  }

  const diagnostics = detectNumberingDiagnostics(rawText);
  return {
    numberingDiagnostics: diagnostics.observedNumbers.length > 0 ? diagnostics : undefined,
    unreadableWarning: diagnostics.warnings.length > 0 ? diagnostics.warnings.join(' ') : undefined
  };
}

function getAllowedExtensionsError(
  fileName: string,
  uploadKind?: AttachmentUploadKind
): string | null {
  const lower = fileName.toLowerCase();
  const isSpreadsheet = lower.endsWith('.xlsx') || lower.endsWith('.xls');
  const isCsv = lower.endsWith('.csv');
  const isDocx = lower.endsWith('.docx');
  const isPdf = lower.endsWith('.pdf');
  const isPptx = lower.endsWith('.pptx');
  const isImage =
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp');

  if (uploadKind === 'reference_doc') {
    if (!isPdf && !isDocx && !isSpreadsheet && !isPptx && !isImage) {
      return `Mục "Tài liệu tham khảo" hỗ trợ PDF (.pdf), Word (.docx), Excel (.xlsx, .xls), PowerPoint (.pptx) và ảnh (.png, .jpg, .webp). Tệp "${fileName}" chưa được hỗ trợ.`;
    }
    return null;
  }

  if (uploadKind === 'question_bank') {
    if (!isSpreadsheet && !isCsv) {
      return `Mục "Đính kèm ngân hàng câu hỏi" chỉ hỗ trợ tệp Excel (.xlsx, .xls) hoặc CSV (.csv) theo bảng mẫu. Tệp "${fileName}" không đúng định dạng.`;
    }
    return null;
  }

  if (uploadKind === 'matrix') {
    if (!isSpreadsheet && !isDocx) {
      return `Mục "Đính kèm ma trận" chỉ hỗ trợ tệp Excel (.xlsx, .xls) hoặc Word có bảng (.docx). Không hỗ trợ PDF, ảnh, TXT hoặc tệp .doc cũ.`;
    }
    return null;
  }

  if (uploadKind === 'specification') {
    if (!isSpreadsheet && !isDocx) {
      return `Mục "Đính kèm bảng đặc tả" chỉ hỗ trợ tệp Excel (.xlsx, .xls) hoặc Word có bảng (.docx). Không hỗ trợ PDF, ảnh, TXT hoặc tệp .doc cũ.`;
    }
    return null;
  }

  if (!isSpreadsheet && !isCsv && !isDocx) {
    return `Hệ thống chỉ hỗ trợ đính kèm tệp có cấu trúc bảng: Excel (.xlsx, .xls), CSV (.csv cho ngân hàng câu hỏi) hoặc Word bảng (.docx cho ma trận/bảng đặc tả). Để tải PDF/ảnh/PPTX, hãy chọn mục "Tài liệu tham khảo".`;
  }
  return null;
}

export async function POST(req: Request) {
  try {
    const authCheck = await verifyBankAccess(req);
    if (!authCheck.authenticated) {
      return Response.json(
        { error: authCheck.authError || 'Yêu cầu xác thực tài khoản giáo viên.', isReadable: false },
        { status: 401 }
      );
    }

    let body: {
      fileName?: string;
      mimeType?: string;
      base64Data?: string;
      rawText?: string;
      uploadKind?: AttachmentUploadKind;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return Response.json(
        { error: 'Dữ liệu gửi lên máy chủ không đúng định dạng JSON.', isReadable: false },
        { status: 400 }
      );
    }

    const {
      fileName = '',
      base64Data = '',
      uploadKind
    } = body;

    if (!fileName.trim()) {
      return Response.json(
        { error: 'Thiếu tên tệp đính kèm.', isReadable: false },
        { status: 400 }
      );
    }

    const formatError = getAllowedExtensionsError(fileName, uploadKind);
    if (formatError) {
      return Response.json(
        { error: formatError, isReadable: false },
        { status: 400 }
      );
    }

    const lowerName = fileName.toLowerCase();
    // Guest uploads are processed locally by deterministic parsers only.
    // AI vision/PDF processing still requires a connected Google account.
    if (authCheck.isGuest && /\.(?:pdf|png|jpe?g|webp)$/i.test(lowerName)) {
      return Response.json({error:'Phân tích PDF hoặc ảnh bằng AI cần đăng nhập Google. Thầy/Cô vẫn có thể nhập bảng Excel/Word không cần đăng nhập.',loginRequired:true,isReadable:false},{status:403});
    }
    if ((base64Data?.length||0) > 14_500_000) return Response.json({error:'Tệp đính kèm vượt 10 MB.',isReadable:false},{status:413});
    const isExcelOrCsv =
      lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls') || lowerName.endsWith('.csv');
    const isDocx = lowerName.endsWith('.docx');

    const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const fileBuffer = cleanBase64 ? Buffer.from(cleanBase64, 'base64') : null;

    if (!fileBuffer || fileBuffer.length === 0) {
      return Response.json(
        {
          error: `Tệp "${fileName}" bị rỗng hoặc không truyền được dữ liệu lên máy chủ.`,
          isReadable: false
        },
        { status: 422 }
      );
    }

    // 0. Item 8: Tài liệu tham khảo (PDF, DOCX, XLSX, PPTX, Image) -> chỉ đề xuất không ghi đè, bắt buộc giáo viên xác nhận
    if (uploadKind === 'reference_doc') {
      let refText = '';
      const notes: string[] = [
        'Tài liệu tham khảo chỉ dùng để gợi ý phạm vi kiến thức và ma trận dự kiến, KHÔNG tự ghi đè cấu hình hay ma trận giáo viên đã xác nhận.'
      ];
      const isPdf = lowerName.endsWith('.pdf');
      const isPptx = lowerName.endsWith('.pptx');
      const isImg =
        lowerName.endsWith('.png') ||
        lowerName.endsWith('.jpg') ||
        lowerName.endsWith('.jpeg') ||
        lowerName.endsWith('.webp');

      if (isExcelOrCsv) {
        const excelRes = parseExcelBufferToStructuredData(fileBuffer, fileName);
        refText = normalizeExtractedText(excelRes.rawText || '');
      } else if (isDocx) {
        refText = normalizeExtractedText((await extractDocxTextWithFallback(fileBuffer)) || '');
      } else if (isPptx) {
        // Đọc text từ các slide XML trong tệp PPTX (định dạng ZIP)
        const JSZip = (await import('jszip')).default;
        const zip = await JSZip.loadAsync(fileBuffer);
        const slideNames = Object.keys(zip.files)
          .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const slideTexts: string[] = [];
        for (const slideName of slideNames) {
          const xml = await zip.files[slideName].async('string');
          const cleaned = xml
            .replace(/<a:p\b[^>]*>/g, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (cleaned) slideTexts.push(cleaned);
        }
        refText = normalizeExtractedText(slideTexts.join('\n'));
      } else if (isPdf || isImg) {
        // Dùng Gemini Vision/Document nếu giáo viên đã kết nối API Key
        const userClient = await getGeminiClientForUser(authCheck);
        if (userClient) {
          try {
            const resolvedMime =
              body.mimeType ||
              (isPdf
                ? 'application/pdf'
                : lowerName.endsWith('.png')
                  ? 'image/png'
                  : lowerName.endsWith('.webp')
                    ? 'image/webp'
                    : 'image/jpeg');
            const resp = await userClient.models.generateContent({
              model: 'gemini-2.5-flash',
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
                      text: 'Hãy đọc trung thực nội dung chính, phạm vi bài học Toán lớp 4, dạng bài và cấu trúc đề (nếu có) trong tài liệu này bằng tiếng Việt ngắn gọn. Không suy đoán hoặc bịa đặt phần mờ/không đọc được.'
                    }
                  ]
                }
              ]
            });
            refText = normalizeExtractedText(resp.text || '');
          } catch {
            notes.push(
              'Không thể gọi Gemini đọc ảnh/PDF lúc này; hệ thống chỉ ghi nhận tệp đính kèm để giáo viên tự đối chiếu.'
            );
          }
        } else {
          notes.push(
            'Tài khoản chưa kết nối Gemini AI nên chưa tự trích xuất văn bản từ ảnh/PDF. Thầy/Cô có thể nhập phạm vi bài học hoặc kết nối Gemini AI.'
          );
        }
      }

      const analysis = analyzeExtractedTextContent(refText, 'reference_doc');
      const startL = analysis.startLessonId || 1;
      const endL = analysis.endLessonId || 17;
      const suggestedSemester = endL > 37 ? 'HK2' : 'HK1';
      const suggestedExamType =
        endL <= 17 || (endL > 37 && endL <= 59) ? 'mid_term' : 'final_term';

      const proposedRows =
        analysis.startLessonId || analysis.endLessonId
          ? generateInitialMatrixDraft({
              semester: suggestedSemester,
              examType: suggestedExamType,
              durationMinutes: 40,
              totalPoints: 10,
              format: 'mcq_and_essay',
              mcqCount: 6,
              essayCount: 4,
              startLessonId: startL,
              endLessonId: endL,
              learningScope: analysis.learningScopeText || `Từ Bài ${startL} đến Bài ${endL}`,
              levelDistribution: { level1: 40, level2: 40, level3: 20 }
            })
          : [];

      const summary = refText
        ? `Đã đọc tài liệu tham khảo "${fileName}" (${analysis.extractedTopics.length} chủ đề Toán 4 nhận diện được). Cần Thầy/Cô xác nhận trước khi áp dụng.`
        : `Đã tiếp nhận tài liệu tham khảo "${fileName}". Cần Thầy/Cô rà soát và xác nhận phạm vi trước khi áp dụng.`;

      return Response.json({
        fileName,
        uploadKind: 'reference_doc',
        isReadable: Boolean(refText) || isPdf || isImg,
        requiresTeacherConfirmation: true,
        detectedDocType: 'teaching_plan',
        detectedType: 'general_reference',
        startLessonId: analysis.startLessonId,
        endLessonId: analysis.endLessonId,
        suggestedStartLessonId: analysis.startLessonId,
        suggestedEndLessonId: analysis.endLessonId,
        learningScopeText: analysis.learningScopeText,
        extractedTopics: analysis.extractedTopics,
        suggestedTopics: analysis.extractedTopics,
        referenceMatrixProposal: {
          suggestedTitle: `Đề xuất từ tài liệu "${fileName}"`,
          suggestedSemester,
          suggestedExamType,
          suggestedDurationMinutes: 40,
          suggestedMcqCount: 6,
          suggestedEssayCount: 4,
          suggestedRows: proposedRows,
          notes
        },
        extractedText: refText,
        rawTextExcerpt: refText.slice(0, 700),
        summary,
        unreadableWarning: !refText
          ? notes.join(' ')
          : undefined
      });
    }

    // 1. Excel / CSV extraction via SheetJS (`xlsx`)
    if (isExcelOrCsv) {
      const excelResult = parseExcelBufferToStructuredData(fileBuffer, fileName);

      if (!excelResult.rawText || excelResult.rowCount === 0) {
        return Response.json(
          {
            error: `Tệp bảng tính "${fileName}" đang trống hoặc không có dòng dữ liệu đọc được.`,
            isReadable: false
          },
          { status: 422 }
        );
      }

      const normalizedExcelText = normalizeExtractedText(excelResult.rawText);
      const minLesson =
        excelResult.extractedLessonNumbers.length > 0
          ? Math.min(...excelResult.extractedLessonNumbers)
          : undefined;
      const maxLesson =
        excelResult.extractedLessonNumbers.length > 0
          ? Math.max(...excelResult.extractedLessonNumbers)
          : undefined;
      const scopeSummary =
        minLesson && maxLesson ? `Từ Bài ${minLesson} đến Bài ${maxLesson}` : undefined;

      const detectedType = mapToClientDetectedType(
        excelResult.detectedType,
        true,
        excelResult.questionBankItems.length > 0,
        uploadKind
      );

      let structuredExtras: Partial<ReturnType<typeof buildStructuredParseExtras>> = {};
      if (uploadKind === 'matrix' || uploadKind === 'specification') {
        structuredExtras = buildStructuredParseExtras(
          normalizedExcelText,
          fileName,
          uploadKind,
          uploadKind,
          excelResult.sheetTables
        );
        const hasMatrixRows = (structuredExtras.extractedMatrixRows?.length || 0) > 0;
        const hasSpecSlots = (structuredExtras.extractedSlots?.length || 0) > 0;
        if ((uploadKind === 'matrix' && !hasMatrixRows) || (uploadKind === 'specification' && !hasSpecSlots)) {
          return Response.json(
            {
              error:
                structuredExtras.unreadableWarning ||
                `Không đọc được cấu trúc ${uploadKind === 'matrix' ? 'Ma trận đề' : 'Bảng đặc tả'} hợp lệ trong tệp "${fileName}".`,
              isReadable: false
            },
            { status: 422 }
          );
        }
      } else {
        if (excelResult.questionBankItems.length === 0) {
          return Response.json(
            {
              error: `Không tìm thấy câu hỏi hợp lệ theo các cột chuẩn (Nội dung, Đáp án, Điểm, Mức độ...) trong tệp "${fileName}".`,
              isReadable: false
            },
            { status: 422 }
          );
        }
        const numberingDiagnostics = detectNumberingDiagnostics(normalizedExcelText);
        const confSummary: Record<ImportConfidenceLevel, number> = excelResult.confidenceSummary;
        const detectedExamSummary = `Phát hiện ${excelResult.questionBankItems.length} câu hỏi trong tệp "${fileName}" (${confSummary['Chắc chắn']} chắc chắn, ${confSummary['Cần kiểm tra']} cần kiểm tra).`;
        const warnings = [...numberingDiagnostics.warnings];
        if (confSummary['Cần kiểm tra'] > 0) {
          warnings.push(
            `Có ${confSummary['Cần kiểm tra']} câu hỏi thiếu đáp án, điểm, mức độ hoặc bài học (hệ thống giữ nguyên để Thầy/Cô rà soát, không tự suy đoán).`
          );
        }
        structuredExtras = {
          questionBankItems: excelResult.questionBankItems,
          ...(numberingDiagnostics.observedNumbers.length > 0 ? { numberingDiagnostics } : {}),
          confidenceSummary: confSummary,
          detectedExamSummary,
          unreadableWarning: warnings.length > 0 ? warnings.join(' ') : undefined
        };
      }

      const summary =
        structuredExtras.detectedExamSummary ||
        `Đã đọc tệp bảng tính "${fileName}" (${excelResult.rowCount} dòng dữ liệu).`;

      const formattedRequestText = encodeParsedFileToRequestText({
        fileName,
        detectedType,
        uploadKind,
        summary,
        extractedText: normalizedExcelText,
        learningScopeText: scopeSummary,
        suggestedTopics: excelResult.extractedTopics,
        questionBankCount: excelResult.questionBankItems.length
      });

      return Response.json({
        fileName,
        uploadKind,
        isReadable: true,
        detectedDocType:
          uploadKind === 'matrix'
            ? 'matrix'
            : uploadKind === 'specification'
              ? 'specification'
              : 'question_bank',
        detectedType,
        startLessonId: minLesson,
        endLessonId: maxLesson,
        suggestedStartLessonId: minLesson,
        suggestedEndLessonId: maxLesson,
        learningScopeText: scopeSummary,
        extractedTopics: excelResult.extractedTopics,
        suggestedTopics: excelResult.extractedTopics,
        excelQuestionBankItems:
          uploadKind === 'matrix' || uploadKind === 'specification'
            ? undefined
            : excelResult.questionBankItems,
        ...structuredExtras,
        extractedText: normalizedExcelText,
        rawTextExcerpt: normalizedExcelText.slice(0, 700),
        formattedRequestText,
        summary
      });
    }

    // 2. Word (.docx) — strictly table-only (<w:tbl>) for Ma trận & Bảng đặc tả (NEVER free text / AI guesswork)
    if (isDocx) {
      const { tables, tableText } = extractDocxTablesOnly(fileBuffer);
      if (tables.length === 0 || !tableText) {
        return Response.json(
          {
            error: `Không tìm thấy bảng dữ liệu (<w:tbl>) trong tệp Word "${fileName}". Tệp Word ma trận hoặc bảng đặc tả bắt buộc phải trình bày dữ liệu trong bảng chuẩn.`,
            isReadable: false
          },
          { status: 422 }
        );
      }

      const effectiveKind: AttachmentUploadKind =
        uploadKind === 'specification' ? 'specification' : 'matrix';
      const localAnalysis = analyzeExtractedTextContent(tableText, effectiveKind);
      const detectedType = mapToClientDetectedType(
        effectiveKind,
        false,
        false,
        effectiveKind
      );
      const structuredExtras = buildStructuredParseExtras(
        tableText,
        fileName,
        effectiveKind,
        effectiveKind,
        tables
      );

      const hasMatrixRows = (structuredExtras.extractedMatrixRows?.length || 0) > 0;
      const hasSpecSlots = (structuredExtras.extractedSlots?.length || 0) > 0;
      if ((effectiveKind === 'matrix' && !hasMatrixRows) || (effectiveKind === 'specification' && !hasSpecSlots)) {
        return Response.json(
          {
            error:
              structuredExtras.unreadableWarning ||
              `Các bảng trong tệp Word "${fileName}" không khớp cấu trúc ${effectiveKind === 'matrix' ? 'Ma trận đề' : 'Bảng đặc tả'}.`,
            isReadable: false
          },
          { status: 422 }
        );
      }

      const summary =
        structuredExtras.detectedExamSummary ||
        `Đã đọc dữ liệu bảng từ tệp Word "${fileName}".`;

      const formattedRequestText = encodeParsedFileToRequestText({
        fileName,
        detectedType,
        uploadKind: effectiveKind,
        summary,
        extractedText: tableText,
        learningScopeText: localAnalysis.learningScopeText,
        suggestedTopics: localAnalysis.extractedTopics
      });

      return Response.json({
        fileName,
        uploadKind: effectiveKind,
        isReadable: true,
        detectedDocType: effectiveKind,
        detectedType,
        startLessonId: localAnalysis.startLessonId,
        endLessonId: localAnalysis.endLessonId,
        suggestedStartLessonId: localAnalysis.startLessonId,
        suggestedEndLessonId: localAnalysis.endLessonId,
        learningScopeText: localAnalysis.learningScopeText,
        extractedTopics: localAnalysis.extractedTopics,
        suggestedTopics: localAnalysis.extractedTopics,
        ...structuredExtras,
        extractedText: tableText,
        rawTextExcerpt: tableText.slice(0, 700),
        formattedRequestText,
        summary
      });
    }

    return Response.json(
      {
        error: `Định dạng tệp "${fileName}" không được hỗ trợ cho mục đính kèm này.`,
        isReadable: false
      },
      { status: 400 }
    );
  } catch (err: unknown) {
    console.warn(
      'Parse file API error:',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return Response.json(
      {
        error:
          'Không thể đọc tệp đính kèm. Thầy/Cô vui lòng kiểm tra lại đúng định dạng Excel (.xlsx, .xls, .csv) hoặc Word bảng (.docx).',
        isReadable: false
      },
      { status: 422 }
    );
  }
}
