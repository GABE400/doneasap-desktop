import { useEffect, useState } from "react";
import { BarChart3, Download, ExternalLink, Receipt, RefreshCw, Settings, ShoppingCart, Wallet, Wifi, WifiOff } from "lucide-react";
import { AuthProvider, useAuth } from "./lib/auth-context";
import { getLastNetworkError, openExternalUrl } from "./lib/api";
import { checkForAppUpdate, downloadAndInstallUpdate, type UpdateCheckResult } from "./lib/updater";
import { AuthScreen } from "./components/AuthScreen";
import { OnboardingScreen } from "./components/OnboardingScreen";
import { BillingGateScreen } from "./components/BillingGateScreen";
import { PosRegister } from "./components/PosRegister";
import { TillView } from "./components/TillView";
import { ReceiptsView } from "./components/ReceiptsView";
import { SalesView } from "./components/SalesView";
import { SettingsView } from "./components/SettingsView";

function DesktopShell() {
  const { user, billingLockReason, isLoading, isOnline, isSyncing, pendingCount, triggerSync } =
    useAuth();
  const [tab, setTab] = useState<"pos" | "till" | "sales" | "receipts" | "settings">("pos");
  const [pendingUpdate, setPendingUpdate] = useState<UpdateCheckResult | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updatePct, setUpdatePct] = useState<number | null>(null);

  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    checkForAppUpdate().then((res) => {
      if (!cancelled && res.available && res.update) {
        setPendingUpdate(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  const handleInstallBannerUpdate = async () => {
    if (!pendingUpdate?.update || installingUpdate) return;
    setInstallingUpdate(true);
    try {
      await downloadAndInstallUpdate(pendingUpdate.update, setUpdatePct);
    } catch {
      setInstallingUpdate(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#06080f] flex flex-col items-center justify-center gap-4">
        <img src="/brand/logo-dark.png" alt="DoneAsap" className="h-9 object-contain" />
        <div className="w-6 h-6 rounded-full border-2 border-yellow-400 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!user) return <AuthScreen />;
  if (user.onboardingCompleted === false || user.emailVerified === false) {
    return <OnboardingScreen />;
  }

  if (billingLockReason) return <BillingGateScreen reason={billingLockReason} />;

  return (
    <div className="h-screen flex flex-col bg-[#06080f] text-white overflow-hidden">
      {/* Top Counter Navigation Bar */}
      <header className="h-14 px-5 bg-[#0b0f1a] border-b border-white/10 flex items-center justify-between gap-4 shrink-0 no-print">
        <div className="flex items-center gap-5">
          <img src="/brand/logo-dark.png" alt="DoneAsap" className="h-6 object-contain" />
          <nav className="flex items-center gap-1.5">
            {(
              [
                { id: "pos", label: "Counter POS", Icon: ShoppingCart },
                { id: "till", label: "Till & Cash", Icon: Wallet },
                { id: "sales", label: "Sales", Icon: BarChart3 },
                { id: "receipts", label: "Receipts", Icon: Receipt },
                { id: "settings", label: "Settings", Icon: Settings },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                    active
                      ? "bg-yellow-400 text-slate-950"
                      : "text-slate-300 hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => openExternalUrl("https://doneasap.app/dashboard")}
            title="Open full DoneAsap Web HQ (CRM, AI Studio, Payroll & Billing)"
            className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-200 hover:text-yellow-300 flex items-center gap-1.5 cursor-pointer transition"
          >
            <span>Web HQ</span>
            <ExternalLink className="w-3 h-3 text-yellow-400" />
          </button>

          <span
            title={isOnline ? "Connected to doneasap.app" : getLastNetworkError() || "Offline mode"}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1.5 border ${
              isOnline
                ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                : "bg-amber-500/10 text-amber-300 border-amber-500/30"
            }`}
          >
            {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {isOnline ? "Online" : "Offline"}
          </span>

          <button
            onClick={() => triggerSync()}
            disabled={isSyncing}
            className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isSyncing ? "animate-spin" : ""}`} />
            <span>
              {isSyncing
                ? "Syncing..."
                : pendingCount > 0
                ? `Sync (${pendingCount})`
                : "Sync"}
            </span>
          </button>
        </div>
      </header>

      {pendingUpdate?.available && pendingUpdate.update && (
        <div className="px-5 py-2 bg-yellow-400/15 border-b border-yellow-400/30 flex items-center justify-between gap-3 text-xs no-print">
          <div className="flex items-center gap-2 text-yellow-200 font-semibold">
            <Download className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
            <span>
              DoneAsap POS v{pendingUpdate.version} is available
              {pendingUpdate.notes ? ` — ${pendingUpdate.notes}` : ""}
            </span>
          </div>
          <button
            onClick={handleInstallBannerUpdate}
            disabled={installingUpdate}
            className="px-3 py-1 rounded-full bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-[11px] cursor-pointer disabled:opacity-60 shrink-0"
          >
            {installingUpdate
              ? updatePct !== null
                ? `Updating ${updatePct}%...`
                : "Installing..."
              : "Update & Restart"}
          </button>
        </div>
      )}

      {tab === "pos" ? (
        <PosRegister />
      ) : tab === "till" ? (
        <TillView />
      ) : tab === "sales" ? (
        <SalesView />
      ) : tab === "receipts" ? (
        <ReceiptsView />
      ) : (
        <SettingsView />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <DesktopShell />
    </AuthProvider>
  );
}
