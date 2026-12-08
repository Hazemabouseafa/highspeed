import type {
  ExternalDeviceRecord,
  GpsProviderAdapter,
  GpsProviderCapabilities,
  GpsProviderHealth,
  NormalizedGpsPosition,
  RawVendorPosition,
} from '@smart-fleet/shared/contracts/gps';
import type { GpsErrorCode } from '@smart-fleet/shared/enums';
import { redactSensitiveText } from '../../common/utils/redact';

export type {
  ExternalDeviceRecord,
  GpsProviderAdapter,
  GpsProviderCapabilities,
  GpsProviderHealth,
  NormalizedGpsPosition,
  RawVendorPosition,
};

export const GPS_PROVIDER_ADAPTERS = Symbol('GPS_PROVIDER_ADAPTERS');

export interface GpsProviderConfigStatus {
  provider: string;
  configured: boolean;
  contractFinalized: boolean;
  missingKeys: string[];
  reasonCode?: string;
}

export interface GpsProviderErrorOptions {
  contractStatus?: string;
  extraSecrets?: readonly (string | null | undefined)[];
}

/**
 * Sanitized provider-layer error that strips credentials/tokens before propagation.
 */
export class GpsProviderError extends Error {
  readonly errorCode: GpsErrorCode;
  readonly contractStatus: string | undefined;

  constructor(
    message: string,
    errorCode: GpsErrorCode,
    options?: GpsProviderErrorOptions,
  ) {
    super(redactSensitiveText(message, options?.extraSecrets));
    this.name = 'GpsProviderError';
    this.errorCode = errorCode;
    this.contractStatus = options?.contractStatus;
  }
}
