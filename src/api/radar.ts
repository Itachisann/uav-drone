import { z } from 'zod';
import { fetchJson } from './http';

const RAINVIEWER_MAPS_URL = 'https://api.rainviewer.com/public/weather-maps.json';

const RainViewerSchema = z.object({
  host: z.string().url(),
  radar: z.object({
    past: z.array(
      z.object({
        time: z.number(),
        path: z.string(),
      })
    ),
  }),
});

export interface LiveRadarLayer {
  tileUrlTemplate: string;
  updatedAtMs: number;
}

/**
 * Fetches the latest live precipitation radar tile layer (100% Italy coverage, free, no API key).
 */
export async function fetchLiveRadarLayer(
  signal?: AbortSignal
): Promise<LiveRadarLayer | null> {
  const raw = await fetchJson<unknown>(RAINVIEWER_MAPS_URL, {
    signal,
    retries: 1,
    timeoutMs: 8000,
  });
  const parsed = RainViewerSchema.parse(raw);
  const latest = parsed.radar.past[parsed.radar.past.length - 1];
  if (!latest) return null;

  return {
    tileUrlTemplate: `${parsed.host}${latest.path}/256/{z}/{x}/{y}/2/1_1.png`,
    updatedAtMs: latest.time * 1000,
  };
}
