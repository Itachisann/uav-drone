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
import type { SpatialWindSector } from '@/hooks/useSpatialWindField';

interface WindMapOverlayProps {
  /** Fallback meteorological direction wind blows FROM (degrees, 0 = N, 90 = E) */
  windFromDeg: number;
  /** Fallback wind speed in km/h */
  windSpeedKmh: number;
  /** Optional explicit color override when single-sector fallback is used */
  color?: string;
  /** Optional 5-sector spatial wind field covering the entire green RF circle */
  sectors?: readonly SpatialWindSector[];
  /** Exact screen-space X center of the active flight spot (px) */
  centerX: number;
  /** Exact screen-space Y center of the active flight spot (px) */
  centerY: number;
  /** Exact screen-space diameter matching the green RF circle (px) */
  diameterPx: number;
}

// Pure wind-speed color ramp (km/h): green (<=15) -> yellow (25) -> orange (35) -> red (45+)
const WIND_COLOR_STOPS: readonly {
  kmh: number;
  rgb: readonly [number, number, number];
}[] = [
  { kmh: 0, rgb: [48, 209, 88] },
  { kmh: 15, rgb: [48, 209, 88] },
  { kmh: 25, rgb: [255, 214, 10] },
  { kmh: 35, rgb: [255, 159, 10] },
  { kmh: 46, rgb: [255, 69, 58] },
];

export function windSpeedToColor(windSpeedKmh: number): string {
  const speed = Math.max(0, windSpeedKmh);
  for (let i = 0; i < WIND_COLOR_STOPS.length - 1; i++) {
    const a = WIND_COLOR_STOPS[i];
    const b = WIND_COLOR_STOPS[i + 1];
    if (speed <= b.kmh) {
      const local = (speed - a.kmh) / Math.max(0.0001, b.kmh - a.kmh);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * local);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * local);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * local);
      return `rgb(${r},${g},${bl})`;
    }
  }
  const last = WIND_COLOR_STOPS[WIND_COLOR_STOPS.length - 1].rgb;
  return `rgb(${last[0]},${last[1]},${last[2]})`;
}

interface NeedleSpec {
  id: string;
  laneFrac: number;
  startFrac: number;
  length: number;
  thickness: number;
  durationFactor: number;
  delayFrac: number;
  opacity: number;
}

// Fixed base canvas size (360×360); scaled smoothly via Reanimated transform so particles NEVER restart!
const BASE_SIZE = 360;
const SECTOR_CELL_SIZE = 180;
const SECTOR_NEEDLES_COUNT = 8;

const SECTOR_NEEDLES: readonly NeedleSpec[] = Array.from(
  { length: SECTOR_NEEDLES_COUNT },
  (_, i) => ({
    id: `n-${i}`,
    laneFrac: 0.1 + ((i + 0.5) / SECTOR_NEEDLES_COUNT) * 0.8,
    startFrac: 0.35 + ((i * 0.61803398875) % 0.55),
    length: 34 + (i % 3) * 8,
    thickness: i % 3 === 0 ? 3.2 : 2.4,
    durationFactor: 0.86 + (i % 4) * 0.1,
    delayFrac: (i * 0.197) % 1,
    opacity: i % 3 === 0 ? 0.96 : 0.78,
  })
);

function speedToDurationMs(windSpeedKmh: number): number {
  const clamped = Math.max(2, Math.min(60, windSpeedKmh));
  return Math.round(4400 / (1 + Math.pow(clamped / 14, 1.25)) / 50) * 50;
}

