'use client';

import { formatCairoDateTime } from '@smart-fleet/shared';
import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  ResponsiveDataView,
  SkeletonBlock,
} from '@/components/primitives';
import {
  isAdminAbortError,
  listAdminNotifications,
  NOTIFICATION_CHANNEL_LABELS,
  NOTIFICATION_DELIVERY_META,
  resolveAdminErrorMessage,
  retryAdminNotification,
  type AdminNotificationDto,
} from '@/lib/admin-api';
import type { NotificationChannel, NotificationDeliveryStatus } from '@/lib/driver-api';
import { AdminShellBoundary } from './AdminShell';
import {
  AdminBadge,
  AdminFeedbackBanner,
  AdminFilterBar,
  AdminPagination,
} from './AdminUI';

function AdminNotificationsContent() {
  const [notifications, setNotifications] = useState<AdminNotificationDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [channelFilter, setChannelFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [entityTypeFilter, setEntityTypeFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminNotifications(
          {
            ...(channelFilter ? { channel: channelFilter as NotificationChannel } : {}),
            ...(statusFilter ? { deliveryStatus: statusFilter as NotificationDeliveryStatus } : {}),
            ...(entityTypeFilter.trim() ? { entityType: entityTypeFilter.trim() } : {}),
            page,
            limit: 20,
          },
          controller.signal,
        );
        if (!active) return;
        setNotifications(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل سجل التنبيهات'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [channelFilter, entityTypeFilter, page, reloadNonce, statusFilter]);

  const handleRetry = async (id: string) => {
    setRetryingId(id);
    setFeedback(null);
    try {
      await retryAdminNotification(id);
      setFeedback({ type: 'success', message: 'تمت إعادة جدولة إرسال التنبيه بنجاح' });
      reload();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: resolveAdminErrorMessage(err, 'تعذر إعادة إرسال التنبيه'),
      });
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      <AdminFilterBar
        onSubmit={() => {
          setPage(1);
          reload();
        }}
        onReset={() => {
          setChannelFilter('');
          setStatusFilter('');
          setEntityTypeFilter('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="notif-channel" className="text-sm font-medium text-primary">
            قناة الإرسال
          </label>
          <select
            id="notif-channel"
            value={channelFilter}
            onChange={(e) => {
              setChannelFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">جميع القنوات</option>
            {Object.entries(NOTIFICATION_CHANNEL_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="notif-status" className="text-sm font-medium text-primary">
            حالة التسليم
          </label>
          <select
            id="notif-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            <option value="PENDING">قيد الانتظار</option>
            <option value="SENT">تم الإرسال</option>
            <option value="FAILED">فشل الإرسال</option>
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="notif-entity" className="text-sm font-medium text-primary">
            نوع الكيان
          </label>
          <input
            id="notif-entity"
            type="text"
            dir="ltr"
            value={entityTypeFilter}
            onChange={(e) => setEntityTypeFilter(e.target.value)}
            placeholder="Booking / Trip"
            className="sf-input px-3 font-mono text-base"
          />
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل التنبيهات" />
      ) : error ? (
        <ErrorState title="تعذر تحميل التنبيهات" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="سجل إرسال التنبيهات والإشعارات"
            getRowKey={(row) => row.id}
            rows={notifications}
            columns={[
              {
                key: 'title',
                header: 'الإشعار',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <span className="font-semibold text-primary">{row.titleAr}</span>
                    <span className="text-[13px] text-secondary">{row.bodyAr}</span>
                    {row.failureReason ? (
                      <span className="text-[13px] text-status-danger">{row.failureReason}</span>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'recipient',
                header: 'المستلم',
                render: (row) => (
                  <div className="flex flex-col gap-0.5 text-[13px]">
                    <span className="font-medium text-primary">
                      <Bdi>{row.user?.fullName ?? row.userId}</Bdi>
                    </span>
                    {row.user?.phone ? (
                      <Bdi ltr mono className="text-muted">
                        {row.user.phone}
                      </Bdi>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'channel',
                header: 'القناة والمحاولات',
                render: (row) => (
                  <div className="flex flex-col gap-0.5 text-sm">
                    <span>{NOTIFICATION_CHANNEL_LABELS[row.channel]}</span>
                    <span className="text-[13px] text-muted">
                      محاولات: <Bdi mono>{row.retryCount}</Bdi>
                    </span>
                  </div>
                ),
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (row) => {
                  const meta = NOTIFICATION_DELIVERY_META[row.deliveryStatus];
                  return <AdminBadge label={meta.labelAr} bgToken={meta.bgToken} fgToken={meta.fgToken} />;
                },
              },
              {
                key: 'createdAt',
                header: 'التوقيت',
                render: (row) => (
                  <Bdi ltr mono className="text-[13px]">
                    {formatCairoDateTime(row.createdAt, 'ar-EG')}
                  </Bdi>
                ),
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد تنبيهات مسجلة"
                description="جرّب إزالة المرشحات لعرض كافة سجلات الإرسال"
              />
            }
            renderRowActions={(row) =>
              row.deliveryStatus === 'FAILED' ? (
                <Button
                  size="sm"
                  variant="signal"
                  disabled={retryingId === row.id}
                  onClick={() => void handleRetry(row.id)}
                >
                  <DirectionalIcon icon={RotateCw} size={16} />
                  <span>{retryingId === row.id ? 'جارٍ الإرسال' : 'إعادة المحاولة'}</span>
                </Button>
              ) : null
            }
          />

          <AdminPagination
            page={page}
            totalPages={totalPages}
            total={total}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}

export function AdminNotificationsClient() {
  return (
    <AdminShellBoundary>
      <AdminNotificationsContent />
    </AdminShellBoundary>
  );
}
