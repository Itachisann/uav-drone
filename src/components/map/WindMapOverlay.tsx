import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import type { SpatialWindSector } from '@/hooks/useSpatialWindField';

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
  /** Master phase clock [0..1] owned by parent so pan/zoom pauses all 92 SVG redraws immediately */
  masterPhaseSV: SharedValue<number>;
  /** Settled screen-space diameter (px) used to make trails finer when zoomed in */
  diameterPx: number;
  /** Selected drone sustained wind limit (km/h); >=100% turns full red */
  maxWindKmh?: number;
}

// Drone-limit-relative wind color ramp:
// <=50% green -> 75% yellow -> 90% orange -> >=100% red (exceeds drone limit)
const WIND_COLOR_STOPS: readonly {
  ratio: number;
  rgb: readonly [number, number, number];
}[] = [
  { ratio: 0, rgb: [48, 209, 88] },
  { ratio: 0.5, rgb: [48, 209, 88] },
  { ratio: 0.75, rgb: [255, 214, 10] },
  { ratio: 0.9, rgb: [255, 159, 10] },
  { ratio: 1.0, rgb: [255, 69, 58] },
];

function windSpeedToRgb(
  windSpeedKmh: number,
  maxWindKmh = 36
): readonly [number, number, number] {
  const limit = Math.max(10, maxWindKmh);
  const ratio = Math.max(0, windSpeedKmh) / limit;
  for (let i = 0; i < WIND_COLOR_STOPS.length - 1; i++) {
    const a = WIND_COLOR_STOPS[i];
    const b = WIND_COLOR_STOPS[i + 1];
    if (ratio <= b.ratio) {
      const local = (ratio - a.ratio) / Math.max(0.0001, b.ratio - a.ratio);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * local);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * local);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * local);
      return [r, g, bl];
    }
  }
  return WIND_COLOR_STOPS[WIND_COLOR_STOPS.length - 1].rgb;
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

interface StreamlineSpec {
  id: number;
  d: string;
  length: number;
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
): StreamlineSpec[] {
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

    const speedRatio = Math.min(1, centerSample.speed / Math.max(10, maxWindKmh));
    const dashLen = Math.round(16 + speedRatio * 14); // 16..30 px glowing wind streak

    streamlines.push({
      id: i,
      d,
      length: Math.max(24, Math.round(totalLen)),
      dashLen,
      strokeWidth: i % 3 === 0 ? 3.1 : 2.3,
      color: windSpeedToColor(centerSample.speed, maxWindKmh),
      // Temporarily store raw local speed; converted to harmonic cycles right below
      cycles: centerSample.speed,
      baseOpacity: i % 3 === 0 ? 0.98 : 0.84,
    });
  }

  // Assign per-streamline integer harmonic cycles (2..9 per 22s master loop)
  // combining absolute wind speed AND local relative contrast across the circle
  // so faster pockets visibly glide faster than calmer pockets even when all are green.
  if (streamlines.length > 0) {
    let minSpd = streamlines[0].cycles;
    let maxSpd = streamlines[0].cycles;
    for (const s of streamlines) {
      if (s.cycles < minSpd) minSpd = s.cycles;
      if (s.cycles > maxSpd) maxSpd = s.cycles;
    }
    const spread = maxSpd - minSpd;

    for (const s of streamlines) {
      const localSpd = s.cycles;
      const absCycles = 2 + Math.min(6, (localSpd / 42) * 6);
      const relBoost =
        spread >= 0.6 ? ((localSpd - minSpd) / spread - 0.5) * 2.4 : 0;
      s.cycles = Math.max(2, Math.min(9, Math.round(absCycles + relBoost)));
    }
  }

  return streamlines;
}

const AnimatedStreamline = React.memo(function AnimatedStreamline({
  spec,
  masterPhaseSV,
  strokeScale,
}: {
  spec: StreamlineSpec;
  masterPhaseSV: SharedValue<number>;
  strokeScale: number;
}) {
  // At p=0, offset=+dashLen hides the dash right behind the tail so all 92 trails
  // visibly emerge from 0 together on restart, then loop seamlessly with zero blank gaps.
  const gapLen = Math.max(24, Math.round(spec.length * 0.92));
  const period = spec.dashLen + gapLen;

  const animatedProps = useAnimatedProps(() => {
    const raw = masterPhaseSV.get() * spec.cycles;
    const p = raw - Math.floor(raw);
    return {
      strokeDashoffset: spec.dashLen - p * period,
    };
  });

  return (
    <AnimatedPath
      d={spec.d}
      fill="none"
      stroke={spec.color}
      strokeWidth={spec.strokeWidth * strokeScale}
      strokeOpacity={spec.baseOpacity}
      strokeLinecap="round"
      strokeDasharray={`${spec.dashLen} ${gapLen}`}
      animatedProps={animatedProps}
    />
  );
});

/**
 * Windy / Apple Weather-style continuous curved streamline wind field covering the entire
 * green RF circle. Mounted inside a low-zIndex native MapKit <Marker> at activeLocation
 * so it stays strictly behind all pins and pauses GPU redraws while panning/zooming.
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
    () => buildCurvedStreamlines(resolvedSectors, maxWindKmh),
    [resolvedSectors, maxWindKmh]
  );

  // Fixed 540pt Retina SVG canvas (1620px @3x): razor-sharp on zoom with 44% less GPU fill-rate.
  // Stroke thickness scales inversely with zoom so zoomed-in trails stay fine and delicate.
  const RENDER_SIZE = 540;
  const strokeScale = Math.max(
    0.32,
    Math.min(0.9, 340 / Math.max(260, diameterPx))
  );
  const bgStrokeWidth = Math.max(0.4, 0.92 * strokeScale);

  const containerStyle = useAnimatedStyle(() => {
    const d = diameterPxSV.get();
    const scale = Math.max(0.05, Math.min(4.5, d / RENDER_SIZE));
    return {
      opacity: (d < 20 ? 0 : 1) * gestureOpacitySV.get(),
      transform: [{ scale }],
    };
  });

  return (
    <View style={styles.anchorRoot} pointerEvents="none">
      <Animated.View style={[styles.clipCircle, containerStyle]}>
        <Svg
          width={RENDER_SIZE}
          height={RENDER_SIZE}
          viewBox={`0 0 ${BASE_SIZE} ${BASE_SIZE}`}
        >
          {/* Subtle faint flow guide lines */}
          {streamlines.map((spec) => (
            <Path
              key={`bg-${spec.id}`}
              d={spec.d}
              fill="none"
              stroke={spec.color}
              strokeWidth={bgStrokeWidth}
              strokeOpacity={0.2}
              strokeLinecap="round"
            />
          ))}

          {/* 92 continuously gliding curved wind streamlines starting together from p=0 */}
          {streamlines.map((spec) => (
            <AnimatedStreamline
              key={spec.id}
              spec={spec}
              masterPhaseSV={masterPhaseSV}
              strokeScale={strokeScale}
            />
          ))}
        </Svg>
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
    top: -269,
    left: -269,
    width: 540,
    height: 540,
    borderRadius: 270,
    overflow: 'hidden',
  },
});
