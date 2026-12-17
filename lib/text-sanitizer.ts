import type { GradingItem, MathExam, QuestionItem } from './types';

const STRAY_HTML_TAG_REGEX =
  /<\/?(?:p|div|span|b|strong|i|em|u|s|strike|sub|sup|ul|ol|li|h[1-6]|table|thead|tbody|tr|td|th|a|img|script|style|font|center|section|article|header|footer|pre|code|blockquote|hr)\b[^>]*>/gi;

const BR_TAG_REGEX = /(?:<\s*br\s*\/?\s*>|&lt;\s*br\s*\/?\s*&gt;)/gi;

/**
 * Normalizes AI-generated or stored text before UI rendering so users never see:
 * `<br>`, `<br/>`, `<br />`, raw HTML tags, leaked JSON wrappers, `undefined`, `null`, or `[object Object]`.
 * Converts `<br>` variants into real newlines `\n` while preserving math comparison operators like `3 < 5`.
 */
export function sanitizeDisplayText(input: unknown): string {
  if (input === null || input === undefined) {
    return '';
  }

  let raw = '';
  if (typeof input === 'string') {
    raw = input;
  } else if (typeof input === 'number' || typeof input === 'boolean') {
    raw = String(input);
  } else if (Array.isArray(input)) {
    raw = input
      .map((item) => sanitizeDisplayText(item))
      .filter(Boolean)
      .join('\n');
  } else if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    const candidate =
      obj.text ??
      obj.content ??
      obj.statement ??
      obj.description ??
      obj.label ??
      obj.title ??
      obj.value ??
      '';
    raw = typeof candidate === 'string' || typeof candidate === 'number' ? String(candidate) : '';
  }

  if (!raw) return '';

  let cleaned = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // Strip dangerous script/style blocks completely before stripping tags
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    // Convert escaped or raw <br> tags to real newlines
    .replace(BR_TAG_REGEX, '\n')
    // Convert closing block tags that act as line separators into newlines before removing tags
    .replace(/<\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(STRAY_HTML_TAG_REGEX, '')
    // Strip markdown code fence wrappers if leaked in plain display strings
    .replace(/```(?:json|html|markdown|md)?\s*\n?/gi, '')
    .replace(/```/g, '')
    // Decode common HTML entities
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    // Remove technical leaked tokens
    .replace(/\[object Object\]/g, '')
    .replace(/(?:^|\s)(?:undefined|null)(?=\s*$|[.,;:])/gi, (m) =>
      m.startsWith(' ') ? '' : ''
    );

  // If the entire string is literally "undefined" or "null", clear it
  const trimmedCheck = cleaned.trim().toLowerCase();
  if (trimmedCheck === 'undefined' || trimmedCheck === 'null' || trimmedCheck === 'nan') {
    return '';
  }

  cleaned = cleaned
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned;
}

/**
 * Sanitizes all visible text fields of a QuestionItem without altering math structures or SVG diagrams.
 */
export function sanitizeQuestionDisplayFields(q: QuestionItem): QuestionItem {
  return {
    ...q,
    topic: sanitizeDisplayText(q.topic) || q.topic,
    subtopic: q.subtopic ? sanitizeDisplayText(q.subtopic) : q.subtopic,
    learningObjective: q.learningObjective
      ? sanitizeDisplayText(q.learningObjective)
      : q.learningObjective,
    content: sanitizeDisplayText(q.content),
    verificationNotes: q.verificationNotes ? sanitizeDisplayText(q.verificationNotes) : undefined,
    shortAnswerExpected: q.shortAnswerExpected
      ? sanitizeDisplayText(q.shortAnswerExpected)
      : q.shortAnswerExpected,
    options: Array.isArray(q.options)
      ? q.options.map((opt) => ({
          ...opt,
          text: sanitizeDisplayText(opt.text)
        }))
      : q.options,
    trueFalseItems: Array.isArray(q.trueFalseItems)
      ? q.trueFalseItems.map((it) => ({
          ...it,
          statement: sanitizeDisplayText(it.statement)
        }))
      : q.trueFalseItems,
    matchingPairs: Array.isArray(q.matchingPairs)
      ? q.matchingPairs.map((p) => ({
          ...p,
          leftText: sanitizeDisplayText(p.leftText),
          rightText: sanitizeDisplayText(p.rightText)
        }))
      : q.matchingPairs,
    fillBlankItems: Array.isArray(q.fillBlankItems)
      ? q.fillBlankItems.map((b) => ({
          ...b,
          expectedAnswer: sanitizeDisplayText(b.expectedAnswer)
        }))
      : q.fillBlankItems,
    verticalExpressions: Array.isArray(q.verticalExpressions)
      ? q.verticalExpressions.map((ex) => sanitizeDisplayText(ex))
      : q.verticalExpressions
  };
}

/**
 * Sanitizes all visible text fields of a GradingItem.
 */
export function sanitizeGradingDisplayFields(g: GradingItem): GradingItem {
  return {
    ...g,
    answerSummary: sanitizeDisplayText(g.answerSummary),
    detailedSolution: sanitizeDisplayText(g.detailedSolution),
    unit: g.unit ? sanitizeDisplayText(g.unit) : g.unit,
    rubricSteps: Array.isArray(g.rubricSteps)
      ? g.rubricSteps.map((st) => ({
          ...st,
          description: sanitizeDisplayText(st.description)
        }))
      : g.rubricSteps
  };
}

/**
 * Sanitizes a complete MathExam object before returning to client or exporting.
 */
export function sanitizeExamDisplayFields(exam: MathExam): MathExam {
  return {
    ...exam,
    title: sanitizeDisplayText(exam.title) || exam.title,
    learningScope: sanitizeDisplayText(exam.learningScope) || exam.learningScope,
    questions: (exam.questions || []).map(sanitizeQuestionDisplayFields),
    gradingGuide: (exam.gradingGuide || []).map(sanitizeGradingDisplayFields),
    examCodes: Array.isArray(exam.examCodes)
      ? exam.examCodes.map((variant) => ({
          ...variant,
          questions: (variant.questions || []).map(sanitizeQuestionDisplayFields),
          gradingGuide: (variant.gradingGuide || []).map(sanitizeGradingDisplayFields)
        }))
      : exam.examCodes
  };
}
