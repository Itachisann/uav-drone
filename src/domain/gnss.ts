import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  propagate,
  radiansToDegrees,
  type SatRec,
} from 'satellite.js';
import type { Constellation, GeoPoint, GnssEstimate } from './types';

export type ConstellationSatMap = Record<Constellation, SatRec[]>;

const ALL_CONSTELLATIONS: readonly Constellation[] = [
  'GPS',
  'GALILEO',
  'GLONASS',
  'BEIDOU',
] as const;

function gradeGnssQuality(
  total: number,
  kp: number | null | undefined
): GnssEstimate['quality'] {
  const highKp = kp != null && kp >= 5;
  const severeKp = kp != null && kp >= 7;

  if (severeKp || total < 8) return 'POOR';
  if (highKp || total < 12) return 'FAIR';
  if (total < 18) return 'GOOD';
  return 'EXCELLENT';
}

/**
 * Computes real GNSS satellite visibility above the elevation mask using SGP4 propagation
 * of CelesTrak TLE elements.
 */
export function estimateGnssFromTle(
  sats: ConstellationSatMap,
  point: GeoPoint,
  epochMs: number,
  maskDeg: number,
  constellations: readonly Constellation[] = ALL_CONSTELLATIONS,
  kp?: number | null
): GnssEstimate {
  const date = new Date(epochMs);
  const gmst = gstime(date);
  const observerGd = {
    longitude: degreesToRadians(point.longitude),
    latitude: degreesToRadians(point.latitude),
    height: (point.elevationM ?? 0) / 1000,
  };

  const visible: Record<Constellation, number> = {
    GPS: 0,
    GALILEO: 0,
    GLONASS: 0,
    BEIDOU: 0,
  };

  let total = 0;

  for (const constellation of constellations) {
    const list = sats[constellation] ?? [];
    let count = 0;

    for (const satrec of list) {
      const pv = propagate(satrec, date);
      if (!pv || !pv.position || typeof pv.position === 'boolean') continue;
      const ecf = eciToEcf(pv.position, gmst);
      const look = ecfToLookAngles(observerGd, ecf);
      const elevDeg = radiansToDegrees(look.elevation);
      if (Number.isFinite(elevDeg) && elevDeg >= maskDeg) {
        count += 1;
      }
    }

    visible[constellation] = count;
    total += count;
  }

  return {
    epochMs,
    maskDeg,
    visible,
    total,
    quality: gradeGnssQuality(total, kp),
    source: 'sgp4',
  };
}

/**
 * Fallback statistical estimate for mid-latitudes (Italy ~36°–47°N) when TLE cache
 * has not been fetched yet.
 */
export function estimateGnssStatistical(
  epochMs: number,
  maskDeg: number,
  constellations: readonly Constellation[] = ALL_CONSTELLATIONS,
  kp?: number | null
): GnssEstimate {
  // Typical visible count per constellation at 42°N for 10° elevation mask
  const baseAt10: Record<Constellation, number> = {
    GPS: 9,
    GALILEO: 8,
    GLONASS: 7,
    BEIDOU: 9,
  };
  const maskFactor = maskDeg <= 10 ? 1 : maskDeg <= 20 ? 0.78 : 0.56;

  const visible: Record<Constellation, number> = {
    GPS: 0,
    GALILEO: 0,
    GLONASS: 0,
    BEIDOU: 0,
  };
  let total = 0;

  for (const c of constellations) {
    const count = Math.max(1, Math.round(baseAt10[c] * maskFactor));
    visible[c] = count;
    total += count;
  }

  return {
    epochMs,
    maskDeg,
    visible,
    total,
    quality: gradeGnssQuality(total, kp),
    source: 'statistical',
  };
}
