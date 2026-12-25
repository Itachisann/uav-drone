import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import type { SpatialWindSector } from '@/hooks/useSpatialWindField';

const AnimatedPath = Animated.createAnimatedComponent(Path);

interface WindMapOverlayProps {
  /** Fallback meteorological direction wind blows FROM (degrees, 0 = N, 90 = E) */
  windFromDeg: number;
  /** Fallback wind speed in km/h */
  windSpeedKmh: number;
  /** Optional explicit color override (unused when multi-sector colors are active) */
  color?: string;
  /** 5-sector spatial wind field (Center, N, E, S, W) covering the entire green RF circle */
  sectors?: readonly SpatialWindSector[];
  /** Exact screen-space X center of the active flight spot (px) */
  centerX: number;
  /** Exact screen-space Y center of the active flight spot (px) */
  centerY: number;
  /** Exact screen-space diameter matching the green RF circle (px) */
  diameterPx: number;
}

// Pure wind-speed color ramp (km/h): green (<=15) -> yellow (25) -> orange (35) -> red (46+)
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

// Fixed base SVG canvas (360×360); scaled smoothly via Reanimated transform
const BASE_SIZE = 360;
const HALF = BASE_SIZE / 2;
const STREAMLINE_COUNT = 58;
const GOLDEN_ANGLE = 2.399963229728653; // pi * (3 - sqrt(5))
const PHASE_BUCKETS = 6;

interface SectorVector {
  x: number; // normalized [-1..1]
  y: number; // normalized [-1..1]
  u: number; // km/h East (+x)
  v: number; // km/h South (+y in SVG coords)
}

interface StreamlineSpec {
  id: number;
  d: string;
  length: number;
  dashLen: number;
  strokeWidth: number;
  color: string;
  bucket: number;
  baseOpacity: number;
}

/**
 * Smooth Inverse-Distance-Weighted (IDW) 2D wind vector field across the unit circle.
 * Guarantees a single continuous flow direction at every point with zero overlapping seams
 * and natural curvature whenever wind shifts between sectors.
 */
function sampleVectorField(
  nx: number,
  ny: number,
  vectors: readonly SectorVector[]
): { u: number; v: number; speed: number } {
  const eps = 0.14;
  let sumW = 0;
  let sumU = 0;
  let sumV = 0;

  for (let i = 0; i < vectors.length; i++) {
    const sv = vectors[i];
    const dx = nx - sv.x;
    const dy = ny - sv.y;
    const w = 1 / (dx * dx + dy * dy + eps);
    sumW += w;
    sumU += w * sv.u;
    sumV += w * sv.v;
  }

  const u = sumW > 0 ? sumU / sumW : 0;
  const v = sumW > 0 ? sumV / sumW : -1;
  const speed = Math.hypot(u, v);
  return { u, v, speed };
}

