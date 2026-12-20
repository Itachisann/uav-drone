import {
  buildWindProfile10m,
  buildWindProfileExtended,
  calibrateWindWithLiveStation,
  EXTENDED_ALTITUDE_STEPS,
  TERRAIN_Z0,
  counihanAlpha,
  effectiveAlpha,
  estimateGustAtHeight,
  extrapolateWind,
  turbulenceAttenuation,
} from '@/domain/gust';

describe('gust & wind profile math', () => {
  it('computes turbulence attenuation A(z) monotonically decreasing with height', () => {
    const z0 = TERRAIN_Z0.open;
    const a10 = turbulenceAttenuation(10, z0);
    const a80 = turbulenceAttenuation(80, z0);
    const a120 = turbulenceAttenuation(120, z0);
    const a180 = turbulenceAttenuation(180, z0);

    expect(a10).toBe(1);
    expect(a80).toBeLessThan(a10);
    expect(a120).toBeLessThan(a80);
    expect(a180).toBeLessThan(a120);
    expect(a120).toBeCloseTo(0.7, 2);
  });

  it('estimates realistic 120m gust without naive linear overestimation', () => {
    const result = estimateGustAtHeight({
      wind10: 15,
      gust10: 25,
      windZ: 24,
      z: 120,
      z0: TERRAIN_Z0.open,
    });

    expect(result.estimatedWind).toBe(false);
    expect(result.windZ).toBe(24);
    expect(result.gustZ).toBeGreaterThan(34);
    expect(result.gustZ).toBeLessThan(36.5);
  });

  it('extrapolates missing windZ via Hellmann power law and marks estimatedWind=true', () => {
    const alpha = counihanAlpha(TERRAIN_Z0.rural);
    const expectedWind = extrapolateWind(12, 120, alpha);

    const result = estimateGustAtHeight({
      wind10: 12,
      gust10: 20,
      windZ: null,
      z: 120,
      z0: TERRAIN_Z0.rural,
    });

    expect(result.estimatedWind).toBe(true);
    expect(result.windZ).toBeCloseTo(expectedWind, 3);
    expect(result.gustZ).toBeGreaterThanOrEqual(result.windZ);
  });

  it('stabilizes gust factor in very light winds and never decays below gust10', () => {
    const result = estimateGustAtHeight({
      wind10: 1,
      gust10: 12,
      windZ: 6,
      z: 80,
      z0: TERRAIN_Z0.open,
    });

    expect(result.gustZ).toBeGreaterThanOrEqual(12);
    expect(Number.isFinite(result.gustZ)).toBe(true);
  });

  it('applies +10% safety margin in conservative mode', () => {
    const base = estimateGustAtHeight({
      wind10: 15,
      gust10: 25,
      windZ: 24,
      z: 120,
      z0: TERRAIN_Z0.open,
      conservative: false,
    });
    const cons = estimateGustAtHeight({
      wind10: 15,
      gust10: 25,
      windZ: 24,
      z: 120,
      z0: TERRAIN_Z0.open,
      conservative: true,
    });

    expect(cons.gustZ).toBeCloseTo(base.gustZ * 1.1, 4);
  });

  it('derives effective alpha from 10m and 80m winds', () => {
    expect(effectiveAlpha(10, 20, 80)).toBeCloseTo(Math.log(2) / Math.log(8), 4);
    expect(effectiveAlpha(1, 5, 80)).toBeNull();
  });

  it('builds a continuous 10m-step altitude profile (18 bands from 10m to 180m)', () => {
    const profile = buildWindProfile10m(
      {
        10: { speedKmh: 12, gustKmh: 20, directionDeg: 180 },
        80: { speedKmh: 18, gustKmh: 28, directionDeg: 190 },
        120: { speedKmh: 22, gustKmh: 33, directionDeg: 195 },
        180: { speedKmh: 26, gustKmh: 38, directionDeg: 200 },
      },
      TERRAIN_Z0.open
    );

    expect(profile).toHaveLength(18);
    expect(profile[0].altitudeM).toBe(10);
    expect(profile[0].isNativeLevel).toBe(true);
    expect(profile[4].altitudeM).toBe(50);
    expect(profile[4].isNativeLevel).toBe(false);
    expect(profile[4].speedKmh).toBeGreaterThan(12);
    expect(profile[4].speedKmh).toBeLessThan(18);
    expect(profile[17].altitudeM).toBe(180);
    expect(profile[17].isNativeLevel).toBe(true);
  });

  it('increases aloft gust transport under high daytime CAPE vs stable night BLH', () => {
    const stableNight = estimateGustAtHeight({
      wind10: 14,
      gust10: 26,
      windZ: 24,
      z: 120,
      z0: TERRAIN_Z0.open,
      isDay: false,
      capeJkg: 0,
      boundaryLayerHeightM: 200,
    });
    const convectiveDay = estimateGustAtHeight({
      wind10: 14,
      gust10: 26,
      windZ: 24,
      z: 120,
      z0: TERRAIN_Z0.open,
      isDay: true,
      capeJkg: 800,
      boundaryLayerHeightM: 1400,
    });

    expect(convectiveDay.gustZ).toBeGreaterThan(stableNight.gustZ);
  });

  it('calibrates upper levels conservatively when a live ground station measures stronger gusts', () => {
    const base = {
      10: { speedKmh: 10, gustKmh: 16 },
      80: { speedKmh: 16, gustKmh: 24 },
      120: { speedKmh: 19, gustKmh: 27 },
      180: { speedKmh: 22, gustKmh: 30 },
    };
    const calibrated = calibrateWindWithLiveStation(base, 14, 24);

    expect(calibrated[10].gustKmh).toBe(24);
    expect(calibrated[80].gustKmh!).toBeGreaterThan(24);
    expect(calibrated[120].gustKmh!).toBeGreaterThan(27);
    const calmer = calibrateWindWithLiveStation(base, 5, 8);
    expect(calmer).toBe(base);
  });

  it('builds extended altitude profile 10..20..180 (step 20), 200..1000 (step 100), 1500..5000 with lapse-rate temperature', () => {
    const profile = buildWindProfileExtended(
      {
        10: { speedKmh: 10, gustKmh: 18, directionDeg: 180 },
        80: { speedKmh: 16, gustKmh: 24, directionDeg: 190 },
        120: { speedKmh: 19, gustKmh: 28, directionDeg: 195 },
        180: { speedKmh: 22, gustKmh: 32, directionDeg: 200 },
      },
      TERRAIN_Z0.open,
      false,
      15,
      60
    );

    expect(profile.map((p) => p.altitudeM)).toEqual(EXTENDED_ALTITUDE_STEPS);
    expect(profile).toHaveLength(24);
    expect(profile[0].altitudeM).toBe(10);
    expect(profile[0].temperatureC).toBe(15);
    expect(profile[1].altitudeM).toBe(20);
    expect(profile[9].altitudeM).toBe(180);
    expect(profile[10].altitudeM).toBe(200);
    expect(profile[18].altitudeM).toBe(1000);
    expect(profile[18].temperatureC!).toBeCloseTo(8.6, 1);
    expect(profile[23].altitudeM).toBe(5000);
    expect(profile[23].temperatureC!).toBeLessThan(0);
    expect(profile[23].speedKmh).toBeGreaterThan(profile[18].speedKmh);
  });
});
