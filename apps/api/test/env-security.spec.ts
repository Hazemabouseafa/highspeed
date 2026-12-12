import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { validateEnv } from '../src/config/env';

const VALID_PROD_ENV = {
  NODE_ENV: 'production',
  PORT: '4000',
  DATABASE_URL: 'postgresql://fleet_prod:StrongRandomPass_98765@postgres:5432/smart_fleet_prod',
  REDIS_URL: 'redis://:StrongRandomRedisPass_98765@redis:6379',
  CORS_ORIGINS: 'https://fleet.example.com,https://admin.fleet.example.com',
  GPS_PROVIDER: 'itrack',
  APP_TIMEZONE: 'Africa/Cairo',
  DEFAULT_CURRENCY: 'EGP',
  DEFAULT_LOCALE: 'ar',
  JWT_ACCESS_SECRET: 'prod_access_secret_at_least_32_characters_long_001',
  JWT_REFRESH_SECRET: 'prod_refresh_secret_at_least_32_characters_long_002',
};

describe('Environment & Production Security Guards (env.ts)', () => {
  it('accepts valid production config and enforces Africa/Cairo + EGP defaults', () => {
    const parsed = validateEnv(VALID_PROD_ENV);

    expect(parsed.nodeEnv).toBe('production');
    expect(parsed.port).toBe(4000);
    expect(parsed.appTimezone).toBe('Africa/Cairo');
    expect(parsed.defaultCurrency).toBe('EGP');
    expect(parsed.gpsProvider).toBe('itrack');
    expect(parsed.corsOrigins).toEqual([
      'https://fleet.example.com',
      'https://admin.fleet.example.com',
    ]);
    expect(parsed.cookieSecure).toBe(true);
  });

  it('accepts GPS_PROVIDER=manual in production and defaults omitted production GPS_PROVIDER to manual', () => {
    const explicitManual = validateEnv({
      ...VALID_PROD_ENV,
      GPS_PROVIDER: 'manual',
    });
    expect(explicitManual.gpsProvider).toBe('manual');

    const uppercaseManual = validateEnv({
      ...VALID_PROD_ENV,
      GPS_PROVIDER: 'MANUAL',
    });
    expect(uppercaseManual.gpsProvider).toBe('manual');

    const omittedProd = { ...VALID_PROD_ENV } as Record<string, string>;
    delete omittedProd.GPS_PROVIDER;
    const defaultedManual = validateEnv(omittedProd);
    expect(defaultedManual.gpsProvider).toBe('manual');

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        GPS_PROVIDER: 'unknown_provider',
      }),
    ).toThrow(/GPS_PROVIDER/);
  });

  it('rejects GPS_PROVIDER=mock when NODE_ENV=production', () => {
    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        GPS_PROVIDER: 'mock',
      }),
    ).toThrow(/GPS_PROVIDER=mock/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        GPS_PROVIDER: 'MOCK',
      }),
    ).toThrow(/GPS_PROVIDER=mock/i);
  });

  it('rejects missing, short, placeholder, or identical JWT secrets when NODE_ENV=production', () => {
    const missingAccess = { ...VALID_PROD_ENV } as Record<string, string>;
    delete missingAccess.JWT_ACCESS_SECRET;
    expect(() => validateEnv(missingAccess)).toThrow(/JWT_ACCESS_SECRET/i);

    const missingRefresh = { ...VALID_PROD_ENV } as Record<string, string>;
    delete missingRefresh.JWT_REFRESH_SECRET;
    expect(() => validateEnv(missingRefresh)).toThrow(/JWT_REFRESH_SECRET/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        JWT_ACCESS_SECRET: 'too_short',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        JWT_REFRESH_SECRET: 'CHANGE_ME_GENERATE_WITH_OPENSSL_RAND_HEX_32',
      }),
    ).toThrow(/JWT_REFRESH_SECRET/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        JWT_REFRESH_SECRET: VALID_PROD_ENV.JWT_ACCESS_SECRET,
      }),
    ).toThrow(/different|distinct/i);
  });

  it('rejects wildcard CORS_ORIGINS or placeholder database/redis credentials in production', () => {
    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        CORS_ORIGINS: '*',
      }),
    ).toThrow(/CORS_ORIGINS/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        DATABASE_URL: 'postgresql://fleet:CHANGE_ME_PASS@postgres:5432/db',
      }),
    ).toThrow(/DATABASE_URL/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        REDIS_URL: 'redis://:CHANGE_ME_REDIS_PASS@redis:6379',
      }),
    ).toThrow(/REDIS_URL/i);
  });

  it('falls back cleanly when PORT or API_PORT is empty string', () => {
    const emptyPort = validateEnv({
      ...VALID_PROD_ENV,
      PORT: '',
      API_PORT: '',
    });
    expect(emptyPort.port).toBe(4000);

    const emptyPortWithApiPort = validateEnv({
      ...VALID_PROD_ENV,
      PORT: '',
      API_PORT: '4500',
    });
    expect(emptyPortWithApiPort.port).toBe(4500);
  });

  it('permits GPS_PROVIDER=mock in development with Egypt/EGP/Africa/Cairo defaults', () => {
    const devEnv = validateEnv({
      NODE_ENV: 'development',
      API_PORT: '4000',
      DATABASE_URL: 'postgresql://fleet:fleet_dev_password@127.0.0.1:5432/smart_fleet?schema=public',
      REDIS_URL: 'redis://:fleet_dev_redis_password@127.0.0.1:6379',
      CORS_ORIGINS: 'http://localhost:3000',
      GPS_PROVIDER: 'mock',
      JWT_ACCESS_SECRET: 'dev_local_only_access_secret_replace_in_production_32chars',
      JWT_REFRESH_SECRET: 'dev_local_only_refresh_secret_replace_in_production_32chars',
    });

    expect(devEnv.nodeEnv).toBe('development');
    expect(devEnv.port).toBe(4000);
    expect(devEnv.gpsProvider).toBe('mock');
    expect(devEnv.appTimezone).toBe('Africa/Cairo');
    expect(devEnv.defaultCurrency).toBe('EGP');
    expect(devEnv.cookieSecure).toBe(false);
  });

  it('normalizes CORS_ORIGINS entries to canonical URL origins by stripping trailing slashes', () => {
    const parsed = validateEnv({
      ...VALID_PROD_ENV,
      CORS_ORIGINS: 'https://fleet.example.com/, http://localhost:3000/subpath',
    });

    expect(parsed.corsOrigins).toEqual(['https://fleet.example.com', 'http://localhost:3000']);
  });

  it('supports COOKIE_SECURE=auto for Coolify HTTP/HTTPS reverse proxies and rejects invalid flags', () => {
    const autoParsed = validateEnv({
      ...VALID_PROD_ENV,
      COOKIE_SECURE: 'auto',
    });
    expect(autoParsed.cookieSecureMode).toBe('auto');
    expect(autoParsed.cookieSecure).toBe(true);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        COOKIE_SECURE: 'invalid_flag',
      }),
    ).toThrow(/COOKIE_SECURE/);
  });
});

