"use client";
// Create / edit one Instagram automation (an automation_rules row; POST/PATCH /automations validates it server-side).
import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2, Plus, X } from "@/lib/icons";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { Drawer } from "@/components/ui/kit";
import { MediaPicker } from "./MediaPicker";
import { FormQuestions } from "./FormQuestions";
import { SequenceSteps, sequenceTotal } from "./SequenceSteps";
import { AttachmentField, CardsField, DocumentsField, DelayField, QuickRepliesField, SharePostField, SurfacesField, VariantsField, type IgCardDraft, type QuickReply } from "./AutomationExtras";
import { TEMPLATES, type IgTemplate } from "./templates";
import { DEFAULT_ACKS, DEFAULT_FORM, DEFAULT_SUGGEST, IG_ACTION, SEQUENCE_WINDOW_MINUTES, TRIGGERS, triggerMeta, type IgActionConfig, type IgAttachment, type IgDocument, type IgForm, type IgRule, type IgSharePost, type IgSequenceStep, type IgSuggestMore, type IgTrigger, type IgTriggerConfig } from "./automationTypes";

const field = "min-h-11 w-full rounded-[12px] border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] sm:text-[14.5px] text-[var(--haip-fg)] placeholder:text-[var(--haip-fg-subtle)] focus:border-primary focus:outline-none";
const area = cn(field, "min-h-[88px] py-2.5 leading-relaxed");
const COMMENT_TRIGGERS: string[] = ["ig_comment_received", "ig_live_comment_received"];
// "Public reply only" sends no DM, so the default replies must not say "check your DMs".
const PUBLIC_ONLY_ACKS = ["Thank you!", "Thanks for the love!", "So glad you like it!"];
const RESEND_DAYS = [1, 2, 3, 5, 7, 14, 30];

// ReplyRush-style layout (Nov 2026): three numbered steps (Trigger, Message, Options), options as on/off cards that show
// their settings only when on, and "Add to the message" chips instead of a long list of toggles.
function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <details open className="group rounded-[16px] border border-[var(--haip-border)] bg-[var(--haip-card)]">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--haip-primary-tint)] text-[13px] font-bold text-primary">{n}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-[var(--haip-fg)]">{title}</span>
          {hint && <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{hint}</span>}
        </span>
        <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--haip-fg-subtle)] transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-4 border-t border-[var(--haip-border)] px-4 py-4">{children}</div>
    </details>
  );
}

function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <div>
        <p className="text-[14px] font-semibold text-[var(--haip-fg)]">{label}</p>
        {hint && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Panel({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 rounded-[12px] bg-[var(--haip-surface)] p-3">
      <div>
        <p className="text-[13.5px] font-semibold">{title}</p>
        {hint && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Chips<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
          className={cn("min-h-11 rounded-full border px-4 text-[13.5px] font-medium",
            value === v ? "border-primary bg-[var(--haip-primary-tint)] text-primary" : "border-[var(--haip-border)]")}>{l}</button>
      ))}
    </div>
  );
}

function AddChip({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-medium",
        on ? "border-primary bg-[var(--haip-primary-tint)] text-primary" : "border-dashed border-[var(--haip-border-strong)] text-[var(--haip-fg-2)]")}>
      {on ? <X size={13} aria-hidden /> : <Plus size={13} aria-hidden />} {label}
    </button>
  );
}

function OptionCard({ checked, onChange, title, hint }: { checked: boolean; onChange: (v: boolean) => void; title: string; hint: string }) {
  return (
    <label className={cn("flex min-h-[72px] cursor-pointer items-start gap-3 rounded-[12px] border p-3 transition-colors",
      checked ? "border-primary bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-card)] hover:border-[var(--haip-border-strong)]")}>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-[var(--haip-fg)]">{title}</span>
        <span className="block text-[12.5px] leading-snug text-[var(--haip-fg-subtle)]">{hint}</span>
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" />
    </label>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-1 size-5 shrink-0 accent-[var(--primary)]" />
      <span><span className="text-[14.5px] font-medium">{label}</span>{hint && <span className="block text-[13px] text-[var(--haip-fg-subtle)]">{hint}</span>}</span>
    </label>
  );
}

