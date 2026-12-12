import { useState } from "react";
import { CreditCard, ExternalLink, LogOut, RefreshCw } from "lucide-react";
import { openExternalUrl } from "../lib/api";
import { useAuth } from "../lib/auth-context";

export function BillingGateScreen() {
  const { user, refreshBilling, logout } = useAuth();
  const [checking, setChecking] = useState(false);

  const handleRefresh = async () => {
    setChecking(true);
    await refreshBilling();
    setChecking(false);
  };

  return (
    <div className="min-h-screen bg-[#06080f] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-3xl bg-[#0e1320] border border-yellow-400/30 p-8 text-center space-y-5 shadow-2xl">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-yellow-400/15 border border-yellow-400/35 flex items-center justify-center">
          <CreditCard className="w-7 h-7 text-yellow-400" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-extrabold text-white">Activate DoneAsap on Web</h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            Billing is managed securely on <strong className="text-white">doneasap.app</strong>.
            Start your 7-day free trial or activate your plan on the web to unlock{" "}
            <strong className="text-yellow-300">{user?.email}</strong> on this Windows POS counter.
          </p>
        </div>

        <div className="space-y-2.5 pt-1">
          <button
            onClick={() => openExternalUrl("https://doneasap.app/dashboard?view=billing")}
            className="w-full py-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>Open Billing on doneasap.app</span>
            <ExternalLink className="w-4 h-4" />
          </button>

          <button
            onClick={handleRefresh}
            disabled={checking}
            className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
            <span>{checking ? "Checking subscription..." : "I've Activated — Refresh Access"}</span>
          </button>

          <button
            onClick={logout}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white pt-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
