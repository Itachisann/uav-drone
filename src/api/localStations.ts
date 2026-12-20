import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import {
  haversineKm,
  isReliableStationObservation,
  msToKmh,
  type GeoPoint,
  type LocalStationObservation,
} from '@/domain';
import { fetchJson } from './http';

export const SYNOPTIC_TOKEN_KEY = 'uav-drone.synoptic-token';
export const METEONETWORK_TOKEN_KEY = 'uav-drone.meteonetwork-token';
export const METEONETWORK_STATION_KEY = 'uav-drone.meteonetwork-station';
export const MAX_LOCAL_STATION_KM = 25;

const ITALIA_METEO_NETWORK_URL = 'https://italiameteonetwork.it/api/v1/stazioni';
const METEONETWORK_V3_URL = 'https://api.meteonetwork.it/v3/data-realtime';

const ImnStationSchema = z.object({
  id: z.union([z.number(), z.string()]),
  name: z.string(),
  lat: z.number(),
  lon: z.number(),
  altitude: z.number().nullable().optional(),
  status: z.string().optional(),
  ts: z.number().nullable().optional(),
  temp: z.number().nullable().optional(),
  hum: z.number().nullable().optional(),
  press: z.number().nullable().optional(),
  wind: z.number().nullable().optional(),
  gust: z.number().nullable().optional(),
  wdir: z.number().nullable().optional(),
  rain_rate: z.number().nullable().optional(),
});

const ImnResponseSchema = z.object({
  stazioni: z.array(ImnStationSchema).default([]),
});

async function getStoredToken(key: string): Promise<string | null> {
  try {
    const val = await SecureStore.getItemAsync(key);
    return val?.trim() || null;
  } catch {
    return null;
  }
}

async function setStoredToken(key: string, token: string | null): Promise<void> {
  const cleaned = token?.trim() ?? '';
  if (!cleaned) {
    await SecureStore.deleteItemAsync(key);
  } else {
    await SecureStore.setItemAsync(key, cleaned);
  }
}

export const getSynopticToken = () => getStoredToken(SYNOPTIC_TOKEN_KEY);
export const setSynopticToken = (token: string | null) =>
  setStoredToken(SYNOPTIC_TOKEN_KEY, token);

export const getMeteoNetworkToken = () => getStoredToken(METEONETWORK_TOKEN_KEY);
export const setMeteoNetworkToken = (token: string | null) =>
  setStoredToken(METEONETWORK_TOKEN_KEY, token);

export const getMeteoNetworkStationCode = () => getStoredToken(METEONETWORK_STATION_KEY);
export const setMeteoNetworkStationCode = (code: string | null) =>
  setStoredToken(METEONETWORK_STATION_KEY, code?.toLowerCase() ?? null);

async function fetchItaliaMeteoNetwork(
  point: GeoPoint,
  signal?: AbortSignal
): Promise<LocalStationObservation[]> {
  const raw = await fetchJson<unknown>(ITALIA_METEO_NETWORK_URL, {
    signal,
    retries: 1,
    timeoutMs: 10000,
  });
  const parsed = ImnResponseSchema.parse(raw);

  const out: LocalStationObservation[] = [];
  for (const s of parsed.stazioni) {
    if (s.status && s.status.toUpperCase() !== 'ON') continue;
    const dist = haversineKm(point, { latitude: s.lat, longitude: s.lon });
    if (dist > MAX_LOCAL_STATION_KM) continue;

    out.push({
      id: `imn-${s.id}`,
      name: s.name,
      network: 'ITALIA_METEO_NETWORK',
      distanceKm: Math.round(dist * 10) / 10,
      altitudeM: s.altitude ?? null,
      observedAt: s.ts != null ? s.ts * 1000 : Date.now(),
      windKmh: s.wind ?? null,
      gustKmh: s.gust ?? null,
      windDirDeg: s.wdir ?? null,
      temperatureC: s.temp ?? null,
      humidityPct: s.hum ?? null,
      pressureHpa: s.press ?? null,
      rainRateMmH: s.rain_rate ?? null,
      attribution: 'Italia Meteo Network (CC BY 4.0)',
    });
  }

  return out;
}

