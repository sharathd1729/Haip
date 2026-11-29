"use client";
// The email + password sign-in form (with the two-step code), shared by HAIP's /login and Yaad's /yaad/login. Branding comes
// in as props; the sign-in logic is the same for both.
import { useState, useEffect, type ReactNode } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, Lock, Mail } from "@/lib/icons";
import api, { clearTokenCache } from "@/lib/api";
import { safeCallback } from "@/lib/authRedirect";
import { httpStatus } from "@/lib/bookings";
import { cn } from "@/lib/utils";
import { AuthButton, CheckRow, ErrorNote, Field, IconInput, PasswordInput, authLink } from "./AuthShell";

export interface LoginBrand {
  title: string;
  subtitle: string;
  /** Phone only: the page's own headline (the phone has no brand panel). */
  phoneTitle?: string;
  phoneSubtitle?: string;
  signupPrompt: string;
  signupLabel: string;
  signupHref: string;
  defaultCallback: string;   // where to go when no (safe) callbackUrl was given
  callbackUnder?: string | string[];    // only return to pages at or below this path
}

export const HAIP_LOGIN: LoginBrand = {
  title: "Sign in", subtitle: "to your HAIP workspace",
  phoneTitle: "No guest left on read.", phoneSubtitle: "Sign in to your HAIP workspace.",
  signupPrompt: "New to HAIP?", signupLabel: "Create a workspace", signupHref: "/register", defaultCallback: "/dashboard",
};

type Problem = { text: ReactNode; field?: "email" | "password" | "code" };

/** Says what went wrong and what to do; a server or network failure never reads as a wrong password. */
function signInProblem(status: number | undefined): Problem {
  if (status === 401) return { field: "password", text: <>That email and password don&apos;t match. Check the password, or <Link href="/forgot-password" className="font-bold underline">reset it</Link>.</> };
  if (status === 422) return { field: "email", text: "Check the email address: it doesn't look complete." };
  if (status === 429) return { text: "Too many tries. Wait a minute, then try again." };
  if (status === undefined) return { text: "HAIP didn't answer. Check your connection and try again." };
  return { text: `HAIP couldn't sign you in (error ${status}). Try again in a minute.` };
}

/** Six boxes over one real input: a pasted code or the keyboard's one-time-code suggestion fills them all. */
function CodeBoxes({ value, onChange, invalid }: { value: string; onChange: (v: string) => void; invalid?: boolean }) {
  const [focused, setFocused] = useState(true);
  return (
    <div className="relative">
      <input id="mfa-code" autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
        value={value} onChange={e => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} aria-invalid={invalid || undefined}
        aria-describedby={invalid ? "mfa-code-error" : undefined}
        className="absolute inset-0 z-10 w-full cursor-text text-base opacity-0" />
      <div aria-hidden className="grid grid-cols-6 gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className={cn(
            "grid aspect-[5/6] max-h-[60px] place-items-center rounded-xl border bg-[var(--haip-card)] font-[family-name:var(--font-display)] text-[26px] font-bold tabular-nums text-foreground",
            invalid ? "border-[var(--haip-status-danger-fg)]" : "border-[var(--haip-border-strong)]",
            focused && i === Math.min(value.length, 5) && !invalid && "border-primary shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_18%,transparent)]",
          )}>{value[i] ?? ""}</span>
        ))}
      </div>
    </div>
  );
}

