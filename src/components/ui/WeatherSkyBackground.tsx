import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  LinearGradient as SvgLinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from '@react-navigation/native';
import type { DailySun } from '@/domain';
import {
  getWeatherSkyMetalView,
  supportsWeatherCardEdge,
} from '../../../modules/wind-metal';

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
        return ['#050914', '#0D1936', '#182C54'];
      case 'partlyCloudy':
        return ['#080E1B', '#142038', '#22324E'];
      case 'storm':
        return ['#06080F', '#111626', '#1B2136'];
      case 'rain':
        return ['#09111D', '#142234', '#1F3147'];
      case 'snow':
        return ['#0E1724', '#1C2B3E', '#2A3E54'];
      case 'fog':
        return ['#141B22', '#232D38', '#323F4B'];
      default:
        return ['#0A111D', '#172233', '#233145'];
    }
  }

  switch (kind) {
    case 'clear':
      return ['#0E4387', '#1E61B0', '#3C81C9'];
    case 'partlyCloudy':
      return ['#18467A', '#2E5E91', '#4D7AA8'];
    case 'cloudy':
      return ['#243547', '#394D63', '#50667D'];
    case 'fog':
      return ['#35424D', '#4A5966', '#61717E'];
    case 'rain':
      return ['#162333', '#25374C', '#344960'];
    case 'snow':
      return ['#26384B', '#3E546B', '#587087'];
    case 'storm':
      return ['#0E1321', '#1B2236', '#282F47'];
  }
}

interface StreakSpec {
  id: number;
  x: number;
  width: number;
  length: number;
  duration: number;
  delay: number;
  opacity: number;
  driftX: number;
}

/**
 * Optical motion-blur rain streak: ultra-thin vertical gradient (0 -> bright -> 0)
 * matching real falling rain & Apple Weather's rain shader feel.
 */
function RainStreak({ spec, screenH }: { spec: StreakSpec; screenH: number }) {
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
      { translateY: -spec.length + progress.value * (screenH + spec.length * 2) },
      { translateX: progress.value * spec.driftX },
      { rotate: '9deg' },
    ],
  }));

  const gradId = `rs-${spec.id}`;

  return (
    <Animated.View
      style={[
        styles.absTop,
        { left: spec.x, opacity: spec.opacity },
        animStyle,
      ]}
    >
      <Svg width={Math.ceil(spec.width + 1)} height={spec.length}>
        <Defs>
          <SvgLinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#D6EAFF" stopOpacity="0" />
            <Stop offset="0.35" stopColor="#D6EAFF" stopOpacity="0.45" />
            <Stop offset="0.82" stopColor="#FFFFFF" stopOpacity="0.92" />
            <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </SvgLinearGradient>
        </Defs>
        <Rect
          x={0}
          y={0}
          width={spec.width}
          height={spec.length}
          rx={spec.width / 2}
          fill={`url(#${gradId})`}
        />
      </Svg>
    </Animated.View>
  );
}

/** Subtle rain splash / mist shimmer that pulses softly */
function RainSplash({ x, y, delay }: { x: number; y: number; delay: number }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 420, easing: Easing.out(Easing.quad) }),
          withTiming(0, { duration: 10 }),
          withDelay(1400, withTiming(0, { duration: 10 }))
        ),
        -1,
        false
      )
    );
  }, [progress, delay]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: (1 - progress.value) * 0.42,
    transform: [{ scale: 0.4 + progress.value * 1.4 }],
  }));

  return (
    <Animated.View style={[styles.splashRing, { left: x, top: y }, animStyle]} />
  );
}

