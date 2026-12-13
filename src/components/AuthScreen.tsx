import React, { useState } from "react";
import { ArrowRight, Eye, EyeOff, Globe, KeyRound, Lock, Mail, User, Building2, WifiOff, CheckCircle2 } from "lucide-react";
import { API_BASE_URL, apiFetch, openExternalUrl } from "../lib/api";
import { useAuth } from "../lib/auth-context";

export function AuthScreen() {
  const { login, loginWithToken, signup } = useAuth();
  const [mode, setMode] = useState<"login" | "signup" | "forgot">("login");
  const [name, setName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(true);
  const [showCodeBox, setShowCodeBox] = useState(false);
  const [handoffCode, setHandoffCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleBrowserSignIn = async () => {
    setError(null);
    setInfo("Opened doneasap.app in your browser. If you're already logged in there, this app will connect automatically.");
    await openExternalUrl(`${API_BASE_URL}/desktop-auth`);
  };

  const handleCodeSignIn = async () => {
    if (!handoffCode.trim()) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    const res = await loginWithToken(handoffCode.trim());
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Invalid or expired sign-in code.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (mode === "forgot") {
      if (!email.trim()) {
        setError("Enter your account email address.");
        return;
      }
      setBusy(true);
      const res = await apiFetch<{ message?: string }>("/api/auth/forgot-password", {
        method: "POST",
        skipAuth: true,
        body: JSON.stringify({ email: email.trim() }),
      });
      setBusy(false);
      if (!res.ok) {
        setError(res.error || "Could not send reset email.");
        return;
      }
      setInfo(res.data?.message || "If an account exists, a password reset link has been sent.");
      return;
    }

    if (!email.trim() || !password) {
      setError("Please enter your email and password.");
      return;
    }

    setBusy(true);
    try {
      if (mode === "login") {
        const res = await login(email.trim(), password);
        if (!res.ok) setError(res.error || "Invalid credentials.");
      } else {
        if (!acceptedTerms) {
          setError("Please accept the DoneAsap Terms & Conditions to create your account.");
          return;
        }
        if (!name.trim() || password.length < 6) {
          setError("Enter your name and a password (6+ characters).");
          return;
        }
        const res = await signup({
          name: name.trim(),
          companyName: companyName.trim() || undefined,
          email: email.trim(),
          password,
        });
        if (!res.ok) setError(res.error || "Could not create account.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#06080f] flex items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-3">
          <img
            src="/brand/logo-dark.png"
            alt="DoneAsap"
            className="h-9 mx-auto object-contain"
          />
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-yellow-400/10 border border-yellow-400/25 text-yellow-300 text-xs font-semibold">
            <WifiOff className="w-3.5 h-3.5" />
            <span>Offline-First Windows Shop Counter POS</span>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-3xl bg-[#0e1320] border border-white/10 p-7 space-y-4 shadow-2xl"
        >
          <div>
            <h1 className="text-xl font-bold text-white">
              {mode === "login"
                ? "Sign in to your counter"
                : mode === "signup"
                ? "Create your shop account"
                : "Reset password"}
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              {mode === "login"
                ? "Syncs products, stock, and receipts with doneasap.app"
                : mode === "signup"
                ? "Start ringing up walk-in sales even without internet"
                : "We'll email you a secure password reset link"}
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {error}
            </div>
          )}

          {info && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{info}</span>
            </div>
          )}

          {mode === "signup" && (
            <>
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <User className="w-3 h-3" /> Full Name
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Jane Banda"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-yellow-400"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Building2 className="w-3 h-3" /> Shop / Business Name
                </label>
                <input
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Lusaka Hardware & Retail"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-yellow-400"
                />
              </div>
            </>
          )}

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Mail className="w-3 h-3" /> Work Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@shop.com"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-yellow-400"
            />
          </div>

          {mode !== "forgot" && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Lock className="w-3 h-3" /> Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 pr-10 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-yellow-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          {mode === "login" && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowCodeBox((v) => !v)}
                  className="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <KeyRound className="w-3 h-3" />
                  <span>{showCodeBox ? "Hide sign-in code" : "Have a sign-in code?"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("forgot");
                    setError(null);
                    setInfo(null);
                  }}
                  className="text-xs font-semibold text-yellow-400 hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>

              <button
                type="button"
                onClick={handleBrowserSignIn}
                className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer transition"
              >
                <Globe className="w-3.5 h-3.5 text-yellow-400" />
                <span>Continue with Browser (doneasap.app)</span>
              </button>

              {showCodeBox && (
                <div className="flex gap-2 pt-1">
                  <input
                    value={handoffCode}
                    onChange={(e) => setHandoffCode(e.target.value)}
                    placeholder="Paste code from doneasap.app/desktop-auth"
                    className="flex-1 px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-yellow-400"
                  />
                  <button
                    type="button"
                    onClick={handleCodeSignIn}
                    disabled={busy || !handoffCode.trim()}
                    className="px-3 py-2 rounded-xl bg-yellow-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
                  >
                    Connect
                  </button>
                </div>
              )}
            </div>
          )}

          {mode === "signup" && (
            <label className="flex items-start gap-2.5 text-[11px] text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="mt-0.5 accent-yellow-400"
              />
              <span>
                I agree to the DoneAsap{" "}
                <button
                  type="button"
                  onClick={() => openExternalUrl("https://doneasap.app/terms")}
                  className="text-yellow-400 font-semibold hover:underline cursor-pointer"
                >
                  Terms &amp; Conditions
                </button>{" "}
                and{" "}
                <button
                  type="button"
                  onClick={() => openExternalUrl("https://doneasap.app/refund-policy")}
                  className="text-yellow-400 font-semibold hover:underline cursor-pointer"
                >
                  Privacy &amp; Refund Policy
                </button>
                .
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
          >
            <span>
              {busy
                ? "Please wait..."
                : mode === "login"
                ? "Sign In to POS"
                : mode === "signup"
                ? "Create Shop Workspace"
                : "Send Reset Link"}
            </span>
            {!busy && <ArrowRight className="w-4 h-4" />}
          </button>

          <div className="text-center text-xs text-slate-400 pt-1">
            {mode === "login" ? (
              <>
                New to DoneAsap?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("signup");
                    setError(null);
                  }}
                  className="text-yellow-400 font-bold hover:underline cursor-pointer"
                >
                  Create account
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                    setInfo(null);
                  }}
                  className="text-yellow-400 font-bold hover:underline cursor-pointer"
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
