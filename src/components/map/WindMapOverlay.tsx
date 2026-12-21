import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

interface WindMapOverlayProps {
  /** Meteorological direction wind blows FROM (degrees, 0 = N, 90 = E) */
  windFromDeg: number;
  /** Wind speed in km/h (controls particle drift speed) */
  windSpeedKmh: number;
  /** Semantic accent color for the wind streaks */
  color?: string;
  /** Screen-space X center of the active flight spot (px) */
  centerX: number;
  /** Screen-space Y center of the active flight spot (px) */
  centerY: number;
  /** Screen-space diameter of the local wind zone (px), smoothly animated on zoom */
  diameterPx: number;
}

interface NeedleSpec {
  id: number;
  laneFrac: number;
  startFrac: number;
  length: number;
  thickness: number;
  durationFactor: number;
  delayFrac: number;
  opacity: number;
}

// Fixed base canvas size (320×320); scaled smoothly via Reanimated transform so particles NEVER restart!
const BASE_SIZE = 320;
const NEEDLE_COUNT = 26;

const STATIC_NEEDLES: readonly NeedleSpec[] = Array.from(
  { length: NEEDLE_COUNT },
  (_, i) => ({
    id: i,
    laneFrac: (i + 0.5) / NEEDLE_COUNT,
    startFrac: 0.22 + ((i * 0.61803398875) % 0.72),
    length: 30 + (i % 4) * 8,
    thickness: i % 3 === 0 ? 2.1 : 1.5,
    durationFactor: 0.85 + (i % 4) * 0.1,
    delayFrac: (i * 0.173) % 1,
    opacity: i % 3 === 0 ? 0.9 : 0.65,
  })
);

const WindStreakParticle = React.memo(function WindStreakParticle({
  spec,
  color,
  baseDuration,
}: {
  spec: NeedleSpec;
  color: string;
  baseDuration: number;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    const dur = Math.round(baseDuration * spec.durationFactor);
    const delay = Math.round(spec.delayFrac * dur);
    progress.set(
      withDelay(
        delay,
        withRepeat(
          withTiming(1, { duration: dur, easing: Easing.linear }),
          -1,
          false
        )
      )
    );
  }, [progress, baseDuration, spec.durationFactor, spec.delayFrac]);

  const startY = spec.startFrac * BASE_SIZE;
  const travel = BASE_SIZE * 0.62;

  const animStyle = useAnimatedStyle(() => {
    const p = progress.get();
    const fade =
      p < 0.18 ? p / 0.18 : p > 0.8 ? (1 - p) / 0.2 : 1;
    return {
      opacity: fade * spec.opacity,
      transform: [{ translateY: startY - p * travel }],
    };
  });

  const gradId = `wmp-${spec.id}`;

  return (
    <Animated.View
      style={[styles.particle, { left: spec.laneFrac * BASE_SIZE }, animStyle]}
    >
      <Svg width={Math.ceil(spec.thickness + 2)} height={spec.length}>
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
            <Stop offset="0.38" stopColor={color} stopOpacity="0.85" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect
          x={1}
          y={0}
          width={spec.thickness}
          height={spec.length}
          rx={spec.thickness / 2}
          fill={`url(#${gradId})`}
        />
      </Svg>
    </Animated.View>
  );
});

/**
 * Geographically anchored animated wind flow zone around the active flight spot.
 * Uses a fixed 320×320 particle canvas scaled & translated smoothly via Reanimated
 * so zooming/panning glides smoothly with ZERO particle resets and NO full-screen color wash.
 */
export const WindMapOverlay = React.memo(function WindMapOverlay({
  windFromDeg,
  windSpeedKmh,
  color = '#64D2FF',
  centerX,
  centerY,
  diameterPx,
}: WindMapOverlayProps) {
  const flowBearing = (((windFromDeg + 180) % 360) + 360) % 360;
  const speedBucket =
    windSpeedKmh >= 35 ? 3 : windSpeedKmh >= 22 ? 2 : windSpeedKmh >= 12 ? 1 : 0;
  const baseDuration = [2900, 2200, 1650, 1200][speedBucket];

  const targetScale = Math.max(0.12, Math.min(1.65, diameterPx / BASE_SIZE));
  const targetOpacity = diameterPx < 24 ? 0 : 1;

  const cxSV = useSharedValue(centerX);
  const cySV = useSharedValue(centerY);
  const scaleSV = useSharedValue(targetScale);
  const opacitySV = useSharedValue(targetOpacity);
  const bearingSV = useSharedValue(flowBearing);

  useEffect(() => {
    const cfg = { duration: 240, easing: Easing.out(Easing.cubic) };
    cxSV.set(withTiming(centerX, cfg));
    cySV.set(withTiming(centerY, cfg));
    scaleSV.set(withTiming(targetScale, cfg));
    opacitySV.set(withTiming(targetOpacity, { duration: 200 }));
  }, [centerX, centerY, targetScale, targetOpacity, cxSV, cySV, scaleSV, opacitySV]);

  useEffect(() => {
    bearingSV.set(
      withTiming(flowBearing, {
        duration: 340,
        easing: Easing.out(Easing.cubic),
      })
    );
  }, [flowBearing, bearingSV]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: opacitySV.get(),
    transform: [
      { translateX: cxSV.get() - BASE_SIZE / 2 },
      { translateY: cySV.get() - BASE_SIZE / 2 },
      { scale: scaleSV.get() },
    ],
  }));

  const flowStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${bearingSV.get()}deg` }],
  }));

  return (
    <View style={styles.root} pointerEvents="none">
      <Animated.View style={[styles.clipCircle, containerStyle]}>
        <Animated.View style={[styles.flowField, flowStyle]}>
          {STATIC_NEEDLES.map((spec) => (
            <WindStreakParticle
              key={spec.id}
              spec={spec}
              color={color}
              baseDuration={baseDuration}
            />
          ))}
        </Animated.View>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
  },
  clipCircle: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: BASE_SIZE,
    height: BASE_SIZE,
    borderRadius: BASE_SIZE / 2,
    overflow: 'hidden',
  },
  flowField: {
    width: BASE_SIZE,
    height: BASE_SIZE,
  },
  particle: {
    position: 'absolute',
    top: 0,
  },
});
