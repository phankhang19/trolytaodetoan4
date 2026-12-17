import type { ReactNode } from 'react';
import './globals.css';
import { AuthProvider } from '@/lib/auth-context';
import { ExamProvider } from '@/lib/exam-context';
import { ExtensionErrorGuard } from '@/components/extension-error-guard';

// React provider hierarchy retained from the former Next.js layout.
export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <>
      <ExtensionErrorGuard />
      <AuthProvider><ExamProvider>{children}</ExamProvider></AuthProvider>
    </>
  );
}
