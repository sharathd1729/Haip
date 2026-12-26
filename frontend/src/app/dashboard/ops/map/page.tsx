"use client";
// Where everyone is (drawing OpsMap): full-height live GPS map with a floating update pill, vehicle cards with every
// open alert (and Approve detour for off-route alerts), and staff currently on their way to guests.
// Keeps every alert and Approve detour rule from the original map and Ops today.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Caravan, Check, Settings2 } from "lucide-react";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { lastSeen, STATE_WORDS, vehicleLine, type GpsAlert, type GpsLive, type LiveVehicle } from "@/lib/gps";
import { askTitle, countdown, first, timeOf } from "@/lib/opsPortal";
import { GpsMap, type MapMarker } from "@/components/ops/GpsMap";
import { useBoard } from "@/components/ops/portal/OpsRail";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Empty, Face, Loaded, Pill, useNow } from "@/components/ops/portal/kit";

const short = (name: string) => name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).map(w => w[0]).join("").slice(0, 3).toUpperCase() || "?";

function vehicleTone(v: LiveVehicle): { tone?: "red" | "amber" | "green"; label: string } {
  if (v.alerts.length > 0) return { tone: "red", label: `${v.alerts.length} alert${v.alerts.length === 1 ? "" : "s"}` };
  if (v.state === "moving") return { tone: "green", label: "Moving" };
  if (v.state === "parked") return { tone: "amber", label: "Stopped" };
  return { label: STATE_WORDS[v.state] };
}

function isDetourAlert(a: GpsAlert): boolean {
  const k = `${a.kind} ${a.title}`.toLowerCase();
  return k.includes("route") || k.includes("detour") || k.includes("geofence") || k.includes("corridor");
}

function VehicleCard({ v, canManage, onDetour, busy }: {
  v: LiveVehicle; canManage: boolean; busy: boolean;
  onDetour: (id: string, reason: string) => void;
}) {
  const [detourId, setDetourId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const badge = vehicleTone(v);
  const speed = v.state === "moving" && v.speed_kmh !== null ? `${Math.round(v.speed_kmh)} km/h` : "0 km/h";

  return (
    <div className={`${c.card} ${c.mapUnit}`} style={v.alerts.length > 0 ? { borderColor: "color-mix(in srgb, var(--haip-status-danger-fg) 45%, var(--haip-card))" } : undefined}>
      <div className={c.mapUnitTop}>
        <span className={c.mapThumb}><Caravan size={22} aria-hidden /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className={c.title} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.name}</p>
          <p className={c.tiny}>{v.guest_name ? `${v.guest_name}, ` : ""}{vehicleLine(v)}</p>
        </div>
        <Pill tone={badge.tone}>{badge.label}</Pill>
      </div>

      <div className={c.mapStats}>
        <div><b>{speed}</b>speed</div>
        <div><b>{lastSeen(v.minutes_since)}</b>last signal</div>
        <div><b>{v.ignition === null ? "—" : v.ignition ? "On" : "Off"}</b>ignition</div>
      </div>

      {v.alerts.map(a => (
        <div key={a.id} style={{ paddingTop: 10, borderTop: "1px solid var(--haip-border)", display: "flex", flexDirection: "column", gap: 6 }}>
          <p style={{ fontSize: 13, fontWeight: 600, color: "var(--haip-status-danger-fg)", lineHeight: 1.35 }}>
            {a.title.charAt(0).toUpperCase() + a.title.slice(1)}
          </p>
          {a.summary && <p className={c.tiny}>{a.summary}</p>}
          {canManage && isDetourAlert(a) && (
            detourId === a.id ? (
              <form className={c.col} style={{ gap: 8 }} onSubmit={e => {
                e.preventDefault();
                if (reason.trim()) {
                  onDetour(a.id, reason.trim());
                  setDetourId(null);
                  setReason("");
                }
              }}>
                <input className={c.input} style={{ minHeight: 40 }} placeholder="Reason (e.g. guest asked for viewpoint)" value={reason} onChange={e => setReason(e.target.value)} />
                <div className={c.row}>
                  <button type="submit" className={c.btn} data-main disabled={busy || !reason.trim()}><Check size={14} aria-hidden />Approve</button>
                  <button type="button" className={c.btn} onClick={() => { setDetourId(null); setReason(""); }}>Cancel</button>
                </div>
              </form>
            ) : (
              <button type="button" className={c.btn} style={{ alignSelf: "flex-start", minHeight: 38 }} onClick={() => setDetourId(a.id)}>
                Approve detour
              </button>
            )
          )}
        </div>
      ))}

      {v.file_id && (
        <Link href={`/dashboard/ops/files/${v.file_id}`} className={c.btn} style={{ width: "100%", minHeight: 40 }}>
          Open trip file
        </Link>
      )}
    </div>
  );
}

