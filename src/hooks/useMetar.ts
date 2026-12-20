import { useQuery } from '@tanstack/react-query';
import { fetchMetar } from '@/api';
import type { GeoPoint } from '@/domain';
import { useSettingsStore } from '@/store/settings';

const TEN_MIN_MS = 10 * 60 * 1000;

export function useMetar(point: GeoPoint) {
  const enabled = useSettingsStore((s) => s.enableMetar);
  const latKey = point.latitude.toFixed(2);
  const lonKey = point.longitude.toFixed(2);

  return useQuery({
    queryKey: ['metar', 'v2-20km', latKey, lonKey],
    queryFn: ({ signal }) => fetchMetar(point, signal),
    staleTime: TEN_MIN_MS,
    enabled,
  });
}
