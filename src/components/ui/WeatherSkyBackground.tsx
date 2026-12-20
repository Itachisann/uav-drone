import React, { useEffect, useMemo } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

type SkyKind = 'clear' | 'partlyCloudy' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm';

function classifyWmo(code: number | null): SkyKind {
  if (code == null || code === 0) return 'clear';
  if (code === 1 || code === 2) return 'partlyCloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'cloudy';
}

function getSkyGradient(kind: SkyKind, isDay: boolean): readonly [string, string, string] {
  if (!isDay) {
    switch (kind) {
      case 'clear':
        return ['#060B18', '#0F1C3A', '#1B2E59'];
      case 'partlyCloudy':
        return ['#0A101E', '#17233B', '#24344F'];
      case 'storm':
        return ['#090B14', '#161A2C', '#22263C'];
      case 'rain':
        return ['#0B131E', '#182636', '#223347'];
      case 'snow':
        return ['#111B29', '#223145', '#31455C'];
      case 'fog':
        return ['#161D24', '#26303A', '#34404C'];
      default:
        return ['#0C1320', '#1B2638', '#27354A'];
    }
  }

  switch (kind) {
    case 'clear':
      return ['#1456A8', '#2E7FD3', '#5FA8EB'];
    case 'partlyCloudy':
      return ['#225994', '#467BB0', '#709CC7'];
    case 'cloudy':
      return ['#2F4258', '#4A5E75', '#64798F'];
    case 'fog':
      return ['#44525E', '#5E6D7A', '#798894'];
    case 'rain':
      return ['#1E2E3F', '#324559', '#43586E'];
    case 'snow':
      return ['#354A61', '#536A82', '#738BA3'];
    case 'storm':
      return ['#14192B', '#252C42', '#333A52'];
  }
}

interface DropSpec {
  id: number;
  x: number;
  length: number;
  duration: number;
  delay: number;
  opacity: number;
}

function RainDrop({ spec }: { spec: DropSpec }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      spec.delay,
      withRepeat(
        withTiming(1, { duration: spec.duration, easing: Easing.linear }),
        -1,
        false
      )
    );
  }, [progress, spec.delay, spec.duration]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -40 + progress.value * (SCREEN_H + 80) },
      { translateX: progress.value * -28 },
      { rotate: '8deg' },
    ],
  }));

  return (
    <Animated.View
      style={[
        styles.rainDrop,
        {
          left: spec.x,
          height: spec.length,
          opacity: spec.opacity,
        },
        animStyle,
      ]}
    />
  );
}

function SnowFlake({ spec }: { spec: DropSpec }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      spec.delay,
      withRepeat(
        withTiming(1, { duration: spec.duration, easing: Easing.linear }),
        -1,
        false
      )
    );
  }, [progress, spec.delay, spec.duration]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -20 + progress.value * (SCREEN_H + 40) },
      { translateX: Math.sin(progress.value * Math.PI * 4) * 14 },
    ],
  }));

  return (
    <Animated.View
      style={[
        styles.snowFlake,
        {
          left: spec.x,
          width: spec.length,
          height: spec.length,
          borderRadius: spec.length / 2,
          opacity: spec.opacity,
        },
        animStyle,
      ]}
    />
  );
}

function TwinklingStar({
  x,
  y,
  size,
  delay,
}: {
  x: number;
  y: number;
  size: number;
  delay: number;
}) {
  const opacity = useSharedValue(0.25);

  useEffect(() => {
    opacity.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(0.9, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
          withTiming(0.2, { duration: 1800, easing: Easing.inOut(Easing.ease) })
        ),
        -1,
        true
      )
    );
  }, [opacity, delay]);

  const animStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View
      style={[
        styles.star,
        { left: x, top: y, width: size, height: size, borderRadius: size / 2 },
        animStyle,
      ]}
    />
  );
}

function LightningFlash() {
  const opacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = withRepeat(
      withSequence(
        withDelay(4500, withTiming(0.28, { duration: 70 })),
        withTiming(0, { duration: 140 }),
        withTiming(0.18, { duration: 60 }),
        withTiming(0, { duration: 250 })
      ),
      -1,
      false
    );
  }, [opacity]);

  const animStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return <Animated.View style={[StyleSheet.absoluteFill, styles.flash, animStyle]} />;
}

interface WeatherSkyBackgroundProps {
  weatherCode: number | null;
  isDay: boolean;
}

export function WeatherSkyBackground({
  weatherCode,
  isDay,
}: WeatherSkyBackgroundProps) {
  const kind = classifyWmo(weatherCode);
  const colors = getSkyGradient(kind, isDay);

  const rainDrops = useMemo<DropSpec[]>(() => {
    if (kind !== 'rain' && kind !== 'storm') return [];
    const count = kind === 'storm' ? 34 : 24;
    return Array.from({ length: count }, (_, i) => ({
      id: i,
      x: ((i * 47 + 19) % 100) * (SCREEN_W / 100),
      length: 14 + (i % 4) * 5,
      duration: 620 + (i % 5) * 110,
      delay: (i * 95) % 900,
      opacity: 0.22 + (i % 3) * 0.1,
    }));
  }, [kind]);

  const snowFlakes = useMemo<DropSpec[]>(() => {
    if (kind !== 'snow') return [];
    return Array.from({ length: 24 }, (_, i) => ({
      id: i,
      x: ((i * 37 + 11) % 100) * (SCREEN_W / 100),
      length: 3 + (i % 3) * 1.5,
      duration: 3800 + (i % 5) * 700,
      delay: (i * 210) % 2400,
      opacity: 0.4 + (i % 3) * 0.15,
    }));
  }, [kind]);

  const stars = useMemo(() => {
    if (isDay || (kind !== 'clear' && kind !== 'partlyCloudy')) return [];
    return Array.from({ length: 26 }, (_, i) => ({
      id: i,
      x: ((i * 53 + 7) % 100) * (SCREEN_W / 100),
      y: ((i * 29 + 5) % 45) * (SCREEN_H / 100),
      size: i % 4 === 0 ? 2.5 : 1.6,
      delay: (i * 180) % 2200,
    }));
  }, [isDay, kind]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={colors}
        start={{ x: 0.2, y: 0 }}
        end={{ x: 0.8, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Subtle sun glow in clear/partly cloudy daytime */}
      {isDay && (kind === 'clear' || kind === 'partlyCloudy') && (
        <View style={styles.sunGlow} />
      )}

      {stars.map((s) => (
        <TwinklingStar key={s.id} x={s.x} y={s.y} size={s.size} delay={s.delay} />
      ))}

      {rainDrops.map((spec) => (
        <RainDrop key={spec.id} spec={spec} />
      ))}

      {snowFlakes.map((spec) => (
        <SnowFlake key={spec.id} spec={spec} />
      ))}

      {kind === 'storm' && <LightningFlash />}
    </View>
  );
}

const styles = StyleSheet.create({
  sunGlow: {
    position: 'absolute',
    top: -90,
    right: -60,
    width: 260,
    height: 260,
    borderRadius: 130,
    backgroundColor: 'rgba(255, 224, 130, 0.22)',
  },
  rainDrop: {
    position: 'absolute',
    top: 0,
    width: 1.5,
    borderRadius: 1,
    backgroundColor: 'rgba(210, 232, 255, 0.85)',
  },
  snowFlake: {
    position: 'absolute',
    top: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
  },
  star: {
    position: 'absolute',
    backgroundColor: '#FFFFFF',
  },
  flash: {
    backgroundColor: '#E8F1FF',
  },
});
