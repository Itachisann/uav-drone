import type { LocalStationObservation } from './types';

const MAX_AGE_MS = 45 * 60 * 1000; // 45 minutes
const MAX_PLAUSIBLE_WIND_KMH = 180;

export interface StationFilterOptions {
  nowMs?: number;
  maxDistanceKm?: number;
  modelWind10Kmh?: number | null;
}

/**
 * Filters out stale, implausible, or likely wall-sheltered PWS/local anemometer readings.
 */
export function isReliableStationObservation(
  obs: LocalStationObservation,
  opts: StationFilterOptions = {}
): boolean {
  const { nowMs = Date.now(), maxDistanceKm = 25, modelWind10Kmh = null } = opts;

  if (obs.distanceKm > maxDistanceKm) return false;
  if (nowMs - obs.observedAt > MAX_AGE_MS) return false;
  if (obs.windKmh == null && obs.gustKmh == null) return false;

  if (obs.windKmh != null) {
    if (obs.windKmh < 0 || obs.windKmh > MAX_PLAUSIBLE_WIND_KMH) return false;
  }
  if (obs.gustKmh != null) {
    if (obs.gustKmh < 0 || obs.gustKmh > MAX_PLAUSIBLE_WIND_KMH * 1.3) return false;
    if (obs.windKmh != null && obs.gustKmh + 1 < obs.windKmh) return false;
  }

  // Likely dead/sheltered anemometer: reading 0.0 km/h while ICON-2I models strong wind (>= 18 km/h)
  if (
    obs.windKmh === 0 &&
    (obs.gustKmh == null || obs.gustKmh === 0) &&
    modelWind10Kmh != null &&
    modelWind10Kmh >= 18
  ) {
    return false;
  }

  return true;
}
