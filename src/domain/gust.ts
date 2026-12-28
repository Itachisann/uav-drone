import type { AltitudeAGL, TerrainClass } from './types';

export const TERRAIN_Z0: Record<TerrainClass, number> = {
  water: 0.0002,
  open: 0.03,
  rural: 0.1,
  suburban: 0.4,
  urban: 1.0,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Counihan empirical approximation for Hellmann shear exponent alpha from roughness length z0 (m).
 */
export function counihanAlpha(z0: number): number {
  const safeZ0 = Math.max(z0, 1e-5);
  const log10z0 = Math.log10(safeZ0);
  return clamp(0.24 + 0.096 * log10z0 + 0.016 * log10z0 * log10z0, 0.08, 0.45);
}

/**
 * Effective shear exponent derived from two observed/modeled wind levels (e.g. 10m and 80m).
 * Returns null if wind speeds are too low for a reliable logarithmic ratio.
 */
export function effectiveAlpha(
  wind10: number,
  windRef: number,
  refAltitudeM = 80
): number | null {
  if (wind10 < 3 || windRef < 3 || refAltitudeM <= 10) {
    return null;
  }
  const alpha = Math.log(windRef / wind10) / Math.log(refAltitudeM / 10);
  return clamp(alpha, 0.05, 0.5);
}

/**
 * Power-law (Hellmann) vertical wind extrapolation from 10 m AGL.
 */
export function extrapolateWind(wind10: number, z: number, alpha: number): number {
  if (wind10 <= 0) return 0;
  if (z <= 10) return wind10;
  return wind10 * Math.pow(z / 10, alpha);
}

/**
 * Neutral surface-layer logarithmic turbulence intensity attenuation factor A(z) = Iu(z) / Iu(10).
 * Always in (0, 1] for z >= 10 and z0 < 10.
 */
export function turbulenceAttenuation(z: number, z0: number): number {
  if (z <= 10) return 1;
  const safeZ0 = clamp(z0, 1e-5, 2.0);
  return clamp(Math.log(10 / safeZ0) / Math.log(z / safeZ0), 0.2, 1);
}

export interface GustInput {
  wind10: number;
  gust10: number;
  windZ: number | null;
  z: AltitudeAGL;
  z0: number;
  alpha?: number | null;
  conservative?: boolean;
  /** Optional atmospheric stability inputs for higher-fidelity aloft gust transport */
  isDay?: boolean;
  capeJkg?: number | null;
  boundaryLayerHeightM?: number | null;
}

/**
 * Modulates vertical turbulence transport based on atmospheric stability:
 * - Nocturnal stable boundary layer (night + shallow BLH) damps surface gusts aloft.
 * - Daytime convective/thermal boundary layer (high CAPE / deep BLH) carries gusts higher.
 */
export function stabilityMultiplier(
  isDay?: boolean,
  capeJkg?: number | null,
  boundaryLayerHeightM?: number | null
): number {
  let mult = 1.0;

  if (isDay === false) {
    // Stable nocturnal stratification decouples surface gusts from laminar flow aloft
    if (boundaryLayerHeightM != null && boundaryLayerHeightM < 300) {
      mult *= 0.78;
    } else {
      mult *= 0.88;
    }
  } else if (isDay === true) {
    if (capeJkg != null && capeJkg >= 600) {
      mult *= 1.22;
    } else if (capeJkg != null && capeJkg >= 200) {
      mult *= 1.12;
    } else if (boundaryLayerHeightM != null && boundaryLayerHeightM >= 1100) {
      mult *= 1.08;
    }
  }

  return clamp(mult, 0.72, 1.28);
}

export interface GustOutput {
  windZ: number;
  gustZ: number;
  gustFactorZ: number;
  estimatedWind: boolean;
}

/**
 * Estimates realistic wind gust at altitude z (80m, 120m, 180m AGL) by attenuating
 * the surface gust factor G10 = gust10 / wind10 with logarithmic turbulence decay A(z)
 * and applying it to the modeled (or Hellmann-extrapolated) mean wind at z.
 */
export function estimateGustAtHeight(input: GustInput): GustOutput {
  const safeWind10 = Math.max(0, input.wind10);
  const safeGust10 = Math.max(safeWind10, input.gust10);

  if (input.z === 10) {
    const g10 = safeWind10 > 0 ? safeGust10 / safeWind10 : 1;
    return {
      windZ: safeWind10,
      gustZ: safeGust10,
      gustFactorZ: g10,
      estimatedWind: false,
    };
  }

  const estimatedWind = input.windZ == null;
  const alpha = input.alpha ?? counihanAlpha(input.z0);
  const windZ = Math.max(
    0,
    input.windZ ?? extrapolateWind(safeWind10, input.z, alpha)
  );

  // Stabilize G10 in very light winds using a 5 km/h floor in the denominator.
  const g10 = clamp(safeGust10 / Math.max(safeWind10, 5), 1, 2.5);
  const att = clamp(
    turbulenceAttenuation(input.z, input.z0) *
      stabilityMultiplier(input.isDay, input.capeJkg, input.boundaryLayerHeightM),
    0.15,
    1.15
  );
  const gz = 1 + (g10 - 1) * att;

  let gustZ = windZ * gz;
  // Peak gust does not decay below surface peak or local mean wind (cf. EN 1991-1-4).
  gustZ = Math.max(gustZ, windZ, safeGust10);

  if (input.conservative) {
    gustZ *= 1.1;
  }

  return {
    windZ,
    gustZ,
    gustFactorZ: gz,
    estimatedWind,
  };
}

export interface AltitudeBandPoint {
  altitudeM: number;
  speedKmh: number;
  gustKmh: number;
  directionDeg: number | null;
  temperatureC: number | null;
  isNativeLevel: boolean;
}

function interpolateAngleDeg(a: number | null, b: number | null, t: number): number | null {
  if (a == null) return b;
  if (b == null) return a;
  let diff = ((b - a + 540) % 360) - 180;
  return (((a + diff * t) % 360) + 360) % 360;
}

export const EXTENDED_ALTITUDE_STEPS: readonly number[] = [
  10,
  20, 40, 60, 80, 100, 120, 140, 160, 180,
  200, 300, 400, 500, 600, 700, 800, 900, 1000,
  1500, 2000, 3000, 4000, 5000,
] as const;

/**
 * Generates an extended vertical wind & gust profile from 10 m up to 5000 m AGL:
 * - 10 m, then every 20 m from 20 to 180 m (piecewise logarithmic interpolation between 10/80/120/180 m anchors)
 * - Every 100 m from 200 to 1000 m (attenuated Ekman boundary-layer shear + gentle Coriolis veering)
 * - 1500, 2000, 3000, 4000, 5000 m (free-atmosphere gentle power law)
 */
export function buildWindProfileExtended(
  levels: Record<AltitudeAGL, { speedKmh: number | null; gustKmh: number | null; directionDeg: number | null }>,
  z0: number,
  conservative = false,
  surfaceTempC: number | null = null,
  relativeHumidityPct: number | null = null
): AltitudeBandPoint[] {
  const anchors: readonly AltitudeAGL[] = [10, 80, 120, 180];
  const wind10 = levels[10]?.speedKmh ?? 0;
  const gust10 = levels[10]?.gustKmh ?? wind10;
  const wind180 = levels[180]?.speedKmh ?? wind10;
  const dir180 = levels[180]?.directionDeg ?? levels[10]?.directionDeg ?? null;
  const baseAlpha = effectiveAlpha(wind10, levels[80]?.speedKmh ?? wind10, 80) ?? counihanAlpha(z0);
  const blAlpha = clamp(baseAlpha * 0.52, 0.08, 0.2);
  // Standard tropospheric lapse rate (-6.5 °C/km, or -5.5 °C/km in near-saturated moist air)
  const lapsePerM =
    relativeHumidityPct != null && relativeHumidityPct >= 85 ? 0.0055 : 0.0065;
  const tempAt = (z: number): number | null =>
    surfaceTempC != null
      ? Math.round((surfaceTempC - lapsePerM * Math.max(0, z - 10)) * 10) / 10
      : null;

  const result: AltitudeBandPoint[] = [];

  for (const z of EXTENDED_ALTITUDE_STEPS) {
    const exact = anchors.find((a) => a === z);
    if (exact != null) {
      const lvl = levels[exact];
      const spd = lvl?.speedKmh ?? 0;
      const gst = lvl?.gustKmh ?? spd;
      result.push({
        altitudeM: z,
        speedKmh: Math.round(spd * 10) / 10,
        gustKmh: Math.round(gst * 10) / 10,
        directionDeg: lvl?.directionDeg ?? null,
        temperatureC: tempAt(z),
        isNativeLevel: true,
      });
      continue;
    }

    let speedZ: number;
    let dirZ: number | null;

    if (z < 180) {
      let lo: AltitudeAGL = 10;
      let hi: AltitudeAGL = 80;
      for (let i = 0; i < anchors.length - 1; i++) {
        if (z > anchors[i] && z < anchors[i + 1]) {
          lo = anchors[i];
          hi = anchors[i + 1];
          break;
        }
      }
      const t = Math.log(z / lo) / Math.log(hi / lo);
      const spdLo = levels[lo]?.speedKmh ?? 0;
      const spdHi = levels[hi]?.speedKmh ?? spdLo;
      speedZ = spdLo + (spdHi - spdLo) * t;
      dirZ = interpolateAngleDeg(
        levels[lo]?.directionDeg ?? null,
        levels[hi]?.directionDeg ?? null,
        t
      );
    } else if (z <= 1000) {
      // Upper boundary layer: gentle shear + mild clockwise Ekman veering (up to +15° by 1000m)
      speedZ = wind180 * Math.pow(z / 180, blAlpha);
      const veer = ((z - 180) / (1000 - 180)) * 15;
      dirZ = dir180 != null ? (((dir180 + veer) % 360) + 360) % 360 : null;
    } else {
      // Free atmosphere (1500 .. 5000 m): smooth geostrophic ramp
      const wind1000 = wind180 * Math.pow(1000 / 180, blAlpha);
      speedZ = wind1000 * Math.pow(z / 1000, 0.16);
      const veer = 15 + ((Math.min(z, 5000) - 1000) / 4000) * 15;
      dirZ = dir180 != null ? (((dir180 + veer) % 360) + 360) % 360 : null;
    }

    const g10 = clamp(gust10 / Math.max(wind10, 5), 1, 2.5);
    const gz = 1 + (g10 - 1) * turbulenceAttenuation(z, z0);
    let gustZ = Math.max(speedZ * gz, speedZ, gust10);
    if (conservative) gustZ *= 1.1;

    result.push({
      altitudeM: z,
      speedKmh: Math.round(speedZ * 10) / 10,
      gustKmh: Math.round(gustZ * 10) / 10,
      directionDeg: dirZ != null ? Math.round(dirZ) : null,
      temperatureC: tempAt(z),
      isNativeLevel: false,
    });
  }

  return result;
}

/**
 * Generates a continuous vertical wind & gust profile every 10 m from 10 m to 180 m AGL
 * by piecewise logarithmic interpolation between the 4 anchor levels (10, 80, 120, 180 m).
 */
export function buildWindProfile10m(
  levels: Record<AltitudeAGL, { speedKmh: number | null; gustKmh: number | null; directionDeg: number | null }>,
  z0: number,
  conservative = false
): AltitudeBandPoint[] {
  const anchors: readonly AltitudeAGL[] = [10, 80, 120, 180];
  const wind10 = levels[10]?.speedKmh ?? 0;
  const gust10 = levels[10]?.gustKmh ?? wind10;
  const result: AltitudeBandPoint[] = [];

  for (let z = 10; z <= 180; z += 10) {
    const exact = anchors.find((a) => a === z);
    if (exact != null) {
      const lvl = levels[exact];
      const spd = lvl?.speedKmh ?? 0;
      const gst = lvl?.gustKmh ?? spd;
      result.push({
        altitudeM: z,
        speedKmh: Math.round(spd * 10) / 10,
        gustKmh: Math.round(gst * 10) / 10,
        directionDeg: lvl?.directionDeg ?? null,
        temperatureC: null,
        isNativeLevel: true,
      });
      continue;
    }

    // Find enclosing anchor pair [lo, hi]
    let lo: AltitudeAGL = 10;
    let hi: AltitudeAGL = 80;
    for (let i = 0; i < anchors.length - 1; i++) {
      if (z > anchors[i] && z < anchors[i + 1]) {
        lo = anchors[i];
        hi = anchors[i + 1];
        break;
      }
    }

    const t = Math.log(z / lo) / Math.log(hi / lo);
    const spdLo = levels[lo]?.speedKmh ?? 0;
    const spdHi = levels[hi]?.speedKmh ?? spdLo;
    const speedZ = spdLo + (spdHi - spdLo) * t;
    const dirZ = interpolateAngleDeg(
      levels[lo]?.directionDeg ?? null,
      levels[hi]?.directionDeg ?? null,
      t
    );

    const g10 = clamp(gust10 / Math.max(wind10, 5), 1, 2.5);
    const gz = 1 + (g10 - 1) * turbulenceAttenuation(z, z0);
    let gustZ = Math.max(speedZ * gz, speedZ, gust10);
    if (conservative) gustZ *= 1.1;

    result.push({
      altitudeM: z,
      speedKmh: Math.round(speedZ * 10) / 10,
      gustKmh: Math.round(gustZ * 10) / 10,
      directionDeg: dirZ != null ? Math.round(dirZ) : null,
      temperatureC: null,
      isNativeLevel: false,
    });
  }

  return result;
}

/**
 * Safety-first vertical calibration: when a live nearby ground station or METAR
 * observes stronger wind or gusts than the NWP model at 10 m, scales 10 m directly
 * and propagates the excess upward with height-attenuated coupling.
 * Never reduces a higher model forecast.
 */
export function calibrateWindWithLiveStation<
  T extends { speedKmh: number | null; gustKmh: number | null },
>(
  levels: Record<AltitudeAGL, T>,
  obsWindKmh: number | null,
  obsGustKmh: number | null,
  nowcastWeight = 1
): Record<AltitudeAGL, T> {
  const wNow = clamp(nowcastWeight, 0, 1);
  if (wNow <= 0.02) return levels;

  const mWind10 = levels[10]?.speedKmh ?? 0;
  const mGust10 = levels[10]?.gustKmh ?? mWind10;

  const effObsWind =
    obsWindKmh != null ? mWind10 + (obsWindKmh - mWind10) * wNow : null;
  const effObsGust =
    obsGustKmh != null ? mGust10 + (obsGustKmh - mGust10) * wNow : null;

  const hasHigherWind = effObsWind != null && effObsWind > mWind10 + 0.5;
  const hasHigherGust = effObsGust != null && effObsGust > mGust10 + 0.5;
  if (!hasHigherWind && !hasHigherGust) return levels;

  const windScale = hasHigherWind
    ? clamp(effObsWind! / Math.max(mWind10, 4), 1, 1.6)
    : 1;
  const gustScale = hasHigherGust
    ? clamp(effObsGust! / Math.max(mGust10, 5), 1, 1.6)
    : windScale;

  const out = { ...levels };
  out[10] = {
    ...levels[10],
    speedKmh:
      effObsWind != null
        ? Math.round(Math.max(mWind10, effObsWind) * 10) / 10
        : levels[10].speedKmh,
    gustKmh:
      effObsGust != null
        ? Math.round(Math.max(mGust10, effObsGust, effObsWind ?? 0) * 10) / 10
        : levels[10].gustKmh,
  };

  const weights: Record<Exclude<AltitudeAGL, 10>, number> = {
    80: 0.75,
    120: 0.6,
    180: 0.45,
  };

  for (const alt of [80, 120, 180] as const) {
    const lvl = levels[alt];
    const w = weights[alt];
    const sFactor = 1 + (windScale - 1) * w;
    const gFactor = 1 + (gustScale - 1) * w;
    const nextSpeed =
      lvl.speedKmh != null ? Math.round(lvl.speedKmh * sFactor * 10) / 10 : null;
    const nextGust =
      lvl.gustKmh != null
        ? Math.round(
            Math.max(lvl.gustKmh * gFactor, nextSpeed ?? 0, out[10].gustKmh ?? 0) * 10
          ) / 10
        : null;
    out[alt] = {
      ...lvl,
      speedKmh: nextSpeed,
      gustKmh: nextGust,
    };
  }

  return out;
}
