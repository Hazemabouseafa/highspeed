import { redactSensitiveData, redactSensitiveText } from './redact';

export interface WorkerLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

function formatLogLine(
  level: 'info' | 'warn' | 'error',
  context: string,
  message: string,
  meta?: Record<string, unknown>,
  extraSecrets?: readonly (string | null | undefined)[],
): string {
  const payload: Record<string, unknown> = {
    timestampUtc: new Date().toISOString(),
    level,
    service: 'worker',
    context,
    message: redactSensitiveText(message, extraSecrets),
    ...(meta ? { meta: redactSensitiveData(meta) } : {}),
  };
  return JSON.stringify(payload);
}

export function createWorkerLogger(
  context: string,
  extraSecrets?: readonly (string | null | undefined)[],
): WorkerLogger {
  return {
    info(message: string, meta?: Record<string, unknown>): void {
      process.stdout.write(`${formatLogLine('info', context, message, meta, extraSecrets)}\n`);
    },
    warn(message: string, meta?: Record<string, unknown>): void {
      console.warn(formatLogLine('warn', context, message, meta, extraSecrets));
    },
    error(message: string, meta?: Record<string, unknown>): void {
      console.error(formatLogLine('error', context, message, meta, extraSecrets));
    },
  };
}
