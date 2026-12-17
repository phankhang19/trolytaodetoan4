'use client';

import React from 'react';
import Markdown from 'react-markdown';
import { sanitizeDisplayText } from '@/lib/text-sanitizer';

interface MarkdownRendererProps {
  content: string;
  className?: string;
}

export function MarkdownRenderer({ content, className = '' }: MarkdownRendererProps) {
  // Sanitize HTML/technical artifacts, convert <br> to line breaks, and balance trailing ** during typing
  const safeContent = React.useMemo(() => {
    const cleaned = sanitizeDisplayText(content);
    if (!cleaned) return '';
    // Ensure single line breaks render visibly as Markdown hard line breaks unless already double newline or list item
    const withLineBreaks = cleaned.replace(/([^\n])\n(?!\n|[-*+]\s|\d+\.\s|#)/g, '$1  \n');
    const boldCount = (withLineBreaks.match(/\*\*/g) || []).length;
    if (boldCount % 2 !== 0) {
      return withLineBreaks.replace(/\*\*([^*\n]*)$/, '$1');
    }
    return withLineBreaks;
  }, [content]);

  return (
    <div
      className={`prose prose-sm max-w-none text-inherit leading-relaxed prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-0.5 prose-strong:text-inherit prose-strong:font-bold ${className}`}
    >
      <Markdown>{safeContent}</Markdown>
    </div>
  );
}