function walkSourceFiles(
  dir: string,
  extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs'],
): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results.sort();
}

const FORBIDDEN_WEB_SERVER_SECRETS =
  /\b(?:ITRACK_API_KEY|ITRACK_USERNAME|ITRACK_PASSWORD|ITRACK_WEBHOOK_SECRET|ITRACK_BASE_URL|ITRACK_AUTH_MODE|PAYMENT_WEBHOOK_SECRET|GOOGLE_MAPS_SERVER_API_KEY|JWT_SECRET|JWT_REFRESH_SECRET|JWT_ACCESS_SECRET)\b/;

const HTTP_METHOD_DECORATORS = new Set(['Get', 'Post', 'Patch', 'Put', 'Delete', 'All']);

function lineNumberAt(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function getCalleeTerminalName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) {
    return expr.text;
  }
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text;
  }
  if (ts.isElementAccessExpression(expr) && ts.isStringLiteralLike(expr.argumentExpression)) {
    return expr.argumentExpression.text;
  }
  return null;
}

/**
 * Scans API TypeScript source for unsafe Prisma raw SQL patterns:
 * - `$queryRawUnsafe` / `$executeRawUnsafe` identifiers or property/element access
 * - `Prisma.raw` / `Prisma['raw']`
 * - Non-tagged `$queryRaw(...)` / `$executeRaw(...)` call expressions (all raw queries must be tagged templates)
 */
