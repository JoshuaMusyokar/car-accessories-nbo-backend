import { createHash, randomBytes } from 'node:crypto';

/** A URL-safe random token with 256 bits of entropy (refresh tokens, email links). */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Tokens are stored as SHA-256 hashes, so a database leak does not leak usable tokens. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
