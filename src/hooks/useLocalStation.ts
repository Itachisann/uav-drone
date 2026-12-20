import { useQuery } from '@tanstack/react-query';
import { fetchNearestLocalStation } from '@/api';
import type { GeoPoint } from '@/domain';

const TEN_MIN_MS = 10 * 60 * 1000;

export function useLocalStation(point: GeoPoint, modelWind10Kmh: number | null) {
  const latKey = point.latitude.toFixed(2);
  const lonKey = point.longitude.toFixed(2);

  return useQuery({
    queryKey: ['local-station', latKey, lonKey],
    queryFn: ({ signal }) => fetchNearestLocalStation(point, modelWind10Kmh, signal),
    staleTime: TEN_MIN_MS,
  });
}
