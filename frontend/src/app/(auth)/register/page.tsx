"use client";
// Create a workspace (design canvas "Create a workspace", 29 Nov 2026): two short steps, you, then your business.
// No trial length, no "live in 10 minutes", no customer logos: nothing on this page that HAIP cannot back.
import { useState, type ComponentType, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Building, Building2, Check, HeartHandshake, Home, Hotel, Key, Lock, Mail, Map as MapIcon, Sun, Truck, User, Users } from "@/lib/icons";
import { BUSINESS_TYPE_OPTIONS } from "@/lib/segments";
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { cn } from "@/lib/utils";
import { AuthButton, AuthLogo, AuthShell, CheckRow, ErrorNote, Field, IconInput, PanelHeadline, PasswordInput, authLink } from "@/components/auth/AuthShell";

type IconT = ComponentType<{ size?: number; className?: string }>;
// One icon per business type (the shared list in lib/segments keeps its labels; Settings uses it too).
const TYPE_ICON: Record<string, IconT> = {
  caravan: Truck, villa_resort: Home, farmhouse: MapIcon, vacation_rental: Building,
  homestay: HeartHandshake, hotel: Hotel, resort: Sun, guesthouse: Key,
};

const RULES = [
  { label: "8 or more characters", ok: (p: string) => p.length >= 8 },
  { label: "A capital letter", ok: (p: string) => /[A-Z]/.test(p) },
  { label: "A number or symbol", ok: (p: string) => /[^A-Za-z]/.test(p) },
];

type FieldKey = "name" | "email" | "password" | "tenant_name" | "slug" | "type" | "terms";
type Problem = { field?: FieldKey; text: ReactNode };

/** The register endpoint's words, said plainly, with the field they belong to. */
function registerProblem(status: number, detail: unknown): Problem {
  const d = typeof detail === "string" ? detail.toLowerCase() : "";
  if (d.includes("email already")) return { field: "email", text: <>An account with this email already exists. <Link href="/login" className="font-bold underline">Sign in</Link> instead.</> };
  if (d.includes("slug") && d.includes("taken")) return { field: "slug", text: "That address is taken. Try adding your city, like yourname-goa." };
  if (d.includes("password")) return { field: "password", text: "Use 8 or more characters." };
  if (d.includes("name and url")) return { field: "tenant_name", text: "Add your business name and workspace address." };
  if (status === 422) return { field: "email", text: "Check the email address: it doesn't look complete." };
  if (status === 429) return { text: "Too many tries. Wait a minute, then try again." };
  return { text: `HAIP couldn't create the workspace (error ${status}). Try again in a minute.` };
}

const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function Switch({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-11 w-full items-center gap-3 py-1 text-left">
      <span className="min-w-0 flex-1"><span className="block text-[14px] text-foreground">{label}</span><span className="block text-[12.5px] text-muted-foreground">{hint}</span></span>
      <span aria-hidden className={cn("relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-150", on ? "bg-primary" : "bg-[color-mix(in_srgb,var(--haip-fg-subtle)_45%,transparent)]")}>
        <span className={cn("absolute top-[3px] size-4 rounded-full bg-[var(--haip-card)] transition-[left] duration-150", on ? "left-[19px]" : "left-[3px]")} />
      </span>
    </button>
  );
}

function Progress({ step }: { step: 1 | 2 }) {
  return (
    <span className="flex items-center gap-2 text-[13px] font-bold text-muted-foreground" aria-label={`Step ${step} of 2`}>
      <i className="h-1 flex-1 rounded-full bg-primary" /><i className={cn("h-1 flex-1 rounded-full", step === 2 ? "bg-primary" : "bg-[var(--haip-border)]")} />
      <span className="max-lg:hidden">Step {step} of 2</span>
    </span>
  );
}

