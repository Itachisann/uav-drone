export const APP_USER_AGENT = 'UAVDrone/1.0 (+https://github.com/Itachisann/uav-drone)';

export interface HttpOptions {
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
  headers?: Record<string, string>
): Promise<Response> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': APP_USER_AGENT,
        ...headers,
      },
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function fetchJson<T>(url: string, opts: HttpOptions = {}): Promise<T> {
  const { timeoutMs = 12000, retries = 2, signal, headers } = opts;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(url, timeoutMs, signal, {
        Accept: 'application/json',
        ...headers,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} (${url})`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      if (signal?.aborted || attempt === retries) break;
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
    }
  }

  throw lastError;
}

export async function fetchText(url: string, opts: HttpOptions = {}): Promise<string> {
  const { timeoutMs = 12000, retries = 2, signal, headers } = opts;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(url, timeoutMs, signal, headers);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} (${url})`);
      }
      return await res.text();
    } catch (err) {
      lastError = err;
      if (signal?.aborted || attempt === retries) break;
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
    }
  }

  throw lastError;
}
