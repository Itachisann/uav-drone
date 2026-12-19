import {
  ALTITUDES,
  computeDailySun,
  effectiveAlpha,
  estimateCloudBaseM,
  estimateGustAtHeight,
  TERRAIN_Z0,
  type AltitudeAGL,
  type ForecastBundle,
  type GeoPoint,
  type HourlyPoint,
  type ModelCoverage,
  type TerrainClass,
  type WeatherModelId,
  type WindLevel,
} from '@/domain';
import { fetchJson } from './http';
import { OpenMeteoRawSchema, type OpenMeteoRaw } from './schemas';

export const MODEL_PRIORITY: readonly WeatherModelId[] = [
  'italia_meteo_arpae_icon_2i',
  'icon_d2',
  'icon_eu',
  'ecmwf_ifs025',
] as const;

export const MODEL_SHORT_LABELS: Record<WeatherModelId, string> = {
  italia_meteo_arpae_icon_2i: 'ICON-2I · 2 km',
  icon_d2: 'ICON-D2 · 2.2 km',
  icon_eu: 'ICON-EU · 7 km',
  ecmwf_ifs025: 'ECMWF · 25 km',
};

const HOURLY_VARS = [
  'temperature_2m',
  'apparent_temperature',
  'relative_humidity_2m',
  'dew_point_2m',
  'visibility',
  'cloud_cover',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'precipitation_probability',
  'precipitation',
  'weather_code',
  'pressure_msl',
  'surface_pressure',
  'is_day',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'wind_speed_80m',
  'wind_direction_80m',
  'wind_speed_120m',
  'wind_direction_120m',
  'wind_speed_180m',
  'wind_direction_180m',
].join(',');

export interface ForecastRequest {
  point: GeoPoint;
  days?: number;
  models?: readonly WeatherModelId[];
  terrain?: TerrainClass;
  conservativeGusts?: boolean;
  signal?: AbortSignal;
}

function pickValue(
  hourly: Record<string, (number | null)[] | string[]>,
  varName: string,
  index: number,
  priority: readonly WeatherModelId[]
): { value: number | null; model: WeatherModelId | null } {
  for (const model of priority) {
    const suffixed = hourly[`${varName}_${model}`];
    if (Array.isArray(suffixed)) {
      const v = suffixed[index];
      if (typeof v === 'number' && Number.isFinite(v)) {
        return { value: v, model };
      }
    }
  }
  const plain = hourly[varName];
  if (Array.isArray(plain)) {
    const v = plain[index];
    if (typeof v === 'number' && Number.isFinite(v)) {
      return { value: v, model: priority[0] ?? 'ecmwf_ifs025' };
    }
  }
  return { value: null, model: null };
}

/**
 * Merges multi-model Open-Meteo hourly arrays variable-by-variable following priority order,
 * extrapolating missing upper-level winds via Hellmann and computing realistic gusts at altitude.
 */
