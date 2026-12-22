// Generates a VAPID (RFC 8292) ES256 key pair for the secret store. EMS generates these itself; they
// are not vendor-issued. Prints JSON to stdout: publicKey = base64url uncompressed P-256 point (the
// `k=` value and the browser applicationServerKey), privateKey = base64url PKCS8 DER.
// Store the output in the secret store; never commit it or paste it into logs.
import { generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const jwk = publicKey.export({ format: 'jwk' });
const point = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(jwk.x, 'base64url'),
  Buffer.from(jwk.y, 'base64url'),
]);
const out = {
  publicKey: point.toString('base64url'),
  privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
};
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
