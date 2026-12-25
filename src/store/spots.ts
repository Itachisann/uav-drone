import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { GeoPoint, Spot } from '@/domain';

export const DEFAULT_ITALY_LOCATION: GeoPoint = {
  latitude: 41.9028,
  longitude: 12.4964,
  elevationM: 21,
  label: 'Roma (RM)',
};

interface SpotsState {
  activeLocation: GeoPoint;
  useAutoGps: boolean;
  spots: Spot[];
  routeTarget: GeoPoint | null;
  setActiveLocation: (point: GeoPoint, opts?: { keepAutoGps?: boolean }) => void;
  setAutoGps: (enabled: boolean) => void;
  setRouteTarget: (point: GeoPoint | null) => void;
  addSpot: (name: string, point: GeoPoint, notes?: string) => Spot;
  removeSpot: (id: string) => void;
  updateSpot: (id: string, patch: Partial<Pick<Spot, 'name' | 'notes'>>) => void;
}

export const useSpotsStore = create<SpotsState>()(
  persist(
    (set, get) => ({
      activeLocation: DEFAULT_ITALY_LOCATION,
      useAutoGps: true,
      spots: [],
      routeTarget: null,

      setActiveLocation: (activeLocation, opts) =>
        set((state) => ({
          activeLocation,
          useAutoGps: opts?.keepAutoGps ? state.useAutoGps : false,
        })),

      setAutoGps: (useAutoGps) => set({ useAutoGps }),

      setRouteTarget: (routeTarget) => set({ routeTarget }),

      addSpot: (name, point, notes) => {
        const trimmed = name.trim();
        const existing = get().spots.find(
          (s) =>
            Math.abs(s.point.latitude - point.latitude) < 0.0005 &&
            Math.abs(s.point.longitude - point.longitude) < 0.0005
        );
        if (existing) return existing;

        const spot: Spot = {
          id: `spot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: trimmed,
          point,
          notes: notes?.trim() || undefined,
          createdAt: Date.now(),
        };
        set((state) => ({ spots: [spot, ...state.spots] }));
        return spot;
      },

      removeSpot: (id) =>
        set((state) => ({
          spots: state.spots.filter((s) => s.id !== id),
        })),

      updateSpot: (id, patch) =>
        set((state) => ({
          spots: state.spots.map((s) => (s.id === id ? { ...s, ...patch } : s)),
        })),
    }),
    {
      name: 'uav-drone:spots:v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        activeLocation: state.activeLocation,
        useAutoGps: state.useAutoGps,
        spots: state.spots,
      }),
    }
  )
);
