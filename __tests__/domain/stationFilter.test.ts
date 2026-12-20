import { isReliableStationObservation } from '@/domain/stationFilter';
import type { LocalStationObservation } from '@/domain/types';

const NOW = Date.parse('2026-12-20T15:00:00Z');

function makeObs(
  patch: Partial<LocalStationObservation> = {}
): LocalStationObservation {
  return {
    id: 'imn-1',
    name: 'Amelia (TR)',
    network: 'ITALIA_METEO_NETWORK',
    distanceKm: 4.2,
    altitudeM: 406,
    observedAt: NOW - 5 * 60 * 1000,
    windKmh: 12,
    gustKmh: 19,
    windDirDeg: 210,
    temperatureC: 11,
    humidityPct: 72,
    pressureHpa: 1016,
    rainRateMmH: 0,
    attribution: 'Italia Meteo Network (CC BY 4.0)',
    ...patch,
  };
}

describe('local weather station anti-outlier filter', () => {
  it('accepts fresh, plausible local station readings within 25 km', () => {
    expect(
      isReliableStationObservation(makeObs(), { nowMs: NOW, modelWind10Kmh: 14 })
    ).toBe(true);
  });

  it('rejects stations farther than maxDistanceKm or stale > 45 min', () => {
    expect(
      isReliableStationObservation(makeObs({ distanceKm: 30 }), { nowMs: NOW })
    ).toBe(false);
    expect(
      isReliableStationObservation(
        makeObs({ observedAt: NOW - 60 * 60 * 1000 }),
        { nowMs: NOW }
      )
    ).toBe(false);
  });

  it('rejects dead/wall-sheltered anemometers reading 0 when ICON-2I models strong wind', () => {
    expect(
      isReliableStationObservation(makeObs({ windKmh: 0, gustKmh: 0 }), {
        nowMs: NOW,
        modelWind10Kmh: 22,
      })
    ).toBe(false);

    // Legitimate calm wind when model also predicts calm
    expect(
      isReliableStationObservation(makeObs({ windKmh: 0, gustKmh: 0 }), {
        nowMs: NOW,
        modelWind10Kmh: 4,
      })
    ).toBe(true);
  });

  it('rejects impossible readings (gust < mean wind or > 180 km/h)', () => {
    expect(
      isReliableStationObservation(makeObs({ windKmh: 25, gustKmh: 10 }), {
        nowMs: NOW,
      })
    ).toBe(false);
    expect(
      isReliableStationObservation(makeObs({ windKmh: 220, gustKmh: 240 }), {
        nowMs: NOW,
      })
    ).toBe(false);
  });
});
