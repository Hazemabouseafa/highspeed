import type {
  ExternalDeviceRecord,
  GpsProviderAdapter,
  GpsProviderCapabilities,
  GpsProviderHealth,
  RawVendorPosition,
} from '@smart-fleet/shared/contracts/gps';
import { GpsErrorCode } from '@smart-fleet/shared/enums';
import { WorkerGpsProviderError } from './worker-gps-provider';

/**
 * Passive worker GPS adapter for manual operations mode (`GPS_PROVIDER=manual`).
 * Reports healthy readiness telemetry while guarding against accidental external polling execution.
 */
export class WorkerManualGpsAdapter implements GpsProviderAdapter {
  readonly providerKey = 'manual';

  getCapabilities(): GpsProviderCapabilities {
    return {
      supportsWebhooks: false,
      supportsBulkPositions: false,
      supportsHistory: false,
      recommendedPollIntervalSeconds: 60,
      maxRequestsPerMinute: 60,
    };
  }

  async authenticate(): Promise<void> {
    throw this.createManualModeError('authenticate');
  }

  async fetchDevices(): Promise<ExternalDeviceRecord[]> {
    throw this.createManualModeError('fetchDevices');
  }

  async fetchLatestPositions(_externalDeviceIds?: string[]): Promise<RawVendorPosition[]> {
    throw this.createManualModeError('fetchLatestPositions');
  }

  async fetchPositionHistory(
    _externalDeviceId: string,
    _fromUtc: Date,
    _toUtc: Date,
  ): Promise<RawVendorPosition[]> {
    throw this.createManualModeError('fetchPositionHistory');
  }

  async parseWebhook(
    _headers: Record<string, string | string[] | undefined>,
    _rawBody: Buffer,
  ): Promise<RawVendorPosition[]> {
    throw this.createManualModeError('parseWebhook');
  }

  async healthCheck(): Promise<GpsProviderHealth> {
    return {
      provider: this.providerKey,
      healthy: true,
      lastSuccessfulSyncAt: null,
      lastErrorAt: null,
      lastErrorCode: null,
      consecutiveFailures: 0,
      circuitState: 'CLOSED',
    };
  }

  private createManualModeError(operation: string): WorkerGpsProviderError {
    return new WorkerGpsProviderError(
      `GPS_PROVIDER=manual operates without external worker ${operation}.`,
      GpsErrorCode.GPS_PROVIDER_MANUAL_MODE,
      { contractStatus: 'GPS_PROVIDER_MANUAL_MODE' },
    );
  }
}
