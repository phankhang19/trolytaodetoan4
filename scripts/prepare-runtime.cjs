'use strict';
// Restore the two original large runtime assets byte-for-byte, without network access.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const root = path.resolve(__dirname, '..');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const expected = {
  'server-bank/ngan_hang_toan4_v6.txt': {bytes: 27801185, sha256: 'fd6d47480242a62f43e77def9c49de411bfd33df61a310de80f21b785e853bd3'},
  'server-bank/matrix_library/profiles.json': {bytes: 4381165, sha256: '0e45fbcbdc20e6ce5d5480258387eeaa4cbb604724e218ff5e4069df189047e2'}
};
function prepareRuntime() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'runtime-data/manifest.json'), 'utf8'));
  if (manifest.schema !== 1 || !Array.isArray(manifest.files) || manifest.files.length !== Object.keys(expected).length) throw new Error('Invalid runtime-data manifest');
  const seen = new Set();
  const restored = [];
  for (const entry of manifest.files) {
    const original = expected[entry.path];
    if (!original || seen.has(entry.path) || entry.bytes !== original.bytes || entry.sha256 !== original.sha256 || entry.encoding !== 'gzip+base64') throw new Error('Unexpected runtime asset: '+entry.path);
    seen.add(entry.path);
    const dest = path.join(root, entry.path);
    if (fs.existsSync(dest)) {
      const existing = fs.readFileSync(dest);
      if (existing.length === original.bytes && sha(existing) === original.sha256) { restored.push({path: entry.path, status: 'verified'}); continue; }
    }
    if (!Array.isArray(entry.chunks) || !entry.chunks.length) throw new Error('Missing chunks: '+entry.path);
    const seenChunks = new Set();
    const encoded = entry.chunks.map(chunk => {
      if (!/^runtime-data\/(questions|matrices)-[0-9]{3}\.b64\.txt$/.test(chunk.path) || seenChunks.has(chunk.path)) throw new Error('Invalid chunk path: '+chunk.path);
      seenChunks.add(chunk.path);
      const raw = fs.readFileSync(path.join(root, chunk.path));
      // Allow equivalent CRLF/LF conversions by import editors; verify normalized bytes.
      const text = raw.toString('ascii').replace(/\r\n/g, '\n');
      if (sha(Buffer.from(text, 'ascii')) !== chunk.sha256) throw new Error('Corrupt chunk: '+chunk.path);
      return text.replace(/\s/g, '');
    }).join('');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4) throw new Error('Invalid Base64 data: '+entry.path);
    const data = zlib.gunzipSync(Buffer.from(encoded, 'base64'), {maxOutputLength: original.bytes});
    if (data.length !== original.bytes || sha(data) !== original.sha256) throw new Error('SHA-256 mismatch: '+entry.path);
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    const temp = dest + '.restore-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
    try { fs.writeFileSync(temp, data); fs.renameSync(temp, dest); }
    finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
    restored.push({path: entry.path, status: 'restored'});
  }
  console.log('[V6.1.1 runtime] '+restored.map(x=>x.path+': '+x.status).join('; '));
  return restored;
}
if (require.main === module) {
  try { prepareRuntime(); }
  catch (err) { console.error('[V6.1.1 runtime] Startup stopped: '+err.message); process.exitCode = 1; }
}
module.exports = { prepareRuntime };
