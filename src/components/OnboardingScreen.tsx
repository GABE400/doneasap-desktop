import React, { useState } from "react";
import { Building2, CheckCircle2, LogOut, Mail, RefreshCw } from "lucide-react";
import { apiFetch } from "../lib/api";
import { useAuth } from "../lib/auth-context";

const CURRENCIES = ["USD", "ZMW", "ZAR", "KES", "NGN", "GBP", "EUR"] as const;

export function OnboardingScreen() {
  const { user, refreshUser, refreshBilling, updateBaseCurrency, triggerSync, logout } = useAuth();
  const [companyName, setCompanyName] = useState(user?.organizationName || "");
  const [country, setCountry] = useState("Zambia");
  const [baseCurrency, setBaseCurrency] = useState(user?.baseCurrency || "ZMW");
  const [taxId, setTaxId] = useState("");
  const [defaultTaxRate, setDefaultTaxRate] = useState("0");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleResend = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    const res = await apiFetch<{ message?: string }>("/api/auth/resend-verification", {
      method: "POST",
    });
    setBusy(false);
    if (res.ok) setMsg(res.data?.message || `Verification link sent to ${user?.email}.`);
    else setErr(res.error || "Could not resend verification email.");
  };

  const handleCheckVerified = async () => {
    setBusy(true);
    setErr(null);
    const u = await refreshUser();
    setBusy(false);
    if (!u?.emailVerified) {
      setErr("Email is not verified yet. Please click the link in your inbox (or spam folder).");
    }
  };

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) {
      setErr("Please enter your shop or company name.");
      return;
    }
    setBusy(true);
    setErr(null);
    const res = await apiFetch("/api/onboarding", {
      method: "POST",
      body: JSON.stringify({
        companyName: companyName.trim(),
        industry: "Retail & POS",
        teamSize: "1-5",
        country: country.trim(),
        baseCurrency,
        taxId: taxId.trim(),
        isVatRegistered: Number(defaultTaxRate) > 0,
        defaultTaxRate: Number(defaultTaxRate) || 0,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setErr(res.error || "Could not save shop profile.");
      return;
    }
    await updateBaseCurrency(baseCurrency);
    await refreshUser();
    await refreshBilling();
    triggerSync().catch(() => {});
  };

  if (user?.emailVerified === false) {
    return (
      <div className="min-h-screen bg-[#06080f] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-3xl bg-[#0e1320] border border-amber-400/30 p-7 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center">
            <Mail className="w-7 h-7 text-amber-300" />
          </div>
          <h1 className="text-xl font-extrabold text-white">Verify Your Email First</h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            Click the verification link sent to <strong className="text-white">{user.email}</strong>{" "}
            to unlock your DoneAsap POS shop setup.
          </p>
          {err && <p className="text-xs text-red-400">{err}</p>}
          {msg && <p className="text-xs text-emerald-400">{msg}</p>}
          <div className="space-y-2.5 pt-2">
            <button
              onClick={handleCheckVerified}
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-yellow-400 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              I&apos;ve Verified — Continue
            </button>
            <button
              onClick={handleResend}
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-white/5 border border-white/10 text-white font-semibold text-xs cursor-pointer"
            >
              Resend Verification Email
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

  return (
    <div className="min-h-screen bg-[#06080f] flex items-center justify-center p-6">
      <form
        onSubmit={handleComplete}
        className="w-full max-w-lg rounded-3xl bg-[#0e1320] border border-white/10 p-7 space-y-5 shadow-2xl"
      >
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-yellow-400/15 border border-yellow-400/30 flex items-center justify-center">
            <Building2 className="w-5 h-5 text-yellow-400" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">Set Up Your Shop Counter</h1>
            <p className="text-xs text-slate-400">
              Printed on every walk-in receipt and synced with doneasap.app
            </p>
          </div>
        </div>

        {err && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            {err}
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Shop / Business Name *
          </label>
          <input
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            placeholder="e.g. Lusaka Express Mart"
            className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Country
            </label>
            <input
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Default Tax / VAT (%)
            </label>
            <input
              value={defaultTaxRate}
              onChange={(e) => setDefaultTaxRate(e.target.value)}
              placeholder="0"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Shop Currency
          </label>
          <div className="flex flex-wrap gap-2">
            {CURRENCIES.map((cur) => (
              <button
                type="button"
                key={cur}
                onClick={() => setBaseCurrency(cur)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
                  baseCurrency === cur
                    ? "bg-yellow-400 text-slate-950 border-yellow-400"
                    : "bg-white/5 text-slate-300 border-white/10 hover:border-white/25"
                }`}
              >
                {cur}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            TPIN / Tax ID (Optional)
          </label>
          <input
            value={taxId}
            onChange={(e) => setTaxId(e.target.value)}
            placeholder="Shown on shop receipts"
            className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full py-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          <CheckCircle2 className="w-4 h-4" />
          {busy ? "Saving Shop..." : "Launch Counter POS"}
        </button>
      </form>
    </div>
  );
}
