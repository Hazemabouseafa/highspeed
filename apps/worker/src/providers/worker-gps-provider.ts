import type { GpsErrorCode } from '@smart-fleet/shared/enums';
import { redactSensitiveText } from '../common/redact';

export interface WorkerGpsProviderConfigStatus {
  provider: string;
  configured: boolean;
  contractFinalized: boolean;
  missingKeys: string[];
  reasonCode?: string;
}

export interface WorkerGpsProviderErrorOptions {
  contractStatus?: string;
  retryAfterSeconds?: number;
  extraSecrets?: readonly (string | null | undefined)[];
}

export class WorkerGpsProviderError extends Error {
  readonly errorCode: GpsErrorCode;
  readonly contractStatus: string | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    message: string,
    errorCode: GpsErrorCode,
    options?: WorkerGpsProviderErrorOptions,
  ) {
    super(redactSensitiveText(message, options?.extraSecrets));
    this.name = 'WorkerGpsProviderError';
    this.errorCode = errorCode;
    this.contractStatus = options?.contractStatus;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}
