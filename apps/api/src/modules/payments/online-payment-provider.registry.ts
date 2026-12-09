import { Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../../config/env';
import { ConfiguredOnlinePaymentProvider } from './configured-online-payment.provider';
import { ONLINE_PAYMENT_PROVIDERS, type OnlinePaymentProvider } from './payments.types';

/**
 * Registry of vendor-agnostic online payment adapters. Defaults to `none` (`503 PAYMENT_PROVIDER_UNCONFIGURED`).
 */
@Injectable()
export class OnlinePaymentProviderRegistry {
  private readonly providers = new Map<string, OnlinePaymentProvider>();
  private runtimeActiveKeyOverride: string | null = null;

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
    @Optional()
    @Inject(ONLINE_PAYMENT_PROVIDERS)
    injectedProviders?: OnlinePaymentProvider[],
    @Optional()
    @Inject(ConfiguredOnlinePaymentProvider)
    configuredProvider?: ConfiguredOnlinePaymentProvider,
  ) {
    if (configuredProvider && configuredProvider.isConfigured()) {
      this.registerProvider(configuredProvider);
    }

    if (Array.isArray(injectedProviders)) {
      for (const provider of injectedProviders) {
        if (provider?.providerKey) {
          this.registerProvider(provider);
        }
      }
    }
  }

  registerProvider(provider: OnlinePaymentProvider, options?: { activate?: boolean }): void {
    const key = provider.providerKey.trim().toLowerCase();
    if (!key || key === 'none' || key === 'cash') {
      throw new Error(`Invalid online payment provider key: "${provider.providerKey}"`);
    }
    this.providers.set(key, provider);
    if (options?.activate) {
      this.runtimeActiveKeyOverride = key;
    }
  }

  unregisterProvider(providerKey: string): void {
    const key = providerKey.trim().toLowerCase();
    this.providers.delete(key);
    if (this.runtimeActiveKeyOverride === key) {
      this.runtimeActiveKeyOverride = null;
    }
  }

  setActiveProviderKey(providerKey: string | null): void {
    this.runtimeActiveKeyOverride = providerKey ? providerKey.trim().toLowerCase() : null;
  }

  getConfiguredProviderKey(): string {
    if (this.runtimeActiveKeyOverride) {
      return this.runtimeActiveKeyOverride;
    }
    const fromCfg = this.configService?.get('onlinePaymentProvider', { infer: true });
    if (typeof fromCfg === 'string' && fromCfg.trim().length > 0) {
      return fromCfg.trim().toLowerCase();
    }
    return (process.env.ONLINE_PAYMENT_PROVIDER ?? 'none').trim().toLowerCase() || 'none';
  }

  getProviderByKey(providerKey: string): OnlinePaymentProvider | null {
    const normalized = providerKey.trim().toLowerCase();
    if (!normalized || normalized === 'none' || normalized === 'cash') {
      return null;
    }
    return this.providers.get(normalized) ?? null;
  }

  getActiveOnlineProvider(): OnlinePaymentProvider {
    const activeKey = this.getConfiguredProviderKey();
    if (activeKey === 'none') {
      throw new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_UNCONFIGURED',
        message: 'الدفع الإلكتروني غير مفعّل حالياً؛ يمكنك اختيار الدفع نقداً أو المحاولة لاحقاً',
      });
    }

    const provider = this.providers.get(activeKey);
    if (!provider) {
      throw new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_UNCONFIGURED',
        message: `مزود الدفع الإلكتروني (${activeKey}) غير مسجل أو غير مهيأ`,
      });
    }
    return provider;
  }

  getRegistryStatus(): {
    activeProviderKey: string;
    configured: boolean;
    registeredProviderKeys: string[];
  } {
    const activeProviderKey = this.getConfiguredProviderKey();
    return {
      activeProviderKey,
      configured: activeProviderKey !== 'none' && this.providers.has(activeProviderKey),
      registeredProviderKeys: Array.from(this.providers.keys()),
    };
  }
}
