'use client';

import { DriverStatus, VehicleStatus } from '@smart-fleet/shared';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  assignAdminTripRequest,
  rejectAdminTripRequest,
  resolveAdminErrorMessage,
  type AdminTripRequestDto,
  type AdminVehicleDto,
} from '@/lib/admin-api';
import type { DriverDto } from '@/lib/driver-api';
import { AdminFormDialog } from './AdminUI';

export interface UseTripRequestDispatchOptions {
  drivers: readonly DriverDto[];
  vehicles: readonly AdminVehicleDto[];
  onStartSubmit?: () => void;
  onSuccess: (message: string) => void;
}

export interface TripRequestDispatchDialogsProps {
  drivers: readonly DriverDto[];
  vehicles: readonly AdminVehicleDto[];
  activeDrivers: readonly DriverDto[];
  activeVehicles: readonly AdminVehicleDto[];
  assignTarget: AdminTripRequestDto | null;
  selectedDriverId: string;
  selectedVehicleId: string;
  assignError: string | null;
  assignBusy: boolean;
  onDriverChange: (driverId: string) => void;
  onVehicleChange: (vehicleId: string) => void;
  onAssignSubmit: () => void | Promise<void>;
  onAssignClose: () => void;
  rejectTarget: AdminTripRequestDto | null;
  rejectReason: string;
  rejectError: string | null;
  rejectBusy: boolean;
  onRejectReasonChange: (reason: string) => void;
  onRejectSubmit: () => void | Promise<void>;
  onRejectClose: () => void;
  assignTitle?: string;
}

/**
 * Shared state and submission workflow for assigning or rejecting OPEN flexible trip requests.
 */
export function useTripRequestDispatch({
  drivers,
  vehicles,
  onStartSubmit,
  onSuccess,
}: UseTripRequestDispatchOptions) {
  const [assignTarget, setAssignTarget] = useState<AdminTripRequestDto | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);

  const [rejectTarget, setRejectTarget] = useState<AdminTripRequestDto | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejectBusy, setRejectBusy] = useState(false);

  const onStartSubmitRef = useRef(onStartSubmit);
  const onSuccessRef = useRef(onSuccess);
  useEffect(() => {
    onStartSubmitRef.current = onStartSubmit;
    onSuccessRef.current = onSuccess;
  }, [onStartSubmit, onSuccess]);

  const activeDrivers = useMemo(
    () => drivers.filter((d) => d.status === DriverStatus.ACTIVE),
    [drivers],
  );
  const activeVehicles = useMemo(
    () => vehicles.filter((v) => v.status === VehicleStatus.ACTIVE),
    [vehicles],
  );

  const openAssignDialog = useCallback(
    (req: AdminTripRequestDto) => {
      const firstDriver = activeDrivers[0] ?? drivers[0];
      const defaultDriverId = firstDriver?.id ?? '';
      const assignedVehicleId = firstDriver?.currentAssignment?.vehicleId ?? '';
      const fallbackVehicleId = activeVehicles[0]?.id ?? vehicles[0]?.id ?? '';

      setAssignTarget(req);
      setSelectedDriverId(defaultDriverId);
      setSelectedVehicleId(assignedVehicleId || fallbackVehicleId);
      setAssignError(null);
    },
    [activeDrivers, activeVehicles, drivers, vehicles],
  );

  const openRejectDialog = useCallback((req: AdminTripRequestDto) => {
    setRejectTarget(req);
    setRejectReason('');
    setRejectError(null);
  }, []);

  const handleDriverChange = useCallback(
    (nextDriverId: string) => {
      setSelectedDriverId(nextDriverId);
      const matched = drivers.find((d) => d.id === nextDriverId);
      if (matched?.currentAssignment?.vehicleId) {
        setSelectedVehicleId(matched.currentAssignment.vehicleId);
      }
    },
    [drivers],
  );

  const handleAssignSubmit = useCallback(async () => {
    if (!assignTarget) return;
    if (!selectedDriverId || !selectedVehicleId) {
      setAssignError('يرجى اختيار السائق والمركبة');
      return;
    }

    setAssignBusy(true);
    setAssignError(null);
    onStartSubmitRef.current?.();
    try {
      await assignAdminTripRequest(assignTarget.id, {
        driverId: selectedDriverId,
        vehicleId: selectedVehicleId,
      });
      setAssignTarget(null);
      onSuccessRef.current('تم توجيه الطلب وتوليد الرحلة والحجز بنجاح');
    } catch (err) {
      setAssignError(resolveAdminErrorMessage(err, 'تعذر توجيه الطلب'));
    } finally {
      setAssignBusy(false);
    }
  }, [assignTarget, selectedDriverId, selectedVehicleId]);

  const handleRejectReasonChange = useCallback((value: string) => {
    setRejectReason(value);
    setRejectError((prev) => (prev ? null : prev));
  }, []);

  const handleRejectSubmit = useCallback(async () => {
    if (!rejectTarget) return;
    const cleanReason = rejectReason.trim();
    if (!cleanReason) {
      setRejectError('يرجى إدخال سبب الرفض');
      return;
    }

    setRejectBusy(true);
    setRejectError(null);
    onStartSubmitRef.current?.();
    try {
      await rejectAdminTripRequest(rejectTarget.id, { reason: cleanReason });
      setRejectTarget(null);
      onSuccessRef.current('تم رفض طلب الرحلة المرنة');
    } catch (err) {
      setRejectError(resolveAdminErrorMessage(err, 'تعذر رفض الطلب'));
    } finally {
      setRejectBusy(false);
    }
  }, [rejectReason, rejectTarget]);

  const dispatchDialogProps: Omit<TripRequestDispatchDialogsProps, 'assignTitle'> = {
    drivers,
    vehicles,
    activeDrivers,
    activeVehicles,
    assignTarget,
    selectedDriverId,
    selectedVehicleId,
    assignError,
    assignBusy,
    onDriverChange: handleDriverChange,
    onVehicleChange: setSelectedVehicleId,
    onAssignSubmit: handleAssignSubmit,
    onAssignClose: () => setAssignTarget(null),
    rejectTarget,
    rejectReason,
    rejectError,
    rejectBusy,
    onRejectReasonChange: handleRejectReasonChange,
    onRejectSubmit: handleRejectSubmit,
    onRejectClose: () => setRejectTarget(null),
  };

  return {
    openAssignDialog,
    openRejectDialog,
    dispatchDialogProps,
  };
}

