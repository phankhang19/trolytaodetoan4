'use client';

import React, { useRef, useState, useEffect, useCallback } from 'react';

interface MarqueeTitleProps {
  title: string;
  className?: string;
}

/**
 * Nâng cấp MarqueeTitle:
 * - Chỉ cuộn ngang khi tên thực sự bị tràn và người dùng hover hoặc focus bằng bàn phím.
 * - Chờ 450ms rồi cuộn với tốc độ ~35px/giây đến cuối tên, dừng 1 giây, trở lại đầu mượt mà, dừng ngắn rồi lặp lại.
 * - Khi rời chuột hoặc blur, khôi phục ngay về đầu.
 * - Tuyệt đối không cập nhật React state mỗi animation frame; sử dụng CSS Transform trực tiếp trên DOM node.
 * - Tôn trọng prefers-reduced-motion.
 */
export function MarqueeTitle({ title, className = '' }: MarqueeTitleProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [isActive, setIsActive] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);

  const measureOverflow = useCallback(() => {
    if (!containerRef.current || !textRef.current) return;
    const containerWidth = containerRef.current.clientWidth;
    const textWidth = textRef.current.scrollWidth;
    setIsOverflowing(textWidth > containerWidth + 2);
  }, []);

  useEffect(() => {
    measureOverflow();
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      const observer = new ResizeObserver(() => measureOverflow());
      observer.observe(containerRef.current);
      return () => observer.disconnect();
    }
  }, [title, measureOverflow]);

  useEffect(() => {
    const el = textRef.current;
    const container = containerRef.current;
    if (!el || !container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!isActive || !isOverflowing || prefersReducedMotion) {
      el.style.transition = 'none';
      el.style.transform = 'translate3d(0px, 0, 0)';
      return;
    }

    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    const runCycle = () => {
      if (cancelled || !textRef.current || !containerRef.current) return;
      const maxScroll = Math.max(
        0,
        textRef.current.scrollWidth - containerRef.current.clientWidth + 16
      );
      if (maxScroll <= 0) return;

      // Speed ~35px per second
      const forwardDurationMs = Math.max(600, Math.round((maxScroll / 35) * 1000));
      const resetDurationMs = Math.min(500, Math.max(260, Math.round(forwardDurationMs * 0.28)));

      // Step 1: Scroll to end at ~35px/s
      el.style.transition = `transform ${forwardDurationMs}ms linear`;
      el.style.transform = `translate3d(-${maxScroll}px, 0, 0)`;

      // Step 2: Wait forwardDurationMs + 1000ms pause at end, then return to start
      const t1 = setTimeout(() => {
        if (cancelled) return;
        el.style.transition = `transform ${resetDurationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        el.style.transform = 'translate3d(0px, 0, 0)';

        // Step 3: Short pause at start (600ms) then repeat
        const t2 = setTimeout(() => {
          if (!cancelled) runCycle();
        }, resetDurationMs + 600);
        timers.push(t2);
      }, forwardDurationMs + 1000);

      timers.push(t1);
    };

    // Wait 450ms before starting scroll
    const initialTimer = setTimeout(() => {
      if (!cancelled) runCycle();
    }, 450);
    timers.push(initialTimer);

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      if (el) {
        el.style.transition = 'none';
        el.style.transform = 'translate3d(0px, 0, 0)';
      }
    };
  }, [isActive, isOverflowing, title]);

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setIsActive(true)}
      onMouseLeave={() => setIsActive(false)}
      onFocus={() => setIsActive(true)}
      onBlur={() => setIsActive(false)}
      className={`relative overflow-hidden whitespace-nowrap select-none ${className}`}
      title={title}
    >
      <span
        ref={textRef}
        className={`inline-block will-change-transform ${
          !isActive && isOverflowing ? 'truncate max-w-full' : ''
        }`}
      >
        {title}
      </span>
    </div>
  );
}