function Keywords({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const words = draft.split(",").map(w => w.trim()).filter(Boolean).filter(w => !value.includes(w));
    if (words.length) onChange([...value, ...words]);
    setDraft("");
  };
  return (
    <div>
      <div className="flex gap-2">
        <input className={field} value={draft} placeholder={placeholder} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }} onBlur={add} />
        <button type="button" onClick={add} className="min-h-11 shrink-0 rounded-full border border-[var(--haip-border)] px-4 text-[14px] font-medium">Add</button>
      </div>
      {value.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {value.map(k => (
            <span key={k} className="inline-flex items-center gap-1 rounded-full bg-[var(--haip-primary-tint)] py-1 pl-3 pr-1 text-[13px] font-medium text-primary">
              {k}
              <button type="button" aria-label={`Remove ${k}`} onClick={() => onChange(value.filter(x => x !== k))} className="flex size-7 items-center justify-center rounded-full"><X size={13} /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Bubble({ who, children, button }: { who: "them" | "you"; children: ReactNode; button?: string }) {
  return (
    <div className={cn("flex", who === "you" ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[85%] rounded-[16px] px-3 py-2 text-[13px] leading-snug",
        who === "you" ? "bg-primary text-primary-foreground" : "bg-[var(--haip-surface)] text-[var(--haip-fg)]")}>
        <p className="whitespace-pre-wrap">{children}</p>
        {button && <span className="mt-2 block rounded-[10px] bg-[var(--haip-card)] px-3 py-1.5 text-center text-[12.5px] font-semibold text-primary">{button}</span>}
      </div>
    </div>
  );
}

const sample = (t: string) => (t || "").replaceAll("{first_name}", "Asha");

export function AutomationBuilder({ open, onOpenChange, initial, preset, copyFrom }: {
  open: boolean; onOpenChange: (o: boolean) => void; initial?: IgRule | null;
  /** A new automation that starts as a copy of this one (the Posts view's "Copy one…"), saved as its own rule. */
  copyFrom?: IgRule | null;
  /** A new automation for this post (the dashboard's "Add" on a post with no automation). */
  preset?: { id: string; thumb?: string; caption?: string } | null;
}) {
  const qc = useQueryClient();
  const presetMedia = preset ? { media_id: preset.id, media_thumb: preset.thumb, media_caption: preset.caption } : {};
  const tc0: IgTriggerConfig = initial?.trigger_config
    ?? (copyFrom ? { ...copyFrom.trigger_config, media_bound_at: undefined, ...(preset ? { scope: "post" as const, ...presetMedia } : {}) }
      : { scope: "post", keywords: [], ...presetMedia });
  const ac0: IgActionConfig = initial?.action_config ?? copyFrom?.action_config ?? { message: "" };
  const [name, setName] = useState(initial?.name ?? (copyFrom ? `${copyFrom.name} (copy)` : ""));
  const [trigger, setTrigger] = useState<IgTrigger>(((initial ?? copyFrom)?.trigger as IgTrigger) ?? "ig_comment_received");
  const [scope, setScope] = useState<"post" | "any" | "next_post" | "caption_code">(tc0.scope ?? (tc0.media_id ? "post" : "any"));
  const [media, setMedia] = useState({ id: tc0.media_id ?? "", thumb: tc0.media_thumb ?? "", caption: tc0.media_caption ?? "" });
  const [keywords, setKeywords] = useState<string[]>(tc0.keywords ?? []);
  const [excludes, setExcludes] = useState<string[]>(tc0.exclude_keywords ?? []);
  const [replyAll, setReplyAll] = useState(!!tc0.reply_all);
  const [mention, setMention] = useState(!!tc0.mention_only);
  const [acks, setAcks] = useState<string[]>(ac0.public_ack_pool?.length ? ac0.public_ack_pool : DEFAULT_ACKS);
  const [message, setMessage] = useState(ac0.message ?? "");
  const [withButton, setWithButton] = useState(!!ac0.button?.url);
  const [button, setButton] = useState({ title: ac0.button?.title ?? "See details", url: ac0.button?.url ?? "" });
  const [opener, setOpener] = useState(ac0.opener ?? "Hi {first_name}! Tap below and I'll send it over.");
  const [openerButton, setOpenerButton] = useState(ac0.opener_button ?? "Send it");
  const [gate, setGate] = useState({ enabled: false, ask_text: "Please follow us first, then tap the button below.", button_title: "I'm following", max_asks: 3, send_anyway: true, ...(ac0.follow_gate ?? {}) });
  const [once, setOnce] = useState(ac0.once_per_person ?? true);
  const [form, setForm] = useState<IgForm>(ac0.form?.questions?.length ? ac0.form : DEFAULT_FORM);
  const [sequence, setSequence] = useState<IgSequenceStep[]>(ac0.sequence ?? []);
  const [suggest, setSuggest] = useState<IgSuggestMore>({ ...DEFAULT_SUGGEST, ...(ac0.suggest_more ?? {}) });
  const [sendDm, setSendDm] = useState(ac0.send_dm ?? true);
  const [openerAlways, setOpenerAlways] = useState(!!ac0.opener_always);
  const [oncePerPost, setOncePerPost] = useState(!!ac0.once_per_post);
  const [resendDays, setResendDays] = useState<number | null>(ac0.resend_after_days ?? null);
  const [delay, setDelay] = useState(ac0.delay_seconds ?? 0);
  const [attachment, setAttachment] = useState<IgAttachment | null>(ac0.attachment ?? null);
  const [attachOpen, setAttachOpen] = useState(!!ac0.attachment);
  const [documents, setDocuments] = useState<IgDocument[]>(ac0.documents ?? []);
  const [docsOpen, setDocsOpen] = useState(!!ac0.documents?.length);
  const [sharePost, setSharePost] = useState<IgSharePost>(ac0.share_post ?? { enabled: false });
  const [sendExisting, setSendExisting] = useState(false);
  const [variants, setVariants] = useState<string[]>(ac0.message_variants ?? []);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>(ac0.quick_replies ?? []);
  const [cards, setCards] = useState<IgCardDraft[]>(ac0.cards ?? []);
  const [surfaces, setSurfaces] = useState<string[]>(tc0.surfaces ?? ["comment", "dm"]);
  const [captionCode, setCaptionCode] = useState(tc0.caption_code ?? "");
  const [error, setError] = useState("");

  const isComment = COMMENT_TRIGGERS.includes(trigger) || (trigger === "ig_global" && surfaces.includes("comment"));
  const keywordOptional = trigger === "ig_story_mention_received" || trigger === "ig_ad_chat_started" || trigger === "ig_dm_default";
  const isGlobal = trigger === "ig_global";
  const dm = !isComment || isGlobal || sendDm; // comments can be "public reply only"
  // Comments need a tap before Instagram allows more messages (a photo, a shared post, a form); an open chat (DM keyword,
  // story reply, ad) starts the form at once.
  const needsTap = gate.enabled || openerAlways || (form.enabled ? isComment : withButton) || (isComment && (!!attachment || sharePost.enabled || cards.length > 0));
  const matchMode = mention ? "mention" : replyAll ? "all" : "keywords";

  const applyTemplate = (t: IgTemplate) => {
    setTrigger(t.trigger); setName(t.name); setKeywords(t.keywords); setReplyAll(!!t.replyAll);
    if (t.acks) setAcks(t.acks);
    setMessage(t.message);
    setWithButton(!!t.button); if (t.button) setButton(t.button);
    setForm(t.form ?? { ...form, enabled: false });
    setSequence(t.sequence ?? []);
    setSuggest({ ...suggest, enabled: !!t.suggest });
    if (t.trigger === "ig_comment_received" && !preset) setScope("any");
  };

  const save = useMutation({
    mutationFn: () => {
      const trigger_config: IgTriggerConfig = {
        keywords, exclude_keywords: excludes, reply_all: keywordOptional ? true : replyAll && !mention, mention_only: isComment && mention,
        scope: isComment && trigger === "ig_comment_received" ? scope : "any",
        ...(isComment && trigger === "ig_comment_received" && scope === "post" && media.id
          ? { media_id: media.id, media_thumb: media.thumb || undefined, media_caption: media.caption.slice(0, 300) || undefined } : {}),
        ...(scope === "next_post" && tc0.scope === "next_post" && tc0.media_id ? { media_id: tc0.media_id, media_bound_at: tc0.media_bound_at } : {}),
        ...(trigger === "ig_comment_received" && scope === "caption_code" ? { caption_code: captionCode.trim() } : {}),
        ...(isGlobal ? { surfaces } : {}),
      };
      const action_config: IgActionConfig = {
        message, send_dm: dm, button: withButton ? button : null, opener, opener_button: openerButton, opener_always: openerAlways,
        once_per_post: oncePerPost, delay_seconds: delay, attachment,
        documents: documents.map(d => ({ ...d, label: d.label.trim() })),
        message_variants: variants.map(v => v.trim()).filter(Boolean),
        quick_replies: quickReplies.filter(q => q.title.trim() || q.reply.trim()).map(q => ({ title: q.title.trim(), reply: q.reply.trim() })),
        cards: cards.map(c => ({ ...c, title: c.title.trim(), buttons: c.buttons.filter(b => b.url.trim()).map(b => ({ title: b.title.trim() || "Open", url: b.url.trim() })) })),
        share_post: sharePost.enabled ? { enabled: true, media_id: sharePost.media_id || null, media_thumb: sharePost.media_thumb || null } : { enabled: false },
        public_ack_pool: isComment ? acks.filter(a => a.trim()) : [], follow_gate: gate, once_per_person: once,
        resend_after_days: once ? resendDays : null,
        form: { enabled: form.enabled, questions: form.questions.map(q => ({ ...q, text: q.text.trim(), options: (q.options ?? []).filter(Boolean) })) },
        suggest_more: { ...suggest, prompt: suggest.prompt.trim() || DEFAULT_SUGGEST.prompt, button_title: suggest.button_title.trim() || DEFAULT_SUGGEST.button_title },
        sequence: sequence.map(s => ({ ...s, text: s.text.trim(), button: s.button?.url.trim() ? { title: s.button.title, url: s.button.url.trim() } : null })),
      };
      const body = { name: name.trim() || triggerMeta(trigger)?.short || "Instagram automation", trigger, action: IG_ACTION, trigger_config, action_config };
      return initial ? api.patch(`/automations/${initial.id}`, body) : api.post("/automations", { ...body, is_active: true });
    },
    onSuccess: async res => {
      if (sendExisting && trigger === "ig_comment_received" && res?.data?.id) {
        await api.post(`/instagram/automations/${res.data.id}/send-existing`).catch(() => undefined); // runs in the background
      }
      qc.invalidateQueries({ queryKey: ["automations"] });
      onOpenChange(false);
    },
    onError: (e: { response?: { data?: { detail?: string } } }) => setError(e?.response?.data?.detail || "Couldn't save. Check the fields and try again."),
  });

  const submit = () => {
    setError("");
    if (dm && !message.trim()) return setError("Write the message people get in their DMs.");
    if (!dm && !acks.some(a => a.trim())) return setError("Add at least one public reply: with no DM it is the whole answer.");
    if (dm && sharePost.enabled && sharePost.media_id === "") return setError("Pick the post to share.");
    if (isComment && trigger === "ig_comment_received" && scope === "post" && !media.id) return setError("Pick the post or reel.");
    if (trigger === "ig_comment_received" && scope === "caption_code" && !/^#?[A-Za-z0-9_]{3,30}$/.test(captionCode.trim())) return setError("The caption code needs 3 to 30 letters or numbers, e.g. JADE1.");
    if (isGlobal && surfaces.length === 0) return setError("Pick at least one place this automation works.");
    if (quickReplies.some(q => !q.title.trim() || !q.reply.trim())) return setError("Every quick reply needs a button text and a reply.");
    if (cards.some(c => !c.title.trim())) return setError("Every card needs a headline.");
    if (cards.some(c => c.buttons.some(b => b.url.trim() && !/^https:\/\/\S+$/.test(b.url.trim())))) return setError("Card links must start with https://");
    if (!keywordOptional && !replyAll && !mention && keywords.length === 0) return setError("Add a keyword, or turn on “Reply to every comment”.");
    if (withButton && !/^https:\/\/\S+$/.test(button.url.trim())) return setError("The button link must start with https://");
    if (dm && form.enabled && form.questions.filter(q => q.key === "phone").length > 1) return setError("Ask for the WhatsApp number only once.");
    if (form.enabled && form.questions.some(q => !q.text.trim())) return setError("Write the text for every question.");
    if (sequence.some(s => !s.text.trim())) return setError("Write the text for every follow-up, or remove the empty one.");
    if (sequence.some(s => s.button && !/^https:\/\/\S+$/.test(s.button.url.trim()))) return setError("Follow-up links must start with https://");
    if (sequenceTotal(sequence) > SEQUENCE_WINDOW_MINUTES) return setError("The follow-ups must all go out within 23 hours.");
    save.mutate();
  };

  return (
    <Drawer open={open} onOpenChange={onOpenChange} wide title={initial ? "Edit automation" : "New Instagram automation"}
      description="When someone engages, HAIP replies for you, once per person."
      footer={
        <div className="flex w-full flex-col gap-2">
          {error && <p role="alert" className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => onOpenChange(false)} className="min-h-11 flex-1 rounded-full border border-[var(--haip-border)] text-[14.5px] font-medium">Cancel</button>
            <button type="button" onClick={submit} disabled={save.isPending}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-primary text-[14.5px] font-semibold text-primary-foreground transition-transform active:scale-[0.97] disabled:opacity-60">
              {save.isPending && <Loader2 size={15} className="animate-spin" />} {initial ? "Save changes" : "Turn on"}
            </button>
          </div>
        </div>
      }>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="grid min-w-0 content-start gap-3">
          {!initial && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-medium text-[var(--haip-fg-muted)]">Start from a template:</span>
              {TEMPLATES.map(t => (
                <button key={t.key} type="button" onClick={() => applyTemplate(t)} title={t.hint}
                  className="min-h-11 rounded-full border border-[var(--haip-border)] px-3 text-[13px] font-medium hover:border-primary">{t.label}</button>
              ))}
            </div>
          )}

          <Step n={1} title="Trigger" hint={triggerMeta(trigger)?.hint}>
            <div className="grid grid-cols-2 gap-2">
              {TRIGGERS.map(t => (
                <button key={t.value} type="button" onClick={() => setTrigger(t.value)} aria-pressed={trigger === t.value}
                  className={cn("min-h-11 rounded-[12px] border px-3 py-2 text-left text-[13.5px] font-medium leading-tight",
                    trigger === t.value ? "border-primary bg-[var(--haip-primary-tint)] text-primary" : "border-[var(--haip-border)]")}>
                  {t.label}
                </button>
              ))}
            </div>

            {trigger === "ig_comment_received" && (
              <Group label="Which posts">
                <Chips value={scope} onChange={setScope} options={[["post", "One post or reel"], ["any", "Any post"], ["next_post", "My next post"], ["caption_code", "Caption code"]]} />
                {scope === "caption_code" && (
                  <div className="grid gap-1">
                    <input className={field} value={captionCode} maxLength={31} onChange={e => setCaptionCode(e.target.value)} placeholder="e.g. JADE1" aria-label="Caption code" />
                    <p className="text-[13px] text-[var(--haip-fg-subtle)]">Put #{(captionCode.trim().replace(/^#/, "") || "JADE1").toUpperCase()} in a caption and this runs on that post, old or new.</p>
                  </div>
                )}
                {scope === "post" && <MediaPicker value={media.id} onPick={m => setMedia({ id: m.id, thumb: m.thumbnail ?? "", caption: m.caption })} />}
                {scope === "next_post" && (
                  <p className="text-[13px] text-[var(--haip-fg-subtle)]">
                    {tc0.scope === "next_post" && tc0.media_id ? "Now running on the post you published after creating it." : "Starts on the first post or reel you publish after turning this on."}
                  </p>
                )}
              </Group>
            )}

            {isGlobal && (
              <Group label="Where it works" hint="Automations made for one place answer first; this one covers the rest.">
                <SurfacesField value={surfaces} onChange={setSurfaces} />
              </Group>
            )}

            {!keywordOptional && (
              <Group label="Reply to" hint="Keywords are whole words in any capitals: PRICE matches “price?” and “Price pls”.">
                <Chips value={matchMode} onChange={v => { setReplyAll(v === "all"); setMention(v === "mention"); }}
                  options={isComment ? [["keywords", "Keywords"], ["all", "Every comment"], ["mention", "Tags someone (@)"]] : [["keywords", "Keywords"], ["all", "Every message"]]} />
                {mention && <p className="text-[13px] text-[var(--haip-fg-subtle)]">Replies when a comment tags another account, e.g. “@meera look at this”. Good for “tag a friend” posts.</p>}
                {!replyAll && !mention && <Keywords value={keywords} onChange={setKeywords} placeholder="e.g. PRICE, BOOK, LINK" />}
                <details className="text-[14px]" open={excludes.length > 0}>
                  <summary className="min-h-11 cursor-pointer py-2 font-medium text-[var(--haip-fg-muted)]">Skip messages containing…</summary>
                  <Keywords value={excludes} onChange={setExcludes} placeholder="e.g. scam, refund" />
                </details>
              </Group>
            )}
          </Step>

          <Step n={2} title="Message" hint={dm ? "What they see. Use {first_name} for their name." : "Only the public reply goes out."}>
            {isComment && (
              <Group label="Public reply under the comment" hint="Add at least 3 different replies. One is picked at random and never the same twice in a row: identical replies make Instagram limit the account.">
                {acks.map((a, i) => (
                  <div key={i} className="flex gap-2">
                    <input className={field} value={a} maxLength={300} aria-label={`Public reply ${i + 1}`} onChange={e => setAcks(acks.map((x, j) => (j === i ? e.target.value : x)))} />
                    <button type="button" aria-label="Remove reply" onClick={() => setAcks(acks.filter((_, j) => j !== i))} className="flex size-11 shrink-0 items-center justify-center rounded-full border border-[var(--haip-border)]"><X size={15} /></button>
                  </div>
                ))}
                {acks.length < 10 && (
                  <button type="button" onClick={() => setAcks([...acks, ""])} className="inline-flex min-h-11 items-center gap-1.5 self-start text-[14px] font-medium text-primary"><Plus size={15} /> Add a variation</button>
                )}
              </Group>
            )}
            {dm && (
              <Group label={form.enabled ? "DM after the last answer" : "DM"} hint={form.enabled ? "Use {agent_name} for the person the lead is assigned to." : undefined}>
                <textarea className={area} value={message} maxLength={900} onChange={e => setMessage(e.target.value)}
                  placeholder="Hi {first_name}! Here are our packages…" aria-label="DM message" />
                <VariantsField value={variants} onChange={setVariants} />
                <div className="grid gap-1.5">
                  <span className="text-[13px] font-medium text-[var(--haip-fg-muted)]">Add to the message</span>
                  <div className="flex flex-wrap gap-2">
                    <AddChip on={withButton} label="Link button" onClick={() => setWithButton(!withButton)} />
                    <AddChip on={quickReplies.length > 0} label="Quick replies" onClick={() => setQuickReplies(quickReplies.length ? [] : [{ title: "", reply: "" }])} />
                    <AddChip on={attachOpen} label="Photo or video" onClick={() => { if (attachOpen) setAttachment(null); setAttachOpen(!attachOpen); }} />
                    <AddChip on={docsOpen} label="PDF" onClick={() => { if (docsOpen) setDocuments([]); setDocsOpen(!docsOpen); }} />
                    <AddChip on={cards.length > 0} label="Cards" onClick={() => setCards(cards.length ? [] : [{ title: "", subtitle: "", buttons: [] }])} />
                    <AddChip on={sharePost.enabled} label="Share a post" onClick={() => setSharePost(sharePost.enabled ? { enabled: false } : { enabled: true, media_id: isComment ? null : "" })} />
                  </div>
                </div>
                {withButton && (
                  <Panel title="Link button" hint="Clicks are counted in the stats.">
                    <div className="grid gap-2 sm:grid-cols-[160px_1fr]">
                      <input className={field} value={button.title} maxLength={20} onChange={e => setButton({ ...button, title: e.target.value })} placeholder="Button text" aria-label="Button text" />
                      <input className={field} value={button.url} onChange={e => setButton({ ...button, url: e.target.value })} placeholder="https://…" inputMode="url" aria-label="Button link" />
                    </div>
                  </Panel>
                )}
                {quickReplies.length > 0 && <Panel title="Quick replies" hint="Tap buttons under the message; each sends its own answer."><QuickRepliesField value={quickReplies} onChange={setQuickReplies} /></Panel>}
                {attachOpen && <Panel title="Photo or video"><AttachmentField value={attachment} onChange={setAttachment} /></Panel>}
                {docsOpen && <Panel title="PDF links" hint="The words you type go before each link, e.g. “Our villas”."><DocumentsField value={documents} onChange={setDocuments} /></Panel>}
                {cards.length > 0 && <Panel title="Swipeable cards" hint="Up to 10, each with a photo and up to 3 link buttons."><CardsField value={cards} onChange={setCards} /></Panel>}
                {sharePost.enabled && <Panel title="Share a post" hint="Instagram only shares your own posts and reels."><SharePostField value={sharePost} onChange={setSharePost} isComment={isComment} /></Panel>}
                {needsTap && (
                  <Panel title="Opening message" hint={openerAlways ? undefined : "Instagram allows a link, photo, cards or a post only after they reply, so the first DM asks them to tap."}>
                    <div className="grid gap-2 sm:grid-cols-[1fr_140px]">
                      <input className={field} value={opener} maxLength={640} onChange={e => setOpener(e.target.value)} aria-label="Opening message" />
                      <input className={field} value={openerButton} maxLength={20} onChange={e => setOpenerButton(e.target.value)} aria-label="Tap button text" />
                    </div>
                  </Panel>
                )}
              </Group>
            )}
          </Step>

          <Step n={3} title="Options" hint="Switch on what you need. Each one shows its settings when it is on.">
            <div className="grid gap-2 sm:grid-cols-2">
              {isComment && !isGlobal && <OptionCard checked={!sendDm} onChange={v => {
                setSendDm(!v);
                const same = (a: string[], b: string[]) => a.join("|") === b.join("|");
                if (v && same(acks, DEFAULT_ACKS)) setAcks(PUBLIC_ONLY_ACKS);
                if (!v && same(acks, PUBLIC_ONLY_ACKS)) setAcks(DEFAULT_ACKS);
              }} title="Public reply only" hint="Answer under the comment, send no DM." />}
              {dm && <OptionCard checked={openerAlways} onChange={setOpenerAlways} title="Opening message" hint="Start with a short DM and a tap button." />}
              {dm && <OptionCard checked={gate.enabled} onChange={v => setGate({ ...gate, enabled: v })} title="Ask to follow first" hint="Send the message only to followers." />}
              {dm && <OptionCard checked={form.enabled} onChange={v => setForm({ ...form, enabled: v })} title="Collect details" hint="Ask dates, guests, WhatsApp number, email." />}
              {dm && <OptionCard checked={suggest.enabled} onChange={v => setSuggest({ ...suggest, enabled: v })} title="Suggest more" hint="Offer your stays or packages as cards." />}
              {dm && <OptionCard checked={sequence.length > 0} onChange={v => setSequence(v ? [{ text: "", after_minutes: 60 }] : [])} title="Follow-ups" hint="Up to 3 more messages if they go quiet." />}
              <OptionCard checked={once} onChange={setOnce} title="Once per person" hint="Someone who writes twice gets one reply." />
              {once && isComment && scope !== "post" && <OptionCard checked={oncePerPost} onChange={setOncePerPost} title="Once per post" hint="Reply again to the same person on another post." />}
              <OptionCard checked={delay > 0} onChange={v => setDelay(v ? 60 : 0)} title="Reply time" hint="Wait a little before replying." />
              {trigger === "ig_comment_received" && <OptionCard checked={sendExisting} onChange={setSendExisting} title="Answer past comments" hint="Reply to matching comments from the last 7 days when you save." />}
            </div>

            {once && (
              <Panel title="Send again" hint="If the chat has been quiet this long (no message from either side) and they write again, they get this message again.">
                <select className={field} value={resendDays ?? ""} aria-label="Send again after"
                  onChange={e => setResendDays(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Never, once per person</option>
                  {RESEND_DAYS.map(n => <option key={n} value={n}>After {n} {n === 1 ? "day" : "days"}</option>)}
                </select>
              </Panel>
            )}
            {delay > 0 && <Panel title="Reply time"><DelayField value={delay} onChange={setDelay} className={field} /></Panel>}
            {dm && gate.enabled && (
              <Panel title="Ask to follow first" hint="HAIP checks with Instagram whether they follow you.">
                <textarea className={area} value={gate.ask_text} maxLength={640} onChange={e => setGate({ ...gate, ask_text: e.target.value })} aria-label="Follow request message" />
                <div className="grid gap-2 sm:grid-cols-2">
                  <input className={field} value={gate.button_title} maxLength={20} onChange={e => setGate({ ...gate, button_title: e.target.value })} aria-label="Follow button text" />
                  <select className={field} value={gate.max_asks} onChange={e => setGate({ ...gate, max_asks: Number(e.target.value) })} aria-label="How many times to ask">
                    {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>Ask up to {n} {n === 1 ? "time" : "times"}</option>)}
                  </select>
                </div>
                <Toggle checked={gate.send_anyway} onChange={v => setGate({ ...gate, send_anyway: v })} label="Send anyway after the last ask" />
              </Panel>
            )}
            {dm && form.enabled && (
              <Panel title="Collect details" hint="Asked one at a time before the DM. With a WhatsApp number the person becomes a lead.">
                <FormQuestions value={form.questions} onChange={questions => setForm({ ...form, questions })} />
              </Panel>
            )}
            {dm && suggest.enabled && (
              <Panel title="Suggest more" hint="“I'm interested” on a card notes their pick and hands the chat to your team. Cards never show prices.">
                <Chips value={suggest.source} onChange={v => setSuggest({ ...suggest, source: v })} options={[["stays", "Our stays"], ["packages", "Our packages"]]} />
                <div className="grid gap-2 sm:grid-cols-[1fr_160px]">
                  <input className={field} value={suggest.prompt} maxLength={300} onChange={e => setSuggest({ ...suggest, prompt: e.target.value })} aria-label="Offer message" />
                  <input className={field} value={suggest.button_title} maxLength={20} onChange={e => setSuggest({ ...suggest, button_title: e.target.value })} aria-label="Offer button text" />
                </div>
              </Panel>
            )}
            {dm && sequence.length > 0 && (
              <Panel title="Follow-ups" hint={isComment ? "Sent after the final message, which goes out once they tap." : "Sent after the final message."}>
                <SequenceSteps value={sequence} onChange={setSequence} />
              </Panel>
            )}
            <input className={field} value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="Name (optional), e.g. PRICE reel – monsoon offer" aria-label="Automation name" />
          </Step>
        </div>

        <aside aria-label="Preview" className="lg:sticky lg:top-0 lg:self-start">
          <p className="mb-2 text-[12.5px] font-semibold uppercase tracking-[0.05em] text-[var(--haip-fg-subtle)]">How it looks on Instagram</p>
          <div className="grid gap-2 rounded-[24px] border-4 border-[var(--haip-border)] bg-[var(--haip-card)] p-3">
            {isComment && <Bubble who="them">{keywords[0] ? keywords[0].toUpperCase() : mention ? "@meera look at this!" : "Love this!"}</Bubble>}
            {isComment && <p className="px-1 text-[12px] text-[var(--haip-fg-subtle)]">Your reply: “{acks.find(a => a.trim()) || DEFAULT_ACKS[0]}”</p>}
            {!isComment && <Bubble who="them">{trigger === "ig_story_mention_received" ? "Mentioned you in their story" : keywords[0] || "Hi!"}</Bubble>}
            {dm && needsTap && <Bubble who="you" button={openerButton}>{sample(opener)}</Bubble>}
            {dm && <>
              {gate.enabled && <Bubble who="you" button={gate.button_title}>{sample(gate.ask_text)}</Bubble>}
              {form.enabled && form.questions.slice(0, 3).map((q, i) => <Bubble key={i} who="you" button={q.options?.slice(0, 3).join(" · ") || undefined}>{q.text || "Question…"}</Bubble>)}
              <Bubble who="you" button={withButton ? button.title : undefined}>{[sample(message).replaceAll("{agent_name}", "Priya") || "Your message…", ...documents.map(d => `${d.label.trim() ? `${d.label.trim()}: ` : ""}genhaip.com/l/…`)].join("\n\n")}</Bubble>
              {quickReplies.length > 0 && <p className="px-1 text-[12px] text-[var(--haip-fg-subtle)]">Buttons: {quickReplies.map(q => q.title || "…").join(" · ")}</p>}
              {attachment && <Bubble who="you">{attachment.kind === "video" ? "Video" : "Photo"}{attachment.filename ? ` · ${attachment.filename}` : ""}</Bubble>}
              {cards.length > 0 && <Bubble who="you" button={cards[0].buttons[0]?.title}>{`${cards[0].title || "Card"}${cards.length > 1 ? ` + ${cards.length - 1} more cards` : ""}`}</Bubble>}
              {sharePost.enabled && <Bubble who="you">Shared post</Bubble>}
              {suggest.enabled && <Bubble who="you" button={suggest.button_title}>{suggest.prompt}</Bubble>}
              {sequence.map((s, i) => <Bubble key={`seq-${i}`} who="you" button={s.button?.title || undefined}>{sample(s.text) || "Follow-up…"}</Bubble>)}
            </>}
            {!dm && <p className="px-1 text-[12px] text-[var(--haip-fg-subtle)]">No DM is sent.</p>}
          </div>
        </aside>
      </div>
    </Drawer>
  );
}