function buildCurvedStreamlines(
  sectors: readonly SpatialWindSector[]
): StreamlineSpec[] {
  const vectors: SectorVector[] = sectors.map((s) => {
    const flowRad = ((((s.directionDeg + 180) % 360) + 360) % 360) * (Math.PI / 180);
    const spd = Math.max(0.5, s.speedKmh);
    return {
      x: s.offsetX,
      y: s.offsetY,
      u: spd * Math.sin(flowRad),
      v: -spd * Math.cos(flowRad),
    };
  });

  const stepNorm = 0.055; // ~10 px per RK2 step in 360px canvas
  const halfSteps = 3; // 3 backward + 3 forward = 6 segments (~60 px curve)
  const streamlines: StreamlineSpec[] = [];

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
      if (v1.speed < 0.05) break;
      const mx = bx - (v1.u / v1.speed) * (stepNorm * 0.5);
      const my = by - (v1.v / v1.speed) * (stepNorm * 0.5);
      const v2 = sampleVectorField(mx, my, vectors);
      if (v2.speed < 0.05) break;
      bx -= (v2.u / v2.speed) * stepNorm;
      by -= (v2.v / v2.speed) * stepNorm;
      backPts.push({ x: bx, y: by });
    }
    backPts.reverse();

    // Integrate forward 3 steps (RK2 midpoint)
    const fwdPts: { x: number; y: number }[] = [];
    let fx = seedX;
    let fy = seedY;
    for (let s = 0; s < halfSteps; s++) {
      const v1 = sampleVectorField(fx, fy, vectors);
      if (v1.speed < 0.05) break;
      const mx = fx + (v1.u / v1.speed) * (stepNorm * 0.5);
      const my = fy + (v1.v / v1.speed) * (stepNorm * 0.5);
      const v2 = sampleVectorField(mx, my, vectors);
      if (v2.speed < 0.05) break;
      fx += (v2.u / v2.speed) * stepNorm;
      fy += (v2.v / v2.speed) * stepNorm;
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

    const speedRatio = Math.min(1, centerSample.speed / 45);
    const dashLen = Math.round(16 + speedRatio * 14); // 16..30 px glowing wind streak

    streamlines.push({
      id: i,
      d,
      length: Math.max(24, Math.round(totalLen)),
      dashLen,
      strokeWidth: i % 3 === 0 ? 2.6 : 1.9,
      color: windSpeedToColor(centerSample.speed),
      bucket: i % PHASE_BUCKETS,
      baseOpacity: i % 3 === 0 ? 0.92 : 0.72,
    });
  }

  return streamlines;
}

const AnimatedStreamline = React.memo(function AnimatedStreamline({
  spec,
  phaseSV,
  strokeScale,
}: {
  spec: StreamlineSpec;
  phaseSV: SharedValue<number>;
  strokeScale: number;
}) {
  const gapLen = spec.length + 32;
  const animatedProps = useAnimatedProps(() => {
    const p = phaseSV.get();
    const fade = p < 0.18 ? p / 0.18 : p > 0.78 ? (1 - p) / 0.22 : 1;
    return {
      strokeDashoffset: spec.dashLen - p * (spec.length + spec.dashLen),
      strokeOpacity: fade * spec.baseOpacity,
    };
  });

  return (
    <AnimatedPath
      d={spec.d}
      fill="none"
      stroke={spec.color}
      strokeWidth={spec.strokeWidth * strokeScale}
      strokeLinecap="round"
      strokeDasharray={`${spec.dashLen} ${gapLen}`}
      animatedProps={animatedProps}
    />
  );
});

function speedToCycleMs(windSpeedKmh: number): number {
  const clamped = Math.max(2, Math.min(60, windSpeedKmh));
  return Math.round(3600 / (1 + Math.pow(clamped / 16, 1.15)) / 50) * 50;
}

/**
 * Windy / Apple Weather-style continuous curved streamline wind field covering the entire
 * green RF circle. Uses IDW vector-field interpolation + RK2 curved streamline tracing
 * so wind flows smoothly without overlapping boxes and naturally curves when direction shifts.
 */
