import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GpsSource, LocationFreshness, TelemetryMode, UserRole } from '@smart-fleet/shared';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '../src/app/login/page';
import RegisterPage from '../src/app/register/page';
import { FleetMap } from '../src/components/map/FleetMap';
import { ConfirmDialog } from '../src/components/ui/ConfirmDialog';
import {
  ApiRequestError,
  apiClient,
  clearAccessToken,
  getAccessToken,
  refreshAccessSession,
  resolveApiBaseUrl,
  setAccessToken,
  subscribeSessionRefresh,
} from '../src/lib/api-client';
import { AuthProvider, useAuth } from '../src/lib/auth-context';
import { usePersistentDraft } from '../src/lib/draft-storage';
import { resolveSocketBaseUrl, useRealtimeConnection } from '../src/lib/realtime-client';

const pushMock = vi.fn();
const replaceMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
    prefetch: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

interface MockSocketInstance {
  connected: boolean;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  emit: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  io: {
    on: ReturnType<typeof vi.fn>;
    off: ReturnType<typeof vi.fn>;
  };
  __trigger: (event: string, ...args: unknown[]) => void;
  __triggerIo: (event: string, ...args: unknown[]) => void;
}

const mockSocketRegistry: MockSocketInstance[] = [];

vi.mock('socket.io-client', () => {
  return {
    io: vi.fn(() => {
      const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
      const ioListeners = new Map<string, Array<(...args: unknown[]) => void>>();
      const socket: MockSocketInstance = {
        connected: false,
        on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
          const list = listeners.get(event) ?? [];
          list.push(handler);
          listeners.set(event, list);
          return socket;
        }),
        off: vi.fn((event: string, handler?: (...args: unknown[]) => void) => {
          if (!handler) {
            listeners.delete(event);
          } else {
            listeners.set(
              event,
              (listeners.get(event) ?? []).filter((h) => h !== handler),
            );
          }
          return socket;
        }),
        emit: vi.fn((event: string, payload: unknown, ack?: (res: unknown) => void) => {
          if (typeof ack === 'function') {
            if (event === 'sync:snapshot') {
              ack({
                ok: true,
                data: {
                  role: UserRole.CUSTOMER,
                  generatedAtUtc: '2026-12-08T12:00:00.000Z',
                  bookings: [],
                  trackedTrips: [],
                },
              });
            } else {
              ack({ ok: true, data: { room: 'room-1' } });
            }
          }
          return socket;
        }),
        disconnect: vi.fn(() => {
          socket.connected = false;
        }),
        connect: vi.fn(() => {
          socket.connected = true;
        }),
        io: {
          on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
            const list = ioListeners.get(event) ?? [];
            list.push(handler);
            ioListeners.set(event, list);
          }),
          off: vi.fn((event: string, handler?: (...args: unknown[]) => void) => {
            if (!handler) {
              ioListeners.delete(event);
            } else {
              ioListeners.set(
                event,
                (ioListeners.get(event) ?? []).filter((h) => h !== handler),
              );
            }
          }),
        },
        __trigger: (event: string, ...args: unknown[]) => {
          if (event === 'connect') socket.connected = true;
          if (event === 'disconnect') socket.connected = false;
          for (const handler of listeners.get(event) ?? []) {
            handler(...args);
          }
        },
        __triggerIo: (event: string, ...args: unknown[]) => {
          for (const handler of ioListeners.get(event) ?? []) {
            handler(...args);
          }
        },
      };
      mockSocketRegistry.push(socket);
      return socket;
    }),
  };
});

