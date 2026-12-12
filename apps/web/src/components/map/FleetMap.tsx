'use client';

import {
  GpsSource,
  LOCATION_FRESHNESS_META,
  LocationFreshness,
  TelemetryMode,
} from '@smart-fleet/shared';
import {
  Crosshair,
  MapPin,
  Navigation,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { Bdi, Button, DirectionalIcon, FreshnessBadge } from '@/components/primitives';
import { cn } from '@/lib/cn';
import {
  CAIRO_DISTRICT_LABELS,
  CAIRO_NILE_CORRIDOR,
  CAIRO_PRESETS,
  CAIRO_RING_CORRIDOR,
  DEFAULT_MAP_VIEWPORT,
  MAP_VIEWBOX_HEIGHT,
  MAP_VIEWBOX_WIDTH,
  clampZoom,
  decodeGooglePolyline,
  projectCoordToCanvas,
  unprojectCanvasToCoord,
  type MapCoordinate,
  type MapViewportState,
} from './map-geometry';

export interface MapVehicleMarker {
  id: string;
  label: string;
  subtitle?: string;
  latitude: number;
  longitude: number;
  headingDeg?: number | null;
  speedKmh?: number | null;
  freshness: LocationFreshness;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode | null;
  recordedAt?: Date | string | null;
}

export interface MapRouteStopPin {
  id: string;
  stopOrder: number;
  nameAr: string;
  latitude: number;
  longitude: number;
  pickupAllowed?: boolean;
  dropoffAllowed?: boolean;
}

export interface FleetMapProps {
  vehicles?: readonly MapVehicleMarker[];
  selectedVehicleId?: string | null;
  onVehicleSelect?: (vehicle: MapVehicleMarker | null) => void;
  onSelectVehicle?: (vehicle: MapVehicleMarker | null) => void;
  stops?: readonly MapRouteStopPin[];
  pickup?: (MapCoordinate & { label?: string }) | null;
  destination?: (MapCoordinate & { label?: string }) | null;
  draftPin?: (MapCoordinate & { label?: string }) | null;
  routePolyline?: readonly MapCoordinate[];
  encodedPolyline?: string | null;
  selectionMode?: 'pickup' | 'destination' | 'none';
  interactivePinMode?: boolean;
  onCoordinatePick?: (
    coord: MapCoordinate,
    source: 'map-click' | 'preset' | 'geolocation',
    label?: string,
  ) => void;
  onMapCoordinatePick?: (lat: number, lng: number) => void;
  showCairoPresets?: boolean;
  showGeolocationButton?: boolean;
  showZoomControls?: boolean;
  googleMapsApiKey?: string;
  heightClassName?: string;
  title?: string;
  className?: string;
}

interface GoogleMapsLatLngLiteral {
  lat: number;
  lng: number;
}

interface GoogleMapInstance {
  setCenter: (center: GoogleMapsLatLngLiteral) => void;
  setZoom: (zoom: number) => void;
  getZoom: () => number | undefined;
  addListener: (
    eventName: string,
    handler: (ev: { latLng?: { lat: () => number; lng: () => number } }) => void,
  ) => { remove: () => void };
}

interface GoogleMarkerInstance {
  setMap: (map: GoogleMapInstance | null) => void;
  addListener: (eventName: string, handler: () => void) => void;
}

interface GooglePolylineInstance {
  setMap: (map: GoogleMapInstance | null) => void;
}

interface GoogleMapsNamespace {
  maps?: {
    Map: new (el: HTMLElement, opts: Record<string, unknown>) => GoogleMapInstance;
    Marker: new (opts: Record<string, unknown>) => GoogleMarkerInstance;
    Polyline: new (opts: Record<string, unknown>) => GooglePolylineInstance;
    event?: {
      trigger: (instance: unknown, eventName: string) => void;
    };
    SymbolPath: {
      FORWARD_CLOSED_ARROW: number;
      CIRCLE: number;
    };
  };
}

let googleMapsLoaderPromise: Promise<boolean> | null = null;

function isUsableGoogleMapsKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;
  return !/change_me|placeholder|replace_with|your_key/i.test(trimmed);
}