const WindStreakParticle = React.memo(function WindStreakParticle({
  spec,
  gradPrefix,
  color,
  baseDuration,
  lengthScale,
}: {
  spec: NeedleSpec;
  gradPrefix: string;
  color: string;
  baseDuration: number;
  lengthScale: number;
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

  const startY = spec.startFrac * SECTOR_CELL_SIZE;
  const travel = SECTOR_CELL_SIZE * 0.68;
  const streakLen = Math.round(spec.length * lengthScale);

  const animStyle = useAnimatedStyle(() => {
    const p = progress.get();
    const fade =
      p < 0.18 ? p / 0.18 : p > 0.78 ? (1 - p) / 0.22 : 1;
    return {
      opacity: fade * spec.opacity,
      transform: [{ translateY: startY - p * travel }],
    };
  });

  const gradId = `${gradPrefix}-${spec.id}`;

  return (
    <Animated.View
      style={[
        styles.particle,
        { left: spec.laneFrac * SECTOR_CELL_SIZE },
        animStyle,
      ]}
    >
      <Svg width={Math.ceil(spec.thickness + 2)} height={streakLen}>
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.65" />
            <Stop offset="0.16" stopColor={color} stopOpacity="1" />
            <Stop offset="0.68" stopColor={color} stopOpacity="0.55" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect
          x={1}
          y={0}
          width={spec.thickness}
          height={streakLen}
          rx={spec.thickness / 2}
          fill={`url(#${gradId})`}
        />
      </Svg>
    </Animated.View>
  );
});

const SectorWindCell = React.memo(function SectorWindCell({
  sector,
}: {
  sector: SpatialWindSector;
}) {
  const flowBearing = (((sector.directionDeg + 180) % 360) + 360) % 360;
  const baseDuration = speedToDurationMs(sector.speedKmh);
  const lengthScale = 0.72 + Math.min(0.65, Math.max(0, sector.speedKmh) / 55);
  const color = windSpeedToColor(sector.speedKmh);

  const bearingSV = useSharedValue(flowBearing);

  useEffect(() => {
    bearingSV.set(
      withTiming(flowBearing, {
        duration: 340,
        easing: Easing.out(Easing.cubic),
      })
    );
  }, [flowBearing, bearingSV]);

  const rotateStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${bearingSV.get()}deg` }],
  }));

  const cellLeft =
    BASE_SIZE / 2 + sector.offsetX * (BASE_SIZE / 2) - SECTOR_CELL_SIZE / 2;
  const cellTop =
    BASE_SIZE / 2 + sector.offsetY * (BASE_SIZE / 2) - SECTOR_CELL_SIZE / 2;

  return (
    <Animated.View
      style={[
        styles.sectorCell,
        { left: cellLeft, top: cellTop },
        rotateStyle,
      ]}
    >
      {SECTOR_NEEDLES.map((spec) => (
        <WindStreakParticle
          key={spec.id}
          spec={spec}
          gradPrefix={sector.id}
          color={color}
          baseDuration={baseDuration}
          lengthScale={lengthScale}
        />
      ))}
    </Animated.View>
  );
});

/**
 * Geographically anchored multi-sector animated wind field covering the ENTIRE green RF circle.
 * Uses exact MapKit screen projection (centerX, centerY, diameterPx) so it stays glued to the
 * pinned spot at every zoom level with ZERO drift, while each sector (Center, N, E, S, W)
 * reflects its own local wind direction, speed, and km/h color.
 */
export const WindMapOverlay = React.memo(function WindMapOverlay({
  windFromDeg,
  windSpeedKmh,
  sectors,
  centerX,
  centerY,
  diameterPx,
}: WindMapOverlayProps) {
  const resolvedSectors: readonly SpatialWindSector[] =
    sectors && sectors.length > 0
      ? sectors
      : [
          { id: 'center', label: 'Centro', offsetX: 0, offsetY: 0, speedKmh: windSpeedKmh, gustKmh: windSpeedKmh, directionDeg: windFromDeg },
          { id: 'north', label: 'Nord', offsetX: 0, offsetY: -0.52, speedKmh: windSpeedKmh, gustKmh: windSpeedKmh, directionDeg: windFromDeg },
          { id: 'east', label: 'Est', offsetX: 0.52, offsetY: 0, speedKmh: windSpeedKmh, gustKmh: windSpeedKmh, directionDeg: windFromDeg },
          { id: 'south', label: 'Sud', offsetX: 0, offsetY: 0.52, speedKmh: windSpeedKmh, gustKmh: windSpeedKmh, directionDeg: windFromDeg },
          { id: 'west', label: 'Ovest', offsetX: -0.52, offsetY: 0, speedKmh: windSpeedKmh, gustKmh: windSpeedKmh, directionDeg: windFromDeg },
        ];

  const targetScale = Math.max(0.05, Math.min(5.5, diameterPx / BASE_SIZE));
  const targetOpacity = diameterPx < 20 ? 0 : 1;

  const cxSV = useSharedValue(centerX);
  const cySV = useSharedValue(centerY);
  const scaleSV = useSharedValue(targetScale);
  const opacitySV = useSharedValue(targetOpacity);

  useEffect(() => {
    const cfg = { duration: 160, easing: Easing.out(Easing.cubic) };
    cxSV.set(withTiming(centerX, cfg));
    cySV.set(withTiming(centerY, cfg));
    scaleSV.set(withTiming(targetScale, cfg));
    opacitySV.set(withTiming(targetOpacity, { duration: 160 }));
  }, [centerX, centerY, targetScale, targetOpacity, cxSV, cySV, scaleSV, opacitySV]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: opacitySV.get(),
    transform: [
      { translateX: cxSV.get() - BASE_SIZE / 2 },
      { translateY: cySV.get() - BASE_SIZE / 2 },
      { scale: scaleSV.get() },
    ],
  }));

  return (
    <View style={styles.root} pointerEvents="none">
      <Animated.View style={[styles.clipCircle, containerStyle]}>
        {resolvedSectors.map((sec) => (
          <SectorWindCell key={sec.id} sector={sec} />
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
  clipCircle: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: BASE_SIZE,
    height: BASE_SIZE,
    borderRadius: BASE_SIZE / 2,
    overflow: 'hidden',
  },
  sectorCell: {
    position: 'absolute',
    width: SECTOR_CELL_SIZE,
    height: SECTOR_CELL_SIZE,
  },
  particle: {
    position: 'absolute',
    top: 0,
  },
});