function Panel() {
  const steps = [
    { n: 1, title: "Create your workspace", sub: <>Your details and your business</> },
    { n: 2, title: "Connect your channels", sub: <>{(["whatsapp", "instagram", "call"] as const).map(ch => <ChannelIcon key={ch} channel={ch} className="size-5 [&_svg]:size-3.5" />)}your own numbers and accounts</> },
    { n: 3, title: "Invite your team", sub: <><Users size={15} aria-hidden />Each person gets their own sign-in</> },
  ];
  return (
    <>
      <AuthLogo onPanel />
      <PanelHeadline title="Your workspace, ready in three steps.">
        Create it now. Connect your channels and invite your team when you are ready; nothing goes live until you connect a channel.
      </PanelHeadline>
      <ol className="max-w-[420px]">
        {steps.map(s => (
          <li key={s.n} className="relative flex items-start gap-3.5 py-3 [&+li]:before:absolute [&+li]:before:-top-3 [&+li]:before:left-[17px] [&+li]:before:h-6 [&+li]:before:w-0.5 [&+li]:before:bg-white/15">
            <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl border font-bold tabular-nums", s.n === 1 ? "border-transparent bg-primary text-primary-foreground" : "border-white/15 bg-white/[0.07]")}>{s.n}</span>
            <span><b className="block text-[15px]">{s.title}</b><small className="mt-0.5 flex items-center gap-1.5 text-[13px] text-white/70">{s.sub}</small></span>
          </li>
        ))}
      </ol>
      <p className="text-[12.5px] text-white/70">Plans and prices: <Link href="/pricing" className="font-bold text-white underline">see pricing</Link></p>
    </>
  );
}

