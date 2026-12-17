'use strict';
// Test-only identity service fixture. Production always uses Google's endpoints and real signatures.
const crypto = require('node:crypto');
const config = require('../firebase-applet-config.json');
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kid = 'qa-google-key';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(provider = 'google.com', overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: 'RS256', kid });
  const payload = encode({ sub: 'qa-google-teacher', user_id: 'qa-google-teacher', email: 'qa@example.invalid', aud: config.projectId,
    iss: `https://securetoken.google.com/${config.projectId}`, iat: now - 5, exp: now + 3600,
    firebase: { sign_in_provider: provider }, ...overrides });
  const input = `${header}.${payload}`;
  return `${input}.${crypto.sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`;
}
async function withIdentityFixture(fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
      return Response.json({ [kid]: publicKey.export({type:'spki',format:'pem'}) }, { headers: { 'cache-control': 'max-age=300' } });
    }
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup?')) {
      try {
        const jwt = JSON.parse(init.body).idToken;
        const [a,b,c] = jwt.split('.');
        if (!crypto.verify('RSA-SHA256', Buffer.from(`${a}.${b}`), publicKey, Buffer.from(c,'base64url'))) return Response.json({}, {status:401});
        const claims = JSON.parse(Buffer.from(b,'base64url').toString());
        return Response.json({users:[{localId:claims.sub,email:claims.email,disabled:claims.qaDisabled===true}]});
      } catch { return Response.json({}, {status:400}); }
    }
    return originalFetch(input, init);
  };
  try { return await fn(token); } finally { globalThis.fetch = originalFetch; }
}
module.exports = { withIdentityFixture };
