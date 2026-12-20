import React, { useEffect, useMemo } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const DIAG = Math.ceil(Math.hypot(SCREEN_W, SCREEN_H));

interface WindMapOverlayProps {
  /** Meteorological direction wind blows FROM (degrees, 0 = N, 90 = E) */
  windFromDeg: number;
  /** Wind speed in km/h (controls particle drift speed & subtle tint) */
  windSpeedKmh: number;
  /** Optional status tint for high-wind shading */
  tintColor?: string;
}

interface NeedleSpec {
  id: number;
  x: number;
  yStart: number;
  length: number;
  thickness: number;
  durationFactor: number;
  delayFrac: number;
  opacity: number;
}

// Stable precomputed field — NEVER recreated on map pan/zoom!
const NEEDLE_COUNT = 68;
const STATIC_NEEDLES: readonly NeedleSpec[] = Array.from(
  { length: NEEDLE_COUNT },
  (_, i) => {
    // Golden-ratio quasi-random scatter for organic, uniform Apple Weather density
    const gx = ((i * 0.61803398875) % 1) * DIAG;
    const gy = (((i * 0.38196601125 + 0.17) % 1) * 0.85 + 0.12) * DIAG;
    return {
      id: i,
      x: gx,
      yStart: gy,
      length: 22 + (i % 5) * 6,
      thickness: i % 4 === 0 ? 1.8 : 1.3,
      durationFactor: 0.82 + (i % 5) * 0.1,
      delayFrac: (i * 0.137) % 1,
      opacity: i % 3 === 0 ? 0.88 : 0.58,
    };
  }
);

const WindNeedle = React.memo(function WindNeedle({
  spec,
  baseDuration,
  travelDist,
}: {
  spec: NeedleSpec;
  baseDuration: number;
  travelDist: number;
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
    // Run once on mount/speed bucket change — NEVER resets on pan/zoom
  }, [progress, baseDuration, spec.durationFactor, spec.delayFrac]);

  const animStyle = useAnimatedStyle(() => {
    const p = progress.get();
    const fade =
      p < 0.18 ? p / 0.18 : p > 0.8 ? (1 - p) / 0.2 : 1;
    return {
      opacity: fade * spec.opacity,
      transform: [{ translateY: spec.yStart - p * travelDist }],
    };
  });

  const gradId = `awn-${spec.id}`;

  return (
    <Animated.View style={[styles.needle, { left: spec.x }, animStyle]}>
      <Svg width={4} height={spec.length}>
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
            <Stop offset="0.35" stopColor="#D6F3FF" stopOpacity="0.72" />
            <Stop offset="1" stopColor="#64D2FF" stopOpacity="0" />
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
 * Apple Weather–style continuous animated wind map overlay.
 * Independent of map zoom/pan so particles NEVER reset or flicker when pinching/dragging.
 */
export const WindMapOverlay = React.memo(function WindMapOverlay({
  windFromDeg,
  windSpeedKmh,
  tintColor,
}: WindMapOverlayProps) {
  const flowBearing = (((windFromDeg + 180) % 360) + 360) % 360;

  // Quantize speed into 4 smooth buckets so minor fluctuations don't restart needles
  const speedBucket =
    windSpeedKmh >= 35 ? 3 : windSpeedKmh >= 22 ? 2 : windSpeedKmh >= 12 ? 1 : 0;
  const baseDuration = [3400, 2500, 1800, 1300][speedBucket];
  const travelDist = Math.round(DIAG * 0.24);

  // Subtle Apple Weather wind-speed wash (blue for calm/light, teal/amber/red for strong)
  const washColor = useMemo(() => {
    if (tintColor) return tintColor;
    if (windSpeedKmh >= 35) return 'rgba(180, 56, 48, 0.24)';
    if (windSpeedKmh >= 22) return 'rgba(16, 132, 168, 0.28)';
    return 'rgba(14, 108, 178, 0.28)';
  }, [tintColor, windSpeedKmh]);

  const bearingSV = useSharedValue(flowBearing);
  useEffect(() => {
    bearingSV.set(
      withTiming(flowBearing, {
        duration: 380,
        easing: Easing.out(Easing.cubic),
      })
    );
  }, [flowBearing, bearingSV]);

  const fieldStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${bearingSV.get()}deg` }],
  }));

  return (
    <View style={[styles.root, { backgroundColor: washColor }]} pointerEvents="none">
      <Animated.View
        style={[
          styles.flowField,
          {
            width: DIAG,
            height: DIAG,
            left: (SCREEN_W - DIAG) / 2,
            top: (SCREEN_H - DIAG) / 2,
          },
          fieldStyle,
        ]}
      >
        {STATIC_NEEDLES.map((spec) => (
          <WindNeedle
            key={spec.id}
            spec={spec}
            baseDuration={baseDuration}
            travelDist={travelDist}
          />
        ))}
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
  flowField: {
    position: 'absolute',
  },
  needle: {
    position: 'absolute',
    top: 0,
  },
});
