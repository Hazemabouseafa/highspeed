import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';

const SCRYPT_ALGORITHM = 'scrypt';
const SCRYPT_VERSION = 'v=1';
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+=*$/;

function deriveScryptKey(
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

function parseParamToken(token: string | undefined, expectedPrefix: string): number | null {
  if (!token || !token.startsWith(expectedPrefix)) {
    return null;
  }
  const num = Number(token.slice(expectedPrefix.length));
  if (!Number.isSafeInteger(num) || num <= 0) {
    return null;
  }
  return num;
}

function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

@Injectable()
export class PasswordService {
  async hashPassword(password: string): Promise<string> {
    if (typeof password !== 'string' || password.length === 0) {
      throw new Error('Password must be a non-empty string');
    }
    if (password.length > 1024) {
      throw new Error('Password exceeds maximum allowed length');
    }

    const salt = randomBytes(SCRYPT_SALT_BYTES);
    const derived = await deriveScryptKey(password, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: SCRYPT_MAXMEM,
    });

    return [
      SCRYPT_ALGORITHM,
      SCRYPT_VERSION,
      `N=${SCRYPT_N}`,
      `r=${SCRYPT_R}`,
      `p=${SCRYPT_P}`,
      salt.toString('base64'),
      derived.toString('base64'),
    ].join('$');
  }

  async verifyPassword(password: string, storedHash: string): Promise<boolean> {
    if (
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > 1024 ||
      typeof storedHash !== 'string'
    ) {
      return false;
    }

    const parts = storedHash.split('$');
    if (parts.length !== 7) {
      return false;
    }

    const [algorithm, version, nToken, rToken, pToken, saltB64, hashB64] = parts;
    if (algorithm !== SCRYPT_ALGORITHM || version !== SCRYPT_VERSION) {
      return false;
    }

    const N = parseParamToken(nToken, 'N=');
    const r = parseParamToken(rToken, 'r=');
    const p = parseParamToken(pToken, 'p=');
    if (
      N === null ||
      r === null ||
      p === null ||
      !isPowerOfTwo(N) ||
      N < 1024 ||
      N > 65536 ||
      r > 32 ||
      p > 16
    ) {
      return false;
    }

    if (!saltB64 || !hashB64 || !BASE64_PATTERN.test(saltB64) || !BASE64_PATTERN.test(hashB64)) {
      return false;
    }

    const salt = Buffer.from(saltB64, 'base64');
    const expectedHash = Buffer.from(hashB64, 'base64');
    if (salt.length < 8 || expectedHash.length !== SCRYPT_KEYLEN) {
      return false;
    }

    try {
      const maxmem = Math.max(SCRYPT_MAXMEM, 128 * N * r * 2);
      const derived = await deriveScryptKey(password, salt, expectedHash.length, {
        N,
        r,
        p,
        maxmem,
      });
      if (derived.length !== expectedHash.length) {
        return false;
      }
      return timingSafeEqual(derived, expectedHash);
    } catch {
      return false;
    }
  }

  timingSafeEqualStrings(a: string, b: string): boolean {
    if (typeof a !== 'string' || typeof b !== 'string') {
      return false;
    }
    const digestA = createHash('sha256').update(a).digest();
    const digestB = createHash('sha256').update(b).digest();
    return timingSafeEqual(digestA, digestB);
  }

  sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  generateOpaqueToken(byteLength = 48): string {
    return randomBytes(byteLength).toString('base64url');
  }
}
