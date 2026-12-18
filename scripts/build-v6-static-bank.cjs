'use strict';
/**
 * Builds verified static V6 bank assets under public/v6-bank/ for browser & GitHub Pages execution.
 * Splits large JSON/text files into UTF-8-boundary-safe chunks so CDN/Pages hosts serve reliably.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const serverBankDir = path.join(root, 'server-bank');
const outDir = path.join(root, 'public', 'v6-bank');

const BANK_CHUNK_TARGET_BYTES = 3_500_000; // ~3.5 MB per chunk -> 8 chunks for ~26.6 MB bank
const PROFILE_CHUNK_TARGET_BYTES = 2_500_000; // ~2.5 MB per chunk -> 2 chunks for profiles

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Finds the largest UTF-8 byte boundary <= maxEnd so no multi-byte UTF-8 character is split.
 */
function safeUtf8SliceEnd(buf, start, targetBytes) {
  let end = Math.min(buf.length, start + targetBytes);
  if (end >= buf.length) return buf.length;
  // Walk backwards at most 3 bytes if `buf[end]` is a UTF-8 continuation byte (10xxxxxx).
  while (end > start && (buf[end] & 0xc0) === 0x80) {
    end--;
  }
  if (end === start) {
    // Fallback shouldn't happen for valid UTF-8 with targetBytes >= 4
    end = Math.min(buf.length, start + targetBytes);
  }
  return end;
}

function writeChunkedFile(sourceBuf, prefix, ext, targetBytes) {
  const chunks = [];
  let offset = 0;
  let index = 0;
  while (offset < sourceBuf.length) {
    const end = safeUtf8SliceEnd(sourceBuf, offset, targetBytes);
    const slice = sourceBuf.subarray(offset, end);
    const fileName = `${prefix}-${String(index).padStart(3, '0')}.${ext}`;
    fs.writeFileSync(path.join(outDir, fileName), slice);
    chunks.push({
      file: fileName,
      byteLength: slice.length,
      sha256: sha256Hex(slice)
    });
    offset = end;
    index++;
  }
  return chunks;
}

function main() {
  const integrityPath = path.join(serverBankDir, 'bank-integrity-v6.json');
  const bankPath = path.join(serverBankDir, 'ngan_hang_toan4_v6.txt');
  const profilesPath = path.join(serverBankDir, 'matrix_library', 'profiles.json');
  const officialSourcesPath = path.join(serverBankDir, 'matrix_library', 'official_sources.json');
  const lessonCatalogPath = path.join(serverBankDir, 'danh_muc_bai_hoc_yccd_v5.json');
  const policyPath = path.join(root, 'lib', 'v6-periodic-policy.mjs');

  const integrity = JSON.parse(fs.readFileSync(integrityPath, 'utf8'));
  const expectedBankSha = integrity.sha256;
  const bankBuf = fs.readFileSync(bankPath);
  const actualBankSha = sha256Hex(bankBuf);
  if (actualBankSha !== expectedBankSha) {
    throw new Error(
      `Bank SHA-256 mismatch: expected ${expectedBankSha}, actual ${actualBankSha}. Cannot build static V6 bank.`
    );
  }

  const profilesBuf = fs.readFileSync(profilesPath);
  const officialSourcesBuf = fs.readFileSync(officialSourcesPath);
  const lessonCatalogBuf = fs.readFileSync(lessonCatalogPath);
  const policySrc = fs.readFileSync(policyPath, 'utf8');
  const releaseMatch = policySrc.match(/V6_ENGINE_RELEASE\s*=\s*['"]([^'"]+)['"]/);
  const engineRelease = releaseMatch ? releaseMatch[1] : 'v6.1.1';

  fs.mkdirSync(outDir, { recursive: true });
  for (const existing of fs.readdirSync(outDir)) {
    fs.unlinkSync(path.join(outDir, existing));
  }

  const bankChunks = writeChunkedFile(bankBuf, 'bank', 'txt', BANK_CHUNK_TARGET_BYTES);
  const profileChunks = writeChunkedFile(profilesBuf, 'profiles', 'txt', PROFILE_CHUNK_TARGET_BYTES);

  fs.writeFileSync(path.join(outDir, 'official_sources.json'), officialSourcesBuf);
  fs.writeFileSync(path.join(outDir, 'danh_muc_bai_hoc_yccd_v5.json'), lessonCatalogBuf);

  const manifest = {
    schemaVersion: 'math4-static-v6-manifest/1',
    engineRelease,
    repairRelease: integrity.repairRelease || '6.0.2',
    bundleKey: `${engineRelease}:${actualBankSha.slice(0, 16)}`,
    bank: {
      totalBytes: bankBuf.length,
      sha256: actualBankSha,
      chunks: bankChunks
    },
    profiles: {
      totalBytes: profilesBuf.length,
      sha256: sha256Hex(profilesBuf),
      chunks: profileChunks
    },
    officialSources: {
      file: 'official_sources.json',
      byteLength: officialSourcesBuf.length,
      sha256: sha256Hex(officialSourcesBuf)
    },
    lessonCatalog: {
      file: 'danh_muc_bai_hoc_yccd_v5.json',
      byteLength: lessonCatalogBuf.length,
      sha256: sha256Hex(lessonCatalogBuf)
    }
  };

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(
    `STATIC_V6_BANK_READY: ${bankChunks.length} bank chunks (${bankBuf.length} bytes), ${profileChunks.length} profile chunks, sha256=${actualBankSha.slice(0, 12)}...`
  );
}

main();
