import { twoline2satrec, type SatRec } from 'satellite.js';
import type { Constellation, ConstellationSatMap } from '@/domain';
import { fetchText } from './http';

const GROUPS: Record<Constellation, string> = {
  GPS: 'gps-ops',
  GALILEO: 'galileo',
  GLONASS: 'glo-ops',
  BEIDOU: 'beidou',
};

export interface TleBundle {
  fetchedAt: number;
  tleText: Record<Constellation, string>;
}

export function parseTleText(raw: string): SatRec[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const recs: SatRec[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].startsWith('1 ') && lines[i + 1].startsWith('2 ')) {
      try {
        recs.push(twoline2satrec(lines[i], lines[i + 1]));
      } catch {
        // Ignore malformed TLE pair
      }
      i += 1;
    }
  }
  return recs;
}

export function hydrateTleBundle(bundle: TleBundle): ConstellationSatMap {
  return {
    GPS: parseTleText(bundle.tleText.GPS),
    GALILEO: parseTleText(bundle.tleText.GALILEO),
    GLONASS: parseTleText(bundle.tleText.GLONASS),
    BEIDOU: parseTleText(bundle.tleText.BEIDOU),
  };
}

/**
 * Fetches raw TLE text for all 4 GNSS constellations from CelesTrak.
 * Stored as plain text so TanStack Query can persist it cleanly in AsyncStorage (12h cache).
 */
export async function fetchGnssTleBundle(signal?: AbortSignal): Promise<TleBundle> {
  const entries = await Promise.all(
    (Object.keys(GROUPS) as Constellation[]).map(async (constellation) => {
      const group = GROUPS[constellation];
      try {
        const text = await fetchText(
          `https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=tle`,
          { signal, retries: 1, timeoutMs: 15000 }
        );
        return [constellation, text] as const;
      } catch {
        return [constellation, ''] as const;
      }
    })
  );

  const tleText = Object.fromEntries(entries) as Record<Constellation, string>;
  const hasAny = Object.values(tleText).some((t) => t.length > 0);
  if (!hasAny) {
    throw new Error('Impossibile scaricare gli elementi orbitali GNSS da CelesTrak');
  }

  return {
    fetchedAt: Date.now(),
    tleText,
  };
}