function clearCookies() {
  document.cookie = 'sf_csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('apiClient CSRF, credentials, and single 401 refresh', () => {
  beforeEach(() => {
    clearAccessToken();
    clearCookies();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearAccessToken();
    clearCookies();
  });

  it('sends credentials: include, attaches X-CSRF-Token from sf_csrf_token on mutations, and keeps tokens out of localStorage', async () => {
    document.cookie = 'sf_csrf_token=csrf_abc_123; path=/';
    setAccessToken('jwt_initial_token');

    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }, 200));
    vi.stubGlobal('fetch', fetchMock);

    await apiClient.post('/bookings', { tripId: 't-1', bookingType: 'SEAT', seatCount: 1 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:4000/api/v1/bookings');
    expect(init.credentials).toBe('include');

    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer jwt_initial_token');
    expect(headers.get('X-CSRF-Token')).toBe('csrf_abc_123');
    expect(localStorage.length).toBe(0);
  });

  it('refreshes access token once on 401 and deduplicates concurrent 401 retries', async () => {
    document.cookie = 'sf_csrf_token=csrf_rotate_99; path=/';
    setAccessToken('expired_token');

    let refreshCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);

      if (url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        expect(init?.credentials).toBe('include');
        expect(headers.get('X-CSRF-Token')).toBe('csrf_rotate_99');
        return jsonResponse({
          user: {
            id: 'u-1',
            email: 'rider@example.com',
            phone: '+201012345678',
            fullName: 'أحمد حسن',
            primaryRole: UserRole.CUSTOMER,
            status: 'ACTIVE',
            preferredLocale: 'ar',
            driverId: null,
          },
          accessToken: 'fresh_token_456',
          expiresInSeconds: 900,
          permissions: ['bookings:read_own'],
        });
      }

      if (headers.get('Authorization') === 'Bearer expired_token') {
        return jsonResponse(
          {
            statusCode: 401,
            errorCode: 'AUTH_TOKEN_EXPIRED',
            message: 'انتهت صلاحية الجلسة',
          },
          401,
        );
      }

      return jsonResponse({ items: ['b-1'] }, 200);
    });
    vi.stubGlobal('fetch', fetchMock);

    const [resA, resB] = await Promise.all([
      apiClient.get<{ items: string[] }>('/bookings/me'),
      apiClient.get<{ items: string[] }>('/notifications/me'),
    ]);

    expect(resA.items).toEqual(['b-1']);
    expect(resB.items).toEqual(['b-1']);
    expect(refreshCount).toBe(1);
    expect(getAccessToken()).toBe('fresh_token_456');
  });

  it('normalizes backend error payloads into typed ApiRequestError', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          statusCode: 409,
          errorCode: 'INSUFFICIENT_SEAT_CAPACITY',
          message: 'عذراً، لا تتوفر مقاعد كافية على هذه الرحلة',
          traceId: 'trace-123',
        },
        409,
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiClient.post('/bookings', {})).rejects.toMatchObject({
      name: 'ApiRequestError',
      statusCode: 409,
      errorCode: 'INSUFFICIENT_SEAT_CAPACITY',
      message: 'عذراً، لا تتوفر مقاعد كافية على هذه الرحلة',
      traceId: 'trace-123',
    });
    expect(ApiRequestError).toBeDefined();
  });

  it('notifies session refresh listeners with null when refreshAccessSession runs without a CSRF cookie', async () => {
    setAccessToken('stale_token_without_csrf');
    const listener = vi.fn();
    const unsubscribe = subscribeSessionRefresh(listener);

    try {
      const result = await refreshAccessSession();
      expect(result).toBeNull();
      expect(getAccessToken()).toBeNull();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(null);
    } finally {
      unsubscribe();
    }
  });

  it('preserves and rethrows DOMException AbortError when request signal is aborted', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted by caller', 'AbortError'));
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pending = apiClient.get('/bookings/me', { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(DOMException);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('usePersistentDraft sessionStorage safety', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  function DraftHarness() {
    const { draft, updateDraft, clearDraft, restoredFromDraft } = usePersistentDraft('booking-search', {
      pickupLabel: '',
      destinationLabel: '',
      seatCount: 1,
    });

    return (
      <div>
        <span data-testid="restored">{restoredFromDraft ? 'yes' : 'no'}</span>
        <span data-testid="pickup-val">{draft.pickupLabel}</span>
        <button
          type="button"
          onClick={() =>
            updateDraft({
              pickupLabel: 'المعادي',
              // Deliberately cast to verify runtime stripping of forbidden token keys
              ...({ accessToken: 'secret-jwt', refreshToken: 'secret-rt' } as Record<string, unknown>),
            })
          }
        >
          حفظ المسودة
        </button>
        <button type="button" onClick={clearDraft}>
          مسح المسودة
        </button>
      </div>
    );
  }

  it('saves and restores non-sensitive drafts in sessionStorage without storing tokens or writing localStorage', async () => {
    const { unmount } = render(<DraftHarness />);

    fireEvent.click(screen.getByRole('button', { name: 'حفظ المسودة' }));

    expect(localStorage.length).toBe(0);
    const storedRaw = sessionStorage.getItem('sf_draft:booking-search');
    expect(storedRaw).toBeTruthy();
    expect(storedRaw).toContain('المعادي');
    expect(storedRaw).not.toContain('secret-jwt');
    expect(storedRaw).not.toContain('secret-rt');

    unmount();
    render(<DraftHarness />);

    await waitFor(() => {
      expect(screen.getByTestId('pickup-val')).toHaveTextContent('المعادي');
    });
    expect(screen.getByTestId('restored')).toHaveTextContent('yes');

    fireEvent.click(screen.getByRole('button', { name: 'مسح المسودة' }));
    expect(sessionStorage.getItem('sf_draft:booking-search')).toBeNull();
  });

  it('handles corrupted JSON and throwing sessionStorage gracefully without crashing', async () => {
    sessionStorage.setItem('sf_draft:booking-search', '{corrupted-json');
    const { unmount } = render(<DraftHarness />);

    await waitFor(() => {
      expect(screen.getByTestId('restored')).toHaveTextContent('no');
    });
    expect(screen.getByTestId('pickup-val')).toHaveTextContent('');
    unmount();

    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });

    try {
      render(<DraftHarness />);
      expect(screen.getByTestId('restored')).toHaveTextContent('no');
      fireEvent.click(screen.getByRole('button', { name: 'حفظ المسودة' }));
      expect(screen.getByTestId('pickup-val')).toHaveTextContent('المعادي');
      fireEvent.click(screen.getByRole('button', { name: 'مسح المسودة' }));
      expect(screen.getByTestId('pickup-val')).toHaveTextContent('');
    } finally {
      getItemSpy.mockRestore();
      setItemSpy.mockRestore();
      removeItemSpy.mockRestore();
    }
  });

  it('discards expired drafts beyond ttlMs and removes them from sessionStorage', async () => {
    sessionStorage.setItem(
      'sf_draft:booking-ttl',
      JSON.stringify({
        savedAt: Date.now() - 10_000,
        data: { pickupLabel: 'مسودة منتهية', destinationLabel: 'الهرم', seatCount: 2 },
      }),
    );

    function TtlDraftHarness() {
      const { draft, restoredFromDraft } = usePersistentDraft(
        'booking-ttl',
        { pickupLabel: '', destinationLabel: '', seatCount: 1 },
        { ttlMs: 1_000 },
      );
      return (
        <div>
          <span data-testid="ttl-restored">{restoredFromDraft ? 'yes' : 'no'}</span>
          <span data-testid="ttl-pickup">{draft.pickupLabel}</span>
        </div>
      );
    }

    render(<TtlDraftHarness />);

    await waitFor(() => {
      expect(screen.getByTestId('ttl-restored')).toHaveTextContent('no');
    });
    expect(screen.getByTestId('ttl-pickup')).toHaveTextContent('');
    expect(sessionStorage.getItem('sf_draft:booking-ttl')).toBeNull();
  });

  it('keeps setDraft pure under React StrictMode and preserves sequential updateDraft patches', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    function StrictDraftHarness() {
      const { draft, updateDraft } = usePersistentDraft('booking-strict', {
        pickupLabel: '',
        destinationLabel: '',
        seatCount: 1,
      });

      return (
        <div>
          <span data-testid="strict-pickup">{draft.pickupLabel}</span>
          <span data-testid="strict-dest">{draft.destinationLabel}</span>
          <button
            type="button"
            onClick={() => {
              updateDraft({ pickupLabel: 'التحرير' });
              updateDraft({ destinationLabel: 'المعادي' });
            }}
          >
            تحديث متتالي
          </button>
        </div>
      );
    }

    try {
      render(
        <StrictMode>
          <StrictDraftHarness />
        </StrictMode>,
      );

      setItemSpy.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'تحديث متتالي' }));

      expect(screen.getByTestId('strict-pickup')).toHaveTextContent('التحرير');
      expect(screen.getByTestId('strict-dest')).toHaveTextContent('المعادي');
      // 2 sequential updateDraft calls must write sessionStorage exactly 2 times (not 4x under StrictMode)
      expect(setItemSpy).toHaveBeenCalledTimes(2);
    } finally {
      setItemSpy.mockRestore();
    }
  });
});

