import type { GpsProviderAdapter } from '@smart-fleet/shared/contracts/gps';
import { GpsErrorCode } from '@smart-fleet/shared/enums';
import type { WorkerEnv, WorkerGpsProviderMode } from '../config/env';
import { WorkerITrackGpsAdapter } from './itrack-gps.adapter';
import { WorkerManualGpsAdapter } from './manual-gps.adapter';
import { WorkerMockGpsAdapter } from './mock-gps.adapter';
import { WorkerGpsProviderError, type WorkerGpsProviderConfigStatus } from './worker-gps-provider';

export class WorkerGpsProviderRegistry {
  readonly manualAdapter: WorkerManualGpsAdapter;
  readonly mockAdapter: WorkerMockGpsAdapter;
  readonly itrackAdapter: WorkerITrackGpsAdapter;
  private readonly env: WorkerEnv;

  constructor(env: WorkerEnv) {
    this.env = env;
    this.manualAdapter = new WorkerManualGpsAdapter();
    this.mockAdapter = new WorkerMockGpsAdapter(env);
    this.itrackAdapter = new WorkerITrackGpsAdapter(env);
  }

  getConfiguredProviderKey(): WorkerGpsProviderMode {
    return this.env.gpsProvider;
  }

  getConfigStatus(): WorkerGpsProviderConfigStatus {
    const key = this.getConfiguredProviderKey();
    if (key === 'manual') {
      return {
        provider: 'manual',
        configured: true,
        contractFinalized: true,
        missingKeys: [],
        reasonCode: 'MANUAL_OPERATIONS_MODE',
      };
    }

    if (key === 'mock') {
      const allowed = this.mockAdapter.isAllowedInCurrentEnv();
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
      return this.manualAdapter;
    }
    if (normalized === 'mock') {
      this.mockAdapter.assertAllowedInCurrentEnv();
      return this.mockAdapter;
    }
    if (normalized === 'itrack') {
      return this.itrackAdapter;
    }
    throw new WorkerGpsProviderError(
      `Unsupported GPS provider "${providerKey}".`,
      GpsErrorCode.GPS_UNSUPPORTED_OPERATION,
    );
  }

  getActiveProvider(): GpsProviderAdapter {
    return this.getProvider(this.getConfiguredProviderKey());
  }
}
