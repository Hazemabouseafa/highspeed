'use client';

import {
  formatCairoDateTime,
  formatEgpCurrency,
  formatPiastersToDecimal,
  parseDecimalToPiasters,
  PAYMENT_STATUS_META,
  PaymentMethod,
  PaymentStatus,
} from '@smart-fleet/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  Bdi,
  Button,
  EmptyState,
  ErrorState,
  ResponsiveDataView,
  SkeletonBlock,
  StatusBadge,
} from '@/components/primitives';
import {
  collectAdminCashPayment,
  getAdminPaymentById,
  isAdminAbortError,
  listAdminPayments,
  refundAdminPayment,
  resolveAdminErrorMessage,
  type AdminPaymentDetailDto,
} from '@/lib/admin-api';
import { AdminShellBoundary } from './AdminShell';
import {
  AdminFeedbackBanner,
  AdminFilterBar,
  AdminFormDialog,
  AdminPagination,
} from './AdminUI';

function AdminPaymentsContent() {
  const [payments, setPayments] = useState<AdminPaymentDetailDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  // Detail modal
  const [detailTarget, setDetailTarget] = useState<AdminPaymentDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Cash collection modal
  const [cashTarget, setCashTarget] = useState<AdminPaymentDetailDto | null>(null);
  const [cashAmount, setCashAmount] = useState('');
  const [cashReceipt, setCashReceipt] = useState('');
  const [cashNotes, setCashNotes] = useState('');
  const [cashError, setCashError] = useState<string | null>(null);
  const [cashBusy, setCashBusy] = useState(false);

  // Refund modal
  const [refundTarget, setRefundTarget] = useState<AdminPaymentDetailDto | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundBusy, setRefundBusy] = useState(false);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminPayments(
          {
            ...(search.trim() ? { search: search.trim() } : {}),
            ...(statusFilter ? { status: statusFilter as PaymentStatus } : {}),
            ...(methodFilter ? { method: methodFilter as PaymentMethod } : {}),
            ...(fromDate ? { from: fromDate } : {}),
            ...(toDate ? { to: toDate } : {}),
            page,
            limit: 20,
          },
          controller.signal,
        );
        if (!active) return;
        setPayments(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل سجل المدفوعات'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [fromDate, methodFilter, page, reloadNonce, search, statusFilter, toDate]);

  const openDetails = async (p: AdminPaymentDetailDto) => {
    setDetailTarget(p);
    setDetailLoading(true);
    try {
      const full = await getAdminPaymentById(p.id);
      setDetailTarget(full);
    } catch {
      // Keep summary data visible if detail request fails
    } finally {
      setDetailLoading(false);
    }
  };

  const openCashDialog = (p: AdminPaymentDetailDto) => {
    setCashTarget(p);
    setCashAmount(p.amount);
    setCashReceipt('');
    setCashNotes('');
    setCashError(null);
  };

  const openRefundDialog = (p: AdminPaymentDetailDto) => {
    let remaining = p.amount;
    try {
      const diff =
        parseDecimalToPiasters(p.amount) - parseDecimalToPiasters(p.refundedAmount || '0.00');
      if (diff > 0) {
        remaining = formatPiastersToDecimal(diff);
      }
    } catch {
      // Fallback to payment amount
    }
    setRefundTarget(p);
    setRefundAmount(remaining);
    setRefundReason('');
    setRefundError(null);
  };

  const handleCollectCash = async () => {
    if (!cashTarget) return;
    const cleanAmount = cashAmount.trim();
    if (!cleanAmount) {
      setCashError('يرجى إدخال المبلغ المحصل');
      return;
    }

    setCashBusy(true);
    setCashError(null);
    setFeedback(null);
    try {
      await collectAdminCashPayment(cashTarget.bookingId, {
        collectedAmount: cleanAmount,
        ...(cashReceipt.trim() ? { receiptReference: cashReceipt.trim() } : {}),
        ...(cashNotes.trim() ? { notes: cashNotes.trim() } : {}),
      });
      setCashTarget(null);
      setFeedback({ type: 'success', message: 'تم تسجيل التحصيل النقدي بنجاح' });
      reload();
    } catch (err) {
      setCashError(resolveAdminErrorMessage(err, 'تعذر تسجيل التحصيل النقدي'));
    } finally {
      setCashBusy(false);
    }
  };

  const handleRefund = async () => {
    if (!refundTarget) return;
    const cleanReason = refundReason.trim();
    if (cleanReason.length < 2) {
      setRefundError('سبب الاسترداد مطلوب (حرفان على الأقل)');
      return;
    }

    let amountPiasters = 0;
    try {
      amountPiasters = parseDecimalToPiasters(refundAmount.trim());
    } catch {
      setRefundError('قيمة الاسترداد غير صالحة');
      return;
    }
    if (amountPiasters <= 0) {
      setRefundError('مبلغ الاسترداد يجب أن يكون أكبر من صفر');
      return;
    }

    setRefundBusy(true);
    setRefundError(null);
    setFeedback(null);
    try {
      await refundAdminPayment(refundTarget.id, {
        amount: formatPiastersToDecimal(amountPiasters),
        reason: cleanReason,
      });
      setRefundTarget(null);
      setFeedback({ type: 'success', message: 'تم تنفيذ عملية الاسترداد بنجاح' });
      reload();
    } catch (err) {
      setRefundError(resolveAdminErrorMessage(err, 'تعذر تنفيذ الاسترداد'));
    } finally {
      setRefundBusy(false);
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
          setMethodFilter('');
          setFromDate('');
          setToDate('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="pay-search" className="text-sm font-medium text-primary">
            بحث برقم الطلب أو الإيصال
          </label>
          <input
            id="pay-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="رقم الطلب أو الحجز"
            className="sf-input px-3 text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="pay-status" className="text-sm font-medium text-primary">
            حالة السداد
          </label>
          <select
            id="pay-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            {Object.values(PaymentStatus).map((ps) => (
              <option key={ps} value={ps}>
                {PAYMENT_STATUS_META[ps].labelAr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="pay-method" className="text-sm font-medium text-primary">
            طريقة الدفع
          </label>
          <select
            id="pay-method"
            value={methodFilter}
            onChange={(e) => {
              setMethodFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            <option value={PaymentMethod.CASH}>نقدي</option>
            <option value={PaymentMethod.ONLINE}>إلكتروني</option>
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="pay-from" className="text-sm font-medium text-primary">
            من تاريخ
          </label>
          <input
            id="pay-from"
            type="date"
            dir="ltr"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 font-mono text-base"
          />
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل المدفوعات" />
      ) : error ? (
        <ErrorState title="تعذر تحميل المدفوعات" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="سجل المدفوعات والتحصيل والاسترداد"
            getRowKey={(row) => row.id}
            rows={payments}
            columns={[
              {
                key: 'order',
                header: 'المرجع والحجز',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <Bdi ltr mono className="font-semibold text-primary">
                      {row.merchantOrderId}
                    </Bdi>
                    <span className="text-[13px] text-secondary">
                      <Bdi ltr mono>
                        {row.booking?.bookingCode ?? row.bookingId}
                      </Bdi>{' '}
                      · <Bdi>{row.booking?.customer?.fullName ?? 'عميل'}</Bdi>
                    </span>
                  </div>
                ),
              },
              {
                key: 'method',
                header: 'القناة والمزود',
                render: (row) => (
                  <div className="flex flex-col gap-0.5 text-sm">
                    <span>{row.method === PaymentMethod.CASH ? 'نقدي' : 'إلكتروني'}</span>
                    <Bdi ltr mono className="text-[13px] text-muted">
                      {row.providerKey}
                    </Bdi>
                  </div>
                ),
              },
              {
                key: 'amount',
                header: 'المبلغ',
                numeric: true,
                render: (row) => (
                  <div className="flex flex-col items-end gap-0.5">
                    <Bdi mono className="font-semibold text-primary">
                      {formatEgpCurrency(row.amount, 'ar-EG')}
                    </Bdi>
                    {row.refundedAmount !== '0.00' ? (
                      <span className="text-[13px] text-status-warning">
                        مسترد: <Bdi mono>{formatEgpCurrency(row.refundedAmount, 'ar-EG')}</Bdi>
                      </span>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (row) => <StatusBadge domain="payment" status={row.status} />,
              },
              {
                key: 'createdAt',
                header: 'التاريخ',
                render: (row) => (
                  <Bdi ltr mono className="text-[13px]">
                    {formatCairoDateTime(row.createdAt, 'ar-EG')}
                  </Bdi>
                ),
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد مدفوعات مطابقة"
                description="جرّب تغيير مرشحات حالة السداد أو طريقة الدفع"
              />
            }
            renderRowActions={(row) => {
              const canCollectCash =
                row.method === PaymentMethod.CASH &&
                (row.status === PaymentStatus.UNPAID || row.status === PaymentStatus.PENDING);
              const canRefund =
                row.status === PaymentStatus.PAID ||
                row.status === PaymentStatus.PARTIALLY_REFUNDED;

              return (
                <>
                  <Button size="sm" variant="outline" onClick={() => void openDetails(row)}>
                    المعاملات والتفاصيل
                  </Button>
                  {canCollectCash ? (
                    <Button size="sm" variant="signal" onClick={() => openCashDialog(row)}>
                      تحصيل نقدي
                    </Button>
                  ) : null}
                  {canRefund ? (
                    <Button size="sm" variant="danger" onClick={() => openRefundDialog(row)}>
                      استرداد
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

      <AdminFormDialog
        open={Boolean(detailTarget)}
        title="تفاصيل الدفع والمعاملات"
        hideFooter
        maxWidthClassName="w-[min(42rem,calc(100vw-2rem))]"
        onClose={() => setDetailTarget(null)}
      >
        {detailTarget ? (
          <div className="flex flex-col gap-4 text-sm">
            {detailLoading ? <SkeletonBlock variant="text" lines={2} /> : null}
            <div className="grid gap-3 rounded-card border border-hairline bg-raised p-3 sm:grid-cols-2">
              <div>
                <div className="text-[13px] text-muted">رقم الطلب التجاري</div>
                <Bdi ltr mono className="font-semibold text-primary">
                  {detailTarget.merchantOrderId}
                </Bdi>
              </div>
              <div>
                <div className="text-[13px] text-muted">مرجع الإيصال / المزود</div>
                <Bdi ltr mono>
                  {detailTarget.receiptReference ?? detailTarget.providerReference ?? '—'}
                </Bdi>
              </div>
            </div>

            <div>
              <h2 className="mb-2 text-sm font-semibold text-primary">سجل المعاملات</h2>
              {detailTarget.transactions.length === 0 ? (
                <p className="text-[13px] text-muted">لا توجد معاملات مسجلة</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {detailTarget.transactions.map((tx) => (
                    <li
                      key={tx.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-hairline bg-canvas px-3 py-2"
                    >
                      <div>
                        <Bdi ltr mono className="font-medium text-primary">
                          {tx.eventType}
                        </Bdi>
                        <div className="text-[13px] text-secondary">
                          <Bdi mono>{formatEgpCurrency(tx.amount, 'ar-EG')}</Bdi> ·{' '}
                          {tx.signatureVerified ? 'توقيع موثق' : 'غير موثق'}
                        </div>
                      </div>
                      <Bdi ltr mono className="text-[13px] text-muted">
                        {formatCairoDateTime(tx.createdAt, 'ar-EG')}
                      </Bdi>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h2 className="mb-2 text-sm font-semibold text-primary">عمليات الاسترداد</h2>
              {detailTarget.refunds.length === 0 ? (
                <p className="text-[13px] text-muted">لا توجد عمليات استرداد</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {detailTarget.refunds.map((ref) => (
                    <li
                      key={ref.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-hairline bg-canvas px-3 py-2"
                    >
                      <div>
                        <Bdi mono className="font-semibold text-primary">
                          {formatEgpCurrency(ref.amount, 'ar-EG')}
                        </Bdi>
                        <div className="text-[13px] text-secondary">{ref.reason}</div>
                      </div>
                      <Bdi ltr mono className="text-[13px] text-muted">
                        {ref.status}
                      </Bdi>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </AdminFormDialog>

      <AdminFormDialog
        open={Boolean(cashTarget)}
        title="تسجيل التحصيل النقدي"
        submitLabel="تأكيد التحصيل"
        loading={cashBusy}
        onSubmit={handleCollectCash}
        onClose={() => setCashTarget(null)}
      >
        {cashError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {cashError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="admin-cash-amount" className="text-sm font-medium text-primary">
            المبلغ المحصل (ج.م)
          </label>
          <input
            id="admin-cash-amount"
            type="text"
            inputMode="decimal"
            dir="ltr"
            required
            value={cashAmount}
            onChange={(e) => setCashAmount(e.target.value)}
            className="sf-input px-3 font-mono text-base tabular-nums"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="admin-cash-ref" className="text-sm font-medium text-primary">
            رقم الإيصال (اختياري)
          </label>
          <input
            id="admin-cash-ref"
            type="text"
            dir="ltr"
            value={cashReceipt}
            onChange={(e) => setCashReceipt(e.target.value)}
            className="sf-input px-3 font-mono text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="admin-cash-notes" className="text-sm font-medium text-primary">
            ملاحظات
          </label>
          <input
            id="admin-cash-notes"
            type="text"
            value={cashNotes}
            onChange={(e) => setCashNotes(e.target.value)}
            className="sf-input px-3 text-base"
          />
        </div>
      </AdminFormDialog>

      <AdminFormDialog
        open={Boolean(refundTarget)}
        title="إصدار استرداد مالي"
        description={refundTarget ? `الطلب التجاري: ${refundTarget.merchantOrderId}` : undefined}
        submitLabel="تأكيد الاسترداد"
        loading={refundBusy}
        onSubmit={handleRefund}
        onClose={() => setRefundTarget(null)}
      >
        {refundError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {refundError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="admin-refund-amount" className="text-sm font-medium text-primary">
            المبلغ المسترد (ج.م)
          </label>
          <input
            id="admin-refund-amount"
            type="text"
            inputMode="decimal"
            dir="ltr"
            required
            value={refundAmount}
            onChange={(e) => setRefundAmount(e.target.value)}
            className="sf-input px-3 font-mono text-base tabular-nums"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="admin-refund-reason" className="text-sm font-medium text-primary">
            سبب الاسترداد (مطلوب)
          </label>
          <textarea
            id="admin-refund-reason"
            rows={3}
            required
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            className="sf-input p-3 text-base"
          />
        </div>
      </AdminFormDialog>
    </div>
  );
}

export function AdminPaymentsClient() {
  return (
    <AdminShellBoundary>
      <AdminPaymentsContent />
    </AdminShellBoundary>
  );
}
