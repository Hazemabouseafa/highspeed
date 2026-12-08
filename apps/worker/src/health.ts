import fs from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import type { WorkerLogger } from './common/logger';
import { sanitizeErrorMessage } from './common/redact';

export interface HeartbeatResult {
  ok: boolean;
  filePath: string;
  timestampUtc: string;
  errorCode?: string;
}

export interface WorkerHealthCheckReport {
  healthy: boolean;
  checks: Record<string, unknown>;
}

export interface WorkerHealthServerOptions {
  port: number;
  host?: string;
  heartbeatFile: string;
  checkHealth?: () => Promise<WorkerHealthCheckReport>;
  logger?: WorkerLogger;
}

export async function touchHeartbeat(
  filePath: string,
  nowUtc: Date = new Date(),
  logger?: WorkerLogger,
): Promise<HeartbeatResult> {
  const timestampUtc = nowUtc.toISOString();
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, `${timestampUtc}\n`, 'utf8');
    return { ok: true, filePath, timestampUtc };
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'HEARTBEAT_WRITE_FAILED';
    const msg = error instanceof Error ? error.message : 'Failed writing worker heartbeat';
    logger?.warn(`Worker heartbeat write skipped (${code}): ${sanitizeErrorMessage(msg)}`);
    return {
      ok: false,
      filePath,
      timestampUtc,
      errorCode: code,
    };
  }
}

export class WorkerHealthServer {
  private readonly port: number;
  private readonly host: string;
  private readonly heartbeatFile: string;
  private readonly checkHealth?: () => Promise<WorkerHealthCheckReport>;
  private readonly logger?: WorkerLogger;
  private server: http.Server | null = null;

  constructor(options: WorkerHealthServerOptions) {
    this.port = options.port;
    this.host = options.host ?? '0.0.0.0';
    this.heartbeatFile = options.heartbeatFile;
    this.checkHealth = options.checkHealth;
    this.logger = options.logger;
  }

  async start(): Promise<number> {
    if (this.server) {
      return this.getPort() ?? this.port;
    }

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      const server = this.server!;
      const onError = (err: Error) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(this.port, this.host);
    });

    const boundPort = this.getPort() ?? this.port;
    this.logger?.info(`Worker health HTTP server listening on ${this.host}:${boundPort}`);
    return boundPort;
  }

  getPort(): number | null {
    const addr = this.server?.address();
    if (addr && typeof addr === 'object') {
      return addr.port;
    }
    return null;
  }

  async close(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;

    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const pathname = (req.url ?? '/').split('?')[0];

    if (pathname !== '/health') {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ errorCode: 'NOT_FOUND' }));
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ errorCode: 'METHOD_NOT_ALLOWED' }));
      return;
    }

    let report: WorkerHealthCheckReport;
    try {
      report = this.checkHealth
        ? await this.checkHealth()
        : { healthy: true, checks: {} };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Health evaluation error';
      report = {
        healthy: false,
        checks: {
          error: sanitizeErrorMessage(msg),
        },
      };
    }

    const statusCode = report.healthy ? 200 : 503;
    const payload = JSON.stringify({
      status: report.healthy ? 'ok' : 'unhealthy',
      service: 'worker',
      timestampUtc: new Date().toISOString(),
      heartbeatFile: this.heartbeatFile,
      checks: report.checks,
    });

    res.writeHead(statusCode, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    res.end(payload);
  }
}
