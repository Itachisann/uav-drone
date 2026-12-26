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

let cachedNativeView: React.ComponentType<WindMetalViewProps> | null = null;
let resolved = false;

export function getWindMetalView(): React.ComponentType<WindMetalViewProps> | null {
  if (Platform.OS !== 'ios') return null;
  if (resolved) return cachedNativeView;
  resolved = true;
  try {
    const mod = requireOptionalNativeModule('WindMetal');
    if (!mod) return null;
    cachedNativeView = requireNativeView<WindMetalViewProps>('WindMetal');
    return cachedNativeView;
  } catch {
    cachedNativeView = null;
    return null;
  }
}
