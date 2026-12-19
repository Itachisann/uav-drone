import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchGnssTleBundle, hydrateTleBundle } from '@/api';
import {
  estimateGnssFromTle,
  estimateGnssStatistical,
  type Constellation,
  type GeoPoint,
  type GnssEstimate,
} from '@/domain';
import { useSettingsStore } from '@/store/settings';

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

export function useGnssTle() {
  return useQuery({
    queryKey: ['celestrak-tle'],
    queryFn: ({ signal }) => fetchGnssTleBundle(signal),
    staleTime: TWELVE_HOURS_MS,
  });
}

export function useGnss(
  point: GeoPoint,
  epochMs: number,
  constellations: readonly Constellation[],
  kp?: number | null
): GnssEstimate {
  const maskDeg = useSettingsStore((s) => s.gnssMaskDeg);
  const { data: tleBundle } = useGnssTle();

  const satMap = useMemo(
    () => (tleBundle ? hydrateTleBundle(tleBundle) : null),
    [tleBundle]
  );

  return useMemo(() => {
    if (satMap) {
      return estimateGnssFromTle(satMap, point, epochMs, maskDeg, constellations, kp);
    }
    return estimateGnssStatistical(epochMs, maskDeg, constellations, kp);
  }, [satMap, point, epochMs, maskDeg, constellations, kp]);
}
