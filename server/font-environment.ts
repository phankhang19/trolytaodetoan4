/** Optional local fontconfig setup; missing or read-only font cache cannot stop the app. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

if (process.platform === 'linux' && !process.env.FONTCONFIG_FILE) {
  try {
    const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const folder = resolve(process.cwd(), '.runtime-cache');
    mkdirSync(folder, { recursive: true });
    const file = resolve(folder, 'fonts.conf');
    writeFileSync(file, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><dir>${esc(resolve(process.cwd(), 'public/fonts'))}</dir><cachedir>${esc(resolve(folder, 'fontcache'))}</cachedir></fontconfig>`);
    process.env.FONTCONFIG_FILE = file;
  } catch {
    // Fall back to system fontconfig instead of producing a blank Preview.
    console.warn('[fonts] Optional font cache unavailable; using system fonts.');
  }
}
