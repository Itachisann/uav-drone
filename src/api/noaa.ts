import { kpToGScale, type KpBundle, type KpSample } from '@/domain';
import { fetchJson } from './http';
import { NoaaKpObjectSchema, NoaaKpRowArraySchema } from './schemas';

const NOAA_OBSERVED_URL =
  'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';
const NOAA_FORECAST_URL =
  'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';

function parseNoaaTimestamp(raw: string): number {
  const normalized = raw.includes('T')
    ? raw
    : raw.replace(' ', 'T') + (raw.endsWith('Z') ? '' : 'Z');
  return Date.parse(normalized);
}

/**
 * Parses NOAA SWPC Kp feeds, tolerating both historical array-of-arrays format
 * (with header row) and newer array-of-objects format.
 */
export function parseNoaaKpFeed(
  raw: unknown,
  defaultKind: KpSample['kind']
): KpSample[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];

  const samples: KpSample[] = [];
  const first = raw[0];

  if (Array.isArray(first)) {
    // Array-of-arrays: row 0 is header (e.g. ["time_tag", "Kp", ...])
    const startIdx = typeof first[0] === 'string' && first[0].toLowerCase().includes('time') ? 1 : 0;
    for (let i = startIdx; i < raw.length; i++) {
      const rowRes = NoaaKpRowArraySchema.safeParse(raw[i]);
      if (!rowRes.success) continue;
      const row = rowRes.data;
      const timeStr = row[0];
      const kpRaw = row[1];
      if (typeof timeStr !== 'string' || kpRaw == null) continue;

      const epochMs = parseNoaaTimestamp(timeStr);
      const kp = Number(kpRaw);
      if (Number.isNaN(epochMs) || Number.isNaN(kp)) continue;

      const kindRaw = typeof row[2] === 'string' ? row[2].toLowerCase() : '';
      const kind: KpSample['kind'] =
        kindRaw === 'observed' || kindRaw === 'estimated' || kindRaw === 'predicted'
          ? kindRaw
          : defaultKind;

      samples.push({
        epochMs,
        kp,
        kind,
        gScale: kpToGScale(kp),
      });
    }
    return samples;
  }

  // Array-of-objects
  for (const item of raw) {
    const objRes = NoaaKpObjectSchema.safeParse(item);
    if (!objRes.success) continue;
    const obj = objRes.data;
    const kpRaw = obj.kp_index ?? obj.kp ?? obj.Kp;
    if (kpRaw == null) continue;

    const epochMs = parseNoaaTimestamp(obj.time_tag);
    const kp = Number(kpRaw);
    if (Number.isNaN(epochMs) || Number.isNaN(kp)) continue;

    const kindRaw = obj.observed?.toLowerCase();
    const kind: KpSample['kind'] =
      kindRaw === 'observed' || kindRaw === 'estimated' || kindRaw === 'predicted'
        ? kindRaw
        : defaultKind;

    samples.push({
      epochMs,
      kp,
      kind,
      gScale: kpToGScale(kp),
    });
  }

  return samples;
}

export async function fetchKp(signal?: AbortSignal): Promise<KpBundle> {
  const [obsRes, fcRes] = await Promise.allSettled([
    fetchJson<unknown>(NOAA_OBSERVED_URL, { signal }),
    fetchJson<unknown>(NOAA_FORECAST_URL, { signal }),
  ]);

  const observed =
    obsRes.status === 'fulfilled' ? parseNoaaKpFeed(obsRes.value, 'observed') : [];
  const forecast =
    fcRes.status === 'fulfilled' ? parseNoaaKpFeed(fcRes.value, 'predicted') : [];

  if (observed.length === 0 && forecast.length === 0) {
    throw new Error('Impossibile leggere i dati geomagnetic Kp da NOAA SWPC');
  }

  // Deduplicate by epochMs (prefer observed over predicted)
  const byEpoch = new Map<number, KpSample>();
  for (const s of forecast) byEpoch.set(s.epochMs, s);
  for (const s of observed) byEpoch.set(s.epochMs, s);

  const samples = Array.from(byEpoch.values()).sort((a, b) => a.epochMs - b.epochMs);
  const now = Date.now();
  const current =
    observed[observed.length - 1] ??
    samples.find((s) => s.epochMs >= now - 3 * 3_600_000) ??
    samples[samples.length - 1] ??
    null;

  return {
    current,
    samples,
    fetchedAt: now,
  };
}