export const WindMapOverlay = React.memo(function WindMapOverlay({
  windFromDeg,
  windSpeedKmh,
  sectors,
  centerX,
  centerY,
  diameterPx,
}: WindMapOverlayProps) {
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

  const streamlines = useMemo(
    () => buildCurvedStreamlines(resolvedSectors),
    [resolvedSectors]
  );

  const avgSpeedKmh = useMemo(() => {
    if (resolvedSectors.length === 0) return windSpeedKmh;
    const sum = resolvedSectors.reduce((acc, s) => acc + s.speedKmh, 0);
    return sum / resolvedSectors.length;
  }, [resolvedSectors, windSpeedKmh]);

  const cycleMs = speedToCycleMs(avgSpeedKmh);

  // Only 6 Reanimated UI-thread phase drivers powering all 58 curved streamlines at 120fps
  const p0 = useSharedValue(0);
  const p1 = useSharedValue(0);
  const p2 = useSharedValue(0);
  const p3 = useSharedValue(0);
  const p4 = useSharedValue(0);
  const p5 = useSharedValue(0);

  useEffect(() => {
    const phases = [p0, p1, p2, p3, p4, p5];
    phases.forEach((sv, idx) => {
      const delay = Math.round((idx / PHASE_BUCKETS) * cycleMs);
      sv.set(0);
      sv.set(
        withDelay(
          delay,
          withRepeat(
            withTiming(1, { duration: cycleMs, easing: Easing.linear }),
            -1,
            false
          )
        )
      );
    });
  }, [cycleMs, p0, p1, p2, p3, p4, p5]);

  const phaseList = [p0, p1, p2, p3, p4, p5];

  // Adaptive Retina SVG resolution buckets so iOS never upscales a low-res bitmap on zoom-in
  const renderSize = diameterPx <= 420 ? 420 : diameterPx <= 720 ? 720 : 1024;
  const strokeScale = renderSize === 420 ? 0.95 : renderSize === 720 ? 0.62 : 0.45;
  const targetScale = Math.max(0.05, Math.min(3.5, diameterPx / renderSize));
  const targetOpacity = diameterPx < 20 ? 0 : 1;

  const cxSV = useSharedValue(centerX);
  const cySV = useSharedValue(centerY);
  const scaleSV = useSharedValue(targetScale);
  const renderSizeSV = useSharedValue(renderSize);
  const opacitySV = useSharedValue(targetOpacity);
  const prevRenderSizeRef = useRef(renderSize);

  useEffect(() => {
    const cfg = { duration: 150, easing: Easing.out(Easing.cubic) };
    const sizeChanged = prevRenderSizeRef.current !== renderSize;
    prevRenderSizeRef.current = renderSize;

    cxSV.set(withTiming(centerX, cfg));
    cySV.set(withTiming(centerY, cfg));
    if (sizeChanged) {
      // Snap scale & renderSize together so bucket upgrades are visually seamless
      renderSizeSV.set(renderSize);
      scaleSV.set(targetScale);
    } else {
      scaleSV.set(withTiming(targetScale, cfg));
    }
    opacitySV.set(withTiming(targetOpacity, { duration: 150 }));
  }, [
    centerX,
    centerY,
    renderSize,
    targetScale,
    targetOpacity,
    cxSV,
    cySV,
    renderSizeSV,
    scaleSV,
    opacitySV,
  ]);

  const containerStyle = useAnimatedStyle(() => {
    const half = renderSizeSV.get() / 2;
    return {
      opacity: opacitySV.get(),
      transform: [
        { translateX: cxSV.get() - half },
        { translateY: cySV.get() - half },
        { scale: scaleSV.get() },
      ],
    };
  });

  return (
    <View style={styles.root} pointerEvents="none">
      <Animated.View
        style={[
          styles.clipCircle,
          {
            width: renderSize,
            height: renderSize,
            borderRadius: renderSize / 2,
          },
          containerStyle,
        ]}
      >
        <Svg
          width={renderSize}
          height={renderSize}
          viewBox={`0 0 ${BASE_SIZE} ${BASE_SIZE}`}
        >
          {/* Subtle faint flow guide lines */}
          {streamlines.map((spec) => (
            <Path
              key={`bg-${spec.id}`}
              d={spec.d}
              fill="none"
              stroke={spec.color}
              strokeWidth={Math.max(0.55, strokeScale)}
              strokeOpacity={0.14}
              strokeLinecap="round"
            />
          ))}

          {/* 58 continuously gliding curved wind streamlines */}
          {streamlines.map((spec) => (
            <AnimatedStreamline
              key={spec.id}
              spec={spec}
              phaseSV={phaseList[spec.bucket]}
              strokeScale={strokeScale}
            />
          ))}
        </Svg>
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
    overflow: 'hidden',
  },
});
