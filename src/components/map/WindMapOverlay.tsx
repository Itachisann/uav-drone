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
  /** Wind speed in km/h (controls particle drift speed & length) */
  windSpeedKmh: number;
  /** Semantic tint color for the wind streaks */
  color?: string;
}

interface ParticleSpec {
  id: number;
  /** Cross-axis position inside rotated container */
  laneX: number;
  /** Start offset along flow axis */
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
    // Fade smoothly in at start and out at end like Apple Weather wind particles
    const fade =
      p < 0.15
        ? p / 0.15
        : p > 0.82
          ? (1 - p) / 0.18
          : 1;
    return {
      opacity: fade * spec.opacity,
      transform: [
        { translateY: spec.startY - p * travelDist },
      ],
    };
  });

  const gradId = `wm-${spec.id}`;

  return (
    <Animated.View
      style={[
        styles.particle,
        { left: spec.laneX },
        animStyle,
      ]}
    >
      <Svg width={Math.ceil(spec.thickness + 2)} height={spec.length}>
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
            <Stop offset="0.35" stopColor={color} stopOpacity="0.82" />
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
 * Apple Weather / Windy–style animated flowing wind streamlines overlay.
 * Rotates an oversized flow field to match the exact downwind bearing (windFromDeg + 180°)
 * so 32 glowing particles glide smoothly across the map at a speed proportional to windSpeedKmh.
 */
export const WindMapOverlay = React.memo(function WindMapOverlay({
  windFromDeg,
  windSpeedKmh,
  color = '#64D2FF',
}: WindMapOverlayProps) {
  // In our unrotated container, particles travel UP (North = 0°).
  // Rotating the container clockwise by `flowBearing` makes particles flow in `flowBearing`!
  const flowBearing = (((windFromDeg + 180) % 360) + 360) % 360;

  // Map wind speed (0..50+ km/h) to realistic travel duration (4200ms calm -> 1250ms gale)
  const clampedSpeed = Math.max(3, Math.min(55, windSpeedKmh));
  const baseDuration = Math.round(4400 - (clampedSpeed / 55) * 3100);
  const lengthBoost = Math.round((clampedSpeed / 55) * 44);
  const travelDist = Math.round(DIAG * 0.42);

  const particles = useMemo<ParticleSpec[]>(() => {
    const count = 32;
    return Array.from({ length: count }, (_, i) => {
      const col = (i + 0.5) / count;
      const laneX = col * DIAG + ((i % 3) - 1) * 14;
      const startY = ((i * 197 + 73) % (DIAG - 80)) + 40;
      const length = 54 + (i % 4) * 14 + lengthBoost;
      const thickness = i % 3 === 0 ? 2.4 : 1.7;
      const duration = baseDuration + (i % 5) * 240;
      const delay = (i * 170) % baseDuration;
      const opacity = i % 3 === 0 ? 0.85 : 0.62;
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
  }, [baseDuration, lengthBoost]);

  return (
    <View style={styles.root} pointerEvents="none">
      <View
        style={[
          styles.flowField,
          {
            width: DIAG,
            height: DIAG,
            left: (SCREEN_W - DIAG) / 2,
            top: (SCREEN_H - DIAG) / 2,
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
  particle: {
    position: 'absolute',
    top: 0,
  },
});