function parseUtcTimestamp(raw: unknown): number {
  if (typeof raw !== 'string' || !raw.trim()) return Date.now();
  const s = raw.trim();
  const iso = s.includes('T') ? s : s.replace(' ', 'T');
  const withZone = /[Zz]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const parsed = Date.parse(withZone);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

async function fetchMeteoNetworkV3(
  point: GeoPoint,
  token: string,
  stationCode: string | null,
  signal?: AbortSignal
): Promise<LocalStationObservation[]> {
  const cleanToken = token.trim().replace(/^Bearer\s+/i, '');
  const cleanCode = stationCode?.trim().toLowerCase() ?? '';

  const url = cleanCode
    ? `${METEONETWORK_V3_URL}/${encodeURIComponent(cleanCode)}`
    : `${METEONETWORK_V3_URL}?lat=${point.latitude.toFixed(4)}&lon=${point.longitude.toFixed(4)}&range=${MAX_LOCAL_STATION_KM}`;

  const raw = await fetchJson<any>(url, {
    signal,
    retries: 0,
    timeoutMs: 15000,
    headers: {
      Authorization: `Bearer ${cleanToken}`,
    },
  });

  if (raw && !Array.isArray(raw) && raw.error === true) {
    throw new Error(raw.message || `Codice ${raw.status_code ?? 'errore'}`);
  }

  const list: any[] = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.data)
      ? raw.data
      : raw && typeof raw === 'object'
        ? [raw]
        : [];

  const out: LocalStationObservation[] = [];
  for (const s of list) {
    const lat = Number(s.latitude ?? s.lat);
    const lon = Number(s.longitude ?? s.lon);
    if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
    const dist = haversineKm(point, { latitude: lat, longitude: lon });
    if (dist > MAX_LOCAL_STATION_KM) continue;

    const windRaw = s.wind_speed ?? s.wind_strength;
    const gustRaw = s.wind_gust ?? s.wind_gust_speed;
    const wdirRaw = s.wind_direction_degree ?? s.wdir;
    const tempRaw = s.temperature ?? s.temp;
    const humRaw = s.humidity ?? s.rh;
    const pressRaw = s.pressure ?? s.smlp;
    const rainRaw = s.rain_rate;

    const wind = windRaw != null ? Number(windRaw) : null;
    const gust = gustRaw != null ? Number(gustRaw) : null;
    const wdir = wdirRaw != null ? Number(wdirRaw) : null;
    const temp = tempRaw != null ? Number(tempRaw) : null;
    const hum = humRaw != null ? Number(humRaw) : null;
    const press = pressRaw != null ? Number(pressRaw) : null;
    const rainRate = rainRaw != null ? Number(rainRaw) : null;
    const observedAt = parseUtcTimestamp(s.observation_time_utc ?? s.observation_time_local);

    out.push({
      id: `mnw-${s.station_code ?? s.station_name ?? s.name}`,
      name: s.station_name || s.name || s.place || s.station_code || 'Stazione MeteoNetwork',
      network: 'METEONETWORK',
      distanceKm: Math.round(dist * 10) / 10,
      altitudeM: s.altitude != null ? Number(s.altitude) : null,
      observedAt,
      windKmh: wind != null && !Number.isNaN(wind) ? wind : null,
      gustKmh: gust != null && !Number.isNaN(gust) ? gust : null,
      windDirDeg: wdir != null && !Number.isNaN(wdir) ? wdir : null,
      temperatureC: temp != null && !Number.isNaN(temp) ? temp : null,
      humidityPct: hum != null && !Number.isNaN(hum) ? hum : null,
      pressureHpa: press != null && !Number.isNaN(press) ? Math.round(press) : null,
      rainRateMmH: rainRate != null && !Number.isNaN(rainRate) ? rainRate : null,
      attribution: 'MeteoNetwork (rete WMO)',
    });
  }

  return out;
}

