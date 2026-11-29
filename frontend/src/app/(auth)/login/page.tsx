"use client";
// Sign in (design canvas "Sign in", 29 Nov 2026). The panel shows what HAIP is with nothing we cannot back: no testimonial,
// no ratings, no "AI answers your calls" (the team answers calls, through the IVR). Its guests are a demo, and say so.
import { Suspense } from "react";
import { ShieldCheck } from "@/lib/icons";
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { LoginForm } from "@/components/auth/LoginForm";
import { AuthLogo, AuthShell, LegalLine, PanelHeadline } from "@/components/auth/AuthShell";

const DEMO = [
  { ini: "AR", name: "Ananya Rao", what: "12 to 14 Dec, 4 guests, asked for the price", wait: "8m", ch: "instagram", tint: 2 },
  { ini: "VI", name: "Vikram Iyer", what: "Missed call, wants a callback", wait: "14m", ch: "call", tint: 4 },
  { ini: "MK", name: "Meera Kulkarni", what: "Sent the advance, needs a receipt", wait: "22m", ch: "whatsapp", tint: 1 },
] as const;
const TINT = {
  1: "bg-[var(--haip-avatar-1-bg)] text-[var(--haip-avatar-1-fg)]",
  2: "bg-[var(--haip-avatar-2-bg)] text-[var(--haip-avatar-2-fg)]",
  4: "bg-[var(--haip-avatar-4-bg)] text-[var(--haip-avatar-4-fg)]",
} as const;

function Trust() {
  return (
    <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
      <ShieldCheck size={16} className="shrink-0 text-[var(--haip-status-success-fg)]" aria-hidden />Guest data handled under India&apos;s DPDP Act
    </p>
  );
}

function Panel() {
  return (
    <>
      <AuthLogo onPanel />
      <div>
        <PanelHeadline title="No guest left on read.">
          Messages and calls from every channel in one place, one record per guest, and the next step for your team.
        </PanelHeadline>
        <div className="mt-5 flex gap-2" aria-label="Channels">
          {(["whatsapp", "instagram", "call"] as const).map(ch => (
            <ChannelIcon key={ch} channel={ch} className="size-10 rounded-xl [&_svg]:size-5" />
          ))}
        </div>
      </div>
      <section aria-label="A look inside: who is waiting, demo workspace" className="max-w-[420px] rounded-[18px] border border-white/15 bg-white/[0.07] p-3.5">
        <h3 className="mb-1.5 flex justify-between text-[13px] font-bold text-white/70"><span>Waiting for you</span><span>Demo workspace</span></h3>
        <ul>
          {DEMO.map(g => (
            <li key={g.name} className="flex items-center gap-2.5 border-t border-white/10 px-1.5 py-2 first:border-t-0">
              <span className={`relative grid size-10 shrink-0 place-items-center rounded-full text-[13px] font-bold ${TINT[g.tint]}`} aria-hidden>
                {g.ini}
                <span className="absolute -bottom-0.5 -right-0.5 grid size-[18px] place-items-center rounded-full bg-[var(--haip-card)]"><ChannelIcon channel={g.ch} showBg={false} className="[&_svg]:size-3" /></span>
              </span>
              <span className="min-w-0 flex-1">
                <b className="block text-[14px]">{g.name}</b>
                <small className="block truncate text-[12.5px] text-white/70">{g.what}</small>
              </span>
              <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--haip-accent)_22%,transparent)] px-2 py-0.5 text-[12px] font-bold tabular-nums text-[var(--haip-panel-accent)]">
                <span className="sr-only">waiting </span>{g.wait}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export default function LoginPage() {
  return (
    <AuthShell aside={<Panel />}>
      <div className="flex h-14 shrink-0 items-center px-4 lg:hidden"><AuthLogo /></div>
      <div className="flex flex-1 flex-col px-4 pb-4 pt-2 lg:items-center lg:justify-center lg:px-6 lg:py-10">
        <Suspense fallback={null}>
          <LoginForm pinActions note={<div className="lg:hidden"><Trust /></div>} />
        </Suspense>
      </div>
      <footer className="hidden flex-col items-center gap-2.5 pb-6 lg:flex"><Trust /><LegalLine /></footer>
    </AuthShell>
  );
}
