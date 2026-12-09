'use client';

import { UserRole } from '@smart-fleet/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiRequestError,
  apiClient,
  clearAccessToken,
  getAccessToken,
  getCsrfTokenFromCookie,
  refreshAccessSession,
  setAccessToken,
  subscribeSessionRefresh,
  type ApiUserDto,
  type AuthSessionResponse,
} from './api-client';

export interface PublicBrandingSettings {
  companyName: string;
  logoUrl: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  supportWhatsapp: string | null;
  currency: string;
  timezone: string;
  defaultLocale: 'ar' | 'en';
  holdTtlSeconds: number;
  cancellationCutoffMinutes: number;
}

export const DEFAULT_PUBLIC_BRANDING: Readonly<PublicBrandingSettings> = {
  companyName: 'الأسطول الذكي للنقل',
  logoUrl: null,
  contactPhone: null,
  contactEmail: null,
  supportWhatsapp: null,
  currency: 'EGP',
  timezone: 'Africa/Cairo',
  defaultLocale: 'ar',
  holdTtlSeconds: 600,
  cancellationCutoffMinutes: 60,
};

export interface LoginCredentials {
  identifier: string;
  password: string;
}

export interface RegisterPayload {
  fullName: string;
  phone: string;
  email?: string;
  password: string;
  preferredLocale?: 'ar' | 'en';
}

export interface AuthContextValue {
  user: ApiUserDto | null;
  accessToken: string | null;
  permissions: string[];
  isAuthenticated: boolean;
  isLoading: boolean;
  isCustomer: boolean;
  isDriver: boolean;
  isAdmin: boolean;
  branding: PublicBrandingSettings;
  brandingLoaded: boolean;
  brandingOfflineFallback: boolean;
  applyBranding: (next: Partial<PublicBrandingSettings>) => void;
  refreshBranding: () => Promise<PublicBrandingSettings>;
  error: string | null;
  clearError: () => void;
  hasRole: (...roles: UserRole[]) => boolean;
  hasPermission: (permission: string) => boolean;
  getDefaultRedirectPath: (role?: UserRole) => string;
  login: (credentials: LoginCredentials) => Promise<ApiUserDto>;
  register: (payload: RegisterPayload) => Promise<ApiUserDto>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<ApiUserDto | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function getDefaultRedirectPathForRole(role?: UserRole | null): string {
  switch (role) {
    case UserRole.ADMIN:
      return '/admin';
    case UserRole.DRIVER:
      return '/driver';
    case UserRole.CUSTOMER:
    default:
      return '/book';
  }
}

function normalizeBrandingResponse(raw: Partial<PublicBrandingSettings> | null | undefined): PublicBrandingSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PUBLIC_BRANDING };
  }
  return {
    companyName:
      typeof raw.companyName === 'string' && raw.companyName.trim().length > 0
        ? raw.companyName.trim()
        : DEFAULT_PUBLIC_BRANDING.companyName,
    logoUrl: typeof raw.logoUrl === 'string' && raw.logoUrl.trim().length > 0 ? raw.logoUrl : null,
    contactPhone: typeof raw.contactPhone === 'string' ? raw.contactPhone : null,
    contactEmail: typeof raw.contactEmail === 'string' ? raw.contactEmail : null,
    supportWhatsapp: typeof raw.supportWhatsapp === 'string' ? raw.supportWhatsapp : null,
    currency:
      typeof raw.currency === 'string' && raw.currency.trim().length === 3
        ? raw.currency.toUpperCase()
        : DEFAULT_PUBLIC_BRANDING.currency,
    timezone:
      typeof raw.timezone === 'string' && raw.timezone.trim().length > 0
        ? raw.timezone
        : DEFAULT_PUBLIC_BRANDING.timezone,
    defaultLocale: raw.defaultLocale === 'en' ? 'en' : 'ar',
    holdTtlSeconds:
      typeof raw.holdTtlSeconds === 'number' && Number.isFinite(raw.holdTtlSeconds)
        ? raw.holdTtlSeconds
        : DEFAULT_PUBLIC_BRANDING.holdTtlSeconds,
    cancellationCutoffMinutes:
      typeof raw.cancellationCutoffMinutes === 'number' &&
      Number.isFinite(raw.cancellationCutoffMinutes)
        ? raw.cancellationCutoffMinutes
        : DEFAULT_PUBLIC_BRANDING.cancellationCutoffMinutes,
  };
}

