import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BUNDLED_DRONE_CATALOG, fetchDroneCatalog } from '@/api';
import { resolveLimits, type DroneSpec, type FlightLimits } from '@/domain';
import { useSettingsStore } from '@/store/settings';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function useDroneCatalog() {
  return useQuery({
    queryKey: ['drone-catalog'],
    queryFn: ({ signal }) => fetchDroneCatalog(signal),
    staleTime: TWENTY_FOUR_HOURS_MS,
    initialData: BUNDLED_DRONE_CATALOG,
  });
}

export function useActiveDrone(): {
  spec: DroneSpec | null;
  limits: FlightLimits;
  displayName: string;
} {
  const { data: catalog } = useDroneCatalog();
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const profiles = useSettingsStore((s) => s.profiles);

  return useMemo(() => {
    const profile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null;
    const spec =
      profile?.specId && catalog
        ? catalog.drones.find((d) => d.id === profile.specId) ?? null
        : null;
    const limits = resolveLimits(profile, catalog);
    const displayName = profile?.nickname || spec?.name || 'Drone personalizzato';
    return { spec, limits, displayName };
  }, [activeProfileId, catalog, profiles]);
}
