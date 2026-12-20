import { useQuery } from '@tanstack/react-query';
import { fetchElevationsM } from '@/api/elevation';
import {
  buildRfSamplingGrid,
  computeTerrainRfPolygon,
  type AltitudeAGL,
  type GeoPoint,
  type RfCoveragePolygon,
} from '@/domain';

/**
 * Computes a real 3D terrain-aware Line-of-Sight radio coverage polygon
 * around `point` at `altitude` AGL using Open-Meteo 90m DEM elevation data.
 */
export function useTerrainRfRange(
  point: GeoPoint,
  altitude: AltitudeAGL,
  enabled = true
) {
  const latKey = point.latitude.toFixed(3);
  const lonKey = point.longitude.toFixed(3);

  return useQuery<RfCoveragePolygon>({
    queryKey: ['terrain-rf-los', latKey, lonKey, altitude],
    queryFn: async ({ signal }) => {
      const grid = buildRfSamplingGrid(point, 2500);
      const elevations = await fetchElevationsM(grid.samplePoints, signal);
      return computeTerrainRfPolygon(grid, elevations, altitude);
    },
    enabled,
    staleTime: 6 * 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: 1,
  });
}
