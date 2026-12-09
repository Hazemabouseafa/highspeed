'use client';

import {
  DriverStatus,
  formatCairoDateTime,
} from '@smart-fleet/shared';
import { Plus } from 'lucide-react';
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
  createAdminDriver,
  isAdminAbortError,
  listAdminDrivers,
  listAdminUsers,
  resolveAdminErrorMessage,
  updateAdminDriver,
  type AdminUserDto,
} from '@/lib/admin-api';
import { DRIVER_STATUS_META, type DriverDto } from '@/lib/driver-api';
import { AdminShellBoundary } from './AdminShell';
import {
  AdminBadge,
  AdminFeedbackBanner,
  AdminFilterBar,
  AdminFormDialog,
  AdminPagination,
} from './AdminUI';

function AdminDriversContent() {
  const [drivers, setDrivers] = useState<DriverDto[]>([]);
  const [users, setUsers] = useState<AdminUserDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [flexFilter, setFlexFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  // Create / Edit dialog
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingDriver, setEditingDriver] = useState<DriverDto | null>(null);
  const [createMode, setCreateMode] = useState<'NEW_USER' | 'EXISTING_USER'>('NEW_USER');
  const [existingUserId, setExistingUserId] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [licenseExpiryAt, setLicenseExpiryAt] = useState('2028-12-31');
  const [nationalIdLast4, setNationalIdLast4] = useState('');
  const [driverStatus, setDriverStatus] = useState<DriverStatus>(DriverStatus.ACTIVE);
  const [isAvailableForFlexible, setIsAvailableForFlexible] = useState(true);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [dRes, uRes] = await Promise.all([
          listAdminDrivers(
            {
              ...(search.trim() ? { search: search.trim() } : {}),
              ...(statusFilter ? { status: statusFilter as DriverStatus } : {}),
              ...(flexFilter === 'true'
                ? { isAvailableForFlexible: true }
                : flexFilter === 'false'
                  ? { isAvailableForFlexible: false }
                  : {}),
              page,
              limit: 20,
            },
            controller.signal,
          ),
          listAdminUsers({ limit: 100 }, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setDrivers(dRes.items);
        setTotal(dRes.total);
        setTotalPages(dRes.totalPages);
        if (uRes) setUsers(uRes.items.filter((u) => !u.driverId));
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل قائمة السائقين'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [flexFilter, page, reloadNonce, search, statusFilter]);

  const openCreateModal = () => {
    setEditingDriver(null);
    setCreateMode('NEW_USER');
    setExistingUserId(users[0]?.id ?? '');
    setFullName('');
    setPhone('');
    setEmail('');
    setPassword('');
    setLicenseNumber('');
    setLicenseExpiryAt('2028-12-31');
    setNationalIdLast4('');
    setDriverStatus(DriverStatus.ACTIVE);
    setIsAvailableForFlexible(true);
    setNotes('');
    setFormError(null);
    setDialogOpen(true);
  };

  const openEditModal = (d: DriverDto) => {
    setEditingDriver(d);
    setLicenseNumber(d.licenseNumber);
    setLicenseExpiryAt(d.licenseExpiryAt.slice(0, 10));
    setNationalIdLast4(d.nationalIdLast4 ?? '');
    setDriverStatus(d.status);
    setIsAvailableForFlexible(d.isAvailableForFlexible);
    setNotes(d.notes ?? '');
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSaveDriver = async () => {
    if (licenseNumber.trim().length < 3 || !licenseExpiryAt) {
      setFormError('رقم الرخصة وتاريخ الانتهاء مطلوبان');
      return;
    }

    const expiryIso = new Date(`${licenseExpiryAt}T00:00:00.000Z`).toISOString();
    setFormBusy(true);
    setFormError(null);
    setFeedback(null);

    try {
      if (editingDriver) {
        await updateAdminDriver(editingDriver.id, {
          licenseNumber: licenseNumber.trim(),
          licenseExpiryAt: expiryIso,
          nationalIdLast4: nationalIdLast4.trim() || null,
          status: driverStatus,
          isAvailableForFlexible,
          notes: notes.trim() || null,
        });
        setFeedback({ type: 'success', message: 'تم تحديث بيانات السائق بنجاح' });
      } else if (createMode === 'EXISTING_USER') {
        if (!existingUserId) {
          setFormError('يرجى اختيار مستخدم حالي لربطه كسائق');
          setFormBusy(false);
          return;
        }
        await createAdminDriver({
          userId: existingUserId,
          licenseNumber: licenseNumber.trim(),
          licenseExpiryAt: expiryIso,
          nationalIdLast4: nationalIdLast4.trim() || null,
          status: driverStatus === DriverStatus.ACTIVE ? 'ACTIVE' : 'OFF_DUTY',
          isAvailableForFlexible,
          notes: notes.trim() || null,
        });
        setFeedback({ type: 'success', message: 'تمت إضافة السائق بنجاح' });
      } else {
        if (fullName.trim().length < 2 || !phone.trim() || password.length < 8) {
          setFormError('يرجى إدخال الاسم ورقم الهاتف المصري وكلمة المرور (8 أحرف على الأقل)');
          setFormBusy(false);
          return;
        }
        await createAdminDriver({
          user: {
            fullName: fullName.trim(),
            phone: phone.trim(),
            ...(email.trim() ? { email: email.trim() } : {}),
            password,
            preferredLocale: 'ar',
          },
          licenseNumber: licenseNumber.trim(),
          licenseExpiryAt: expiryIso,
          nationalIdLast4: nationalIdLast4.trim() || null,
          status: driverStatus === DriverStatus.ACTIVE ? 'ACTIVE' : 'OFF_DUTY',
          isAvailableForFlexible,
          notes: notes.trim() || null,
        });
        setFeedback({ type: 'success', message: 'تم إنشاء حساب السائق بنجاح' });
      }
      setDialogOpen(false);
      reload();
    } catch (err) {
      setFormError(resolveAdminErrorMessage(err, 'تعذر حفظ بيانات السائق'));
    } finally {
      setFormBusy(false);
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
          setStatusFilter('');
          setFlexFilter('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
        actions={
          <Button variant="primary" size="md" onClick={openCreateModal}>
            <DirectionalIcon icon={Plus} size={18} />
            <span>إضافة سائق</span>
          </Button>
        }
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="drv-search" className="text-sm font-medium text-primary">
            بحث بالاسم أو الرخصة
          </label>
          <input
            id="drv-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="الاسم أو الهاتف أو الرخصة"
            className="sf-input px-3 text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="drv-status" className="text-sm font-medium text-primary">
            الحالة
          </label>
          <select
            id="drv-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            {Object.values(DriverStatus).map((st) => (
              <option key={st} value={st}>
                {DRIVER_STATUS_META[st].labelAr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="drv-flex" className="text-sm font-medium text-primary">
            الرحلات المرنة
          </label>
          <select
            id="drv-flex"
            value={flexFilter}
            onChange={(e) => {
              setFlexFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            <option value="true">متاح للمرن</option>
            <option value="false">غير متاح للمرن</option>
          </select>
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل السائقين" />
      ) : error ? (
        <ErrorState title="تعذر تحميل السائقين" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="سجل السائقين والتراخيص"
            getRowKey={(row) => row.id}
            rows={drivers}
            columns={[
              {
                key: 'driver',
                header: 'السائق',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <span className="font-semibold text-primary">
                      <Bdi>{row.user.fullName}</Bdi>
                    </span>
                    <Bdi ltr mono className="text-[13px] text-muted">
                      {row.user.phone}
                    </Bdi>
                  </div>
                ),
              },
              {
                key: 'license',
                header: 'الرخصة وانتهاؤها',
                render: (row) => (
                  <div className="flex flex-col gap-0.5 text-[13px]">
                    <Bdi ltr mono className="font-medium text-primary">
                      {row.licenseNumber}
                    </Bdi>
                    <Bdi ltr mono className="text-muted">
                      {formatCairoDateTime(row.licenseExpiryAt, 'ar-EG', {
                        year: 'numeric',
                        month: '2-digit',
                        day: '2-digit',
                      })}
                    </Bdi>
                  </div>
                ),
              },
              {
                key: 'vehicle',
                header: 'المركبة الحالية',
                render: (row) =>
                  row.currentAssignment?.vehicle ? (
                    <Bdi mono>{row.currentAssignment.vehicle.plateNumber}</Bdi>
                  ) : (
                    <span className="text-[13px] text-muted">غير معينة</span>
                  ),
              },
              {
                key: 'flexible',
                header: 'الطلبات المرنة',
                render: (row) => (row.isAvailableForFlexible ? 'مفعّل' : 'متوقف'),
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (row) => {
                  const meta = DRIVER_STATUS_META[row.status];
                  return <AdminBadge label={meta.labelAr} bgToken={meta.bgToken} fgToken={meta.fgToken} />;
                },
              },
            ]}
            emptyState={
              <EmptyState
                title="لا يوجد سائقون مطابقون"
                description="أضف سائقاً جديداً أو غيّر مرشحات البحث"
                actionLabel="إضافة سائق"
                onAction={openCreateModal}
              />
            }
            renderRowActions={(row) => (
              <Button size="sm" variant="outline" onClick={() => openEditModal(row)}>
                تعديل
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
        open={dialogOpen}
        title={editingDriver ? 'تعديل ملف السائق' : 'إضافة سائق جديد'}
        submitLabel={editingDriver ? 'حفظ التعديلات' : 'إنشاء السائق'}
        loading={formBusy}
        onSubmit={handleSaveDriver}
        onClose={() => setDialogOpen(false)}
      >
        {formError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {formError}
          </div>
        ) : null}

        {!editingDriver ? (
          <>
            <div className="flex flex-wrap gap-3">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
                <input
                  type="radio"
                  name="driver-create-mode"
                  checked={createMode === 'NEW_USER'}
                  onChange={() => setCreateMode('NEW_USER')}
                />
                <span>إنشاء حساب مستخدم جديد</span>
              </label>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
                <input
                  type="radio"
                  name="driver-create-mode"
                  checked={createMode === 'EXISTING_USER'}
                  onChange={() => setCreateMode('EXISTING_USER')}
                />
                <span>ربط مستخدم حالي</span>
              </label>
            </div>

            {createMode === 'EXISTING_USER' ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="drv-existing-user" className="text-sm font-medium text-primary">
                  المستخدم
                </label>
                <select
                  id="drv-existing-user"
                  value={existingUserId}
                  onChange={(e) => setExistingUserId(e.target.value)}
                  className="sf-input px-3 text-base"
                >
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.phone})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="drv-fullname" className="text-sm font-medium text-primary">
                    الاسم الكامل
                  </label>
                  <input
                    id="drv-fullname"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="sf-input px-3 text-base"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="drv-phone" className="text-sm font-medium text-primary">
                    رقم الهاتف المصري
                  </label>
                  <input
                    id="drv-phone"
                    type="tel"
                    dir="ltr"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="sf-input px-3 font-mono text-base tabular-nums"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="drv-email" className="text-sm font-medium text-primary">
                    البريد الإلكتروني (اختياري)
                  </label>
                  <input
                    id="drv-email"
                    type="email"
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="sf-input px-3 text-base"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="drv-password" className="text-sm font-medium text-primary">
                    كلمة المرور
                  </label>
                  <input
                    id="drv-password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="sf-input px-3 text-base"
                  />
                </div>
              </div>
            )}
          </>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="drv-license" className="text-sm font-medium text-primary">
              رقم رخصة القيادة
            </label>
            <input
              id="drv-license"
              type="text"
              dir="ltr"
              required
              value={licenseNumber}
              onChange={(e) => setLicenseNumber(e.target.value)}
              className="sf-input px-3 font-mono text-base"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="drv-expiry" className="text-sm font-medium text-primary">
              تاريخ انتهاء الرخصة
            </label>
            <input
              id="drv-expiry"
              type="date"
              dir="ltr"
              required
              value={licenseExpiryAt}
              onChange={(e) => setLicenseExpiryAt(e.target.value)}
              className="sf-input px-3 font-mono text-base"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="drv-nid4" className="text-sm font-medium text-primary">
              آخر 4 أرقام من الرقم القومي
            </label>
            <input
              id="drv-nid4"
              type="text"
              inputMode="numeric"
              dir="ltr"
              maxLength={4}
              value={nationalIdLast4}
              onChange={(e) => setNationalIdLast4(e.target.value.replace(/\D/g, ''))}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="drv-edit-status" className="text-sm font-medium text-primary">
              حالة السائق
            </label>
            <select
              id="drv-edit-status"
              value={driverStatus}
              onChange={(e) => setDriverStatus(e.target.value as DriverStatus)}
              className="sf-input px-3 text-base"
            >
              <option value={DriverStatus.ACTIVE}>نشط</option>
              <option value={DriverStatus.OFF_DUTY}>خارج الخدمة</option>
              {editingDriver ? (
                <>
                  <option value={DriverStatus.SUSPENDED}>موقوف</option>
                  <option value={DriverStatus.ARCHIVED}>مؤرشف</option>
                </>
              ) : null}
            </select>
          </div>
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
          <input
            type="checkbox"
            checked={isAvailableForFlexible}
            onChange={(e) => setIsAvailableForFlexible(e.target.checked)}
          />
          <span>متاح لاستقبال طلبات الرحلات المرنة</span>
        </label>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="drv-notes" className="text-sm font-medium text-primary">
            ملاحظات
          </label>
          <input
            id="drv-notes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="sf-input px-3 text-base"
          />
        </div>
      </AdminFormDialog>
    </div>
  );
}

export function AdminDriversClient() {
  return (
    <AdminShellBoundary>
      <AdminDriversContent />
    </AdminShellBoundary>
  );
}
