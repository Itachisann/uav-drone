import type { GeoPoint } from './types';

const EARTH_RADIUS_KM = 6371.0088;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatCoords(point: GeoPoint, decimals = 5): string {
  return `${point.latitude.toFixed(decimals)}, ${point.longitude.toFixed(decimals)}`;
}

export function boundingBox(
  point: GeoPoint,
  deltaDeg = 1.5
): [number, number, number, number] {
  return [
    point.latitude - deltaDeg,
    point.longitude - deltaDeg,
    point.latitude + deltaDeg,
    point.longitude + deltaDeg,
  ];
}