async function fetchSynoptic(
  point: GeoPoint,
  token: string,
  signal?: AbortSignal
): Promise<LocalStationObservation[]> {
  const params = new URLSearchParams({
    token,
    radius: `${point.latitude.toFixed(4)},${point.longitude.toFixed(4)},16`,
    vars: 'wind_speed,wind_gust,wind_direction,air_temp,relative_humidity,sea_level_pressure',
    units: 'metric',
    status: 'active',
  });

  const url = `https://api.synopticdata.com/v2/stations/latest?${params.toString()}`;
  const raw = await fetchJson<any>(url, { signal, retries: 1, timeoutMs: 10000 });
  const stations: any[] = Array.isArray(raw?.STATION) ? raw.STATION : [];

  const out: LocalStationObservation[] = [];
  for (const st of stations) {
    const lat = Number(st.LATITUDE);
    const lon = Number(st.LONGITUDE);
    if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
    const dist = haversineKm(point, { latitude: lat, longitude: lon });
    if (dist > MAX_LOCAL_STATION_KM) continue;

    const obs = st.OBSERVATIONS ?? {};
    const windMs = obs.wind_speed_value_1?.value;
    const gustMs = obs.wind_gust_value_1?.value;
    const wdir = obs.wind_direction_value_1?.value;
    const temp = obs.air_temp_value_1?.value;
    const hum = obs.relative_humidity_value_1?.value;
    const pressPa = obs.sea_level_pressure_value_1d?.value;
    const dateStr =
      obs.wind_speed_value_1?.date_time ?? obs.air_temp_value_1?.date_time;
    const observedAt = dateStr ? Date.parse(dateStr) : Date.now();

    out.push({
      id: `syn-${st.STID ?? st.ID}`,
      name: st.NAME || st.STID || 'Stazione locale',
      network: 'SYNOPTIC',
      distanceKm: Math.round(dist * 10) / 10,
      altitudeM: st.ELEVATION != null ? Math.round(Number(st.ELEVATION) * 0.3048) : null,
      observedAt: Number.isNaN(observedAt) ? Date.now() : observedAt,
      windKmh: typeof windMs === 'number' ? Math.round(msToKmh(windMs) * 10) / 10 : null,
      gustKmh: typeof gustMs === 'number' ? Math.round(msToKmh(gustMs) * 10) / 10 : null,
      windDirDeg: typeof wdir === 'number' ? wdir : null,
      temperatureC: typeof temp === 'number' ? temp : null,
      humidityPct: typeof hum === 'number' ? hum : null,
      pressureHpa: typeof pressPa === 'number' ? Math.round(pressPa / 100) : null,
      rainRateMmH: null,
      attribution: 'Synoptic Data (DPC / ISPRA / Mesonet)',
    });
  }

  return out;
}

