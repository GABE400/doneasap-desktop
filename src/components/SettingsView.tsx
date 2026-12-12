import React, { useEffect, useState } from "react";
import { Building2, CreditCard, Download, ExternalLink, LogOut, RefreshCw, Save } from "lucide-react";
import { apiFetch, openExternalUrl } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import {
  APP_VERSION,
  checkForAppUpdate,
  downloadAndInstallUpdate,
  type UpdateCheckResult,
} from "../lib/updater";

const CURRENCIES = ["USD", "ZMW", "ZAR", "KES", "NGN", "GBP", "EUR"] as const;

export function SettingsView() {
  const {
    user,
    entitlement,
    baseCurrency: ctxBaseCurrency,
    isOnline,
    isSyncing,
    pendingCount,
    lastSyncedAt,
    triggerSync,
    refreshUser,
    updateBaseCurrency,
    logout,
  } = useAuth();

  const [name, setName] = useState(user?.organizationName || "");
  const [country, setCountry] = useState("");
  const [address, setAddress] = useState("");
  const [baseCurrency, setBaseCurrency] = useState(ctxBaseCurrency || user?.baseCurrency || "USD");
  const [taxId, setTaxId] = useState("");
  const [defaultTaxRate, setDefaultTaxRate] = useState("0");
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updatePct, setUpdatePct] = useState<number | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);

  const handleCheckUpdate = async () => {
    if (!isOnline) {
      setUpdateMsg("Connect to the internet to check for updates.");
      return;
    }
    setCheckingUpdate(true);
    setUpdateMsg(null);
    const res = await checkForAppUpdate();
    setCheckingUpdate(false);
    setUpdateInfo(res);
    if (res.error) {
      setUpdateMsg(res.error);
    } else if (res.available) {
      setUpdateMsg(`Version ${res.version} is ready to install.`);
    } else {
      setUpdateMsg(`You are on the latest version (v${APP_VERSION}).`);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.update || installingUpdate) return;
    setInstallingUpdate(true);
    setUpdateMsg("Downloading and installing update...");
    try {
      await downloadAndInstallUpdate(updateInfo.update, setUpdatePct);
    } catch (err: unknown) {
      setInstallingUpdate(false);
      setUpdateMsg(err instanceof Error ? err.message : "Update failed. Please try again.");
    }
  };

  useEffect(() => {
    if (!isOnline) return;
    apiFetch<{ organization?: any }>("/api/settings/branding")
      .then((res) => {
        const org = res.data?.organization;
        if (!org) return;
        setName(org.name || "");
        setCountry(org.country || "");
        setAddress(org.address || "");
        const nextCurr = (org.base_currency || ctxBaseCurrency || "USD").toUpperCase();
        setBaseCurrency(nextCurr);
        updateBaseCurrency(nextCurr).catch(() => {});
        setTaxId(org.tax_id || "");
        setDefaultTaxRate(String(org.default_tax_rate ?? 0));
      })
      .catch(() => {});
  }, [isOnline]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    await updateBaseCurrency(baseCurrency);
    if (!isOnline) {
      setStatusMsg(`Currency updated to ${baseCurrency} locally. Connect online to sync shop details.`);
      return;
    }
    if (!name.trim()) return;
    setSaving(true);
    const res = await apiFetch("/api/settings/branding", {
      method: "PATCH",
      body: JSON.stringify({
        name: name.trim(),
        country: country.trim(),
        address: address.trim(),
        base_currency: baseCurrency,
        tax_id: taxId.trim(),
        default_tax_rate: Number(defaultTaxRate) || 0,
      }),
    });
    setSaving(false);
    if (res.ok) {
      await refreshUser();
      setStatusMsg(`Shop settings saved (${baseCurrency}) and synced across POS & Sales.`);
    } else {
      setStatusMsg(res.error || "Could not save settings.");
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-2xl mx-auto space-y-5">
        <div>
          <h1 className="text-xl font-extrabold text-white">Shop &amp; Counter Settings</h1>
          <p className="text-xs text-slate-400">Signed in as {user?.email}</p>
        </div>

        {/* Web Billing Card (Billing stays on doneasap.app) */}
        <div className="rounded-2xl bg-[#0e1320] border border-yellow-400/25 p-5 flex items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-yellow-400" />
              <span className="text-sm font-extrabold text-white">
                {entitlement?.planName || "Workspace Plan"} ·{" "}
                {(entitlement?.status || "Active").toUpperCase()}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Subscriptions and billing are managed securely on doneasap.app.
            </p>
          </div>
          <button
            onClick={() => openExternalUrl("https://doneasap.app/dashboard?view=billing")}
            className="px-4 py-2 rounded-xl bg-yellow-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <span>Manage on Web</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Offline Sync Card */}
        <div className="rounded-2xl bg-[#0e1320] border border-white/10 p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-bold text-white">
              {pendingCount > 0
                ? `${pendingCount} offline sale(s) queued for sync`
                : "All counter sales synced with DoneAsap"}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              {lastSyncedAt
                ? `Last synced ${new Date(lastSyncedAt).toLocaleString()}`
                : "Not synced yet"}
            </p>
          </div>
          <button
            onClick={() => triggerSync()}
            disabled={!isOnline || isSyncing}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
            {isSyncing ? "Syncing..." : "Sync Now"}
          </button>
        </div>

        {/* Software Updates Card */}
        <div className="rounded-2xl bg-[#0e1320] border border-white/10 p-5 flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-bold text-white">DoneAsap POS v{APP_VERSION}</p>
            <p className="text-xs text-slate-400">
              {updateMsg || "Updates install in-place without losing offline sales or login."}
            </p>
          </div>
          {updateInfo?.available && updateInfo.update ? (
            <button
              onClick={handleInstallUpdate}
              disabled={installingUpdate}
              className="px-4 py-2 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              {installingUpdate
                ? updatePct !== null
                  ? `Updating ${updatePct}%...`
                  : "Installing..."
                : `Install v${updateInfo.version}`}
            </button>
          ) : (
            <button
              onClick={handleCheckUpdate}
              disabled={checkingUpdate || !isOnline}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
              {checkingUpdate ? "Checking..." : "Check for Updates"}
            </button>
          )}
        </div>

        {/* Shop Identity Form */}
        <form
          onSubmit={handleSave}
          className="rounded-2xl bg-[#0e1320] border border-white/10 p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-yellow-400" />
            <h2 className="text-sm font-extrabold text-white">Shop Receipt Details</h2>
          </div>
          {statusMsg && <p className="text-xs text-emerald-400 font-semibold">{statusMsg}</p>}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-slate-400">Shop Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-slate-400">Country</label>
              <input
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-slate-400">TPIN / Tax ID</label>
              <input
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-slate-400">Default Tax (%)</label>
              <input
                value={defaultTaxRate}
                onChange={(e) => setDefaultTaxRate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold uppercase text-slate-400">Currency</label>
            <div className="flex flex-wrap gap-2">
              {CURRENCIES.map((cur) => (
                <button
                  type="button"
                  key={cur}
                  onClick={() => setBaseCurrency(cur)}
                  className={`px-3 py-1 rounded-full text-xs font-bold border cursor-pointer ${
                    baseCurrency === cur
                      ? "bg-yellow-400 text-slate-950 border-yellow-400"
                      : "bg-white/5 text-slate-300 border-white/10"
                  }`}
                >
                  {cur}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold uppercase text-slate-400">Shop Address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-yellow-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? "Saving..." : isOnline ? "Save Shop Settings" : "Save Currency Locally"}
          </button>
        </form>

        <button
          onClick={logout}
          className="w-full py-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" /> Sign Out &amp; Clear Offline Counter Data
        </button>
      </div>
    </div>
  );
}
