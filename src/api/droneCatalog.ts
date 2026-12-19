import type { DroneCatalog } from '@/domain';
import bundledCatalogRaw from '@/data/dji-catalog.json';
import { fetchJson } from './http';
import { DroneCatalogSchema } from './schemas';

export const CATALOG_URL =
  'https://raw.githubusercontent.com/Itachisann/uav-drone/main/catalog/dji-drones.json';

export const BUNDLED_DRONE_CATALOG: DroneCatalog = DroneCatalogSchema.parse(
  bundledCatalogRaw
);

export async function fetchDroneCatalog(
  signal?: AbortSignal
): Promise<DroneCatalog> {
  try {
    const raw = await fetchJson<unknown>(CATALOG_URL, {
      signal,
      retries: 1,
      timeoutMs: 8000,
    });
    return DroneCatalogSchema.parse(raw);
  } catch {
    return BUNDLED_DRONE_CATALOG;
  }
}
