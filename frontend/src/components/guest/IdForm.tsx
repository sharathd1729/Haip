"use client";
// One traveller's ID: say which ID, take one photo, check what we read, save. Typing it all is always possible. A guest from
// abroad gets the passport, visa and journey questions Form C needs, and only then. The server checks every rule again.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Camera, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { API, call, fromScan, groupDigits, idProblems, type IdField } from "@/lib/guestApp";
import { countryName } from "@/lib/ops";
import { blankPerson, type Person } from "@/components/ops/guestform/PersonFields";
import { useGuest } from "./GuestApp";
import type { StepProps } from "./CheckIn";
import { Bar, ErrorNote, Photo, PhotoButton, Problem, useSave } from "./kit";
import c from "./guest.module.css";

const OF: Record<string, string> = { aadhaar: "the front of the Aadhaar card", passport: "the passport page with the photo", driving_licence: "the front of the driving licence", voter_id: "the front of the voter ID", other: "the front of the ID" };

export function PersonPage({ data, here, n, save }: StepProps & { n: number }) {
  const { to, key, home } = useGuest();
  const router = useRouter();
  const f = data.form!, who = data.people[n];
  const [p, setP] = useState<Person>(() => ({ ...blankPerson(f.guest_from_abroad && n === 0 ? "" : "IN"), name: who?.name ?? "" }));
  const [scan, setScan] = useState<"idle" | "reading" | "read" | "failed" | "typing">(home.features.scan_ids ? "idle" : "typing");
  const [shot, setShot] = useState<string | null>(null);
  const [filled, setFilled] = useState<IdField[]>([]);
  const [wrong, setWrong] = useState<Partial<Record<IdField, string>>>({});
  const form = useRef<HTMLFormElement>(null);
  const s = useSave();
  const countries = useMemo(() => f.countries.filter(x => x !== "IN").map(x => ({ value: x, label: countryName(x) })).sort((a, b) => a.label.localeCompare(b.label)), [f.countries]);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot); }, [shot]);
  if (!who) return <Problem title="This traveller is not on the booking" hint="Go back to the list and pick a name." action={<button type="button" className={c.btn} onClick={() => router.push(here)}>Back to the list</button>} />;

  const abroad = p.nationality !== "IN", free = f.no_visa_needed.includes(p.nationality), oci = p.visa_type === "oci";
  const ownId = !abroad || (free && !p.passport_number);   // Nepal and Bhutan may give their own ID instead of a passport
  const set = (k: IdField, v: string) => { setP(x => ({ ...x, [k]: v })); setWrong(w => ({ ...w, [k]: undefined })); };
  const upload = async (file: File, kind: "passport" | "visa") => {
    const body = new FormData(); body.append("kind", kind); body.append("file", file);
    set(`${kind}_photo_id`, (await call<{ photo_id: string }>(`/public/ops/guest-form/${encodeURIComponent(f.token)}/photo`, { form: body })).photo_id);
  };
  const read = async (file: File) => {
    setShot(URL.createObjectURL(file)); setScan("reading"); s.setError(null); setFilled([]);
    try {
      if (abroad) await upload(file, "passport");   // the police registration needs this one kept; the words above the photo say so
      const body = new FormData(); body.append("file", file);
      const { job } = await call<{ job: string }>(to("/scan"), { form: body, key });
      for (let i = 0; i < 24; i++) {
        await new Promise(r => setTimeout(r, 1200));
        const r = await call<{ state: string; found?: Record<string, unknown> }>(to(`/scan/${job}`), { key });
        if (r.state === "ready" && r.found) {
          const got = fromScan(r.found, new Date().getFullYear());
          setP(x => ({ ...x, ...got })); setWrong({}); setFilled(Object.keys(got) as IdField[]); setScan("read");
          return;
        }
        if (r.state !== "reading" && r.state !== "queued") break;
      }
      setScan("failed");
    } catch (e) { setScan("failed"); s.setError((e as Error).message); }
  };
  const submit = () => {
    const bad = idProblems(p, { ask: f.form.age, noVisa: f.no_visa_needed });
    setWrong(bad);
    if (Object.keys(bad).length) { window.setTimeout(() => form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(), 0); return; }
    s.save(async () => { save(await call(to(`/people/${n}`), { method: "PUT", json: { entry: { ...p, id_number: p.id_number.replace(/\s/g, "") } }, key })); router.push(here); });
  };

  const field = (k: IdField, label: string, more: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { hint?: string } = {}) => {
    const { hint, ...input } = more;
    return (
      <label className={c.field}>{label}
        <input className={`${c.input} ${filled.includes(k) ? c.got : ""}`} autoComplete="off" value={p[k]} aria-invalid={!!wrong[k]} aria-describedby={wrong[k] || hint ? `${k}-note` : undefined}
          onChange={e => set(k, k === "id_number" && p.id_type === "aadhaar" ? groupDigits(e.target.value) : e.target.value)} {...input} />
        {(wrong[k] || hint) && <small id={`${k}-note`} className={wrong[k] ? c.wrong : undefined}>{wrong[k] ?? hint}</small>}
      </label>
    );
  };
  const pick = (k: IdField, label: string, none: string | null, options: { value: string; label: string }[]) => (
    <label className={c.field}>{label}
      <select className={c.input} value={p[k]} aria-invalid={!!wrong[k]} onChange={e => set(k, e.target.value)}>{none !== null && <option value="">{none}</option>}{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      {wrong[k] && <small className={c.wrong}>{wrong[k]}</small>}
    </label>
  );
  const first = p.name.trim().split(" ")[0];
  const doc = abroad ? "passport" : p.id_type;
  const open = scan !== "idle" && scan !== "reading";
  return (
    <main className={c.main}>
      <Bar title={who.name || `Traveller ${n + 1}`} back={here} />
      <form ref={form} noValidate className={c.main} onSubmit={e => { e.preventDefault(); submit(); }}>
        <div className={c.pad} style={{ paddingTop: 12, gap: 24 }}>
          <h2 className={c.h1}>{first ? `${first}'s ID` : "Add their ID"}</h2>
          <div role="radiogroup" aria-label="Citizen of" className={c.row} style={{ gap: 8 }}>
            {[["IN", "Indian citizen"], ["", "Another country"]].map(([v, l]) => <button key={l} type="button" role="radio" aria-checked={v ? !abroad : abroad} className={c.chip} style={{ flex: 1, justifyContent: "center" }} onClick={() => { if ((v === "IN") === abroad) set("nationality", v); }}>{l}</button>)}
          </div>
          {abroad && pick("nationality", "Country on the passport", "Choose the country", countries)}
          {ownId && !(abroad && !p.nationality) && (
            <div role="radiogroup" aria-label="Which ID" className={c.idKinds}>
              {f.id_types.map(t => <button key={t.value} type="button" role="radio" aria-checked={p.id_type === t.value} className={c.idKind} style={t.value === "other" ? { gridColumn: "1 / -1" } : undefined} onClick={() => { set("id_type", t.value); set("id_number", ""); }}>{t.label}</button>)}
            </div>
          )}

          {home.features.scan_ids && (scan === "idle" || scan === "reading") && (
            <div className={c.stack} style={{ gap: 14 }}>
              <PhotoButton camera label="Take a photo of the ID" onPick={read} className={c.finder} disabled={scan === "reading"}>
                {shot && <Photo src={shot} />}
                <span className={c.corners}><i /><i /><i /><i /></span>
                {scan === "reading" ? <span className={c.beam} /> : <><Camera size={34} aria-hidden /><b className={c.b}>Take a photo of {OF[doc] ?? OF.other}</b><small>Whole card in the frame, no glare</small></>}
              </PhotoButton>
              <p className={c.m} role="status">{scan === "reading" ? "Reading it. This takes about 10 seconds." : abroad ? "We fill in the details from it. The photo is kept private for the police registration (Form C)." : "We fill in the details from it, then delete the photo."}</p>
              {scan === "idle" && <button type="button" className={c.btn} data-look="sand" onClick={() => setScan("typing")}>Type it instead</button>}
            </div>
          )}
          {(scan === "read" || scan === "failed") && (
            <div className={`${c.card} ${c.row}`} style={{ padding: 12 }} role="status">
              <Photo src={shot} className={c.shotSmall} />
              <div className={c.grow}><p className={c.b}>{scan === "read" ? "Please check it" : "We could not read it"}</p><p className={c.m}>{scan === "read" ? "We filled in what is printed on the ID." : "Type the details, or try once more."}</p>
                <PhotoButton camera label="Take the photo again" onPick={read} className={c.link}>Take it again</PhotoButton></div>
              {scan === "read" ? <CheckCircle size={24} weight="fill" className={c.good} aria-hidden /> : <WarningCircle size={24} weight="fill" className={c.wrong} aria-hidden />}
            </div>
          )}

          {open && (
            <div className={c.stack} style={{ gap: 18 }}>
              {field("name", "Full name, as on the ID", { autoCapitalize: "words" })}
              {f.form.age !== "off" && field("age", f.form.age === "ask" ? "Age, if you want to" : "Age", { inputMode: "numeric", maxLength: 3, style: { maxWidth: 120 } })}
              {ownId && field("id_number", `${f.id_types.find(t => t.value === p.id_type)?.label ?? "ID"} number`, p.id_type === "aadhaar" ? { inputMode: "numeric", placeholder: "0000 0000 0000", hint: "We keep only the last 4 digits." } : { autoCapitalize: "characters", autoCorrect: "off" })}
              {abroad && (
                <>
                  {field("passport_number", free ? "Passport number, if you have one" : "Passport number", { autoCapitalize: "characters" })}
                  {(!free || p.passport_number) && <>{field("passport_expires_on", "Passport expires on", { type: "date" })}<Keep label="Passport page with the photo" id={p.passport_photo_id} error={wrong.passport_photo_id} pick={x => upload(x, "passport")} /></>}
                  <h3 className={c.h2} style={{ marginTop: 8 }}>Visa</h3>
                  {pick("visa_type", "Kind of visa", free ? "No visa" : "Choose the visa", f.visa_types)}
                  {p.visa_type && <>{field("visa_number", oci ? "OCI card number" : "Visa number", { autoCapitalize: "characters" })}{!oci && field("visa_expires_on", "Visa expires on", { type: "date" })}<Keep label={oci ? "Photo of the OCI card" : "Photo of the visa"} id={p.visa_photo_id} error={wrong.visa_photo_id} pick={x => upload(x, "visa")} /></>}
                  <h3 className={c.h2} style={{ marginTop: 8 }}>The journey</h3>
                  {field("arrived_india_on", "Arrived in India on", { type: "date" })}
                  {field("arrived_from", "Came to India from", { placeholder: "City, country" })}
                  {field("onward_to", `Going to after this ${home.business.booking}`, { placeholder: "City, country" })}
                  <p className={c.m}>Indian law asks us to register guests who are not Indian citizens (Form C) within 24 hours of arrival. The numbers are stored encrypted and seen only by the person who files it.</p>
                </>
              )}
            </div>
          )}
          <ErrorNote>{s.error}</ErrorNote>
        </div>
        {open && <div className={c.foot}><button type="submit" className={c.btn} disabled={s.busy}>{s.busy ? "Saving" : "Save this ID"}</button></div>}
      </form>
    </main>
  );
}

/** A photo we do keep (passport, visa): private storage, for the Form C registration only. */
function Keep({ label, id, error, pick }: { label: string; id: string; error?: string; pick: (f: File) => Promise<void> }): ReactNode {
  const s = useSave();
  return (
    <div className={c.tight}><div className={`${c.card} ${c.between}`} style={{ padding: "10px 10px 10px 16px" }}><span className={c.grow}><span className={c.b} style={{ display: "block", fontSize: 15 }}>{label}</span><span className={c.m}>{s.busy ? "Adding it" : id ? "Added, kept private" : "Kept private"}</span></span>
      <PhotoButton label={label} onPick={f => s.save(() => pick(f))} disabled={s.busy} className={`${c.btn} ${c.small}`}>{id ? "Change" : "Add"}</PhotoButton></div>
      {(s.error || error) && <small className={c.wrong} role="alert">{s.error ?? error}</small>}</div>
  );
}