export function AuthProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [user, setUser] = useState<ApiUserDto | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [accessTokenState, setAccessTokenState] = useState<string | null>(() => getAccessToken());
  const [isLoading, setIsLoading] = useState(true);
  const [branding, setBranding] = useState<PublicBrandingSettings>({ ...DEFAULT_PUBLIC_BRANDING });
  const [brandingLoaded, setBrandingLoaded] = useState(false);
  const [brandingOfflineFallback, setBrandingOfflineFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyAuthenticatedSession = useCallback((session: AuthSessionResponse) => {
    setAccessToken(session.accessToken);
    setAccessTokenState(session.accessToken);
    setUser(session.user);
    setPermissions(Array.isArray(session.permissions) ? session.permissions : session.user.permissions ?? []);
    setError(null);
  }, []);

  const clearAuthenticatedSession = useCallback(() => {
    clearAccessToken();
    setAccessTokenState(null);
    setUser(null);
    setPermissions([]);
  }, []);

  useEffect(() => {
    return subscribeSessionRefresh((session) => {
      if (session) {
        setAccessTokenState(session.accessToken);
        setUser(session.user);
        setPermissions(session.permissions);
      } else {
        setAccessTokenState(null);
        setUser(null);
        setPermissions([]);
      }
    });
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function hydrate() {
      const brandingPromise = apiClient
        .get<Partial<PublicBrandingSettings>>('/settings/public', {
          skipAuth: true,
          skipAuthRefresh: true,
          signal: controller.signal,
        })
        .then((data) => {
          if (!active) return;
          setBranding(normalizeBrandingResponse(data));
          setBrandingOfflineFallback(false);
          setBrandingLoaded(true);
        })
        .catch(() => {
          if (!active) return;
          setBranding({ ...DEFAULT_PUBLIC_BRANDING });
          setBrandingOfflineFallback(true);
          setBrandingLoaded(true);
        });

      const sessionPromise = (async () => {
        const hasToken = Boolean(getAccessToken());
        const hasCsrf = Boolean(getCsrfTokenFromCookie());
        if (!hasToken && !hasCsrf) {
          return;
        }

        try {
          const me = await apiClient.get<{ user: ApiUserDto }>('/auth/me', {
            signal: controller.signal,
          });
          if (!active) return;
          if (me?.user) {
            setUser(me.user);
            setPermissions(me.user.permissions ?? []);
            setAccessTokenState(getAccessToken());
          }
        } catch (err) {
          if (!active) return;
          if (err instanceof ApiRequestError && (err.statusCode === 401 || err.statusCode === 403)) {
            clearAuthenticatedSession();
          }
        }
      })();

      await Promise.all([brandingPromise, sessionPromise]);
      if (active) {
        setIsLoading(false);
      }
    }

    void hydrate();
    return () => {
      active = false;
      controller.abort();
    };
  }, [clearAuthenticatedSession]);

  const login = useCallback(
    async (credentials: LoginCredentials): Promise<ApiUserDto> => {
      setError(null);
      try {
        const session = await apiClient.post<AuthSessionResponse>(
          '/auth/login',
          {
            identifier: credentials.identifier.trim(),
            password: credentials.password,
          },
          { skipAuth: true, skipAuthRefresh: true },
        );
        applyAuthenticatedSession(session);
        return session.user;
      } catch (err) {
        const message =
          err instanceof ApiRequestError
            ? err.message
            : 'تعذر تسجيل الدخول، يرجى المحاولة مرة أخرى';
        setError(message);
        throw err;
      }
    },
    [applyAuthenticatedSession],
  );

  const register = useCallback(
    async (payload: RegisterPayload): Promise<ApiUserDto> => {
      setError(null);
      try {
        const cleanEmail = payload.email?.trim();
        const session = await apiClient.post<AuthSessionResponse>(
          '/auth/register',
          {
            fullName: payload.fullName.trim(),
            phone: payload.phone.trim(),
            ...(cleanEmail ? { email: cleanEmail } : {}),
            password: payload.password,
            preferredLocale: payload.preferredLocale ?? 'ar',
          },
          { skipAuth: true, skipAuthRefresh: true },
        );
        applyAuthenticatedSession(session);
        return session.user;
      } catch (err) {
        const message =
          err instanceof ApiRequestError
            ? err.message
            : 'تعذر إنشاء الحساب، يرجى التحقق من البيانات والمحاولة مجدداً';
        setError(message);
        throw err;
      }
    },
    [applyAuthenticatedSession],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      if (getCsrfTokenFromCookie()) {
        await apiClient.post<{ loggedOut: true }>(
          '/auth/logout',
          {},
          { skipAuth: true, skipAuthRefresh: true },
        );
      }
    } catch {
      // Clear local session state even if network logout fails
    } finally {
      clearAuthenticatedSession();
      setError(null);
    }
  }, [clearAuthenticatedSession]);

  const refreshSession = useCallback(async (): Promise<ApiUserDto | null> => {
    const refreshed = await refreshAccessSession();
    if (!refreshed) {
      clearAuthenticatedSession();
      return null;
    }
    applyAuthenticatedSession(refreshed);
    return refreshed.user;
  }, [applyAuthenticatedSession, clearAuthenticatedSession]);

  const hasRole = useCallback(
    (...roles: UserRole[]) => (user ? roles.includes(user.primaryRole) : false),
    [user],
  );

  const hasPermission = useCallback(
    (permission: string) => permissions.includes(permission),
    [permissions],
  );

  const applyBranding = useCallback((next: Partial<PublicBrandingSettings>) => {
    setBranding(normalizeBrandingResponse(next));
    setBrandingOfflineFallback(false);
    setBrandingLoaded(true);
  }, []);

  const refreshBranding = useCallback(async (): Promise<PublicBrandingSettings> => {
    try {
      const data = await apiClient.get<Partial<PublicBrandingSettings>>('/settings/public', {
        skipAuth: true,
        skipAuthRefresh: true,
      });
      const normalized = normalizeBrandingResponse(data);
      setBranding(normalized);
      setBrandingOfflineFallback(false);
      setBrandingLoaded(true);
      return normalized;
    } catch {
      return branding;
    }
  }, [branding]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      accessToken: accessTokenState,
      permissions,
      isAuthenticated: Boolean(user),
      isLoading,
      isCustomer: user?.primaryRole === UserRole.CUSTOMER,
      isDriver: user?.primaryRole === UserRole.DRIVER,
      isAdmin: user?.primaryRole === UserRole.ADMIN,
      branding,
      brandingLoaded,
      brandingOfflineFallback,
      applyBranding,
      refreshBranding,
      error,
      clearError: () => setError(null),
      hasRole,
      hasPermission,
      getDefaultRedirectPath: (role?: UserRole) =>
        getDefaultRedirectPathForRole(role ?? user?.primaryRole),
      login,
      register,
      logout,
      refreshSession,
    }),
    [
      accessTokenState,
      applyBranding,
      branding,
      brandingLoaded,
      brandingOfflineFallback,
      error,
      hasPermission,
      hasRole,
      isLoading,
      login,
      logout,
      permissions,
      refreshBranding,
      refreshSession,
      register,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
