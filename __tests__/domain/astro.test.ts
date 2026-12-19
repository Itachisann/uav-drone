import { computeDailySun, solarElevationDeg } from '@/domain/astro';

const ROME = { latitude: 41.9028, longitude: 12.4964 };

describe('solar astronomy (astro.ts)', () => {
  it('computes accurate summer solstice ephemeris ordering for Rome', () => {
    const sun = computeDailySun(ROME, '2026-06-21');

    expect(sun.nauticalDawn).toBeLessThan(sun.civilDawn);
    expect(sun.civilDawn).toBeLessThan(sun.sunrise);
    expect(sun.sunrise).toBeLessThan(sun.solarNoon);
    expect(sun.solarNoon).toBeLessThan(sun.sunset);
    expect(sun.sunset).toBeLessThan(sun.civilDusk);
    expect(sun.civilDusk).toBeLessThan(sun.nauticalDusk);

    // Golden & blue hour bounds
    expect(sun.blueMorning[0]).toBe(sun.civilDawn);
    expect(sun.blueMorning[1]).toBe(sun.goldenMorning[0]);
    expect(sun.goldenMorning[1]).toBeGreaterThan(sun.sunrise);
    expect(sun.goldenEvening[0]).toBeLessThan(sun.sunset);
    expect(sun.goldenEvening[1]).toBe(sun.blueEvening[0]);
    expect(sun.blueEvening[1]).toBe(sun.civilDusk);

    // Day length in Rome on summer solstice is ~15h 14m
    const dayLengthHours = (sun.sunset - sun.sunrise) / 3_600_000;
    expect(dayLengthHours).toBeGreaterThan(15.0);
    expect(dayLengthHours).toBeLessThan(15.5);
  });

  it('computes positive solar elevation near solar noon and negative at midnight', () => {
    const sun = computeDailySun(ROME, '2026-06-21');
    const noonElev = solarElevationDeg(ROME, sun.solarNoon);
    const midnightElev = solarElevationDeg(ROME, Date.parse('2026-06-21T00:00:00Z'));

    expect(noonElev).toBeGreaterThan(70);
    expect(midnightElev).toBeLessThan(-20);
  });
});
