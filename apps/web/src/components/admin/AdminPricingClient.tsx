'use client';

import {
  formatEgpCurrency,
  TripKind,
  type MatchingWeights,
} from '@smart-fleet/shared';
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
  createPricingRule,
  getMatchingWeights,
  isAdminAbortError,
  listAdminRoutes,
  listPricingRules,
  resolveAdminErrorMessage,
  TRIP_KIND_LABELS,
  updateMatchingWeights,
  updatePricingRule,
  VEHICLE_TYPE_LABELS,
  type AdminRouteDto,
  type PricingRuleDto,
} from '@/lib/admin-api';
import { AdminShellBoundary } from './AdminShell';
import {
  AdminBadge,
  AdminFeedbackBanner,
  AdminFormDialog,
} from './AdminUI';

function parseNonNegativeIntOrFallback(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function AdminPricingContent() {
  const [rules, setRules] = useState<PricingRuleDto[]>([]);
  const [routes, setRoutes] = useState<AdminRouteDto[]>([]);
  const [weights, setWeights] = useState<MatchingWeights | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  // Rule modal
  const [ruleOpen, setRuleOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PricingRuleDto | null>(null);
  const [ruleNameAr, setRuleNameAr] = useState('');
  const [ruleNameEn, setRuleNameEn] = useState('');
  const [ruleTripKind, setRuleTripKind] = useState<TripKind>(TripKind.FLEXIBLE_TRIP);
  const [ruleRouteId, setRuleRouteId] = useState('');
  const [ruleVehicleType, setRuleVehicleType] = useState('');
  const [ruleBaseFare, setRuleBaseFare] = useState('40.00');
  const [rulePerKmRate, setRulePerKmRate] = useState('12.50');
  const [ruleMinimumFare, setRuleMinimumFare] = useState('80.00');
  const [ruleFullMult, setRuleFullMult] = useState('2.5000');
  const [rulePeakMult, setRulePeakMult] = useState('1.00');
  const [ruleIsActive, setRuleIsActive] = useState(true);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [ruleBusy, setRuleBusy] = useState(false);

  // Matching weights form
  const [etaWeight, setEtaWeight] = useState('0.35');
  const [detourWeight, setDetourWeight] = useState('0.25');
  const [corridorWeight, setCorridorWeight] = useState('0.20');
  const [freshnessWeight, setFreshnessWeight] = useState('0.10');
  const [capacityWeight, setCapacityWeight] = useState('0.10');
  const [stalePenalty, setStalePenalty] = useState('0.40');
  const [allowStale, setAllowStale] = useState(false);
  const [maxDetour, setMaxDetour] = useState('5000');
  const [maxPickupDist, setMaxPickupDist] = useState('15000');
  const [weightsError, setWeightsError] = useState<string | null>(null);
  const [weightsBusy, setWeightsBusy] = useState(false);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [rulesRes, weightsRes, routesRes] = await Promise.all([
          listPricingRules({ limit: 100 }, controller.signal),
          getMatchingWeights(controller.signal),
          listAdminRoutes({ limit: 100 }, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setRules(rulesRes.items);
        setWeights(weightsRes);
        setEtaWeight(String(weightsRes.etaWeight));
        setDetourWeight(String(weightsRes.detourWeight));
        setCorridorWeight(String(weightsRes.corridorAlignmentWeight));
        setFreshnessWeight(String(weightsRes.freshnessWeight));
        setCapacityWeight(String(weightsRes.capacityFitWeight));
        setStalePenalty(String(weightsRes.stalePenalty));
        setAllowStale(weightsRes.allowStaleVehicles);
        setMaxDetour(String(weightsRes.maxDetourMeters));
        setMaxPickupDist(String(weightsRes.maxPickupDistanceMeters));
        if (routesRes) setRoutes(routesRes.items);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل قواعد التسعير وأوزان المطابقة'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce]);

  const weightsSum = useMemo(() => {
    const vals = [etaWeight, detourWeight, corridorWeight, freshnessWeight, capacityWeight].map(
      (v) => Number(v),
    );
    if (vals.some((n) => !Number.isFinite(n))) return NaN;
    return vals.reduce((acc, n) => acc + n, 0);
  }, [capacityWeight, corridorWeight, detourWeight, etaWeight, freshnessWeight]);

  const openCreateRule = () => {
    setEditingRule(null);
    setRuleNameAr('');
    setRuleNameEn('');
    setRuleTripKind(TripKind.FLEXIBLE_TRIP);
    setRuleRouteId('');
    setRuleVehicleType('');
    setRuleBaseFare('40.00');
    setRulePerKmRate('12.50');
    setRuleMinimumFare('80.00');
    setRuleFullMult('2.5000');
    setRulePeakMult('1.00');
    setRuleIsActive(true);
    setRuleError(null);
    setRuleOpen(true);
  };

  const openEditRule = (rule: PricingRuleDto) => {
    setEditingRule(rule);
    setRuleNameAr(rule.nameAr);
    setRuleNameEn(rule.nameEn ?? '');
    setRuleTripKind(rule.tripKind);
    setRuleRouteId(rule.routeId ?? '');
    setRuleVehicleType(rule.vehicleType ?? '');
    setRuleBaseFare(rule.baseFare);
    setRulePerKmRate(rule.perKmRate);
    setRuleMinimumFare(rule.minimumFare);
    setRuleFullMult(rule.fullVehicleMultiplier);
    setRulePeakMult(rule.peakMultiplier);
    setRuleIsActive(rule.isActive);
    setRuleError(null);
    setRuleOpen(true);
  };

  const handleSaveRule = async () => {
    if (ruleNameAr.trim().length < 2) {
      setRuleError('اسم القاعدة بالعربية مطلوب');
      return;
    }

    const payload = {
      nameAr: ruleNameAr.trim(),
      nameEn: ruleNameEn.trim() || null,
      tripKind: ruleTripKind,
      routeId: ruleTripKind === TripKind.FIXED_ROUTE ? ruleRouteId || null : null,
      vehicleType: ruleVehicleType.trim() || null,
      baseFare: ruleBaseFare.trim(),
      perKmRate: rulePerKmRate.trim(),
      minimumFare: ruleMinimumFare.trim(),
      fullVehicleMultiplier: ruleFullMult.trim(),
      peakMultiplier: rulePeakMult.trim(),
      isActive: ruleIsActive,
    };

    setRuleBusy(true);
    setRuleError(null);
    setFeedback(null);
    try {
      if (editingRule) {
        await updatePricingRule(editingRule.id, payload);
        setFeedback({ type: 'success', message: 'تم تحديث قاعدة التسعير بنجاح' });
      } else {
        await createPricingRule(payload);
        setFeedback({ type: 'success', message: 'تم إنشاء قاعدة التسعير بنجاح' });
      }
      setRuleOpen(false);
      reload();
    } catch (err) {
      setRuleError(resolveAdminErrorMessage(err, 'تعذر حفظ قاعدة التسعير'));
    } finally {
      setRuleBusy(false);
    }
  };

  const handleSaveWeights = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setWeightsError(null);
    setFeedback(null);

    if (!Number.isFinite(weightsSum) || Math.abs(weightsSum - 1.0) > 0.001) {
      setWeightsError('مجموع الأوزان الخمسة يجب أن يساوي 1.0 (+/- 0.001)');
      return;
    }

    const payload: MatchingWeights = {
      etaWeight: Number(etaWeight),
      detourWeight: Number(detourWeight),
      corridorAlignmentWeight: Number(corridorWeight),
      freshnessWeight: Number(freshnessWeight),
      capacityFitWeight: Number(capacityWeight),
      stalePenalty: Number(stalePenalty),
      allowStaleVehicles: allowStale,
      maxDetourMeters: parseNonNegativeIntOrFallback(maxDetour, 5000),
      maxPickupDistanceMeters: parseNonNegativeIntOrFallback(maxPickupDist, 15000),
    };

    setWeightsBusy(true);
    try {
      const updated = await updateMatchingWeights(payload);
      setWeights(updated);
      setFeedback({ type: 'success', message: 'تم حفظ أوزان محرك المطابقة بنجاح' });
    } catch (err) {
      setWeightsError(resolveAdminErrorMessage(err, 'تعذر حفظ أوزان المطابقة'));
    } finally {
      setWeightsBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-5">
        <SkeletonBlock variant="card" label="جارٍ تحميل قواعد التسعير" />
        <SkeletonBlock variant="card" label="جارٍ تحميل أوزان المطابقة" />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="تعذر تحميل إعدادات التسعير"
        description={error}
        onRetry={reload}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {/* Section A: Pricing Rules */}
      <section aria-labelledby="pricing-rules-heading" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="pricing-rules-heading" className="text-lg font-semibold text-primary">
              قواعد التسعير الديناميكي
            </h2>
            <p className="text-sm text-secondary">
              تعريف رسوم الأساس، تسعيرة الكيلومتر، الحد الأدنى، ومعاملات الذروة والمركبة الكاملة
            </p>
          </div>

          <Button variant="primary" size="md" onClick={openCreateRule}>
            <DirectionalIcon icon={Plus} size={18} />
            <span>إضافة قاعدة تسعير</span>
          </Button>
        </div>

        <ResponsiveDataView
          caption="قائمة قواعد التسعير"
          getRowKey={(row) => row.id}
          rows={rules}
          columns={[
            {
              key: 'name',
              header: 'القاعدة',
              primary: true,
              render: (row) => (
                <div className="flex flex-col gap-0.5">
                  <span className="font-semibold text-primary">{row.nameAr}</span>
                  <span className="text-[13px] text-secondary">
                    {TRIP_KIND_LABELS[row.tripKind]}
                    {row.vehicleType
                      ? ` · ${VEHICLE_TYPE_LABELS[row.vehicleType] ?? row.vehicleType}`
                      : ''}
                  </span>
                </div>
              ),
            },
            {
              key: 'baseFare',
              header: 'فتح العداد',
              numeric: true,
              render: (row) => <Bdi mono>{formatEgpCurrency(row.baseFare, 'ar-EG')}</Bdi>,
            },
            {
              key: 'perKm',
              header: 'سعر الكيلومتر',
              numeric: true,
              render: (row) => <Bdi mono>{formatEgpCurrency(row.perKmRate, 'ar-EG')}</Bdi>,
            },
            {
              key: 'minFare',
              header: 'الحد الأدنى',
              numeric: true,
              render: (row) => <Bdi mono>{formatEgpCurrency(row.minimumFare, 'ar-EG')}</Bdi>,
            },
            {
              key: 'status',
              header: 'الحالة',
              render: (row) => (
                <AdminBadge
                  label={row.isActive ? 'نشطة' : 'متوقفة'}
                  bgToken={row.isActive ? '--status-positive-bg' : '--status-unknown-bg'}
                  fgToken={row.isActive ? '--status-positive' : '--status-unknown'}
                />
              ),
            },
          ]}
          emptyState={
            <EmptyState
              title="لا توجد قواعد تسعير مضافة"
              description="أضف قاعدة تسعير للرحلات المرنة أو الخطوط الثابتة"
              actionLabel="إضافة قاعدة تسعير"
              onAction={openCreateRule}
            />
          }
          renderRowActions={(row) => (
            <Button size="sm" variant="outline" onClick={() => openEditRule(row)}>
              تعديل
            </Button>
          )}
        />
      </section>

      {/* Section B: Matching Weights */}
      {weights ? (
        <section
          aria-labelledby="matching-weights-heading"
          className="flex flex-col gap-4 rounded-card border border-hairline bg-card p-5 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="matching-weights-heading" className="text-lg font-semibold text-primary">
                معاملات وأوزان محرك المطابقة
              </h2>
              <p className="text-sm text-secondary">
                مجموع الأوزان الخمسة لترتيب المركبات يجب أن يساوي <Bdi mono ltr>1.000</Bdi>
              </p>
            </div>
            <div className="rounded-tag bg-raised px-3 py-1.5 text-sm font-medium text-primary tabular-nums">
              المجموع الحالي:{' '}
              <Bdi ltr mono>
                {Number.isFinite(weightsSum) ? weightsSum.toFixed(3) : '—'}
              </Bdi>
            </div>
          </div>

          {weightsError ? (
            <div
              role="alert"
              className="rounded-control border border-hairline px-3.5 py-2.5 text-sm font-medium"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                color: 'var(--status-danger)',
              }}
            >
              {weightsError}
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSaveWeights(e)} className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="w-eta" className="text-sm font-medium text-primary">
                  وزن زمن الوصول (ETA)
                </label>
                <input
                  id="w-eta"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={etaWeight}
                  onChange={(e) => {
                    setEtaWeight(e.target.value);
                    if (weightsError) setWeightsError(null);
                  }}
                  className="sf-input px-3 font-mono text-base tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="w-detour" className="text-sm font-medium text-primary">
                  وزن الانحراف عن المسار
                </label>
                <input
                  id="w-detour"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={detourWeight}
                  onChange={(e) => {
                    setDetourWeight(e.target.value);
                    if (weightsError) setWeightsError(null);
                  }}
                  className="sf-input px-3 font-mono text-base tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="w-corridor" className="text-sm font-medium text-primary">
                  وزن توافق المحور
                </label>
                <input
                  id="w-corridor"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={corridorWeight}
                  onChange={(e) => {
                    setCorridorWeight(e.target.value);
                    if (weightsError) setWeightsError(null);
                  }}
                  className="sf-input px-3 font-mono text-base tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="w-freshness" className="text-sm font-medium text-primary">
                  وزن حداثة إشارة GPS
                </label>
                <input
                  id="w-freshness"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={freshnessWeight}
                  onChange={(e) => {
                    setFreshnessWeight(e.target.value);
                    if (weightsError) setWeightsError(null);
                  }}
                  className="sf-input px-3 font-mono text-base tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="w-capacity" className="text-sm font-medium text-primary">
                  وزن ملاءمة السعة
                </label>
                <input
                  id="w-capacity"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={capacityWeight}
                  onChange={(e) => {
                    setCapacityWeight(e.target.value);
                    if (weightsError) setWeightsError(null);
                  }}
                  className="sf-input px-3 font-mono text-base tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="w-stale-penalty" className="text-sm font-medium text-primary">
                  خصم الإشارة المتأخرة (0 إلى 1)
                </label>
                <input
                  id="w-stale-penalty"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={stalePenalty}
                  onChange={(e) => setStalePenalty(e.target.value)}
                  className="sf-input px-3 font-mono text-base tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="w-max-detour" className="text-sm font-medium text-primary">
                  أقصى انحراف مسموح (متر)
                </label>
                <input
                  id="w-max-detour"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={maxDetour}
                  onChange={(e) => setMaxDetour(e.target.value.replace(/\D/g, ''))}
                  className="sf-input px-3 font-mono text-base tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="w-max-pickup" className="text-sm font-medium text-primary">
                  أقصى مسافة للالتقاط (متر)
                </label>
                <input
                  id="w-max-pickup"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={maxPickupDist}
                  onChange={(e) => setMaxPickupDist(e.target.value.replace(/\D/g, ''))}
                  className="sf-input px-3 font-mono text-base tabular-nums"
                />
              </div>

              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 pt-4 text-sm font-medium text-primary">
                <input
                  type="checkbox"
                  checked={allowStale}
                  onChange={(e) => setAllowStale(e.target.checked)}
                />
                <span>السماح بمركبات الإشارة المتأخرة</span>
              </label>
            </div>

            <div className="flex justify-end border-t border-hairline pt-4">
              <Button type="submit" variant="primary" size="md" disabled={weightsBusy}>
                {weightsBusy ? 'جارٍ الحفظ' : 'حفظ أوزان المطابقة'}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <AdminFormDialog
        open={ruleOpen}
        title={editingRule ? 'تعديل قاعدة التسعير' : 'إضافة قاعدة تسعير'}
        submitLabel={editingRule ? 'حفظ التعديلات' : 'إنشاء القاعدة'}
        loading={ruleBusy}
        onSubmit={handleSaveRule}
        onClose={() => setRuleOpen(false)}
      >
        {ruleError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {ruleError}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-name-ar" className="text-sm font-medium text-primary">
              اسم القاعدة بالعربية
            </label>
            <input
              id="pricing-name-ar"
              type="text"
              required
              value={ruleNameAr}
              onChange={(e) => setRuleNameAr(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-name-en" className="text-sm font-medium text-primary">
              الاسم بالإنجليزية (اختياري)
            </label>
            <input
              id="pricing-name-en"
              type="text"
              dir="ltr"
              value={ruleNameEn}
              onChange={(e) => setRuleNameEn(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-kind" className="text-sm font-medium text-primary">
              نوع الرحلة
            </label>
            <select
              id="pricing-kind"
              value={ruleTripKind}
              onChange={(e) => {
                const next = e.target.value as TripKind;
                setRuleTripKind(next);
                if (next === TripKind.FLEXIBLE_TRIP) {
                  setRuleRouteId('');
                }
              }}
              className="sf-input px-3 text-base"
            >
              <option value={TripKind.FLEXIBLE_TRIP}>رحلة مرنة</option>
              <option value={TripKind.FIXED_ROUTE}>خط ثابت</option>
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-route" className="text-sm font-medium text-primary">
              الخط الثابت (للخطوط الثابتة فقط)
            </label>
            <select
              id="pricing-route"
              disabled={ruleTripKind !== TripKind.FIXED_ROUTE}
              value={ruleRouteId}
              onChange={(e) => setRuleRouteId(e.target.value)}
              className="sf-input px-3 text-base disabled:opacity-50"
            >
              <option value="">عام لجميع الخطوط</option>
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nameAr}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-vtype" className="text-sm font-medium text-primary">
              نوع المركبة (اختياري)
            </label>
            <select
              id="pricing-vtype"
              value={ruleVehicleType}
              onChange={(e) => setRuleVehicleType(e.target.value)}
              className="sf-input px-3 text-base"
            >
              <option value="">جميع الأنواع</option>
              {Object.entries(VEHICLE_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-base" className="text-sm font-medium text-primary">
              أجرة الأساس (ج.م)
            </label>
            <input
              id="pricing-base"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={ruleBaseFare}
              onChange={(e) => setRuleBaseFare(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-km" className="text-sm font-medium text-primary">
              سعر الكيلومتر (ج.م)
            </label>
            <input
              id="pricing-km"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={rulePerKmRate}
              onChange={(e) => setRulePerKmRate(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-min" className="text-sm font-medium text-primary">
              الحد الأدنى للأجرة (ج.م)
            </label>
            <input
              id="pricing-min"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={ruleMinimumFare}
              onChange={(e) => setRuleMinimumFare(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-full-mult" className="text-sm font-medium text-primary">
              معامل المركبة الكاملة
            </label>
            <input
              id="pricing-full-mult"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={ruleFullMult}
              onChange={(e) => setRuleFullMult(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pricing-peak-mult" className="text-sm font-medium text-primary">
              معامل أوقات الذروة
            </label>
            <input
              id="pricing-peak-mult"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={rulePeakMult}
              onChange={(e) => setRulePeakMult(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
          <input
            type="checkbox"
            checked={ruleIsActive}
            onChange={(e) => setRuleIsActive(e.target.checked)}
          />
          <span>القاعدة مفعّلة</span>
        </label>
      </AdminFormDialog>
    </div>
  );
}

export function AdminPricingClient() {
  return (
    <AdminShellBoundary>
      <AdminPricingContent />
    </AdminShellBoundary>
  );
}
