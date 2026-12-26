"use client";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import s from "./page.module.css";

export type ProductPanel = {
  key: string;
  label: string;
  hint: string;
  heading: string;
  lead: string;
  points: string[];
  frame: ReactNode;
};

// ARIA tabs: arrow keys / Home / End move between tabs; panels sit in one grid cell and crossfade.
export default function ProductTabs({ panels }: { panels: ProductPanel[] }) {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const go = (i: number) => {
    const next = (i + panels.length) % panels.length;
    setActive(next);
    tabs.current[next]?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowRight") go(active + 1);
    else if (e.key === "ArrowLeft") go(active - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(panels.length - 1);
    else return;
    e.preventDefault();
  };

  return (
    <div className={s.tabsWrap}>
      <div role="tablist" aria-label="Product areas" className={s.tablist}>
        {panels.map((p, i) => (
          <button
            key={p.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            id={`b-tab-${p.key}`}
            role="tab"
            type="button"
            aria-selected={i === active}
            aria-controls={`b-panel-${p.key}`}
            tabIndex={i === active ? 0 : -1}
            className={s.tab}
            onClick={() => setActive(i)}
            onKeyDown={onKey}
          >
            <span className={s.tabLabel}>{p.label}</span>
            <span className={s.tabHint}>{p.hint}</span>
          </button>
        ))}
      </div>
      <div className={s.panels}>
        {panels.map((p, i) => (
          <div
            key={p.key}
            id={`b-panel-${p.key}`}
            role="tabpanel"
            aria-labelledby={`b-tab-${p.key}`}
            aria-hidden={i !== active}
            inert={i !== active}
            tabIndex={i === active ? 0 : -1}
            className={`${s.panel} ${i === active ? s.panelOn : ""}`}
          >
            <div className={s.panelCopy}>
              <h3>{p.heading}</h3>
              <p>{p.lead}</p>
              <ul>
                {p.points.map((pt) => (
                  <li key={pt}>{pt}</li>
                ))}
              </ul>
            </div>
            <div className={s.panelFrame}>{p.frame}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
