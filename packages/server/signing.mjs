// What a bundle signature is: ECDSA on P-256 with SHA-256, DER, base64, over the text of `signedText`.
// The phones check the same text: MatchTrust in packages/ios/MatchUI/MatchBundleStore.swift and
// packages/android/src/main/kotlin/match/MatchTrust.kt. All three run test/signing.vectors.json.
//
// The sha256 stands for the whole file, so its build stamp, `requires` and collections are signed too. The id
// is there so that one screen's build cannot be served as another's.

import crypto from 'node:crypto';

export const signedText = (id, sha256) => `match-bundle-v1\n${id}\n${sha256}`;

export function newKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { pem: privateKey.export({ type: 'pkcs8', format: 'pem' }), publicKey: publicText(publicKey) };
}

export function readKey(pem) {
  const key = crypto.createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('a signing key is an EC key on P-256 (match sign --new-key makes one)');
  }
  return key;
}

/** The public half as the apps take it: base64 of its DER (SubjectPublicKeyInfo). */
export function publicText(key) {
  const pub = key.type === 'private' ? crypto.createPublicKey(key) : key;
  return pub.export({ type: 'spki', format: 'der' }).toString('base64');
}

export const sign = (key, id, sha256) => crypto.sign('sha256', Buffer.from(signedText(id, sha256)), key).toString('base64');

export function verify(publicKey, id, sha256, signature) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' });
    return crypto.verify('sha256', Buffer.from(signedText(id, sha256)), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}
