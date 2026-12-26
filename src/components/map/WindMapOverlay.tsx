import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import type { SpatialWindSector } from '@/hooks/useSpatialWindField';
import {
  getWindMetalView,
  type WindMetalSectorPayload,
} from '../../../modules/wind-metal';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export const WIND_MASTER_CYCLE_MS = 22000;

interface WindMapOverlayProps {
  /** Fallback meteorological direction wind blows FROM (degrees, 0 = N, 90 = E) */
  windFromDeg: number;
  /** Fallback wind speed in km/h */
  windSpeedKmh: number;
  /** Optional explicit color override (unused when multi-sector colors are active) */
  color?: string;
  /** Spatial wind field sectors covering the entire green RF circle */
  sectors?: readonly SpatialWindSector[];
  /** Live screen-space diameter matching the green RF circle (px) */
  diameterPxSV: SharedValue<number>;
  /** Smooth gesture opacity (fades out during pan/zoom, fades in when settled) */
  gestureOpacitySV: SharedValue<number>;
  /** Master phase clock [0..1] owned by parent (used by SVG fallback) */
  masterPhaseSV: SharedValue<number>;
  /** Settled screen-space diameter (px) used to make trails finer when zoomed in */
  diameterPx: number;
  /** Selected drone sustained wind limit (km/h); >=100% turns full red */
  maxWindKmh?: number;
  /** Incremented on zoom/GPS settle to synchronize native Metal launch from 0 */
  restartToken?: number;
  /** Pauses native MTKView when hidden */
  paused?: boolean;
}

// Drone-limit-relative wind color ramp with realistic gale purple floor:
// <=50% green -> 75% yellow -> 90% orange -> 100%..max(48,1.4x) red -> max(65,1.9x) purple -> max(85,2.4x) deep violet
function windSpeedToRgb(
  windSpeedKmh: number,
  maxWindKmh = 36
): readonly [number, number, number] {
  const limit = Math.max(10, maxWindKmh);
  const purpleStart = Math.max(48, limit * 1.4);
  const purpleFull = Math.max(65, limit * 1.9);
  const purpleDeep = Math.max(85, limit * 2.4);
  const stops: readonly { spd: number; rgb: readonly [number, number, number] }[] = [
    { spd: 0, rgb: [48, 209, 88] },
    { spd: limit * 0.5, rgb: [48, 209, 88] },
    { spd: limit * 0.75, rgb: [255, 214, 10] },
    { spd: limit * 0.9, rgb: [255, 159, 10] },
    { spd: limit, rgb: [255, 69, 58] },
    { spd: purpleStart, rgb: [255, 69, 58] },
    { spd: purpleFull, rgb: [191, 90, 242] },
    { spd: purpleDeep, rgb: [157, 78, 221] },
  ];
  const spd = Math.max(0, windSpeedKmh);
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (spd <= b.spd) {
      const local = (spd - a.spd) / Math.max(0.0001, b.spd - a.spd);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * local);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * local);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * local);
      return [r, g, bl];
    }
  }
  return stops[stops.length - 1].rgb;
}

export function windSpeedToColor(
  windSpeedKmh: number,
  maxWindKmh = 36
): string {
  const [r, g, b] = windSpeedToRgb(windSpeedKmh, maxWindKmh);
  return `rgb(${r},${g},${b})`;
}

// Fixed base SVG canvas (360×360); rendered at 540pt Retina (1620px @3x) for 120fps headroom
const BASE_SIZE = 360;
const HALF = BASE_SIZE / 2;
const STREAMLINE_COUNT = 92;
const GOLDEN_ANGLE = 2.399963229728653; // pi * (3 - sqrt(5))

interface SectorVector {
  x: number; // normalized [-1..1]
  y: number; // normalized [-1..1]
  u: number; // km/h East (+x)
  v: number; // km/h South (+y in SVG coords)
  speed: number; // scalar wind speed (km/h)
}

interface StreamlineBatch {
  key: string;
  /** Combined SVG path string containing all streamlines sharing this speed & color bucket */
  d: string;
  avgLength: number;
  dashLen: number;
  strokeWidth: number;
  color: string;
  /** Integer harmonic cycles per WIND_MASTER_CYCLE_MS (2 = slow calm, 9 = fast strong) */
  cycles: number;
  baseOpacity: number;
}

/**
 * Smooth Inverse-Distance-Weighted (IDW) 2D wind field across the unit circle.
 * Interpolates vector direction (u, v) and scalar speed separately so opposing
 * mountain/valley wind directions never cancel out local wind speed magnitudes.
 */
