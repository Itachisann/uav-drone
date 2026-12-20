import React, { useEffect, useMemo } from 'react';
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
  /** Wind speed in km/h (controls particle drift speed & length) */
  windSpeedKmh: number;
  /** Semantic tint color for the wind streaks */
  color?: string;
  /** Screen-space X center of the active flight spot (px) */
  centerX: number;
  /** Screen-space Y center of the active flight spot (px) */
  centerY: number;
  /** Screen-space diameter of the local wind zone (px), scales with map zoom */
  diameterPx: number;
}

interface ParticleSpec {
  id: number;
  laneX: number;
  startY: number;
  length: number;
  thickness: number;
  duration: number;
  delay: number;
  opacity: number;
}

function WindStreakParticle({
  spec,
  color,
  travelDist,
}: {
  spec: ParticleSpec;
  color: string;
  travelDist: number;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.set(0);
    progress.set(
      withDelay(
        spec.delay,
        withRepeat(
          withTiming(1, {
            duration: spec.duration,
            easing: Easing.linear,
          }),
          -1,
          false
        )
      )
    );
  }, [progress, spec.delay, spec.duration]);

  const animStyle = useAnimatedStyle(() => {
    const p = progress.get();
    const fade =
      p < 0.18
        ? p / 0.18
        : p > 0.8
          ? (1 - p) / 0.2
          : 1;
    return {
      opacity: fade * spec.opacity,
      transform: [{ translateY: spec.startY - p * travelDist }],
    };
  });

  const gradId = `wm-${spec.id}`;

  return (
    <Animated.View style={[styles.particle, { left: spec.laneX }, animStyle]}>
      <Svg width={Math.ceil(spec.thickness + 2)} height={spec.length}>
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
            <Stop offset="0.38" stopColor={color} stopOpacity="0.82" />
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
}

/**
 * Geographically anchored animated wind flow zone around the active flight spot.
 * Scales proportionally with map zoom (shrinks cleanly when zoomed out, never fills the whole screen).
 */
export const WindMapOverlay = React.memo(function WindMapOverlay({
  windFromDeg,
  windSpeedKmh,
  color = '#64D2FF',
  centerX,
  centerY,
  diameterPx,
}: WindMapOverlayProps) {
  const clampedDiameter = Math.round(Math.max(44, Math.min(540, diameterPx)));
  const flowBearing = (((windFromDeg + 180) % 360) + 360) % 360;

  const clampedSpeed = Math.max(3, Math.min(55, windSpeedKmh));
  const baseDuration = Math.round(3200 - (clampedSpeed / 55) * 2100);
  const travelDist = Math.round(clampedDiameter * 0.65);

  const particles = useMemo<ParticleSpec[]>(() => {
    const count = 20;
    const baseLen = Math.max(18, Math.min(64, Math.round(clampedDiameter * 0.22)));
    return Array.from({ length: count }, (_, i) => {
      const col = (i + 0.5) / count;
      const laneX = col * clampedDiameter;
      const startY = ((i * 73 + 29) % Math.max(40, Math.round(clampedDiameter * 0.85))) + clampedDiameter * 0.15;
      const length = Math.round(baseLen * (0.75 + (i % 3) * 0.2));
      const thickness = i % 3 === 0 ? 2.2 : 1.5;
      const duration = baseDuration + (i % 4) * 190;
      const delay = (i * 150) % baseDuration;
      const opacity = i % 3 === 0 ? 0.9 : 0.65;
      return {
        id: i,
        laneX,
        startY,
        length,
        thickness,
        duration,
        delay,
        opacity,
      };
    });
  }, [baseDuration, clampedDiameter]);

  if (diameterPx < 28) return null;

  return (
    <View style={styles.root} pointerEvents="none">
      <View
        style={[
          styles.clipCircle,
          {
            width: clampedDiameter,
            height: clampedDiameter,
            borderRadius: clampedDiameter / 2,
            left: centerX - clampedDiameter / 2,
            top: centerY - clampedDiameter / 2,
          },
        ]}
      >
        <View
          style={[
            styles.flowField,
            {
              width: clampedDiameter,
              height: clampedDiameter,
              transform: [{ rotate: `${flowBearing}deg` }],
            },
          ]}
        >
          {particles.map((spec) => (
            <WindStreakParticle
              key={spec.id}
              spec={spec}
              color={color}
              travelDist={travelDist}
            />
          ))}
        </View>
      </View>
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
    overflow: 'hidden',
  },
  flowField: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  particle: {
    position: 'absolute',
    top: 0,
  },
});