describe('AuthProvider & useRealtimeConnection', () => {
  beforeEach(() => {
    clearAccessToken();
    clearCookies();
    mockSocketRegistry.length = 0;
    vi.restoreAllMocks();
  });

  function AuthAndRealtimeProbe() {
    const { user, branding, isAdmin, isLoading } = useAuth();
    const realtime = useRealtimeConnection({
      tripIds: ['11111111-1111-4111-8111-111111111111'],
      bookingIds: ['22222222-2222-4222-8222-222222222222'],
    });

    return (
      <div>
        <span data-testid="company-name">{branding.companyName}</span>
        <span data-testid="auth-loading">{isLoading ? 'loading' : 'ready'}</span>
        <span data-testid="user-name">{user?.fullName ?? 'guest'}</span>
        <span data-testid="is-admin">{isAdmin ? 'yes' : 'no'}</span>
        <span data-testid="rt-state">{realtime.connectionState}</span>
        <span data-testid="rt-error">{realtime.lastError ?? ''}</span>
      </div>
    );
  }

  it('hydrates /auth/me and /settings/public safely and synchronizes socket reconnect snapshots', async () => {
    setAccessToken('valid_admin_token');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse({
          companyName: 'شركة النيل للنقل الذكي',
          logoUrl: null,
          contactPhone: '+201000000001',
          contactEmail: 'support@nilefleet.eg',
          supportWhatsapp: null,
          currency: 'EGP',
          timezone: 'Africa/Cairo',
          defaultLocale: 'ar',
          holdTtlSeconds: 600,
          cancellationCutoffMinutes: 60,
        });
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          user: {
            id: 'admin-1',
            email: 'admin@nilefleet.eg',
            phone: '+201000000001',
            fullName: 'مدير التشغيل',
            primaryRole: UserRole.ADMIN,
            status: 'ACTIVE',
            preferredLocale: 'ar',
            driverId: null,
            roleKeys: ['ADMIN'],
            permissions: ['gps:read'],
          },
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthAndRealtimeProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('ready');
    });

    expect(screen.getByTestId('company-name')).toHaveTextContent('شركة النيل للنقل الذكي');
    expect(screen.getByTestId('user-name')).toHaveTextContent('مدير التشغيل');
    expect(screen.getByTestId('is-admin')).toHaveTextContent('yes');

    const socket = mockSocketRegistry.at(-1);
    expect(socket).toBeDefined();

    act(() => {
      socket?.__trigger('connect');
    });

    expect(screen.getByTestId('rt-state')).toHaveTextContent('online');
    expect(socket?.emit).toHaveBeenCalledWith(
      'subscribe:trip',
      { tripId: '11111111-1111-4111-8111-111111111111' },
      expect.any(Function),
    );
    expect(socket?.emit).toHaveBeenCalledWith('sync:snapshot', {}, expect.any(Function));

    act(() => {
      socket?.__triggerIo('reconnect_attempt', 1);
    });
    expect(screen.getByTestId('rt-state')).toHaveTextContent('reconnecting');
  });

  it('falls back to default branding when /settings/public fails offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    render(
      <AuthProvider>
        <AuthAndRealtimeProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('ready');
    });
    expect(screen.getByTestId('company-name')).toHaveTextContent('هاي سبيد للنقل');
    expect(screen.getByTestId('user-name')).toHaveTextContent('guest');
  });

  it('re-emits subscribe:trip and subscribe:booking after disconnect -> connect', async () => {
    setAccessToken('valid_reconnect_token');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/settings/public')) {
          return jsonResponse({ companyName: 'هاي سبيد للنقل' });
        }
        if (url.endsWith('/auth/me')) {
          return jsonResponse({
            user: {
              id: 'cust-1',
              email: null,
              phone: '+201012345678',
              fullName: 'عميل مباشر',
              primaryRole: UserRole.CUSTOMER,
              status: 'ACTIVE',
              preferredLocale: 'ar',
              driverId: null,
            },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <AuthProvider>
        <AuthAndRealtimeProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('ready');
    });

    const socket = mockSocketRegistry.at(-1)!;
    expect(socket).toBeDefined();

    act(() => {
      socket.__trigger('connect');
    });

    await waitFor(() => {
      expect(socket.emit.mock.calls.filter(([ev]) => ev === 'subscribe:trip')).toHaveLength(1);
      expect(socket.emit.mock.calls.filter(([ev]) => ev === 'subscribe:booking')).toHaveLength(1);
    });

    act(() => {
      socket.__trigger('disconnect', 'transport close');
    });
    expect(screen.getByTestId('rt-state')).toHaveTextContent('reconnecting');

    act(() => {
      socket.__trigger('connect');
    });

    await waitFor(() => {
      expect(socket.emit.mock.calls.filter(([ev]) => ev === 'subscribe:trip')).toHaveLength(2);
    });
    const reconnectTripSubs = socket.emit.mock.calls.filter(([ev]) => ev === 'subscribe:trip');
    const reconnectBookingSubs = socket.emit.mock.calls.filter(([ev]) => ev === 'subscribe:booking');
    expect(reconnectTripSubs).toHaveLength(2);
    expect(reconnectBookingSubs).toHaveLength(2);
    expect(reconnectTripSubs[1]?.[1]).toEqual({ tripId: '11111111-1111-4111-8111-111111111111' });
    expect(reconnectBookingSubs[1]?.[1]).toEqual({ bookingId: '22222222-2222-4222-8222-222222222222' });
  });

  it('recovers from AUTH_TOKEN_INVALID realtime:error via session refresh and socket reconnect, or goes offline on refresh failure', async () => {
    document.cookie = 'sf_csrf_token=csrf_rt_sync; path=/';
    setAccessToken('expired_socket_jwt');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse({ companyName: 'الأسطول الذكي للنقل' });
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          user: {
            id: 'cust-1',
            email: null,
            phone: '+201012345678',
            fullName: 'عميل مباشر',
            primaryRole: UserRole.CUSTOMER,
            status: 'ACTIVE',
            preferredLocale: 'ar',
            driverId: null,
          },
        });
      }
      if (url.endsWith('/auth/refresh')) {
        return jsonResponse({
          user: {
            id: 'cust-1',
            email: null,
            phone: '+201012345678',
            fullName: 'عميل مباشر',
            primaryRole: UserRole.CUSTOMER,
            status: 'ACTIVE',
            preferredLocale: 'ar',
            driverId: null,
          },
          accessToken: 'refreshed_socket_jwt',
          expiresInSeconds: 900,
          permissions: ['bookings:read_own'],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthAndRealtimeProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('ready');
    });

    const socket = mockSocketRegistry.at(-1)!;
    act(() => {
      socket.__trigger('connect');
    });
    socket.connect.mockClear();

    act(() => {
      socket.__trigger('realtime:error', {
        errorCode: 'AUTH_TOKEN_INVALID',
        message: 'رمز الدخول غير صالح',
      });
    });

    await waitFor(() => {
      expect(getAccessToken()).toBe('refreshed_socket_jwt');
    });
    expect(screen.getByTestId('rt-error')).toHaveTextContent('رمز الدخول غير صالح');
    expect(socket.connect).toHaveBeenCalledTimes(1);

    // When CSRF cookie is missing and refresh fails, connectionState switches to offline
    clearCookies();
    const latestSocket = mockSocketRegistry.at(-1)!;
    act(() => {
      latestSocket.__trigger('realtime:error', {
        errorCode: 'AUTH_TOKEN_INVALID',
        message: 'انتهت الجلسة',
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('rt-state')).toHaveTextContent('offline');
    });
  });
});

