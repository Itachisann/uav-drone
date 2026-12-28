import type { HourlyPoint, Metar } from './types';

export interface CloudBaseOptions {
  cloud?: HourlyPoint['cloud'] | null;
  weatherCode?: number | null;
  precipitationMm?: number | null;
}

/**
 * Layer-aware cloud base height AGL (meters):
 * - Fog (WMO 45/48) -> 30 m AGL.
 * - Clear sky (total < 15% and low < 15%) -> null (no clouds present!).
 * - Low clouds (>= 15%) -> Espy LCL (T - Td) * 125 (adjusted slightly lower in active precip),
 *   clamped to the low-cloud layer [60, 2000] m.
 * - Mid clouds only (>= 15%, low < 15%) -> mid-troposphere [2000, 5500] m.
 * - High cirrus only (>= 15%, low & mid < 15%) -> 6500 m.
 * - Without cloud metadata (legacy 2-arg call) -> raw Espy LCL (T - Td) * 125.
 */
export function estimateCloudBaseM(
  tempC: number | null,
  dewPointC: number | null,
  options?: CloudBaseOptions
): number | null {
  const weatherCode = options?.weatherCode ?? null;
  if (weatherCode === 45 || weatherCode === 48) {
    return 30;
  }

  const lcl =
    tempC != null && dewPointC != null
      ? Math.round(Math.max(0, tempC - dewPointC) * 125)
      : null;

  const cloud = options?.cloud;
  if (!cloud) {
    return lcl;
  }

  const total = cloud.total;
  const low = cloud.low;
  const mid = cloud.mid;
  const high = cloud.high;

  // Clear or virtually clear sky: no cloud ceiling!
  if (total != null && total < 15 && (low == null || low < 15)) {
    return null;
  }

  // Real low cloud layer (< 2000 m AGL)
  if (low != null && low >= 15) {
    if (lcl == null) return 800;
    const precipFactor = (options?.precipitationMm ?? 0) > 0.1 ? 0.88 : 1.0;
    return Math.max(60, Math.min(2000, Math.round(lcl * precipFactor)));
  }

  // Only mid-level clouds (Altostratus / Altocumulus, 2000-6000 m AGL)
  if (mid != null && mid >= 15) {
    return Math.max(2000, Math.min(5500, lcl != null ? Math.max(2200, lcl) : 2800));
  }

  // Only high cirrus (> 6000 m AGL)
  if (high != null && high >= 15) {
    return 6500;
  }

  return lcl;
}

/**
 * Returns the lowest measured cloud base (meters AGL) from a real METAR report,
 * prioritizing significant ceiling layers (BKN/OVC/VV), then SCT, then FEW.
 */
export function metarCloudBaseM(metar: Metar | null | undefined): number | null {
  if (!metar || metar.clouds.length === 0) return null;
  const ceiling = metar.clouds
    .filter((c) => c.cover === 'BKN' || c.cover === 'OVC' || c.cover === 'VV')
    .sort((a, b) => a.baseFt - b.baseFt)[0];
  const layer =
    ceiling ??
    [...metar.clouds].sort((a, b) => a.baseFt - b.baseFt)[0];
  if (!layer) return null;
  return Math.round(layer.baseFt * 0.3048);
}

export interface VisibilityOptions {
  relativeHumidityPct?: number | null;
  boundaryLayerHeightM?: number | null;
  precipitationMm?: number | null;
  weatherCode?: number | null;
}

/**
 * Refines coarse model visibility (e.g. GFS often pinned at its 24.14 km ceiling)
 * using hygroscopic humidity extinction, shallow boundary-layer haze trapping,
 * precipitation attenuation, and fog WMO codes. Never inflates a lower model value.
 */