export async function testMeteoNetworkConnection(
  point: GeoPoint,
  token: string,
  stationCode: string | null
): Promise<{ ok: boolean; message: string }> {
  const cleaned = token.trim();
  if (!cleaned) {
    return { ok: false, message: 'Inserisci un Bearer token prima di testare.' };
  }
  try {
    const stations = await fetchMeteoNetworkV3(point, cleaned, stationCode);
    if (stations.length === 0) {
      return {
        ok: true,
        message: `Token valido! Nessuna stazione MeteoNetwork attiva entro ${MAX_LOCAL_STATION_KM} km da ${point.label ?? 'questa posizione'}.`,
      };
    }
    stations.sort((a, b) => a.distanceKm - b.distanceKm);
    const nearest = stations[0];
    const windText =
      nearest.windKmh != null ? `, vento ${Math.round(nearest.windKmh)} km/h` : '';
    return {
      ok: true,
      message: `Connesso! Stazione ${nearest.name} a ${nearest.distanceKm} km${windText}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'errore di rete';
    if (msg.includes('HTTP 405')) {
      return {
        ok: false,
        message:
          'Account STANDARD rilevato: MeteoNetwork gratuito richiede il codice stazione (es. umb057 da my.meteonetwork.it/station/...). Inseriscilo nel campo sotto e riprova.',
      };
    }
    return {
      ok: false,
      message: `Errore MeteoNetwork: ${msg}`,
    };
  }
}

export async function testSynopticConnection(
  point: GeoPoint,
  token: string
): Promise<{ ok: boolean; message: string }> {
  const cleaned = token.trim();
  if (!cleaned) {
    return { ok: false, message: 'Inserisci un token prima di testare.' };
  }
  try {
    const params = new URLSearchParams({
      token: cleaned,
      radius: `${point.latitude.toFixed(4)},${point.longitude.toFixed(4)},25`,
      vars: 'wind_speed,wind_gust,air_temp',
      units: 'metric',
      status: 'active',
    });
    const url = `https://api.synopticdata.com/v2/stations/latest?${params.toString()}`;
    const raw = await fetchJson<any>(url, { retries: 0, timeoutMs: 10000 });
    const summary = raw?.SUMMARY;
    if (summary?.RESPONSE_CODE && summary.RESPONSE_CODE !== 1 && summary.RESPONSE_CODE !== 2) {
      return {
        ok: false,
        message: `Errore Synoptic (${summary.RESPONSE_CODE}): ${summary.RESPONSE_MESSAGE ?? 'Token non valido'}`,
      };
    }
    const stations: any[] = Array.isArray(raw?.STATION) ? raw.STATION : [];
    if (stations.length === 0) {
      return {
        ok: true,
        message: `Token valido! Nessuna stazione Synoptic attiva trovata entro 40 km da ${point.label ?? 'questa posizione'}.`,
      };
    }
    const nearest = stations[0];
    const windMs = nearest?.OBSERVATIONS?.wind_speed_value_1?.value;
    const windText =
      typeof windMs === 'number' ? `, vento ${Math.round(msToKmh(windMs))} km/h` : '';
    return {
      ok: true,
      message: `Connesso! Trovate ${stations.length} stazioni Synoptic (es. ${nearest.NAME || nearest.STID}${windText}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Connessione fallita: ${err instanceof Error ? err.message : 'errore di rete'}`,
    };
  }
}

/**
 * Scores station quality (lower is better): prioritizes official/WMO networks
 * (Synoptic/DPC & MeteoNetwork) while respecting geographic distance.
 */
export function stationPreferenceScore(obs: LocalStationObservation): number {
  const networkPenaltyKm =
    obs.network === 'SYNOPTIC'
      ? 0
      : obs.network === 'METEONETWORK'
        ? 1.5
        : 4;
  return obs.distanceKm + networkPenaltyKm;
}

/**
 * Fetches nearest reliable real-time local station within 25 km by combining
 * Synoptic Data, MeteoNetwork v3 (if free tokens are stored), and Italia Meteo Network (zero key),
 * then filtering out stale or anomalous PWS sensors.
 */
export async function fetchNearestLocalStation(
  point: GeoPoint,
  modelWind10Kmh: number | null,
  signal?: AbortSignal
): Promise<LocalStationObservation | null> {
  const [synToken, mnwToken, mnwStation] = await Promise.all([
    getSynopticToken(),
    getMeteoNetworkToken(),
    getMeteoNetworkStationCode(),
  ]);

  const tasks: Promise<LocalStationObservation[]>[] = [
    fetchItaliaMeteoNetwork(point, signal),
  ];
  if (synToken) {
    tasks.push(fetchSynoptic(point, synToken, signal));
  }
  if (mnwToken) {
    tasks.push(fetchMeteoNetworkV3(point, mnwToken, mnwStation, signal));
  }

  const settled = await Promise.allSettled(tasks);
  const candidates: LocalStationObservation[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      candidates.push(...r.value);
    }
  }

  const reliable = candidates.filter((obs) =>
    isReliableStationObservation(obs, {
      maxDistanceKm: MAX_LOCAL_STATION_KM,
      modelWind10Kmh,
    })
  );

  if (reliable.length === 0) return null;
  reliable.sort((a, b) => stationPreferenceScore(a) - stationPreferenceScore(b));
  return reliable[0];
}