describe('ConfirmDialog native <dialog> behavior', () => {
  it('opens via showModal() without role="dialog"/aria-modal redundancy and resets returnValue on close', () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function mockShowModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function mockClose(this: HTMLDialogElement, value?: string) {
      if (value !== undefined) this.returnValue = value;
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    });

    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmDialog
        open
        title="إلغاء الحجز"
        description="هل تريد إلغاء الحجز رقم BK-1042"
        confirmLabel="تأكيد الإلغاء"
        cancelLabel="تراجع"
        variant="danger"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    expect(dialog).not.toBeNull();
    expect(dialog).not.toHaveAttribute('role');
    expect(dialog).not.toHaveAttribute('aria-modal');
    expect(dialog).toHaveAttribute('open');

    const cancelBtn = screen.getByRole('button', { name: 'تراجع' });
    expect(document.activeElement).toBe(cancelBtn);

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإلغاء' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(cancelBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(dialog.returnValue).toBe('');
  });
});

describe('FleetMap interactive markers, coordinate picking, and opt-in geolocation', () => {
  it('renders vehicle freshness markers, ordered route stops, picks coordinates on click, and NEVER calls geolocation on mount', () => {
    const getCurrentPositionMock = vi.fn((success: PositionCallback) => {
      success({
        coords: {
          latitude: 30.0444,
          longitude: 31.2357,
          accuracy: 12,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      });
    });

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: getCurrentPositionMock,
      },
    });

    const onCoordinatePick = vi.fn();
    const onVehicleSelect = vi.fn();

    render(
      <FleetMap
        selectionMode="pickup"
        onCoordinatePick={onCoordinatePick}
        onVehicleSelect={onVehicleSelect}
        vehicles={[
          {
            id: 'v-live',
            label: 'أ ب ج 4821',
            latitude: 30.05,
            longitude: 31.24,
            headingDeg: 45,
            speedKmh: 52,
            freshness: LocationFreshness.LIVE,
            recordedAt: new Date(Date.now() - 10_000).toISOString(),
          },
          {
            id: 'v-stale',
            label: 'س ص ع 9104',
            latitude: 30.01,
            longitude: 31.32,
            headingDeg: 180,
            speedKmh: 20,
            freshness: LocationFreshness.STALE,
            recordedAt: new Date(Date.now() - 180_000).toISOString(),
          },
        ]}
        stops={[
          { id: 's-1', stopOrder: 1, nameAr: 'محطة التحرير', latitude: 30.0444, longitude: 31.2357 },
          { id: 's-2', stopOrder: 2, nameAr: 'محطة المعادي', latitude: 29.9602, longitude: 31.2569 },
        ]}
      />,
    );

    // Crucial privacy invariant: NEVER request geolocation automatically on mount
    expect(getCurrentPositionMock).not.toHaveBeenCalled();

    // Vehicle markers and stop pins render
    const liveMarker = screen.getByRole('button', { name: /أ ب ج 4821/ });
    expect(liveMarker).toHaveAttribute('data-freshness', LocationFreshness.LIVE);
    expect(screen.getByRole('button', { name: /س ص ع 9104/ })).toHaveAttribute(
      'data-freshness',
      LocationFreshness.STALE,
    );
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();

    // Clicking a vehicle marker opens its popup with FreshnessBadge
    fireEvent.click(liveMarker);
    expect(onVehicleSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByText('مباشر')).toBeInTheDocument();

    // Clicking a Cairo quick preset emits coordinates
    fireEvent.click(screen.getByRole('button', { name: 'المعادي' }));
    expect(onCoordinatePick).toHaveBeenCalledWith(
      expect.objectContaining({ latitude: expect.any(Number), longitude: expect.any(Number) }),
      'preset',
      'المعادي',
    );

    // Clicking the map SVG surface picks coordinates
    const svgCanvas = screen.getByTestId('fleet-map-canvas');
    Object.defineProperty(svgCanvas, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }),
    });
    fireEvent.click(svgCanvas, { clientX: 300, clientY: 200 });
    expect(onCoordinatePick).toHaveBeenCalledWith(
      expect.objectContaining({ latitude: expect.any(Number), longitude: expect.any(Number) }),
      'map-click',
    );

    // Explicit geolocation button triggers geolocation only on click
    const geoBtn = screen.getByRole('button', { name: /تحديد موقعي الحالي/ });
    expect(geoBtn.className).toContain('min-h-[44px]');
    fireEvent.click(geoBtn);
    expect(getCurrentPositionMock).toHaveBeenCalledTimes(1);
    expect(onCoordinatePick).toHaveBeenLastCalledWith(
      { latitude: 30.0444, longitude: 31.2357 },
      'geolocation',
      'موقعي الحالي',
    );
  });

  it('calls onVehicleSelect(null) and onSelectVehicle(null) when closing a controlled vehicle popup', () => {
    const onVehicleSelect = vi.fn();
    const onSelectVehicle = vi.fn();

    render(
      <FleetMap
        selectedVehicleId="v-live"
        onVehicleSelect={onVehicleSelect}
        onSelectVehicle={onSelectVehicle}
        vehicles={[
          {
            id: 'v-live',
            label: 'أ ب ج 4821',
            latitude: 30.05,
            longitude: 31.24,
            freshness: LocationFreshness.LIVE,
          },
        ]}
      />,
    );

    expect(screen.getByText('مباشر')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق تفاصيل المركبة' }));
    expect(onVehicleSelect).toHaveBeenCalledWith(null);
    expect(onSelectVehicle).toHaveBeenCalledWith(null);
  });

  it('preserves Google Maps container geometry with pointer-events-none opacity-0, triggers resize on ready, and recenters on Cairo preset click', async () => {
    const setCenterMock = vi.fn();
    const triggerMock = vi.fn();
    const mapInstance = {
      setCenter: setCenterMock,
      setZoom: vi.fn(),
      getZoom: vi.fn(() => 11),
      addListener: vi.fn(() => ({ remove: vi.fn() })),
    };

    class MockGoogleMap {
      constructor() {
        return mapInstance;
      }
    }
    class MockGoogleMarker {
      setMap = vi.fn();
      addListener = vi.fn();
    }
    class MockGooglePolyline {
      setMap = vi.fn();
    }

    (window as unknown as { google?: unknown }).google = {
      maps: {
        Map: MockGoogleMap,
        Marker: MockGoogleMarker,
        Polyline: MockGooglePolyline,
        event: {
          trigger: triggerMock,
        },
        SymbolPath: {
          FORWARD_CLOSED_ARROW: 1,
          CIRCLE: 0,
        },
      },
    };

    const onCoordinatePick = vi.fn();

    try {
      const { container } = render(
        <FleetMap
          googleMapsApiKey="AIzaRealTestKey123"
          showCairoPresets
          onCoordinatePick={onCoordinatePick}
        />,
      );

      const region = container.querySelector('section[data-map-mode]')!;
      const googleDiv = container.querySelector('[data-testid="fleet-map-google-container"]')!;
      expect(googleDiv).not.toBeNull();
      expect(googleDiv.className).not.toContain('hidden');
      expect(googleDiv.className).toContain('pointer-events-none');
      expect(googleDiv.className).toContain('opacity-0');

      await waitFor(() => {
        expect(region).toHaveAttribute('data-map-mode', 'google');
      });

      expect(triggerMock).toHaveBeenCalledWith(mapInstance, 'resize');
      expect(googleDiv.className).not.toContain('opacity-0');

      fireEvent.click(screen.getByRole('button', { name: 'المعادي' }));
      expect(setCenterMock).toHaveBeenCalledWith({
        lat: expect.any(Number),
        lng: expect.any(Number),
      });
      expect(onCoordinatePick).toHaveBeenCalledWith(
        expect.objectContaining({ latitude: expect.any(Number), longitude: expect.any(Number) }),
        'preset',
        'المعادي',
      );
    } finally {
      delete (window as unknown as { google?: unknown }).google;
    }
  });

  it('supports interactivePinMode + onMapCoordinatePick(lat, lng), manual vehicle badge labels, and Concrete/Emerald Google polyline stroke', () => {
    const polylineCalls: Array<Record<string, unknown>> = [];
    const mapInstance = {
      setCenter: vi.fn(),
      setZoom: vi.fn(),
      getZoom: vi.fn(() => 11),
      addListener: vi.fn(() => ({ remove: vi.fn() })),
    };

    class MockGoogleMap {
      constructor() {
        return mapInstance;
      }
    }
    class MockGoogleMarker {
      setMap = vi.fn();
      addListener = vi.fn();
    }
    class MockGooglePolyline {
      constructor(opts: Record<string, unknown>) {
        polylineCalls.push(opts);
      }
      setMap = vi.fn();
    }

    (window as unknown as { google?: unknown }).google = {
      maps: {
        Map: MockGoogleMap,
        Marker: MockGoogleMarker,
        Polyline: MockGooglePolyline,
        event: { trigger: vi.fn() },
        SymbolPath: { FORWARD_CLOSED_ARROW: 1, CIRCLE: 0 },
      },
    };

    const onMapCoordinatePick = vi.fn();
    try {
      const { container } = render(
        <FleetMap
          interactivePinMode
          onMapCoordinatePick={onMapCoordinatePick}
          draftPin={{ latitude: 29.9602, longitude: 31.2569, label: 'المعادي' }}
          selectedVehicleId="v-manual"
          vehicles={[
            {
              id: 'v-manual',
              label: 'د س ي 2211',
              latitude: 30.0444,
              longitude: 31.2357,
              freshness: LocationFreshness.LIVE,
              positionSource: GpsSource.MANUAL_ADMIN,
              manualZoneNameAr: 'وسط البلد',
              telemetryMode: TelemetryMode.MANUAL,
            },
          ]}
        />,
      );

      expect(screen.getByText('تحديث يدوي - الإدارة')).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('وسط البلد');
      expect(screen.getByTestId('map-draft-pin')).toBeInTheDocument();
      expect(container.innerHTML).not.toMatch(/#0B1E3B|#1653A8|#60A5FA|#EA580C|#F97316/i);

      const svgCanvas = screen.getByTestId('fleet-map-canvas');
      expect(svgCanvas).toHaveAttribute('data-interactive-pin', 'true');
      Object.defineProperty(svgCanvas, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }),
      });
      fireEvent.click(svgCanvas, { clientX: 300, clientY: 200 });
      expect(onMapCoordinatePick).toHaveBeenCalledWith(expect.any(Number), expect.any(Number));
      expect(polylineCalls.every((c) => c.strokeColor !== '#1653A8')).toBe(true);
    } finally {
      delete (window as unknown as { google?: unknown }).google;
    }
  });
});

