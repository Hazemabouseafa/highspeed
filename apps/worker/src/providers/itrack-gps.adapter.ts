import type {
  ExternalDeviceRecord,
  GpsProviderAdapter,
  GpsProviderCapabilities,
  GpsProviderHealth,
  RawVendorPosition,
} from '@smart-fleet/shared/contracts/gps';
import { GpsErrorCode } from '@smart-fleet/shared/enums';
import { getConfiguredItrackSecrets, type WorkerEnv } from '../config/env';
import { WorkerGpsProviderError } from './worker-gps-provider';

export interface WorkerITrackConfigMetadata {
  configured: boolean;
  hasBaseUrl: boolean;
  authMode: string | null;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  missingKeys: string[];
  contractFinalized: false;
}

/**
 * Contract-gated iTrack GPS adapter shell (`docs/ITRACK_INTEGRATION_CONTRACT.md` §5).
 * Live HTTP bindings remain disabled until official vendor documentation arrives;
 * zero endpoints, headers, or vendor schemas are fabricated.
 */
export class WorkerITrackGpsAdapter implements GpsProviderAdapter {
  readonly providerKey = 'itrack';

  private readonly env: WorkerEnv;
  private lastErrorAt: Date | null = null;

  constructor(env: WorkerEnv) {
    this.env = env;
  }

  getConfigMetadata(): WorkerITrackConfigMetadata {
    const hasBaseUrl = Boolean(this.env.itrackBaseUrl);
    const authMode = this.env.itrackAuthMode ?? null;
    const hasCredentials = Boolean(
      this.env.itrackApiKey || (this.env.itrackUsername && this.env.itrackPassword),
    );
    const missingKeys: string[] = [];

    if (!hasBaseUrl) {
      missingKeys.push('ITRACK_BASE_URL');
    }
    if (!authMode) {
      missingKeys.push('ITRACK_AUTH_MODE');
    }
    if (!hasCredentials) {
      missingKeys.push('ITRACK_API_KEY|ITRACK_USERNAME+ITRACK_PASSWORD');
    }

    return {
      configured: hasBaseUrl && Boolean(authMode) && hasCredentials,
      hasBaseUrl,
      authMode,
      hasCredentials,
      hasWebhookSecret: Boolean(this.env.itrackWebhookSecret),
      missingKeys,
      contractFinalized: false,
    };
  }

  getCapabilities(): GpsProviderCapabilities {
    return {
      supportsWebhooks: false,
      supportsBulkPositions: false,
      supportsHistory: false,
      recommendedPollIntervalSeconds: 30,
      maxRequestsPerMinute: 60,
    };
  }

  async authenticate(): Promise<void> {
    throw this.createNotFinalizedError('authenticate');
  }

  async fetchDevices(): Promise<ExternalDeviceRecord[]> {
    throw this.createNotFinalizedError('fetchDevices');
  }

  async fetchLatestPositions(_externalDeviceIds?: string[]): Promise<RawVendorPosition[]> {
    throw this.createNotFinalizedError('fetchLatestPositions');
  }

  async fetchPositionHistory(
    _externalDeviceId: string,
    _fromUtc: Date,
    _toUtc: Date,
  ): Promise<RawVendorPosition[]> {
    throw this.createNotFinalizedError('fetchPositionHistory');
  }

  async healthCheck(): Promise<GpsProviderHealth> {
    return {
      provider: this.providerKey,
      healthy: false,
      lastSuccessfulSyncAt: null,
      lastErrorAt: this.lastErrorAt ?? new Date(),
      lastErrorCode: 'ITRACK_CONTRACT_NOT_FINALIZED',
      consecutiveFailures: 0,
      circuitState: 'CLOSED',
    };
  }

  private createNotFinalizedError(operation: string): WorkerGpsProviderError {
    const meta = this.getConfigMetadata();
    this.lastErrorAt = new Date();
    const missingSummary =
      meta.missingKeys.length > 0
        ? ` Missing env config keys: ${meta.missingKeys.join(', ')}.`
        : ' Vendor env metadata present, awaiting official docs/ITRACK_INTEGRATION_CONTRACT.md §5 endpoint & schema sign-off.';

    return new WorkerGpsProviderError(
      `ITRACK_CONTRACT_NOT_FINALIZED: Official iTrack vendor API contract is not finalized for ${operation}.${missingSummary}`,
      GpsErrorCode.GPS_PROVIDER_AUTH_FAILED,
      {
        contractStatus: 'ITRACK_CONTRACT_NOT_FINALIZED',
        extraSecrets: getConfiguredItrackSecrets(this.env),
      },
    );
  }
}
