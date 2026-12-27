import type { ViewProps } from 'react-native';
import { Platform } from 'react-native';
import { requireNativeView, requireOptionalNativeModule } from 'expo';

export interface WindMetalSectorPayload {
  x: number;
  y: number;
  u: number;
  v: number;
  speed: number;
}

export interface WindMetalViewProps extends ViewProps {
  sectors: WindMetalSectorPayload[];
  maxWindKmh: number;
  strokeScale: number;
  restartToken: number;
  paused: boolean;
}

export interface WeatherSkyMetalViewProps extends ViewProps {
  kind: 'clear' | 'partlyCloudy' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm';
  dayAmount: number;
  twilightAmount: number;
  intensity?: number;
  glassOverlay?: boolean;
  paused?: boolean;
}

let cachedWindView: React.ComponentType<WindMetalViewProps> | null = null;
let windResolved = false;

export function getWindMetalView(): React.ComponentType<WindMetalViewProps> | null {
  if (Platform.OS !== 'ios') return null;
  if (windResolved) return cachedWindView;
  windResolved = true;
  try {
    const mod = requireOptionalNativeModule('WindMetal');
    if (!mod) return null;
    cachedWindView = requireNativeView<WindMetalViewProps>('WindMetal');
    return cachedWindView;
  } catch {
    cachedWindView = null;
    return null;
  }
}

let cachedSkyView: React.ComponentType<WeatherSkyMetalViewProps> | null = null;
let skyResolved = false;

export function getWeatherSkyMetalView(): React.ComponentType<WeatherSkyMetalViewProps> | null {
  if (Platform.OS !== 'ios') return null;
  if (skyResolved) return cachedSkyView;
  skyResolved = true;
  try {
    const mod = requireOptionalNativeModule('WeatherSkyMetal');
    if (!mod) return null;
    cachedSkyView = requireNativeView<WeatherSkyMetalViewProps>('WeatherSkyMetal');
    return cachedSkyView;
  } catch {
    cachedSkyView = null;
    return null;
  }
}
