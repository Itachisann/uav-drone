/**
 * Espy approximation for convective cloud base height AGL in meters:
 * cloudBaseM ≈ (T - Td) * 125
 */
export function estimateCloudBaseM(
  tempC: number | null,
  dewPointC: number | null
): number | null {
  if (tempC == null || dewPointC == null) return null;
  const spread = Math.max(0, tempC - dewPointC);
  return Math.round(spread * 125);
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