function getGoogleNamespace(): GoogleMapsNamespace['maps'] | null {
  if (typeof window === 'undefined') return null;
  const g = (window as unknown as { google?: GoogleMapsNamespace }).google;
  return g?.maps ?? null;
}

function loadGoogleMapsApi(apiKey: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (getGoogleNamespace()) {
    return Promise.resolve(true);
  }
  if (googleMapsLoaderPromise) {
    return googleMapsLoaderPromise;
  }

  googleMapsLoaderPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-sf-gmaps="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(getGoogleNamespace())), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.dataset.sfGmaps = 'true';
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&language=ar&region=EG`;
    script.onload = () => resolve(Boolean(getGoogleNamespace()));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return googleMapsLoaderPromise;
}

function getFreshnessHexColor(
  freshness: LocationFreshness,
  positionSource?: GpsSource | null,
  telemetryMode?: TelemetryMode | null,
): string {
  if (telemetryMode === TelemetryMode.UNPINNED || freshness === LocationFreshness.UNKNOWN) {
    return '#434C47';
  }
  if (
    positionSource === GpsSource.MANUAL_ADMIN ||
    positionSource === GpsSource.MANUAL_DRIVER ||
    telemetryMode === TelemetryMode.MANUAL
  ) {
    return '#1E40AF';
  }
  switch (freshness) {
    case LocationFreshness.LIVE:
      return '#15803D';
    case LocationFreshness.STALE:
      return '#B45309';
    case LocationFreshness.OFFLINE:
      return '#B91C1C';
    default:
      return '#434C47';
  }
}

function getVehicleStyleVars(vehicle: MapVehicleMarker) {
  if (
    vehicle.telemetryMode === TelemetryMode.UNPINNED ||
    vehicle.freshness === LocationFreshness.UNKNOWN
  ) {
    return { bg: 'var(--status-unknown-bg)', fg: 'var(--status-unknown)' };
  }
  if (
    vehicle.positionSource === GpsSource.MANUAL_ADMIN ||
    vehicle.positionSource === GpsSource.MANUAL_DRIVER ||
    vehicle.telemetryMode === TelemetryMode.MANUAL
  ) {
    return { bg: 'var(--status-info-bg)', fg: 'var(--status-info)' };
  }
  const meta = LOCATION_FRESHNESS_META[vehicle.freshness];
  return {
    bg: `var(${meta.bgToken})`,
    fg: `var(${meta.fgToken})`,
  };
}

function resolveMarkerStatusLabel(vehicle: MapVehicleMarker): string {
  if (vehicle.telemetryMode === TelemetryMode.UNPINNED || vehicle.freshness === LocationFreshness.UNKNOWN) {
    return 'غير محدد الموقع';
  }
  if (vehicle.positionSource === GpsSource.MANUAL_ADMIN) {
    return 'تحديث يدوي - الإدارة';
  }
  if (vehicle.positionSource === GpsSource.MANUAL_DRIVER) {
    return 'تحديث يدوي - السائق';
  }
  if (vehicle.telemetryMode === TelemetryMode.MANUAL) {
    return 'تحديث يدوي';
  }
  return LOCATION_FRESHNESS_META[vehicle.freshness].labelAr;
}

/**
 * Interactive Fleet & Route Map supporting lazy Google Maps JS rendering with seamless
 * Cairo Corridor SVG operational fallback and strictly opt-in geolocation.
 */
export function FleetMap({
  vehicles = [],
  selectedVehicleId,
  onVehicleSelect,
  onSelectVehicle,
  stops = [],
  pickup,
  destination,
  draftPin,
  routePolyline,
  encodedPolyline,
  selectionMode = 'none',
  interactivePinMode = false,
  onCoordinatePick,
  onMapCoordinatePick,
  showCairoPresets = true,
  showGeolocationButton = true,
  showZoomControls = true,
  googleMapsApiKey,
  heightClassName = 'h-[360px] sm:h-[420px]',
  title = 'خريطة الأسطول والمسارات التفاعلية',
  className,
}: FleetMapProps) {
  const resolvedApiKey =
    googleMapsApiKey ?? process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? '';
  const hasGoogleKey = isUsableGoogleMapsKey(resolvedApiKey);

  const [googleReady, setGoogleReady] = useState(false);
  const [viewport, setViewport] = useState<MapViewportState>(DEFAULT_MAP_VIEWPORT);
  const [internalSelectedVehicleId, setInternalSelectedVehicleId] = useState<string | null>(null);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const [geoPending, setGeoPending] = useState(false);

  const mapMode: 'builtin' | 'google' = hasGoogleKey && googleReady ? 'google' : 'builtin';
  const initialCenterRef = useRef({
    lat: DEFAULT_MAP_VIEWPORT.centerLat,
    lng: DEFAULT_MAP_VIEWPORT.centerLng,
  });

  const svgRef = useRef<SVGSVGElement | null>(null);
  const googleContainerRef = useRef<HTMLDivElement | null>(null);
  const googleMapRef = useRef<GoogleMapInstance | null>(null);
  const googleOverlaysRef = useRef<Array<{ setMap: (m: null) => void }>>([]);

  const panStartRef = useRef<{ clientX: number; clientY: number; viewport: MapViewportState } | null>(
    null,
  );
  const didPanDragRef = useRef(false);

  const effectiveSelectedId =
    selectedVehicleId !== undefined ? selectedVehicleId : internalSelectedVehicleId;

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === effectiveSelectedId) ?? null,
    [effectiveSelectedId, vehicles],
  );

  const resolvedPolylinePoints = useMemo<readonly MapCoordinate[]>(() => {
    if (routePolyline && routePolyline.length >= 2) {
      return routePolyline;
    }
    if (encodedPolyline) {
      const decoded = decodeGooglePolyline(encodedPolyline);
      if (decoded.length >= 2) {
        return decoded;
      }
    }
    if (stops.length >= 2) {
      return [...stops]
        .sort((a, b) => a.stopOrder - b.stopOrder)
        .map((stop) => ({ latitude: stop.latitude, longitude: stop.longitude }));
    }
    if (pickup && destination) {
      return [pickup, destination];
    }
    return [];
  }, [destination, encodedPolyline, pickup, routePolyline, stops]);

  // Lazy Google Maps initialization ONLY when a real API key is configured
  useEffect(() => {
    if (!hasGoogleKey) {
      return;
    }

    let cancelled = false;
    void loadGoogleMapsApi(resolvedApiKey).then((loaded) => {
      if (cancelled || !loaded || !googleContainerRef.current) {
        if (!cancelled) setGoogleReady(false);
        return;
      }
      const gMaps = getGoogleNamespace();
      if (!gMaps) {
        setGoogleReady(false);
        return;
      }

      const map = new gMaps.Map(googleContainerRef.current, {
        center: initialCenterRef.current,
        zoom: 11,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });
      googleMapRef.current = map;
      gMaps.event?.trigger(map, 'resize');
      setGoogleReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [hasGoogleKey, resolvedApiKey]);

  const updateVehicleSelection = useCallback(
    (vehicle: MapVehicleMarker | null) => {
      if (selectedVehicleId === undefined) {
        setInternalSelectedVehicleId(vehicle ? vehicle.id : null);
      }
      onVehicleSelect?.(vehicle);
      onSelectVehicle?.(vehicle);
    },
    [onSelectVehicle, onVehicleSelect, selectedVehicleId],
  );

  // Synchronize Google Maps overlays when active
  useEffect(() => {
    if (mapMode !== 'google') return;
    const gMaps = getGoogleNamespace();
    const map = googleMapRef.current;
    if (!gMaps || !map) return;

    for (const overlay of googleOverlaysRef.current) {
      overlay.setMap(null);
    }
    googleOverlaysRef.current = [];

    const clickListener = map.addListener('click', (ev) => {
      if ((!onCoordinatePick && !onMapCoordinatePick) || !ev.latLng) return;
      const picked = {
        latitude: Number(ev.latLng.lat().toFixed(6)),
        longitude: Number(ev.latLng.lng().toFixed(6)),
      };
      onCoordinatePick?.(picked, 'map-click');
      onMapCoordinatePick?.(picked.latitude, picked.longitude);
    });

    if (resolvedPolylinePoints.length >= 2) {
      const polyline = new gMaps.Polyline({
        map,
        path: resolvedPolylinePoints.map((pt) => ({ lat: pt.latitude, lng: pt.longitude })),
        strokeColor: '#0D6B4F',
        strokeWeight: 4,
        strokeOpacity: 0.9,
      });
      googleOverlaysRef.current.push(polyline);
    }

    for (const stop of stops) {
      const marker = new gMaps.Marker({
        map,
        position: { lat: stop.latitude, lng: stop.longitude },
        label: String(stop.stopOrder),
        title: stop.nameAr,
      });
      googleOverlaysRef.current.push(marker);
    }

    for (const vehicle of vehicles) {
      const marker = new gMaps.Marker({
        map,
        position: { lat: vehicle.latitude, lng: vehicle.longitude },
        title: vehicle.label,
        icon: {
          path:
            vehicle.headingDeg !== null && vehicle.headingDeg !== undefined
              ? gMaps.SymbolPath.FORWARD_CLOSED_ARROW
              : gMaps.SymbolPath.CIRCLE,
          scale: 6,
          rotation: vehicle.headingDeg ?? 0,
          fillColor: getFreshnessHexColor(
            vehicle.freshness,
            vehicle.positionSource,
            vehicle.telemetryMode,
          ),
          fillOpacity: 1,
          strokeColor: '#FFFFFF',
          strokeWeight: 2,
        },
      });
      marker.addListener('click', () => {
        updateVehicleSelection(vehicle);
      });
      googleOverlaysRef.current.push(marker);
    }

    if (draftPin) {
      googleOverlaysRef.current.push(
        new gMaps.Marker({
          map,
          position: { lat: draftPin.latitude, lng: draftPin.longitude },
          title: draftPin.label ?? 'الموقع المقترح للتثبيت',
        }),
      );
    }

    if (pickup) {
      googleOverlaysRef.current.push(
        new gMaps.Marker({
          map,
          position: { lat: pickup.latitude, lng: pickup.longitude },
          title: pickup.label ?? 'نقطة الانطلاق',
        }),
      );
    }

    if (destination) {
      googleOverlaysRef.current.push(
        new gMaps.Marker({
          map,
          position: { lat: destination.latitude, lng: destination.longitude },
          title: destination.label ?? 'الوجهة',
        }),
      );
    }

    return () => {
      clickListener.remove();
      for (const overlay of googleOverlaysRef.current) {
        overlay.setMap(null);
      }
      googleOverlaysRef.current = [];
    };
  }, [
    destination,
    draftPin,
    mapMode,
    onCoordinatePick,
    onMapCoordinatePick,
    pickup,
    resolvedPolylinePoints,
    stops,
    updateVehicleSelection,
    vehicles,
  ]);

  const handleSvgPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    panStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      viewport,
    };
    didPanDragRef.current = false;
  };

  const handleSvgPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const start = panStartRef.current;
    const svg = svgRef.current;
    if (!start || !svg) return;

    const dx = e.clientX - start.clientX;
    const dy = e.clientY - start.clientY;
    if (Math.hypot(dx, dy) > 6) {
      didPanDragRef.current = true;
      const rect = svg.getBoundingClientRect();
      const width = rect.width || MAP_VIEWBOX_WIDTH;
      const height = rect.height || MAP_VIEWBOX_HEIGHT;

      const latSpan = 0.26 / start.viewport.zoom;
      const lngSpan = 0.64 / start.viewport.zoom;

      setViewport({
        zoom: start.viewport.zoom,
        centerLng: Number((start.viewport.centerLng - (dx / width) * lngSpan).toFixed(6)),
        centerLat: Number((start.viewport.centerLat + (dy / height) * latSpan).toFixed(6)),
      });
    }
  };

  const handleSvgPointerUp = () => {
    panStartRef.current = null;
  };

  const handleSvgClick = (e: MouseEvent<SVGSVGElement>) => {
    if (didPanDragRef.current) {
      didPanDragRef.current = false;
      return;
    }
    if ((!onCoordinatePick && !onMapCoordinatePick) || !svgRef.current) return;

    const rect = svgRef.current.getBoundingClientRect();
    const width = rect.width || MAP_VIEWBOX_WIDTH;
    const height = rect.height || MAP_VIEWBOX_HEIGHT;
    const xNorm = (e.clientX - rect.left) / width;
    const yNorm = (e.clientY - rect.top) / height;

    const coord = unprojectCanvasToCoord(xNorm, yNorm, viewport);
    onCoordinatePick?.(coord, 'map-click');
    onMapCoordinatePick?.(coord.latitude, coord.longitude);
  };

  const handleZoom = (delta: number) => {
    if (mapMode === 'google' && googleMapRef.current) {
      const current = googleMapRef.current.getZoom() ?? 11;
      googleMapRef.current.setZoom(Math.max(8, Math.min(18, current + (delta > 0 ? 1 : -1))));
      return;
    }
    setViewport((prev) => ({
      ...prev,
      zoom: clampZoom(prev.zoom + delta),
    }));
  };

  const handleRecenter = () => {
    const targetLat = pickup?.latitude ?? DEFAULT_MAP_VIEWPORT.centerLat;
    const targetLng = pickup?.longitude ?? DEFAULT_MAP_VIEWPORT.centerLng;
    if (mapMode === 'google' && googleMapRef.current) {
      googleMapRef.current.setCenter({ lat: targetLat, lng: targetLng });
      googleMapRef.current.setZoom(12);
      return;
    }
    setViewport({
      centerLat: targetLat,
      centerLng: targetLng,
      zoom: 1,
    });
  };

  // Strict privacy rule: Geolocation executes ONLY on explicit button click, never on mount.
  const handleGeolocationRequest = () => {
    setGeoNotice(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoNotice('تحديد الموقع غير مدعوم في هذا المتصفح — اختر منطقة من القائمة أو انقر على الخريطة');
      return;
    }

    setGeoPending(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setGeoPending(false);
        const coord: MapCoordinate = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
        };
        setViewport((prev) => ({
          ...prev,
          centerLat: coord.latitude,
          centerLng: coord.longitude,
        }));
        if (mapMode === 'google' && googleMapRef.current) {
          googleMapRef.current.setCenter({ lat: coord.latitude, lng: coord.longitude });
        }
        onCoordinatePick?.(coord, 'geolocation', 'موقعي الحالي');
        onMapCoordinatePick?.(coord.latitude, coord.longitude);
      },
      (err) => {
        setGeoPending(false);
        if (err && err.code === 1) {
          setGeoNotice('تم رفض إذن الموقع — يمكنك اختيار إحدى مناطق القاهرة أو تحديد النقطة على الخريطة');
        } else if (err && err.code === 3) {
          setGeoNotice('انتهت مهلة تحديد الموقع — اختر منطقة قريبة أو حدد النقطة يدوياً');
        } else {
          setGeoNotice('تعذر تحديد موقعك حالياً — اختر منطقة من القاهرة أو انقر على الخريطة');
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  };

  const nilePointsAttr = useMemo(
    () =>
      CAIRO_NILE_CORRIDOR.map((pt) => {
        const p = projectCoordToCanvas(pt, viewport);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      }).join(' '),
    [viewport],
  );

  const ringPointsAttr = useMemo(
    () =>
      CAIRO_RING_CORRIDOR.map((pt) => {
        const p = projectCoordToCanvas(pt, viewport);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      }).join(' '),
    [viewport],
  );

  const routePointsAttr = useMemo(
    () =>
      resolvedPolylinePoints
        .map((pt) => {
          const p = projectCoordToCanvas(pt, viewport);
          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        })
        .join(' '),
    [resolvedPolylinePoints, viewport],
  );

  const orderedStops = useMemo(
    () => [...stops].sort((a, b) => a.stopOrder - b.stopOrder),
    [stops],
  );

  const selectionPrompt =
    selectionMode === 'pickup'
      ? 'انقر على الخريطة أو اختر منطقة لتحديد نقطة الانطلاق'
      : selectionMode === 'destination'
        ? 'انقر على الخريطة أو اختر منطقة لتحديد الوجهة'
        : interactivePinMode
          ? 'وضع التحديد اليدوي مفعّل: انقر على الخريطة أو اختر محطة لتثبيت إحداثيات المركبة'
          : null;

  return (
    <section
      role="region"
      aria-label={title}
      data-map-mode={mapMode}
      className={cn(
        'flex flex-col gap-3 rounded-card-lg border border-hairline bg-card p-3 shadow-card',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-primary">{title}</span>
          <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] font-medium text-secondary">
            {mapMode === 'google' ? 'خرائط جوجل' : 'خريطة القاهرة التشغيلية'}
          </span>
        </div>

        {showGeolocationButton ? (
          <Button
            variant="outline"
            size="sm"
            onClick={handleGeolocationRequest}
            disabled={geoPending}
          >
            <DirectionalIcon icon={Crosshair} size={16} />
            <span>{geoPending ? 'جارٍ تحديد الموقع' : 'تحديد موقعي الحالي'}</span>
          </Button>
        ) : null}
      </div>

      {selectionPrompt ? (
        <p className="text-[13px] text-secondary">{selectionPrompt}</p>
      ) : null}

      {geoNotice ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-control border border-hairline px-3 py-2 text-[13px] font-medium"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            color: 'var(--status-warning)',
          }}
        >
          {geoNotice}
        </div>
      ) : null}

      <div
        className={cn(
          'relative w-full overflow-hidden rounded-card border border-hairline bg-canvas',
          heightClassName,
        )}
      >
        {hasGoogleKey ? (
          <div
            ref={googleContainerRef}
            data-testid="fleet-map-google-container"
            aria-hidden={mapMode !== 'google'}
            className={cn(
              'absolute inset-0 h-full w-full',
              mapMode === 'google' ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
          />
        ) : null}

        {mapMode === 'builtin' ? (
          <>
            <svg
              ref={svgRef}
              data-testid="fleet-map-canvas"
              data-interactive-pin={interactivePinMode ? 'true' : undefined}
              viewBox={`0 0 ${MAP_VIEWBOX_WIDTH} ${MAP_VIEWBOX_HEIGHT}`}
              preserveAspectRatio="none"
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerCancel={handleSvgPointerUp}
              onClick={handleSvgClick}
              className={cn(
                'h-full w-full select-none touch-none',
                interactivePinMode ||
                  selectionMode !== 'none' ||
                  onCoordinatePick ||
                  onMapCoordinatePick
                  ? 'cursor-crosshair'
                  : 'cursor-grab',
              )}
              aria-label="لوحة خريطة القاهرة والأسطول"
            >
              <rect width={MAP_VIEWBOX_WIDTH} height={MAP_VIEWBOX_HEIGHT} fill="var(--bg-canvas)" />

              {/* Operational grid */}
              {[100, 200, 300, 400].map((y) => (
                <line
                  key={`h-${y}`}
                  x1={0}
                  y1={y}
                  x2={MAP_VIEWBOX_WIDTH}
                  y2={y}
                  stroke="var(--border-hairline)"
                  strokeWidth={1}
                />
              ))}
              {[160, 320, 480, 640].map((x) => (
                <line
                  key={`v-${x}`}
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={MAP_VIEWBOX_HEIGHT}
                  stroke="var(--border-hairline)"
                  strokeWidth={1}
                />
              ))}

              {/* Cairo Ring Road corridor */}
              <polyline
                points={ringPointsAttr}
                fill="none"
                stroke="var(--border-hairline)"
                strokeWidth={3}
                strokeDasharray="8 6"
              />

              {/* Nile River corridor */}
              <polyline
                points={nilePointsAttr}
                fill="none"
                stroke="var(--accent-primary-subtle)"
                strokeWidth={12}
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* District orientation labels */}
              {CAIRO_DISTRICT_LABELS.map((district) => {
                const pos = projectCoordToCanvas(district, viewport);
                return (
                  <text
                    key={district.nameAr}
                    x={pos.x}
                    y={pos.y}
                    fill="var(--text-muted)"
                    fontSize={12}
                    textAnchor="middle"
                    style={{ pointerEvents: 'none' }}
                  >
                    {district.nameAr}
                  </text>
                );
              })}

              {/* Route polyline */}
              {routePointsAttr ? (
                <polyline
                  points={routePointsAttr}
                  fill="none"
                  stroke="var(--accent-primary)"
                  strokeWidth={4}
                  strokeDasharray={encodedPolyline || routePolyline || stops.length >= 2 ? undefined : '6 6'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {/* Ordered RouteStop pins */}
              {orderedStops.map((stop) => {
                const pt = projectCoordToCanvas(stop, viewport);
                return (
                  <g key={stop.id} data-stop-order={stop.stopOrder}>
                    <title>{stop.nameAr}</title>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={13}
                      fill="var(--surface-card)"
                      stroke="var(--accent-primary)"
                      strokeWidth={2.5}
                    />
                    <text
                      x={pt.x}
                      y={pt.y + 4}
                      fill="var(--text-primary)"
                      fontSize={12}
                      fontWeight={600}
                      textAnchor="middle"
                    >
                      {stop.stopOrder}
                    </text>
                  </g>
                );
              })}

              {/* Pickup pin */}
              {pickup ? (() => {
                const p = projectCoordToCanvas(pickup, viewport);
                return (
                  <g data-testid="map-pickup-pin">
                    <title>{pickup.label ?? 'نقطة الانطلاق'}</title>
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={11}
                      fill="var(--accent-signal)"
                      stroke="var(--surface-card)"
                      strokeWidth={3}
                    />
                  </g>
                );
              })() : null}

              {/* Destination pin */}
              {destination ? (() => {
                const p = projectCoordToCanvas(destination, viewport);
                return (
                  <g data-testid="map-destination-pin">
                    <title>{destination.label ?? 'الوجهة'}</title>
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={11}
                      fill="var(--accent-primary)"
                      stroke="var(--surface-card)"
                      strokeWidth={3}
                    />
                  </g>
                );
              })() : null}

              {/* Manual draft pin */}
              {draftPin ? (() => {
                const p = projectCoordToCanvas(draftPin, viewport);
                return (
                  <g data-testid="map-draft-pin">
                    <title>{draftPin.label ?? 'الموقع اليدوي المقترح'}</title>
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={16}
                      fill="none"
                      stroke="var(--accent-primary)"
                      strokeWidth={2}
                      strokeDasharray="4 3"
                    />
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={8}
                      fill="var(--accent-primary)"
                      stroke="var(--surface-card)"
                      strokeWidth={2.5}
                    />
                  </g>
                );
              })() : null}
            </svg>

            {/* Geographic coordinate marker overlay (always LTR East-West matching SVG longitude axis) */}
            <div dir="ltr" className="pointer-events-none absolute inset-0">
              {vehicles.map((vehicle) => {
                const pos = projectCoordToCanvas(vehicle, viewport);
                const vars = getVehicleStyleVars(vehicle);
                const isSelected = effectiveSelectedId === vehicle.id;

                return (
                  <button
                    key={vehicle.id}
                    type="button"
                    data-freshness={vehicle.freshness}
                    data-telemetry-mode={vehicle.telemetryMode ?? undefined}
                    aria-label={`${vehicle.label} — ${resolveMarkerStatusLabel(vehicle)}`}
                    aria-pressed={isSelected}
                    onClick={() => updateVehicleSelection(vehicle)}
                    style={{
                      left: `${pos.xPercent.toFixed(2)}%`,
                      top: `${pos.yPercent.toFixed(2)}%`,
                      transform: 'translate(-50%, -50%)',
                    }}
                    className="pointer-events-auto absolute inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full"
                  >
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border-2 px-2 py-1 text-[12px] font-semibold shadow-control',
                        isSelected && 'ring-2 ring-accent-primary ring-offset-1',
                      )}
                      style={{
                        backgroundColor: vars.bg,
                        color: vars.fg,
                        borderColor: vars.fg,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex items-center justify-center"
                        style={
                          vehicle.headingDeg !== null && vehicle.headingDeg !== undefined
                            ? { transform: `rotate(${vehicle.headingDeg}deg)` }
                            : undefined
                        }
                      >
                        <Navigation size={14} strokeWidth={1.5} />
                      </span>
                      <Bdi mono>{vehicle.label}</Bdi>
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}

        {/* Zoom & Recenter Controls */}
        {showZoomControls ? (
          <div className="absolute bottom-3 end-3 z-10 flex flex-col gap-1.5 rounded-card border border-hairline bg-card p-1 shadow-floating">
            <button
              type="button"
              aria-label="تكبير الخريطة"
              onClick={() => handleZoom(0.4)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-primary hover:bg-raised"
            >
              <DirectionalIcon icon={ZoomIn} size={18} />
            </button>
            <button
              type="button"
              aria-label="تصغير الخريطة"
              onClick={() => handleZoom(-0.4)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-primary hover:bg-raised"
            >
              <DirectionalIcon icon={ZoomOut} size={18} />
            </button>
            <button
              type="button"
              aria-label="إعادة توسيط الخريطة"
              onClick={handleRecenter}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-primary hover:bg-raised"
            >
              <DirectionalIcon icon={RotateCcw} size={18} />
            </button>
          </div>
        ) : null}

        {/* Selected Vehicle Popup */}
        {selectedVehicle ? (
          <div
            role="status"
            className="absolute bottom-3 start-3 z-10 max-w-[280px] rounded-card border border-hairline bg-card p-3 shadow-floating"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col gap-1">
                <Bdi mono className="text-sm font-semibold text-primary">
                  {selectedVehicle.label}
                </Bdi>
                {selectedVehicle.subtitle ? (
                  <span className="text-[13px] text-secondary">{selectedVehicle.subtitle}</span>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="إغلاق تفاصيل المركبة"
                onClick={() => updateVehicleSelection(null)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-muted hover:bg-raised hover:text-primary"
              >
                <DirectionalIcon icon={X} size={16} />
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <FreshnessBadge
                freshness={selectedVehicle.freshness}
                positionSource={selectedVehicle.positionSource}
                manualZoneNameAr={selectedVehicle.manualZoneNameAr}
                telemetryMode={selectedVehicle.telemetryMode}
                recordedAt={selectedVehicle.recordedAt}
                showCairoTime={false}
              />
              {selectedVehicle.speedKmh !== null && selectedVehicle.speedKmh !== undefined ? (
                <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] font-medium text-secondary tabular-nums">
                  <Bdi mono>{Math.round(selectedVehicle.speedKmh)} كم/س</Bdi>
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Cairo Quick Presets */}
      {showCairoPresets ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[13px] font-medium text-muted">
            <DirectionalIcon icon={MapPin} size={16} />
            <span>نقاط سريعة في القاهرة</span>
          </span>
          {CAIRO_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setViewport((prev) => ({
                  ...prev,
                  centerLat: preset.latitude,
                  centerLng: preset.longitude,
                }));
                if (mapMode === 'google' && googleMapRef.current) {
                  googleMapRef.current.setCenter({
                    lat: preset.latitude,
                    lng: preset.longitude,
                  });
                }
                onCoordinatePick?.(
                  { latitude: preset.latitude, longitude: preset.longitude },
                  'preset',
                  preset.nameAr,
                );
                onMapCoordinatePick?.(preset.latitude, preset.longitude);
              }}
              className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-card"
            >
              {preset.nameAr}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
