import { readFileSync } from 'node:fs';
import { sign } from 'node:crypto';

export async function asc(method, path, body) {
  if (!/^\/v[12]\//.test(path)) throw new Error('Expected an App Store Connect resource path.');
  const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_FILE } = process.env;
  if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_KEY_FILE) throw new Error('App Store Connect credentials are missing.');
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg: 'ES256', kid: ASC_KEY_ID, typ: 'JWT' })}.${encode({ iss: ASC_ISSUER_ID, iat: now, exp: now + 1100, aud: 'appstoreconnect-v1' })}`;
  const signature = sign('sha256', Buffer.from(input), { key: readFileSync(ASC_KEY_FILE), dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method, headers: { Authorization: `Bearer ${input}.${signature}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`App Store Connect ${response.status}: ${(result.errors ?? []).map(e => `${e.code}: ${e.detail ?? e.title}`).join('; ')}`);
  return result;
}
