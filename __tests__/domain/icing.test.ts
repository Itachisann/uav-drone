import { assessIcingAndCondensation } from '@/domain/icing';

describe('assessIcingAndCondensation', () => {
  it('returns NONE for warm dry summer air', () => {
    const res = assessIcingAndCondensation({
      tempSurfaceC: 24,
      dewPointSurfaceC: 11,
      relativeHumidityPct: 44,
      altitudeAglM: 80,
      precipitationMm: 0,
      cloudBaseM: 1600,
      weatherCode: 0,
    });

    expect(res.icingRisk).toBe('NONE');
    expect(res.icingStatus).toBe('GO');
    expect(res.condensationRisk).toBe('NONE');
    expect(res.condensationStatus).toBe('GO');
    expect(res.overallStatus).toBe('GO');
    expect(res.tempAtAltC).toBeCloseTo(23.5, 1);
  });

  it('flags HIGH / NO_GO propeller icing on freezing rain WMO code', () => {
    const res = assessIcingAndCondensation({
      tempSurfaceC: 1.5,
      dewPointSurfaceC: 1.0,
      relativeHumidityPct: 96,
      altitudeAglM: 80,
      precipitationMm: 1.2,
      cloudBaseM: 120,
      weatherCode: 66,
    });

    expect(res.icingRisk).toBe('HIGH');
    expect(res.icingStatus).toBe('NO_GO');
    expect(res.overallStatus).toBe('NO_GO');
  });

  it('detects altitude lapse-rate icing risk when surface is above 0°C but altitude drops below 0°C in humid air', () => {
    const res = assessIcingAndCondensation({
      tempSurfaceC: 0.6,
      dewPointSurfaceC: -0.2,
      relativeHumidityPct: 94,
      altitudeAglM: 120,
      precipitationMm: 0,
      cloudBaseM: 180,
      weatherCode: 3,
    });

    // 0.6 - 120 * 0.0065 = -0.18 -> -0.2 °C
    expect(res.tempAtAltC).toBeLessThanOrEqual(0);
    expect(res.icingRisk).toBe('HIGH');
    expect(res.icingStatus).toBe('NO_GO');
  });

  it('flags MODERATE / CAUTION icing around +2°C with high humidity', () => {
    const res = assessIcingAndCondensation({
      tempSurfaceC: 2.5,
      dewPointSurfaceC: 1.4,
      relativeHumidityPct: 92,
      altitudeAglM: 80,
      precipitationMm: 0,
      cloudBaseM: 220,
      weatherCode: 3,
    });

    expect(res.icingRisk).toBe('MODERATE');
    expect(res.icingStatus).toBe('CAUTION');
  });

  it('flags HIGH / CAUTION lens condensation risk in warm fog without icing risk', () => {
    const res = assessIcingAndCondensation({
      tempSurfaceC: 14,
      dewPointSurfaceC: 13.5,
      relativeHumidityPct: 97,
      altitudeAglM: 80,
      precipitationMm: 0,
      cloudBaseM: 60,
      weatherCode: 45,
    });

    expect(res.icingRisk).toBe('NONE');
    expect(res.icingStatus).toBe('GO');
    expect(res.condensationRisk).toBe('HIGH');
    expect(res.condensationStatus).toBe('CAUTION');
    expect(res.overallStatus).toBe('CAUTION');
  });
});
