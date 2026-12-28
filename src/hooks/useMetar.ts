import { useQuery } from '@tanstack/react-query';
import { fetchMetar, fetchNearbyMetars } from '@/api';
import type { GeoPoint } from '@/domain';
import { useSettingsStore } from '@/store/settings';

const TEN_MIN_MS = 10 * 60 * 1000;

export function useNearbyMetars(point: GeoPoint, maxDistanceKm = 25) {
  const enabled = useSettingsStore((s) => s.enableMetar);
  const latKey = point.latitude.toFixed(2);
  const lonKey = point.longitude.toFixed(2);

  return useQuery({
    queryKey: ['metar-list', `v1-${maxDistanceKm}km`, latKey, lonKey],
    queryFn: ({ signal }) => fetchNearbyMetars(point, signal, maxDistanceKm),
    staleTime: TEN_MIN_MS,
    enabled,
  });
}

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
