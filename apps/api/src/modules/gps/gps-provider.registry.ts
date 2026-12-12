import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GpsErrorCode } from '@smart-fleet/shared/enums';
import type { AppEnv, GpsProviderMode, NodeEnvironment } from '../../config/env';
import {
  GpsProviderError,
  type GpsProviderAdapter,
  type GpsProviderConfigStatus,
} from './gps-provider.interface';
import { ITrackGpsAdapter } from './providers/itrack-gps.adapter';
import { ManualGpsProvider } from './providers/manual-gps.provider';
import { MockGpsProvider } from './providers/mock-gps.provider';

@Injectable()
export class GpsProviderRegistry {
  constructor(
    @Inject(ManualGpsProvider) private readonly manualProvider: ManualGpsProvider,
    @Inject(MockGpsProvider) private readonly mockProvider: MockGpsProvider,
    @Inject(ITrackGpsAdapter) private readonly itrackAdapter: ITrackGpsAdapter,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  getConfiguredProviderKey(): GpsProviderMode {
    const fromConfig = this.configService?.get('gpsProvider', { infer: true });
    if (fromConfig === 'manual' || fromConfig === 'mock' || fromConfig === 'itrack') {
      return fromConfig;
    }

    const raw = process.env.GPS_PROVIDER?.trim().toLowerCase();
    if (raw === 'manual') {
      return 'manual';
    }
    if (raw === 'itrack') {
      return 'itrack';
    }
    if (raw === 'mock') {
      return 'mock';
    }

    const nodeEnv: NodeEnvironment | string =
      this.configService?.get('nodeEnv', { infer: true }) ??
      process.env.NODE_ENV ??
      'development';
    if (nodeEnv === 'production') {
      throw new GpsProviderError(
        'GPS_PROVIDER must be configured explicitly in production.',
        GpsErrorCode.GPS_PROVIDER_AUTH_FAILED,
        { contractStatus: 'GPS_PROVIDER_UNCONFIGURED' },
      );
    }

    return 'mock';
  }

  getConfigStatus(): GpsProviderConfigStatus {
    const providerKey = this.getConfiguredProviderKey();
    if (providerKey === 'manual') {
      return {
        provider: 'manual',
        configured: true,
        contractFinalized: true,
        missingKeys: [],
        reasonCode: 'MANUAL_OPERATIONS_MODE',
      };
    }

    if (providerKey === 'mock') {
      const allowed = this.mockProvider.isAllowedInCurrentEnv();
      return {
        provider: 'mock',
        configured: allowed,
        contractFinalized: allowed,
        missingKeys: [],
        ...(allowed ? {} : { reasonCode: 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION' }),
      };
    }

    const itrackMeta = this.itrackAdapter.getConfigMetadata();
    return {
      provider: 'itrack',
      configured: itrackMeta.configured,
      contractFinalized: false,
      missingKeys: itrackMeta.missingKeys,
      reasonCode: 'ITRACK_CONTRACT_NOT_FINALIZED',
    };
  }

  getProvider(providerKey: string): GpsProviderAdapter {
    const normalized = providerKey.trim().toLowerCase();
    if (normalized === 'manual') {
      return this.manualProvider;
    }
    if (normalized === 'mock') {
      this.mockProvider.assertAllowedInCurrentEnv();
      return this.mockProvider;
    }
    if (normalized === 'itrack') {
      return this.itrackAdapter;
    }

    throw new GpsProviderError(
      `Unsupported GPS provider "${providerKey}".`,
      GpsErrorCode.GPS_UNSUPPORTED_OPERATION,
    );
  }

  getActiveProvider(): GpsProviderAdapter {
    return this.getProvider(this.getConfiguredProviderKey());
  }
}
