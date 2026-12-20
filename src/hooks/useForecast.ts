import { useQuery } from '@tanstack/react-query';
import { fetchForecast } from '@/api';
import type { GeoPoint } from '@/domain';
import { useSettingsStore } from '@/store/settings';

const FIFTEEN_MIN_MS = 15 * 60 * 1000;

export function useForecast(point: GeoPoint, days = 7) {
  const terrain = useSettingsStore((s) => s.terrain);
  const conservativeGusts = useSettingsStore((s) => s.conservativeGusts);

  const latKey = point.latitude.toFixed(3);
  const lonKey = point.longitude.toFixed(3);

  return useQuery({
    queryKey: ['forecast', 'v2', latKey, lonKey, days, terrain, conservativeGusts],
    queryFn: ({ signal }) =>
      fetchForecast({
        point,
        days,
        terrain,
        conservativeGusts,
        signal,
      }),
    staleTime: FIFTEEN_MIN_MS,
  });
}
