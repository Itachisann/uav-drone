import { useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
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

const STORAGE_PREFIX = 'uav-rf-dem-v3:';

/**
 * Computes a high-resolution (36 rays x 8 rings = 289 DEM points) 3D terrain-aware
 * Line-of-Sight radio coverage polygon around `point` at `altitude` AGL.
 * DEM elevations are cached in memory + AsyncStorage per coordinate (~11 m) so
 * revisiting a spot or switching altitude renders instantaneously.
 */
export function useTerrainRfRange(
  point: GeoPoint,
  altitude: AltitudeAGL,
  enabled = true
) {
  const latKey = point.latitude.toFixed(4);
  const lonKey = point.longitude.toFixed(4);
  const cacheKey = `${STORAGE_PREFIX}${latKey},${lonKey}`;

  const query = useQuery<CachedTerrainGrid>({
    queryKey: ['terrain-rf-dem-v3', latKey, lonKey],
    queryFn: async ({ signal }) => {
      const grid = buildRfSamplingGrid(point, 2500);

      // 1. Instant disk cache lookup (terrain elevation doesn't change!)
      try {
        const stored = await AsyncStorage.getItem(cacheKey);
        if (stored) {
          const parsed = JSON.parse(stored) as number[];
          if (
            Array.isArray(parsed) &&
            parsed.length === grid.samplePoints.length
          ) {
            return { grid, elevations: parsed };
          }
        }
      } catch {
        // Ignore storage read errors and fall through to network
      }

      // 2. Fetch 289-point DEM grid and persist for instant future loads
      const elevations = await fetchElevationsM(grid.samplePoints, signal);
      void AsyncStorage.setItem(cacheKey, JSON.stringify(elevations)).catch(
        () => undefined
      );
      return { grid, elevations };
    },
    enabled,
    staleTime: 7 * 24 * 60 * 60 * 1000,
    gcTime: 7 * 24 * 60 * 60 * 1000,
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
