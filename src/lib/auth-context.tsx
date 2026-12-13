import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { getCurrent as getCurrentDeepLinks, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import {
  apiFetch,
  getStoredToken,
  isTauriRuntime,
  onNetworkStatusChange,
  probeServerReachable,
  saveStoredToken,
} from "./api";
import { clearLocalUserData, countPendingMutations, getSyncMeta, setSyncMeta } from "./db";
import { syncWithServer, type SyncRunSummary } from "./sync";

export interface DesktopUser {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerified?: boolean;
  onboardingCompleted?: boolean;
  organizationName?: string | null;
  baseCurrency?: string;
}

export const OFFLINE_GRACE_DAYS = 7;
const OFFLINE_GRACE_MS = OFFLINE_GRACE_DAYS * 24 * 60 * 60 * 1000;
const CLOCK_ROLLBACK_TOLERANCE_MS = 60 * 60 * 1000; // 1 hour tolerance for DST/timezone shifts

export type BillingLockReason =
  | "activation_required"
  | "subscription_expired"
  | "offline_grace_expired"
  | "clock_tampered"
  | "verification_required"
  | null;

export interface DesktopEntitlement {
  accessMode: "active" | "read_only" | "activation_required";
  hasAccess: boolean;
  planName: string;
  planTier: string;
  billingProvider: string | null;
  status: string | null;
  daysRemaining: number | null;
  verifiedAt?: string | null;
  expiresAt?: string | null;
}

function evaluateBillingLock(
  user: DesktopUser | null,
  entitlement: DesktopEntitlement | null,
  clockTampered: boolean
): BillingLockReason {
  if (!user) return null;
  if (user.role === "admin") return null;
  if (clockTampered) return "clock_tampered";
  if (!entitlement) return "verification_required";

  // Block BOTH never-activated ("activation_required") AND expired ("read_only" / !hasAccess)
  if (!entitlement.hasAccess) {
    return entitlement.accessMode === "read_only"
      ? "subscription_expired"
      : "activation_required";
  }

  const now = Date.now();

  // Require an online re-check at least once every 7 days
  if (!entitlement.verifiedAt) {
    return "verification_required";
  }
  const verifiedMs = Date.parse(entitlement.verifiedAt);
  if (Number.isNaN(verifiedMs) || now - verifiedMs > OFFLINE_GRACE_MS) {
    return "offline_grace_expired";
  }

  // If the trial or billing period end date has passed while offline, lock until renewed online
  if (entitlement.expiresAt) {
    const expiresMs = Date.parse(entitlement.expiresAt);
    if (!Number.isNaN(expiresMs) && now > expiresMs) {
      return "subscription_expired";
    }
  }

  return null;
}

interface AuthContextValue {
  user: DesktopUser | null;
  entitlement: DesktopEntitlement | null;
  baseCurrency: string;
  billingLockReason: BillingLockReason;
  isLoading: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  syncVersion: number;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  loginWithToken: (sessionToken: string) => Promise<{ ok: boolean; error?: string }>;
  signup: (params: {
    name: string;
    email: string;
    password: string;
    companyName?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<DesktopUser | null>;
  refreshBilling: () => Promise<DesktopEntitlement | null>;
  updateBaseCurrency: (currency: string) => Promise<void>;
  triggerSync: () => Promise<SyncRunSummary | null>;
  refreshLocalCounters: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<DesktopUser | null>(null);
  const [entitlement, setEntitlement] = useState<DesktopEntitlement | null>(null);
  const [baseCurrency, setBaseCurrency] = useState<string>("USD");
  const [clockTampered, setClockTampered] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncVersion, setSyncVersion] = useState(0);

  const refreshLocalCounters = useCallback(async () => {
    const [cnt, last] = await Promise.all([
      countPendingMutations(),
      getSyncMeta("last_synced_at"),
    ]);
    setPendingCount(cnt);
    setLastSyncedAt(last);
    setSyncVersion((v) => v + 1);
  }, []);

  const refreshUser = useCallback(async (): Promise<DesktopUser | null> => {
    const me = await apiFetch<{ user: DesktopUser | null }>("/api/auth/me");
    if (me.ok && me.data?.user) {
      setUser(me.data.user);
      await setSyncMeta("cached_user_json", JSON.stringify(me.data.user)).catch(() => {});
      return me.data.user;
    }
    return null;
  }, []);

  const refreshBilling = useCallback(async (): Promise<DesktopEntitlement | null> => {
    const res = await apiFetch<any>("/api/billing/status");
    if (res.ok && res.data) {
      const nowMs = Date.now();
      const sub = res.data.subscription || {};
      const daysRemaining = typeof sub.daysRemaining === "number" ? sub.daysRemaining : null;
      const serverExpiresAt =
        sub.currentPeriodEnd ||
        sub.trialEndsAt ||
        (daysRemaining !== null
          ? new Date(nowMs + Math.max(0, daysRemaining) * 24 * 60 * 60 * 1000).toISOString()
          : null);

      const nextEnt: DesktopEntitlement = {
        accessMode: res.data.accessMode || "activation_required",
        hasAccess: Boolean(res.data.hasAccess),
        planName: res.data.plan?.name || "Starter",
        planTier: res.data.plan?.id || "starter",
        billingProvider: sub.billingProvider || null,
        status: sub.status || null,
        daysRemaining,
        verifiedAt: new Date(nowMs).toISOString(),
        expiresAt: serverExpiresAt,
      };
      setEntitlement(nextEnt);
      setClockTampered(false);
      await Promise.all([
        setSyncMeta("cached_entitlement_json", JSON.stringify(nextEnt)).catch(() => {}),
        setSyncMeta("last_seen_clock_ms", String(nowMs)).catch(() => {}),
      ]);
      return nextEnt;
    }
    return null;
  }, []);

  const updateBaseCurrency = useCallback(async (currency: string) => {
    const clean = (currency || "USD").trim().toUpperCase();
    setBaseCurrency(clean);
    await setSyncMeta("base_currency", clean).catch(() => {});
  }, []);

  const refreshSettingsCurrency = useCallback(async () => {
    const res = await apiFetch<{ organization?: { base_currency?: string | null } }>(
      "/api/settings/branding"
    );
    const curr = res.data?.organization?.base_currency;
    if (res.ok && curr) {
      await updateBaseCurrency(curr);
    }
  }, [updateBaseCurrency]);

  const triggerSync = useCallback(async (): Promise<SyncRunSummary | null> => {
    if (isSyncing) return null;
    setIsSyncing(true);
    try {
      const summary = await syncWithServer();
      setPendingCount(summary.pendingRemaining);
      setLastSyncedAt(summary.lastSyncedAt);
      setSyncVersion((v) => v + 1);
      await Promise.all([refreshBilling(), refreshSettingsCurrency()]);
      return summary;
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, refreshBilling, refreshSettingsCurrency]);

  // Instant offline-first cold boot (never block UI spinner on slow network calls)
  useEffect(() => {
    let active = true;
    (async () => {
      let hydratedFromCache = false;
      try {
        const token = getStoredToken();
        if (token) {
          const [cachedUserRaw, cachedEntRaw, lastClockRaw, cachedCurrency] = await Promise.all([
            getSyncMeta("cached_user_json"),
            getSyncMeta("cached_entitlement_json"),
            getSyncMeta("last_seen_clock_ms"),
            getSyncMeta("base_currency"),
          ]);
          if (active && cachedCurrency) {
            setBaseCurrency(cachedCurrency.toUpperCase());
          }
          const nowMs = Date.now();
          const lastClockMs = lastClockRaw ? Number(lastClockRaw) : 0;
          if (active && lastClockMs > 0 && nowMs + CLOCK_ROLLBACK_TOLERANCE_MS < lastClockMs) {
            setClockTampered(true);
          } else if (nowMs > lastClockMs) {
            setSyncMeta("last_seen_clock_ms", String(nowMs)).catch(() => {});
          }
          if (active && cachedUserRaw) {
            try {
              const parsed = JSON.parse(cachedUserRaw) as DesktopUser;
              setUser(parsed);
              if (!cachedCurrency && parsed.baseCurrency) {
                setBaseCurrency(parsed.baseCurrency.toUpperCase());
              }
              hydratedFromCache = true;
            } catch {}
          }
          if (active && cachedEntRaw) {
            try {
              setEntitlement(JSON.parse(cachedEntRaw) as DesktopEntitlement);
            } catch {}
          }

          // Open UI immediately from local SQLite cache (~50ms) instead of blocking on network
          if (active && hydratedFromCache) {
            refreshLocalCounters().catch(() => {});
            setIsLoading(false);
          }

          // Refresh session, billing, currency, and POS sync in the background
          const me = await apiFetch<{ user: DesktopUser | null }>("/api/auth/me");
          if (active && me.ok && me.data?.user) {
            setUser(me.data.user);
            if (me.data.user.baseCurrency) {
              updateBaseCurrency(me.data.user.baseCurrency).catch(() => {});
            }
            await setSyncMeta("cached_user_json", JSON.stringify(me.data.user)).catch(() => {});
            // Run billing + settings + POS sync in parallel without blocking UI
            Promise.all([refreshBilling(), refreshSettingsCurrency()]).catch(() => {});
            triggerSync().catch(() => {});
          } else if (active && (me.status === 401 || (me.ok && me.data?.user === null))) {
            saveStoredToken(null);
            await clearLocalUserData();
            setUser(null);
            setEntitlement(null);
          }
        }
      } finally {
        if (active) {
          refreshLocalCounters().catch(() => {});
          setIsLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real online / offline detection (WebView2 navigator.onLine stays true with virtual adapters)
  useEffect(() => {
    let wasOnline = typeof navigator !== "undefined" ? navigator.onLine : true;

    const applyStatus = (nextOnline: boolean) => {
      setIsOnline(nextOnline);
      if (nextOnline && !wasOnline && user) {
        triggerSync().catch(() => {});
      }
      wasOnline = nextOnline;
    };

    const unsubNet = onNetworkStatusChange(applyStatus);

    const onOnline = () => {
      probeServerReachable(10000).catch(() => {});
    };
    const onOffline = () => applyStatus(false);
    const onFocus = () => {
      probeServerReachable(10000).catch(() => {});
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", onFocus);

    // Periodic lightweight reachability check every 15s (uses GET /api/auth/me with 10s timeout)
    probeServerReachable(10000).catch(() => {});
    const intervalId = setInterval(() => {
      probeServerReachable(10000).catch(() => {});
    }, 15000);

    return () => {
      unsubNet();
      clearInterval(intervalId);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", onFocus);
    };
  }, [user, triggerSync]);

  const login = async (email: string, password: string) => {
    const res = await apiFetch<{ user: DesktopUser; sessionToken?: string }>("/api/auth/login", {
      method: "POST",
      skipAuth: true,
      body: JSON.stringify({ email, password, client: "mobile" }),
    });
    if (!res.ok || !res.data.sessionToken) {
      return { ok: false, error: res.error || "Sign in failed." };
    }
    saveStoredToken(res.data.sessionToken);
    setUser(res.data.user);
    if (res.data.user.baseCurrency) {
      updateBaseCurrency(res.data.user.baseCurrency).catch(() => {});
    }
    await setSyncMeta("cached_user_json", JSON.stringify(res.data.user)).catch(() => {});
    await Promise.all([refreshBilling(), refreshSettingsCurrency()]);
    triggerSync().catch(() => {});
    return { ok: true };
  };

  const loginWithToken = useCallback(
    async (sessionToken: string) => {
      const cleanToken = sessionToken.trim();
      if (!cleanToken) {
        return { ok: false, error: "Invalid sign-in token." };
      }
      saveStoredToken(cleanToken);
      const me = await apiFetch<{ user: DesktopUser | null }>("/api/auth/me");
      if (!me.ok || !me.data?.user) {
        saveStoredToken(null);
        return { ok: false, error: me.error || "Sign-in code expired or invalid." };
      }
      setUser(me.data.user);
      if (me.data.user.baseCurrency) {
        updateBaseCurrency(me.data.user.baseCurrency).catch(() => {});
      }
      await setSyncMeta("cached_user_json", JSON.stringify(me.data.user)).catch(() => {});
      await Promise.all([refreshBilling(), refreshSettingsCurrency()]);
      triggerSync().catch(() => {});
      return { ok: true };
    },
    [refreshBilling, refreshSettingsCurrency, triggerSync, updateBaseCurrency]
  );

  const signup = async (params: {
    name: string;
    email: string;
    password: string;
    companyName?: string;
  }) => {
    const res = await apiFetch<{ user: DesktopUser; sessionToken?: string }>("/api/auth/signup", {
      method: "POST",
      skipAuth: true,
      body: JSON.stringify({ ...params, client: "mobile" }),
    });
    if (!res.ok || !res.data.sessionToken) {
      return { ok: false, error: res.error || "Sign up failed." };
    }
    saveStoredToken(res.data.sessionToken);
    setUser(res.data.user);
    await setSyncMeta("cached_user_json", JSON.stringify(res.data.user)).catch(() => {});
    await Promise.all([refreshBilling(), refreshSettingsCurrency()]);
    triggerSync().catch(() => {});
    return { ok: true };
  };

  const logout = async () => {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    saveStoredToken(null);
    await clearLocalUserData();
    setUser(null);
    setEntitlement(null);
    setPendingCount(0);
    setLastSyncedAt(null);
  };

  // Listen for doneasap://auth?token=... deep links from 1-click Browser SSO
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;

    const handleUrls = (urls: string[] | null) => {
      if (!urls || urls.length === 0) return;
      for (const raw of urls) {
        try {
          const parsed = new URL(raw);
          if (parsed.protocol === "doneasap:" && (parsed.hostname === "auth" || parsed.pathname === "/auth")) {
            const token = parsed.searchParams.get("token");
            if (token) {
              loginWithToken(token).catch(() => {});
              break;
            }
          }
        } catch {
          // ignore malformed URL
        }
      }
    };

    getCurrentDeepLinks().then(handleUrls).catch(() => {});
    onOpenUrl((urls) => handleUrls(urls))
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, [loginWithToken]);

  const billingLockReason = evaluateBillingLock(user, entitlement, clockTampered);

  return (
    <AuthContext.Provider
      value={{
        user,
        entitlement,
        baseCurrency,
        billingLockReason,
        isLoading,
        isOnline,
        isSyncing,
        pendingCount,
        lastSyncedAt,
        syncVersion,
        login,
        loginWithToken,
        signup,
        logout,
        refreshUser,
        refreshBilling,
        updateBaseCurrency,
        triggerSync,
        refreshLocalCounters,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
