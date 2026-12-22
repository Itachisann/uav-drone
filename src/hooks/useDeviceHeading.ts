import { useEffect, useRef, useState } from 'react';
import { Easing, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import * as Location from 'expo-location';

export interface DeviceHeadingState {
  /** Continuous unwrapped heading in degrees for silky Reanimated rotation without 359->0 jumps */
  unwrappedHeadingSV: SharedValue<number>;
  /** Normalized 0..359 integer heading for text readout, or null if unavailable */
  headingDeg: number | null;
  /** True when live magnetometer updates are streaming */
  isLive: boolean;
}

// Single shared CoreLocation heading stream so multiple components
// (e.g. MapWindCompass + Map GPS cone) never steal each other's watchHeadingAsync callback on iOS.
type HeadingListener = (normalizedDeg: number) => void;
const listeners = new Set<HeadingListener>();
let sharedSub: Location.LocationSubscription | null = null;
let startingShared = false;
let lastBroadcastDeg: number | null = null;

async function ensureSharedHeadingStarted() {
  if (sharedSub || startingShared || listeners.size === 0) return;
  startingShared = true;
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status === 'undetermined') {
      await Location.requestForegroundPermissionsAsync().catch(() => undefined);
    }
    if (listeners.size === 0) return;

    const sub = await Location.watchHeadingAsync((data) => {
      const raw =
        data.trueHeading >= 0
          ? data.trueHeading
          : data.magHeading >= 0
            ? data.magHeading
            : null;
      if (raw == null || Number.isNaN(raw)) return;
      const normalized = ((raw % 360) + 360) % 360;
      lastBroadcastDeg = normalized;
      for (const fn of listeners) {
        fn(normalized);
      }
    });

    if (listeners.size === 0) {
      sub.remove();
    } else {
      sharedSub = sub;
    }
  } catch {
    // Simulator or device without magnetometer — gracefully stay in North-up mode
  } finally {
    startingShared = false;
  }
}

function stopSharedHeadingIfUnused() {
  if (listeners.size === 0 && sharedSub) {
    sharedSub.remove();
    sharedSub = null;
  }
}

/**
 * Streams hardware-calibrated iOS CoreLocation heading (`trueHeading` preferred,
 * falling back to `magHeading`) into a smooth Reanimated SharedValue.
 */
export function useDeviceHeading(): DeviceHeadingState {
  const unwrappedHeadingSV = useSharedValue(lastBroadcastDeg ?? 0);
  const lastRawRef = useRef<number | null>(lastBroadcastDeg);
  const unwrappedRef = useRef<number>(lastBroadcastDeg ?? 0);
  const lastStateEmitRef = useRef<number>(0);

  const [headingDeg, setHeadingDeg] = useState<number | null>(
    lastBroadcastDeg != null ? Math.round(lastBroadcastDeg) % 360 : null
  );
  const [isLive, setIsLive] = useState(lastBroadcastDeg != null);

  useEffect(() => {
    const onHeading: HeadingListener = (normalized) => {
      if (lastRawRef.current == null) {
        lastRawRef.current = normalized;
        unwrappedRef.current = normalized;
        unwrappedHeadingSV.set(normalized);
      } else {
        // Shortest angular delta across 359 <-> 0 boundary
        let delta = ((normalized - lastRawRef.current + 540) % 360) - 180;
        if (delta < -180) delta += 360;
        // Ignore tiny magnetometer jitter (< 0.8 deg)
        if (Math.abs(delta) < 0.8) return;
        lastRawRef.current = normalized;
        unwrappedRef.current += delta;
        unwrappedHeadingSV.set(
          withTiming(unwrappedRef.current, {
            duration: 110,
            easing: Easing.out(Easing.quad),
          })
        );
      }

      const now = Date.now();
      if (now - lastStateEmitRef.current >= 120) {
        lastStateEmitRef.current = now;
        setHeadingDeg(Math.round(normalized) % 360);
        setIsLive(true);
      }
    };

    listeners.add(onHeading);
    void ensureSharedHeadingStarted();

    return () => {
      listeners.delete(onHeading);
      stopSharedHeadingIfUnused();
    };
  }, [unwrappedHeadingSV]);

  return { unwrappedHeadingSV, headingDeg, isLive };
}
