import { useQuery } from '@tanstack/react-query';
import { fetchKp } from '@/api';

const THIRTY_MIN_MS = 30 * 60 * 1000;

export function useKp() {
  return useQuery({
    queryKey: ['noaa-kp'],
    queryFn: ({ signal }) => fetchKp(signal),
    staleTime: THIRTY_MIN_MS,
  });
}
