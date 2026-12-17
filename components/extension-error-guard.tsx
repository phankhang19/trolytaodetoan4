'use client';

import { useEffect } from 'react';

export function isExtensionErrorSource(text?: string | null): boolean {
  if (!text) return false;
  return (
    text.includes('chrome-extension://') ||
    text.includes('moz-extension://') ||
    text.includes('safari-extension://') ||
    text.includes('edge-extension://') ||
    text.includes('Failed to connect to MetaMask') ||
    text.includes('ejbalbakoplchlghecdalmeeeajnimhm') ||
    text.includes('scripts/inpage.js')
  );
}

export function extractErrorLikeText(reason: unknown, depth = 0): string {
  if (!reason || depth >= 3) return '';
  if (typeof reason === 'string') return reason;
  if (typeof reason === 'object') {
    const obj = reason as { message?: unknown; stack?: unknown; name?: unknown; cause?: unknown };
    const parts: string[] = [];
    if (typeof obj.name === 'string') parts.push(obj.name);
    if (typeof obj.message === 'string') parts.push(obj.message);
    if (typeof obj.stack === 'string') parts.push(obj.stack);
    if (obj.cause && obj.cause !== reason) parts.push(extractErrorLikeText(obj.cause, depth + 1));
    try {
      parts.push(String(reason));
    } catch {
      // ignore stringify errors
    }
    return parts.join('\n');
  }
  return String(reason);
}

/**
 * Prevents injected browser wallet extensions (e.g. MetaMask inpage.js) from
 * bubbling unrelated unhandled rejections/errors into the app error overlay.
 * Real application errors are never intercepted.
 */
export function ExtensionErrorGuard() {
  useEffect(() => {
    const handleWindowError = (event: ErrorEvent) => {
      if (
        isExtensionErrorSource(event.filename) ||
        isExtensionErrorSource(event.message) ||
        isExtensionErrorSource(extractErrorLikeText(event.error))
      ) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (isExtensionErrorSource(extractErrorLikeText(event.reason))) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };

    window.addEventListener('error', handleWindowError, true);
    window.addEventListener('unhandledrejection', handleUnhandledRejection, true);
    return () => {
      window.removeEventListener('error', handleWindowError, true);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection, true);
    };
  }, []);

  return null;
}
