import type { LatLng } from '@/domain';
import { fetchJson } from './http';

interface OpenMeteoElevationRaw {
  elevation?: number[];
}

interface OpenTopoDataRaw {
  results?: { elevation?: number | null }[];
}

const MAX_POINTS_PER_REQUEST = 100;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchOpenMeteoChunk(
  chunk: readonly LatLng[],
  signal?: AbortSignal
): Promise<number[]> {
  const lats = chunk.map((p) => p.latitude.toFixed(5)).join(',');
  const lons = chunk.map((p) => p.longitude.toFixed(5)).join(',');
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;

  const raw = await fetchJson<OpenMeteoElevationRaw>(url, {
    signal,
    timeoutMs: 10000,
    retries: 0,
  });

  if (!Array.isArray(raw.elevation) || raw.elevation.length !== chunk.length) {
    throw new Error('Unexpected elevation response length');
  }
  return raw.elevation;
}

async function fetchOpenTopoChunk(
  chunk: readonly LatLng[],
  signal?: AbortSignal
): Promise<number[]> {
  const first = chunk[0];
  const inEurope =
    first != null &&
    first.latitude >= 34 &&
    first.latitude <= 72 &&
    first.longitude >= -12 &&
    first.longitude <= 40;
  const dataset = inEurope ? 'eudem25m' : 'srtm30m';
  const locations = chunk
    .map((p) => `${p.latitude.toFixed(5)},${p.longitude.toFixed(5)}`)
    .join('|');
  const url = `https://api.opentopodata.org/v1/${dataset}?locations=${locations}`;

  const raw = await fetchJson<OpenTopoDataRaw>(url, {
    signal,
    timeoutMs: 12000,
    retries: 0,
  });

  if (!Array.isArray(raw.results) || raw.results.length !== chunk.length) {
    throw new Error('Unexpected OpenTopoData response length');
  }
  return raw.results.map((r) => (typeof r.elevation === 'number' ? r.elevation : 0));
}

/**
 * Fetches DEM elevations (meters MSL) for an arbitrary number of coordinates
 * using paced sequential <=100-point Open-Meteo Elevation calls (350ms spacing
 * to respect rate limits), with automatic fallback to OpenTopoData EU-DEM 25m / SRTM 30m.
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

  try {
    const out: number[] = [];
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) await sleep(350, signal);
      const elevs = await fetchOpenMeteoChunk(chunks[i], signal);
      out.push(...elevs);
    }
    return out;
  } catch (err) {
    if (signal?.aborted) throw err;
    // Fallback to OpenTopoData (25m European DEM / 30m SRTM), paced at 1.05s per chunk
    const out: number[] = [];
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) await sleep(1050, signal);
      const elevs = await fetchOpenTopoChunk(chunks[i], signal);
      out.push(...elevs);
    }
    return out;
  }
}
