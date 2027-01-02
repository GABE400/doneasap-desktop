import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { openUrl } from "@tauri-apps/plugin-opener";

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "https://doneasap.app"
).replace(/\/+$/, "");

const TOKEN_KEY = "doneasap_desktop_token";

type NetworkListener = (online: boolean) => void;
const networkListeners = new Set<NetworkListener>();

export function onNetworkStatusChange(listener: NetworkListener): () => void {
  networkListeners.add(listener);
  return () => {
    networkListeners.delete(listener);
  };
}

export function notifyNetworkStatus(online: boolean): void {
  for (const fn of networkListeners) {
    try {
      fn(online);
    } catch {
      // ignore listener errors
    }
  }
}

let consecutiveProbeFailures = 0;
let lastProbeError: string | null = null;

export function getLastNetworkError(): string | null {
  return lastProbeError;
}

export async function probeServerReachable(timeoutMs = 15000): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    consecutiveProbeFailures = 2;
    lastProbeError = "No network interface connected";
    notifyNetworkStatus(false);
    return false;
  }
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const fetcher = isTauriRuntime() ? tauriFetch : window.fetch;
    // Probe tiny static CDN file (zero DB/cold-start latency)
    const res = await fetcher(`${API_BASE_URL}/downloads/latest.json`, {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(tid);
    const reachable = res.status > 0;
    if (reachable) {
      consecutiveProbeFailures = 0;
      lastProbeError = null;
      notifyNetworkStatus(true);
      return true;
    }
    consecutiveProbeFailures += 1;
    lastProbeError = `HTTP ${res.status}`;
    if (consecutiveProbeFailures >= 2) {
      notifyNetworkStatus(false);
    }
    return false;
  } catch (err: unknown) {
    clearTimeout(tid);
    lastProbeError = err instanceof Error ? err.message : String(err);
    consecutiveProbeFailures += 1;
    if (consecutiveProbeFailures >= 2) {
      notifyNetworkStatus(false);
    }
    return false;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveStoredToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname === "doneasap.app" || parsed.hostname.endsWith(".doneasap.app"))
    ) {
      return true;
    }
    if (
      import.meta.env.DEV &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isAllowedExternalUrl(url)) {
    console.warn("[Security] Blocked opening untrusted external URL:", url);
    return;
  }
  if (isTauriRuntime()) {
    await openUrl(url).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export interface ApiFetchOptions extends RequestInit {
  skipAuth?: boolean;
}

export async function apiFetch<T = any>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<{ ok: boolean; status: number; data: T; error?: string }> {
  const { skipAuth, headers: customHeaders, ...rest } = options;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-client-platform": "desktop",
    ...(customHeaders as Record<string, string> | undefined),
  };

  if (!skipAuth) {
    const token = getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const url = path.startsWith("http")
    ? path
    : `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000);

  try {
    const fetcher = isTauriRuntime() ? tauriFetch : window.fetch;
    const res = await fetcher(url, {
      ...rest,
      headers,
      signal: rest.signal || controller.signal,
    });
    clearTimeout(timeoutId);
    notifyNetworkStatus(true);
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    return {
      ok: res.ok,
      status: res.status,
      data,
      error: !res.ok ? data?.error || `Request failed (${res.status})` : undefined,
    };
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    const msg = err instanceof Error ? err.message : String(err);
    lastProbeError = msg;
    const isAbort = err instanceof Error && err.name === "AbortError";
    // Only flip offline on real connectivity failures (not permission/parse issues)
    if (!msg.toLowerCase().includes("scope") && !msg.toLowerCase().includes("not allowed")) {
      notifyNetworkStatus(false);
    }
    return {
      ok: false,
      status: 0,
      data: {} as T,
      error: isAbort
        ? "Connection timed out — continuing offline"
        : msg || "Network unavailable",
    };
  }
}
