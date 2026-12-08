import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { UserRole } from '@smart-fleet/shared/enums';
import { parseDurationToMs, type AppEnv } from '../src/config/env';
import { JwtTokenService } from '../src/modules/auth/jwt.service';
import { PasswordService } from '../src/modules/auth/password.service';

describe('PasswordService (node:crypto scrypt) & JwtTokenService', () => {
  describe('PasswordService', () => {
    const passwordService = new PasswordService();

    it('hashes passwords with scrypt$v=1$N=16384$r=8$p=1 and unique 16-byte random salts', async () => {
      const hashA = await passwordService.hashPassword('CairoFleet#2026');
      const hashB = await passwordService.hashPassword('CairoFleet#2026');

      expect(hashA).not.toBe(hashB);
      expect(hashA).toMatch(/^scrypt\$v=1\$N=16384\$r=8\$p=1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);

      const parts = hashA.split('$');
      expect(parts).toHaveLength(7);
      const salt = Buffer.from(parts[5] ?? '', 'base64');
      const derived = Buffer.from(parts[6] ?? '', 'base64');
      expect(salt.length).toBe(16);
      expect(derived.length).toBe(64);
    });

    it('verifies matching passwords and rejects wrong or malformed hashes safely', async () => {
      const stored = await passwordService.hashPassword('StrongPass_010!');

      await expect(passwordService.verifyPassword('StrongPass_010!', stored)).resolves.toBe(true);
      await expect(passwordService.verifyPassword('WrongPass_010!', stored)).resolves.toBe(false);
      await expect(passwordService.verifyPassword('', stored)).resolves.toBe(false);
      await expect(passwordService.verifyPassword('StrongPass_010!', 'not-a-valid-hash')).resolves.toBe(
        false,
      );
      await expect(
        passwordService.verifyPassword('StrongPass_010!', 'scrypt$v=1$N=16384$r=8$p=1$short$bad'),
      ).resolves.toBe(false);
    });

    it('rejects empty password on hashPassword and performs constant-time string comparison', async () => {
      await expect(passwordService.hashPassword('')).rejects.toThrow();

      expect(passwordService.timingSafeEqualStrings('csrf_token_abc123', 'csrf_token_abc123')).toBe(
        true,
      );
      expect(passwordService.timingSafeEqualStrings('csrf_token_abc123', 'csrf_token_abc124')).toBe(
        false,
      );
      expect(passwordService.timingSafeEqualStrings('short', 'much_longer_value')).toBe(false);
    });
  });

  describe('JwtTokenService', () => {
    const mockConfig = {
      get: (key: keyof AppEnv) => {
        const values: Partial<AppEnv> = {
          jwtAccessSecret: 'test_access_secret_at_least_32_characters_long_001',
          jwtRefreshSecret: 'test_refresh_secret_at_least_32_characters_long_002',
          jwtAccessTtl: '15m',
          jwtRefreshTtl: '30d',
        };
        return values[key];
      },
    } as unknown as ConfigService<AppEnv>;

    const jwtTokenService = new JwtTokenService(mockConfig);

    it('signs and verifies access JWT carrying { sub, role, type: "access" }', () => {
      const token = jwtTokenService.signAccessToken({
        id: '11111111-1111-4111-8111-111111111111',
        primaryRole: UserRole.DRIVER,
      });

      const payload = jwtTokenService.verifyAccessToken(token);
      expect(payload.sub).toBe('11111111-1111-4111-8111-111111111111');
      expect(payload.role).toBe(UserRole.DRIVER);
      expect(payload.type).toBe('access');
      expect(typeof payload.exp).toBe('number');
    });

    it('rejects tampered signatures, wrong secret, expired tokens, and non-access token types', () => {
      const validToken = jwtTokenService.signAccessToken({
        id: '11111111-1111-4111-8111-111111111111',
        primaryRole: UserRole.CUSTOMER,
      });

      const [header, body, sig] = validToken.split('.');
      const tampered = `${header}.${body}.${(sig ?? '').slice(0, -2)}AA`;
      expect(() => jwtTokenService.verifyAccessToken(tampered)).toThrow(UnauthorizedException);

      const wrongSecretToken = jwt.sign(
        { sub: '11111111-1111-4111-8111-111111111111', role: UserRole.ADMIN, type: 'access' },
        'different_secret_that_must_fail_verification_32_chars',
        { algorithm: 'HS256', expiresIn: '15m' },
      );
      expect(() => jwtTokenService.verifyAccessToken(wrongSecretToken)).toThrow(UnauthorizedException);

      const expiredToken = jwt.sign(
        { sub: '11111111-1111-4111-8111-111111111111', role: UserRole.CUSTOMER, type: 'access' },
        'test_access_secret_at_least_32_characters_long_001',
        { algorithm: 'HS256', expiresIn: -10 },
      );
      expect(() => jwtTokenService.verifyAccessToken(expiredToken)).toThrow(UnauthorizedException);

      const wrongTypeToken = jwt.sign(
        { sub: '11111111-1111-4111-8111-111111111111', role: UserRole.ADMIN, type: 'refresh' },
        'test_access_secret_at_least_32_characters_long_001',
        { algorithm: 'HS256', expiresIn: '15m' },
      );
      expect(() => jwtTokenService.verifyAccessToken(wrongTypeToken)).toThrow(UnauthorizedException);

      const unsignedHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString(
        'base64url',
      );
      const unsignedBody = Buffer.from(
        JSON.stringify({
          sub: '11111111-1111-4111-8111-111111111111',
          role: UserRole.ADMIN,
          type: 'access',
          exp: Math.floor(Date.now() / 1000) + 900,
        }),
      ).toString('base64url');
      const algNoneToken = `${unsignedHeader}.${unsignedBody}.`;
      expect(() => jwtTokenService.verifyAccessToken(algNoneToken)).toThrow(UnauthorizedException);
    });

    it('signs unitless numeric JWT_ACCESS_TTL="3600" as 3600 seconds (not 3600ms)', () => {
      const numericSecondsConfig = {
        get: (key: keyof AppEnv) => {
          const values: Partial<AppEnv> = {
            jwtAccessSecret: 'test_access_secret_at_least_32_characters_long_001',
            jwtAccessTtl: '3600',
          };
          return values[key];
        },
      } as unknown as ConfigService<AppEnv>;

      const service = new JwtTokenService(numericSecondsConfig);
      const token = service.signAccessToken({
        id: '11111111-1111-4111-8111-111111111111',
        primaryRole: UserRole.CUSTOMER,
      });

      const payload = service.verifyAccessToken(token);
      expect(typeof payload.iat).toBe('number');
      expect(typeof payload.exp).toBe('number');
      expect((payload.exp as number) - (payload.iat as number)).toBe(3600);
    });

    it('parses JWT TTL durations accurately and rejects invalid duration syntax', () => {
      expect(parseDurationToMs('15m', 'JWT_ACCESS_TTL')).toBe(900_000);
      expect(parseDurationToMs('30d', 'JWT_REFRESH_TTL')).toBe(2_592_000_000);
      expect(parseDurationToMs('3600', 'JWT_ACCESS_TTL')).toBe(3_600_000);
      expect(jwtTokenService.getAccessTtlSeconds()).toBe(900);
      expect(jwtTokenService.getRefreshTtlMs()).toBe(2_592_000_000);

      expect(() => parseDurationToMs('0m', 'JWT_ACCESS_TTL')).toThrow(/greater than zero/i);
      expect(() => parseDurationToMs('not-a-ttl', 'JWT_ACCESS_TTL')).toThrow(/positive duration/i);
    });
  });
});
