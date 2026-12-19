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
  const gz = 1 + (g10 - 1) * turbulenceAttenuation(input.z, input.z0);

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
