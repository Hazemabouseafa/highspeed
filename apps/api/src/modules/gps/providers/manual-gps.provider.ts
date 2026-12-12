import { Injectable } from '@nestjs/common';
import { GpsErrorCode } from '@smart-fleet/shared/enums';
import {
  GpsProviderError,
  type ExternalDeviceRecord,
  type GpsProviderAdapter,
  type GpsProviderCapabilities,
  type GpsProviderHealth,
  type RawVendorPosition,
} from '../gps-provider.interface';

/**
 * Passive GPS provider adapter for manual operations mode (`GPS_PROVIDER=manual`).
 * Reports healthy readiness telemetry while rejecting external polling/webhook execution
 * with deterministic `GPS_PROVIDER_MANUAL_MODE` errors instead of opening outage incidents.
 */
@Injectable()
export class ManualGpsProvider implements GpsProviderAdapter {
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

  private createManualModeError(operation: string): GpsProviderError {
    return new GpsProviderError(
      `GPS_PROVIDER=manual operates without external vendor ${operation}. Use manual pinning or driver check-in instead.`,
      GpsErrorCode.GPS_PROVIDER_MANUAL_MODE,
      { contractStatus: 'GPS_PROVIDER_MANUAL_MODE' },
    );
  }
}
