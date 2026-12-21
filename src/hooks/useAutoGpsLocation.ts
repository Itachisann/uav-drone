import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import { useSpotsStore } from '@/store/spots';

async function resolveLabel(latitude: number, longitude: number): Promise<string> {
  try {
    const rev = await Location.reverseGeocodeAsync({ latitude, longitude });
    const place = rev[0];
    if (place) {
      const street = place.street
        ? place.streetNumber
          ? `${place.street} ${place.streetNumber}`
          : place.street
        : null;
      const city = place.city || place.subregion || place.name;
      if (street && city) return `${street}, ${city}`;
      if (city) {
        return place.region && place.region !== city
          ? `${city}, ${place.region}`
          : city;
      }
    }
  } catch {
    // Keep fallback
  }
  return 'Posizione attuale';
}

/**
 * Keeps `activeLocation` synced with the device GPS whenever `useAutoGps` is enabled:
 * - refreshes immediately on app launch (once persisted state is hydrated),
 * - refreshes again whenever the app returns to the foreground,
 * - watches position changes as the user moves (every >= 250 m).
 */
export function useAutoGpsLocation() {
  const useAutoGps = useSpotsStore((s) => s.useAutoGps);
  const setActiveLocation = useSpotsStore((s) => s.setActiveLocation);
  const latestFixIdRef = useRef(0);

  useEffect(() => {
    if (!useAutoGps) return;
    let active = true;
    let locationSub: Location.LocationSubscription | null = null;
    let lastAppState: string = AppState.currentState ?? 'active';

    const applyCoords = async (coords: Location.LocationObjectCoords) => {
      if (!active) return;
      const fixId = ++latestFixIdRef.current;
      const label = await resolveLabel(coords.latitude, coords.longitude);
      if (!active || fixId !== latestFixIdRef.current) return;
      setActiveLocation(
        {
          latitude: coords.latitude,
          longitude: coords.longitude,
          elevationM: coords.altitude ?? undefined,
          label,
        },
        { keepAutoGps: true }
      );
    };

    const ensurePermission = async (): Promise<boolean> => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status === 'granted') return true;
        const req = await Location.requestForegroundPermissionsAsync();
        return req.status === 'granted';
      } catch {
        return false;
      }
    };

    const refreshPosition = async () => {
      if (!active) return;
      const granted = await ensurePermission();
      if (!granted || !active) return;

      try {
        const fresh = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        await applyCoords(fresh.coords);
        return;
      } catch {
        // Fall back to recent cached fix if fresh GPS temporarily fails
      }

      try {
        const lastKnown = await Location.getLastKnownPositionAsync({
          maxAge: 300_000,
        });
        if (lastKnown) {
          await applyCoords(lastKnown.coords);
        }
      } catch {
        // Ignore transient GPS errors
      }
    };

    const startWatcher = async () => {
      if (!active) return;
      const granted = await ensurePermission();
      if (!granted || !active) return;
      try {
        locationSub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 250,
            timeInterval: 30_000,
          },
          (loc) => {
            void applyCoords(loc.coords);
          }
        );
      } catch {
        // Ignore transient watcher errors
      }
    };

    void (async () => {
      await refreshPosition();
      await startWatcher();
    })();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      const wasBackground = lastAppState !== 'active';
      lastAppState = nextState;
      if (wasBackground && nextState === 'active') {
        void refreshPosition();
      }
    });

    return () => {
      active = false;
      locationSub?.remove();
      appStateSub.remove();
    };
  }, [useAutoGps, setActiveLocation]);
}
