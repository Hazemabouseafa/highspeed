export interface MapCoordinate {
  latitude: number;
  longitude: number;
}

export interface CairoPresetLocation {
  id: string;
  nameAr: string;
  latitude: number;
  longitude: number;
}

export interface MapViewportState {
  centerLat: number;
  centerLng: number;
  zoom: number;
}

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export const MAP_VIEWBOX_WIDTH = 800;
export const MAP_VIEWBOX_HEIGHT = 500;

export const CAIRO_DEFAULT_CENTER: Readonly<MapCoordinate> = {
  latitude: 30.035,
  longitude: 31.245,
};

export const CAIRO_BASE_BOUNDS: Readonly<GeoBounds> = {
  minLat: 29.90,
  maxLat: 30.16,
  minLng: 30.92,
  maxLng: 31.56,
};

export const DEFAULT_MAP_VIEWPORT: Readonly<MapViewportState> = {
  centerLat: CAIRO_DEFAULT_CENTER.latitude,
  centerLng: CAIRO_DEFAULT_CENTER.longitude,
  zoom: 1,
};

export const CAIRO_PRESETS: readonly CairoPresetLocation[] = [
  { id: 'tahrir', nameAr: 'التحرير', latitude: 30.0444, longitude: 31.2357 },
  { id: 'ramses', nameAr: 'رمسيس', latitude: 30.0626, longitude: 31.2467 },
  { id: 'maadi', nameAr: 'المعادي', latitude: 29.9602, longitude: 31.2569 },
  { id: 'nasr-city', nameAr: 'مدينة نصر', latitude: 30.0561, longitude: 31.3301 },
  { id: 'sheikh-zayed', nameAr: 'الشيخ زايد', latitude: 30.0507, longitude: 30.9761 },
  { id: 'fifth-settlement', nameAr: 'التجمع الخامس', latitude: 30.0074, longitude: 31.4913 },
] as const;

export const CAIRO_NILE_CORRIDOR: readonly MapCoordinate[] = [
  { latitude: 29.905, longitude: 31.288 },
  { latitude: 29.955, longitude: 31.252 },
  { latitude: 30.004, longitude: 31.224 },
  { latitude: 30.044, longitude: 31.231 },
  { latitude: 30.078, longitude: 31.238 },
  { latitude: 30.128, longitude: 31.242 },
  { latitude: 30.162, longitude: 31.228 },
];

export const CAIRO_RING_CORRIDOR: readonly MapCoordinate[] = [
  { latitude: 30.095, longitude: 31.02 },
  { latitude: 30.132, longitude: 31.18 },
  { latitude: 30.115, longitude: 31.36 },
  { latitude: 30.035, longitude: 31.44 },
  { latitude: 29.965, longitude: 31.35 },
  { latitude: 29.948, longitude: 31.18 },
  { latitude: 30.015, longitude: 31.05 },
  { latitude: 30.095, longitude: 31.02 },
];

export const CAIRO_DISTRICT_LABELS: readonly { nameAr: string; latitude: number; longitude: number }[] = [
  { nameAr: 'وسط البلد', latitude: 30.048, longitude: 31.238 },
  { nameAr: 'المعادي', latitude: 29.962, longitude: 31.258 },
  { nameAr: 'مدينة نصر', latitude: 30.062, longitude: 31.345 },
  { nameAr: 'التجمع الخامس', latitude: 30.006, longitude: 31.485 },
  { nameAr: 'الشيخ زايد', latitude: 30.052, longitude: 30.985 },
];

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(0.75, Math.min(4, Number(zoom.toFixed(2))));
}

export function clampCoordinate(coord: MapCoordinate): MapCoordinate {
  const latitude = Math.max(-85, Math.min(85, Number(coord.latitude.toFixed(6))));
  const longitude = Math.max(-180, Math.min(180, Number(coord.longitude.toFixed(6))));
  return { latitude, longitude };
}

export function computeViewportBounds(viewport: MapViewportState): GeoBounds {
  const safeZoom = clampZoom(viewport.zoom);
  const latSpan = (CAIRO_BASE_BOUNDS.maxLat - CAIRO_BASE_BOUNDS.minLat) / safeZoom;
  const lngSpan = (CAIRO_BASE_BOUNDS.maxLng - CAIRO_BASE_BOUNDS.minLng) / safeZoom;

  return {
    minLat: viewport.centerLat - latSpan / 2,
    maxLat: viewport.centerLat + latSpan / 2,
    minLng: viewport.centerLng - lngSpan / 2,
    maxLng: viewport.centerLng + lngSpan / 2,
  };
}

export interface ProjectedPoint {
  x: number;
  y: number;
  xPercent: number;
  yPercent: number;
}

export function projectCoordToCanvas(
  coord: MapCoordinate,
  viewport: MapViewportState,
): ProjectedPoint {
  const bounds = computeViewportBounds(viewport);
  const lngRange = bounds.maxLng - bounds.minLng || 0.0001;
  const latRange = bounds.maxLat - bounds.minLat || 0.0001;

  const xNorm = (coord.longitude - bounds.minLng) / lngRange;
  const yNorm = (bounds.maxLat - coord.latitude) / latRange;

  return {
    x: xNorm * MAP_VIEWBOX_WIDTH,
    y: yNorm * MAP_VIEWBOX_HEIGHT,
    xPercent: xNorm * 100,
    yPercent: yNorm * 100,
  };
}

export function unprojectCanvasToCoord(
  xNorm: number,
  yNorm: number,
  viewport: MapViewportState,
): MapCoordinate {
  const bounds = computeViewportBounds(viewport);
  const clampedX = Math.max(0, Math.min(1, xNorm));
  const clampedY = Math.max(0, Math.min(1, yNorm));

  const longitude = bounds.minLng + clampedX * (bounds.maxLng - bounds.minLng);
  const latitude = bounds.maxLat - clampedY * (bounds.maxLat - bounds.minLat);

  return clampCoordinate({ latitude, longitude });
}

/**
 * Decodes a Google Encoded Polyline string into geographic coordinates.
 */
export function decodeGooglePolyline(encoded: string): MapCoordinate[] {
  if (!encoded || encoded.trim().length === 0) {
    return [];
  }

  const points: MapCoordinate[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;

    do {
      if (index >= encoded.length) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;

    do {
      if (index >= encoded.length) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    points.push({
      latitude: Number((lat / 1e5).toFixed(6)),
      longitude: Number((lng / 1e5).toFixed(6)),
    });
  }

  return points;
}
