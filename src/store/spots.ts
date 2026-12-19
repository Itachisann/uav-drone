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
  spots: Spot[];
  setActiveLocation: (point: GeoPoint) => void;
  addSpot: (name: string, point: GeoPoint, notes?: string) => Spot;
  removeSpot: (id: string) => void;
  updateSpot: (id: string, patch: Partial<Pick<Spot, 'name' | 'notes'>>) => void;
}

export const useSpotsStore = create<SpotsState>()(
  persist(
    (set) => ({
      activeLocation: DEFAULT_ITALY_LOCATION,
      spots: [],

      setActiveLocation: (activeLocation) => set({ activeLocation }),

      addSpot: (name, point, notes) => {
        const spot: Spot = {
          id: `spot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: name.trim(),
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
    }
  )
);
