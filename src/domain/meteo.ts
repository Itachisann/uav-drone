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