export function mergeModels(
  raw: OpenMeteoRaw,
  priority: readonly WeatherModelId[] = MODEL_PRIORITY,
  terrain: TerrainClass = 'open',
  conservativeGusts = false
): { hourly: HourlyPoint[]; coverage: ModelCoverage[] } {
  const times = raw.hourly.time;
  const hourlyMap = raw.hourly as Record<string, (number | null)[] | string[]>;
  const z0 = TERRAIN_Z0[terrain];

  const hourly: HourlyPoint[] = [];
  const coverageRanges = new Map<WeatherModelId, { fromMs: number; toMs: number }>();

  for (let i = 0; i < times.length; i++) {
    const time = times[i];
    const epochMs = Date.parse(time);
    if (Number.isNaN(epochMs)) continue;

    const temp = pickValue(hourlyMap, 'temperature_2m', i, priority).value;
    const apparentTemp = pickValue(hourlyMap, 'apparent_temperature', i, priority).value;
    const rh = pickValue(hourlyMap, 'relative_humidity_2m', i, priority).value;
    const dewPoint = pickValue(hourlyMap, 'dew_point_2m', i, priority).value;
    const visibility = pickValue(hourlyMap, 'visibility', i, priority).value;
    const cloudTotal = pickValue(hourlyMap, 'cloud_cover', i, priority).value;
    const cloudLow = pickValue(hourlyMap, 'cloud_cover_low', i, priority).value;
    const cloudMid = pickValue(hourlyMap, 'cloud_cover_mid', i, priority).value;
    const cloudHigh = pickValue(hourlyMap, 'cloud_cover_high', i, priority).value;
    const precipProb = pickValue(hourlyMap, 'precipitation_probability', i, priority).value;
    const precipMm = pickValue(hourlyMap, 'precipitation', i, priority).value;
    const weatherCode = pickValue(hourlyMap, 'weather_code', i, priority).value;
    const pressureMsl = pickValue(hourlyMap, 'pressure_msl', i, priority).value;
    const surfacePressure = pickValue(hourlyMap, 'surface_pressure', i, priority).value;
    const isDayNum = pickValue(hourlyMap, 'is_day', i, priority).value;

    const w10Pick = pickValue(hourlyMap, 'wind_speed_10m', i, priority);
    const dir10 = pickValue(hourlyMap, 'wind_direction_10m', i, priority).value;
    const gust10 = pickValue(hourlyMap, 'wind_gusts_10m', i, priority).value;
    const w80Raw = pickValue(hourlyMap, 'wind_speed_80m', i, priority).value;

    const source: WeatherModelId = w10Pick.model ?? priority[priority.length - 1];
    const existingRange = coverageRanges.get(source);
    if (!existingRange) {
      coverageRanges.set(source, { fromMs: epochMs, toMs: epochMs });
    } else {
      existingRange.toMs = epochMs;
    }

    const alpha =
      w10Pick.value != null && w80Raw != null
        ? effectiveAlpha(w10Pick.value, w80Raw, 80)
        : null;

    const wind = {} as Record<AltitudeAGL, WindLevel>;

    for (const alt of ALTITUDES) {
      const rawSpeed =
        alt === 10
          ? w10Pick.value
          : pickValue(hourlyMap, `wind_speed_${alt}m`, i, priority).value;
      const rawDir =
        alt === 10
          ? dir10
          : pickValue(hourlyMap, `wind_direction_${alt}m`, i, priority).value ?? dir10;

      if (w10Pick.value == null) {
        wind[alt] = {
          altitude: alt,
          speedKmh: rawSpeed,
          directionDeg: rawDir,
          gustKmh: alt === 10 ? gust10 : null,
          speedEstimated: false,
          gustEstimated: alt > 10,
        };
      } else {
        const computed = estimateGustAtHeight({
          wind10: w10Pick.value,
          gust10: gust10 ?? w10Pick.value,
          windZ: rawSpeed,
          z: alt,
          z0,
          alpha,
          conservative: conservativeGusts,
        });
        wind[alt] = {
          altitude: alt,
          speedKmh: Math.round(computed.windZ * 10) / 10,
          directionDeg: rawDir,
          gustKmh: Math.round(computed.gustZ * 10) / 10,
          speedEstimated: computed.estimatedWind,
          gustEstimated: alt > 10,
        };
      }
    }

    hourly.push({
      epochMs,
      time,
      isDay: isDayNum != null ? isDayNum === 1 : true,
      weatherCode,
      temperatureC: temp,
      apparentTemperatureC: apparentTemp,
      relativeHumidityPct: rh,
      dewPointC: dewPoint,
      visibilityM: visibility,
      cloud: {
        total: cloudTotal,
        low: cloudLow,
        mid: cloudMid,
        high: cloudHigh,
      },
      cloudBaseM: estimateCloudBaseM(temp, dewPoint),
      precipitationProbabilityPct: precipProb,
      precipitationMm: precipMm,
      pressureMslHpa: pressureMsl,
      surfacePressureHpa: surfacePressure,
      wind,
      source,
    });
  }

  const coverage: ModelCoverage[] = [];
  for (const model of priority) {
    const r = coverageRanges.get(model);
    if (r) coverage.push({ model, fromMs: r.fromMs, toMs: r.toMs });
  }

  return { hourly, coverage };
}

export async function fetchForecast(req: ForecastRequest): Promise<ForecastBundle> {
  const {
    point,
    days = 7,
    models = MODEL_PRIORITY,
    terrain = 'open',
    conservativeGusts = false,
    signal,
  } = req;

  const params = new URLSearchParams({
    latitude: point.latitude.toFixed(5),
    longitude: point.longitude.toFixed(5),
    timezone: 'Europe/Rome',
    forecast_days: String(Math.min(10, Math.max(1, days))),
    wind_speed_unit: 'kmh',
    models: models.join(','),
    hourly: HOURLY_VARS,
  });

  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
  const rawJson = await fetchJson<unknown>(url, { signal });
  const parsed = OpenMeteoRawSchema.parse(rawJson);

  const { hourly, coverage } = mergeModels(parsed, models, terrain, conservativeGusts);

  // Extract unique YYYY-MM-DD dates for local NOAA solar ephemeris
  const uniqueDates = Array.from(new Set(hourly.map((h) => h.time.slice(0, 10))));
  const daily = uniqueDates.map((dateIso) => computeDailySun(point, dateIso));

  return {
    location: {
      ...point,
      elevationM: parsed.elevation,
    },
    timezone: parsed.timezone,
    elevationM: parsed.elevation,
    fetchedAt: Date.now(),
    hourly,
    daily,
    coverage,
  };
}
