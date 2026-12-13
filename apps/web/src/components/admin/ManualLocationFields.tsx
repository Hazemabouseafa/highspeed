'use client';

import {
  CAIRO_HUB_PRESETS,
  type CairoHubPreset,
  type VehicleManualLocationInput,
} from '@smart-fleet/shared';
import { useId } from 'react';
import { cn } from '@/lib/cn';

export interface ManualPinDraft {
  latitude: string;
  longitude: string;
  zoneNameAr: string;
  notes: string;
  isManualDispatchEnabled: boolean;
  markActive: boolean;
}

export type ManualCoordinatesValidationResult =
  | { ok: true; latitude: number; longitude: number }
  | { ok: false; error: string };

export const INVALID_MANUAL_COORDINATES_MESSAGE =
  'يرجى إدخال إحداثيات صالحة (خط عرض بين 90- و 90، وخط طول غير صفري)';

/**
 * Initializes a manual vehicle pin form draft from persisted coordinates and flags.
 */
export function createManualPinDraft(initial?: {
  latitude?: number | null;
  longitude?: number | null;
  zoneNameAr?: string | null;
  isManualDispatchEnabled?: boolean;
}): ManualPinDraft {
  return {
    latitude:
      initial?.latitude !== null && initial?.latitude !== undefined
        ? initial.latitude.toFixed(5)
        : '',
    longitude:
      initial?.longitude !== null && initial?.longitude !== undefined
        ? initial.longitude.toFixed(5)
        : '',
    zoneNameAr: initial?.zoneNameAr ?? '',
    notes: '',
    isManualDispatchEnabled: initial?.isManualDispatchEnabled ?? true,
    markActive: false,
  };
}

/**
 * Applies a canonical Greater Cairo hub preset to a manual pin form draft.
 */
export function applyCairoHubPresetToDraft(
  draft: ManualPinDraft,
  hub: CairoHubPreset,
): ManualPinDraft {
  return {
    ...draft,
    latitude: String(hub.latitude),
    longitude: String(hub.longitude),
    zoneNameAr: hub.nameAr,
  };
}

/**
 * Validates latitude/longitude strings against geographic bounds and rejects Null Island (0, 0).
 */
export function validateManualCoordinates(
  latitudeText: string,
  longitudeText: string,
): ManualCoordinatesValidationResult {
  const lat = Number(latitudeText);
  const lng = Number(longitudeText);
  if (
    latitudeText.trim() === '' ||
    longitudeText.trim() === '' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (lat === 0 && lng === 0)
  ) {
    return { ok: false, error: INVALID_MANUAL_COORDINATES_MESSAGE };
  }
  return { ok: true, latitude: lat, longitude: lng };
}

/**
 * Builds the `PATCH /admin/vehicles/:id/manual-location` payload for pinning coordinates.
 */
export function buildManualLocationSavePayload(
  draft: ManualPinDraft,
  coords: { latitude: number; longitude: number },
): VehicleManualLocationInput {
  const cleanNotes = draft.notes.trim();
  return {
    clearLocation: false,
    latitude: coords.latitude,
    longitude: coords.longitude,
    zoneNameAr: draft.zoneNameAr.trim() || null,
    isManualDispatchEnabled: draft.isManualDispatchEnabled,
    ...(cleanNotes ? { notes: cleanNotes } : {}),
    ...(draft.markActive ? { markActive: true } : {}),
  };
}

/**
 * Builds the `PATCH /admin/vehicles/:id/manual-location` payload for clearing coordinates.
 */
export function buildManualLocationClearPayload(
  draft: ManualPinDraft,
): VehicleManualLocationInput {
  const cleanNotes = draft.notes.trim();
  return {
    clearLocation: true,
    isManualDispatchEnabled: draft.isManualDispatchEnabled,
    ...(cleanNotes ? { notes: cleanNotes } : {}),
  };
}

export interface ManualLocationFieldsProps {
  draft: ManualPinDraft;
  onChange: (next: ManualPinDraft) => void;
  onPresetApplied?: (hub: CairoHubPreset) => void;
  compact?: boolean;
}

/**
 * Shared Cairo hub presets, coordinate inputs, zone/notes fields, and operational dispatch toggles
 * reused across AdminMapClient and AdminVehiclesClient.
 */
