import { verifyBankAccess } from '@/lib/guest-bank-server';
import { v6ErrorResponse } from '@/server/v6-response';
import { Type } from '@google/genai';
import {
  getGeminiClientForUser,
  GEMINI_MODEL,
  generateGeminiContentWithModelFallback,
  generateGeminiContentStreamWithModelFallback,
  redactSecretsFromText
} from '@/lib/gemini-server';
import { selectVerifiedBankQuestionForSlot } from '@/lib/exam-fallback-engine';
import { sanitizeDisplayText } from '@/lib/text-sanitizer';
import { raceWithTimeout } from '@/lib/visual-generator';
import {
  GRADE_4_LESSONS,
  SYSTEM_PROMPT_MASCOS_AI,
  applyRuleBasedMatrixAdjustment,
  buildSlotQuestionVariation,
  computeMatrixDiff,
  distributeScoreQuarters,
  reconcileRowSlotSpecs,
  resolveExamLessonRange,
  validateMatrix
} from '@/lib/curriculum-data';
import {
  analyzeTeacherSetupIntent,
  buildMajorMatrixChangeProposal
} from '@/lib/conversation-machine';
import {
  computeQuestionFingerprint,
  detectOutOfScopeKeywords,
  ensureVisualsForQuestionsRequiringDiagrams,
  verifyQuestionArithmetic,
  verifyQuestionGradingSync,
  verifyQuestionLearningObjectiveAlignment,
  verifyQuestionTopicAlignment
} from '@/lib/exam-rules';
import { validateQuestionAppropriatenessForExamPeriod } from '@/lib/exam-period-scope';
import { formatEssaySubItemsWithLineBreaks } from '@/lib/math-format';
import {
  ExamConfig,
  FillBlankItem,
  GradingItem,
  MatchingPair,
  MatrixRow,
  MatrixSlotSpec,
  QuestionItem,
  QuestionType,
  TrueFalseSubItem
} from '@/lib/types';

