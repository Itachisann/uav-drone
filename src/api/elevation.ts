import type { LatLng } from '@/domain';
import { fetchJson } from './http';

interface OpenMeteoElevationRaw {
  elevation?: number[];
}

const MAX_POINTS_PER_REQUEST = 100;
const MAX_CONCURRENCY = 4;

async function fetchElevationChunk(
  chunk: readonly LatLng[],
  signal?: AbortSignal
): Promise<number[]> {
  const lats = chunk.map((p) => p.latitude.toFixed(5)).join(',');
  const lons = chunk.map((p) => p.longitude.toFixed(5)).join(',');
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;

  const raw = await fetchJson<OpenMeteoElevationRaw>(url, {
    signal,
    timeoutMs: 10000,
    retries: 1,
  });

  if (!Array.isArray(raw.elevation) || raw.elevation.length !== chunk.length) {
    throw new Error('Unexpected elevation response length');
  }
  return raw.elevation;
}

/**
 * Fetches DEM elevations (meters MSL) for an arbitrary number of coordinates
 * by batching into <=100-point Open-Meteo Elevation API requests (max 4 in flight).
 */
export async function fetchElevationsM(
  points: readonly LatLng[],
  signal?: AbortSignal
): Promise<number[]> {
  if (points.length === 0) return [];

  const chunks: LatLng[][] = [];
  for (let i = 0; i < points.length; i += MAX_POINTS_PER_REQUEST) {
    chunks.push(points.slice(i, i + MAX_POINTS_PER_REQUEST));
  }

  const results: number[][] = new Array(chunks.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < chunks.length) {
      const idx = nextIdx++;
      results[idx] = await fetchElevationChunk(chunks[idx], signal);
    }
  }

  const workerCount = Math.min(MAX_CONCURRENCY, chunks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return results.flat();
}
