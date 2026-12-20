import type { DailySun, GeoPoint } from './types';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const MS_PER_DAY = 86_400_000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = 23.4397 * DEG2RAD;

function toJulian(epochMs: number): number {
  return epochMs / MS_PER_DAY - 0.5 + J1970;
}

function fromJulian(julian: number): number {
  return (julian + 0.5 - J1970) * MS_PER_DAY;
}

function toDays(epochMs: number): number {
  return toJulian(epochMs) - J2000;
}

function solarMeanAnomaly(days: number): number {
  return DEG2RAD * (357.5291 + 0.98560028 * days);
}

function eclipticLongitude(meanAnomaly: number): number {
  const c =
    DEG2RAD *
    (1.9148 * Math.sin(meanAnomaly) +
      0.02 * Math.sin(2 * meanAnomaly) +
      0.0003 * Math.sin(3 * meanAnomaly));
  const perihelion = DEG2RAD * 102.9372;
  return meanAnomaly + c + perihelion + Math.PI;
}

function declination(eclLng: number): number {
  return Math.asin(Math.sin(OBLIQUITY) * Math.sin(eclLng));
}

function julianCycle(days: number, lngWestRad: number): number {
  return Math.round(days - 0.0009 - lngWestRad / (2 * Math.PI));
}

function approxTransit(ht: number, lngWestRad: number, n: number): number {
  return 0.0009 + (ht + lngWestRad) / (2 * Math.PI) + n;
}

function solarTransitJ(ds: number, meanAnomaly: number, eclLng: number): number {
  return (
    J2000 +
    ds +
    0.0053 * Math.sin(meanAnomaly) -
    0.0069 * Math.sin(2 * eclLng)
  );
}

function hourAngle(altRad: number, latRad: number, decRad: number): number {
  const cosH =
    (Math.sin(altRad) - Math.sin(latRad) * Math.sin(decRad)) /
    (Math.cos(latRad) * Math.cos(decRad));
  if (cosH >= 1) return 0;
  if (cosH <= -1) return Math.PI;
  return Math.acos(cosH);
}

/**
 * Computes solar elevation angle (degrees) at a given epoch and location.
 */
export function solarElevationDeg(point: GeoPoint, epochMs: number): number {
  const lw = -point.longitude * DEG2RAD;
  const phi = point.latitude * DEG2RAD;
  const d = toDays(epochMs);
  const m = solarMeanAnomaly(d);
  const l = eclipticLongitude(m);
  const dec = declination(l);
  const ra = Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY), Math.cos(l));
  const sidereal = DEG2RAD * (280.16 + 360.9856235 * d) - lw;
  const h = sidereal - ra;
  const sinAlt =
    Math.sin(phi) * Math.sin(dec) +
    Math.cos(phi) * Math.cos(dec) * Math.cos(h);
  return Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD2DEG;
}

/**
 * Computes solar compass azimuth (degrees clockwise from True North, 0..360°)
 * at a given epoch and location.
 */
export function solarAzimuthDeg(point: GeoPoint, epochMs: number): number {
  const lw = -point.longitude * DEG2RAD;
  const phi = point.latitude * DEG2RAD;
  const d = toDays(epochMs);
  const m = solarMeanAnomaly(d);
  const l = eclipticLongitude(m);
  const dec = declination(l);
  const ra = Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY), Math.cos(l));
  const sidereal = DEG2RAD * (280.16 + 360.9856235 * d) - lw;
  const h = sidereal - ra;
  const azFromSouth = Math.atan2(
    Math.sin(h),
    Math.cos(h) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)
  );
  return (((azFromSouth * RAD2DEG + 180) % 360) + 360) % 360;
}

/**
 * Computes daily solar ephemeris (sunrise, sunset, civil/nautical twilight,
 * golden hour [-4°..+6°], blue hour [-6°..-4°], solar noon) for a YYYY-MM-DD date.
 */
export function computeDailySun(point: GeoPoint, dateIso: string): DailySun {
  // Reference local midday UTC for the calendar date
  const middayMs = Date.parse(`${dateIso}T12:00:00Z`);
  const lw = -point.longitude * DEG2RAD;
  const phi = point.latitude * DEG2RAD;
  const d = toDays(middayMs);
  const n = julianCycle(d, lw);
  const ds = approxTransit(0, lw, n);
  const m = solarMeanAnomaly(ds);
  const l = eclipticLongitude(m);
  const dec = declination(l);
  const jNoon = solarTransitJ(ds, m, l);

  const timeForAngle = (angleDeg: number): [number, number] => {
    const w = hourAngle(angleDeg * DEG2RAD, phi, dec);
    const a = approxTransit(w, lw, n);
    const jSet = solarTransitJ(a, m, l);
    const jRise = jNoon - (jSet - jNoon);
    return [Math.round(fromJulian(jRise)), Math.round(fromJulian(jSet))];
  };

  const [sunrise, sunset] = timeForAngle(-0.833);
  const [civilDawn, civilDusk] = timeForAngle(-6);
  const [nauticalDawn, nauticalDusk] = timeForAngle(-12);
  const [blueEndMorning, blueStartEvening] = timeForAngle(-4);
  const [goldenEndMorning, goldenStartEvening] = timeForAngle(6);

  return {
    date: dateIso,
    sunrise,
    sunset,
    civilDawn,
    civilDusk,
    nauticalDawn,
    nauticalDusk,
    blueMorning: [civilDawn, blueEndMorning],
    blueEvening: [blueStartEvening, civilDusk],
    goldenMorning: [blueEndMorning, goldenEndMorning],
    goldenEvening: [goldenStartEvening, blueStartEvening],
    solarNoon: Math.round(fromJulian(jNoon)),
  };
}
