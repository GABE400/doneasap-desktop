import { useState } from "react";
import { BarChart3, Receipt, RefreshCw, Settings, ShoppingCart, Wifi, WifiOff } from "lucide-react";
import { AuthProvider, useAuth } from "./lib/auth-context";
import { AuthScreen } from "./components/AuthScreen";
import { OnboardingScreen } from "./components/OnboardingScreen";
import { BillingGateScreen } from "./components/BillingGateScreen";
import { PosRegister } from "./components/PosRegister";
import { ReceiptsView } from "./components/ReceiptsView";
import { SalesView } from "./components/SalesView";
import { SettingsView } from "./components/SettingsView";

function DesktopShell() {
  const { user, entitlement, isLoading, isOnline, isSyncing, pendingCount, triggerSync } =
    useAuth();
  const [tab, setTab] = useState<"pos" | "sales" | "receipts" | "settings">("pos");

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

  const needsActivation =
    user.role !== "admin" &&
    entitlement &&
    !entitlement.hasAccess &&
    entitlement.accessMode === "activation_required";

  if (needsActivation) return <BillingGateScreen />;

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
          <span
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
            disabled={!isOnline || isSyncing}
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

      {tab === "pos" ? (
        <PosRegister />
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
