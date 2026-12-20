import {
  interpolateAtEpoch,
  lerpAngleDeg,
  type HourlyPoint,
  type Minutely15Point,
} from '@/domain';

function makeHour(epochMs: number, speed10: number, gust10: number, dir: number): HourlyPoint {
  return {
    epochMs,
    time: new Date(epochMs).toISOString().slice(0, 16),
    isDay: true,
    weatherCode: 1,
    temperatureC: 15,
    apparentTemperatureC: 14,
    relativeHumidityPct: 60,
    dewPointC: 7,
    visibilityM: 12000,
    cloud: { total: 20, low: 10, mid: 10, high: 0 },
    cloudBaseM: 1500,
    precipitationProbabilityPct: 10,
    precipitationMm: 0,
    pressureMslHpa: 1015,
    surfacePressureHpa: 1000,
    capeJkg: 50,
    boundaryLayerHeightM: 900,
    modelConfidence: null,
    wind: {
      10: { altitude: 10, speedKmh: speed10, gustKmh: gust10, directionDeg: dir, speedEstimated: false, gustEstimated: false },
      80: { altitude: 80, speedKmh: speed10 * 1.4, gustKmh: gust10 * 1.2, directionDeg: dir, speedEstimated: false, gustEstimated: true },
      120: { altitude: 120, speedKmh: speed10 * 1.6, gustKmh: gust10 * 1.3, directionDeg: dir, speedEstimated: false, gustEstimated: true },
      180: { altitude: 180, speedKmh: speed10 * 1.8, gustKmh: gust10 * 1.4, directionDeg: dir, speedEstimated: false, gustEstimated: true },
    },
    source: 'italia_meteo_arpae_icon_2i',
  };
}

describe('interpolate', () => {
  it('interpolates compass angles across 350 -> 10 through 0', () => {
    expect(lerpAngleDeg(350, 10, 0.5)).toBeCloseTo(0, 5);
    expect(lerpAngleDeg(10, 350, 0.5)).toBeCloseTo(0, 5);
    expect(lerpAngleDeg(90, 180, 0.5)).toBeCloseTo(135, 5);
  });

  it('interpolates linearly between hourly points when minutely15 is absent', () => {
    const t0 = Date.UTC(2026, 5, 10, 10, 0);
    const t1 = Date.UTC(2026, 5, 10, 11, 0);
    const hourly = [makeHour(t0, 10, 20, 350), makeHour(t1, 20, 30, 10)];

    const res = interpolateAtEpoch(t0 + 30 * 60_000, hourly);
    expect(res).not.toBeNull();
    expect(res!.resolution).toBe('hourly');
    expect(res!.point.wind[10].speedKmh).toBeCloseTo(15, 4);
    expect(res!.point.wind[10].gustKmh).toBeCloseTo(25, 4);
    expect(res!.point.wind[10].directionDeg).toBeCloseTo(0, 4);
  });

  it('fuses minutely_15 data and flags resolution as 15min when covered', () => {
    const t0 = Date.UTC(2026, 5, 10, 10, 0);
    const t1 = Date.UTC(2026, 5, 10, 11, 0);
    const hourly = [makeHour(t0, 10, 20, 90), makeHour(t1, 10, 20, 90)];
    const m15: Minutely15Point[] = [
      { epochMs: t0, time: '2026-06-10T10:00', windSpeed10mKmh: 12, windGusts10mKmh: 24, precipitationMm: 0.2 },
      { epochMs: t0 + 15 * 60_000, time: '2026-06-10T10:15', windSpeed10mKmh: 16, windGusts10mKmh: 32, precipitationMm: 0.4 },
    ];

    const res = interpolateAtEpoch(t0 + 7.5 * 60_000, hourly, m15);
    expect(res).not.toBeNull();
    expect(res!.resolution).toBe('15min');
    expect(res!.point.wind[10].speedKmh).toBeCloseTo(14, 4);
    expect(res!.point.wind[10].gustKmh).toBeCloseTo(28, 4);
    expect(res!.point.precipitationMm).toBeCloseTo(1.2, 4); // 0.3 mm/15m * 4 = 1.2 mm/h
    // Upper level 80m should scale up coherently above base 14 km/h
    expect(res!.point.wind[80].speedKmh!).toBeGreaterThan(14);
  });
});
