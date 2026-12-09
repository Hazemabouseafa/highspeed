'use client';

import { UserRole } from '@smart-fleet/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  Bdi,
  Button,
  EmptyState,
  ErrorState,
  ResponsiveDataView,
  SkeletonBlock,
} from '@/components/primitives';
import { ConfirmDialog } from '@/components/ui';
import {
  isAdminAbortError,
  listAdminUsers,
  resolveAdminErrorMessage,
  updateAdminUserStatus,
  USER_ROLE_LABELS,
  USER_STATUS_META,
  type AdminUserDto,
  type UserAccountStatus,
} from '@/lib/admin-api';
import { useAuth } from '@/lib/auth-context';
import { AdminShellBoundary } from './AdminShell';
import {
  AdminBadge,
  AdminFeedbackBanner,
  AdminFilterBar,
  AdminPagination,
} from './AdminUI';

function AdminCustomersContent() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<AdminUserDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  const [statusChangeTarget, setStatusChangeTarget] = useState<{
    user: AdminUserDto;
    nextStatus: UserAccountStatus;
  } | null>(null);
  const [statusChangeError, setStatusChangeError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminUsers(
          {
            ...(search.trim() ? { search: search.trim() } : {}),
            ...(roleFilter ? { role: roleFilter as UserRole } : {}),
            ...(statusFilter ? { status: statusFilter as UserAccountStatus } : {}),
            page,
            limit: 20,
          },
          controller.signal,
        );
        if (!active) return;
        setUsers(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل قائمة العملاء والمستخدمين'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [page, reloadNonce, roleFilter, search, statusFilter]);

  const openStatusChangeDialog = (user: AdminUserDto, nextStatus: UserAccountStatus) => {
    setStatusChangeError(null);
    setStatusChangeTarget({ user, nextStatus });
  };

  const handleConfirmStatusChange = async () => {
    if (!statusChangeTarget) return;
    setActionBusy(true);
    setStatusChangeError(null);
    setFeedback(null);
    try {
      await updateAdminUserStatus(statusChangeTarget.user.id, {
        status: statusChangeTarget.nextStatus,
        reason: `تغيير الحالة إلى ${USER_STATUS_META[statusChangeTarget.nextStatus].labelAr}`,
      });
      setStatusChangeTarget(null);
      setStatusChangeError(null);
      setFeedback({ type: 'success', message: 'تم تحديث حالة الحساب بنجاح' });
      reload();
    } catch (err) {
      setStatusChangeError(resolveAdminErrorMessage(err, 'تعذر تحديث حالة الحساب'));
    } finally {
      setActionBusy(false);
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
          setSearch('');
          setRoleFilter('');
          setStatusFilter('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="usr-search" className="text-sm font-medium text-primary">
            بحث بالاسم أو الهاتف أو البريد
          </label>
          <input
            id="usr-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="الاسم أو الهاتف"
            className="sf-input px-3 text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="usr-role" className="text-sm font-medium text-primary">
            الدور
          </label>
          <select
            id="usr-role"
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            <option value={UserRole.CUSTOMER}>عميل</option>
            <option value={UserRole.DRIVER}>سائق</option>
            <option value={UserRole.ADMIN}>مدير النظام</option>
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="usr-status" className="text-sm font-medium text-primary">
            الحالة
          </label>
          <select
            id="usr-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            <option value="ACTIVE">نشط</option>
            <option value="SUSPENDED">موقوف</option>
            <option value="ARCHIVED">مؤرشف</option>
          </select>
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل حسابات العملاء" />
      ) : error ? (
        <ErrorState title="تعذر تحميل العملاء" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="سجل العملاء والمستخدمين"
            getRowKey={(row) => row.id}
            rows={users}
            columns={[
              {
                key: 'name',
                header: 'المستخدم',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <span className="font-semibold text-primary">
                      <Bdi>{row.fullName}</Bdi>
                    </span>
                    <Bdi ltr mono className="text-[13px] text-muted">
                      {row.phone}
                    </Bdi>
                  </div>
                ),
              },
              {
                key: 'email',
                header: 'البريد الإلكتروني',
                render: (row) => (
                  <Bdi ltr className="text-[13px] text-secondary">
                    {row.email ?? '—'}
                  </Bdi>
                ),
              },
              {
                key: 'role',
                header: 'الدور',
                render: (row) => <span>{USER_ROLE_LABELS[row.primaryRole]}</span>,
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (row) => {
                  const meta = USER_STATUS_META[row.status];
                  return <AdminBadge label={meta.labelAr} bgToken={meta.bgToken} fgToken={meta.fgToken} />;
                },
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد حسابات مطابقة"
                description="جرّب تغيير نص البحث أو مرشحات الدور والحالة"
              />
            }
            renderRowActions={(row) => {
              const isSelf = row.id === currentUser?.id;
              if (isSelf) {
                return <span className="text-[13px] text-muted">الحساب الحالي</span>;
              }
              return (
                <>
                  {row.status !== 'ACTIVE' ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => openStatusChangeDialog(row, 'ACTIVE')}
                    >
                      تفعيل
                    </Button>
                  ) : null}
                  {row.status !== 'SUSPENDED' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openStatusChangeDialog(row, 'SUSPENDED')}
                    >
                      إيقاف
                    </Button>
                  ) : null}
                  {row.status !== 'ARCHIVED' ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => openStatusChangeDialog(row, 'ARCHIVED')}
                    >
                      أرشفة
                    </Button>
                  ) : null}
                </>
              );
            }}
          />

          <AdminPagination
            page={page}
            totalPages={totalPages}
            total={total}
            onPageChange={setPage}
          />
        </>
      )}

      <ConfirmDialog
        open={Boolean(statusChangeTarget)}
        title="تغيير حالة الحساب"
        description={
          statusChangeTarget
            ? `سيتم تحويل حالة حساب «${statusChangeTarget.user.fullName}» إلى «${USER_STATUS_META[statusChangeTarget.nextStatus].labelAr}».`
            : undefined
        }
        error={statusChangeError}
        confirmLabel="تأكيد التحديث"
        variant={statusChangeTarget?.nextStatus === 'ACTIVE' ? 'primary' : 'danger'}
        loading={actionBusy}
        onConfirm={handleConfirmStatusChange}
        onCancel={() => {
          setStatusChangeTarget(null);
          setStatusChangeError(null);
        }}
      />
    </div>
  );
}

export function AdminCustomersClient() {
  return (
    <AdminShellBoundary>
      <AdminCustomersContent />
    </AdminShellBoundary>
  );
}
