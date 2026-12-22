import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchElevationsM } from '@/api/elevation';
import {
  buildRfSamplingGrid,
  computeTerrainRfPolygon,
  type AltitudeAGL,
  type GeoPoint,
  type RfCoveragePolygon,
  type RfGridSpec,
} from '@/domain';

interface CachedTerrainGrid {
  grid: RfGridSpec;
  elevations: number[];
}

/**
 * Computes a high-resolution (72 rays x 10 rings = 721 DEM points) 3D terrain-aware
 * Line-of-Sight radio coverage polygon around `point` at `altitude` AGL.
 * Elevation data is cached per coordinate (~11 m) so switching altitude updates instantaneously.
 */
export function useTerrainRfRange(
  point: GeoPoint,
  altitude: AltitudeAGL,
  enabled = true
) {
  const latKey = point.latitude.toFixed(4);
  const lonKey = point.longitude.toFixed(4);

  const query = useQuery<CachedTerrainGrid>({
    queryKey: ['terrain-rf-dem-v2', latKey, lonKey],
    queryFn: async ({ signal }) => {
      const grid = buildRfSamplingGrid(point, 2500);
      const elevations = await fetchElevationsM(grid.samplePoints, signal);
      return { grid, elevations };
    },
    enabled,
    staleTime: 6 * 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: 1,
  });

  const data = useMemo<RfCoveragePolygon | undefined>(() => {
    if (!query.data) return undefined;
    return computeTerrainRfPolygon(
      query.data.grid,
      query.data.elevations,
      altitude
    );
  }, [query.data, altitude]);

  return {
    ...query,
    data,
  };
}
