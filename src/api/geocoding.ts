import type { GeoPoint } from '@/domain';
import { fetchJson } from './http';
import { GeocodingResponseSchema } from './schemas';

export interface GeocodingResult {
  id: number;
  name: string;
  subtitle: string;
  point: GeoPoint;
}

export async function searchLocationsItaly(
  query: string,
  signal?: AbortSignal
): Promise<GeocodingResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const params = new URLSearchParams({
    name: trimmed,
    count: '10',
    language: 'it',
    format: 'json',
    countryCode: 'IT',
  });

  const url = `https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`;
  const raw = await fetchJson<unknown>(url, { signal });
  const parsed = GeocodingResponseSchema.parse(raw);

  return parsed.results.map((item) => {
    const parts = [item.admin2, item.admin1].filter(Boolean);
    const subtitle = parts.join(' · ');
    return {
      id: item.id,
      name: item.name,
      subtitle,
      point: {
        latitude: item.latitude,
        longitude: item.longitude,
        elevationM: item.elevation,
        label: item.admin2 ? `${item.name} (${item.admin2})` : item.name,
      },
    };
  });
}
