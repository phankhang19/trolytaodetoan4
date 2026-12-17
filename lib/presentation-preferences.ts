import type { TeacherProfile } from './types';

// UI font faces are optional local assets (npm run fonts:setup). Times New Roman is an explicit system/Word document face;
// direct PDF requires the corresponding licensed files. Arial migrates to Roboto.
export const SYSTEM_FONTS = ['Be Vietnam Pro', 'Inter', 'Roboto'] as const;
export const DOCUMENT_FONTS = ['Times New Roman', 'Be Vietnam Pro', 'Roboto'] as const;
export type SystemFont = typeof SYSTEM_FONTS[number];
export type DocumentFont = typeof DOCUMENT_FONTS[number];
export type ThemeMode = 'light' | 'dark' | 'system';
export function normalizeSystemFont(value: unknown): SystemFont {
  return value === 'Inter' || value === 'Roboto' ? value : value === 'Arial' ? 'Roboto' : 'Be Vietnam Pro';
}
export function normalizeDocumentFont(value: unknown): DocumentFont {
  return value === 'Be Vietnam Pro' ? value : value === 'Roboto' || value === 'Arial' ? 'Roboto' : 'Times New Roman';
}
function integerInRange(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}
export function normalizePresentation(profile?: Partial<TeacherProfile> | null) {
  return {
    themeMode: (profile?.themeMode === 'dark' || profile?.themeMode === 'light' ? profile.themeMode : 'system') as ThemeMode,
    systemFont: normalizeSystemFont(profile?.systemFont),
    systemFontSize: integerInRange(profile?.systemFontSize, 12, 20, 14),
    examFont: normalizeDocumentFont(profile?.examFont),
    examFontSize: integerInRange(profile?.examFontSize, 11, 16, 13)
  };
}
export const FONT_FILE_ROOT = '/fonts/';
export function getFontFileRoot(): string {
  try {
    const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
    const base = typeof metaEnv?.BASE_URL === 'string' && metaEnv.BASE_URL.trim() ? metaEnv.BASE_URL.trim() : '/';
    return `${base.replace(/\/+$/, '')}/fonts/`;
  } catch {
    return FONT_FILE_ROOT;
  }
}
export const BE_VIETNAM_FILES = {
  normal: 'BeVietnamPro-Regular.ttf', bold: 'BeVietnamPro-Bold.ttf',
  italics: 'BeVietnamPro-Italic.ttf', bolditalics: 'BeVietnamPro-BoldItalic.ttf'
} as const;
export const ROBOTO_PDF_FILES = {
  normal: 'Roboto-Regular.ttf', bold: 'Roboto-Medium.ttf', italics: 'Roboto-Italic.ttf', bolditalics: 'Roboto-MediumItalic.ttf'
} as const;
export function documentFontSize(value: unknown) { return integerInRange(value, 11, 16, 13); }
export const TIMES_PDF_FILES = { normal: 'TimesNewRoman-Regular.ttf', bold: 'TimesNewRoman-Bold.ttf', italics: 'TimesNewRoman-Italic.ttf', bolditalics: 'TimesNewRoman-BoldItalic.ttf' } as const;
export function fontCssFamily(name: SystemFont | DocumentFont): string { if(name === 'Times New Roman') return '"Times New Roman", "Noto Serif", Georgia, "DejaVu Serif", serif'; return `"${name}", "Be Vietnam Pro", "Noto Sans", "Segoe UI", Arial, sans-serif`; }
