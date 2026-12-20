import { useQuery } from '@tanstack/react-query';
import { fetchLiveRadarLayer } from '@/api';

const FIVE_MIN_MS = 5 * 60 * 1000;

export function useLiveRadar(enabled = true) {
  return useQuery({
    queryKey: ['live-radar'],
    queryFn: ({ signal }) => fetchLiveRadarLayer(signal),
    staleTime: FIVE_MIN_MS,
    enabled,
  });
}