export function ManualLocationFields({
  draft,
  onChange,
  onPresetApplied,
  compact = false,
}: ManualLocationFieldsProps) {
  const baseId = useId();
  const latId = `${baseId}-lat`;
  const lngId = `${baseId}-lng`;
  const zoneId = `${baseId}-zone`;
  const notesId = `${baseId}-notes`;

  const inputSizeClass = compact ? 'px-2.5 text-sm' : 'px-3 text-base';
  const labelClass = compact
    ? 'mb-1 block text-xs font-medium text-secondary'
    : 'mb-1 block text-sm font-medium text-primary';
  const checkboxTextClass = compact ? 'text-[13px]' : 'text-sm';

  return (
    <>
      <div className="flex flex-col gap-2">
        {compact ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-primary">
              تثبيت الموقع اليدوي للمركبة
            </span>
            <span className="text-xs text-muted">أو اختر محطة سريعة</span>
          </div>
        ) : (
          <span className="text-[13px] font-medium text-secondary">محطات القاهرة السريعة</span>
        )}
        <div className="flex flex-wrap gap-1.5">
          {CAIRO_HUB_PRESETS.map((hub) => (
            <button
              key={hub.code}
              type="button"
              onClick={() => {
                onChange(applyCairoHubPresetToDraft(draft, hub));
                onPresetApplied?.(hub);
              }}
              className={cn(
                'inline-flex min-h-[44px] items-center rounded-control border px-2.5 text-[13px] font-medium transition-colors duration-fast ease-standard',
                draft.zoneNameAr === hub.nameAr
                  ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
                  : compact
                    ? 'border-hairline bg-card text-primary hover:bg-raised'
                    : 'border-hairline bg-raised text-primary hover:bg-card',
              )}
            >
              {hub.nameAr}
            </button>
          ))}
        </div>
      </div>

      <div className={cn('grid gap-2', compact ? 'grid-cols-2' : 'grid-cols-1 gap-3 sm:grid-cols-2')}>
        <div>
          <label htmlFor={latId} className={labelClass}>
            خط العرض
          </label>
          <input
            id={latId}
            type="number"
            step="any"
            dir="ltr"
            value={draft.latitude}
            onChange={(e) => onChange({ ...draft, latitude: e.target.value })}
            placeholder="30.0561"
            className={cn('sf-input w-full font-mono tabular-nums', inputSizeClass)}
          />
        </div>
        <div>
          <label htmlFor={lngId} className={labelClass}>
            خط الطول
          </label>
          <input
            id={lngId}
            type="number"
            step="any"
            dir="ltr"
            value={draft.longitude}
            onChange={(e) => onChange({ ...draft, longitude: e.target.value })}
            placeholder="31.3301"
            className={cn('sf-input w-full font-mono tabular-nums', inputSizeClass)}
          />
        </div>
      </div>

      <div>
        <label htmlFor={zoneId} className={labelClass}>
          اسم المنطقة / المحطة
        </label>
        <input
          id={zoneId}
          type="text"
          value={draft.zoneNameAr}
          onChange={(e) => onChange({ ...draft, zoneNameAr: e.target.value })}
          placeholder="مثال: مدينة نصر / المعادي"
          className={cn('sf-input w-full', inputSizeClass)}
        />
      </div>

      <div>
        <label htmlFor={notesId} className={labelClass}>
          ملاحظات (اختياري)
        </label>
        <input
          id={notesId}
          type="text"
          value={draft.notes}
          onChange={(e) => onChange({ ...draft, notes: e.target.value })}
          placeholder="سبب التحديث اليدوي"
          className={cn('sf-input w-full', inputSizeClass)}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label
          className={cn(
            'flex min-h-[44px] cursor-pointer items-center gap-2 text-primary',
            checkboxTextClass,
          )}
        >
          <input
            type="checkbox"
            checked={draft.isManualDispatchEnabled}
            onChange={(e) => onChange({ ...draft, isManualDispatchEnabled: e.target.checked })}
            className="h-4 w-4 accent-accent-primary"
          />
          <span>السماح بالتوجيه اليدوي لهذه المركبة</span>
        </label>
        <label
          className={cn(
            'flex min-h-[44px] cursor-pointer items-center gap-2 text-primary',
            checkboxTextClass,
          )}
        >
          <input
            type="checkbox"
            checked={draft.markActive}
            onChange={(e) => onChange({ ...draft, markActive: e.target.checked })}
            className="h-4 w-4 accent-accent-primary"
          />
          <span>تفعيل المركبة كمتاحة للتشغيل الآن</span>
        </label>
      </div>
    </>
  );
}
