import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const releaseVersionPattern = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/;

export function verifyReleaseArchive(archive, { version, expectedVersion, sha256, signature, publicKey }) {
  if (!Buffer.isBuffer(archive) || archive.length < 4 || archive[0] !== 0x50 || archive[1] !== 0x4b) {
    throw new Error('Release is not a ZIP archive.');
  }
  if (typeof version !== 'string' || !releaseVersionPattern.test(version) || version !== expectedVersion) {
    throw new Error('Release version does not match the approved version.');
  }
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Release digest is invalid.');
  }
  if (typeof signature !== 'string' || !/^[A-Za-z0-9_-]{80,100}$/.test(signature)) {
    throw new Error('Release signature is invalid.');
  }
  if (typeof publicKey !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(publicKey)) {
    throw new Error('Pinned update public key is invalid.');
  }

  const digest = createHash('sha256').update(archive).digest();
  const expectedDigest = Buffer.from(sha256, 'hex');
  if (!timingSafeEqual(digest, expectedDigest)) throw new Error('Release digest verification failed.');

  let key;
  try {
    key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  } catch {
    throw new Error('Pinned update public key could not be parsed.');
  }
  const signatureBytes = Buffer.from(signature, 'base64url');
  if (!verify(null, digest, key, signatureBytes)) throw new Error('Release signature verification failed.');
  return { version, sha256 };
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const [archivePath, version, sha256, signature, publicKey] = process.argv.slice(2);
  if (!archivePath || !version || !sha256 || !signature || !publicKey) {
    throw new Error('Usage: node verify-release.mjs <archive> <version> <sha256> <signature> <public-key>');
  }
  const archive = await readFile(archivePath);
  verifyReleaseArchive(archive, { version, expectedVersion: version, sha256, signature, publicKey });
}
