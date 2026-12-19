import { deriveLimits, resolveLimits } from '@/domain/droneLimits';
import type { DroneCatalog, DroneSpec } from '@/domain/types';

const MINI_4_PRO: DroneSpec = {
  id: 'dji-mini-4-pro',
  brand: 'DJI',
  name: 'DJI Mini 4 Pro',
  series: 'MINI',
  uasClass: 'C0',
  takeoffWeightG: 249,
  maxWindResistanceMs: 10.7,
  maxHorizontalSpeedMs: 16,
  maxServiceCeilingM: 4000,
  operatingTempC: [-10, 40],
  maxFlightTimeMin: 34,
  gnss: ['GPS', 'GALILEO', 'BEIDOU'],
  ipRating: null,
  sourceUrl: 'https://www.dji.com/global/mini-4-pro/specs',
  verifiedAt: '2026-12-19',
};

const MATRICE_IP55: DroneSpec = {
  ...MINI_4_PRO,
  id: 'dji-matrice-350-rtk',
  name: 'DJI Matrice 350 RTK',
  series: 'MATRICE',
  uasClass: 'C3',
  takeoffWeightG: 6470,
  maxWindResistanceMs: 12,
  ipRating: 'IP55',
};

describe('DJI drone limit derivation', () => {
  it('derives 25 km/h wind and 33 km/h gust limits for Level 5 (10.7 m/s) sub-250g drone', () => {
    const limits = deriveLimits(MINI_4_PRO);
    expect(limits.maxWindKmh).toBe(25);
    expect(limits.maxGustKmh).toBe(33);
    expect(limits.minTempC).toBe(-10);
    expect(limits.maxTempC).toBe(40);
    expect(limits.maxPrecipMm).toBe(0.1);
    expect(limits.constellations).toEqual(['GPS', 'GALILEO', 'BEIDOU']);
  });

  it('increases rain tolerance for IP55 rated drones', () => {
    const limits = deriveLimits(MATRICE_IP55);
    expect(limits.maxPrecipProbabilityPct).toBe(70);
    expect(limits.maxPrecipMm).toBe(2);
  });

  it('applies user overrides over derived spec limits', () => {
    const catalog: DroneCatalog = {
      schemaVersion: 1,
      updatedAt: '2026-12-19',
      drones: [MINI_4_PRO],
    };

    const resolved = resolveLimits(
      {
        id: 'p1',
        specId: 'dji-mini-4-pro',
        overrides: { maxWindKmh: 20, maxKp: 4 },
      },
      catalog
    );

    expect(resolved.maxWindKmh).toBe(20);
    expect(resolved.maxKp).toBe(4);
    expect(resolved.maxGustKmh).toBe(33);
  });
});
