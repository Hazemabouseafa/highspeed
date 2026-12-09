'use client';

import { formatCairoDateTime } from '@smart-fleet/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  Bdi,
  Button,
  EmptyState,
  ErrorState,
  ResponsiveDataView,
  SkeletonBlock,
} from '@/components/primitives';
import {
  isAdminAbortError,
  listAuditLogs,
  resolveAdminErrorMessage,
  USER_ROLE_LABELS,
  type AuditLogDto,
} from '@/lib/admin-api';
import { AdminShellBoundary } from './AdminShell';
import { AdminFilterBar, AdminFormDialog, AdminPagination } from './AdminUI';

function AdminAuditLogsContent() {
  const [logs, setLogs] = useState<AuditLogDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [actionFilter, setActionFilter] = useState('');
  const [entityTypeFilter, setEntityTypeFilter] = useState('');
  const [entityIdFilter, setEntityIdFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [inspectTarget, setInspectTarget] = useState<AuditLogDto | null>(null);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await listAuditLogs(
          {
            ...(actionFilter.trim() ? { action: actionFilter.trim() } : {}),
            ...(entityTypeFilter.trim() ? { entityType: entityTypeFilter.trim() } : {}),
            ...(entityIdFilter.trim() ? { entityId: entityIdFilter.trim() } : {}),
            page,
            limit: 20,
          },
          controller.signal,
        );
        if (!active) return;
        setLogs(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل سجل المراجعة'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [actionFilter, entityIdFilter, entityTypeFilter, page, reloadNonce]);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AdminFilterBar
        onSubmit={() => {
          setPage(1);
          reload();
        }}
        onReset={() => {
          setActionFilter('');
          setEntityTypeFilter('');
          setEntityIdFilter('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="audit-action" className="text-sm font-medium text-primary">
            الإجراء (Action)
          </label>
          <input
            id="audit-action"
            type="text"
            dir="ltr"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            placeholder="SYSTEM_SETTINGS_UPDATED"
            className="sf-input px-3 font-mono text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="audit-entity-type" className="text-sm font-medium text-primary">
            نوع الكيان
          </label>
          <input
            id="audit-entity-type"
            type="text"
            dir="ltr"
            value={entityTypeFilter}
            onChange={(e) => setEntityTypeFilter(e.target.value)}
            placeholder="Vehicle / Booking"
            className="sf-input px-3 font-mono text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="audit-entity-id" className="text-sm font-medium text-primary">
            معرف الكيان
          </label>
          <input
            id="audit-entity-id"
            type="text"
            dir="ltr"
            value={entityIdFilter}
            onChange={(e) => setEntityIdFilter(e.target.value)}
            className="sf-input px-3 font-mono text-base"
          />
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل سجل المراجعة" />
      ) : error ? (
        <ErrorState title="تعذر تحميل سجل المراجعة" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="سجل المراجعة والتدقيق الأمني"
            getRowKey={(row) => row.id}
            rows={logs}
            columns={[
              {
                key: 'action',
                header: 'الإجراء',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <Bdi ltr mono className="font-semibold text-primary">
                      {row.action}
                    </Bdi>
                    <Bdi ltr mono className="text-[13px] text-muted">
                      {row.entityType}
                      {row.entityId ? ` · ${row.entityId}` : ''}
                    </Bdi>
                  </div>
                ),
              },
              {
                key: 'actor',
                header: 'المنفذ',
                render: (row) => (
                  <div className="flex flex-col gap-0.5 text-[13px]">
                    <span>{row.actorRole ? USER_ROLE_LABELS[row.actorRole] : 'النظام'}</span>
                    {row.actorUserId ? (
                      <Bdi ltr mono className="text-muted">
                        {row.actorUserId.slice(0, 8)}
                      </Bdi>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'trace',
                header: 'معرف التتبع',
                render: (row) => (
                  <Bdi ltr mono className="text-[13px] text-secondary">
                    {row.traceId ?? '—'}
                  </Bdi>
                ),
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
                title="لا توجد سجلات مراجعة مطابقة"
                description="جرّب تغيير شروط التصفية لعرض جميع العمليات المسجلة"
              />
            }
            renderRowActions={(row) => (
              <Button size="sm" variant="outline" onClick={() => setInspectTarget(row)}>
                عرض التغييرات
              </Button>
            )}
          />

          <AdminPagination
            page={page}
            totalPages={totalPages}
            total={total}
            onPageChange={setPage}
          />
        </>
      )}

      <AdminFormDialog
        open={Boolean(inspectTarget)}
        title="تفاصيل سجل المراجعة"
        description={inspectTarget ? `${inspectTarget.action} (${inspectTarget.entityType})` : undefined}
        hideFooter
        maxWidthClassName="w-[min(44rem,calc(100vw-2rem))]"
        onClose={() => setInspectTarget(null)}
      >
        {inspectTarget ? (
          <div className="flex flex-col gap-4 text-sm">
            <div>
              <h2 className="mb-1 text-sm font-semibold text-primary">الحالة السابقة</h2>
              <pre
                dir="ltr"
                className="overflow-x-auto rounded-control border border-hairline bg-canvas p-3 font-mono text-[13px] text-secondary"
              >
                {JSON.stringify(inspectTarget.beforeState ?? null, null, 2)}
              </pre>
            </div>
            <div>
              <h2 className="mb-1 text-sm font-semibold text-primary">الحالة الجديدة</h2>
              <pre
                dir="ltr"
                className="overflow-x-auto rounded-control border border-hairline bg-canvas p-3 font-mono text-[13px] text-primary"
              >
                {JSON.stringify(inspectTarget.afterState ?? null, null, 2)}
              </pre>
            </div>
          </div>
        ) : null}
      </AdminFormDialog>
    </div>
  );
}

export function AdminAuditLogsClient() {
  return (
    <AdminShellBoundary>
      <AdminAuditLogsContent />
    </AdminShellBoundary>
  );
}