/** Soft optical snowflake with radial blur */
function SoftSnowFlake({ spec, screenH }: { spec: StreakSpec; screenH: number }) {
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
      { translateY: -20 + progress.value * (screenH + 40) },
      { translateX: Math.sin(progress.value * Math.PI * 4 + spec.id) * spec.driftX },
    ],
  }));

  const gradId = `sn-${spec.id}`;
  const size = Math.ceil(spec.width * 2);

  return (
    <Animated.View
      style={[styles.absTop, { left: spec.x, opacity: spec.opacity }, animStyle]}
    >
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={gradId} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
            <Stop offset="0.55" stopColor="#E6F2FF" stopOpacity="0.55" />
            <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${gradId})`} />
      </Svg>
    </Animated.View>
  );
}

/** Soft volumetric SVG radial-gradient cloud layer (no hard edges!) */
function VolumetricCloud({
  id,
  top,
  width,
  height,
  duration,
  startOffset,
  opacity,
  screenW,
}: {
  id: string;
  top: number;
  width: number;
  height: number;
  duration: number;
  startOffset: number;
  opacity: number;
  screenW: number;
}) {
  const x = useSharedValue(-width + startOffset);

  useEffect(() => {
    x.value = withRepeat(
      withTiming(screenW + width * 0.25, { duration, easing: Easing.linear }),
      -1,
      false
    );
  }, [x, duration, width, screenW]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
  }));

  return (
    <Animated.View style={[styles.absTop, { top, opacity }, animStyle]}>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0" stopColor="#D8E6F5" stopOpacity="0.55" />
            <Stop offset="0.5" stopColor="#B8CCE0" stopOpacity="0.24" />
            <Stop offset="1" stopColor="#B8CCE0" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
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
  const opacity = useSharedValue(0.2);

  useEffect(() => {
    opacity.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(0.95, { duration: 1900, easing: Easing.inOut(Easing.ease) }),
          withTiming(0.18, { duration: 1900, easing: Easing.inOut(Easing.ease) })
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
        withDelay(4800, withTiming(0.32, { duration: 60 })),
        withTiming(0.05, { duration: 110 }),
        withTiming(0.22, { duration: 55 }),
        withTiming(0, { duration: 300 })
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
  precipitationMm?: number | null;
  windSpeedKmh?: number | null;
  windGustKmh?: number | null;
  windDirectionDeg?: number | null;
  epochMs?: number;
  sun?: DailySun | null;
}

/**
 * Converts meteorological wind (speed, gusts, direction FROM in degrees) into
 * normalized lateral screen push `windX` [-1..1] and `gustFactor` [0..1].
 * Meteorological 90° (East) blows left (-x); 270° (West) blows right (+x).
 */
function computeWindVector(
  speedKmh?: number | null,
  gustKmh?: number | null,
  directionDeg?: number | null
): { windX: number; gustFactor: number } {
  const speed = speedKmh != null && Number.isFinite(speedKmh) ? Math.max(0, speedKmh) : 0;
  const gust =
    gustKmh != null && Number.isFinite(gustKmh) ? Math.max(speed, gustKmh) : speed;
  const strength = Math.min(1, (speed * 0.65 + gust * 0.35) / 52);
  const gustFactor = Math.max(0, Math.min(1, (gust - speed) / 28));

  if (strength < 0.02) {
    return { windX: 0, gustFactor: 0 };
  }

  let lateral = -0.35; // gentle default right-to-left breeze if direction missing
  if (directionDeg != null && Number.isFinite(directionDeg)) {
    const rad = (directionDeg * Math.PI) / 180;
    lateral = -Math.sin(rad);
    if (Math.abs(lateral) < 0.18 && strength > 0.15) {
      lateral = Math.cos(rad) >= 0 ? -0.18 : 0.18;
    }
  }

  return {
    windX: Math.max(-1, Math.min(1, lateral * strength)),
    gustFactor,
  };
}

/**
 * Maps real precipitation rate (mm/h) and WMO code to a normalized [0.06 .. 1.0]
 * intensity factor driving particle density, velocity, scale, and droplet rate.
 */
function computePrecipIntensity(
  kind: SkyKind,
  weatherCode: number | null,
  precipitationMm?: number | null
): number {
  if (kind !== 'rain' && kind !== 'snow' && kind !== 'storm') return 0.5;

  // WMO baseline fallback when mm/h is unavailable or 0 during active precip code
  let wmoBase = 0.45;
  switch (weatherCode) {
    case 51: // light drizzle
    case 56: // light freezing drizzle
      wmoBase = 0.12;
      break;
    case 61: // slight rain
    case 66: // light freezing rain
    case 71: // slight snow
    case 77: // snow grains
    case 80: // slight rain showers
    case 85: // slight snow showers
      wmoBase = 0.20;
      break;
    case 53: // moderate drizzle
    case 63: // moderate rain
    case 73: // moderate snow
    case 81: // moderate rain showers
      wmoBase = 0.54;
      break;
    case 55: // dense drizzle
    case 57: // dense freezing drizzle
    case 65: // heavy rain
    case 67: // heavy freezing rain
    case 75: // heavy snow
    case 82: // violent rain showers
    case 86: // heavy snow showers
      wmoBase = 0.88;
      break;
    case 95: // thunderstorm
      wmoBase = 0.82;
      break;
    case 96: // thunderstorm w/ slight hail
    case 99: // thunderstorm w/ heavy hail
      wmoBase = 1.0;
      break;
  }

  if (precipitationMm != null && Number.isFinite(precipitationMm) && precipitationMm > 0) {
    if (kind === 'snow') {
      // Snow water equivalent: 0.1 mm/h = very light flurries, 1.5 = moderate, 4.0+ = heavy
      const norm = Math.min(1, Math.pow(precipitationMm / 4.0, 0.66));
      return Math.max(0.06, Math.min(1, 0.06 + 0.94 * norm));
    }
    // Rain / storm: 0.1 mm/h = sparse drizzle, 2.0 = moderate, 9.0+ = torrential downpour
    const norm = Math.min(1, Math.pow(precipitationMm / 9.0, 0.66));
    const stormFloor = kind === 'storm' ? 0.52 : 0.06;
    return Math.max(stormFloor, Math.min(1, 0.06 + 0.94 * norm));
  }

  return wmoBase;
}

function computeSolarBlend(
  isDay: boolean,
  epochMs?: number,
  sun?: DailySun | null
): { dayAmount: number; twilightAmount: number } {
  if (epochMs == null || !sun) {
    return { dayAmount: isDay ? 1 : 0, twilightAmount: 0 };
  }
  const RAMP_MS = 45 * 60_000;
  const TWILIGHT_MS = 55 * 60_000;

  let dayAmount: number;
  if (epochMs <= sun.sunrise - RAMP_MS || epochMs >= sun.sunset + RAMP_MS) {
    dayAmount = 0;
  } else if (epochMs >= sun.sunrise + RAMP_MS && epochMs <= sun.sunset - RAMP_MS) {
    dayAmount = 1;
  } else if (epochMs < sun.sunrise + RAMP_MS) {
    dayAmount = (epochMs - (sun.sunrise - RAMP_MS)) / (2 * RAMP_MS);
  } else {
    dayAmount = ((sun.sunset + RAMP_MS) - epochMs) / (2 * RAMP_MS);
  }
  dayAmount = Math.max(0, Math.min(1, dayAmount));

  const distRise = Math.abs(epochMs - sun.sunrise);
  const distSet = Math.abs(epochMs - sun.sunset);
  const nearest = Math.min(distRise, distSet);
  const twilightAmount =
    nearest < TWILIGHT_MS ? Math.cos((nearest / TWILIGHT_MS) * (Math.PI / 2)) * 0.72 : 0;

  return { dayAmount, twilightAmount };
}

const SYNODIC_MONTH_MS = 29.530588853 * 86_400_000;
const REF_NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14, 0);

/**
 * Returns astronomical lunar phase in [0, 1):
 * 0.0 = New Moon, 0.25 = First Quarter, 0.50 = Full Moon, 0.75 = Last Quarter.
 */
function computeMoonPhase(epochMs?: number): number {
  const ms = epochMs != null && Number.isFinite(epochMs) ? epochMs : Date.now();
  const cycles = (ms - REF_NEW_MOON_MS) / SYNODIC_MONTH_MS;
  return ((cycles % 1) + 1) % 1;
}

const NativeWeatherSkyMetal = getWeatherSkyMetalView();
const HAS_NATIVE_CARD_EDGE = supportsWeatherCardEdge();

export interface WeatherVisualState {
  kind: SkyKind;
  intensity: number;
  windX: number;
  gustFactor: number;
  paused: boolean;
}

const WeatherVisualContext = createContext<WeatherVisualState | null>(null);

export function useWeatherVisual(): WeatherVisualState | null {
  return useContext(WeatherVisualContext);
}

export const WeatherVisualProvider = React.memo(function WeatherVisualProvider({
  weatherCode,
  precipitationMm,
  windSpeedKmh,
  windGustKmh,
  windDirectionDeg,
  children,
}: {
  weatherCode: number | null;
  precipitationMm?: number | null;
  windSpeedKmh?: number | null;
  windGustKmh?: number | null;
  windDirectionDeg?: number | null;
  children: React.ReactNode;
}) {
  const isFocused = useIsFocused();
  const value = useMemo<WeatherVisualState>(() => {
    const kind = classifyWmo(weatherCode);
    const intensity = computePrecipIntensity(kind, weatherCode, precipitationMm);
    const { windX, gustFactor } = computeWindVector(windSpeedKmh, windGustKmh, windDirectionDeg);
    return { kind, intensity, windX, gustFactor, paused: !isFocused };
  }, [weatherCode, precipitationMm, windSpeedKmh, windGustKmh, windDirectionDeg, isFocused]);

  return (
    <WeatherVisualContext.Provider value={value}>
      {children}
    </WeatherVisualContext.Provider>
  );
});

export const WeatherSkyBackground = React.memo(function WeatherSkyBackground(
  props: WeatherSkyBackgroundProps
) {
  const isFocused = useIsFocused();
  if (NativeWeatherSkyMetal) {
    const kind = classifyWmo(props.weatherCode);
    const { dayAmount, twilightAmount } = computeSolarBlend(
      props.isDay,
      props.epochMs,
      props.sun
    );
    const moonPhase = computeMoonPhase(props.epochMs);
    const intensity = computePrecipIntensity(kind, props.weatherCode, props.precipitationMm);
    const { windX, gustFactor } = computeWindVector(
      props.windSpeedKmh,
      props.windGustKmh,
      props.windDirectionDeg
    );
    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <NativeWeatherSkyMetal
          style={StyleSheet.absoluteFill}
          kind={kind}
          dayAmount={dayAmount}
          twilightAmount={twilightAmount}
          moonPhase={moonPhase}
          intensity={intensity}
          windX={windX}
          gustFactor={gustFactor}
          paused={!isFocused}
        />
      </View>
    );
  }
  return <WeatherSkyBackgroundFallback {...props} />;
});

/**
 * Native CoreAnimation card-edge weather overlay (pointerEvents="none", 60fps synchronized).
 * Renders coalescing rain drops, organic Bezier border menisci, sliding drops & cascade drips
 * (rain/storm) or soft snow accumulation & clumps (snow) on GlassCard & StatusHero borders.
 */
export const WeatherCardEdge = React.memo(function WeatherCardEdge({
  kind,
  intensity,
  windX,
  gustFactor,
  paused,
}: WeatherVisualState) {
  if (!NativeWeatherSkyMetal || !HAS_NATIVE_CARD_EDGE) return null;
  if (kind !== 'rain' && kind !== 'storm' && kind !== 'snow') return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.cardEdgeOverlay]} pointerEvents="none">
      <NativeWeatherSkyMetal
        style={StyleSheet.absoluteFill}
        kind={kind}
        dayAmount={0}
        twilightAmount={0}
        intensity={intensity}
        windX={windX}
        gustFactor={gustFactor}
        cardEdge
        paused={paused}
      />
    </View>
  );
});

const WeatherSkyBackgroundFallback = React.memo(function WeatherSkyBackgroundFallback({
  weatherCode,
  isDay,
  epochMs,
  sun,
}: WeatherSkyBackgroundProps) {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const kind = classifyWmo(weatherCode);
  const nightColors = getSkyGradient(kind, false);
  const dayColors = getSkyGradient(kind, true);

  const { dayAmount, twilightAmount } = computeSolarBlend(isDay, epochMs, sun);
  const dayOpacitySV = useSharedValue(dayAmount);
  const twilightOpacitySV = useSharedValue(twilightAmount);

  useEffect(() => {
    dayOpacitySV.set(
      withTiming(dayAmount, { duration: 240, easing: Easing.out(Easing.quad) })
    );
    twilightOpacitySV.set(
      withTiming(twilightAmount, { duration: 240, easing: Easing.out(Easing.quad) })
    );
  }, [dayAmount, twilightAmount, dayOpacitySV, twilightOpacitySV]);

  const dayLayerStyle = useAnimatedStyle(() => ({
    opacity: dayOpacitySV.get(),
  }));

  const twilightLayerStyle = useAnimatedStyle(() => ({
    opacity: twilightOpacitySV.get(),
  }));

  const starsLayerStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - dayOpacitySV.get() * 1.4),
  }));

  // 3 parallax depth planes of ultra-thin motion-blurred rain streaks
  const rainStreaks = useMemo<StreakSpec[]>(() => {
    if (kind !== 'rain' && kind !== 'storm') return [];
    const count = kind === 'storm' ? 60 : 48;
    return Array.from({ length: count }, (_, i) => {
      const plane = i % 3; // 0 = far, 1 = mid, 2 = near
      return {
        id: i,
        x: ((i * 37 + 13) % 104) * (screenW / 100) - 10,
        width: plane === 2 ? 1.5 : plane === 1 ? 1.1 : 0.8,
        length: plane === 2 ? 78 : plane === 1 ? 52 : 34,
        duration: plane === 2 ? 460 + (i % 4) * 55 : plane === 1 ? 660 + (i % 4) * 70 : 920 + (i % 5) * 85,
        delay: (i * 83) % 950,
        opacity: plane === 2 ? 0.65 : plane === 1 ? 0.42 : 0.24,
        driftX: plane === 2 ? -52 : plane === 1 ? -34 : -20,
      };
    });
  }, [kind, screenW]);

  const splashes = useMemo(() => {
    if (kind !== 'rain' && kind !== 'storm') return [];
    return Array.from({ length: 10 }, (_, i) => ({
      id: i,
      x: ((i * 61 + 15) % 92) * (screenW / 100),
      y: ((i * 29 + 18) % 75) * (screenH / 100),
      delay: (i * 310) % 1800,
    }));
  }, [kind, screenW, screenH]);

  const snowFlakes = useMemo<StreakSpec[]>(() => {
    if (kind !== 'snow') return [];
    return Array.from({ length: 38 }, (_, i) => {
      const plane = i % 3;
      return {
        id: i,
        x: ((i * 41 + 9) % 100) * (screenW / 100),
        width: plane === 2 ? 4.5 : plane === 1 ? 3 : 2,
        length: 0,
        duration: plane === 2 ? 3200 + (i % 4) * 400 : plane === 1 ? 4800 + (i % 4) * 500 : 6600 + (i % 4) * 600,
        delay: (i * 190) % 3200,
        opacity: plane === 2 ? 0.82 : plane === 1 ? 0.55 : 0.34,
        driftX: plane === 2 ? 22 : plane === 1 ? 14 : 9,
      };
    });
  }, [kind, screenW]);

  const stars = useMemo(() => {
    if (kind !== 'clear' && kind !== 'partlyCloudy') return [];
    return Array.from({ length: 38 }, (_, i) => ({
      id: i,
      x: ((i * 53 + 7) % 98) * (screenW / 100),
      y: ((i * 29 + 4) % 48) * (screenH / 100),
      size: i % 5 === 0 ? 2.4 : i % 2 === 0 ? 1.6 : 1.1,
      delay: (i * 170) % 2400,
    }));
  }, [kind, screenW, screenH]);

  const showClouds =
    kind === 'partlyCloudy' ||
    kind === 'cloudy' ||
    kind === 'rain' ||
    kind === 'storm' ||
    kind === 'fog';

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* Night sky base */}
      <LinearGradient
        colors={nightColors}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.85, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Smoothly crossfading Day sky */}
      <Animated.View style={[StyleSheet.absoluteFill, dayLayerStyle]}>
        <LinearGradient
          colors={dayColors}
          start={{ x: 0.15, y: 0 }}
          end={{ x: 0.85, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* Gradual sunrise / sunset golden-hour glow */}
      <Animated.View style={[StyleSheet.absoluteFill, twilightLayerStyle]}>
        <LinearGradient
          colors={[
            'rgba(26, 34, 72, 0.22)',
            'rgba(176, 78, 72, 0.52)',
            'rgba(240, 146, 70, 0.62)',
          ]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* Soft optical sun / moon radial halo */}
      {(kind === 'clear' || kind === 'partlyCloudy') && (
        <View style={styles.haloWrap}>
          <Svg width={320} height={320}>
            <Defs>
              <RadialGradient id="celestial-halo" cx="50%" cy="50%" r="50%">
                <Stop
                  offset="0"
                  stopColor={isDay ? '#FFF4C2' : '#DCE8FF'}
                  stopOpacity={isDay ? '0.45' : '0.24'}
                />
                <Stop
                  offset="0.45"
                  stopColor={isDay ? '#FFE08A' : '#8EB2E6'}
                  stopOpacity={isDay ? '0.18' : '0.09'}
                />
                <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Circle cx={160} cy={160} r={160} fill="url(#celestial-halo)" />
          </Svg>
        </View>
      )}

      {stars.length > 0 && (
        <Animated.View style={[StyleSheet.absoluteFill, starsLayerStyle]}>
          {stars.map((s) => (
            <TwinklingStar key={s.id} x={s.x} y={s.y} size={s.size} delay={s.delay} />
          ))}
        </Animated.View>
      )}

      {/* Night Moon disc with maria & atmospheric glow */}
      {(kind === 'clear' || kind === 'partlyCloudy' || kind === 'cloudy') && (
        <Animated.View
          style={[
            styles.moonWrap,
            {
              opacity:
                kind === 'clear' ? 0.96 : kind === 'partlyCloudy' ? 0.72 : 0.28,
            },
            starsLayerStyle,
          ]}
        >
          <Svg width={132} height={132}>
            <Defs>
              <RadialGradient id="moon-corona" cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor="#D8E8FF" stopOpacity="0.42" />
                <Stop offset="0.48" stopColor="#9EC0F0" stopOpacity="0.16" />
                <Stop offset="1" stopColor="#9EC0F0" stopOpacity="0" />
              </RadialGradient>
              <RadialGradient id="moon-disc" cx="38%" cy="34%" r="68%">
                <Stop offset="0" stopColor="#FBFAF4" stopOpacity="1" />
                <Stop offset="0.65" stopColor="#E1E6EE" stopOpacity="1" />
                <Stop offset="1" stopColor="#AEB9C9" stopOpacity="1" />
              </RadialGradient>
            </Defs>
            <Circle cx={66} cy={66} r={66} fill="url(#moon-corona)" />
            <Circle cx={66} cy={66} r={30} fill="url(#moon-disc)" />
            <Circle cx={58} cy={58} r={7.5} fill="rgba(104, 116, 134, 0.28)" />
            <Circle cx={74} cy={61} r={6.0} fill="rgba(96, 108, 126, 0.26)" />
            <Circle cx={71} cy={72} r={8.0} fill="rgba(92, 104, 122, 0.24)" />
            <Circle cx={55} cy={71} r={4.5} fill="rgba(108, 120, 138, 0.22)" />
            <Circle cx={64} cy={80} r={3.2} fill="rgba(120, 132, 148, 0.20)" />
          </Svg>
        </Animated.View>
      )}

      {showClouds && (
        <>
          <VolumetricCloud
            id="cloud-a"
            top={-20}
            width={360}
            height={170}
            duration={44000}
            startOffset={80}
            opacity={kind === 'rain' || kind === 'storm' ? 0.34 : 0.45}
            screenW={screenW}
          />
          <VolumetricCloud
            id="cloud-b"
            top={60}
            width={420}
            height={190}
            duration={62000}
            startOffset={220}
            opacity={kind === 'rain' || kind === 'storm' ? 0.28 : 0.35}
            screenW={screenW}
          />
        </>
      )}

      {rainStreaks.map((spec) => (
        <RainStreak key={spec.id} spec={spec} screenH={screenH} />
      ))}

      {splashes.map((sp) => (
        <RainSplash key={sp.id} x={sp.x} y={sp.y} delay={sp.delay} />
      ))}

      {snowFlakes.map((spec) => (
        <SoftSnowFlake key={spec.id} spec={spec} screenH={screenH} />
      ))}

      {kind === 'storm' && <LightningFlash />}
    </View>
  );
});

const styles = StyleSheet.create({
  absTop: {
    position: 'absolute',
    top: 0,
  },
  haloWrap: {
    position: 'absolute',
    top: -110,
    right: -90,
  },
  moonWrap: {
    position: 'absolute',
    top: 42,
    right: 12,
  },
  splashRing: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 0.8,
    borderColor: 'rgba(215, 236, 255, 0.75)',
  },
  star: {
    position: 'absolute',
    backgroundColor: '#FFFFFF',
  },
  flash: {
    backgroundColor: '#E8F2FF',
  },
  cardEdgeOverlay: {
    overflow: 'visible',
  },
});
