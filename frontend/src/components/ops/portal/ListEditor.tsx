"use client";
// "Your lists": every business writes its own checklists. A place can have its own copy. Lists already open keep their old lines.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, Plus, Trash2 } from "lucide-react";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import type { Work } from "@/lib/opsPortal";
import { useAct } from "./useAct";
import { c, Loaded } from "./kit";

interface Item { key: string; label: string; critical: boolean; source: string; photo: boolean }
interface List { kind: string; name: string; items: Item[]; own_copy: boolean }
interface Pack { checklists: List[] }

function Editor({ list, place }: { list: List; place: string }) {
  const act = useAct(), manage = useCan()("ops.manage");
  const [name, setName] = useState(list.name), [items, setItems] = useState(list.items);
  const change = (n: number, v: Partial<Item>) => setItems(items.map((i, x) => (x === n ? { ...i, ...v } : i)));
  const add = () => { let n = items.length + 1; while (items.some(i => i.key === `line_${n}`)) n++; setItems([...items, { key: `line_${n}`, label: "", critical: false, source: "staff", photo: false }]); };
  const url = `/ops/pack/checklists/${list.kind}${place ? `?property_id=${place}` : ""}`;
  return (
    <form className={c.card} onSubmit={e => { e.preventDefault(); act.mutate({ path: url, method: "put", body: { name: name.trim(), items: items.map(i => ({ ...i, label: i.label.trim() })) }, done: "Saved. New lists use it." }); }}>
      <div className={`${c.row} ${c.wrap}`} style={{ padding: "16px 20px" }}>
        <input className={c.input} style={{ fontWeight: 700, fontSize: 16 }} aria-label="Name of the list" required maxLength={120} disabled={!manage} value={name} onChange={e => setName(e.target.value)} />
      </div>
      {items.map((i, n) => (
        <div key={i.key} className={c.check} style={{ flexWrap: "wrap" }}>
          <input className={c.input} style={{ flex: "1 1 240px" }} aria-label={`Line ${n + 1}`} required maxLength={200} disabled={!manage || i.source === "system"} value={i.label} onChange={e => change(n, { label: e.target.value })} placeholder="What to check" />
          {i.source === "system" ? <span className={c.tiny}>HAIP fills this in</span> : <>
            <button type="button" className={c.chip} style={{ minHeight: 44 }} disabled={!manage} aria-pressed={i.critical} onClick={() => change(n, { critical: !i.critical })}>Must do</button>
            {/* A round has no photo step on the phone. */}
            {!["daily", "turnover"].includes(list.kind) && <button type="button" className={c.chip} style={{ minHeight: 44 }} disabled={!manage} aria-pressed={i.photo} onClick={() => change(n, { photo: !i.photo })}>Photo</button>}</>}
          {manage && <><button type="button" className={c.btn} data-icon disabled={n === 0} aria-label="Move up" onClick={() => { const v = [...items]; [v[n - 1], v[n]] = [v[n], v[n - 1]]; setItems(v); }}><ArrowUp size={17} aria-hidden /></button>
            <button type="button" className={c.btn} data-icon disabled={items.length === 1} aria-label={`Remove ${i.label || "this line"}`} onClick={() => setItems(items.filter((_, x) => x !== n))}><Trash2 size={17} aria-hidden /></button></>}
        </div>
      ))}
      {manage && <div className={c.check} style={{ flexWrap: "wrap" }}>
        <button type="button" className={c.btn} disabled={items.length >= 40} onClick={add}><Plus size={18} aria-hidden />Add a line</button><span style={{ flex: 1 }} />
        {place && list.own_copy && <button type="button" className={c.btn} disabled={act.isPending} onClick={() => act.mutate({ path: url, method: "delete", done: "Back to the usual list" })}>Use the usual list</button>}
        <button type="submit" className={c.btn} data-main disabled={act.isPending}>Save the list</button></div>}
    </form>
  );
}
export function ListEditor({ units }: { units: Work["units"] }) {
  const [kind, setKind] = useState("readiness"), [place, setPlace] = useState("");
  const pack = useQuery<Pack>({ queryKey: ["ops-pack"], queryFn: () => api.get("/ops/pack").then(r => r.data) });
  const one = useQuery<List>({ queryKey: ["ops-pack", kind, place], queryFn: () => api.get(`/ops/pack/checklists/${kind}`, { params: place ? { property_id: place } : {} }).then(r => r.data) });
  return (
    <Loaded q={pack} what="your lists">{p => (
      <div className={c.lists}>
        <div className={c.col}>
          {p.checklists.map(l => <button key={l.kind} type="button" className={`${c.card} ${c.pickList}`} aria-pressed={kind === l.kind} onClick={() => setKind(l.kind)}><p className={c.title}>{l.name}</p><p className={c.tiny}>{l.items.length} lines, {l.items.filter(i => i.critical).length} must do</p></button>)}
          <label className={c.field} style={{ marginTop: 8 }}>For<select className={c.input} value={place} onChange={e => setPlace(e.target.value)}><option value="">Every place</option>{units.map(u => <option key={u.id} value={u.id}>Only {u.name}</option>)}</select></label>
        </div>
        <Loaded q={one} what="this list">{l => <Editor key={`${kind}${place}${JSON.stringify(l.items)}`} list={l} place={place} />}</Loaded>
      </div>)}
    </Loaded>
  );
}
