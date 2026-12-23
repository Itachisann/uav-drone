import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { Easing, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { requireOptionalNativeModule } from 'expo-modules-core';

export interface DeviceHeadingState {
  /** Continuous unwrapped heading in degrees for silky Reanimated rotation without 359->0 jumps */
  unwrappedHeadingSV: SharedValue<number>;
  /** Normalized 0..359 integer heading for text readout, or null if unavailable */
  headingDeg: number | null;
  /** True when live magnetometer updates are streaming */
  isLive: boolean;
}

// Single shared CoreLocation heading stream so multiple components
// never steal each other's watchHeadingAsync callback on iOS.
type HeadingListener = (rawHardwareDeg: number) => void;
const listeners = new Set<HeadingListener>();
let sharedSub: Location.LocationSubscription | null = null;
let startingShared = false;
let lastBroadcastRawDeg: number | null = null;

/**
 * Converts Expo ScreenOrientation.Orientation (which mirrors UIInterfaceOrientation on iOS)
 * to the angular offset (in degrees) between hardware top (earpiece/Dynamic Island)
 * and the current top edge of the screen:
 * - PORTRAIT_UP (1): 0°
 * - PORTRAIT_DOWN (2): +180°
 * - LANDSCAPE_LEFT (3, UIInterfaceOrientation.landscapeLeft -> hardware top on RIGHT): -90° (+270°)
 * - LANDSCAPE_RIGHT (4, UIInterfaceOrientation.landscapeRight -> hardware top on LEFT): +90°
 */
function orientationEnumToOffsetDeg(orientation: number): number | null {
  switch (orientation) {
    case 1: // PORTRAIT_UP
      return 0;
    case 2: // PORTRAIT_DOWN
      return 180;
    case 3: // LANDSCAPE_LEFT (hardware top on right)
      return 270;
    case 4: // LANDSCAPE_RIGHT (hardware top on left)
      return 90;
    default:
      return null;
  }
}

function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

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
      const normalized = normalizeDeg(raw);
      lastBroadcastRawDeg = normalized;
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
 * falling back to `magHeading`) compensated for the current screen orientation
 * (Portrait, Landscape Left/Right, Upside Down) into a smooth Reanimated SharedValue.
 */
export function useDeviceHeading(): DeviceHeadingState {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isLandscape = width > height;

  // Native ScreenOrientation offset (works on all iPads & iPhones when native module is present)
  const [nativeOffsetDeg, setNativeOffsetDeg] = useState<number | null>(null);

  useEffect(() => {
    // Prevent Metro RedBox when running on an older Dev Client binary without ExpoScreenOrientation compiled in
    if (!requireOptionalNativeModule('ExpoScreenOrientation')) return;

    let active = true;
    let subscription: { remove: () => void } | null = null;

    void (async () => {
      try {
        const ScreenOrientation = await import('expo-screen-orientation');
        const current = await ScreenOrientation.getOrientationAsync();
        if (!active) return;
        const off = orientationEnumToOffsetDeg(current);
        if (off != null) setNativeOffsetDeg(off);

        subscription = ScreenOrientation.addOrientationChangeListener((evt) => {
          const next = orientationEnumToOffsetDeg(evt.orientationInfo.orientation);
          if (next != null) setNativeOffsetDeg(next);
        });
      } catch {
        // Fallback to safe-area orientation detection
      }
    })();

    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);

  // Safe-area fallback for notched/Dynamic Island iPhones when native ScreenOrientation isn't built in yet
  const fallbackOffsetDeg = !isLandscape
    ? 0
    : insets.left > insets.right
      ? 90
      : insets.right > insets.left
        ? 270
        : 0;

  const orientationOffsetDeg = nativeOffsetDeg ?? fallbackOffsetDeg;
  const offsetRef = useRef(orientationOffsetDeg);

  const initialCompensated =
    lastBroadcastRawDeg != null
      ? normalizeDeg(lastBroadcastRawDeg + orientationOffsetDeg)
      : 0;

  const unwrappedHeadingSV = useSharedValue(initialCompensated);
  const lastCompensatedRef = useRef<number | null>(
    lastBroadcastRawDeg != null ? initialCompensated : null
  );
  const unwrappedRef = useRef<number>(initialCompensated);
  const lastStateEmitRef = useRef<number>(0);

  const [rawHeadingDeg, setRawHeadingDeg] = useState<number | null>(
    lastBroadcastRawDeg
  );
  const [isLive, setIsLive] = useState(lastBroadcastRawDeg != null);

  // Immediately re-compensate Reanimated SharedValue when the user rotates the device
  useEffect(() => {
    offsetRef.current = orientationOffsetDeg;
    if (lastBroadcastRawDeg == null) return;
    const compensated = normalizeDeg(lastBroadcastRawDeg + orientationOffsetDeg);
    if (lastCompensatedRef.current == null) {
      lastCompensatedRef.current = compensated;
      unwrappedRef.current = compensated;
      unwrappedHeadingSV.set(compensated);
    } else {
      let delta = ((compensated - lastCompensatedRef.current + 540) % 360) - 180;
      if (delta < -180) delta += 360;
      lastCompensatedRef.current = compensated;
      unwrappedRef.current += delta;
      unwrappedHeadingSV.set(
        withTiming(unwrappedRef.current, {
          duration: 180,
          easing: Easing.out(Easing.quad),
        })
      );
    }
  }, [orientationOffsetDeg, unwrappedHeadingSV]);

  useEffect(() => {
    const onHeading: HeadingListener = (rawHardwareDeg) => {
      const compensated = normalizeDeg(rawHardwareDeg + offsetRef.current);

      if (lastCompensatedRef.current == null) {
        lastCompensatedRef.current = compensated;
        unwrappedRef.current = compensated;
        unwrappedHeadingSV.set(compensated);
      } else {
        // Shortest angular delta across 359 <-> 0 boundary
        let delta = ((compensated - lastCompensatedRef.current + 540) % 360) - 180;
        if (delta < -180) delta += 360;
        // Ignore tiny magnetometer jitter (< 0.8 deg)
        if (Math.abs(delta) < 0.8) return;
        lastCompensatedRef.current = compensated;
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
        setRawHeadingDeg(rawHardwareDeg);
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

  const headingDeg =
    rawHeadingDeg != null
      ? Math.round(normalizeDeg(rawHeadingDeg + orientationOffsetDeg)) % 360
      : null;

  return { unwrappedHeadingSV, headingDeg, isLive };
}