export function scanApiSqlSafety(
  source: string,
  filePath = 'sample.ts',
): { taggedCalls: number; violations: string[] } {
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  let taggedCalls = 0;

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      if (node.text === '$queryRawUnsafe' || node.text === '$executeRawUnsafe') {
        violations.push(`${filePath}:${lineNumberAt(sf, node.getStart(sf))}: ${node.text} is forbidden`);
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      if (getCalleeTerminalName(node.expression) === 'Prisma' && node.name.text === 'raw') {
        violations.push(`${filePath}:${lineNumberAt(sf, node.getStart(sf))}: Prisma.raw is forbidden`);
      }
    } else if (ts.isElementAccessExpression(node)) {
      if (ts.isStringLiteralLike(node.argumentExpression)) {
        const key = node.argumentExpression.text;
        if (key === '$queryRawUnsafe' || key === '$executeRawUnsafe') {
          violations.push(`${filePath}:${lineNumberAt(sf, node.getStart(sf))}: ${key} is forbidden`);
        } else if (getCalleeTerminalName(node.expression) === 'Prisma' && key === 'raw') {
          violations.push(`${filePath}:${lineNumberAt(sf, node.getStart(sf))}: Prisma['raw'] is forbidden`);
        }
      }
    } else if (ts.isCallExpression(node)) {
      const name = getCalleeTerminalName(node.expression);
      if (name === '$queryRaw' || name === '$executeRaw') {
        violations.push(
          `${filePath}:${lineNumberAt(sf, node.getStart(sf))}: non-tagged ${name}(...) call is forbidden; use tagged template literal`,
        );
      }
    } else if (ts.isTaggedTemplateExpression(node)) {
      const name = getCalleeTerminalName(node.tag);
      if (name === '$queryRaw' || name === '$executeRaw') {
        taggedCalls += 1;
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return { taggedCalls, violations };
}

function isAllowedDbWrapperPassThrough(node: ts.CallExpression, relPath: string): boolean {
  if (relPath.replace(/\\/g, '/') !== 'apps/worker/src/common/db.ts') {
    return false;
  }
  if (!ts.isPropertyAccessExpression(node.expression) || !ts.isIdentifier(node.expression.expression)) {
    return false;
  }
  const receiverName = node.expression.expression.text;
  if (receiverName !== 'pool' && receiverName !== 'client') {
    return false;
  }
  const arg0 = node.arguments[0];
  if (!arg0 || !ts.isIdentifier(arg0) || arg0.text !== 'sql' || node.arguments.length !== 2) {
    return false;
  }

  let current: ts.Node | undefined = node.parent;
  let insideQueryMethod = false;
  let insideCreateWorkerPgPool = false;
  while (current) {
    if (
      ts.isMethodDeclaration(current) &&
      ts.isIdentifier(current.name) &&
      current.name.text === 'query' &&
      current.parameters[0] &&
      ts.isIdentifier(current.parameters[0].name) &&
      current.parameters[0].name.text === 'sql'
    ) {
      insideQueryMethod = true;
    }
    if (
      ts.isFunctionDeclaration(current) &&
      current.name?.text === 'createWorkerPgPool'
    ) {
      insideCreateWorkerPgPool = true;
    }
    current = current.parent;
  }

  return insideQueryMethod && insideCreateWorkerPgPool;
}

/**
 * Scans worker TypeScript source for all `.query(...)` / `.query<T>(...)` calls:
 * - Enforces that every SQL-executing call passes a static string or no-substitution template literal
 *   (no `${...}` interpolation, no `+` concatenation, no dynamic identifiers/expressions)
 * - Explicitly allowlists only the 2 parameterized `pool.query(sql, params)` / `client.query(sql, params)`
 *   pass-throughs in `apps/worker/src/common/db.ts`.
 */
export function scanWorkerSqlQueries(
  source: string,
  relPath: string,
): { totalCalls: number; wrapperPassThroughs: number; sqlExecCalls: number; violations: string[] } {
  const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  let totalCalls = 0;
  let wrapperPassThroughs = 0;
  let sqlExecCalls = 0;

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && getCalleeTerminalName(node.expression) === 'query') {
      const isMemberCall =
        ts.isPropertyAccessExpression(node.expression) ||
        ts.isElementAccessExpression(node.expression);
      if (isMemberCall) {
        totalCalls += 1;
        if (isAllowedDbWrapperPassThrough(node, relPath)) {
          wrapperPassThroughs += 1;
        } else {
          sqlExecCalls += 1;
          const arg0 = node.arguments[0];
          const line = lineNumberAt(sf, node.getStart(sf));
          if (!arg0) {
            violations.push(`${relPath}:${line}: .query() called without SQL argument`);
          } else if (ts.isTemplateExpression(arg0)) {
            violations.push(`${relPath}:${line}: unparameterized template interpolation \${...} in .query()`);
          } else if (!ts.isStringLiteral(arg0) && !ts.isNoSubstitutionTemplateLiteral(arg0)) {
            violations.push(
              `${relPath}:${line}: non-literal SQL expression (${ts.SyntaxKind[arg0.kind]}) in .query()`,
            );
          } else if (arg0.text.includes('${')) {
            violations.push(`${relPath}:${line}: literal contains suspicious \${ interpolation marker`);
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return { totalCalls, wrapperPassThroughs, sqlExecCalls, violations };
}

export function scanWebClientSecurity(source: string, relPath: string): string[] {
  const violations: string[] = [];
  if (/\blocalStorage\b/.test(source)) {
    violations.push(`${relPath}: localStorage reference is forbidden`);
  }
  const secretMatch = source.match(FORBIDDEN_WEB_SERVER_SECRETS);
  if (secretMatch) {
    violations.push(`${relPath}: server secret reference ${secretMatch[0]} is forbidden`);
  }
  return violations;
}

interface ParsedDecorator {
  name: string;
  args: readonly ts.Expression[];
  firstStringArg?: string;
}

function parseDecorator(decorator: ts.Decorator, sf: ts.SourceFile): ParsedDecorator {
  const expr = decorator.expression;
  if (ts.isCallExpression(expr)) {
    const name = getCalleeTerminalName(expr.expression) ?? expr.expression.getText(sf);
    const arg0 = expr.arguments[0];
    const firstStringArg = arg0 && ts.isStringLiteralLike(arg0) ? arg0.text : undefined;
    return { name, args: expr.arguments, firstStringArg };
  }
  if (ts.isIdentifier(expr)) {
    return { name: expr.text, args: [] };
  }
  return { name: expr.getText(sf), args: [] };
}

/**
 * Parses NestJS controllers via TypeScript AST so each `@Controller` class and each
 * handler method (`@Get`, `@Post`, `@Put`, `@Patch`, `@Delete`, `@All`, plus `@HttpCode`, etc.)
 * only evaluates its own contiguous decorator block with zero adjacent-method bleed.
 */
export function scanControllerRbac(
  source: string,
  filePath = 'sample.controller.ts',
): {
  controllerClasses: number;
  totalRoutes: number;
  publicRoutes: string[];
  protectedRoutes: string[];
  unprotectedRoutes: string[];
  orphanRouteDecorators: string[];
} {
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
  let controllerClasses = 0;
  let totalRoutes = 0;
  const publicRoutes: string[] = [];
  const protectedRoutes: string[] = [];
  const unprotectedRoutes: string[] = [];
  const orphanRouteDecorators: string[] = [];
  let matchedHttpDecorators = 0;
  let totalHttpDecorators = 0;

  const countAllHttpDecorators = (node: ts.Node): void => {
    if (ts.isDecorator(node)) {
      const parsed = parseDecorator(node, sf);
      if (HTTP_METHOD_DECORATORS.has(parsed.name)) {
        totalHttpDecorators += 1;
      }
    }
    ts.forEachChild(node, countAllHttpDecorators);
  };
  countAllHttpDecorators(sf);

  for (const statement of sf.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    const classDecorators = (ts.getDecorators(statement) ?? []).map((d) => parseDecorator(d, sf));
    const controllerDec = classDecorators.find((d) => d.name === 'Controller');
    if (!controllerDec) continue;

    controllerClasses += 1;
    const rawCtrlPath = controllerDec.firstStringArg ?? '';
    const ctrlPublic = classDecorators.some((d) => d.name === 'Public');
    const ctrlHasRoles = classDecorators.some((d) => d.name === 'Roles' && d.args.length > 0);
    const ctrlHasPerms = classDecorators.some(
      (d) => d.name === 'RequirePermissions' && d.args.length > 0,
    );

    for (const member of statement.members) {
      if (!ts.isMethodDeclaration(member)) continue;
      const methodDecorators = (ts.getDecorators(member) ?? []).map((d) => parseDecorator(d, sf));
      const httpDecorators = methodDecorators.filter((d) => HTTP_METHOD_DECORATORS.has(d.name));
      if (httpDecorators.length === 0) continue;

      matchedHttpDecorators += httpDecorators.length;
      const methodPublic = methodDecorators.some((d) => d.name === 'Public');
      const methodHasRoles = methodDecorators.some((d) => d.name === 'Roles' && d.args.length > 0);
      const methodHasPerms = methodDecorators.some(
        (d) => d.name === 'RequirePermissions' && d.args.length > 0,
      );

      const isPublic = ctrlPublic || methodPublic;
      const hasRoles = ctrlHasRoles || methodHasRoles;
      const hasPerms = ctrlHasPerms || methodHasPerms;

      for (const httpDec of httpDecorators) {
        totalRoutes += 1;
        const methodPath = httpDec.firstStringArg ?? '';
        const normalizedPath = `/${rawCtrlPath}/${methodPath}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
        const routeKey = `${httpDec.name.toUpperCase()} ${normalizedPath}`;

        if (isPublic) {
          publicRoutes.push(routeKey);
        } else if (!hasRoles || !hasPerms) {
          unprotectedRoutes.push(routeKey);
        } else {
          protectedRoutes.push(routeKey);
        }
      }
    }
  }

  if (matchedHttpDecorators !== totalHttpDecorators) {
    orphanRouteDecorators.push(
      `${filePath}: ${totalHttpDecorators - matchedHttpDecorators} HTTP route decorator(s) outside @Controller methods`,
    );
  }

  return {
    controllerClasses,
    totalRoutes,
    publicRoutes,
    protectedRoutes,
    unprotectedRoutes,
    orphanRouteDecorators,
  };
}

describe('Phase 6 Static Security & Controller RBAC Audit', () => {
  const repoRoot = path.resolve(__dirname, '../../..');

  it('static scanner self-checks catch Prisma.raw, non-tagged $queryRaw(), generic worker .query<T>() interpolation/concatenation, server secrets, and adjacent-method RBAC bleed', () => {
    const unsafeApiSample = `
      import { Prisma } from '@prisma/client';
      export async function badQueries(prisma: any, table: string, id: string) {
        await prisma.$queryRawUnsafe('SELECT * FROM users');
        await prisma.$executeRawUnsafe('DELETE FROM users');
        await prisma.$queryRaw('SELECT * FROM users WHERE id = ' + id);
        await prisma.$executeRaw(\`DELETE FROM users WHERE id = \${id}\`);
        await prisma.$queryRaw<Array<{ id: string }>>('SELECT id FROM users');
        await prisma.$queryRaw\`SELECT * FROM \${Prisma.raw(table)}\`;
      }
    `;
    const unsafeApiRes = scanApiSqlSafety(unsafeApiSample, 'unsafe.ts');
    expect(unsafeApiRes.violations).toHaveLength(6);

    const safeApiSample = `
      export interface RawTx {
        $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
      }
      export async function goodQuery(tx: RawTx, id: string) {
        if (typeof tx.$queryRaw !== 'function') return [];
        return tx.$queryRaw<Array<{ id: string }>>\`SELECT id FROM users WHERE id = \${id}::uuid\`;
      }
    `;
    const safeApiRes = scanApiSqlSafety(safeApiSample, 'safe.ts');
    expect(safeApiRes.taggedCalls).toBe(1);
    expect(safeApiRes.violations).toEqual([]);

    const unsafeWorkerSample = `
      export async function badWorkerQueries(db: any, id: string, table: string) {
        await db.query<{ id: string }>(\`SELECT id FROM \${table} WHERE id = $1\`, [id]);
        await db.query<Array<{ id: string }>>('SELECT id FROM users WHERE id = ' + id);
        const dynamicSql = 'SELECT 1';
        await db.query(dynamicSql);
      }
    `;
    const unsafeWorkerRes = scanWorkerSqlQueries(unsafeWorkerSample, 'apps/worker/src/jobs/bad.ts');
    expect(unsafeWorkerRes.totalCalls).toBe(3);
    expect(unsafeWorkerRes.violations).toHaveLength(3);

    const unsafeDbTsSample = `
      export function createWorkerPgPool() {
        return {
          async query<T>(sql: string, params?: unknown[]) {
            return pool.query<T>(sql, params ? [...params] : undefined);
          },
          async sneaky(x: string) {
            return pool.query('SELECT ' + x);
          },
        };
      }
    `;
    const dbTsCheck = scanWorkerSqlQueries(unsafeDbTsSample, 'apps/worker/src/common/db.ts');
    expect(dbTsCheck.wrapperPassThroughs).toBe(1);
    expect(dbTsCheck.sqlExecCalls).toBe(1);
    expect(dbTsCheck.violations).toHaveLength(1);

    expect(
      scanWebClientSecurity('const s = process.env.ITRACK_WEBHOOK_SECRET;', 'a.ts'),
    ).toHaveLength(1);
    expect(
      scanWebClientSecurity('const u = process.env.ITRACK_USERNAME;', 'b.ts'),
    ).toHaveLength(1);
    expect(
      scanWebClientSecurity(
        'const k = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY; const x = PAYMENT_STATUS_META;',
        'ok.ts',
      ),
    ).toEqual([]);

    const bleedControllerSample = `
      @Public()
      @Controller('health-demo')
      export class PublicCtrl {
        @Get('ok')
        ok() {}
      }

      @Controller('bleed-demo')
      export class BleedCtrl {
        @Get('unprotected-above')
        unprotectedAbove() {}

        @Public()
        @Get('public-middle')
        @HttpCode(200)
        publicMiddle() {}

        @Post('seeded')
        @Roles(UserRole.ADMIN)
        @RequirePermissions(PERMISSIONS.AUDIT_READ)
        seeded() {}

        @Get('unprotected-below')
        unprotectedBelow() {}

        @Post('roles-only')
        @Roles(UserRole.ADMIN)
        rolesOnly() {}

        @Public()
        @All('public-below')
        publicBelow() {}
      }
    `;
    const rbacRes = scanControllerRbac(bleedControllerSample, 'bleed.controller.ts');
    expect(rbacRes.controllerClasses).toBe(2);
    expect(rbacRes.totalRoutes).toBe(7);
    expect(rbacRes.publicRoutes).toEqual([
      'GET /health-demo/ok',
      'GET /bleed-demo/public-middle',
      'ALL /bleed-demo/public-below',
    ]);
    expect(rbacRes.protectedRoutes).toEqual(['POST /bleed-demo/seeded']);
    expect(rbacRes.unprotectedRoutes).toEqual([
      'GET /bleed-demo/unprotected-above',
      'GET /bleed-demo/unprotected-below',
      'POST /bleed-demo/roles-only',
    ]);
    expect(rbacRes.orphanRouteDecorators).toEqual([]);
  });

  it('guarantees zero unsafe Prisma raw SQL in apps/api/src and zero non-literal/interpolated worker .query calls in apps/worker/src', () => {
    const apiFiles = walkSourceFiles(path.join(repoRoot, 'apps/api/src'));
    expect(apiFiles.length).toBeGreaterThan(20);
    let totalApiTaggedCalls = 0;
    for (const file of apiFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const res = scanApiSqlSafety(content, path.relative(repoRoot, file));
      totalApiTaggedCalls += res.taggedCalls;
      expect(res.violations, `Unsafe Prisma raw SQL in ${file}`).toEqual([]);
    }
    expect(totalApiTaggedCalls).toBe(25);

    const workerFiles = walkSourceFiles(path.join(repoRoot, 'apps/worker/src'));
    expect(workerFiles.length).toBeGreaterThan(5);
    let totalWorkerQueryCalls = 0;
    let workerWrapperPassThroughs = 0;
    let workerSqlExecCalls = 0;
    for (const file of workerFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const relPath = path.relative(repoRoot, file).replace(/\\/g, '/');
      const res = scanWorkerSqlQueries(content, relPath);
      totalWorkerQueryCalls += res.totalCalls;
      workerWrapperPassThroughs += res.wrapperPassThroughs;
      workerSqlExecCalls += res.sqlExecCalls;
      expect(res.violations, `Unsafe worker SQL query in ${relPath}`).toEqual([]);
    }
    expect(workerWrapperPassThroughs).toBe(2);
    expect(workerSqlExecCalls).toBe(36);
    expect(totalWorkerQueryCalls).toBe(38);
  });

  it('guarantees zero localStorage token/secret writes and zero server secret references in apps/web/src', () => {
    const webFiles = walkSourceFiles(path.join(repoRoot, 'apps/web/src'));
    expect(webFiles.length).toBeGreaterThan(20);

    for (const file of webFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const relPath = path.relative(repoRoot, file).replace(/\\/g, '/');
      expect(scanWebClientSecurity(content, relPath), `Unsafe client pattern in ${relPath}`).toEqual([]);
    }
  });

  it('guarantees zero legacy vendor branding or adapter leakage across apps/ and packages/', () => {
    const allSourceFiles = [
      ...walkSourceFiles(path.join(repoRoot, 'apps')),
      ...walkSourceFiles(path.join(repoRoot, 'packages')),
    ];
    expect(allSourceFiles.length).toBeGreaterThan(50);

    const legacyVendorPattern = new RegExp(['sha', '7nawy'].join(''), 'i');
    for (const file of allSourceFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `Legacy vendor reference found in ${file}`).not.toMatch(legacyVendorPattern);
    }
  });

  it('verifies every NestJS controller route under apps/api/src/modules carries @Public() or explicit @Roles/@RequirePermissions', () => {
    const controllerFiles = walkSourceFiles(path.join(repoRoot, 'apps/api/src/modules')).filter(
      (f) => f.endsWith('.controller.ts'),
    );
    expect(controllerFiles.length).toBe(31);

    const publicRoutes: string[] = [];
    const protectedRoutes: string[] = [];
    const unprotectedRoutes: string[] = [];
    const orphanDecorators: string[] = [];
    let totalControllerClasses = 0;
    let totalRoutes = 0;

    for (const file of controllerFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const relPath = path.relative(repoRoot, file).replace(/\\/g, '/');
      const res = scanControllerRbac(content, relPath);
      totalControllerClasses += res.controllerClasses;
      totalRoutes += res.totalRoutes;
      publicRoutes.push(...res.publicRoutes);
      protectedRoutes.push(...res.protectedRoutes);
      unprotectedRoutes.push(...res.unprotectedRoutes);
      orphanDecorators.push(...res.orphanRouteDecorators);
    }

    expect(totalControllerClasses).toBe(32);
    expect(totalRoutes).toBe(98);
    expect(protectedRoutes).toHaveLength(85);
    expect(orphanDecorators).toEqual([]);
    expect(unprotectedRoutes).toEqual([]);
    expect(publicRoutes.sort()).toEqual([
      'GET /health',
      'GET /ready',
      'GET /routes',
      'GET /routes/:id',
      'GET /settings/public',
      'GET /trips',
      'POST /auth/login',
      'POST /auth/logout',
      'POST /auth/refresh',
      'POST /auth/register',
      'POST /bookings/quote',
      'POST /matching/search',
      'POST /webhooks/payments/:providerKey',
    ]);
  });
});