function sampleVectorField(
  nx: number,
  ny: number,
  vectors: readonly SectorVector[]
): { u: number; v: number; dirMag: number; speed: number } {
  const eps = 0.035;
  let sumW = 0;
  let sumU = 0;
  let sumV = 0;
  let sumSpd = 0;

  for (let i = 0; i < vectors.length; i++) {
    const sv = vectors[i];
    const dx = nx - sv.x;
    const dy = ny - sv.y;
    const w = 1 / (dx * dx + dy * dy + eps);
    sumW += w;
    sumU += w * sv.u;
    sumV += w * sv.v;
    sumSpd += w * sv.speed;
  }

  const u = sumW > 0 ? sumU / sumW : 0;
  const v = sumW > 0 ? sumV / sumW : -1;
  const dirMag = Math.hypot(u, v);
  const speed = sumW > 0 ? sumSpd / sumW : dirMag;
  return { u, v, dirMag, speed };
}

function buildCurvedStreamlines(
  sectors: readonly SpatialWindSector[],
  maxWindKmh: number
): StreamlineBatch[] {
  const vectors: SectorVector[] = sectors.map((s) => {
    const flowRad = ((((s.directionDeg + 180) % 360) + 360) % 360) * (Math.PI / 180);
    const spd = Math.max(0.5, s.speedKmh);
    return {
      x: s.offsetX,
      y: s.offsetY,
      u: spd * Math.sin(flowRad),
      v: -spd * Math.cos(flowRad),
      speed: s.speedKmh,
    };
  });

  const stepNorm = 0.055; // ~10 px per RK2 step in 360px canvas
  const halfSteps = 3; // 3 backward + 3 forward = 6 segments (~60 px curve)
  const rawLines: {
    d: string;
    length: number;
    dashLen: number;
    speed: number;
    colorBucket: number;
    color: string;
    cycles: number;
  }[] = [];

  for (let i = 0; i < STREAMLINE_COUNT; i++) {
    // Vogel's golden-angle spiral: uniform coverage inside the circle with zero clumping
    const r = 0.86 * Math.sqrt((i + 0.5) / STREAMLINE_COUNT);
    const theta = i * GOLDEN_ANGLE;
    const seedX = r * Math.cos(theta);
    const seedY = r * Math.sin(theta);

    const centerSample = sampleVectorField(seedX, seedY, vectors);

    // Integrate backward 3 steps (RK2 midpoint)
    const backPts: { x: number; y: number }[] = [];
    let bx = seedX;
    let by = seedY;
    for (let s = 0; s < halfSteps; s++) {
      const v1 = sampleVectorField(bx, by, vectors);
      if (v1.dirMag < 0.05) break;
      const mx = bx - (v1.u / v1.dirMag) * (stepNorm * 0.5);
      const my = by - (v1.v / v1.dirMag) * (stepNorm * 0.5);
      const v2 = sampleVectorField(mx, my, vectors);
      if (v2.dirMag < 0.05) break;
      bx -= (v2.u / v2.dirMag) * stepNorm;
      by -= (v2.v / v2.dirMag) * stepNorm;
      backPts.push({ x: bx, y: by });
    }
    backPts.reverse();

    // Integrate forward 3 steps (RK2 midpoint)
    const fwdPts: { x: number; y: number }[] = [];
    let fx = seedX;
    let fy = seedY;
    for (let s = 0; s < halfSteps; s++) {
      const v1 = sampleVectorField(fx, fy, vectors);
      if (v1.dirMag < 0.05) break;
      const mx = fx + (v1.u / v1.dirMag) * (stepNorm * 0.5);
      const my = fy + (v1.v / v1.dirMag) * (stepNorm * 0.5);
      const v2 = sampleVectorField(mx, my, vectors);
      if (v2.dirMag < 0.05) break;
      fx += (v2.u / v2.dirMag) * stepNorm;
      fy += (v2.v / v2.dirMag) * stepNorm;
      fwdPts.push({ x: fx, y: fy });
    }

    const pts = [...backPts, { x: seedX, y: seedY }, ...fwdPts].map((p) => ({
      x: HALF + p.x * HALF,
      y: HALF + p.y * HALF,
    }));

    if (pts.length < 3) continue;

    // Build smooth quadratic Bezier SVG path + measure exact curve length
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    let totalLen = 0;
    for (let j = 1; j < pts.length - 1; j++) {
      const midX = (pts[j].x + pts[j + 1].x) / 2;
      const midY = (pts[j].y + pts[j + 1].y) / 2;
      d += ` Q ${pts[j].x.toFixed(1)} ${pts[j].y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
      totalLen += Math.hypot(pts[j].x - pts[j - 1].x, pts[j].y - pts[j - 1].y);
    }
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
    totalLen += Math.hypot(last.x - prev.x, last.y - prev.y);

    const limit = Math.max(10, maxWindKmh);
    const speedRatio = Math.min(1.7, centerSample.speed / limit);
    const dashLen = Math.round(16 + Math.min(1, speedRatio) * 14); // 16..30 px glowing wind streak
    const colorBucket = Math.min(7, Math.floor((speedRatio / 1.7) * 7.99));
    // Quantize representative speed for bucket color so paths sharing a bucket batch cleanly
    const bucketRatio = (colorBucket / 7) * 1.7;
    const bucketColor = windSpeedToColor(bucketRatio * limit, limit);

    rawLines.push({
      d,
      length: Math.max(24, Math.round(totalLen)),
      dashLen,
      speed: centerSample.speed,
      colorBucket,
      color: bucketColor,
      cycles: 2,
    });
  }

  // Assign per-streamline integer harmonic cycles (2..9 per 22s master loop)
  // combining absolute wind speed AND local relative contrast across the circle
  // so faster pockets visibly glide faster than calmer pockets even when all are green.
  if (rawLines.length > 0) {
    let minSpd = rawLines[0].speed;
    let maxSpd = rawLines[0].speed;
    for (const s of rawLines) {
      if (s.speed < minSpd) minSpd = s.speed;
      if (s.speed > maxSpd) maxSpd = s.speed;
    }
    const spread = maxSpd - minSpd;

    for (const s of rawLines) {
      const absCycles = 2 + s.speed / 7;
      const relBoost =
        spread >= 0.6 ? ((s.speed - minSpd) / spread - 0.5) * 2.0 : 0;
      s.cycles = Math.max(2, Math.round(absCycles + relBoost));
    }
  }

  // Group all 92 streamlines into combined SVG paths by (cycles, colorBucket):
  // cuts native RNSVGPath views & Reanimated worklets by ~12x while keeping all 92 trails intact.
  const groups = new Map<
    string,
    {
      dParts: string[];
      lenSum: number;
      dashSum: number;
      count: number;
      color: string;
      cycles: number;
    }
  >();

  for (const s of rawLines) {
    const key = `${s.cycles}-${s.colorBucket}`;
    const existing = groups.get(key);
    if (existing) {
      existing.dParts.push(s.d);
      existing.lenSum += s.length;
      existing.dashSum += s.dashLen;
      existing.count += 1;
    } else {
      groups.set(key, {
        dParts: [s.d],
        lenSum: s.length,
        dashSum: s.dashLen,
        count: 1,
        color: s.color,
        cycles: s.cycles,
      });
    }
  }

  const batches: StreamlineBatch[] = [];
  for (const [key, g] of groups.entries()) {
    batches.push({
      key,
      d: g.dParts.join(' '),
      avgLength: Math.round(g.lenSum / g.count),
      dashLen: Math.round(g.dashSum / g.count),
      strokeWidth: 2.6,
      color: g.color,
      cycles: g.cycles,
      baseOpacity: 0.9,
    });
  }

  return batches;
}

const AnimatedStreamlineBatch = React.memo(function AnimatedStreamlineBatch({
  batch,
  masterPhaseSV,
  strokeScale,
}: {
  batch: StreamlineBatch;
  masterPhaseSV: SharedValue<number>;
  strokeScale: number;
}) {
  // At p=0, offset=+dashLen hides the dash right behind the tail so all 92 trails
  // visibly emerge from 0 together on restart, then loop seamlessly with zero blank gaps.
  const gapLen = Math.max(24, Math.round(batch.avgLength * 0.92));
  const period = batch.dashLen + gapLen;

  const animatedProps = useAnimatedProps(() => {
    const raw = masterPhaseSV.get() * batch.cycles;
    const p = raw - Math.floor(raw);
    return {
      strokeDashoffset: batch.dashLen - p * period,
    };
  });

  return (
    <AnimatedPath
      d={batch.d}
      fill="none"
      stroke={batch.color}
      strokeWidth={batch.strokeWidth * strokeScale}
      strokeOpacity={batch.baseOpacity}
      strokeLinecap="round"
      strokeDasharray={`${batch.dashLen} ${gapLen}`}
      animatedProps={animatedProps}
    />
  );
});

/**
 * Windy / Apple Weather-style continuous curved streamline wind field covering the entire
 * green RF circle. Batches all 92 curved paths by (speed, color) into ~6-10 native SVG
 * paths so CoreGraphics & Reanimated run ~12x lighter while keeping every trail intact.
 */
export const WindMapOverlay = React.memo(function WindMapOverlay({
  windFromDeg,
  windSpeedKmh,
  sectors,
  diameterPxSV,
  gestureOpacitySV,
  masterPhaseSV,
  diameterPx,
  maxWindKmh = 36,
  restartToken = 0,
  paused = false,
}: WindMapOverlayProps) {
  const NativeWindMetal = getWindMetalView();
  const useMetal = NativeWindMetal != null;

  const resolvedSectors = useMemo<readonly SpatialWindSector[]>(
    () =>
      sectors && sectors.length > 0
        ? sectors
        : [
            {
              id: 'center',
              label: 'Centro',
              coordinate: { latitude: 0, longitude: 0 },
              isCardinal: false,
              offsetX: 0,
              offsetY: 0,
              speedKmh: windSpeedKmh,
              gustKmh: windSpeedKmh,
              directionDeg: windFromDeg,
            },
          ],
    [sectors, windSpeedKmh, windFromDeg]
  );

  const metalSectors = useMemo<WindMetalSectorPayload[]>(() => {
    if (!useMetal) return [];
    return resolvedSectors.map((s) => {
      const flowRad =
        ((((s.directionDeg + 180) % 360) + 360) % 360) * (Math.PI / 180);
      const spd = Math.max(0.5, s.speedKmh);
      return {
        x: s.offsetX,
        y: s.offsetY,
        u: spd * Math.sin(flowRad),
        v: -spd * Math.cos(flowRad),
        speed: s.speedKmh,
      };
    });
  }, [useMetal, resolvedSectors]);

  const batches = useMemo(
    () => (useMetal ? [] : buildCurvedStreamlines(resolvedSectors, maxWindKmh)),
    [useMetal, resolvedSectors, maxWindKmh]
  );

  // Native Metal draws directly on GPU at 120fps: tier the canvas size (560 / 960 / 1320 pt)
  // on zoom settle so CoreAnimation scale stays near 1x (zero pixelation when zoomed in).
  const renderSize = useMetal
    ? diameterPx > 1050
      ? 1320
      : diameterPx > 700
        ? 960
        : 560
    : 440;
  const clipBoundsStyle = useMemo(() => {
    const half = renderSize / 2;
    return {
      top: 1 - half,
      left: 1 - half,
      width: renderSize,
      height: renderSize,
      borderRadius: half,
    };
  }, [renderSize]);
  const strokeScale = Math.max(
    0.32,
    Math.min(0.9, 340 / Math.max(260, diameterPx))
  );
  const bgStrokeWidth = Math.max(0.4, 0.92 * strokeScale);

  const containerStyle = useAnimatedStyle(() => {
    const d = diameterPxSV.get();
    const scale = Math.max(0.05, Math.min(4.5, d / renderSize));
    return {
      opacity: (d < 20 ? 0 : 1) * gestureOpacitySV.get(),
      transform: [{ scale }],
    };
  }, [renderSize]);

  return (
    <View style={styles.anchorRoot} pointerEvents="none">
      <Animated.View
        style={[styles.clipCircle, clipBoundsStyle, containerStyle]}
      >
        {NativeWindMetal ? (
          <NativeWindMetal
            style={styles.metalFill}
            sectors={metalSectors}
            maxWindKmh={maxWindKmh}
            strokeScale={Math.min(1.5, strokeScale * 1.18)}
            restartToken={restartToken}
            paused={paused}
          />
        ) : (
          <Svg
            width={440}
            height={440}
            viewBox={`0 0 ${BASE_SIZE} ${BASE_SIZE}`}
          >
            {/* Batched faint flow guide lines (~6 paths instead of 92) */}
            {batches.map((batch) => (
              <Path
                key={`bg-${batch.key}`}
                d={batch.d}
                fill="none"
                stroke={batch.color}
                strokeWidth={bgStrokeWidth}
                strokeOpacity={0.2}
                strokeLinecap="round"
              />
            ))}

            {/* Batched animated curved wind streamlines (~6-10 AnimatedPaths instead of 92) */}
            {batches.map((batch) => (
              <AnimatedStreamlineBatch
                key={batch.key}
                batch={batch}
                masterPhaseSV={masterPhaseSV}
                strokeScale={strokeScale}
              />
            ))}
          </Svg>
        )}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  anchorRoot: {
    width: 2,
    height: 2,
    overflow: 'visible',
  },
  clipCircle: {
    position: 'absolute',
    overflow: 'hidden',
  },
  metalFill: {
    width: '100%',
    height: '100%',
    backgroundColor: 'transparent',
  },
});
