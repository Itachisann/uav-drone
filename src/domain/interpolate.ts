import {
  ALTITUDES,
  type AltitudeAGL,
  type DailySun,
  type HourlyPoint,
  type Minutely15Point,
  type WindLevel,
} from './types';

export interface InterpolatedMoment {
  point: HourlyPoint;
  resolution: '15min' | 'hourly';
}

export function lerpNullable(
  a: number | null,
  b: number | null,
  t: number
): number | null {
  if (a == null && b == null) return null;
  if (a == null) return b;
  if (b == null) return a;
  return a + (b - a) * t;
}

/**
 * Shortest-arc circular interpolation for compass angles in [0, 360).
 */
export function lerpAngleDeg(
  a: number | null,
  b: number | null,
  t: number
): number | null {
  if (a == null && b == null) return null;
  if (a == null) return ((b! % 360) + 360) % 360;
  if (b == null) return ((a % 360) + 360) % 360;
  let diff = ((b - a + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return (((a + diff * t) % 360) + 360) % 360;
}

/**
 * Formats an epoch timestamp as local YYYY-MM-DDTHH:MM (consistent with Open-Meteo local ISO strings).
 */
export function formatLocalIsoMinute(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatHHMM(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function findBracket<T extends { epochMs: number }>(
  list: readonly T[],
  epochMs: number
): { a: T; b: T; t: number } | null {
  if (list.length === 0) return null;
  if (epochMs <= list[0].epochMs) {
    return { a: list[0], b: list[0], t: 0 };
  }
  const last = list[list.length - 1];
  if (epochMs >= last.epochMs) {
    return { a: last, b: last, t: 0 };
  }
  let lo = 0;
  let hi = list.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].epochMs <= epochMs) lo = mid;
    else hi = mid;
  }
  const a = list[lo];
  const b = list[hi];
  const span = b.epochMs - a.epochMs;
  const t = span > 0 ? Math.max(0, Math.min(1, (epochMs - a.epochMs) / span)) : 0;
  return { a, b, t };
}

function interpolateWindLevel(
  a: WindLevel,
  b: WindLevel,
  t: number,
  altitude: AltitudeAGL
): WindLevel {
  return {
    altitude,
    speedKmh: lerpNullable(a.speedKmh, b.speedKmh, t),
    gustKmh: lerpNullable(a.gustKmh, b.gustKmh, t),
    directionDeg: lerpAngleDeg(a.directionDeg, b.directionDeg, t),
    speedEstimated: a.speedEstimated || b.speedEstimated,
    gustEstimated: a.gustEstimated || b.gustEstimated,
  };
}

/**
 * Produces an exact minute-by-minute HourlyPoint at `epochMs`, fusing:
 * - Open-Meteo `minutely_15` (15-min high-resolution nowcast) when available for `epochMs`,
 *   with coherent vertical scaling to 80/120/180 m;
 * - Smooth linear & circular interpolation between bracketing hourly points otherwise.
 */
export function interpolateAtEpoch(
  epochMs: number,
  hourly: readonly HourlyPoint[],
  minutely15: readonly Minutely15Point[] = [],
  sun: DailySun | null = null
): InterpolatedMoment | null {
  const hBracket = findBracket(hourly, epochMs);
  if (!hBracket) return null;

  const { a: h0, b: h1, t } = hBracket;
  const nearest = t < 0.5 ? h0 : h1;

  const wind = {} as Record<AltitudeAGL, WindLevel>;
  for (const alt of ALTITUDES) {
    wind[alt] = interpolateWindLevel(h0.wind[alt], h1.wind[alt], t, alt);
  }

  let precipitationMm = lerpNullable(h0.precipitationMm, h1.precipitationMm, t);
  let resolution: '15min' | 'hourly' = 'hourly';

  // Check if minutely15 tightly brackets epochMs (within 20 min span and inside range)
  if (
    minutely15.length >= 2 &&
    epochMs >= minutely15[0].epochMs &&
    epochMs <= minutely15[minutely15.length - 1].epochMs
  ) {
    const mBracket = findBracket(minutely15, epochMs);
    if (mBracket && mBracket.b.epochMs - mBracket.a.epochMs <= 20 * 60_000) {
      const mSpeed10 = lerpNullable(
        mBracket.a.windSpeed10mKmh,
        mBracket.b.windSpeed10mKmh,
        mBracket.t
      );
      const mGust10 = lerpNullable(
        mBracket.a.windGusts10mKmh,
        mBracket.b.windGusts10mKmh,
        mBracket.t
      );
      const mPrecip = lerpNullable(
        mBracket.a.precipitationMm,
        mBracket.b.precipitationMm,
        mBracket.t
      );

      if (mSpeed10 != null || mGust10 != null) {
        resolution = '15min';
        const baseSpeed10 = wind[10].speedKmh;
        const baseGust10 = wind[10].gustKmh;

        const speedRatio =
          mSpeed10 != null && baseSpeed10 != null && baseSpeed10 > 1.5
            ? Math.max(0.65, Math.min(1.45, mSpeed10 / baseSpeed10))
            : 1;
        const gustRatio =
          mGust10 != null && baseGust10 != null && baseGust10 > 2
            ? Math.max(0.65, Math.min(1.45, mGust10 / baseGust10))
            : speedRatio;

        wind[10] = {
          ...wind[10],
          speedKmh: mSpeed10 ?? wind[10].speedKmh,
          gustKmh:
            mGust10 != null
              ? Math.max(mGust10, mSpeed10 ?? 0)
              : wind[10].gustKmh,
          speedEstimated: false,
          gustEstimated: false,
        };

        // Propagate 15-min surface fluctuation coherently to upper levels (attenuated with height)
        for (const alt of [80, 120, 180] as const) {
          const weight = alt === 80 ? 0.75 : alt === 120 ? 0.6 : 0.45;
          const sScale = 1 + (speedRatio - 1) * weight;
          const gScale = 1 + (gustRatio - 1) * weight;
          const nextSpeed =
            wind[alt].speedKmh != null ? wind[alt].speedKmh * sScale : null;
          const nextGust =
            wind[alt].gustKmh != null
              ? Math.max(wind[alt].gustKmh * gScale, nextSpeed ?? 0)
              : null;
          wind[alt] = {
            ...wind[alt],
            speedKmh: nextSpeed,
            gustKmh: nextGust,
          };
        }
      }

      if (mPrecip != null) {
        // minutely_15 precipitation is mm per 15 min; scale x4 for mm/h consistency with hourly
        precipitationMm = mPrecip * 4;
      }
    }
  }

  const isDay =
    sun != null
      ? epochMs >= sun.sunrise && epochMs <= sun.sunset
      : nearest.isDay;

  return {
    resolution,
    point: {
      epochMs,
      time: formatLocalIsoMinute(epochMs),
      isDay,
      weatherCode: nearest.weatherCode,
      temperatureC: lerpNullable(h0.temperatureC, h1.temperatureC, t),
      apparentTemperatureC: lerpNullable(
        h0.apparentTemperatureC,
        h1.apparentTemperatureC,
        t
      ),
      relativeHumidityPct: lerpNullable(
        h0.relativeHumidityPct,
        h1.relativeHumidityPct,
        t
      ),
      dewPointC: lerpNullable(h0.dewPointC, h1.dewPointC, t),
      visibilityM: lerpNullable(h0.visibilityM, h1.visibilityM, t),
      cloud: {
        total: lerpNullable(h0.cloud.total, h1.cloud.total, t),
        low: lerpNullable(h0.cloud.low, h1.cloud.low, t),
        mid: lerpNullable(h0.cloud.mid, h1.cloud.mid, t),
        high: lerpNullable(h0.cloud.high, h1.cloud.high, t),
      },
      cloudBaseM: lerpNullable(h0.cloudBaseM, h1.cloudBaseM, t),
      precipitationProbabilityPct: lerpNullable(
        h0.precipitationProbabilityPct,
        h1.precipitationProbabilityPct,
        t
      ),
      precipitationMm,
      pressureMslHpa: lerpNullable(h0.pressureMslHpa, h1.pressureMslHpa, t),
      surfacePressureHpa: lerpNullable(
        h0.surfacePressureHpa,
        h1.surfacePressureHpa,
        t
      ),
      capeJkg: lerpNullable(h0.capeJkg, h1.capeJkg, t),
      boundaryLayerHeightM: lerpNullable(
        h0.boundaryLayerHeightM,
        h1.boundaryLayerHeightM,
        t
      ),
      modelConfidence: nearest.modelConfidence,
      wind,
      source: nearest.source,
    },
  };
}