export async function POST(req: Request) {
  try {
    const authInfo = await verifyBankAccess(req);
    if (!authInfo.authenticated) {
      return v6ErrorResponse(
        'AUTH_REQUIRED',
        authInfo.authError || 'Phiên làm việc không hợp lệ.',
        401,
        { retryable: false }
      );
    }
    const body = await req.json();
    const {
      mode = 'chat',
      messages,
      currentConfig,
      instruction,
      promptText: bodyPromptText,
      currentMatrix,
      lockedRowIds = [],
      questions = []
    } = body;

    const ai = authInfo.isGuest ? null : await getGeminiClientForUser(authInfo);
    const effectiveAiTone: 'academic' | 'friendly' =
      body.aiTone === 'academic' || currentConfig?.aiTone === 'academic' ? 'academic' : 'friendly';
    const toneInstruction =
      effectiveAiTone === 'academic'
        ? 'Giọng văn phản hồi: Học thuật, chuẩn mực hành chính - sư phạm theo văn bản của Bộ GD&ĐT.'
        : 'Giọng văn phản hồi: Thân thiện, ấm áp, khích lệ và đồng hành cùng giáo viên tiểu học.';

    // === MODE 0A: PEDAGOGICAL EXPLANATION FOR SELECTED QUESTION ===
    if (mode === 'explain_question') {
      const targetQuestion: QuestionItem | undefined = body.question;
      const targetGrading: GradingItem | undefined = body.gradingItem || body.grading;
      if (!targetQuestion) {
        return v6ErrorResponse('INVALID_REQUEST', 'Thiếu thông tin câu hỏi.', 400, {
          retryable: false
        });
      }
      const fallbackExplanation = [
        `**Mục tiêu đánh giá (YCCĐ):** ${sanitizeDisplayText(targetQuestion.learningObjective || targetQuestion.topic)}`,
        `**Mức độ nhận thức:** Mức ${targetQuestion.level} theo Thông tư 27/2020/TT-BGDĐT`,
        `**Đáp án chuẩn:** ${sanitizeDisplayText(targetGrading?.answerSummary || targetQuestion.correctOption || targetQuestion.shortAnswerExpected || 'Xem hướng dẫn chấm')}`,
        `**Hướng dẫn giải & lưu ý sư phạm:** ${sanitizeDisplayText(targetGrading?.detailedSolution || 'Học sinh đọc kĩ dữ kiện đề bài, xác định phép tính phù hợp và kiểm tra đơn vị đo.')}`
      ].join('\n\n');

      if (ai) {
        try {
          const explainPrompt = `Bạn là chuyên gia Toán Tiểu học lớp 4. ${toneInstruction}
Hãy giải thích ngắn gọn, rõ ràng cho giáo viên về Câu ${targetQuestion.order} dưới đây:
- Mạch: ${targetQuestion.topic} | Mức ${targetQuestion.level} | YCCĐ: ${targetQuestion.learningObjective || ''}
- Đề bài: ${targetQuestion.content}
- Đáp án: ${targetGrading?.answerSummary || targetQuestion.correctOption || ''}
- Hướng dẫn chấm: ${targetGrading?.detailedSolution || ''}

Trình bày súc tích bằng tiếng Việt chuẩn sư phạm (tối đa 160 từ):
1. Tư duy giải bài cho học sinh lớp 4.
2. Lỗi sai phổ biến học sinh lớp 4 dễ mắc ở dạng bài này và cách giáo viên gợi mở.`;
          const expRes = await raceWithTimeout(
            generateGeminiContentWithModelFallback(
              ai,
              {
                model: GEMINI_MODEL,
                contents: explainPrompt,
                config: { systemInstruction: `${SYSTEM_PROMPT_MASCOS_AI}\n${toneInstruction}` }
              },
              { perAttemptTimeoutMs: 10_000 }
            ),
            18_000,
            'TIMEOUT'
          );
          const cleaned = sanitizeDisplayText(expRes.text);
          if (cleaned) {
            return Response.json({ explanation: cleaned });
          }
        } catch (err) {
          console.info(
            '[chat:explain_question] fallback:',
            redactSecretsFromText(err instanceof Error ? err.message : String(err))
          );
        }
      }
      return Response.json({ explanation: fallbackExplanation });
    }

    // === MODE 0B: SINGLE QUESTION QUALITY AUDIT ===
    if (mode === 'audit_question') {
      const targetQuestion: QuestionItem | undefined = body.question;
      const targetGrading: GradingItem | undefined = body.gradingItem || body.grading;
      const clientIssues: string[] = Array.isArray(body.localIssues) ? body.localIssues : [];
      if (!targetQuestion) {
        return v6ErrorResponse('INVALID_REQUEST', 'Thiếu thông tin câu hỏi.', 400, {
          retryable: false
        });
      }
      const arith = verifyQuestionArithmetic(targetQuestion, targetGrading);
      const sync = verifyQuestionGradingSync(targetQuestion, targetGrading);
      const topicCheck = verifyQuestionTopicAlignment(targetQuestion);
      const objCheck = verifyQuestionLearningObjectiveAlignment(targetQuestion);
      const periodCheck = validateQuestionAppropriatenessForExamPeriod({
        question: targetQuestion,
        config: currentConfig
      });
      const combinedIssues = Array.from(
        new Set([
          ...clientIssues,
          ...(arith.errors || []),
          ...(sync.issues || []),
          ...(topicCheck.reason ? [topicCheck.reason] : []),
          ...(objCheck.reason ? [objCheck.reason] : []),
          ...(!periodCheck.isAppropriate ? periodCheck.reasons : [])
        ])
      ).filter(Boolean);

      if (ai && combinedIssues.length === 0) {
        try {
          const auditPrompt = `Kiểm định nhanh chất lượng Câu ${targetQuestion.order} môn Toán lớp 4:
- Mạch: ${targetQuestion.topic} | Mức ${targetQuestion.level} | YCCĐ: ${targetQuestion.learningObjective || ''}
- Đề bài: ${targetQuestion.content}
${targetQuestion.options ? `- Phương án: ${JSON.stringify(targetQuestion.options)} (Đúng: ${targetQuestion.correctOption})` : ''}
- Đáp án: ${targetGrading?.answerSummary || ''}
- Lời giải: ${targetGrading?.detailedSolution || ''}
Trả về DUY NHẤT JSON: {"passed": true/false, "notes": ["nhận xét ngắn"]}`;
          const audRes = await raceWithTimeout(
            generateGeminiContentWithModelFallback(
              ai,
              {
                model: GEMINI_MODEL,
                contents: auditPrompt,
                config: {
                  systemInstruction: SYSTEM_PROMPT_MASCOS_AI,
                  responseMimeType: 'application/json'
                }
              },
              { perAttemptTimeoutMs: 10_000 }
            ),
            18_000,
            'TIMEOUT'
          );
          const jsonMatch = (audRes.text || '').match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]) as { passed?: boolean; notes?: string[] };
            const passed = parsed.passed !== false;
            const notes = Array.isArray(parsed.notes)
              ? parsed.notes.map((n) => sanitizeDisplayText(n)).filter(Boolean)
              : [];
            return Response.json({
              passed,
              report: passed
                ? `Câu ${targetQuestion.order} đạt kiểm định toàn diện (đúng YCCĐ, Mức ${targetQuestion.level}, phép tính và hướng dẫn chấm đồng bộ).${notes[0] ? `\n• ${notes[0]}` : ''}`
                : notes.map((n) => `• ${n}`).join('\n') || 'Cần rà soát lại nội dung câu hỏi.'
            });
          }
        } catch (err) {
          console.info(
            '[chat:audit_question] fallback:',
            redactSecretsFromText(err instanceof Error ? err.message : String(err))
          );
        }
      }

      const passed = combinedIssues.length === 0;
      return Response.json({
        passed,
        report: passed
          ? `Câu ${targetQuestion.order} đạt kiểm định: khớp Mức ${targetQuestion.level}, mạch "${targetQuestion.topic}", phép tính và hướng dẫn chấm đồng bộ.`
          : combinedIssues.map((it) => `• ${it}`).join('\n')
      });
    }

    // === MODE 1: REAL AI MATRIX ADJUSTMENT ===
    if (mode === 'adjust_matrix') {
      const promptText = String(instruction || bodyPromptText || '').trim();
      const matrixInput: MatrixRow[] = Array.isArray(currentMatrix) ? currentMatrix : [];
      const lockedSet = new Set<string>(Array.isArray(lockedRowIds) ? lockedRowIds : []);
      matrixInput.forEach((r) => {
        if (r.isLocked) lockedSet.add(r.id);
      });
      const cfg: ExamConfig = currentConfig || {
        semester: 'HK1',
        examType: 'mid_term',
        durationMinutes: 40,
        totalPoints: 10,
        format: 'mcq_and_essay',
        learningScope: 'Từ Bài 1 đến Bài 17',
        startLessonId: 1,
        endLessonId: 17,
        levelDistribution: { level1: 40, level2: 40, level3: 20 },
        mcqCount: 6,
        essayCount: 4
      };

      if (!promptText) {
        return v6ErrorResponse(
          'INVALID_REQUEST',
          'Thầy/Cô vui lòng nhập yêu cầu điều chỉnh ma trận cụ thể.',
          400,
          { retryable: false }
        );
      }

      // Requirement II.11: Refuse to modify or auto-unlock any locked question slot or locked row when explicitly targeted
      const mentionedSlots = Array.from(promptText.matchAll(/câu\s*(\d+)/gi));
      if (mentionedSlots.length > 0) {
        const allSlots = matrixInput.flatMap((r) => r.slotSpecs || []);
        for (const m of mentionedSlots) {
          const targetOrder = Number(m[1]);
          const matchedSlot = allSlots.find(
            (s, idx) => (s.order ?? s.positionOrder ?? idx + 1) === targetOrder
          );
          if (
            matchedSlot &&
            (matchedSlot.isLocked || lockedSet.has(matchedSlot.rowId))
          ) {
            return Response.json(
              {
                error: `Câu ${targetOrder} đang ở trạng thái khóa cố định. Hệ thống không tự động mở khóa hoặc thay đổi câu đã khóa. Thầy/Cô vui lòng mở khóa Câu ${targetOrder} trước nếu muốn điều chỉnh.`
              },
              { status: 400 }
            );
          }
        }
      }

      // Requirement II.4: Check if teacher requested adding/removing questions (e.g., "Thêm 5 câu nữa") while viewing the matrix
      const intentAnalysis = analyzeTeacherSetupIntent(
        promptText,
        'matrix_draft',
        cfg,
        matrixInput
      );
      if (intentAnalysis.intent === 'major_matrix_change' && intentAnalysis.questionDelta) {
        const majorProposal = buildMajorMatrixChangeProposal(
          promptText,
          cfg,
          matrixInput,
          intentAnalysis.questionDelta
        );
        const diffs = computeMatrixDiff(matrixInput, majorProposal.proposedMatrix);
        const validation = validateMatrix(majorProposal.proposedMatrix, majorProposal.proposedConfig);
        return Response.json({
          proposal: {
            instruction: promptText,
            explanation: majorProposal.explanation,
            summary: majorProposal.explanation,
            proposedMatrix: majorProposal.proposedMatrix,
            proposedSlots: majorProposal.proposedSlots,
            proposedConfig: majorProposal.proposedConfig,
            diffs,
            validation
          }
        });
      }

      const range = resolveExamLessonRange(cfg);
      const inScopeDesc = GRADE_4_LESSONS.filter(
        (l) => l.id >= range.startLessonId && l.id <= range.endLessonId && !l.isReview
      )
        .map((l) => `Bài ${l.id}: ${l.title}`)
        .join('; ');

      let proposedMatrix: MatrixRow[] = matrixInput.map((r) => ({ ...r }));
      let explanation = '';
      let clarificationNeeded: string | undefined;
      let aiHandled = false;

      if (ai && matrixInput.length > 0) {
        try {
          const totalQ = (cfg.mcqCount || 0) + (cfg.essayCount || 0);
          const lockedInfo =
            lockedSet.size > 0
              ? `- Các hàng ma trận đã khóa (TUYỆT ĐỐI KHÔNG ĐƯỢC THAY ĐỔI): ${Array.from(
                  lockedSet
                ).join(', ')}`
              : '- Không có hàng nào bị khóa.';

          const matrixAdjustPrompt = `
Bạn là chuyên gia thiết kế Ma trận đề kiểm tra Toán lớp 4 theo Thông tư 27/2020/TT-BGDĐT và Chương trình GDPT 2018.
${toneInstruction}
Cấu hình bắt buộc của đề:
- Kì kiểm tra: ${cfg.examType === 'mid_term' ? 'Giữa' : 'Cuối'} ${cfg.semester}
- Phạm vi kiến thức: ${inScopeDesc}
- Tổng số câu: ${totalQ} câu (Khách quan: ${cfg.mcqCount} câu, Tự luận: ${cfg.essayCount} câu)
- Tổng điểm: 10.0 điểm
${lockedInfo}

Ma trận hiện tại (JSON):
${JSON.stringify(matrixInput, null, 2)}

Yêu cầu điều chỉnh của giáo viên: "${promptText}"

Hãy điều chỉnh ma trận theo đúng yêu cầu của giáo viên nhưng PHẢI giữ tổng số câu Khách quan = ${cfg.mcqCount}, tổng số câu Tự luận = ${cfg.essayCount}, tổng điểm = 10.0, không sửa các hàng đã khóa. Mọi Yêu cầu cần đạt (learningObjective) phải cụ thể theo đúng bài học và nhiệm vụ đánh giá, tuyệt đối không dùng nhãn gợi ý chung chung. Nếu yêu cầu của giáo viên vượt phạm vi học hoặc không thể đáp ứng mà vẫn giữ đúng tổng câu/điểm, hãy ghi rõ trong trường clarificationNeeded.
`;

          const response = await generateGeminiContentWithModelFallback(ai, {
            model: GEMINI_MODEL,
            contents: matrixAdjustPrompt,
            config: {
              systemInstruction: `${SYSTEM_PROMPT_MASCOS_AI}\n${toneInstruction}`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  explanation: { type: Type.STRING },
                  clarificationNeeded: { type: Type.STRING },
                  proposedMatrix: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        topic: { type: Type.STRING },
                        subtopic: { type: Type.STRING },
                        learningObjective: { type: Type.STRING },
                        lessonIds: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                        level1McqCount: { type: Type.INTEGER },
                        level1EssayCount: { type: Type.INTEGER },
                        level2McqCount: { type: Type.INTEGER },
                        level2EssayCount: { type: Type.INTEGER },
                        level3McqCount: { type: Type.INTEGER },
                        level3EssayCount: { type: Type.INTEGER },
                        totalScore: { type: Type.NUMBER }
                      },
                      required: [
                        'id',
                        'topic',
                        'subtopic',
                        'learningObjective',
                        'level1McqCount',
                        'level1EssayCount',
                        'level2McqCount',
                        'level2EssayCount',
                        'level3McqCount',
                        'level3EssayCount',
                        'totalScore'
                      ]
                    }
                  }
                },
                required: ['explanation', 'proposedMatrix']
              }
            }
          });

          const parsed = JSON.parse(response.text || '{}');
          if (Array.isArray(parsed.proposedMatrix) && parsed.proposedMatrix.length > 0) {
            const candidate: MatrixRow[] = parsed.proposedMatrix.map(
              (r: MatrixRow, idx: number) => {
                const orig = matrixInput[idx];
                if (orig && (lockedSet.has(orig.id) || orig.isLocked)) {
                  return { ...orig };
                }
                const nextRow: MatrixRow = {
                  ...r,
                  id: r.id || orig?.id || `m-${idx + 1}`,
                  isLocked: orig?.isLocked,
                  slotSpecs: orig?.slotSpecs,
                  lessonIds:
                    Array.isArray(r.lessonIds) && r.lessonIds.length > 0
                      ? r.lessonIds.filter(
                          (id) => id >= range.startLessonId && id <= range.endLessonId
                        )
                      : orig?.lessonIds || [range.startLessonId]
                };
                return {
                  ...nextRow,
                  slotSpecs: reconcileRowSlotSpecs(nextRow, idx, cfg)
                };
              }
            );
            const sumScore = candidate.reduce((a, b) => a + (Number(b.totalScore) || 0), 0);
            if (Math.abs(sumScore - 10) > 0.01 && lockedSet.size === 0) {
              const weights = candidate.map(
                (r) =>
                  (r.level1McqCount + r.level2McqCount + r.level3McqCount) * 1 +
                  (r.level1EssayCount + r.level2EssayCount + r.level3EssayCount) * 2
              );
              const balancedScores = distributeScoreQuarters(weights, 10);
              candidate.forEach((r, i) => {
                r.totalScore = balancedScores[i] ?? r.totalScore;
              });
            }

            proposedMatrix = candidate.map((r, i) => ({
              ...r,
              slotSpecs: reconcileRowSlotSpecs(r, i, cfg)
            }));
            explanation = parsed.explanation || 'AI đã đề xuất điều chỉnh ma trận theo yêu cầu.';
            clarificationNeeded = parsed.clarificationNeeded || undefined;
            aiHandled = true;
          }
        } catch (aiErr) {
          console.info(
            '[chat:adjust_matrix] AI fallback to deterministic adjustment:',
            redactSecretsFromText(aiErr instanceof Error ? aiErr.message : String(aiErr))
          );
        }
      }

      if (!aiHandled) {
        const ruleResult = applyRuleBasedMatrixAdjustment(promptText, matrixInput, cfg);
        proposedMatrix = ruleResult.proposedMatrix.map((r, idx) => {
          const orig = matrixInput[idx];
          if (orig && (lockedSet.has(orig.id) || orig.isLocked)) return { ...orig };
          return {
            ...r,
            slotSpecs: reconcileRowSlotSpecs(r, idx, cfg)
          };
        });
        explanation = sanitizeDisplayText(ruleResult.explanation);
        clarificationNeeded = ruleResult.clarificationNeeded
          ? sanitizeDisplayText(ruleResult.clarificationNeeded)
          : undefined;
      }

      const diffs = computeMatrixDiff(matrixInput, proposedMatrix);
      const validation = validateMatrix(proposedMatrix, cfg);

      return Response.json({
        proposal: {
          instruction: promptText,
          explanation,
          summary: explanation,
          proposedMatrix,
          diffs,
          validation,
          clarificationNeeded
        }
      });
    }

    // === MODE 2: AI PEDAGOGICAL REVIEW FOR EXAM QUESTIONS ===
    if (mode === 'pedagogical_review') {
      const examQuestions: QuestionItem[] = Array.isArray(questions) ? questions : [];
      const cfg: Partial<ExamConfig> = currentConfig || {};
      resolveExamLessonRange(cfg);

      const suggestions: Array<{
        questionId: string;
        questionOrder: number;
        issue: string;
        proposedContent: string;
        proposedAnswerSummary?: string;
        proposedSolution?: string;
        reason: string;
      }> = [];

      if (ai && examQuestions.length > 0) {
        try {
          const reviewPrompt = `
Bạn là chuyên gia thẩm định đề kiểm tra Toán lớp 4 theo Thông tư 27/2020/TT-BGDĐT và Chương trình GDPT 2018.
${toneInstruction}
Danh sách câu hỏi hiện tại:
${JSON.stringify(
  examQuestions.map((q) => ({
    questionId: q.id,
    questionOrder: q.order,
    type: q.type,
    level: q.level,
    topic: q.topic,
    content: q.content,
    options: q.options,
    correctOption: q.correctOption,
    score: q.score
  })),
  null,
  2
)}

Hãy rà soát diễn đạt sư phạm, tính thực tế của số liệu và sự rõ ràng cho học sinh lớp 4. Chọn ra từ 1 đến 4 câu hỏi có thể cải thiện cho hay hơn, rõ nghĩa hơn hoặc gắn với thực tiễn học sinh lớp 4 hơn (giữ nguyên đáp án hoặc cung cấp lời giải mới chính xác 100%).
`;
          const res = await generateGeminiContentWithModelFallback(ai, {
            model: GEMINI_MODEL,
            contents: reviewPrompt,
            config: {
              systemInstruction: `${SYSTEM_PROMPT_MASCOS_AI}\n${toneInstruction}`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  suggestions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        questionId: { type: Type.STRING },
                        questionOrder: { type: Type.INTEGER },
                        issue: { type: Type.STRING },
                        proposedContent: { type: Type.STRING },
                        proposedAnswerSummary: { type: Type.STRING },
                        proposedSolution: { type: Type.STRING },
                        reason: { type: Type.STRING }
                      },
                      required: [
                        'questionId',
                        'questionOrder',
                        'issue',
                        'proposedContent',
                        'reason'
                      ]
                    }
                  }
                },
                required: ['suggestions']
              }
            }
          });
          const parsed = JSON.parse(res.text || '{}');
          if (Array.isArray(parsed.suggestions)) {
            const normalized = parsed.suggestions.map((s: {
              questionId: string;
              questionOrder: number;
              issue: string;
              proposedContent: string;
              proposedAnswerSummary?: string;
              proposedSolution?: string;
              reason: string;
            }) => ({
              ...s,
              suggestedContent: s.proposedContent,
              suggestedDetailedSolution: s.proposedSolution,
              suggestedAnswerSummary: s.proposedAnswerSummary
            }));
            return Response.json({ suggestions: normalized });
          }
        } catch (err) {
          console.info('AI pedagogical review fallback:', err);
        }
      }

      for (const q of examQuestions) {
        if (q.isDuplicateCopy) {
          suggestions.push({
            questionId: q.id,
            questionOrder: q.order,
            issue: 'Câu hỏi được nhân bản đang trùng số liệu với câu gốc.',
            proposedContent: `${q.content} (Gợi ý: Thay đổi số liệu và tên nhân vật để tạo bài toán mới tương đương mức ${q.level})`,
            reason: 'Đảm bảo không có hai câu trùng lặp nội dung trong cùng một đề kiểm tra.'
          });
        } else if (q.level === 3 && q.content.length < 70) {
          suggestions.push({
            questionId: q.id,
            questionOrder: q.order,
            issue: 'Câu Mức 3 (Vận dụng) có thể bổ sung ngữ cảnh thực tế sinh động hơn cho học sinh lớp 4.',
            proposedContent: `Trong đợt quyên góp sách cho thư viện trường em: ${q.content}`,
            reason: 'Theo Thông tư 27/2020/TT-BGDĐT, câu Mức 3 nên gắn với tình huống học tập và cuộc sống thực tiễn.'
          });
        }
      }

      const normalizedSuggestions = suggestions.map((s) => ({
        ...s,
        suggestedContent: s.proposedContent,
        suggestedDetailedSolution: s.proposedSolution,
        suggestedAnswerSummary: s.proposedAnswerSummary
      }));

      return Response.json({ suggestions: normalizedSuggestions });
    }

    // === MODE 2B: CONTEXTUAL SINGLE-QUESTION AI EDIT (SỬA BẰNG AI TRÊN TỪNG CÂU - ITEM 3, 18, 19, 21) ===
    if (mode === 'edit_question') {
      const targetQuestion: QuestionItem | undefined = body.question;
      const targetGrading: GradingItem | undefined = body.gradingItem || body.grading;
      const targetExamCode: string = String(body.examCode || '101');
      const editInstruction = String(
        instruction || bodyPromptText || 'Đổi số liệu và bối cảnh thực tế tương đương'
      ).trim();
      const cfg: Partial<ExamConfig> = currentConfig || {};
      const range = resolveExamLessonRange(cfg);

      if (!targetQuestion) {
        return Response.json(
          { error: 'Không tìm thấy câu hỏi cần chỉnh sửa.' },
          { status: 400 }
        );
      }

      const baseContentSignature =
        typeof body.baseContentSignature === 'string' && body.baseContentSignature
          ? body.baseContentSignature
          : computeQuestionFingerprint(targetQuestion.content || '');

      const isIncreaseLevel = /tăng\s*(mức|độ\s*khó)|nâng\s*cao/i.test(editInstruction);
      const isDecreaseLevel = /giảm\s*(mức|độ\s*khó)|dễ\s*hơn|hạ\s*độ\s*khó/i.test(editInstruction);
      const isChangeNumbersOnly =
        /đổi\s*số|đổi\s*toàn\s*bộ\s*số\s*đo|thay\s*số|dễ\s*tính|số\s*liệu\s*mới/i.test(
          editInstruction
        );
      const isRewriteOnly =
        /viết\s*lại|diễn\s*đạt\s*lại|rõ\s*nghĩa\s*hơn|dễ\s*hiểu\s*hơn/i.test(editInstruction) &&
        !isChangeNumbersOnly &&
        !isIncreaseLevel &&
        !isDecreaseLevel;

      const extractNumericTokens = (raw: string): string[] =>
        Array.from(String(raw || '').matchAll(/\d+(?:\s*\/\s*\d+|\s+\d+)*/g)).map((m) =>
          m[0].replace(/\s+/g, '')
        );

      const validateProposal = (prop: {
        explanation: string;
        proposedContent: string;
        proposedLevel?: 1 | 2 | 3;
        levelChangeExplanation?: string;
        proposedOptions?: QuestionItem['options'];
        proposedCorrectOption?: 'A' | 'B' | 'C' | 'D';
        proposedTrueFalseItems?: TrueFalseSubItem[];
        proposedMatchingPairs?: MatchingPair[];
        proposedFillBlankItems?: FillBlankItem[];
        proposedShortAnswerExpected?: string;
        proposedVerticalExpressions?: string[];
        proposedAnswerSummary: string;
        proposedDetailedSolution: string;
        proposedRubricSteps?: GradingItem['rubricSteps'];
      }) => {
        const nextLevel: 1 | 2 | 3 =
          prop.proposedLevel && [1, 2, 3].includes(prop.proposedLevel)
            ? prop.proposedLevel
            : targetQuestion.level;

        const testQ: QuestionItem = {
          ...targetQuestion,
          level: nextLevel,
          content: prop.proposedContent,
          options:
            targetQuestion.type === 'mcq'
              ? prop.proposedOptions || targetQuestion.options
              : undefined,
          correctOption:
            targetQuestion.type === 'mcq'
              ? prop.proposedCorrectOption || targetQuestion.correctOption
              : undefined,
          trueFalseItems:
            targetQuestion.type === 'true_false'
              ? prop.proposedTrueFalseItems || targetQuestion.trueFalseItems
              : undefined,
          matchingPairs:
            targetQuestion.type === 'matching'
              ? prop.proposedMatchingPairs || targetQuestion.matchingPairs
              : undefined,
          fillBlankItems:
            targetQuestion.type === 'fill_blank'
              ? prop.proposedFillBlankItems || targetQuestion.fillBlankItems
              : undefined,
          shortAnswerExpected:
            targetQuestion.type === 'short_answer'
              ? prop.proposedShortAnswerExpected || targetQuestion.shortAnswerExpected
              : undefined,
          verticalExpressions:
            targetQuestion.type === 'vertical_calc'
              ? prop.proposedVerticalExpressions || targetQuestion.verticalExpressions
              : undefined
        };

        // Requirement IV.30: For essay/word_problem when content/numbers changed, require fresh proposedRubricSteps rather than reusing stale rubricSteps
        const effectiveRubricSteps =
          targetQuestion.type === 'essay' || targetQuestion.type === 'word_problem'
            ? isRewriteOnly
              ? prop.proposedRubricSteps || targetGrading?.rubricSteps
              : prop.proposedRubricSteps
            : prop.proposedRubricSteps || targetGrading?.rubricSteps;

        const testG: GradingItem = {
          questionId: targetQuestion.id,
          questionOrder: targetQuestion.order,
          answerSummary: prop.proposedAnswerSummary,
          detailedSolution: prop.proposedDetailedSolution,
          rubricSteps: effectiveRubricSteps,
          score: targetQuestion.score
        };

        const issues: string[] = [];
        if (!prop.proposedContent || prop.proposedContent.trim().length < 5) {
          issues.push('Nội dung đề bài đề xuất bị trống hoặc quá ngắn.');
        }
        if (!prop.proposedAnswerSummary || !prop.proposedAnswerSummary.trim()) {
          issues.push('Thiếu đáp án tóm tắt (proposedAnswerSummary).');
        }
        if (!prop.proposedDetailedSolution || !prop.proposedDetailedSolution.trim()) {
          issues.push('Thiếu lời giải chi tiết (proposedDetailedSolution).');
        }
        if (
          (targetQuestion.type === 'essay' || targetQuestion.type === 'word_problem') &&
          !isRewriteOnly &&
          (!Array.isArray(prop.proposedRubricSteps) || prop.proposedRubricSteps.length === 0)
        ) {
          issues.push('Thiếu biểu điểm từng bước mới (proposedRubricSteps) đồng bộ với lời giải mới.');
        }

        const origNumbers = extractNumericTokens(targetQuestion.content || '');
        const newNumbers = extractNumericTokens(prop.proposedContent || '');

        // Requirement IV.28: "Viết lại" must preserve all numbers, operations, answer, and level
        if (isRewriteOnly) {
          if (origNumbers.join('|') !== newNumbers.join('|')) {
            issues.push(
              'Chế độ "Viết lại" phải giữ nguyên toàn bộ số liệu và phép tính của bài toán gốc (phát hiện AI đã thay đổi số liệu).'
            );
          }
          if (nextLevel !== targetQuestion.level) {
            issues.push(
              `Chế độ "Viết lại" phải giữ nguyên mức độ nhận thức (Mức ${targetQuestion.level}).`
            );
          }
          if (
            targetQuestion.type === 'mcq' &&
            targetQuestion.correctOption &&
            prop.proposedCorrectOption &&
            targetQuestion.correctOption !== prop.proposedCorrectOption
          ) {
            issues.push('Chế độ "Viết lại" phải giữ nguyên phương án đúng của câu hỏi gốc.');
          }
        }

        // Requirement IV.27: "Đổi số" must actually change the numbers and recalculate answer & solution
        if (isChangeNumbersOnly) {
          if (origNumbers.length > 0 && origNumbers.join('|') === newNumbers.join('|')) {
            issues.push(
              'Chế độ "Đổi số" yêu cầu thay đổi số liệu mới nhưng số liệu trong đề xuất vẫn giống hệt câu gốc.'
            );
          }
          if (
            origNumbers.join('|') !== newNumbers.join('|') &&
            targetGrading?.detailedSolution &&
            prop.proposedDetailedSolution.trim() === targetGrading.detailedSolution.trim()
          ) {
            issues.push(
              'Chế độ "Đổi số" đã đổi số mới nhưng lời giải chi tiết vẫn đang giữ theo số cũ.'
            );
          }
        }

        const arith = verifyQuestionArithmetic(testQ, testG);
        if (arith.status === 'failed') {
          issues.push(...arith.errors);
        }
        const sync = verifyQuestionGradingSync(testQ, testG);
        if (!sync.isSynced) {
          issues.push(...sync.issues);
        }
        const slotMock: MatrixSlotSpec = {
          slotId: targetQuestion.slotId || `slot-${targetQuestion.order}`,
          positionOrder: targetQuestion.order,
          rowId: 'm-1',
          rowIndex: 0,
          topic: targetQuestion.topic,
          subtopic: targetQuestion.subtopic || targetQuestion.topic,
          learningObjective: targetQuestion.learningObjective || '',
          lessonIds: [targetQuestion.lessonId || range.startLessonId],
          type: targetQuestion.type,
          level: nextLevel,
          score: targetQuestion.score
        };
        const topicAlign = verifyQuestionTopicAlignment(testQ, slotMock);
        if (!topicAlign.isAligned && topicAlign.reason) {
          issues.push(topicAlign.reason);
        }
        const loAlign = verifyQuestionLearningObjectiveAlignment(testQ, slotMock);
        if (!loAlign.isAligned && loAlign.reason) {
          issues.push(loAlign.reason);
        }
        const outOfScopeList = detectOutOfScopeKeywords(prop.proposedContent, range.endLessonId);
        if (outOfScopeList.length > 0) {
          issues.push(`Chứa kiến thức vượt phạm vi Bài ${range.endLessonId}: ${outOfScopeList[0]}`);
        }
        const periodCheck = validateQuestionAppropriatenessForExamPeriod({
          question: testQ,
          config: { ...cfg, startLessonId: range.startLessonId, endLessonId: range.endLessonId },
          slot: slotMock
        });
        if (!periodCheck.isAppropriate) {
          for (const reason of periodCheck.reasons) {
            if (!issues.includes(reason)) issues.push(reason);
          }
        }

        return {
          instruction: editInstruction,
          explanation: prop.explanation,
          targetQuestionId: targetQuestion.id,
          targetQuestionOrder: targetQuestion.order,
          targetExamCode,
          baseContentSignature,
          proposedContent: ['mcq', 'true_false', 'matching'].includes(targetQuestion.type)
            ? prop.proposedContent
            : formatEssaySubItemsWithLineBreaks(prop.proposedContent),
          proposedLevel: nextLevel,
          levelChangeExplanation:
            prop.levelChangeExplanation ||
            (nextLevel !== targetQuestion.level
              ? `Đề xuất thay đổi từ Mức ${targetQuestion.level} sang Mức ${nextLevel} (Điểm giữ nguyên ${targetQuestion.score}đ; nếu áp dụng sẽ làm thay đổi phân bổ mức độ so với ma trận đã duyệt).`
              : undefined),
          proposedOptions: testQ.options,
          proposedCorrectOption: testQ.correctOption,
          proposedTrueFalseItems: testQ.trueFalseItems,
          proposedMatchingPairs: testQ.matchingPairs,
          proposedFillBlankItems: testQ.fillBlankItems,
          proposedShortAnswerExpected: testQ.shortAnswerExpected,
          proposedVerticalExpressions: testQ.verticalExpressions,
          proposedAnswerSummary: formatEssaySubItemsWithLineBreaks(prop.proposedAnswerSummary),
          proposedDetailedSolution: formatEssaySubItemsWithLineBreaks(prop.proposedDetailedSolution),
          proposedRubricSteps: testG.rubricSteps,
          hasBlockingErrors: issues.length > 0,
          validationIssues: issues
        };
      };

      let lastAiEditError = '';
      if (ai) {
        try {
          let cognitiveGuideline = `Mức độ bắt buộc giữ nguyên: Mức ${targetQuestion.level}. Giữ đúng dạng câu "${targetQuestion.type}".`;
          if (isIncreaseLevel) {
            const targetL = Math.min(3, targetQuestion.level + 1) as 1 | 2 | 3;
            cognitiveGuideline = `Yêu cầu TĂNG ĐỘ KHÓ / MỨC ĐỘ: Hãy nâng mức nhận thức lên Mức ${targetL} bằng cách tăng độ sâu tư duy (thêm bước suy luận, kết nối hoặc vận dụng giải quyết vấn đề thực tiễn trong phạm vi đã học, KHÔNG chỉ tăng số lớn). Đặt proposedLevel = ${targetL} và giải thích rõ ảnh hưởng tới mức độ ma trận trong levelChangeExplanation.`;
          } else if (isDecreaseLevel) {
            const targetL = Math.max(1, targetQuestion.level - 1) as 1 | 2 | 3;
            cognitiveGuideline = `Yêu cầu GIẢM ĐỘ KHÓ / MỨC ĐỘ: Hãy giảm mức nhận thức xuống Mức ${targetL} (bớt bước tính trung gian, đưa về dạng quen thuộc cơ bản). Đặt proposedLevel = ${targetL} và giải thích ngắn trong levelChangeExplanation.`;
          } else if (isChangeNumbersOnly) {
            cognitiveGuideline = `Yêu cầu ĐỔI SỐ CHO DỄ TÍNH HƠN: TUYỆT ĐỐI GIỮ NGUYÊN dạng bài, cấu trúc câu hỏi, phương pháp giải, bối cảnh bài toán và mức độ Mức ${targetQuestion.level}. CHỈ thay đổi các số liệu thành các số chẵn, tròn chục hoặc chia hết phù hợp với học sinh lớp 4, sau đó tính toán lại toàn bộ phương án lựa chọn, đáp án, lời giải và bước chấm điểm chính xác 100%.`;
          } else if (isRewriteOnly) {
            cognitiveGuideline = `Yêu cầu VIẾT LẠI ĐỀ BÀI: CHỈ diễn đạt lại câu chữ cho rõ ràng, trong sáng, dễ hiểu với học sinh lớp 4. TUYỆT ĐỐI GIỮ NGUYÊN toàn bộ số liệu, phép tính, đáp án và mức độ Mức ${targetQuestion.level}. KHÔNG ĐƯỢC đổi số hoặc đổi bài toán.`;
          }

          const singleQuestionPrompt = `
Bạn là chuyên gia biên soạn đề kiểm tra Toán lớp 4 theo GDPT 2018 và Thông tư 27/2020/TT-BGDĐT.
${toneInstruction}
Hãy chỉnh sửa DUY NHẤT Câu ${targetQuestion.order} (Mã đề ${targetExamCode}) dưới đây theo yêu cầu của giáo viên:
${cognitiveGuideline}

Câu hỏi hiện tại:
- Thứ tự: Câu ${targetQuestion.order}
- Hình thức: ${targetQuestion.type}
- Mức độ hiện tại: Mức ${targetQuestion.level}
- Điểm số: ${targetQuestion.score} điểm
- Chủ đề: ${targetQuestion.topic} (${targetQuestion.subtopic || ''})
- Yêu cầu cần đạt: ${targetQuestion.learningObjective || ''}
- Nội dung câu hỏi: ${targetQuestion.content}
${targetQuestion.options ? `- Phương án (mcq): ${JSON.stringify(targetQuestion.options)} (Đáp án đúng: ${targetQuestion.correctOption})` : ''}
${targetQuestion.trueFalseItems ? `- Các ý Đúng/Sai (true_false): ${JSON.stringify(targetQuestion.trueFalseItems)}` : ''}
${targetQuestion.matchingPairs ? `- Các cặp nối (matching): ${JSON.stringify(targetQuestion.matchingPairs)}` : ''}
${targetQuestion.fillBlankItems ? `- Các ô điền khuyết (fill_blank): ${JSON.stringify(targetQuestion.fillBlankItems)}` : ''}
${targetQuestion.shortAnswerExpected ? `- Đáp án trả lời ngắn (short_answer): ${targetQuestion.shortAnswerExpected}` : ''}
${targetQuestion.verticalExpressions ? `- Các phép tính đặt dọc (vertical_calc): ${JSON.stringify(targetQuestion.verticalExpressions)}` : ''}
- Đáp án hiện tại: ${targetGrading?.answerSummary || ''}
- Lời giải hiện tại: ${targetGrading?.detailedSolution || ''}

Yêu cầu chỉnh sửa của giáo viên: "${editInstruction}"

YÊU CẦU ĐỒNG BỘ NỘI DUNG:
- Khi đổi dữ kiện số liệu hoặc lời văn, PHẢI tạo lại hoàn toàn đáp án (proposedAnswerSummary), lời giải chi tiết từng bước (proposedDetailedSolution) và các bước chia điểm (proposedRubricSteps, tổng điểm các bước = ${targetQuestion.score}) tương ứng.
- Nếu câu tự luận / đặt tính rồi tính / trả lời ngắn có nhiều ý nhỏ a), b), c)..., BẮT BUỘC xuống dòng (\n) trước mỗi ý a), b), c)...
- Đảm bảo phép tính chính xác 100%, không xuất hiện số âm, không vượt chương trình Toán 4.
- Trả về JSON theo đúng schema.
`;
          const res = await generateGeminiContentWithModelFallback(ai, {
            model: GEMINI_MODEL,
            contents: singleQuestionPrompt,
            config: {
              systemInstruction: `${SYSTEM_PROMPT_MASCOS_AI}\n${toneInstruction}`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  explanation: { type: Type.STRING },
                  proposedLevel: { type: Type.INTEGER },
                  levelChangeExplanation: { type: Type.STRING },
                  proposedContent: { type: Type.STRING },
                  proposedOptions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING, enum: ['A', 'B', 'C', 'D'] },
                        text: { type: Type.STRING }
                      },
                      required: ['id', 'text']
                    }
                  },
                  proposedCorrectOption: { type: Type.STRING, enum: ['A', 'B', 'C', 'D'] },
                  proposedTrueFalseItems: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        statement: { type: Type.STRING },
                        isCorrect: { type: Type.BOOLEAN }
                      },
                      required: ['id', 'statement', 'isCorrect']
                    }
                  },
                  proposedMatchingPairs: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        leftText: { type: Type.STRING },
                        rightText: { type: Type.STRING }
                      },
                      required: ['id', 'leftText', 'rightText']
                    }
                  },
                  proposedFillBlankItems: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        blankIndex: { type: Type.INTEGER },
                        expectedAnswer: { type: Type.STRING }
                      },
                      required: ['blankIndex', 'expectedAnswer']
                    }
                  },
                  proposedShortAnswerExpected: { type: Type.STRING },
                  proposedVerticalExpressions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING }
                  },
                  proposedAnswerSummary: { type: Type.STRING },
                  proposedDetailedSolution: { type: Type.STRING },
                  proposedRubricSteps: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        step: { type: Type.INTEGER },
                        description: { type: Type.STRING },
                        subScore: { type: Type.NUMBER }
                      },
                      required: ['step', 'description', 'subScore']
                    }
                  }
                },
                required: [
                  'explanation',
                  'proposedContent',
                  'proposedAnswerSummary',
                  'proposedDetailedSolution'
                ]
              }
            }
          });
          const parsed = JSON.parse(res.text || '{}');
          if (parsed.proposedContent && parsed.proposedAnswerSummary && parsed.proposedDetailedSolution) {
            const nextL =
              parsed.proposedLevel && [1, 2, 3].includes(parsed.proposedLevel)
                ? (parsed.proposedLevel as 1 | 2 | 3)
                : isIncreaseLevel
                  ? ((Math.min(3, targetQuestion.level + 1)) as 1 | 2 | 3)
                  : isDecreaseLevel
                    ? ((Math.max(1, targetQuestion.level - 1)) as 1 | 2 | 3)
                    : targetQuestion.level;

            const normalizedRubric = Array.isArray(parsed.proposedRubricSteps)
              ? parsed.proposedRubricSteps.map((s: { step?: number; stepNumber?: number; description: string; subScore?: number; score?: number }, idx: number) => ({
                  step: s.step ?? s.stepNumber ?? idx + 1,
                  description: String(s.description || '').trim(),
                  subScore: Number(s.subScore ?? s.score ?? 0)
                }))
              : undefined;

            const validated = validateProposal({
              explanation:
                parsed.explanation ||
                `Đã điều chỉnh Câu ${targetQuestion.order} theo yêu cầu "${editInstruction}".`,
              proposedLevel: nextL,
              levelChangeExplanation: parsed.levelChangeExplanation,
              proposedContent: parsed.proposedContent,
              proposedOptions: parsed.proposedOptions,
              proposedCorrectOption: parsed.proposedCorrectOption,
              proposedTrueFalseItems: parsed.proposedTrueFalseItems,
              proposedMatchingPairs: parsed.proposedMatchingPairs,
              proposedFillBlankItems: parsed.proposedFillBlankItems,
              proposedShortAnswerExpected: parsed.proposedShortAnswerExpected,
              proposedVerticalExpressions: parsed.proposedVerticalExpressions,
              proposedAnswerSummary: parsed.proposedAnswerSummary,
              proposedDetailedSolution: parsed.proposedDetailedSolution,
              proposedRubricSteps: normalizedRubric
            });
            return Response.json({ proposal: validated });
          } else {
            lastAiEditError = 'AI trả về thiếu dữ liệu đề bài hoặc lời giải đồng bộ.';
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.info(
            '[chat:edit_question] AI fallback to verified bank:',
            redactSecretsFromText(msg)
          );
        }
      }

      const fallbackLevel: 1 | 2 | 3 = isIncreaseLevel
        ? (Math.min(3, targetQuestion.level + 1) as 1 | 2 | 3)
        : isDecreaseLevel
          ? (Math.max(1, targetQuestion.level - 1) as 1 | 2 | 3)
          : targetQuestion.level;

      const slotSpec: MatrixSlotSpec = {
        slotId: targetQuestion.slotId || `slot-${targetQuestion.order}`,
        positionOrder: targetQuestion.order,
        rowId: 'm-1',
        rowIndex: 0,
        topic: targetQuestion.topic,
        subtopic: targetQuestion.subtopic || targetQuestion.topic,
        learningObjective: targetQuestion.learningObjective || '',
        lessonIds: [targetQuestion.lessonId || range.startLessonId],
        type: targetQuestion.type,
        level: fallbackLevel,
        score: targetQuestion.score
      };

      const selectedBank = selectVerifiedBankQuestionForSlot({
        slot: slotSpec,
        slotIndex: Math.max(0, targetQuestion.order - 1),
        startLessonId: range.startLessonId,
        endLessonId: range.endLessonId,
        existingQuestions: [targetQuestion],
        historicalQuestions: [targetQuestion],
        seedOffset: (Date.now() % 100000) + targetQuestion.order * 19,
        config: { ...cfg, startLessonId: range.startLessonId, endLessonId: range.endLessonId }
      });

      const validatedFallback = validateProposal({
        explanation: `Đã đề xuất phương án mới đạt chuẩn cùng dạng "${targetQuestion.type}" (Mức ${fallbackLevel}) theo yêu cầu "${editInstruction}".`,
        proposedLevel: fallbackLevel,
        levelChangeExplanation:
          fallbackLevel !== targetQuestion.level
            ? `Đã điều chỉnh từ Mức ${targetQuestion.level} sang Mức ${fallbackLevel} theo yêu cầu.`
            : undefined,
        proposedContent: selectedBank.question.content,
        proposedOptions: selectedBank.question.options,
        proposedCorrectOption: selectedBank.question.correctOption,
        proposedTrueFalseItems: selectedBank.question.trueFalseItems,
        proposedMatchingPairs: selectedBank.question.matchingPairs,
        proposedFillBlankItems: selectedBank.question.fillBlankItems,
        proposedShortAnswerExpected: selectedBank.question.shortAnswerExpected,
        proposedVerticalExpressions: selectedBank.question.verticalExpressions,
        proposedAnswerSummary: selectedBank.grading.answerSummary,
        proposedDetailedSolution: selectedBank.grading.detailedSolution,
        proposedRubricSteps: selectedBank.grading.rubricSteps
      });

      return Response.json({ proposal: validatedFallback, isFallback: true });
    }

    // === MODE 2C: GENERATE NEW VERIFIED QUESTION FOR ADDING IN AI ASSISTANT (ITEM 13 & 18) ===
    if (mode === 'generate_single_question') {
      const spec = body.slotSpec || {};
      const requestedType: QuestionType =
        spec.type || (body.questionType as QuestionType) || 'mcq';
      const requestedLevel: 1 | 2 | 3 =
        spec.level ||
        (typeof body.level === 'number' && [1, 2, 3].includes(body.level)
          ? (body.level as 1 | 2 | 3)
          : 2);
      const requestedScore =
        typeof spec.score === 'number' && spec.score > 0
          ? spec.score
          : typeof body.score === 'number' && body.score > 0
            ? body.score
            : 1;
      const requestedOrder =
        typeof spec.positionOrder === 'number'
          ? spec.positionOrder
          : typeof body.order === 'number'
            ? body.order
            : 1;
      const requestedTopic =
        spec.topic ||
        (typeof body.topic === 'string' && body.topic.trim()
          ? body.topic.trim()
          : 'Số và phép tính');
      const requestedSubtopic =
        spec.subtopic ||
        (typeof body.subtopic === 'string' && body.subtopic.trim()
          ? body.subtopic.trim()
          : requestedTopic);
      const requestedObjective =
        spec.learningObjective ||
        (typeof body.learningObjective === 'string' && body.learningObjective.trim()
          ? body.learningObjective.trim()
          : `Thực hiện và vận dụng kiến thức thuộc chủ đề ${requestedSubtopic} ở Mức ${requestedLevel}.`);
      const cfg: Partial<ExamConfig> = currentConfig || {};
      const range = resolveExamLessonRange(cfg);

      const slotSpec: MatrixSlotSpec = {
        slotId: spec.slotId || `slot-added-${Date.now()}`,
        positionOrder: requestedOrder,
        rowId: spec.rowId || 'm-added',
        rowIndex: spec.rowIndex || 0,
        topic: requestedTopic,
        subtopic: requestedSubtopic,
        learningObjective: requestedObjective,
        lessonIds:
          Array.isArray(spec.lessonIds) && spec.lessonIds.length > 0
            ? spec.lessonIds
            : [range.startLessonId],
        type: requestedType,
        level: requestedLevel,
        score: requestedScore
      };

      let lastGenError = '';
      if (ai) {
        try {
          const addQuestionPrompt = `
Bạn là chuyên gia biên soạn đề kiểm tra Toán lớp 4 theo Chương trình GDPT 2018 và Thông tư 27/2020/TT-BGDĐT.
${toneInstruction}
Hãy tạo MỘT câu hỏi mới hoàn toàn cho vị trí Câu ${requestedOrder} với đặc tả ma trận sau:
- Mạch kiến thức: ${requestedTopic}
- Đơn vị kiến thức: ${requestedSubtopic}
- Yêu cầu cần đạt bắt buộc: ${requestedObjective}
- Hình thức câu hỏi BẮT BUỘC (type): "${requestedType}"
- Mức độ nhận thức BẮT BUỘC (level): Mức ${requestedLevel}
- Điểm số BẮT BUỘC (score): ${requestedScore} điểm
- Phạm vi bài học: Từ Bài ${range.startLessonId} đến Bài ${range.endLessonId}

QUY TẮC BẮT BUỘC:
1. Nếu type="mcq": Bắt buộc có đúng 4 phương án options (A, B, C, D) phân biệt và correctOption.
2. Nếu type="true_false": Bắt buộc có trueFalseItems (4 ý a, b, c, d với id, statement, isCorrect).
3. Nếu type="matching": Bắt buộc có matchingPairs (3-4 cặp nối id, leftText, rightText).
4. Nếu type="fill_blank": Bắt buộc có fillBlankItems (blankIndex, expectedAnswer).
5. Nếu type="short_answer": Bắt buộc có shortAnswerExpected.
6. Nếu type="vertical_calc": Bắt buộc có verticalExpressions (2-4 phép tính).
7. Nếu type="essay": Bài toán tự luận có lời giải chi tiết từng bước và rubricSteps chia điểm (tổng subScore = ${requestedScore}).
8. Nếu câu tự luận / đặt tính rồi tính / trả lời ngắn có nhiều ý nhỏ a), b), c)..., BẮT BUỘC mỗi ý xuống một dòng (\n).
9. Mọi phép tính phải chính xác 100%, không số âm, phù hợp học sinh lớp 4.
`;
          const genRes = await generateGeminiContentWithModelFallback(ai, {
            model: GEMINI_MODEL,
            contents: addQuestionPrompt,
            config: {
              systemInstruction: `${SYSTEM_PROMPT_MASCOS_AI}\n${toneInstruction}`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  content: { type: Type.STRING },
                  options: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING, enum: ['A', 'B', 'C', 'D'] },
                        text: { type: Type.STRING }
                      },
                      required: ['id', 'text']
                    }
                  },
                  correctOption: { type: Type.STRING, enum: ['A', 'B', 'C', 'D'] },
                  trueFalseItems: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        statement: { type: Type.STRING },
                        isCorrect: { type: Type.BOOLEAN }
                      },
                      required: ['id', 'statement', 'isCorrect']
                    }
                  },
                  matchingPairs: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        leftText: { type: Type.STRING },
                        rightText: { type: Type.STRING }
                      },
                      required: ['id', 'leftText', 'rightText']
                    }
                  },
                  fillBlankItems: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        blankIndex: { type: Type.INTEGER },
                        expectedAnswer: { type: Type.STRING }
                      },
                      required: ['blankIndex', 'expectedAnswer']
                    }
                  },
                  shortAnswerExpected: { type: Type.STRING },
                  verticalExpressions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING }
                  },
                  answerSummary: { type: Type.STRING },
                  detailedSolution: { type: Type.STRING },
                  rubricSteps: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        step: { type: Type.INTEGER },
                        description: { type: Type.STRING },
                        subScore: { type: Type.NUMBER }
                      },
                      required: ['step', 'description', 'subScore']
                    }
                  }
                },
                required: ['content', 'answerSummary', 'detailedSolution']
              }
            }
          });
          const parsedQ = JSON.parse(genRes.text || '{}');
          if (parsedQ.content && parsedQ.answerSummary && parsedQ.detailedSolution) {
            const candidateQuestion: QuestionItem = {
              id: `q-ai-${Date.now()}`,
              order: requestedOrder,
              slotId: slotSpec.slotId,
              lessonId: slotSpec.lessonIds[0] || range.startLessonId,
              type: requestedType,
              level: requestedLevel,
              topic: requestedTopic,
              subtopic: requestedSubtopic,
              learningObjective: requestedObjective,
              content: ['mcq', 'true_false', 'matching'].includes(requestedType)
                ? String(parsedQ.content).trim()
                : formatEssaySubItemsWithLineBreaks(String(parsedQ.content).trim()),
              options: requestedType === 'mcq' ? parsedQ.options : undefined,
              correctOption: requestedType === 'mcq' ? parsedQ.correctOption : undefined,
              trueFalseItems: requestedType === 'true_false' ? parsedQ.trueFalseItems : undefined,
              matchingPairs: requestedType === 'matching' ? parsedQ.matchingPairs : undefined,
              fillBlankItems: requestedType === 'fill_blank' ? parsedQ.fillBlankItems : undefined,
              shortAnswerExpected:
                requestedType === 'short_answer' ? parsedQ.shortAnswerExpected : undefined,
              verticalExpressions:
                requestedType === 'vertical_calc' ? parsedQ.verticalExpressions : undefined,
              score: requestedScore,
              sourceReason: 'Tham chiếu yêu cầu cần đạt',
              verifiedStatus: 'Cần xem lại',
              contentFingerprint: computeQuestionFingerprint(parsedQ.content)
            };

            const candidateGrading: GradingItem = {
              questionId: candidateQuestion.id,
              questionOrder: requestedOrder,
              answerSummary: formatEssaySubItemsWithLineBreaks(String(parsedQ.answerSummary).trim()),
              detailedSolution: formatEssaySubItemsWithLineBreaks(String(parsedQ.detailedSolution).trim()),
              rubricSteps: Array.isArray(parsedQ.rubricSteps)
                ? parsedQ.rubricSteps.map((s: { step: number; description: string; subScore: number }, idx: number) => ({
                    step: s.step || idx + 1,
                    description: String(s.description || '').trim(),
                    subScore: Number(s.subScore ?? 0)
                  }))
                : undefined,
              score: requestedScore
            };

            const [withVisual] = ensureVisualsForQuestionsRequiringDiagrams([candidateQuestion]);
            const arith = verifyQuestionArithmetic(withVisual, candidateGrading);
            const sync = verifyQuestionGradingSync(withVisual, candidateGrading);
            const periodCheck = validateQuestionAppropriatenessForExamPeriod({
              question: withVisual,
              config: { ...cfg, startLessonId: range.startLessonId, endLessonId: range.endLessonId },
              slot: slotSpec
            });
            const outOfScope = detectOutOfScopeKeywords(withVisual.content, range.endLessonId);
            if (
              arith.status === 'failed' ||
              !sync.isSynced ||
              !periodCheck.isAppropriate ||
              outOfScope.length > 0
            ) {
              lastGenError = [
                ...arith.errors,
                ...sync.issues,
                ...periodCheck.reasons,
                ...(outOfScope.length > 0 ? [`Vượt phạm vi Bài ${range.endLessonId}`] : [])
              ].join('; ');
            } else {
              withVisual.verifiedStatus =
                arith.status === 'passed' && arith.checkedExpressions > 0
                  ? 'Đã kiểm chứng bằng thuật toán'
                  : 'AI đã rà soát';

              return Response.json({
                question: withVisual,
                grading: candidateGrading,
                gradingItem: candidateGrading,
                requiresTeacherConfirmation: true,
                isFallback: false
              });
            }
          } else {
            lastGenError = 'AI trả về thiếu đề bài hoặc hướng dẫn chấm.';
          }
        } catch (err) {
          console.info(
            '[chat:generate_single_question] AI fallback to verified bank:',
            redactSecretsFromText(err instanceof Error ? err.message : String(err))
          );
        }
      }

      const selectedBank = selectVerifiedBankQuestionForSlot({
        slot: slotSpec,
        slotIndex: Math.max(0, requestedOrder - 1),
        startLessonId: range.startLessonId,
        endLessonId: range.endLessonId,
        seedOffset: (Date.now() % 100000) + requestedOrder * 29,
        config: { ...cfg, startLessonId: range.startLessonId, endLessonId: range.endLessonId }
      });

      return Response.json({
        question: selectedBank.question,
        grading: selectedBank.grading,
        gradingItem: selectedBank.grading,
        requiresTeacherConfirmation: true,
        isFallback: true
      });
    }


    // === MODE 3: CURRICULUM & ASSESSMENT Q&A CHAT ===
    const lastUserMessage =
      Array.isArray(messages) && messages.length > 0
        ? String(messages[messages.length - 1]?.content || '')
        : '';

    const lowerMsg = lastUserMessage.toLowerCase();

    // Check if user is asking about out-of-document subjects (e.g., lớp 5, lớp 6, Tiếng Việt, tiếng Anh, Vật lý...)
    if (
      /lớp\s*[56789]|môn\s*(tiếng\s*việt|tiếng\s*anh|khoa\s*học|lịch\s*sử|địa\s*lí|vật\s*lý|hóa\s*học)/i.test(
        lowerMsg
      )
    ) {
      return Response.json({
        reply:
          'Dữ liệu này không tồn tại trong các tài liệu hiện có của hệ thống. Hiện tại hệ thống chỉ lưu trữ và được phép sử dụng dữ liệu thuộc Chương trình GDPT 2018 môn Toán lớp 4 và Thông tư 27/2020/TT-BGDĐT.'
      });
    }

    if (!ai) {
      if (/thông\s*tư\s*27|mức\s*độ|ba\s*mức/i.test(lowerMsg)) {
        return Response.json({
          reply:
            'Theo **Thông tư 27/2020/TT-BGDĐT (Điều 7, Điểm c, Khoản 1)** về đánh giá định kì học sinh tiểu học, câu hỏi và bài tập trong đề kiểm tra định kì được thiết kế theo **03 mức độ**:\n\n' +
            '- **Mức 1 (Nhận biết):** Nhận biết, nhắc lại hoặc mô tả được nội dung đã học và áp dụng trực tiếp để giải quyết một số tình huống, vấn đề quen thuộc trong học tập (*Thông tư 27/2020/TT-BGDĐT, Điều 7*).\n' +
            '- **Mức 2 (Kết nối):** Kết nối, sắp xếp được một số nội dung đã học để giải quyết vấn đề có nội dung tương tự (*Thông tư 27/2020/TT-BGDĐT, Điều 7*).\n' +
            '- **Mức 3 (Vận dụng):** Vận dụng các nội dung đã học để giải quyết một số vấn đề mới hoặc đưa ra những phản hồi hợp lý trong học tập và cuộc sống (*Thông tư 27/2020/TT-BGDĐT, Điều 7*).'
        });
      }

      return Response.json({
        reply:
          'Căn cứ **Chương trình Giáo dục phổ thông 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, Mục V - Lớp 4)**, chương trình gồm 3 mạch kiến thức cốt lõi: *Số và phép tính*, *Hình học và Đo lường*, *Một số yếu tố Thống kê và Xác suất*. Thầy/Cô có thể chọn kì kiểm tra hoặc nhập yêu cầu để thiết lập đề.'
      });
    }

    const conversationHistoryText = (messages || [])
      .map(
        (m: { sender: string; content: string }) =>
          `${m.sender === 'user' ? 'Giáo viên' : 'Trợ lý tạo đề Toán 4'}: ${m.content}`
      )
      .join('\n\n');

    const prompt = `
Dưới đây là lịch sử trò chuyện giữa Giáo viên Tiểu học và Trợ lý tạo đề Toán 4:
${conversationHistoryText}

Thông tin cấu hình đề đang thu thập (nếu có):
${JSON.stringify(currentConfig || {}, null, 2)}

${toneInstruction}
Quy tắc bắt buộc:
1. Chỉ trả lời dựa trên Chương trình GDPT 2018 môn Toán lớp 4 (Thông tư 32/2018/TT-BGDĐT), Thông tư 27/2020/TT-BGDĐT (Điều 7) và danh mục bài học theo dõi tiến độ Toán 4 trong hệ thống (1–73). Không được khẳng định Chương trình GDPT 2018 quy định 73 bài học.
2. Khi trích dẫn quy định hoặc chương trình, ghi rõ tên văn bản và điều khoản ngay sau nội dung (không tự bịa số trang nếu không có dữ liệu).
3. Nếu câu hỏi nằm ngoài các nguồn tài liệu trên, bắt buộc trả lời: "Dữ liệu này không tồn tại trong các tài liệu hiện có của hệ thống."
`;

    // Fix #27: Support progressive streaming via generateContentStream when requested
    if (body.stream === true) {
      try {
        const streamResp = await generateGeminiContentStreamWithModelFallback(ai, {
          model: GEMINI_MODEL,
          contents: prompt,
          config: {
            systemInstruction: `${SYSTEM_PROMPT_MASCOS_AI}\n${toneInstruction}`
          }
        });

        const encoder = new TextEncoder();
        const readable = new ReadableStream({
          async start(controller) {
            try {
              for await (const chunk of streamResp) {
                const textPart = chunk.text || '';
                if (textPart) {
                  controller.enqueue(encoder.encode(textPart));
                }
              }
            } catch (streamErr) {
              console.info(
                '[chat:stream] closed cleanly:',
                redactSecretsFromText(
                  streamErr instanceof Error ? streamErr.message : String(streamErr)
                )
              );
            } finally {
              controller.close();
            }
          }
        });

        return new Response(readable, {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform'
          }
        });
      } catch (streamInitErr) {
        console.info(
          '[chat:stream] fallback:',
          redactSecretsFromText(
            streamInitErr instanceof Error ? streamInitErr.message : String(streamInitErr)
          )
        );
        return Response.json({
          reply:
            'Căn cứ **Chương trình Giáo dục phổ thông 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT)** và **Thông tư 27/2020/TT-BGDĐT**, Thầy/Cô có thể chọn kì kiểm tra, phạm vi bài học hoặc nhấn "Phê duyệt ma trận & Tạo đề" để hệ thống tạo đề chuẩn ngay.'
        });
      }
    }

    try {
      const response = await generateGeminiContentWithModelFallback(ai, {
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction: `${SYSTEM_PROMPT_MASCOS_AI}\n${toneInstruction}`
        }
      });

      return Response.json({
        reply:
          sanitizeDisplayText(response.text) ||
          'Em đã ghi nhận thông tin của Thầy/Cô. Thầy/Cô vui lòng chọn bước tiếp theo để hoàn thiện cấu hình đề.'
      });
    } catch (chatErr) {
      console.info(
        '[chat:reply] fallback:',
        redactSecretsFromText(chatErr instanceof Error ? chatErr.message : String(chatErr))
      );
      return Response.json({
        reply:
          'Căn cứ **Chương trình Giáo dục phổ thông 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT)** và **Thông tư 27/2020/TT-BGDĐT**, hệ thống đã ghi nhận yêu cầu. Thầy/Cô có thể chọn các tùy chọn thiết lập đề hoặc bấm "Tạo đề" trực tiếp.'
      });
    }
  } catch (error: unknown) {
    console.info(
      '[chat:route] fallback:',
      redactSecretsFromText(error instanceof Error ? error.message : String(error))
    );
    return Response.json({
      reply:
        'Hệ thống đã ghi nhận yêu cầu của Thầy/Cô. Thầy/Cô vui lòng chọn bước thiết lập tiếp theo hoặc kiểm tra lại thao tác.'
    });
  }
}

