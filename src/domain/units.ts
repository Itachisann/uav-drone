import type { WindUnit } from './types';

export function convertWind(kmh: number, unit: WindUnit): number {
  switch (unit) {
    case 'kmh':
      return kmh;
    case 'ms':
      return kmh / 3.6;
    case 'kn':
      return kmh / 1.852;
  }
}

export function windUnitLabel(unit: WindUnit): string {
  switch (unit) {
    case 'kmh':
      return 'km/h';
    case 'ms':
      return 'm/s';
    case 'kn':
      return 'kt';
  }
}

export function formatWind(kmh: number | null, unit: WindUnit): string {
  if (kmh == null || Number.isNaN(kmh)) return '—';
  const converted = convertWind(kmh, unit);
  const decimals = unit === 'ms' ? 1 : 0;
  return `${converted.toFixed(decimals)} ${windUnitLabel(unit)}`;
}

export function knotsToKmh(knots: number): number {
  return knots * 1.852;
}

export function msToKmh(ms: number): number {
  return ms * 3.6;
}

const COMPASS_POINTS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
] as const;

export function degreesToCompass(deg: number | null): string {
  if (deg == null || Number.isNaN(deg)) return '—';
  const normalized = ((deg % 360) + 360) % 360;
  const idx = Math.round(normalized / 22.5) % 16;
  return COMPASS_POINTS[idx];
}

export function formatVisibility(meters: number | null): string {
  if (meters == null || Number.isNaN(meters)) return '—';
  if (meters >= 10000) return `${Math.round(meters / 1000)} km`;
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters)} m`;
}

export function formatTemp(celsius: number | null): string {
  if (celsius == null || Number.isNaN(celsius)) return '—';
  return `${Math.round(celsius)}°C`;
}
