import type { LatLng } from '@/domain';
import { fetchJson } from './http';

interface OpenMeteoElevationRaw {
  elevation?: number[];
}

/**
 * Fetches Copernicus 90m DEM elevations (meters MSL) for up to 100 coordinates
 * in a single free, keyless Open-Meteo Elevation API request.
 */
export async function fetchElevationsM(
  points: readonly LatLng[],
  signal?: AbortSignal
): Promise<number[]> {
  if (points.length === 0) return [];

  const lats = points.map((p) => p.latitude.toFixed(4)).join(',');
  const lons = points.map((p) => p.longitude.toFixed(4)).join(',');
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;

  const raw = await fetchJson<OpenMeteoElevationRaw>(url, {
    signal,
    timeoutMs: 8000,
    retries: 1,
  });

  if (!Array.isArray(raw.elevation) || raw.elevation.length !== points.length) {
    throw new Error('Unexpected elevation response length');
  }
  return raw.elevation;
}
