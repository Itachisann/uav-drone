import { findNearestStations } from '@/api/aviationWeather';
import { BUNDLED_DRONE_CATALOG } from '@/api/droneCatalog';

describe('Italian METAR station lookup & bundled DJI catalog', () => {
  it('returns Rome airports as nearest stations for Rome center', () => {
    const stations = findNearestStations({ latitude: 41.9028, longitude: 12.4964 }, 3);
    const icaos = stations.map((s) => s.icao);
    expect(icaos).toContain('LIRU');
    expect(icaos).toContain('LIRA');
  });

  it('validates the bundled DJI drone catalog with Zod', () => {
    expect(BUNDLED_DRONE_CATALOG.drones.length).toBeGreaterThanOrEqual(10);
    expect(
      BUNDLED_DRONE_CATALOG.drones.some((d) => d.id === 'dji-mini-4-pro')
    ).toBe(true);
    expect(
      BUNDLED_DRONE_CATALOG.drones.some((d) => d.id === 'dji-lito-1')
    ).toBe(true);
  });
});
