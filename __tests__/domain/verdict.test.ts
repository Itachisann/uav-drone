import { DEFAULT_FLIGHT_LIMITS } from '@/domain/droneLimits';
import {
  computeVerdict,
  findBestFlyableWindows,
  findFlyableWindows,
} from '@/domain/verdict';
import type { GnssEstimate, HourlyPoint } from '@/domain/types';

function makeHour(overrides: Partial<HourlyPoint> = {}): HourlyPoint {
  return {
    epochMs: Date.parse('2026-06-21T10:00:00Z'),
    time: '2026-06-21T12:00',
    isDay: true,
    weatherCode: 0,
    temperatureC: 22,
    apparentTemperatureC: 22,
    relativeHumidityPct: 50,
    dewPointC: 11,
    visibilityM: 15000,
    cloud: { total: 10, low: 5, mid: 5, high: 0 },
    cloudBaseM: 1375,
    precipitationProbabilityPct: 0,
    precipitationMm: 0,
    pressureMslHpa: 1018,
    surfacePressureHpa: 1015,
    capeJkg: 120,
    boundaryLayerHeightM: 900,
    modelConfidence: { level: 'HIGH', spreadKmh: 2.5, modelsCompared: 4 },
    wind: {
      10: { altitude: 10, speedKmh: 8, directionDeg: 180, gustKmh: 12, speedEstimated: false, gustEstimated: false },
      80: { altitude: 80, speedKmh: 11, directionDeg: 185, gustKmh: 15, speedEstimated: false, gustEstimated: true },
      120: { altitude: 120, speedKmh: 13, directionDeg: 190, gustKmh: 18, speedEstimated: false, gustEstimated: true },
      180: { altitude: 180, speedKmh: 15, directionDeg: 195, gustKmh: 20, speedEstimated: false, gustEstimated: true },
    },
    source: 'italia_meteo_arpae_icon_2i',
    ...overrides,
  };
}

const GOOD_GNSS: GnssEstimate = {
  epochMs: Date.parse('2026-06-21T10:00:00Z'),
  maskDeg: 10,
  visible: { GPS: 9, GALILEO: 8, GLONASS: 7, BEIDOU: 8 },
  total: 32,
  quality: 'EXCELLENT',
  source: 'sgp4',
};

