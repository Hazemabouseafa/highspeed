import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GpsErrorCode, GpsSource } from '@smart-fleet/shared/enums';
import type { AppEnv } from '../../../config/env';
import {
  GpsProviderError,
  type ExternalDeviceRecord,
  type GpsProviderAdapter,
  type GpsProviderCapabilities,
  type GpsProviderHealth,
  type RawVendorPosition,
} from '../gps-provider.interface';
import { canonicalVendorPositionFixtureSchema, sanitizeGpsMetadata } from '../gps.schemas';

export interface ITrackConfigMetadata {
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
 * Live HTTP/webhook bindings remain intentionally disabled until official vendor specifications arrive;
 * zero endpoints, headers, or proprietary JSON response schemas are fabricated here.
 */
@Injectable()
export class ITrackGpsAdapter implements GpsProviderAdapter {
  readonly providerKey = 'itrack';

  private lastSuccessfulSyncAt: Date | null = null;
  private lastErrorAt: Date | null = null;
  private consecutiveFailures = 0;
  private circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  getConfigMetadata(): ITrackConfigMetadata {
    const baseUrl = this.readOptionalEnv('itrackBaseUrl', 'ITRACK_BASE_URL');
    const authMode = this.readOptionalEnv('itrackAuthMode', 'ITRACK_AUTH_MODE') ?? null;
    const apiKey = this.readOptionalEnv('itrackApiKey', 'ITRACK_API_KEY');
    const username = this.readOptionalEnv('itrackUsername', 'ITRACK_USERNAME');
    const password = this.readOptionalEnv('itrackPassword', 'ITRACK_PASSWORD');
    const webhookSecret = this.readOptionalEnv('itrackWebhookSecret', 'ITRACK_WEBHOOK_SECRET');

    const hasBaseUrl = Boolean(baseUrl);
    const hasCredentials = Boolean(apiKey || (username && password));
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
      hasWebhookSecret: Boolean(webhookSecret),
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

  async parseWebhook(
    _headers: Record<string, string | string[] | undefined>,
    _rawBody: Buffer,
  ): Promise<RawVendorPosition[]> {
    throw this.createNotFinalizedError('parseWebhook');
  }

  async healthCheck(): Promise<GpsProviderHealth> {
    return {
      provider: this.providerKey,
      healthy: false,
      lastSuccessfulSyncAt: this.lastSuccessfulSyncAt,
      lastErrorAt: this.lastErrorAt ?? new Date(),
      lastErrorCode: 'ITRACK_CONTRACT_NOT_FINALIZED',
      consecutiveFailures: this.consecutiveFailures,
      circuitState: this.circuitState,
    };
  }

  /**
   * Normalizes sanitized canonical fixture payloads for contract tests without inventing
   * undocumented vendor response keys.
   */
  normalizeCanonicalFixturePositions(
    rawFixtures: unknown,
    defaultSource: GpsSource = GpsSource.ITRACK_POLL,
  ): RawVendorPosition[] {
    const candidates = Array.isArray(rawFixtures) ? rawFixtures : [rawFixtures];
    const normalized: RawVendorPosition[] = [];

    for (const item of candidates) {
      const parsed = canonicalVendorPositionFixtureSchema.parse(item);
      const safeMetadata = sanitizeGpsMetadata(parsed.metadata);
      const hashSource = {
        externalDeviceId: parsed.externalDeviceId,
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        recordedAt:
          parsed.recordedAt instanceof Date
            ? parsed.recordedAt.toISOString()
            : String(parsed.recordedAt),
        source: parsed.source ?? defaultSource,
      };
      const rawPayloadHash =
        parsed.rawPayloadHash ??
        createHash('sha256').update(JSON.stringify(hashSource)).digest('hex');

      normalized.push({
        externalDeviceId: parsed.externalDeviceId,
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        ...(parsed.speed !== undefined ? { speed: parsed.speed } : {}),
        ...(parsed.heading !== undefined ? { heading: parsed.heading } : {}),
        recordedAt: parsed.recordedAt,
        ...(parsed.receivedAt !== undefined ? { receivedAt: parsed.receivedAt } : {}),
        source: parsed.source ?? defaultSource,
        ...(parsed.isDeviceOffline !== undefined
          ? { isDeviceOffline: parsed.isDeviceOffline }
          : {}),
        rawPayloadHash,
        ...(safeMetadata ? { metadata: safeMetadata } : {}),
      });
    }

    return normalized;
  }

  private createNotFinalizedError(operation: string): GpsProviderError {
    const meta = this.getConfigMetadata();
    this.lastErrorAt = new Date();
    const missingSummary =
      meta.missingKeys.length > 0
        ? ` Missing env config keys: ${meta.missingKeys.join(', ')}.`
        : ' Vendor env metadata present, awaiting official docs/ITRACK_INTEGRATION_CONTRACT.md §5 endpoint & schema sign-off.';

    return new GpsProviderError(
      `ITRACK_CONTRACT_NOT_FINALIZED: Official iTrack vendor API contract is not finalized for ${operation}.${missingSummary}`,
      GpsErrorCode.GPS_PROVIDER_AUTH_FAILED,
      {
        contractStatus: 'ITRACK_CONTRACT_NOT_FINALIZED',
        extraSecrets: this.getConfiguredSecrets(),
      },
    );
  }

  private readOptionalEnv(configKey: keyof AppEnv, envKey: string): string | undefined {
    const fromConfig = this.configService?.get(configKey, { infer: true });
    if (typeof fromConfig === 'string' && fromConfig.trim().length > 0) {
      return fromConfig.trim();
    }
    const fromProc = process.env[envKey];
    if (typeof fromProc === 'string' && fromProc.trim().length > 0) {
      return fromProc.trim();
    }
    return undefined;
  }

  private getConfiguredSecrets(): Array<string | undefined> {
    return [
      this.readOptionalEnv('itrackApiKey', 'ITRACK_API_KEY'),
      this.readOptionalEnv('itrackUsername', 'ITRACK_USERNAME'),
      this.readOptionalEnv('itrackPassword', 'ITRACK_PASSWORD'),
      this.readOptionalEnv('itrackWebhookSecret', 'ITRACK_WEBHOOK_SECRET'),
    ];
  }
}