/**
 * Shared Assign and Reject modal dialogs for OPEN flexible trip requests.
 */
export function TripRequestDispatchDialogs({
  drivers,
  vehicles,
  activeDrivers,
  activeVehicles,
  assignTarget,
  selectedDriverId,
  selectedVehicleId,
  assignError,
  assignBusy,
  onDriverChange,
  onVehicleChange,
  onAssignSubmit,
  onAssignClose,
  rejectTarget,
  rejectReason,
  rejectError,
  rejectBusy,
  onRejectReasonChange,
  onRejectSubmit,
  onRejectClose,
  assignTitle = 'تعيين سائق ومركبة للطلب المرن',
}: TripRequestDispatchDialogsProps) {
  const baseId = useId();
  const driverFieldId = `${baseId}-assign-driver`;
  const vehicleFieldId = `${baseId}-assign-vehicle`;
  const rejectReasonId = `${baseId}-reject-reason`;

  const driverOptions = activeDrivers.length > 0 ? activeDrivers : drivers;
  const vehicleOptions = activeVehicles.length > 0 ? activeVehicles : vehicles;

  return (
    <>
      <AdminFormDialog
        open={Boolean(assignTarget)}
        title={assignTitle}
        description={
          assignTarget
            ? `${assignTarget.pickupAddress} ← ${assignTarget.destinationAddress}`
            : undefined
        }
        submitLabel="تأكيد التوجيه"
        loading={assignBusy}
        onSubmit={onAssignSubmit}
        onClose={onAssignClose}
      >
        {assignError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {assignError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={driverFieldId} className="text-sm font-medium text-primary">
            السائق
          </label>
          <select
            id={driverFieldId}
            value={selectedDriverId}
            onChange={(e) => onDriverChange(e.target.value)}
            className="sf-input px-3 text-base"
          >
            {driverOptions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.user.fullName} ({d.user.phone})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={vehicleFieldId} className="text-sm font-medium text-primary">
            المركبة
          </label>
          <select
            id={vehicleFieldId}
            value={selectedVehicleId}
            onChange={(e) => onVehicleChange(e.target.value)}
            className="sf-input px-3 text-base"
          >
            {vehicleOptions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plateNumber} — {v.fleetCode}
                {v.manualZoneNameAr ? ` (${v.manualZoneNameAr})` : ''}
              </option>
            ))}
          </select>
        </div>
      </AdminFormDialog>

      <AdminFormDialog
        open={Boolean(rejectTarget)}
        title="رفض طلب الرحلة المرنة"
        submitLabel="تأكيد الرفض"
        loading={rejectBusy}
        onSubmit={onRejectSubmit}
        onClose={onRejectClose}
      >
        {rejectError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {rejectError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={rejectReasonId} className="text-sm font-medium text-primary">
            سبب الرفض (مطلوب)
          </label>
          <textarea
            id={rejectReasonId}
            rows={3}
            required
            value={rejectReason}
            onChange={(e) => onRejectReasonChange(e.target.value)}
            className="sf-input p-3 text-base"
          />
        </div>
      </AdminFormDialog>
    </>
  );
}