describe('LoginPage & RegisterPage semantic forms, autofill, validation, and role redirects', () => {
  beforeEach(() => {
    clearAccessToken();
    clearCookies();
    pushMock.mockReset();
    replaceMock.mockReset();
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  function renderWithAuth(ui: React.ReactElement) {
    return render(<AuthProvider>{ui}</AuthProvider>);
  }

  it('renders /login with real <form>, autocomplete="username"/"current-password", dir="ltr", deferred validation, and role redirect', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse({
          companyName: 'هاي سبيد للنقل',
          logoUrl: null,
          contactPhone: null,
          contactEmail: null,
          supportWhatsapp: null,
          currency: 'EGP',
          timezone: 'Africa/Cairo',
          defaultLocale: 'ar',
          holdTtlSeconds: 600,
          cancellationCutoffMinutes: 60,
        });
      }
      if (url.endsWith('/auth/login')) {
        return jsonResponse({
          user: {
            id: 'driver-1',
            email: null,
            phone: '+201012345678',
            fullName: 'محمود السائق',
            primaryRole: UserRole.DRIVER,
            status: 'ACTIVE',
            preferredLocale: 'ar',
            driverId: 'drv-1',
          },
          accessToken: 'driver_jwt',
          expiresInSeconds: 900,
          permissions: ['trips:read'],
        });
      }
      return jsonResponse({ errorCode: 'UNAUTHORIZED' }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = renderWithAuth(<LoginPage />);

    const form = container.querySelector('form');
    expect(form).not.toBeNull();

    const identifierInput = screen.getByLabelText(/رقم الهاتف أو البريد الإلكتروني/);
    const passwordInput = screen.getByLabelText(/^كلمة المرور/);

    expect(identifierInput).toHaveAttribute('dir', 'ltr');
    expect(identifierInput).toHaveAttribute('autocomplete', 'username');
    expect(identifierInput).toHaveAttribute('spellcheck', 'false');
    expect(identifierInput).toHaveAttribute('enterkeyhint', 'next');
    expect(identifierInput).toBeRequired();
    expect(identifierInput).toHaveAttribute('aria-invalid', 'false');
    expect(identifierInput.className).not.toContain('ps-10');
    expect(identifierInput.className).not.toContain('pe-3');
    const identifierShell = identifierInput.closest('.sf-input-shell');
    expect(identifierShell).not.toBeNull();
    expect(identifierShell?.className).toContain('flex');
    expect(identifierShell?.className).toContain('items-center');
    expect(identifierShell?.querySelector('.absolute')).toBeNull();

    expect(passwordInput).toHaveAttribute('type', 'password');
    expect(passwordInput).toHaveAttribute('autocomplete', 'current-password');
    expect(passwordInput).toHaveAttribute('enterkeyhint', 'done');
    expect(passwordInput).toBeRequired();
    expect(passwordInput).toHaveAttribute('aria-invalid', 'false');

    // Show Password toggle
    const toggleBtn = screen.getByRole('button', { name: 'إظهار كلمة المرور' });
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggleBtn);
    expect(passwordInput).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'إخفاء كلمة المرور' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Deferred blur validation flips aria-invalid only after interaction
    fireEvent.change(identifierInput, { target: { value: 'invalid' } });
    expect(identifierInput).toHaveAttribute('aria-invalid', 'false');
    fireEvent.blur(identifierInput);
    expect(identifierInput).toHaveAttribute('aria-invalid', 'true');
    expect(identifierInput.getAttribute('aria-describedby')).toContain('login-identifier-error');

    // Valid submit redirects driver to /driver
    fireEvent.change(identifierInput, { target: { value: '01012345678' } });
    fireEvent.change(passwordInput, { target: { value: 'DriverPass123' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/driver');
    });
  });

  it('renders /register with single fullName, Egypt phone, optional email, single password with rules ABOVE field, and redirects CUSTOMER to /book', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse({
          companyName: 'هاي سبيد للنقل',
          logoUrl: null,
          contactPhone: null,
          contactEmail: null,
          supportWhatsapp: null,
          currency: 'EGP',
          timezone: 'Africa/Cairo',
          defaultLocale: 'ar',
          holdTtlSeconds: 600,
          cancellationCutoffMinutes: 60,
        });
      }
      if (url.endsWith('/auth/register')) {
        return jsonResponse(
          {
            user: {
              id: 'cust-1',
              email: null,
              phone: '+201098765432',
              fullName: 'سارة علي',
              primaryRole: UserRole.CUSTOMER,
              status: 'ACTIVE',
              preferredLocale: 'ar',
              driverId: null,
            },
            accessToken: 'cust_jwt',
            expiresInSeconds: 900,
            permissions: ['bookings:create'],
          },
          201,
        );
      }
      return jsonResponse({ errorCode: 'UNAUTHORIZED' }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithAuth(<RegisterPage />);

    const fullNameInput = screen.getByLabelText(/الاسم الكامل/);
    const phoneInput = screen.getByLabelText(/رقم الهاتف المصري/);
    const emailInput = screen.getByLabelText(/البريد الإلكتروني/);
    const passwordInput = screen.getByLabelText(/^كلمة المرور/);

    expect(fullNameInput).toHaveAttribute('autocomplete', 'name');
    expect(phoneInput).toHaveAttribute('type', 'tel');
    expect(phoneInput).toHaveAttribute('dir', 'ltr');
    expect(phoneInput).toHaveAttribute('autocomplete', 'tel');
    expect(phoneInput.className).not.toContain('ps-10');
    expect(phoneInput.className).not.toContain('pe-3');
    expect(phoneInput.closest('.sf-input-shell')?.querySelector('.absolute')).toBeNull();

    expect(emailInput).toHaveAttribute('type', 'email');
    expect(emailInput).toHaveAttribute('dir', 'ltr');
    expect(emailInput).toHaveAttribute('autocomplete', 'email');
    expect(emailInput.className).not.toContain('ps-10');
    expect(emailInput.className).not.toContain('pe-3');
    expect(emailInput.closest('.sf-input-shell')?.querySelector('.absolute')).toBeNull();

    expect(passwordInput).toHaveAttribute('autocomplete', 'new-password');
    expect(passwordInput).toHaveAttribute('minlength', '8');

    // No duplicate confirm-password field
    expect(screen.queryAllByLabelText(/كلمة المرور/, { selector: 'input' })).toHaveLength(1);

    // Rules/hints must appear ABOVE the password input in DOM order
    const rulesEl = document.getElementById('register-password-rules');
    expect(rulesEl).not.toBeNull();
    expect(
      Boolean(rulesEl!.compareDocumentPosition(passwordInput) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    fireEvent.change(fullNameInput, { target: { value: 'سارة علي' } });
    fireEvent.change(phoneInput, { target: { value: '01098765432' } });
    fireEvent.change(passwordInput, { target: { value: 'CustomerPass123' } });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء حساب' }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/book');
    });
  });

  it('rejects backslash open redirects (?redirect=/\\evil.com) after login and falls back to role path', async () => {
    window.history.replaceState({}, '', '/login?redirect=%2F%5Cevil.com');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse({ companyName: 'الأسطول الذكي للنقل' });
      }
      if (url.endsWith('/auth/login')) {
        return jsonResponse({
          user: {
            id: 'driver-1',
            email: null,
            phone: '+201012345678',
            fullName: 'محمود السائق',
            primaryRole: UserRole.DRIVER,
            status: 'ACTIVE',
            preferredLocale: 'ar',
            driverId: 'drv-1',
          },
          accessToken: 'driver_jwt',
          expiresInSeconds: 900,
          permissions: ['trips:read'],
        });
      }
      return jsonResponse({ errorCode: 'UNAUTHORIZED' }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithAuth(<LoginPage />);

    fireEvent.change(screen.getByLabelText(/رقم الهاتف أو البريد الإلكتروني/), {
      target: { value: '01012345678' },
    });
    fireEvent.change(screen.getByLabelText(/^كلمة المرور/), {
      target: { value: 'DriverPass123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/driver');
    });
  });

  it('resolves same-origin relative /api/v1 and socket URLs cleanly in production builds', () => {
    const origApiUrl = process.env.NEXT_PUBLIC_API_URL;
    const origSocketUrl = process.env.NEXT_PUBLIC_SOCKET_URL;
    try {
      process.env.NEXT_PUBLIC_API_URL = '/api/v1';
      process.env.NEXT_PUBLIC_SOCKET_URL = 'same-origin';
      expect(resolveApiBaseUrl()).toBe('/api/v1');
      expect(resolveSocketBaseUrl()).toBe(window.location.origin);

      delete process.env.NEXT_PUBLIC_API_URL;
      delete process.env.NEXT_PUBLIC_SOCKET_URL;
      expect(resolveApiBaseUrl()).toBe('http://localhost:4000/api/v1');
      expect(resolveSocketBaseUrl()).toBe('http://localhost:4000');
    } finally {
      if (origApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
      else process.env.NEXT_PUBLIC_API_URL = origApiUrl;
      if (origSocketUrl === undefined) delete process.env.NEXT_PUBLIC_SOCKET_URL;
      else process.env.NEXT_PUBLIC_SOCKET_URL = origSocketUrl;
    }
  });
});
