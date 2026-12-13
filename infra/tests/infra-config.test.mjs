import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function fileExists(relPath) {
  return fs.existsSync(path.join(ROOT_DIR, relPath));
}

function resolveBashExecutable() {
  const candidates = [
    process.env.BASH_BIN,
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'bash',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate === 'bash' || fs.existsSync(candidate)) {
      try {
        execFileSync(candidate, ['--version'], { stdio: 'pipe' });
        return candidate;
      } catch {
        // Try next candidate
      }
    }
  }
  throw new Error('Could not locate a working bash executable (Git Bash or PATH bash).');
}

function parseEnvTemplate(content) {
  const map = new Map();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    assert.ok(eqIndex > 0, `Invalid env line: ${rawLine}`);
    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    map.set(key, value);
  }
  return map;
}

/**
 * Extracts a top-level section (e.g. `services`, `volumes`, `networks`) from a Compose YAML file.
 */
function extractTopLevelSection(yamlContent, sectionName) {
  const lines = yamlContent.split(/\r?\n/);
  const result = [];
  let inSection = false;

  for (const line of lines) {
    if (/^[a-zA-Z0-9_-]+:\s*(#.*)?$/.test(line)) {
      const name = line.split(':')[0].trim();
      if (name === sectionName) {
        inSection = true;
        continue;
      }
      if (inSection) break;
    }
    if (inSection) {
      result.push(line);
    }
  }
  return result.join('\n');
}

/**
 * Extracts a single service block from the `services:` section of a Compose YAML file.
 */
function extractServiceBlock(yamlContent, serviceName) {
  const servicesText = extractTopLevelSection(yamlContent, 'services');
  const lines = servicesText.split(/\r?\n/);
  const result = [];
  let inService = false;

  for (const line of lines) {
    const match = line.match(/^  ([a-zA-Z0-9_-]+):\s*(#.*)?$/);
    if (match) {
      if (match[1] === serviceName) {
        inService = true;
        result.push(line);
        continue;
      }
      if (inService) break;
    }
    if (inService) {
      result.push(line);
    }
  }
  return result.join('\n');
}

const REQUIRED_FILES = [
  '.dockerignore',
  '.gitattributes',
  '.env.example',
  '.env.production.example',
  'docker-compose.yml',
  'docker-compose.dev.yml',
  'docker-compose.prod.yml',
  'docker-compose.standalone.yml',
  'infra/docker/init-postgis.sql',
  'infra/docker/postgres.Dockerfile',
  'infra/docker/redis.Dockerfile',
  'infra/docker/nginx.Dockerfile',
  'infra/docker/web.Dockerfile',
  'infra/docker/api.Dockerfile',
  'infra/docker/api-entrypoint.sh',
  'infra/docker/postgres-entrypoint.sh',
  'infra/docker/redis-entrypoint.sh',
  'infra/docker/worker.Dockerfile',
  'infra/docker/worker-entrypoint.sh',
  'infra/nginx/default.conf',
  'infra/scripts/lib.sh',
  'infra/scripts/backup.sh',
  'infra/scripts/restore.sh',
  'infra/scripts/predeploy-check.sh',
];

const SHELL_SCRIPTS = [
  'infra/docker/api-entrypoint.sh',
  'infra/docker/postgres-entrypoint.sh',
  'infra/docker/postgres-health.sh',
  'infra/docker/redis-entrypoint.sh',
  'infra/docker/redis-health.sh',
  'infra/docker/worker-entrypoint.sh',
  'infra/scripts/lib.sh',
  'infra/scripts/backup.sh',
  'infra/scripts/restore.sh',
  'infra/scripts/predeploy-check.sh',
];

const DOCKERFILES = [
  'infra/docker/web.Dockerfile',
  'infra/docker/api.Dockerfile',
  'infra/docker/worker.Dockerfile',
];

const REQUIRED_ENV_KEYS = [
  'NODE_ENV',
  'APP_TIMEZONE',
  'DEFAULT_CURRENCY',
  'DEFAULT_LOCALE',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DB',
  'DATABASE_URL',
  'REDIS_PASSWORD',
  'REDIS_URL',
  'API_PORT',
  'WEB_PORT',
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_SOCKET_URL',
  'CORS_ORIGINS',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_ACCESS_TTL',
  'JWT_REFRESH_TTL',
  'COOKIE_DOMAIN',
  'COOKIE_SECURE',
  'GPS_PROVIDER',
  'ITRACK_BASE_URL',
  'ITRACK_AUTH_MODE',
  'ITRACK_API_KEY',
  'ITRACK_USERNAME',
  'ITRACK_PASSWORD',
  'ITRACK_WEBHOOK_SECRET',
  'GPS_HISTORY_RETENTION_DAYS',
  'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY',
  'GOOGLE_MAPS_SERVER_API_KEY',
  'ONLINE_PAYMENT_PROVIDER',
  'PAYMENT_WEBHOOK_SECRET',
  'PAYMENT_SUCCESS_URL',
  'PAYMENT_FAIL_URL',
  'BACKUP_DIR',
  'BACKUP_RETENTION_DAYS',
  'OFFSITE_RCLONE_REMOTE',
  'UPLOADS_DIR',
];

describe('Task 2.1 — Infrastructure Configuration & Safety Invariants', () => {
  it('contains all required Docker, Compose, Nginx, SQL, script, and env template files', () => {
    const missing = REQUIRED_FILES.filter((file) => !fileExists(file));
    assert.deepEqual(missing, [], `Missing required infra files: ${missing.join(', ')}`);
  });

  it('.dockerignore excludes build artifacts, git metadata, agent state, and secret env files', () => {
    const content = readRepoFile('.dockerignore');
    for (const pattern of [
      'node_modules',
      '.next',
      'dist',
      '.git',
      '.superpowers',
      '.env',
      '.env.local',
      '.env.production',
      'coverage',
      '*.log',
    ]) {
      assert.ok(
        content.includes(pattern),
        `.dockerignore must exclude ${pattern}`,
      );
    }
  });

  it('.env.example and .env.production.example define all required keys with safe defaults and zero real secrets', () => {
    const devEnv = parseEnvTemplate(readRepoFile('.env.example'));
    const prodEnv = parseEnvTemplate(readRepoFile('.env.production.example'));

    for (const key of REQUIRED_ENV_KEYS) {
      assert.ok(devEnv.has(key), `.env.example missing key: ${key}`);
      assert.ok(prodEnv.has(key), `.env.production.example missing key: ${key}`);
    }

    assert.equal(devEnv.get('NODE_ENV'), 'development');
    assert.equal(prodEnv.get('NODE_ENV'), 'production');

    for (const [label, env] of [
      ['.env.example', devEnv],
      ['.env.production.example', prodEnv],
    ]) {
      assert.equal(env.get('APP_TIMEZONE'), 'Africa/Cairo', `${label} APP_TIMEZONE`);
      assert.equal(env.get('DEFAULT_CURRENCY'), 'EGP', `${label} DEFAULT_CURRENCY`);
      assert.equal(env.get('DEFAULT_LOCALE'), 'ar', `${label} DEFAULT_LOCALE`);
      assert.equal(env.get('API_PORT'), '4000', `${label} API_PORT`);
      assert.equal(env.get('WEB_PORT'), '3000', `${label} WEB_PORT`);
      assert.equal(env.get('JWT_ACCESS_TTL'), '15m', `${label} JWT_ACCESS_TTL`);
      assert.equal(env.get('JWT_REFRESH_TTL'), '30d', `${label} JWT_REFRESH_TTL`);
      assert.equal(env.get('GPS_HISTORY_RETENTION_DAYS'), '90', `${label} GPS_HISTORY_RETENTION_DAYS`);
      assert.equal(env.get('ONLINE_PAYMENT_PROVIDER'), 'none', `${label} ONLINE_PAYMENT_PROVIDER`);
      assert.equal(env.get('BACKUP_RETENTION_DAYS'), '30', `${label} BACKUP_RETENTION_DAYS`);
      assert.equal(env.get('UPLOADS_DIR'), '/data/uploads', `${label} UPLOADS_DIR`);
    }

    assert.equal(devEnv.get('GPS_PROVIDER'), 'mock');
    assert.equal(prodEnv.get('GPS_PROVIDER'), 'manual');
    assert.equal(prodEnv.get('COOKIE_SECURE'), 'true');

    // Ensure production secrets are explicit placeholders, never real credentials
    for (const secretKey of [
      'POSTGRES_PASSWORD',
      'REDIS_PASSWORD',
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
      'ITRACK_API_KEY',
      'ITRACK_PASSWORD',
      'ITRACK_WEBHOOK_SECRET',
      'PAYMENT_WEBHOOK_SECRET',
    ]) {
      const val = prodEnv.get(secretKey) ?? '';
      assert.ok(
        val === '' || /CHANGE_ME|REPLACE_WITH/i.test(val),
        `.env.production.example ${secretKey} must be empty or an explicit placeholder`,
      );
    }
  });

  it('init-postgis.sql idempotently creates required PostgreSQL extensions', () => {
    const sql = readRepoFile('infra/docker/init-postgis.sql');
    assert.match(sql, /CREATE EXTENSION IF NOT EXISTS\s+postgis;/i);
    assert.match(sql, /CREATE EXTENSION IF NOT EXISTS\s+pgcrypto;/i);
    assert.match(sql, /CREATE EXTENSION IF NOT EXISTS\s+"uuid-ossp";/i);
  });

  it('all Dockerfiles use node:24-alpine, multi-stage builds, non-root USER, and HEALTHCHECK', () => {
    for (const dockerfile of DOCKERFILES) {
      const content = readRepoFile(dockerfile);
      assert.match(content, /FROM\s+node:24-alpine\s+AS\s+base/i, `${dockerfile} base stage`);
      assert.match(content, /AS\s+deps/i, `${dockerfile} deps stage`);
      assert.match(content, /AS\s+builder/i, `${dockerfile} builder stage`);
      assert.match(content, /AS\s+runner/i, `${dockerfile} runner stage`);
      assert.match(content, /corepack\s+enable/i, `${dockerfile} corepack enable`);
      assert.match(content, /\.npmrc/, `${dockerfile} copies .npmrc`);
      assert.match(content, /^USER\s+(nextjs|node)\b/m, `${dockerfile} non-root USER`);
      assert.match(content, /^HEALTHCHECK\s+/m, `${dockerfile} HEALTHCHECK`);
    }

    const webDf = readRepoFile('infra/docker/web.Dockerfile');
    assert.match(webDf, /NEXT_OUTPUT_STANDALONE=true/);
    assert.match(webDf, /1001/);
    assert.match(webDf, /USER\s+nextjs\b/);
    assert.match(webDf, /EXPOSE\s+3000\b/);

    const apiDf = readRepoFile('infra/docker/api.Dockerfile');
    assert.match(apiDf, /prisma\s+generate/);
    assert.match(apiDf, /api-entrypoint\.sh/);
    assert.match(apiDf, /1001/);
    assert.match(apiDf, /USER\s+node\b/);
    assert.match(apiDf, /EXPOSE\s+4000\b/);
    assert.match(apiDf, /\/api\/v1\/health/);

    const workerDf = readRepoFile('infra/docker/worker.Dockerfile');
    assert.match(workerDf, /1001/);
    assert.match(workerDf, /USER\s+node\b/);
    assert.match(workerDf, /heartbeat|health/i);
  });

  it('docker-compose.dev.yml configures local dev Postgres/PostGIS, Redis, and full profile services', () => {
    const compose = readRepoFile('docker-compose.dev.yml');
    const pgBlock = extractServiceBlock(compose, 'postgres');
    const redisBlock = extractServiceBlock(compose, 'redis');
    const apiBlock = extractServiceBlock(compose, 'api');
    const workerBlock = extractServiceBlock(compose, 'worker');
    const webBlock = extractServiceBlock(compose, 'web');
    const volumesBlock = extractTopLevelSection(compose, 'volumes');

    assert.match(pgBlock, /postgis\/postgis:16-3\.4-alpine/);
    assert.match(pgBlock, /postgres_dev_data:\/var\/lib\/postgresql\/data/);
    assert.match(pgBlock, /init-postgis\.sql:\/docker-entrypoint-initdb\.d\/01-init-postgis\.sql:ro/);
    assert.match(pgBlock, /127\.0\.0\.1:5432:5432/);
    assert.match(pgBlock, /pg_isready/);

    assert.match(redisBlock, /redis:7\.4-alpine/);
    assert.match(redisBlock, /--appendonly[",\s]+yes/);
    assert.match(redisBlock, /--requirepass/);
    assert.match(redisBlock, /REDISCLI_AUTH:/);
    assert.match(redisBlock, /redis_dev_data:\/data/);
    assert.match(redisBlock, /127\.0\.0\.1:6379:6379/);
    assert.match(redisBlock, /redis-cli.*ping/);
    assert.match(apiBlock, /REDIS_URL:\s*redis:\/\/:\$\{REDIS_PASSWORD:-fleet_dev_redis_password\}@redis:6379/);
    assert.match(workerBlock, /REDIS_URL:\s*redis:\/\/:\$\{REDIS_PASSWORD:-fleet_dev_redis_password\}@redis:6379/);

    for (const [name, block] of [
      ['api', apiBlock],
      ['worker', workerBlock],
      ['web', webBlock],
    ]) {
      assert.ok(block.length > 0, `docker-compose.dev.yml missing ${name} service`);
      assert.match(block, /profiles:\s*\[\s*"full"\s*\]/, `${name} should use full profile`);
    }

    assert.match(volumesBlock, /^\s{2}postgres_dev_data:/m);
    assert.match(volumesBlock, /^\s{2}redis_dev_data:/m);
  });

  it('docker-compose.yml and docker-compose.prod.yml enforce zero host-port conflicts, zero-config Coolify defaults, persistence, hardening, and healthchecks', () => {
    for (const composePath of ['docker-compose.yml', 'docker-compose.prod.yml']) {
      const compose = readRepoFile(composePath);
      const pgBlock = extractServiceBlock(compose, 'postgres');
      const redisBlock = extractServiceBlock(compose, 'redis');
      const apiBlock = extractServiceBlock(compose, 'api');
      const workerBlock = extractServiceBlock(compose, 'worker');
      const webBlock = extractServiceBlock(compose, 'web');
      const nginxBlock = extractServiceBlock(compose, 'nginx');
      const volumesBlock = extractTopLevelSection(compose, 'volumes');
      const networksBlock = extractTopLevelSection(compose, 'networks');

      // Zero host port binds so Coolify deploys never collide on 5432/6379/80
      for (const [name, block] of [
        ['postgres', pgBlock],
        ['redis', redisBlock],
        ['api', apiBlock],
        ['worker', workerBlock],
        ['web', webBlock],
        ['nginx', nginxBlock],
      ]) {
        assert.doesNotMatch(block, /^\s+ports:/m, `${composePath} ${name} must expose zero host ports`);
        assert.ok(block.length > 0, `${composePath} missing ${name} service`);
        assert.match(block, /restart:\s*unless-stopped/, `${composePath} ${name} must use restart: unless-stopped`);
        assert.match(block, /healthcheck:/, `${composePath} ${name} must define a healthcheck`);
        assert.match(block, /fleet_internal/, `${composePath} ${name} must attach to fleet_internal network`);
      }

      assert.doesNotMatch(compose, /\.\/infra\//, `${composePath} must not use relative ./infra host bind mounts incompatible with Coolify helper`);
      assert.match(pgBlock, /postgres_data:\/var\/lib\/postgresql\/data/);
      assert.match(pgBlock, /infra\/docker\/postgres\.Dockerfile/);
      assert.match(redisBlock, /redis_data:\/data/);
      assert.match(redisBlock, /infra\/docker\/redis\.Dockerfile/);
      assert.match(apiBlock, /uploads_data:\/data\/uploads/);
      assert.match(apiBlock, /secrets_data:\/run\/fleet-secrets:ro/);
      assert.match(apiBlock, /api_secrets_data:\/run\/fleet-api-secrets/);

      for (const [name, block] of [
        ['api', apiBlock],
        ['worker', workerBlock],
        ['web', webBlock],
      ]) {
        assert.match(block, /condition:\s*service_healthy/, `${composePath} ${name} must wait for healthy dependencies`);
        assert.match(block, /no-new-privileges:true/, `${composePath} ${name} must set no-new-privileges:true`);
      }

      assert.match(webBlock, /NEXT_PUBLIC_API_URL:\s*\$\{NEXT_PUBLIC_API_URL:-\/api\/v1\}/);
      assert.match(webBlock, /NEXT_PUBLIC_SOCKET_URL:\s*\$\{NEXT_PUBLIC_SOCKET_URL:-same-origin\}/);
      assert.match(apiBlock, /GPS_PROVIDER:\s*\$\{GPS_PROVIDER:-manual\}/, `${composePath} api must default GPS_PROVIDER to manual`);
      assert.match(workerBlock, /GPS_PROVIDER:\s*\$\{GPS_PROVIDER:-manual\}/, `${composePath} worker must default GPS_PROVIDER to manual`);
      assert.match(nginxBlock, /expose:\s*\r?\n\s*-\s*"80"/);
      assert.match(nginxBlock, /infra\/docker\/nginx\.Dockerfile/);

      assert.match(networksBlock, /^\s{2}fleet_internal:/m);
      assert.match(networksBlock, /driver:\s*bridge/);

      for (const vol of ['postgres_data', 'redis_data', 'uploads_data', 'secrets_data', 'api_secrets_data']) {
        assert.match(volumesBlock, new RegExp(`^\\s{2}${vol}:`, 'm'), `${composePath} missing volume ${vol}`);
      }
    }
  });

  it('infra/nginx/default.conf configures security headers, forwarded-proto preservation, 10m body limit, API, Socket.IO WebSockets, and Web', () => {
    const conf = readRepoFile('infra/nginx/default.conf');
    assert.match(conf, /client_max_body_size\s+10m;/);
    assert.match(conf, /X-Content-Type-Options/);
    assert.match(conf, /X-Frame-Options/);
    assert.match(conf, /Referrer-Policy/);
    assert.match(conf, /\$forwarded_proto/);
    assert.match(conf, /location\s+\/api\//);
    assert.match(conf, /proxy_pass\s+http:\/\/api:4000/);
    assert.match(conf, /location\s+\/socket\.io\//);
    assert.match(conf, /Upgrade\s+\$http_upgrade/);
    assert.match(conf, /Connection\s+"upgrade"/);
    assert.match(conf, /location\s+\//);
    assert.match(conf, /proxy_pass\s+http:\/\/web:3000/);
  });

  it('operational scripts & entrypoints forbid destructive commands and enforce safe backup/restore/predeploy invariants', () => {
    const forbiddenPatterns = [
      /down\s+-v\b/i,
      /migrate\s+reset\b/i,
      /DROP\s+DATABASE\b/i,
    ];

    for (const file of [...SHELL_SCRIPTS, ...DOCKERFILES]) {
      const content = readRepoFile(file);
      for (const pattern of forbiddenPatterns) {
        assert.doesNotMatch(
          content,
          pattern,
          `Forbidden destructive command (${pattern}) found in ${file}`,
        );
      }
    }

    const entrypoint = readRepoFile('infra/docker/api-entrypoint.sh');
    assert.match(entrypoint, /prisma migrate deploy/);
    assert.match(entrypoint, /HOME=\/tmp/);
    assert.match(entrypoint, /XDG_CACHE_HOME=\/tmp\/\.cache/);
    assert.match(entrypoint, /RUN_MIGRATIONS_ON_BOOT/);
    assert.match(entrypoint, /node dist\/main\.js/);

    const backup = readRepoFile('infra/scripts/backup.sh');
    assert.match(backup, /set -euo pipefail/);
    assert.match(backup, /BACKUP_DIR="\$\(cd "\$\{BACKUP_DIR\}" && pwd\)"/);
    assert.match(backup, /strip_prisma_query_params/);
    assert.match(backup, /\.tmp/);
    assert.match(backup, /pg_dump\s+-Fc\s+--no-owner\s+--no-acl/);
    assert.match(backup, /sha256sum/);
    assert.match(backup, /BACKUP_RETENTION_DAYS/);
    assert.match(backup, /OFFSITE_RCLONE_REMOTE/);
    assert.match(backup, /rclone/);

    const restore = readRepoFile('infra/scripts/restore.sh');
    assert.match(restore, /set -euo pipefail/);
    assert.match(restore, /strip_prisma_query_params/);
    assert.match(restore, /--confirm-restore/);
    assert.match(restore, /sha256sum\s+-c/);
    assert.match(restore, /pg_restore\s+--clean\s+--if-exists\s+--no-owner\s+--no-acl/);
    assert.match(restore, /postgis/i);

    const predeploy = readRepoFile('infra/scripts/predeploy-check.sh');
    assert.match(predeploy, /set -euo pipefail/);
    assert.match(predeploy, /GPS_PROVIDER/);
    assert.match(predeploy, /mock/);
    assert.match(predeploy, /CHANGE_ME|REPLACE_WITH/);
  });

  it('passes bash -n syntax validation and uses LF line endings on all shell scripts', () => {
    const bashBin = resolveBashExecutable();
    for (const relPath of SHELL_SCRIPTS) {
      const fullPath = path.join(ROOT_DIR, relPath);
      const raw = fs.readFileSync(fullPath, 'utf8');
      assert.equal(raw.includes('\r\n'), false, `${relPath} must use LF line endings, not CRLF`);
      execFileSync(bashBin, ['-n', fullPath], { stdio: 'pipe' });
    }
  });

  it('enforces runtime safety guards in predeploy-check.sh and restore.sh', () => {
    const bashBin = resolveBashExecutable();
    const predeployPath = path.join(ROOT_DIR, 'infra/scripts/predeploy-check.sh');
    const restorePath = path.join(ROOT_DIR, 'infra/scripts/restore.sh');

    // 1. predeploy-check.sh rejects .env.production.example due to CHANGE_ME placeholders
    assert.throws(() => {
      execFileSync(bashBin, [predeployPath, '--env-file', path.join(ROOT_DIR, '.env.production.example')], {
        stdio: 'pipe',
      });
    });

    // 2. predeploy-check.sh rejects NODE_ENV=production with GPS_PROVIDER=mock
    assert.throws(() => {
      execFileSync(bashBin, [predeployPath], {
        stdio: 'pipe',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          APP_TIMEZONE: 'Africa/Cairo',
          DEFAULT_CURRENCY: 'EGP',
          DEFAULT_LOCALE: 'ar',
          POSTGRES_USER: 'fleet_prod',
          POSTGRES_PASSWORD: 'strong_random_postgres_password_1234',
          POSTGRES_DB: 'smart_fleet_prod',
          DATABASE_URL: 'postgresql://fleet_prod:strong_random_postgres_password_1234@postgres:5432/smart_fleet_prod',
          REDIS_PASSWORD: 'strong_random_redis_password_1234',
          REDIS_URL: 'redis://:strong_random_redis_password_1234@redis:6379',
          CORS_ORIGINS: 'https://fleet.example.com',
          NEXT_PUBLIC_API_URL: 'https://fleet.example.com/api/v1',
          NEXT_PUBLIC_SOCKET_URL: 'https://fleet.example.com',
          JWT_ACCESS_SECRET: 'a_very_strong_32_byte_plus_access_secret_key_01',
          JWT_REFRESH_SECRET: 'a_very_strong_32_byte_plus_refresh_secret_key_02',
          COOKIE_DOMAIN: 'fleet.example.com',
          COOKIE_SECURE: 'true',
          GPS_PROVIDER: 'mock',
        },
      });
    });

    // 3. predeploy-check.sh passes with valid production configuration
    const okOut = execFileSync(bashBin, [predeployPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        APP_TIMEZONE: 'Africa/Cairo',
        DEFAULT_CURRENCY: 'EGP',
        DEFAULT_LOCALE: 'ar',
        POSTGRES_USER: 'fleet_prod',
        POSTGRES_PASSWORD: 'strong_random_postgres_password_1234',
        POSTGRES_DB: 'smart_fleet_prod',
        DATABASE_URL: 'postgresql://fleet_prod:strong_random_postgres_password_1234@postgres:5432/smart_fleet_prod',
        REDIS_PASSWORD: 'strong_random_redis_password_1234',
        REDIS_URL: 'redis://:strong_random_redis_password_1234@redis:6379',
        CORS_ORIGINS: 'https://fleet.example.com',
        NEXT_PUBLIC_API_URL: 'https://fleet.example.com/api/v1',
        NEXT_PUBLIC_SOCKET_URL: 'https://fleet.example.com',
        JWT_ACCESS_SECRET: 'a_very_strong_32_byte_plus_access_secret_key_01',
        JWT_REFRESH_SECRET: 'a_very_strong_32_byte_plus_refresh_secret_key_02',
        COOKIE_DOMAIN: 'fleet.example.com',
        COOKIE_SECURE: 'true',
        GPS_PROVIDER: 'itrack',
        ITRACK_BASE_URL: 'https://api.itrack.example.com',
        ITRACK_AUTH_MODE: 'bearer_token',
        ITRACK_API_KEY: 'live_vendor_key_configured_in_coolify',
        ITRACK_PASSWORD: '',
        ITRACK_WEBHOOK_SECRET: '',
        PAYMENT_WEBHOOK_SECRET: '',
      },
    });
    assert.match(okOut, /All production readiness checks passed/);

    // 4. predeploy-check.sh aggregates errors cleanly when JWT vars are unset (no set -u crash)
    let unsetJwtErr = '';
    try {
      execFileSync(bashBin, [predeployPath], {
        encoding: 'utf8',
        stdio: 'pipe',
        env: buildCleanHostEnv({
          NODE_ENV: 'production',
          APP_TIMEZONE: 'Africa/Cairo',
          DEFAULT_CURRENCY: 'EGP',
          DEFAULT_LOCALE: 'ar',
          POSTGRES_USER: 'fleet_prod',
          POSTGRES_PASSWORD: 'strong_random_postgres_password_1234',
          POSTGRES_DB: 'smart_fleet_prod',
          DATABASE_URL: 'postgresql://fleet_prod:strong_random_postgres_password_1234@postgres:5432/smart_fleet_prod',
          REDIS_PASSWORD: 'strong_random_redis_password_1234',
          REDIS_URL: 'redis://:strong_random_redis_password_1234@redis:6379',
          CORS_ORIGINS: 'https://fleet.example.com',
          NEXT_PUBLIC_API_URL: 'https://fleet.example.com/api/v1',
          NEXT_PUBLIC_SOCKET_URL: 'https://fleet.example.com',
          COOKIE_DOMAIN: 'fleet.example.com',
          COOKIE_SECURE: 'true',
          GPS_PROVIDER: 'itrack',
        }),
      });
      assert.fail('Expected predeploy-check.sh to fail when JWT vars are unset');
    } catch (err) {
      unsetJwtErr = String(err.stderr ?? '');
    }
    assert.doesNotMatch(unsetJwtErr, /unbound variable/i);
    assert.match(unsetJwtErr, /JWT_ACCESS_SECRET must be at least 32 characters/);
    assert.match(unsetJwtErr, /JWT_REFRESH_SECRET must be at least 32 characters/);
    assert.match(unsetJwtErr, /Failed with \d+ error\(s\)/);

    // 5. predeploy-check.sh rejects fleet_dev_redis_password and case-insensitive GPS_PROVIDER=MOCK
    let devSecretAndMockErr = '';
    try {
      execFileSync(bashBin, [predeployPath], {
        encoding: 'utf8',
        stdio: 'pipe',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          APP_TIMEZONE: 'Africa/Cairo',
          DEFAULT_CURRENCY: 'EGP',
          DEFAULT_LOCALE: 'ar',
          POSTGRES_USER: 'fleet_prod',
          POSTGRES_PASSWORD: 'strong_random_postgres_password_1234',
          POSTGRES_DB: 'smart_fleet_prod',
          DATABASE_URL: 'postgresql://fleet_prod:strong_random_postgres_password_1234@postgres:5432/smart_fleet_prod',
          REDIS_PASSWORD: 'fleet_dev_redis_password',
          REDIS_URL: 'redis://:fleet_dev_redis_password@redis:6379',
          CORS_ORIGINS: 'https://fleet.example.com',
          NEXT_PUBLIC_API_URL: 'https://fleet.example.com/api/v1',
          NEXT_PUBLIC_SOCKET_URL: 'https://fleet.example.com',
          JWT_ACCESS_SECRET: 'a_very_strong_32_byte_plus_access_secret_key_01',
          JWT_REFRESH_SECRET: 'a_very_strong_32_byte_plus_refresh_secret_key_02',
          COOKIE_DOMAIN: 'fleet.example.com',
          COOKIE_SECURE: 'true',
          GPS_PROVIDER: 'MOCK',
        },
      });
      assert.fail('Expected predeploy-check.sh to fail on dev redis password and GPS_PROVIDER=MOCK');
    } catch (err) {
      devSecretAndMockErr = String(err.stderr ?? '');
    }
    assert.match(devSecretAndMockErr, /GPS_PROVIDER=mock is strictly forbidden/);
    assert.match(devSecretAndMockErr, /REDIS_PASSWORD still contains a default\/placeholder value/);

    // 6. restore.sh refuses to run without --confirm-restore
    assert.throws(() => {
      execFileSync(bashBin, [restorePath, '--file', 'some.dump'], {
        stdio: 'pipe',
      });
    });

    // 7. strip_prisma_query_params strips schema= while preserving other libpq query params
    const libPath = path.join(ROOT_DIR, 'infra/scripts/lib.sh').replace(/\\/g, '/');
    const stripCases = [
      [
        'postgresql://fleet:pass@127.0.0.1:5432/smart_fleet',
        'postgresql://fleet:pass@127.0.0.1:5432/smart_fleet',
      ],
      [
        'postgresql://fleet:pass@127.0.0.1:5432/smart_fleet?schema=public',
        'postgresql://fleet:pass@127.0.0.1:5432/smart_fleet',
      ],
      [
        'postgresql://fleet:pass@127.0.0.1:5432/smart_fleet?foo=bar&schema=public',
        'postgresql://fleet:pass@127.0.0.1:5432/smart_fleet?foo=bar',
      ],
      [
        'postgresql://fleet:pass@127.0.0.1:5432/smart_fleet?schema=public&sslmode=require',
        'postgresql://fleet:pass@127.0.0.1:5432/smart_fleet?sslmode=require',
      ],
    ];
    for (const [input, expected] of stripCases) {
      const actual = execFileSync(
        bashBin,
        ['-c', `. "$1" && strip_prisma_query_params "$2"`, 'bash', libPath, input],
        { encoding: 'utf8' },
      ).trim();
      assert.equal(actual, expected, `strip_prisma_query_params(${input})`);
    }
  });
});

function buildCleanHostEnv(overrides = {}) {
  return {
    PATH: process.env.PATH ?? '',
    ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    ...(process.env.COMSPEC ? { COMSPEC: process.env.COMSPEC } : {}),
    ...(process.env.TMP ? { TMP: process.env.TMP } : {}),
    ...(process.env.TEMP ? { TEMP: process.env.TEMP } : {}),
    ...overrides,
  };
}

const PHASE7_RUNBOOKS = [
  'docs/DEPLOYMENT_GUIDE.md',
  'docs/PRODUCTION_CHECKLIST.md',
  'docs/VPS_DEPLOYMENT_GUIDE.md',
  'docs/COOLIFY_SETUP.md',
  'docs/DOCKER_ARCHITECTURE.md',
  'docs/ENVIRONMENT_VARIABLES.md',
  'docs/DATABASE_BACKUP_RESTORE.md',
  'docs/PRODUCTION_OPERATIONS.md',
  'docs/DEPLOYMENT_ROLLBACK.md',
];

function buildValidProdEnvLines(overrides = {}) {
  const base = {
    NODE_ENV: 'production',
    APP_TIMEZONE: 'Africa/Cairo',
    DEFAULT_CURRENCY: 'EGP',
    DEFAULT_LOCALE: 'ar',
    POSTGRES_USER: 'fleet_prod',
    POSTGRES_PASSWORD: 'StrongProdPostgresPassword_987654321!',
    POSTGRES_DB: 'smart_fleet_prod',
    DATABASE_URL:
      'postgresql://fleet_prod:StrongProdPostgresPassword_987654321!@postgres:5432/smart_fleet_prod?schema=public',
    REDIS_PASSWORD: 'StrongProdRedisPassword_987654321!',
    REDIS_URL: 'redis://:StrongProdRedisPassword_987654321!@redis:6379',
    API_PORT: '4000',
    WEB_PORT: '3000',
    NEXT_PUBLIC_API_URL: 'https://fleet.example.com/api/v1',
    NEXT_PUBLIC_SOCKET_URL: 'https://fleet.example.com',
    CORS_ORIGINS: 'https://fleet.example.com',
    JWT_ACCESS_SECRET: '9a7c4b1e2d3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f',
    JWT_REFRESH_SECRET: '1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL: '30d',
    COOKIE_DOMAIN: 'fleet.example.com',
    COOKIE_SECURE: 'true',
    RUN_MIGRATIONS_ON_BOOT: 'true',
    GPS_PROVIDER: 'itrack',
    ITRACK_BASE_URL: 'https://api.itrack.example.com',
    ITRACK_AUTH_MODE: 'bearer_token',
    ITRACK_API_KEY: 'itrack_sandbox_placeholder_token_value_for_tests',
    ITRACK_USERNAME: '',
    ITRACK_PASSWORD: '',
    ITRACK_WEBHOOK_SECRET: '',
    GPS_HISTORY_RETENTION_DAYS: '90',
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: '',
    GOOGLE_MAPS_SERVER_API_KEY: '',
    ONLINE_PAYMENT_PROVIDER: 'none',
    PAYMENT_WEBHOOK_SECRET: '',
    PAYMENT_SUCCESS_URL: 'https://fleet.example.com/bookings/payment-return?status=success',
    PAYMENT_FAIL_URL: 'https://fleet.example.com/bookings/payment-return?status=failed',
    BACKUP_DIR: '/var/backups/smart-fleet',
    BACKUP_RETENTION_DAYS: '30',
    OFFSITE_RCLONE_REMOTE: '',
    UPLOADS_DIR: '/data/uploads',
    ...overrides,
  };
  return Object.entries(base)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
    .concat('\n');
}

describe('Phase 7 — Production Runbooks & Pre-Deploy Env Fixture Verification', () => {
  it('contains all 9 substantial Phase 7 runbooks with zero legacy branding or leaked tokens', () => {
    const missing = PHASE7_RUNBOOKS.filter((relPath) => !fileExists(relPath));
    assert.deepEqual(missing, [], `Missing Phase 7 runbooks: ${missing.join(', ')}`);

    const forbiddenTokenPatterns = [
      /\bSha7nawy\b/i,
      /\bsk_live_[A-Za-z0-9]{10,}\b/,
      /\bAKIA[0-9A-Z]{16}\b/,
      /\bghp_[A-Za-z0-9]{20,}\b/,
      /\bAIza[0-9A-Za-z_-]{35}\b/,
    ];

    const destructiveCommandPattern = /\b(?:docker\s+compose\s+down\s+-v|prisma\s+migrate\s+reset|DROP\s+DATABASE)\b/i;
    const explicitBanContextPattern = /\b(?:NEVER|DO\s+NOT|DON'T|FORBIDDEN|STRICTLY\s+FORBIDDEN|PROHIBITED|BANNED|NEVER\s+RUN)\b/i;

    for (const relPath of PHASE7_RUNBOOKS) {
      const content = readRepoFile(relPath);
      const lines = content.split(/\r?\n/);

      assert.ok(content.trim().length >= 1500, `${relPath} must be substantial (>= 1500 chars)`);
      assert.match(content, /^#\s+\S+/m, `${relPath} must start with a Markdown H1 title`);

      for (const pattern of forbiddenTokenPatterns) {
        assert.doesNotMatch(
          content,
          pattern,
          `${relPath} contains forbidden branding or credential pattern (${pattern})`,
        );
      }

      lines.forEach((line, idx) => {
        if (destructiveCommandPattern.test(line)) {
          assert.match(
            line,
            explicitBanContextPattern,
            `${relPath}:${idx + 1} mentions destructive command without explicit NEVER/DO NOT/FORBIDDEN warning on the same line: ${line}`,
          );
        }
      });
    }
  });

  it('cross-references real infrastructure paths, volumes, healthchecks, queues, and honest staging pending disclosures', () => {
    const allDocs = PHASE7_RUNBOOKS.map((relPath) => ({
      relPath,
      content: readRepoFile(relPath),
    }));
    const combined = allDocs.map((d) => d.content).join('\n');

    for (const expectedRef of [
      'postgres_data',
      'redis_data',
      'uploads_data',
      'fleet_internal',
      'prisma migrate deploy',
      'infra/scripts/predeploy-check.sh',
      'infra/scripts/backup.sh',
      'infra/scripts/restore.sh',
      '--confirm-restore',
      '--file',
      '--uploads-archive',
      'infra/docker/api-entrypoint.sh',
      'infra/docker/init-postgis.sql',
      'infra/nginx/default.conf',
      'docker-compose.prod.yml',
      '/api/v1/health',
      '/api/v1/ready',
      '/nginx-health',
      ':4001/health',
      '/tmp/worker-heartbeat',
      'gps-poll',
      'gps-staleness-sweep',
      'fixed-trip-scheduler',
      'gps-retention-pruner',
      'expiry-sweep',
      'Africa/Cairo',
      'EGP',
    ]) {
      assert.ok(
        combined.includes(expectedRef),
        `Phase 7 runbook set must cross-reference real identifier/path: ${expectedRef}`,
      );
    }

    for (const disclosureDoc of [
      'docs/DEPLOYMENT_GUIDE.md',
      'docs/PRODUCTION_CHECKLIST.md',
      'docs/DATABASE_BACKUP_RESTORE.md',
    ]) {
      const content = readRepoFile(disclosureDoc);
      assert.match(
        content,
        /Pending Staging\/VPS Execution/i,
        `${disclosureDoc} must explicitly disclose Pending Staging/VPS Execution`,
      );
      assert.match(
        content,
        /\[ \]/,
        `${disclosureDoc} must preserve unchecked [ ] items for unexecuted Staging/VPS tasks`,
      );
    }
  });

  it('validates predeploy-check.sh --env-file against temporary synthetic .env fixtures in os.tmpdir()', () => {
    const bashBin = resolveBashExecutable();
    const predeployPath = path.join(ROOT_DIR, 'infra/scripts/predeploy-check.sh');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-predeploy-fixtures-'));

    const cleanHostEnv = buildCleanHostEnv();

    try {
      // 1. Valid synthetic production .env fixture -> exits 0 (both itrack & manual without ITRACK credentials)
      const validEnvFile = path.join(tmpDir, '.env.valid');
      fs.writeFileSync(validEnvFile, buildValidProdEnvLines(), 'utf8');
      const okOutput = execFileSync(bashBin, [predeployPath, '--env-file', validEnvFile], {
        encoding: 'utf8',
        env: cleanHostEnv,
      });
      assert.match(okOutput, /All production readiness checks passed/);

      const validManualEnvFile = path.join(tmpDir, '.env.valid.manual');
      fs.writeFileSync(
        validManualEnvFile,
        buildValidProdEnvLines({
          GPS_PROVIDER: 'manual',
          ITRACK_BASE_URL: '',
          ITRACK_API_KEY: '',
          ITRACK_USERNAME: '',
          ITRACK_PASSWORD: '',
          ITRACK_WEBHOOK_SECRET: '',
        }),
        'utf8',
      );
      const okManualOutput = execFileSync(bashBin, [predeployPath, '--env-file', validManualEnvFile], {
        encoding: 'utf8',
        env: cleanHostEnv,
      });
      assert.match(okManualOutput, /All production readiness checks passed/);

      // 2. Invalid synthetic fixtures -> exit non-zero with expected error messages
      const invalidCases = [
        {
          name: 'mock-gps',
          overrides: { GPS_PROVIDER: 'mock' },
          expectedErr: /GPS_PROVIDER=mock is strictly forbidden/,
        },
        {
          name: 'invalid-gps-provider',
          overrides: { GPS_PROVIDER: 'unknown_provider' },
          expectedErr: /GPS_PROVIDER must be 'manual' or 'itrack'/,
        },
        {
          name: 'change-me-secret',
          overrides: { POSTGRES_PASSWORD: 'CHANGE_ME_PROD_PASSWORD' },
          expectedErr: /POSTGRES_PASSWORD still contains a default\/placeholder value/,
        },
        {
          name: 'short-jwt-secret',
          overrides: { JWT_ACCESS_SECRET: 'too_short_secret' },
          expectedErr: /JWT_ACCESS_SECRET must be at least 32 characters/,
        },
        {
          name: 'wrong-timezone',
          overrides: { APP_TIMEZONE: 'UTC' },
          expectedErr: /APP_TIMEZONE must be 'Africa\/Cairo'/,
        },
        {
          name: 'wrong-currency',
          overrides: { DEFAULT_CURRENCY: 'USD' },
          expectedErr: /DEFAULT_CURRENCY must be 'EGP'/,
        },
        {
          name: 'insecure-cookie',
          overrides: { COOKIE_SECURE: 'false' },
          expectedErr: /COOKIE_SECURE must be 'true'/,
        },
        {
          name: 'placeholder-admin-bootstrap-password',
          overrides: { ADMIN_BOOTSTRAP_PASSWORD: 'CHANGE_ME_ADMIN_SECRET' },
          expectedErr: /ADMIN_BOOTSTRAP_PASSWORD still contains a default\/placeholder value/,
        },
        {
          name: 'short-admin-bootstrap-password',
          overrides: { ADMIN_BOOTSTRAP_PASSWORD: 'short123' },
          expectedErr: /ADMIN_BOOTSTRAP_PASSWORD must be at least 12 characters/,
        },
      ];

      const prodCompose = readRepoFile('docker-compose.prod.yml');
      const prodApiBlock = extractServiceBlock(prodCompose, 'api');
      assert.match(prodApiBlock, /ADMIN_BOOTSTRAP_PHONE:\s*\$\{ADMIN_BOOTSTRAP_PHONE:-?\}/);
      assert.match(prodApiBlock, /ADMIN_BOOTSTRAP_PASSWORD:\s*\$\{ADMIN_BOOTSTRAP_PASSWORD:-?\}/);

      const prodEnvExample = parseEnvTemplate(readRepoFile('.env.production.example'));
      assert.equal(prodEnvExample.get('ADMIN_BOOTSTRAP_PASSWORD') ?? '', '');

      for (const testCase of invalidCases) {
        const invalidEnvFile = path.join(tmpDir, `.env.${testCase.name}`);
        fs.writeFileSync(invalidEnvFile, buildValidProdEnvLines(testCase.overrides), 'utf8');
        let caughtStderr = '';
        try {
          execFileSync(bashBin, [predeployPath, '--env-file', invalidEnvFile], {
            encoding: 'utf8',
            stdio: 'pipe',
            env: cleanHostEnv,
          });
          assert.fail(`Expected predeploy-check.sh to fail for fixture: ${testCase.name}`);
        } catch (err) {
          caughtStderr = String(err.stderr ?? '');
        }
        assert.match(caughtStderr, testCase.expectedErr, `Fixture ${testCase.name}`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
