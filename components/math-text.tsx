'use client';

import React, { useMemo } from 'react';
import { tokenizeMathText } from '@/lib/math-format';
import { sanitizeDisplayText } from '@/lib/text-sanitizer';

interface MathTextProps {
  text: string | undefined | null;
  className?: string;
  as?: 'span' | 'div' | 'p';
}

/**
 * Component hiển thị văn bản Toán học chuẩn Tiểu học (KaTeX-style stacked fractions).
 * Tự động chuyển nhất quán mọi phân số dạng a/b, hỗn số và \frac{a}{b} (kể cả trước dấu câu)
 * thành phân số đứng có tử số ở trên, gạch ngang ở giữa, mẫu số ở dưới.
 */
export function MathText({ text, className = '', as: Component = 'span' }: MathTextProps) {
  const lines = useMemo(() => {
    const raw = sanitizeDisplayText(text);
    if (!raw) return [];
    return raw.split('\n').map((line) => tokenizeMathText(line));
  }, [text]);

  return (
    <Component className={`leading-relaxed ${className}`}>
      {lines.map((segments, lineIdx) => (
        <React.Fragment key={lineIdx}>
          {lineIdx > 0 && <br />}
          {segments.map((seg, segIdx) => {
            if (seg.kind === 'text') {
              return <React.Fragment key={segIdx}>{seg.value}</React.Fragment>;
            }
            const ariaLabel = seg.whole
              ? `hỗn số ${seg.whole} và ${seg.numerator} phần ${seg.denominator}`
              : `phân số ${seg.numerator} phần ${seg.denominator}`;
            return (
              <span
                key={segIdx}
                className="inline-flex items-center align-middle mx-0.5 my-0.5 select-all"
              >
                {seg.whole && (
                  <span className="font-semibold mr-0.5 leading-none">{seg.whole}</span>
                )}
                <span
                  role="math"
                  aria-label={ariaLabel}
                  className="katex-fraction inline-flex flex-col items-center justify-center align-middle px-0.5 text-[0.9em] font-semibold leading-none"
                >
                  <span className="px-1 pb-[2px] border-b-[1.5px] border-current leading-none">
                    {seg.numerator}
                  </span>
                  <span className="px-1 pt-[2px] leading-none">{seg.denominator}</span>
                </span>
              </span>
            );
          })}
        </React.Fragment>
      ))}
    </Component>
  );
}
