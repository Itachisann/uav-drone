import type { GeoPoint, TerrainClass } from '@/domain';
import { fetchJson } from './http';
import { GeocodingResponseSchema } from './schemas';

export interface GeocodingResult {
  id: string;
  name: string;
  subtitle: string;
  point: GeoPoint;
}

interface NominatimAddress {
  road?: string;
  pedestrian?: string;
  square?: string;
  house_number?: string;
  suburb?: string;
  village?: string;
  town?: string;
  city?: string;
  municipality?: string;
  county?: string;
  state?: string;
  postcode?: string;
}

interface NominatimItem {
  place_id: number;
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  address?: NominatimAddress;
}

async function searchNominatimItaly(
  query: string,
  signal?: AbortSignal
): Promise<GeocodingResult[]> {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '1',
    countrycodes: 'it',
    limit: '10',
    'accept-language': 'it',
  });

  const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
  const raw = await fetchJson<NominatimItem[]>(url, {
    signal,
    timeoutMs: 7000,
    retries: 0,
    headers: {
      'User-Agent': 'UAV-Drone-iOS/1.0 (https://github.com/Itachisann/uav-drone)',
      Accept: 'application/json',
    },
  });

  if (!Array.isArray(raw)) return [];

  const out: GeocodingResult[] = [];
  for (const item of raw) {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const a = item.address ?? {};
    const street = a.road || a.pedestrian || a.square;
    const locality = a.city || a.town || a.village || a.municipality || a.suburb;

    let name: string;
    let label: string;
    if (street) {
      name = a.house_number ? `${street}, ${a.house_number}` : street;
      label = locality ? `${name}, ${locality}` : name;
    } else {
      name = item.name || locality || item.display_name.split(',')[0].trim();
      label =
        a.county && a.county !== name ? `${name} (${a.county})` : name;
    }

    const subtitleParts = [
      street ? locality : undefined,
      a.postcode,
      a.county && a.county !== locality ? a.county : undefined,
      a.state,
    ].filter(Boolean);

    out.push({
      id: `osm-${item.place_id}`,
      name,
      subtitle:
        subtitleParts.length > 0
          ? subtitleParts.join(' · ')
          : item.display_name,
      point: {
        latitude: lat,
        longitude: lon,
        label,
      },
    });
  }

  return out;
}

async function searchOpenMeteoItaly(
  query: string,
  signal?: AbortSignal
): Promise<GeocodingResult[]> {
  const params = new URLSearchParams({
    name: query,
    count: '8',
    language: 'it',
    format: 'json',
    countryCode: 'IT',
  });

  const url = `https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`;
  const raw = await fetchJson<unknown>(url, { signal });
  const parsed = GeocodingResponseSchema.parse(raw);

  return parsed.results.map((item) => {
    const parts = [item.admin2, item.admin1].filter(Boolean);
    return {
      id: `om-${item.id}`,
      name: item.name,
      subtitle: parts.join(' · '),
      point: {
        latitude: item.latitude,
        longitude: item.longitude,
        elevationM: item.elevation,
        label: item.admin2 ? `${item.name} (${item.admin2})` : item.name,
      },
    };
  });
}

/**
 * Searches exact Italian addresses (street + house number) via OpenStreetMap Nominatim,
 * falling back cleanly to Open-Meteo Geocoding for towns/peaks if Nominatim returns empty.
 */
export async function searchLocationsItaly(
  query: string,
  signal?: AbortSignal
): Promise<GeocodingResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  try {
    const nominatim = await searchNominatimItaly(trimmed, signal);
    if (nominatim.length > 0) return nominatim;
  } catch {
    // Fallback to Open-Meteo geocoding below
  }

  return searchOpenMeteoItaly(trimmed, signal);
}

interface NominatimReverseResponse {
  category?: string;
  class?: string;
  type?: string;
  address?: NominatimAddress & {
    quarter?: string;
    neighbourhood?: string;
    commercial?: string;
    industrial?: string;
    hamlet?: string;
  };
}

/**
 * Infers EN 1991-1-4 terrain roughness class (z0) automatically from OpenStreetMap
 * reverse geocoding at the selected flight coordinates.
 */
export async function detectTerrainForPoint(
  point: GeoPoint,
  signal?: AbortSignal
): Promise<TerrainClass> {
  const params = new URLSearchParams({
    lat: point.latitude.toFixed(5),
    lon: point.longitude.toFixed(5),
    format: 'jsonv2',
    zoom: '16',
    addressdetails: '1',
  });

  const url = `https://nominatim.openstreetmap.org/reverse?${params.toString()}`;
  const raw = await fetchJson<NominatimReverseResponse>(url, {
    signal,
    timeoutMs: 6000,
    retries: 0,
    headers: {
      'User-Agent': 'UAV-Drone-iOS/1.0 (https://github.com/Itachisann/uav-drone)',
      Accept: 'application/json',
    },
  });

  const cat = (raw.category ?? raw.class ?? '').toLowerCase();
  const type = (raw.type ?? '').toLowerCase();
  const a = raw.address ?? {};

  // 1. Water / coastline / sea / lake
  if (
    cat === 'waterway' ||
    ['water', 'bay', 'strait', 'coastline', 'beach', 'sea', 'lake', 'harbour', 'marina'].includes(type)
  ) {
    return 'water';
  }

  // 2. Open fields / mountains / aerodromes
  if (
    ['farmland', 'meadow', 'grass', 'heath', 'scrub', 'peak', 'ridge', 'saddle', 'aerodrome', 'runway'].includes(type)
  ) {
    return 'open';
  }

  // 3. Rural / woodland / orchards / villages
  if (
    ['forest', 'wood', 'orchard', 'vineyard', 'olive', 'hamlet', 'isolated_dwelling', 'farm'].includes(type)
  ) {
    return 'rural';
  }

  // 4. Dense urban city center
  if (
    a.city &&
    (a.quarter || a.neighbourhood || a.suburb || a.commercial || a.industrial || type === 'commercial' || type === 'industrial')
  ) {
    return 'urban';
  }

  // 5. Suburban / Italian town residential
  if (a.city || a.town || a.suburb || type === 'residential' || type === 'retail') {
    return 'suburban';
  }

  // 6. Small village / countryside
  if (a.village || a.hamlet || a.municipality) {
    return 'rural';
  }

  return 'open';
}