export function refineVisibilityM(
  rawVisibilityM: number | null,
  options?: VisibilityOptions
): number | null {
  const rh = options?.relativeHumidityPct ?? null;
  const blh = options?.boundaryLayerHeightM ?? null;
  const precipMm = options?.precipitationMm ?? null;
  const wmo = options?.weatherCode ?? null;

  if (rawVisibilityM == null && rh == null && wmo == null) return null;

  let est = rawVisibilityM ?? 24000;

  if (wmo === 45 || wmo === 48) {
    est = Math.min(est, 900);
  }

  if (rh != null && Number.isFinite(rh) && rh > 40) {
    const rhClamped = Math.max(40, Math.min(99, rh));
    let vRh = 24000 * Math.pow(Math.max(0.03, (100 - rhClamped) / 60), 0.72);
    if (blh != null && Number.isFinite(blh) && blh < 900) {
      const blhFactor = 0.72 + 0.28 * Math.min(1, Math.max(0, (blh - 150) / 750));
      vRh *= blhFactor;
    }
    est = Math.min(est, vRh);
  }

  if (precipMm != null && Number.isFinite(precipMm) && precipMm > 0.1) {
    const isSnow =
      wmo != null && ((wmo >= 71 && wmo <= 77) || wmo === 85 || wmo === 86);
    const vPrecip = isSnow
      ? 4500 / (1 + 1.8 * Math.pow(precipMm, 0.7))
      : 14000 / (1 + 1.4 * Math.pow(precipMm, 0.7));
    est = Math.min(est, vPrecip);
  }

  return Math.max(100, Math.round(est / 100) * 100);
}

export function dewPointSpreadC(
  tempC: number | null,
  dewPointC: number | null
): number | null {
  if (tempC == null || dewPointC == null) return null;
  return tempC - dewPointC;
}

export function isSevereWeatherCode(wmoCode: number | null): boolean {
  if (wmoCode == null) return false;
  // Thunderstorms (95, 96, 99), freezing rain/drizzle (56, 57, 66, 67), snow (71-77, 85-86)
  return (
    wmoCode >= 95 ||
    wmoCode === 56 ||
    wmoCode === 57 ||
    wmoCode === 66 ||
    wmoCode === 67 ||
    (wmoCode >= 71 && wmoCode <= 77) ||
    wmoCode === 85 ||
    wmoCode === 86
  );
}

export function wmoDescriptionIt(code: number | null): string {
  if (code == null) return 'N/D';
  const map: Record<number, string> = {
    0: 'Sereno',
    1: 'Prevalentemente sereno',
    2: 'Parzialmente nuvoloso',
    3: 'Coperto',
    45: 'Nebbia',
    48: 'Nebbia con brina',
    51: 'Pioviggine leggera',
    53: 'Pioviggine moderata',
    55: 'Pioviggine intensa',
    56: 'Pioviggine gelata',
    57: 'Pioviggine gelata intensa',
    61: 'Pioggia debole',
    63: 'Pioggia moderata',
    65: 'Pioggia forte',
    66: 'Pioggia gelata',
    67: 'Pioggia gelata forte',
    71: 'Neve debole',
    73: 'Neve moderata',
    75: 'Neve forte',
    77: 'Nevischio',
    80: 'Rovesci deboli',
    81: 'Rovesci moderati',
    82: 'Rovesci violenti',
    85: 'Rovesci di neve deboli',
    86: 'Rovesci di neve forti',
    95: 'Temporale',
    96: 'Temporale con grandine',
    99: 'Temporale forte con grandine',
  };
  return map[code] ?? `Meteo (${code})`;
}

export function kpToGScale(kp: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (kp >= 9) return 5;
  if (kp >= 8) return 4;
  if (kp >= 7) return 3;
  if (kp >= 6) return 2;
  if (kp >= 5) return 1;
  return 0;
}

export function wmoToSymbolAndColor(
  code: number | null,
  isDay = true
): { name: string; color: string } {
  if (code == null) return { name: isDay ? 'sun.max.fill' : 'moon.stars.fill', color: '#FFD60A' };
  if (code === 0) {
    return isDay
      ? { name: 'sun.max.fill', color: '#FFD60A' }
      : { name: 'moon.stars.fill', color: '#A5B4FC' };
  }
  if (code === 1 || code === 2) {
    return isDay
      ? { name: 'cloud.sun.fill', color: '#FFD60A' }
      : { name: 'cloud.moon.fill', color: '#A5B4FC' };
  }
  if (code === 3) return { name: 'cloud.fill', color: '#9BA6B8' };
  if (code === 45 || code === 48) return { name: 'cloud.fog.fill', color: '#9BA6B8' };
  if (code >= 51 && code <= 57) return { name: 'cloud.drizzle.fill', color: '#64D2FF' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    return { name: 'cloud.rain.fill', color: '#0A84FF' };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { name: 'cloud.snow.fill', color: '#E2E8F0' };
  }
  if (code >= 95) return { name: 'cloud.bolt.rain.fill', color: '#FF9F0A' };
  return { name: 'cloud.fill', color: '#9BA6B8' };
}
