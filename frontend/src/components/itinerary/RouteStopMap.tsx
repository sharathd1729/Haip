"use client";
// Interactive free OpenStreetMap + MapLibre GL route map (zero Google Maps billing).
// Reuses OSM_STYLE from GpsMap so map rendering stays consistent across HAIP.
import { useEffect, useRef, useState } from "react";
import type { Map as MlMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { OSM_STYLE } from "@/components/ops/GpsMap";
import type { RouteStop } from "@/lib/itinerary";

export function RouteStopMap({
  origin,
  stops,
  geometry,
  primaryColor = "#111111",
  accentColor = "#C5A059",
  className = "h-56 sm:h-64 w-full rounded-xl overflow-hidden",
}: {
  origin: { name: string; lat: number; lng: number };
  stops: RouteStop[];
  geometry?: { type: string; coordinates: [number, number][] } | null;
  primaryColor?: string;
  accentColor?: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    import("maplibre-gl")
      .then((ml) => {
        if (cancelled || !containerRef.current) return;
        try {
          libRef.current = ml;
          const m = new ml.Map({
            container: containerRef.current,
            style: OSM_STYLE,
            center: [origin.lng || 77.5946, origin.lat || 12.9716],
            zoom: 6,
            attributionControl: { compact: true },
          });
          m.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
          m.on("load", () => {
            if (!cancelled) setReady(true);
          });
          mapRef.current = m;
        } catch {
          setFailed(true);
        }
      })
      .catch(() => setFailed(true));

    return () => {
      cancelled = true;
      markersRef.current.forEach((mk) => mk.remove());
      markersRef.current = [];
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [origin.lat, origin.lng]);

  useEffect(() => {
    const m = mapRef.current;
    const ml = libRef.current;
    if (!ready || !m || !ml) return;

    markersRef.current.forEach((mk) => mk.remove());
    markersRef.current = [];

    const validStops = stops.filter((s) => typeof s.lat === "number" && typeof s.lng === "number");
    const lineCoords: [number, number][] =
      geometry?.coordinates && geometry.coordinates.length > 1
        ? geometry.coordinates
        : [
            [origin.lng, origin.lat],
            ...validStops.map((s) => [s.lng as number, s.lat as number] as [number, number]),
            ...(validStops.length ? [[origin.lng, origin.lat] as [number, number]] : []),
          ];

    const geoData = {
      type: "Feature" as const,
      properties: {},
      geometry: { type: "LineString" as const, coordinates: lineCoords },
    };
    const existing = m.getSource("itinerary-route") as { setData?: (d: unknown) => void } | undefined;
    if (existing?.setData) {
      existing.setData(geoData);
    } else if (lineCoords.length > 1) {
      m.addSource("itinerary-route", { type: "geojson", data: geoData });
      m.addLayer({
        id: "itinerary-route-casing",
        type: "line",
        source: "itinerary-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#FFFFFF", "line-width": 7, "line-opacity": 0.9 },
      });
      m.addLayer({
        id: "itinerary-route-line",
        type: "line",
        source: "itinerary-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": accentColor, "line-width": 3.5 },
      });
    }

    const addPin = (lng: number, lat: number, label: string, bg: string, title: string) => {
      const el = document.createElement("div");
      el.style.cssText = `min-width:24px;height:24px;padding:0 6px;border-radius:999px;background:${bg};color:#fff;font-size:11px;font-weight:700;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;`;
      el.textContent = label;
      el.title = title;
      markersRef.current.push(new ml.Marker({ element: el }).setLngLat([lng, lat]).addTo(m));
    };

    addPin(origin.lng, origin.lat, "O", primaryColor, origin.name);
    validStops.forEach((s, idx) => {
      if (s.name.toLowerCase() === origin.name.toLowerCase()) return;
      addPin(s.lng as number, s.lat as number, String(idx + 1), accentColor, s.name);
    });

    if (lineCoords.length > 1) {
      const bounds = new ml.LngLatBounds();
      lineCoords.forEach((c) => bounds.extend(c));
      m.fitBounds(bounds, { padding: 44, maxZoom: 11, duration: 300 });
    }
  }, [ready, origin.lat, origin.lng, origin.name, stops, geometry, primaryColor, accentColor]);

  if (failed) {
    return (
      <div className={`${className} flex items-center justify-center border border-[var(--it-border,#e5dfd3)] bg-black/[0.02] text-xs text-[var(--it-muted,#666)]`}>
        Map preview unavailable in this browser — round-trip distance still calculates accurately.
      </div>
    );
  }
  return <div ref={containerRef} className={className} aria-label="Interactive route map" />;
}