function Screen({ d }: { d: GpsLive }) {
  const router = useRouter();
  const canManage = useCan()("ops.manage");
  const now = useNow(15_000);
  const board = useBoard();
  const act = useAct();

  const markers = useMemo<MapMarker[]>(() => d.vehicles
    .filter(v => v.lat !== null && v.lng !== null)
    .map(v => ({
      id: v.property_id,
      lat: v.lat!,
      lng: v.lng!,
      label: short(v.name),
      title: `${v.name}: ${vehicleLine(v)}`,
      tone: v.alerts.length ? "alert" : v.state === "moving" ? "moving" : "parked",
      onClick: v.file_id ? () => router.push(`/dashboard/ops/files/${v.file_id}`) : undefined,
    })), [d.vehicles, router]);

  const onWay = (board.data?.requests ?? []).filter(r => r.stage === "on_way");
  const alertCount = d.vehicles.reduce((n, v) => n + v.alerts.length, 0);
  const updatedText = d.at ? `Updated ${timeOf(d.at)}` : "Live view";

  if (d.vehicles.length === 0) {
    return (
      <div className={c.page}>
        <h1 className={c.h1}>Where everyone is</h1>
        <Empty title="No trackers yet" hint="Add each vehicle's tracker on the GPS settings page, then its position shows here.">
          <Link href="/dashboard/settings/gps" className={c.btn} data-main><Settings2 size={15} aria-hidden />GPS settings</Link>
        </Empty>
      </div>
    );
  }

  return (
    <div className={c.mapShell}>
      <div className={c.mapCanvas}>
        <div className={c.mapFloat}>
          <div className={c.row} style={{ gap: 10 }}>
            <h1 className={c.h2} style={{ fontSize: 19 }}>Where everyone is</h1>
            {alertCount > 0 && <Pill tone="red">{alertCount} alert{alertCount === 1 ? "" : "s"}</Pill>}
          </div>
          <p className={c.tiny} style={{ marginTop: 2 }}>{updatedText}</p>
        </div>
        <GpsMap label="Map of vehicles" markers={markers} className="h-full min-h-[360px] w-full rounded-none border-0" />
      </div>

      <aside className={c.mapSide} aria-label="Vehicles and team on the way">
        {d.vehicles.map(v => (
          <VehicleCard key={v.property_id} v={v} canManage={canManage} busy={act.isPending}
            onDetour={(id, reason) => act.mutate({ path: `/ops/gps/alerts/${id}/approve-detour`, body: { reason }, done: "Detour approved and logged on the trip" })} />
        ))}

        <section className={c.col} style={{ gap: 8, marginTop: 4 }} aria-labelledby="going-h">
          <h2 id="going-h" className={c.h2}>Going to guests</h2>
          {onWay.length === 0 ? (
            <div className={`${c.card} ${c.pad}`}>
              <p className={c.small}>Nobody is on the way right now.</p>
            </div>
          ) : (
            onWay.map(r => {
              const t = countdown(r, now);
              return (
                <Link key={r.id} href={`/dashboard/ops/live/${r.id}`} className={`${c.card} ${c.pad}`} style={{ display: "flex", alignItems: "center", gap: 11, color: "inherit", textDecoration: "none" }}>
                  <Face name={r.helper?.name ?? "Team"} small />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p className={c.title} style={{ fontSize: 14 }}>{first(r.helper?.name) || "Team"}</p>
                    <p className={c.tiny} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{[askTitle(r), r.unit].filter(Boolean).join(", ")}</p>
                  </div>
                  {t && <span className={c.state} data-tone={t.tone === "red" ? "red" : t.tone === "amber" ? "amber" : undefined}>{t.text}</span>}
                </Link>
              );
            })
          )}
        </section>

        <Link href="/dashboard/settings/gps" className={c.btn} style={{ marginTop: "auto" }}>
          <Settings2 size={15} aria-hidden />GPS settings
        </Link>
      </aside>
    </div>
  );
}

export default function OpsMapPage() {
  const q = useQuery<GpsLive>({
    queryKey: ["ops-gps-live"],
    queryFn: () => api.get("/ops/gps/live").then(r => r.data),
    staleTime: 10_000,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  });
  return <Loaded q={q} what="the map">{d => <Screen d={d} />}</Loaded>;
}