// Uses useSearchParams, so it must be rendered inside <Suspense>.
// `pinActions`: on a phone the main button sits at the bottom of the screen (the page gives the form the full height).
export function LoginForm({ brand = HAIP_LOGIN, pinActions = false, note }: { brand?: LoginBrand; pinActions?: boolean; note?: ReactNode }) {
  const router = useRouter();
  const params = useSearchParams();
  // Set by middleware when a protected page (e.g. the AI-assistant consent screen) bounced a logged-out user here.
  const callbackUrl = safeCallback(params.get("callbackUrl"), brand.defaultCallback, brand.callbackUnder);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");

  // Two-step code (shown when the account has an authenticator app turned on)
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaToken, setMfaToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");

  useEffect(() => {
    if (params.get("registered") === "1") setSuccessMsg("Your workspace is ready. Sign in to continue.");
  }, [params]);

  const finish = async (tokens: { access_token: string; refresh_token: string }) => {
    const res = await signIn("credentials", {
      preAuthAccessToken: tokens.access_token, preAuthRefreshToken: tokens.refresh_token,
      remember: remember ? "1" : "0", redirect: false,
    });
    if (res?.error) { setProblem({ text: "Your password was right, but the session didn't start. Try again." }); setLoading(false); return; }
    clearTokenCache();   // never show the previous account's cached data
    router.push(callbackUrl);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setLoading(true);
    try {
      const data = await api.post("/auth/login", { email, password }).then(r => r.data);
      if (data.mfa_required) { setMfaToken(data.mfa_token); setMfaRequired(true); setLoading(false); return; }
      await finish(data);
    } catch (err: unknown) {
      const status = httpStatus(err);
      if (status !== undefined && status < 500) { setProblem(signInProblem(status)); setLoading(false); return; }
      // No answer (or a server error) from this page's API route: the server-side sign-in may still reach the backend.
      const res = await signIn("credentials", { email, password, remember: remember ? "1" : "0", redirect: false });
      setLoading(false);
      if (res?.error) { setProblem(signInProblem(status)); return; }
      clearTokenCache();
      router.push(callbackUrl);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setLoading(true);
    try {
      const data = await api.post("/auth/mfa/verify", { code: mfaCode }, { headers: { Authorization: `Bearer ${mfaToken}` } }).then(r => r.data);
      await finish(data);
    } catch (err: unknown) {
      const status = httpStatus(err);
      setLoading(false);
      // 400 = wrong code; 401 = the 5-minute sign-in token ran out (backend /auth/mfa/verify).
      if (status === 400) { setProblem({ field: "code", text: "That code didn't work. Codes change every 30 seconds: enter the one showing now." }); setMfaCode(""); return; }
      if (status === 401) { setProblem({ text: "This sign-in waited too long. Go back and sign in again." }); return; }
      setProblem(signInProblem(status));
    }
  };

  const backToSignIn = () => { setMfaRequired(false); setMfaCode(""); setMfaToken(""); setProblem(null); };
  const actions = cn("grid gap-3 pt-2", pinActions && "max-lg:mt-auto max-lg:pt-4");
  const general = problem && !problem.field ? <ErrorNote>{problem.text}</ErrorNote> : null;

  return (
    <div className={cn("flex w-full flex-col", pinActions ? "flex-1 lg:max-w-[400px] lg:flex-none" : "max-w-[400px]")}>
      {mfaRequired ? (
        <form onSubmit={handleVerifyMfa} className="flex flex-1 flex-col gap-4">
          <div>
            <button type="button" onClick={backToSignIn} className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[14px] font-semibold text-muted-foreground hover:text-foreground">
              <ArrowLeft size={18} aria-hidden />Back
            </button>
            <h1 className="text-balance font-[family-name:var(--font-display)] text-[30px] font-bold leading-tight tracking-[-0.02em] text-foreground">Enter the 6-digit code</h1>
            <p className="mt-1.5 text-[15px] text-muted-foreground">From the authenticator app for {email || "your account"}. The code changes every 30 seconds.</p>
          </div>
          <Field label="Code" htmlFor="mfa-code">
            <CodeBoxes value={mfaCode} onChange={v => { setMfaCode(v); if (problem) setProblem(null); }} invalid={problem?.field === "code"} />
            {problem?.field === "code" && <ErrorNote id="mfa-code-error">{problem.text}</ErrorNote>}
          </Field>
          <p className="flex items-start gap-2 text-[13px] text-muted-foreground"><Clock size={16} className="mt-px shrink-0" aria-hidden />This sign-in waits 5 minutes for the code, then starts again.</p>
          {general}
          <div className={actions}>
            <AuthButton type="submit" busy={loading} busyText="Checking the code" disabled={mfaCode.length !== 6}>Verify</AuthButton>
            <button type="button" onClick={backToSignIn} className={cn(authLink, "mx-auto min-h-11 text-[14.5px]")}>Use a different account</button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4">
          <div>
            <h1 className="text-balance font-[family-name:var(--font-display)] text-[30px] font-bold leading-[1.05] tracking-[-0.03em] text-foreground">
              {brand.phoneTitle ? <><span className="lg:hidden">{brand.phoneTitle}</span><span className="max-lg:hidden">{brand.title}</span></> : brand.title}
            </h1>
            <p className="mt-1.5 text-[15px] text-muted-foreground">
              {brand.phoneSubtitle ? <><span className="lg:hidden">{brand.phoneSubtitle}</span><span className="max-lg:hidden">{brand.subtitle}</span></> : brand.subtitle}
            </p>
          </div>

          {successMsg && (
            <p role="status" className="flex items-start gap-2 rounded-xl border border-[var(--haip-status-success-border)] bg-[var(--haip-status-success-bg)] px-3 py-2.5 text-[14px] text-[var(--haip-status-success-fg)]">
              <CheckCircle2 size={16} className="mt-px shrink-0" aria-hidden />{successMsg}
            </p>
          )}

          <Field label="Email" htmlFor="login-email">
            <IconInput id="login-email" icon={<Mail size={18} />} type="email" required autoComplete="username" inputMode="email"
              value={email} onChange={e => { setEmail(e.target.value); if (problem?.field === "email") setProblem(null); }} placeholder="you@yourbusiness.com"
              invalid={problem?.field === "email"} aria-describedby={problem?.field === "email" ? "login-email-error" : undefined} />
            {problem?.field === "email" && <ErrorNote id="login-email-error">{problem.text}</ErrorNote>}
          </Field>
          <Field label="Password" htmlFor="login-password" aside={<Link href="/forgot-password" className={cn(authLink, "text-[13px]")}>Forgot password?</Link>}>
            <PasswordInput id="login-password" icon={<Lock size={18} />} required autoComplete="current-password"
              value={password} onChange={e => { setPassword(e.target.value); if (problem?.field === "password") setProblem(null); }}
              invalid={problem?.field === "password"} aria-describedby={problem?.field === "password" ? "login-password-error" : undefined} />
            {problem?.field === "password" && <ErrorNote id="login-password-error">{problem.text}</ErrorNote>}
          </Field>
          <CheckRow id="remember" checked={remember} onChange={setRemember}>Keep me signed in on this device</CheckRow>
          {general}

          <div className={actions}>
            {note}
            <AuthButton type="submit" busy={loading} busyText="Signing in">Sign in <ArrowRight size={18} aria-hidden /></AuthButton>
            <p className="text-center text-[14.5px] text-muted-foreground">
              {brand.signupPrompt} <Link href={brand.signupHref} className={authLink}>{brand.signupLabel}</Link>
            </p>
          </div>
        </form>
      )}
    </div>
  );
}
