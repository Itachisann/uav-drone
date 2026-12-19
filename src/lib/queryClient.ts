import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { onlineManager, QueryClient } from '@tanstack/react-query';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const QUERY_CACHE_KEY = 'uav-drone:rq-cache:v1';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: SEVEN_DAYS_MS,
      retry: 1,
      refetchOnReconnect: true,
      networkMode: 'offlineFirst',
    },
  },
});

export const asyncStoragePersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: QUERY_CACHE_KEY,
  throttleTime: 1000,
});

let netInfoBound = false;

export function bindOnlineManager(): void {
  if (netInfoBound) return;
  netInfoBound = true;
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => {
      setOnline(Boolean(state.isConnected));
    })
  );
}

export async function clearQueryCache(): Promise<void> {
  queryClient.clear();
  await AsyncStorage.removeItem(QUERY_CACHE_KEY);
}

export async function getQueryCacheSizeBytes(): Promise<number> {
  const raw = await AsyncStorage.getItem(QUERY_CACHE_KEY);
  return raw ? raw.length * 2 : 0;
}
