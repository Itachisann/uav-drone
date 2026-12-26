import {
  boundingBox,
  haversineKm,
  type GeoPoint,
  type Metar,
  type MetarCloudLayer,
  type MetarStation,
  type Taf,
} from '@/domain';
import itStationsRaw from '@/data/it-metar-stations.json';
import { fetchJson, fetchText } from './http';
import { AviationWeatherMetarSchema } from './schemas';

const IT_STATIONS: readonly MetarStation[] = itStationsRaw as MetarStation[];

export function findNearestStations(point: GeoPoint, max = 3): MetarStation[] {
  return [...IT_STATIONS]
    .sort((a, b) => haversineKm(point, a) - haversineKm(point, b))
    .slice(0, max);
}

function parseVisibilityMeters(visib: number | string | null | undefined): number | null {
  if (visib == null) return null;
  if (typeof visib === 'number') {
    // AviationWeather returns statute miles when numeric (e.g. 6.21 for 10 km)
    return Math.round(visib * 1609.34);
  }
  const cleaned = visib.trim().replace('+', '');
  if (cleaned === '9999') return 10000;
  const num = Number(cleaned);
  if (Number.isNaN(num)) return null;
  return num <= 20 ? Math.round(num * 1609.34) : Math.round(num);
}

function parseClouds(
  rawClouds: { cover: string; base?: number | null }[]
): MetarCloudLayer[] {
  const valid = new Set(['FEW', 'SCT', 'BKN', 'OVC', 'VV']);
  return rawClouds
    .filter((c) => valid.has(c.cover) && typeof c.base === 'number')
    .map((c) => ({
      cover: c.cover as MetarCloudLayer['cover'],
      baseFt: c.base as number,
    }));
}

export const MAX_METAR_DISTANCE_KM = 20;

export async function fetchNearbyMetars(
  point: GeoPoint,
  signal?: AbortSignal,
  maxDistanceKm = MAX_METAR_DISTANCE_KM
): Promise<Metar[]> {
  const nearest = findNearestStations(point, 5).filter(
    (s) => haversineKm(point, s) <= maxDistanceKm
  );
  if (nearest.length === 0) {
    return [];
  }
  const ids = nearest.map((s) => s.icao).join(',');

  let rawList: unknown[] = [];

  try {
    const res = await fetchJson<unknown>(
      `https://aviationweather.gov/api/data/metar?ids=${ids}&format=json&hours=3`,
      { signal, retries: 1 }
    );
    if (Array.isArray(res)) rawList = res;
  } catch {
    // Fall back to bounding box query below
  }

  if (rawList.length === 0) {
    const [lat0, lon0, lat1, lon1] = boundingBox(point, 1.5);
    try {
      const res = await fetchJson<unknown>(
        `https://aviationweather.gov/api/data/metar?bbox=${lat0.toFixed(2)},${lon0.toFixed(2)},${lat1.toFixed(2)},${lon1.toFixed(2)}&format=json&hours=3`,
        { signal, retries: 1 }
      );
      if (Array.isArray(res)) rawList = res;
    } catch {
      return [];
    }
  }

  const stationByIcao = new Map(IT_STATIONS.map((s) => [s.icao, s]));
  const latestByIcao = new Map<string, Metar>();

  for (const item of rawList) {
    const res = AviationWeatherMetarSchema.safeParse(item);
    if (!res.success) continue;
    const m = res.data;
    const station = stationByIcao.get(m.icaoId) ?? {
      icao: m.icaoId,
      name: m.icaoId,
      latitude: point.latitude,
      longitude: point.longitude,
      elevationM: 0,
    };

    const distanceKm = Math.round(haversineKm(point, station) * 10) / 10;
    if (distanceKm > maxDistanceKm) continue;

    const windDirDeg =
      m.wdir === 'VRB'
        ? 'VRB'
        : typeof m.wdir === 'number'
          ? m.wdir
          : null;

    const observedAt =
      typeof m.obsTime === 'number'
        ? m.obsTime * 1000
        : m.reportTime
          ? Date.parse(m.reportTime)
          : Date.now();

    const candidate: Metar = {
      station,
      distanceKm,
      observedAt,
      raw: m.rawOb,
      windDirDeg,
      windKt: m.wspd ?? null,
      gustKt: m.wgst ?? null,
      visibilityM: parseVisibilityMeters(m.visib),
      temperatureC: m.temp ?? null,
      dewPointC: m.dewp ?? null,
      qnhHpa: m.altim != null ? Math.round(m.altim) : null,
      clouds: parseClouds(m.clouds),
      flightCategory: m.fltCat ?? null,
    };

    const existing = latestByIcao.get(station.icao);
    if (!existing || candidate.observedAt > existing.observedAt) {
      latestByIcao.set(station.icao, candidate);
    }
  }

  const parsed = Array.from(latestByIcao.values());
  parsed.sort((a, b) => a.distanceKm - b.distanceKm);
  return parsed;
}

export async function fetchMetar(
  point: GeoPoint,
  signal?: AbortSignal,
  maxDistanceKm = MAX_METAR_DISTANCE_KM
): Promise<Metar | null> {
  const list = await fetchNearbyMetars(point, signal, maxDistanceKm);
  return list[0] ?? null;
}

export async function fetchTaf(
  station: MetarStation,
  signal?: AbortSignal
): Promise<Taf | null> {
  try {
    const raw = await fetchText(
      `https://aviationweather.gov/api/data/taf?ids=${station.icao}&format=raw`,
      { signal, retries: 1 }
    );
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return {
      station,
      issuedAt: Date.now(),
      raw: trimmed,
    };
  } catch {
    return null;
  }
}
