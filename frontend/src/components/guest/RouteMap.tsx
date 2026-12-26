"use client";
// The guest's route map: the same free OpenStreetMap tiles as the office map (GpsMap), drawn in the business's colours.
import { useEffect, useRef, useState } from "react";
import type { Map as MlMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { OSM_STYLE } from "@/components/ops/GpsMap";

type Pt = [number, number]; // lat, lng
export default function RouteMap({ line, stops, position, label }: { line: Pt[]; stops: { name: string; lat: number; lng: number }[]; position: Pt | null; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const ml = useRef<typeof import("maplibre-gl") | null>(null);
  const pin = useRef<Marker | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const start = useRef({ line, stops, position });
  useEffect(() => {
    let gone = false;
    import("maplibre-gl").then(lib => {
      if (gone || !box.current) return;
      ml.current = lib;
      const { line: l, stops: st, position: p } = start.current;
      const css = getComputedStyle(box.current);
      const primary = css.getPropertyValue("--primary").trim() || "#16352A";
      try {
        const m = new lib.Map({ container: box.current, style: OSM_STYLE, center: [77.59, 12.97], zoom: 6, attributionControl: { compact: true }, cooperativeGestures: true });
        map.current = m;
        m.on("load", () => {
          if (gone) return;
          // calmer than the office map: the route and the vehicle are what matter here
          m.getStyle().layers.filter(x => x.type === "raster").forEach(x => { m.setPaintProperty(x.id, "raster-saturation", -0.55); m.setPaintProperty(x.id, "raster-contrast", -0.12); m.setPaintProperty(x.id, "raster-brightness-min", 0.12); });
          if (l.length > 1) {
            m.addSource("road", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: l.map(([a, b]) => [b, a]) } } });
            m.addLayer({ id: "road-edge", type: "line", source: "road", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#FFFFFF", "line-width": 10 } });
            m.addLayer({ id: "road", type: "line", source: "road", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": primary, "line-width": 5 } });
          }
          st.forEach(s => {
            const el = document.createElement("span");
            el.style.cssText = `width:14px;height:14px;border-radius:99px;background:#fff;border:4px solid ${primary};box-sizing:border-box`;
            el.title = s.name;
            new lib.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(m);
          });
          const pts = [...l, ...st.map(s => [s.lat, s.lng] as Pt), ...(p ? [p] : [])];
          if (pts.length) {
            const b = new lib.LngLatBounds();
            pts.forEach(([a, o]) => b.extend([o, a]));
            m.fitBounds(b, { padding: { top: 48, left: 40, right: 40, bottom: 64 }, maxZoom: 13, duration: 0 });
          }
          setReady(true);
        });
      } catch { setFailed(true); }
    }).catch(() => setFailed(true));
    return () => { gone = true; pin.current = null; map.current?.remove(); map.current = null; };
  }, []);
  const lat = position?.[0], lng = position?.[1];
  useEffect(() => {
    const m = map.current, lib = ml.current;
    if (!ready || !m || !lib || lat === undefined || lng === undefined) return;
    if (!pin.current) {
      const el = document.createElement("span");
      el.style.cssText = "width:40px;height:40px;border-radius:99px;background:var(--primary);border:4px solid #fff;box-sizing:border-box;box-shadow:0 0 0 8px color-mix(in srgb, var(--primary) 18%, transparent);display:flex;align-items:center;justify-content:center;color:var(--accent)";
      // Phosphor's "van" (this marker is plain DOM, not React)
      el.innerHTML = '<svg width="21" height="21" viewBox="0 0 256 256" fill="currentColor"><path d="M254.07,106.79,208.53,53.73A16,16,0,0,0,196.26,48H32A16,16,0,0,0,16,64V176a16,16,0,0,0,16,16H49a32,32,0,0,0,62,0h50a32,32,0,0,0,62,0h17a16,16,0,0,0,16-16V112A8,8,0,0,0,254.07,106.79ZM230.59,104H176V64h20.26ZM104,104V64h56v40ZM88,64v40H32V64ZM80,200a16,16,0,1,1,16-16A16,16,0,0,1,80,200Zm112,0a16,16,0,1,1,16-16A16,16,0,0,1,192,200Zm31-24a32,32,0,0,0-62,0H111a32,32,0,0,0-62,0H32V120H240v56Z"/></svg>';
      pin.current = new lib.Marker({ element: el }).setLngLat([lng, lat]).addTo(m);
    } else pin.current.setLngLat([lng, lat]);
  }, [ready, lat, lng]);
  if (failed) return null;
  return <div ref={box} role="region" aria-label={label} />;
}