describe('verdict engine', () => {
  it('returns GO in clean daytime flying conditions', () => {
    const verdict = computeVerdict({
      hour: makeHour(),
      altitude: 120,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 2,
      gnss: GOOD_GNSS,
    });

    expect(verdict.status).toBe('GO');
    expect(verdict.blocking).toHaveLength(0);
  });

  it('returns CAUTION when altitude exceeds 120m Open Category limit', () => {
    const verdict = computeVerdict({
      hour: makeHour(),
      altitude: 180,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 2,
      gnss: GOOD_GNSS,
    });

    expect(verdict.status).toBe('CAUTION');
    expect(verdict.blocking.some((c) => c.key === 'altitudeLegal')).toBe(true);
  });

  it('returns NO_GO when gusts at selected altitude exceed drone limit', () => {
    const hour = makeHour();
    hour.wind[120].gustKmh = 38;

    const verdict = computeVerdict({
      hour,
      altitude: 120,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 2,
      gnss: GOOD_GNSS,
    });

    expect(verdict.status).toBe('NO_GO');
    expect(verdict.blocking.some((c) => c.key === 'gust')).toBe(true);
  });

  it('returns NO_GO on thunderstorm WMO code regardless of wind', () => {
    const verdict = computeVerdict({
      hour: makeHour({ weatherCode: 95 }),
      altitude: 80,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 1,
      gnss: GOOD_GNSS,
    });

    expect(verdict.status).toBe('NO_GO');
    expect(verdict.blocking.some((c) => c.key === 'storm')).toBe(true);
  });

  it('attaches night flight advisory without downgrading GO to CAUTION', () => {
    const verdict = computeVerdict({
      hour: makeHour({ isDay: false }),
      altitude: 80,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 1,
      gnss: GOOD_GNSS,
    });

    expect(verdict.status).toBe('GO');
    expect(verdict.blocking.some((c) => c.key === 'daylight')).toBe(false);
    expect(verdict.checks.some((c) => c.key === 'daylight')).toBe(true);
  });

  it('flags high convective CAPE and low multi-model confidence as CAUTION', () => {
    const verdict = computeVerdict({
      hour: makeHour({
        capeJkg: 1600,
        modelConfidence: { level: 'LOW', spreadKmh: 15, modelsCompared: 4 },
      }),
      altitude: 80,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 1,
      gnss: GOOD_GNSS,
    });

    expect(verdict.status).toBe('CAUTION');
    expect(verdict.blocking.some((c) => c.key === 'convection')).toBe(true);
    expect(verdict.blocking.some((c) => c.key === 'modelDivergence')).toBe(true);
  });

  it('overrides green forecast to NO_GO when a nearby live station measures dangerous gusts', () => {
    const verdict = computeVerdict({
      hour: makeHour(),
      altitude: 120,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 2,
      gnss: GOOD_GNSS,
      liveObservation: {
        id: 'syn-amelia',
        name: 'Amelia (TR)',
        network: 'SYNOPTIC',
        distanceKm: 3.1,
        altitudeM: 406,
        observedAt: Date.parse('2026-06-21T10:00:00Z'),
        windKmh: 22,
        gustKmh: 38,
        windDirDeg: 210,
        temperatureC: 21,
        humidityPct: 50,
        pressureHpa: 1015,
        rainRateMmH: 0,
        attribution: 'MeteoNetwork (rete WMO)',
      },
    });

    expect(verdict.status).toBe('NO_GO');
    expect(verdict.blocking.some((c) => c.key === 'liveWindOverride')).toBe(true);
  });

  it('groups consecutive flyable hours into continuous windows', () => {
    const base = Date.parse('2026-06-21T08:00:00Z');
    const statuses: ('GO' | 'CAUTION' | 'NO_GO')[] = [
      'NO_GO',
      'GO',
      'GO',
      'CAUTION',
      'NO_GO',
      'GO',
    ];
    const verdicts = statuses.map((status, idx) => ({
      status,
      altitude: 120 as const,
      epochMs: base + idx * 3_600_000,
      checks: [],
      blocking: [],
    }));

    const windows = findFlyableWindows(verdicts);
    expect(windows).toHaveLength(2);
    expect(windows[0].status).toBe('CAUTION');
    expect(windows[0].endMs - windows[0].startMs).toBe(3 * 3_600_000);
    expect(windows[1].status).toBe('GO');
    expect(windows[1].endMs - windows[1].startMs).toBe(3_600_000);
  });

  it('requires at least 130 m cloud base (+50 m margin) for 80 m flight and rounds decimal estimates', () => {
    const verdict = computeVerdict({
      hour: makeHour({ cloudBaseM: 124.7 }),
      altitude: 80,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 2,
      gnss: GOOD_GNSS,
    });

    const cloudCheck = verdict.checks.find((c) => c.key === 'cloudBase');
    expect(cloudCheck?.limit).toBe(130);
    expect(cloudCheck?.status).toBe('NO_GO');
    expect(cloudCheck?.message).toContain('125 m');
    expect(cloudCheck?.message).not.toContain('124.7');
  });

  it('ranks calm daytime GO windows above windy nighttime CAUTION windows', () => {
    const t0 = Date.parse('2026-06-21T01:00:00Z');
    const nightCautionHour = makeHour({
      epochMs: t0,
      time: '2026-06-21T03:00',
      isDay: false,
      wind: {
        10: { altitude: 10, speedKmh: 16, directionDeg: 180, gustKmh: 28, speedEstimated: false, gustEstimated: false },
        80: { altitude: 80, speedKmh: 20, directionDeg: 180, gustKmh: 31, speedEstimated: false, gustEstimated: true },
        120: { altitude: 120, speedKmh: 22, directionDeg: 180, gustKmh: 32, speedEstimated: false, gustEstimated: true },
        180: { altitude: 180, speedKmh: 24, directionDeg: 180, gustKmh: 35, speedEstimated: false, gustEstimated: true },
      },
    });
    const dayGoHour = makeHour({
      epochMs: t0 + 9 * 3_600_000,
      time: '2026-06-21T12:00',
      isDay: true,
    });

    const v1 = computeVerdict({
      hour: nightCautionHour,
      altitude: 80,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 2,
      gnss: GOOD_GNSS,
    });
    const v2 = computeVerdict({
      hour: dayGoHour,
      altitude: 80,
      limits: DEFAULT_FLIGHT_LIMITS,
      kp: 2,
      gnss: GOOD_GNSS,
    });

    const ranked = findBestFlyableWindows(
      [v1, v2],
      3_600_000,
      [nightCautionHour, dayGoHour],
      DEFAULT_FLIGHT_LIMITS
    );
    expect(ranked).toHaveLength(2);
    expect(ranked[0].status).toBe('GO');
    expect(ranked[0].startMs).toBe(dayGoHour.epochMs);
    expect((ranked[0].qualityScore ?? 0)).toBeGreaterThan(ranked[1].qualityScore ?? 0);
  });
});
