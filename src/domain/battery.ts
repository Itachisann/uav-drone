import type { FlightStatus } from './types';

export interface FlightTimeParams {
  /** Manufacturer lab hover/flight time in minutes (e.g. 34 min for Mini 4 Pro) */
  nominalFlightTimeMin: number;
  /** Air temperature in °C (at flight altitude or surface) */
  tempC: number | null;
  /** Sustained wind speed in km/h at selected altitude */
  windSpeedKmh: number | null;
  /** Wind gusts in km/h at selected altitude */
  gustKmh: number | null;
  /** Drone max horizontal speed in km/h (used to normalize wind load) */
  maxHorizontalSpeedKmh: number;
  /** Total flight altitude above mean sea level (ground elevation + AGL) in meters */
  elevationMslM?: number;
  /** Landing / RTH safety reserve fraction (default 0.20 = 20%) */
  reserveRatio?: number;
}

export interface FlightTimeEstimate {
  /** Realistic safe flight time in minutes (excluding RTH reserve) */
  estimatedMin: number;
  /** Manufacturer nominal spec in minutes */
  nominalMin: number;
  /** Usable baseline minutes after RTH reserve, before weather losses */
  usableBaselineMin: number;
  /** RTH safety reserve percentage (e.g. 20) */
  reservePct: number;
  /** LiPo cold/heat efficiency penalty percentage (0..55) */
  tempPenaltyPct: number;
  /** Wind & gusts drag penalty percentage (0..55) */
  windPenaltyPct: number;
  /** High-altitude thin-air penalty percentage (0..20) */
  altitudePenaltyPct: number;
  /** Combined weather loss percentage relative to usable baseline */
  totalWeatherLossPct: number;
  /** Safety status for battery endurance */
  status: FlightStatus;
  /** Practical Italian pilot advice */
  advice: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Piecewise-linear LiPo/LiHV usable capacity factor as a function of ambient temperature (°C).
 * Below 15 °C internal resistance rises and usable Wh drop noticeably.
 */
function temperatureEfficiencyFactor(tempC: number | null): number {
  if (tempC == null) return 1;
  if (tempC >= 15 && tempC <= 35) return 1;
  if (tempC > 35) {
    // Mild thermal derating above 35 °C
    return clamp(1 - (tempC - 35) * 0.01, 0.9, 1);
  }

  // Cold LiPo curve: (15°C→1.00), (10°C→0.94), (5°C→0.86), (0°C→0.76), (-5°C→0.65), (-10°C→0.54)
  const knots: readonly [number, number][] = [
    [-15, 0.45],
    [-10, 0.54],
    [-5, 0.65],
    [0, 0.76],
    [5, 0.86],
    [10, 0.94],
    [15, 1.0],
  ];

  if (tempC <= knots[0][0]) return knots[0][1];
  for (let i = 0; i < knots.length - 1; i++) {
    const [t0, f0] = knots[i];
    const [t1, f1] = knots[i + 1];
    if (tempC >= t0 && tempC <= t1) {
      const ratio = (tempC - t0) / (t1 - t0);
      return f0 + ratio * (f1 - f0);
    }
  }
  return 1;
}

/**
 * Multirotor endurance factor under sustained wind and gusts.
 */
function windEfficiencyFactor(
  windSpeedKmh: number | null,
  gustKmh: number | null,
  maxHorizontalSpeedKmh: number
): number {
  if (windSpeedKmh == null || windSpeedKmh <= 0) return 1;
  const maxSpd = Math.max(25, maxHorizontalSpeedKmh);
  const gustExcess = gustKmh != null ? Math.max(0, gustKmh - windSpeedKmh) : 0;
  const effectiveWind = windSpeedKmh + 0.3 * gustExcess;
  const r = clamp(effectiveWind / maxSpd, 0, 0.95);
  return clamp(1 - 0.55 * r * r - 0.12 * r, 0.45, 1);
}

/**
 * High-altitude air-density efficiency factor above 1500 m MSL.
 */
function altitudeEfficiencyFactor(elevationMslM?: number): number {
  if (elevationMslM == null || elevationMslM <= 1500) return 1;
  const kmAbove = (elevationMslM - 1500) / 1000;
  return clamp(1 - kmAbove * 0.04, 0.8, 1);
}

/**
 * Estimates real-world safe UAV flight time accounting for RTH reserve,
 * LiPo cold/heat derating, wind/gust drag, and high-altitude air density.
 */
export function estimateRealFlightTime(
  params: FlightTimeParams
): FlightTimeEstimate {
  const nominalMin = Math.max(5, Math.round(params.nominalFlightTimeMin));
  const reserveRatio = clamp(params.reserveRatio ?? 0.2, 0.1, 0.4);
  const reservePct = Math.round(reserveRatio * 100);
  const usableBaselineMin = nominalMin * (1 - reserveRatio);

  const tempFactor = temperatureEfficiencyFactor(params.tempC);
  const windFactor = windEfficiencyFactor(
    params.windSpeedKmh,
    params.gustKmh,
    params.maxHorizontalSpeedKmh
  );
  const altFactor = altitudeEfficiencyFactor(params.elevationMslM);

  const combinedFactor = tempFactor * windFactor * altFactor;
  const estimatedMin = Math.max(
    3,
    Math.round(usableBaselineMin * combinedFactor)
  );

  const tempPenaltyPct = Math.round((1 - tempFactor) * 100);
  const windPenaltyPct = Math.round((1 - windFactor) * 100);
  const altitudePenaltyPct = Math.round((1 - altFactor) * 100);
  const totalWeatherLossPct = Math.round((1 - combinedFactor) * 100);

  let status: FlightStatus = 'GO';
  if (estimatedMin < 8 || totalWeatherLossPct >= 42) {
    status = 'NO_GO';
  } else if (estimatedMin < 14 || totalWeatherLossPct >= 22) {
    status = 'CAUTION';
  }

  let advice = 'Autonomia ottimale: mantieni sempre almeno il 20% per il rientro RTH.';
  if (params.tempC != null && params.tempC <= 5 && windPenaltyPct >= 15) {
    advice =
      'Freddo + vento riducono molto la LiPo: preriscalda la batteria e rientra al 30%.';
  } else if (params.tempC != null && params.tempC <= 10) {
    advice =
      'Aria fredda: tieni le batterie al caldo prima del decollo e fai 1 min di hovering.';
  } else if (windPenaltyPct >= 15) {
    advice =
      'Vento sostenuto in quota: pianifica il rientro a favore di vento con margine ≥ 30%.';
  } else if (altitudePenaltyPct >= 6) {
    advice =
      'Alta quota MSL: aria più rarefatta, i motori lavorano a giri più alti.';
  }

  return {
    estimatedMin,
    nominalMin,
    usableBaselineMin: Math.round(usableBaselineMin),
    reservePct,
    tempPenaltyPct,
    windPenaltyPct,
    altitudePenaltyPct,
    totalWeatherLossPct,
    status,
    advice,
  };
}
