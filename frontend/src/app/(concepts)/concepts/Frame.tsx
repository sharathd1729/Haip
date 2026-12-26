"use client";
import { useEffect, useRef } from "react";
import styles from "./concepts.module.css";

// The real page at a fixed width (1440 or 390), scaled to fit its box. Scroll inside the frame; the page keeps its own breakpoints.
export default function Frame({ src, width, height, title }: { src: string; width: number; height: number; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const b = box.current, f = frame.current;
    if (!b || !f) return;
    const fit = () => { f.style.transform = `scale(${b.clientWidth / width})`; };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={box} className={styles.frame} style={{ aspectRatio: `${width} / ${height}` }}>
      <iframe ref={frame} src={src} width={width} height={height} title={title} loading="lazy" />
    </div>
  );
}
