import { useState } from "react";
import { Clock, CreditCard, ExternalLink, LogOut, RefreshCw, ShieldAlert, Wifi } from "lucide-react";
import { openExternalUrl } from "../lib/api";
import { OFFLINE_GRACE_DAYS, useAuth, type BillingLockReason } from "../lib/auth-context";

interface BillingGateScreenProps {
  reason: NonNullable<BillingLockReason>;
}

export function BillingGateScreen({ reason }: BillingGateScreenProps) {
  const { user, isOnline, refreshBilling, logout } = useAuth();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRefresh = async () => {
    setError(null);
    setChecking(true);
    const updated = await refreshBilling();
    setChecking(false);
    if (!updated) {
      setError(
        isOnline
          ? "Could not reach doneasap.app to verify your subscription. Please try again."
          : "You appear to be offline. Connect to the internet to verify your subscription."
      );
    } else if (!updated.hasAccess) {
      setError("Your workspace does not have an active plan yet. Activate or renew on doneasap.app first.");
    }
  };

  const copy = (() => {
    switch (reason) {
      case "subscription_expired":
        return {
          Icon: ShieldAlert,
          title: "Subscription or Trial Expired",
          body: (
            <>
              Your trial or billing period for <strong className="text-yellow-300">{user?.email}</strong>{" "}
              has ended. Renew your plan on <strong className="text-white">doneasap.app</strong> to
              keep ringing up walk-in POS sales on this counter.
            </>
          ),
          ctaLabel: "Renew Plan on doneasap.app",
          showWebCta: true,
        };
      case "offline_grace_expired":
        return {
          Icon: Wifi,
          title: "Online License Check Required",
          body: (
            <>
              This POS terminal has been offline for more than{" "}
              <strong className="text-white">{OFFLINE_GRACE_DAYS} days</strong>. Connect to the
              internet and click below to re-verify your active DoneAsap subscription.
            </>
          ),
          ctaLabel: "Manage Billing on doneasap.app",
          showWebCta: true,
        };
      case "clock_tampered":
        return {
          Icon: Clock,
          title: "System Clock Verification Required",
          body: (
            <>
              Your computer's date/time appears to have moved backwards. Please restore the correct
              Windows system clock and verify your subscription online to resume POS sales.
            </>
          ),
          ctaLabel: "Open Billing on doneasap.app",
          showWebCta: false,
        };
      case "verification_required":
        return {
          Icon: Wifi,
          title: "Verify Subscription Online",
          body: (
            <>
              Connect to the internet once to confirm your active DoneAsap plan for{" "}
              <strong className="text-yellow-300">{user?.email}</strong>. After verification, you
              can sell offline for up to {OFFLINE_GRACE_DAYS} days between syncs.
            </>
          ),
          ctaLabel: "Open Billing on doneasap.app",
          showWebCta: true,
        };
      case "activation_required":
      default:
        return {
          Icon: CreditCard,
          title: "Activate DoneAsap on Web",
          body: (
            <>
              Billing is managed securely on <strong className="text-white">doneasap.app</strong>.
              Start your 7-day free trial or activate your plan on the web to unlock{" "}
              <strong className="text-yellow-300">{user?.email}</strong> on this Windows POS counter.
            </>
          ),
          ctaLabel: "Open Billing on doneasap.app",
          showWebCta: true,
        };
    }
  })();

  const Icon = copy.Icon;

  return (
    <div className="min-h-screen bg-[#06080f] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-3xl bg-[#0e1320] border border-yellow-400/30 p-8 text-center space-y-5 shadow-2xl">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-yellow-400/15 border border-yellow-400/35 flex items-center justify-center">
          <Icon className="w-7 h-7 text-yellow-400" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-extrabold text-white">{copy.title}</h1>
          <p className="text-xs text-slate-300 leading-relaxed">{copy.body}</p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="space-y-2.5 pt-1">
          {copy.showWebCta && (
            <button
              onClick={() => openExternalUrl("https://doneasap.app/dashboard?view=billing")}
              className="w-full py-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>{copy.ctaLabel}</span>
              <ExternalLink className="w-4 h-4" />
            </button>
          )}

          <button
            onClick={handleRefresh}
            disabled={checking}
            className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
            <span>{checking ? "Verifying subscription..." : "Verify Subscription Online"}</span>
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
