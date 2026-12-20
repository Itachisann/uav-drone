import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { detectTerrainForPoint } from '@/api';
import { useSettingsStore } from '@/store/settings';
import { useSpotsStore } from '@/store/spots';

/**
 * Automatically infers terrain roughness class (z0) from OpenStreetMap
 * whenever `autoTerrain` is enabled and `activeLocation` changes.
 */
export function useAutoTerrain() {
  const location = useSpotsStore((s) => s.activeLocation);
  const autoTerrain = useSettingsStore((s) => s.autoTerrain);
  const currentTerrain = useSettingsStore((s) => s.terrain);
  const setTerrain = useSettingsStore((s) => s.setTerrain);

  const latKey = location.latitude.toFixed(3);
  const lonKey = location.longitude.toFixed(3);

  const query = useQuery({
    queryKey: ['terrain-z0', latKey, lonKey],
    queryFn: ({ signal }) => detectTerrainForPoint(location, signal),
    enabled: autoTerrain,
    staleTime: 24 * 60 * 60 * 1000,
    gcTime: 7 * 24 * 60 * 60 * 1000,
    retry: 0,
  });

  useEffect(() => {
    if (autoTerrain && query.data && query.data !== currentTerrain) {
      setTerrain(query.data, { fromAuto: true });
    }
  }, [autoTerrain, query.data, currentTerrain, setTerrain]);
}
