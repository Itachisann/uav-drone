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
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';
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
        return ['#080B14', '#151A2E', '#212740'];
      case 'rain':
        return ['#0C1624', '#182A3F', '#243C54'];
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
      return ['#1D2E42', '#31465E', '#455D76'];
    case 'snow':
      return ['#354A61', '#536A82', '#738BA3'];
    case 'storm':
      return ['#14192B', '#252C42', '#333A52'];
  }
}

interface DropSpec {
  id: number;
  x: number;
  width: number;
  height: number;
  duration: number;
  delay: number;
  opacity: number;
  driftX: number;
}

/** Realistic tapered teardrop raindrop with glossy head & transparent tail */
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
      { translateY: -50 + progress.value * (SCREEN_H + 100) },
      { translateX: progress.value * spec.driftX },
      { rotate: '7deg' },
    ],
  }));

  const gradId = `drop-${spec.id}`;

  return (
    <Animated.View
      style={[
        styles.particleWrap,
        { left: spec.x, opacity: spec.opacity },
        animStyle,
      ]}
    >
      <Svg width={spec.width} height={spec.height} viewBox="0 0 10 36">
        <Defs>
          <SvgGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#D8ECFF" stopOpacity="0" />
            <Stop offset="0.65" stopColor="#D8ECFF" stopOpacity="0.65" />
            <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0.98" />
          </SvgGradient>
        </Defs>
        {/* Teardrop silhouette: narrow tail at top, rounded droplet head at bottom */}
        <Path
          d="M5 0 C5.6 12, 8.8 26, 8.8 31 A3.8 3.8 0 0 1 1.2 31 C1.2 26, 4.4 12, 5 0 Z"
          fill={`url(#${gradId})`}
        />
      </Svg>
    </Animated.View>
  );
}

function DriftingCloud({
  top,
  size,
  duration,
  opacity,
}: {
  top: number;
  size: number;
  duration: number;
  opacity: number;
}) {
  const x = useSharedValue(-size);

  useEffect(() => {
    x.value = withRepeat(
      withTiming(SCREEN_W + size * 0.4, { duration, easing: Easing.linear }),
      -1,
      false
    );
  }, [x, duration, size]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
  }));

  return (
    <Animated.View
      style={[
        styles.cloudBlob,
        {
          top,
          width: size,
          height: size * 0.48,
          borderRadius: size * 0.24,
          opacity,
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
      { translateX: Math.sin(progress.value * Math.PI * 4) * 16 },
    ],
  }));

  return (
    <Animated.View
      style={[
        styles.snowFlake,
        {
          left: spec.x,
          width: spec.width,
          height: spec.width,
          borderRadius: spec.width / 2,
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
          withTiming(0.92, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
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

  // Two parallax layers of realistic teardrop raindrops (foreground large + background fine)
  const rainDrops = useMemo<DropSpec[]>(() => {
    if (kind !== 'rain' && kind !== 'storm') return [];
    const count = kind === 'storm' ? 32 : 24;
    return Array.from({ length: count }, (_, i) => {
      const foreground = i % 3 === 0;
      return {
        id: i,
        x: ((i * 43 + 17) % 100) * (SCREEN_W / 100),
        width: foreground ? 6.5 : 3.5,
        height: foreground ? 26 : 16,
        duration: foreground ? 650 + (i % 4) * 90 : 980 + (i % 5) * 110,
        delay: (i * 115) % 1100,
        opacity: foreground ? 0.62 : 0.32,
        driftX: foreground ? -34 : -18,
      };
    });
  }, [kind]);

  const snowFlakes = useMemo<DropSpec[]>(() => {
    if (kind !== 'snow') return [];
    return Array.from({ length: 24 }, (_, i) => ({
      id: i,
      x: ((i * 37 + 11) % 100) * (SCREEN_W / 100),
      width: 3.5 + (i % 3) * 1.6,
      height: 3.5 + (i % 3) * 1.6,
      duration: 3800 + (i % 5) * 700,
      delay: (i * 210) % 2400,
      opacity: 0.45 + (i % 3) * 0.15,
      driftX: 0,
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

  const showClouds =
    kind === 'partlyCloudy' ||
    kind === 'cloudy' ||
    kind === 'rain' ||
    kind === 'storm' ||
    kind === 'fog';

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={colors}
        start={{ x: 0.2, y: 0 }}
        end={{ x: 0.8, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {isDay && (kind === 'clear' || kind === 'partlyCloudy') && (
        <View style={styles.sunGlow} />
      )}

      {showClouds && (
        <>
          <DriftingCloud top={36} size={260} duration={36000} opacity={0.14} />
          <DriftingCloud top={120} size={320} duration={48000} opacity={0.1} />
        </>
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
  cloudBlob: {
    position: 'absolute',
    backgroundColor: 'rgba(220, 235, 255, 0.5)',
  },
  particleWrap: {
    position: 'absolute',
    top: 0,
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
