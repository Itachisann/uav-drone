import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type {
  AltitudeAGL,
  DroneProfile,
  FlightLimits,
  Settings,
  TerrainClass,
  WindUnit,
} from '@/domain';

const DEFAULT_PROFILE: DroneProfile = {
  id: 'default-mini-4-pro',
  specId: 'dji-mini-4-pro',
  overrides: {},
};

const INITIAL_SETTINGS: Settings = {
  windUnit: 'kmh',
  activeProfileId: DEFAULT_PROFILE.id,
  profiles: [DEFAULT_PROFILE],
  defaultAltitude: 120,
  terrain: 'open',
  autoTerrain: true,
  gnssMaskDeg: 10,
  conservativeGusts: false,
  enableMetar: true,
  openAipKeyStored: false,
  hapticsEnabled: true,
};

export interface MapLayerPrefs {
  rf: boolean;
  rth: boolean;
  wind: boolean;
  sun: boolean;
  radar: boolean;
  hybrid: boolean;
  topo: boolean;
  compassNorthUp: boolean;
}

export const DEFAULT_MAP_LAYERS: MapLayerPrefs = {
  rf: true,
  rth: true,
  wind: true,
  sun: true,
  radar: false,
  hybrid: false,
  topo: false,
  compassNorthUp: false,
};

interface SettingsState extends Settings {
  mapLayers: MapLayerPrefs;
  setWindUnit: (unit: WindUnit) => void;
  setDefaultAltitude: (altitude: AltitudeAGL) => void;
  setTerrain: (terrain: TerrainClass, opts?: { fromAuto?: boolean }) => void;
  setAutoTerrain: (enabled: boolean) => void;
  setGnssMaskDeg: (mask: 10 | 20 | 30) => void;
  setConservativeGusts: (enabled: boolean) => void;
  setEnableMetar: (enabled: boolean) => void;
  setOpenAipKeyStored: (stored: boolean) => void;
  setHapticsEnabled: (enabled: boolean) => void;
  setMapLayer: <K extends keyof MapLayerPrefs>(
    key: K,
    value: MapLayerPrefs[K] | ((prev: MapLayerPrefs[K]) => MapLayerPrefs[K])
  ) => void;
  selectDroneSpec: (specId: string, nickname?: string) => void;
  updateActiveOverrides: (overrides: Partial<FlightLimits>) => void;
  resetActiveOverrides: () => void;
  createCustomProfile: (nickname: string, overrides: Partial<FlightLimits>) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...INITIAL_SETTINGS,
      mapLayers: DEFAULT_MAP_LAYERS,

      setWindUnit: (windUnit) => set({ windUnit }),
      setDefaultAltitude: (defaultAltitude) => set({ defaultAltitude }),
      setTerrain: (terrain, opts) =>
        set((state) => ({
          terrain,
          autoTerrain: opts?.fromAuto ? state.autoTerrain : false,
        })),
      setAutoTerrain: (autoTerrain) => set({ autoTerrain }),
      setGnssMaskDeg: (gnssMaskDeg) => set({ gnssMaskDeg }),
      setConservativeGusts: (conservativeGusts) => set({ conservativeGusts }),
      setEnableMetar: (enableMetar) => set({ enableMetar }),
      setOpenAipKeyStored: (openAipKeyStored) => set({ openAipKeyStored }),
      setHapticsEnabled: (hapticsEnabled) => set({ hapticsEnabled }),

      setMapLayer: (key, value) =>
        set((state) => {
          const current = state.mapLayers ?? DEFAULT_MAP_LAYERS;
          const nextVal =
            typeof value === 'function' ? value(current[key]) : value;
          return {
            mapLayers: {
              ...DEFAULT_MAP_LAYERS,
              ...current,
              [key]: nextVal,
            },
          };
        }),

      selectDroneSpec: (specId, nickname) =>
        set((state) => {
          const existing = state.profiles.find((p) => p.specId === specId);
          if (existing) {
            return { activeProfileId: existing.id };
          }
          const created: DroneProfile = {
            id: `profile-${specId}`,
            specId,
            nickname,
            overrides: {},
          };
          return {
            profiles: [...state.profiles, created],
            activeProfileId: created.id,
          };
        }),

      updateActiveOverrides: (overrides) =>
        set((state) => ({
          profiles: state.profiles.map((p) =>
            p.id === state.activeProfileId
              ? { ...p, overrides: { ...p.overrides, ...overrides } }
              : p
          ),
        })),

      resetActiveOverrides: () =>
        set((state) => ({
          profiles: state.profiles.map((p) =>
            p.id === state.activeProfileId ? { ...p, overrides: {} } : p
          ),
        })),

      createCustomProfile: (nickname, overrides) =>
        set((state) => {
          const id = `custom-${Date.now()}`;
          const created: DroneProfile = {
            id,
            specId: null,
            nickname,
            overrides,
          };
          return {
            profiles: [...state.profiles, created],
            activeProfileId: id,
          };
        }),
    }),
    {
      name: 'uav-drone:settings:v1',
      storage: createJSONStorage(() => AsyncStorage),
      merge: (persisted, current) => {
        const p = (persisted as Partial<SettingsState> | undefined) ?? {};
        return {
          ...current,
          ...p,
          mapLayers: {
            ...DEFAULT_MAP_LAYERS,
            ...(p.mapLayers ?? {}),
          },
        };
      },
    }
  )
);
