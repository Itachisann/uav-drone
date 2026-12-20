import { useEffect } from 'react';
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
 * Watches the device GPS whenever `useAutoGps` is enabled, automatically updating
 * `activeLocation` as the user moves (every >= 250 m).
 */
export function useAutoGpsLocation() {
  const useAutoGps = useSpotsStore((s) => s.useAutoGps);
  const setActiveLocation = useSpotsStore((s) => s.setActiveLocation);

  useEffect(() => {
    if (!useAutoGps) return;
    let active = true;
    let sub: Location.LocationSubscription | null = null;

    const applyCoords = async (coords: Location.LocationObjectCoords) => {
      if (!active) return;
      const label = await resolveLabel(coords.latitude, coords.longitude);
      if (!active) return;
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

    async function start() {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted') {
          const req = await Location.requestForegroundPermissionsAsync();
          if (req.status !== 'granted') return;
        }
        if (!active) return;

        const initial = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        await applyCoords(initial.coords);

        if (!active) return;
        sub = await Location.watchPositionAsync(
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
        // Ignore transient GPS errors
      }
    }

    void start();

    return () => {
      active = false;
      sub?.remove();
    };
  }, [useAutoGps, setActiveLocation]);
}
