import { haversineKm } from '@/domain/geo';
import {
  convertWind,
  degreesToCompass,
  formatVisibility,
  formatWind,
} from '@/domain/units';

describe('units & geo helpers', () => {
  it('converts wind speed accurately between km/h, m/s and knots', () => {
    expect(convertWind(36, 'ms')).toBeCloseTo(10, 4);
    expect(convertWind(18.52, 'kn')).toBeCloseTo(10, 4);
    expect(formatWind(36, 'ms')).toBe('10.0 m/s');
    expect(formatWind(25, 'kmh')).toBe('25 km/h');
  });

  it('maps degrees to compass labels', () => {
    expect(degreesToCompass(0)).toBe('N');
    expect(degreesToCompass(90)).toBe('E');
    expect(degreesToCompass(225)).toBe('SW');
    expect(degreesToCompass(360)).toBe('N');
  });

  it('formats visibility cleanly', () => {
    expect(formatVisibility(24140)).toBe('24 km');
    expect(formatVisibility(12000)).toBe('12 km');
    expect(formatVisibility(4500)).toBe('4.5 km');
    expect(formatVisibility(800)).toBe('800 m');
  });

  it('calculates haversine distance between Rome and Milan (~477 km)', () => {
    const km = haversineKm(
      { latitude: 41.9028, longitude: 12.4964 },
      { latitude: 45.4642, longitude: 9.19 }
    );
    expect(km).toBeGreaterThan(470);
    expect(km).toBeLessThan(485);
  });
});