export default function RegisterPage() {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [form, setForm] = useState({ name: "", email: "", password: "", tenant_name: "", tenant_slug: "" });
  const [slugEdited, setSlugEdited] = useState(false);
  const [businessType, setBusinessType] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [consentMarketing, setConsentMarketing] = useState(false);
  const [consentAnalytics, setConsentAnalytics] = useState(false);

  const set = (k: keyof typeof form, v: string) => {
    setForm(f => ({ ...f, [k]: v, ...(k === "tenant_name" && !slugEdited ? { tenant_slug: slugify(v) } : {}) }));
    if (problem?.field) setProblem(null);
  };
  const err = (f: FieldKey) => (problem?.field === f ? problem.text : undefined);
  const errId = (f: FieldKey, id: string) => (problem?.field === f ? `${id}-error` : undefined);

  const toStep2 = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!form.name.trim()) return setProblem({ field: "name", text: "Add your name." });
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) return setProblem({ field: "email", text: "Add your work email, like you@yourbusiness.com." });
    if (form.password.length < 8) return setProblem({ field: "password", text: "Use 8 or more characters." });
    setProblem(null);
    setStep(2);
  };

  const create = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!form.tenant_name.trim()) return setProblem({ field: "tenant_name", text: "Add your business name." });
    if (!form.tenant_slug) return setProblem({ field: "slug", text: "Add a workspace address: letters, numbers and dashes." });
    if (!businessType) return setProblem({ field: "type", text: "Pick what you run. It sets the words HAIP uses." });
    if (!agreed) return setProblem({ field: "terms", text: "Agree to the Terms and Privacy policy to create the workspace." });
    setLoading(true);
    setProblem(null);
    try {
      // NEXT_PUBLIC_API_URL may already end with /api/v1; "" = same origin, through the Next.js proxy rewrite.
      const raw = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");
      const base = raw.endsWith("/api/v1") ? raw.slice(0, -7) : raw;
      const res = await fetch(`${base}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name.trim(), email: form.email.trim(), password: form.password,
          tenant_name: form.tenant_name.trim(), tenant_slug: form.tenant_slug, business_type: businessType,
          consent_transactional: true, consent_marketing: consentMarketing, consent_analytics: consentAnalytics,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        const p = registerProblem(res.status, d.detail);
        setProblem(p);
        if (p.field === "email" || p.field === "password" || p.field === "name") setStep(1);
        return;
      }
      const result = await signIn("credentials", { redirect: false, email: form.email.trim(), password: form.password });
      // The workspace exists either way: if the sign-in did not start, the sign-in page says it is ready.
      router.push(result?.error ? "/login?registered=1" : "/dashboard");
    } catch {
      setProblem({ text: "HAIP didn't answer. Check your connection and try again; nothing was created." });
    } finally {
      setLoading(false);
    }
  };

  const general = problem && !problem.field ? <ErrorNote>{problem.text}</ErrorNote> : null;
  const h1 = "text-balance font-[family-name:var(--font-display)] text-[30px] font-bold leading-[1.05] tracking-[-0.03em] text-foreground";

  return (
    <AuthShell aside={<Panel />}>
      {/* Phone top: ONE row (back, what this is, how far along). */}
      <div className="flex h-14 shrink-0 items-center gap-1.5 pl-1.5 pr-4 lg:hidden">
        {step === 2
          ? <button type="button" onClick={() => { setStep(1); setProblem(null); }} aria-label="Back to your details" className="grid size-11 place-items-center rounded-xl"><ArrowLeft size={22} /></button>
          : <Link href="/login" aria-label="Back to sign in" className="grid size-11 place-items-center rounded-xl"><ArrowLeft size={22} /></Link>}
        <span className="min-w-0 flex-1 truncate text-[16px] font-bold">Create your workspace</span>
        <span className="w-[72px] shrink-0"><Progress step={step} /></span>
      </div>

      <div className="flex flex-1 flex-col px-4 pb-4 pt-2 lg:items-center lg:justify-center lg:px-6 lg:py-6">
        {step === 1 ? (
          <form onSubmit={toStep2} noValidate className="flex w-full flex-1 flex-col gap-4 lg:max-w-[440px] lg:flex-none">
            <div className="max-lg:hidden"><Progress step={1} /></div>
            <div><h1 className={h1}>First, you</h1><p className="mt-1.5 text-[15px] text-muted-foreground">You will be the owner of the workspace.</p></div>
            <Field label="Your name" htmlFor="su-name" error={err("name")}>
              <IconInput id="su-name" icon={<User size={18} />} autoComplete="name" value={form.name} onChange={e => set("name", e.target.value)}
                invalid={!!err("name")} aria-describedby={errId("name", "su-name")} />
            </Field>
            <Field label="Work email" htmlFor="su-email">
              <IconInput id="su-email" icon={<Mail size={18} />} type="email" inputMode="email" autoComplete="email" value={form.email}
                onChange={e => set("email", e.target.value)} placeholder="you@yourbusiness.com" invalid={!!err("email")} aria-describedby={errId("email", "su-email")} />
              {err("email") && <ErrorNote id="su-email-error">{err("email")}</ErrorNote>}
            </Field>
            <Field label="Password" htmlFor="su-password">
              <PasswordInput id="su-password" icon={<Lock size={18} />} autoComplete="new-password" value={form.password}
                onChange={e => set("password", e.target.value)} invalid={!!err("password")} aria-describedby={cn("su-password-rules", errId("password", "su-password"))} />
              <p id="su-password-rules" className="flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
                {RULES.map(r => {
                  const ok = r.ok(form.password);
                  return <span key={r.label} className={cn("inline-flex items-center gap-1", ok && "font-semibold text-[var(--haip-status-success-fg)]")}>
                    <Check size={13} aria-hidden className={ok ? "" : "opacity-40"} />{r.label}<span className="sr-only">{ok ? ": done" : ": not yet"}</span>
                  </span>;
                })}
              </p>
              {err("password") && <ErrorNote id="su-password-error">{err("password")}</ErrorNote>}
            </Field>
            {general}
            <div className="grid gap-3 pt-2 max-lg:mt-auto max-lg:pt-4">
              <AuthButton type="submit">Continue <ArrowRight size={18} aria-hidden /></AuthButton>
              <p className="text-center text-[14.5px] text-muted-foreground">Already have an account? <Link href="/login" className={authLink}>Sign in</Link></p>
            </div>
          </form>
        ) : (
          <form onSubmit={create} noValidate className="flex w-full flex-1 flex-col gap-4 lg:max-w-[460px] lg:flex-none lg:gap-3">
            <div className="max-lg:hidden"><Progress step={2} /></div>
            <h1 className={h1}>Your business</h1>
            <Field label="Business name" htmlFor="su-business">
              <IconInput id="su-business" icon={<Building2 size={18} />} autoComplete="organization" value={form.tenant_name}
                onChange={e => set("tenant_name", e.target.value)} invalid={!!err("tenant_name")} aria-describedby={errId("tenant_name", "su-business")} />
              {err("tenant_name") && <ErrorNote id="su-business-error">{err("tenant_name")}</ErrorNote>}
            </Field>
            <Field label="Your workspace address" htmlFor="su-slug">
              <div className={cn("flex min-h-12 items-center overflow-hidden rounded-xl border bg-[var(--haip-card)] focus-within:border-primary focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_18%,transparent)]",
                err("slug") ? "border-[var(--haip-status-danger-fg)]" : "border-[var(--haip-border-strong)]")}>
                <span className="shrink-0 select-none pl-3 pr-0.5 text-[15px] text-muted-foreground">genhaip.com/w/</span>
                <input id="su-slug" value={form.tenant_slug} autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  onChange={e => { setSlugEdited(true); set("tenant_slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "")); }}
                  aria-invalid={!!err("slug") || undefined} aria-describedby={errId("slug", "su-slug")}
                  className="min-h-11 min-w-0 flex-1 bg-transparent pr-3 text-base font-semibold text-foreground outline-none" />
              </div>
              {err("slug") && <ErrorNote id="su-slug-error">{err("slug")}</ErrorNote>}
            </Field>
            <fieldset className="grid gap-1.5" aria-describedby={errId("type", "su-type")}>
              <legend className="mb-1.5 text-[13px] font-bold text-foreground">What do you run? <span className="font-normal text-muted-foreground">It sets the words HAIP uses, like trip or stay.</span></legend>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,140px),1fr))] gap-2">
                {BUSINESS_TYPE_OPTIONS.map(bt => {
                  const Icon = TYPE_ICON[bt.value] ?? Building;
                  const on = businessType === bt.value;
                  return (
                    <button key={bt.value} type="button" aria-pressed={on} onClick={() => { setBusinessType(bt.value); if (problem?.field === "type") setProblem(null); }}
                      className={cn("flex min-h-12 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-[14px] font-semibold leading-tight transition-colors duration-150 active:scale-[0.98]",
                        on ? "border-primary bg-[var(--haip-primary-tint)] shadow-[inset_0_0_0_1px_var(--primary)]" : "border-[var(--haip-border)] bg-[var(--haip-card)] hover:border-[var(--haip-border-strong)]")}>
                      <Icon size={18} className={cn("shrink-0", on ? "text-primary" : "text-[var(--haip-icon-neutral)]")} />{bt.label}
                    </button>
                  );
                })}
              </div>
              {err("type") && <ErrorNote id="su-type-error">{err("type")}</ErrorNote>}
            </fieldset>
            <div className="border-t border-[var(--haip-border)] pt-1">
              <CheckRow id="su-terms" checked={agreed} onChange={v => { setAgreed(v); if (problem?.field === "terms") setProblem(null); }}>
                I agree to the <Link href="/terms" target="_blank" className={authLink}>Terms</Link> and <Link href="/privacy" target="_blank" className={authLink}>Privacy policy</Link>. Needed to run your workspace.
              </CheckRow>
              {err("terms") && <ErrorNote>{err("terms")}</ErrorNote>}
              <Switch on={consentMarketing} onChange={setConsentMarketing} label="Product news by email" hint="Optional. You can withdraw it any time." />
              <Switch on={consentAnalytics} onChange={setConsentAnalytics} label="Help improve HAIP with usage data" hint="Optional. You can withdraw it any time." />
            </div>
            {general}
            <div className="flex gap-2 pt-2 max-lg:mt-auto max-lg:pt-4">
              <button type="button" onClick={() => { setStep(1); setProblem(null); }}
                className="flex min-h-12 shrink-0 items-center gap-2 rounded-xl border border-[var(--haip-border-strong)] bg-[var(--haip-card)] px-4 font-bold max-lg:hidden">
                <ArrowLeft size={18} aria-hidden />Back
              </button>
              <AuthButton type="submit" busy={loading} busyText="Creating your workspace">Create workspace <ArrowRight size={18} aria-hidden /></AuthButton>
            </div>
            <p className="text-center text-[14.5px] text-muted-foreground max-lg:hidden">Already have an account? <Link href="/login" className={authLink}>Sign in</Link></p>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
