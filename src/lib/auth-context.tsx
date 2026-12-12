import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch, getStoredToken, saveStoredToken } from "./api";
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

export interface DesktopEntitlement {
  accessMode: "active" | "read_only" | "activation_required";
  hasAccess: boolean;
  planName: string;
  planTier: string;
  billingProvider: string | null;
  status: string | null;
  daysRemaining: number | null;
}

interface AuthContextValue {
  user: DesktopUser | null;
  entitlement: DesktopEntitlement | null;
  isLoading: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  syncVersion: number;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signup: (params: {
    name: string;
    email: string;
    password: string;
    companyName?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<DesktopUser | null>;
  refreshBilling: () => Promise<DesktopEntitlement | null>;
  triggerSync: () => Promise<SyncRunSummary | null>;
  refreshLocalCounters: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<DesktopUser | null>(null);
  const [entitlement, setEntitlement] = useState<DesktopEntitlement | null>(null);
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
      const nextEnt: DesktopEntitlement = {
        accessMode: res.data.accessMode || "activation_required",
        hasAccess: Boolean(res.data.hasAccess),
        planName: res.data.plan?.name || "Starter",
        planTier: res.data.plan?.id || "starter",
        billingProvider: res.data.subscription?.billingProvider || null,
        status: res.data.subscription?.status || null,
        daysRemaining: res.data.subscription?.daysRemaining ?? null,
      };
      setEntitlement(nextEnt);
      await setSyncMeta("cached_entitlement_json", JSON.stringify(nextEnt)).catch(() => {});
      return nextEnt;
    }
    return null;
  }, []);

  const triggerSync = useCallback(async (): Promise<SyncRunSummary | null> => {
    if (isSyncing) return null;
    setIsSyncing(true);
    try {
      const summary = await syncWithServer();
      setPendingCount(summary.pendingRemaining);
      setLastSyncedAt(summary.lastSyncedAt);
      setSyncVersion((v) => v + 1);
      await refreshBilling();
      return summary;
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, refreshBilling]);

  // Offline-first cold boot
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const token = getStoredToken();
        if (token) {
          const [cachedUserRaw, cachedEntRaw] = await Promise.all([
            getSyncMeta("cached_user_json"),
            getSyncMeta("cached_entitlement_json"),
          ]);
          if (active && cachedUserRaw) {
            try {
              setUser(JSON.parse(cachedUserRaw) as DesktopUser);
            } catch {}
          }
          if (active && cachedEntRaw) {
            try {
              setEntitlement(JSON.parse(cachedEntRaw) as DesktopEntitlement);
            } catch {}
          }

          const me = await apiFetch<{ user: DesktopUser | null }>("/api/auth/me");
          if (active && me.ok && me.data?.user) {
            setUser(me.data.user);
            await setSyncMeta("cached_user_json", JSON.stringify(me.data.user)).catch(() => {});
            await refreshBilling();
            await triggerSync();
          } else if (active && (me.status === 401 || (me.ok && me.data?.user === null))) {
            saveStoredToken(null);
            await clearLocalUserData();
            setUser(null);
            setEntitlement(null);
          }
        }
      } finally {
        if (active) {
          await refreshLocalCounters();
          setIsLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Online / Offline listener with auto-sync on reconnect
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (user) triggerSync().catch(() => {});
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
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
    await setSyncMeta("cached_user_json", JSON.stringify(res.data.user)).catch(() => {});
    await refreshBilling();
    await triggerSync();
    return { ok: true };
  };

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
    await refreshBilling();
    await triggerSync();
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

  return (
    <AuthContext.Provider
      value={{
        user,
        entitlement,
        isLoading,
        isOnline,
        isSyncing,
        pendingCount,
        lastSyncedAt,
        syncVersion,
        login,
        signup,
        logout,
        refreshUser,
        refreshBilling,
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
