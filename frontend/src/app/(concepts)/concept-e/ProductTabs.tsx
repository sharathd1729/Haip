"use client";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import s from "./product.module.css";

export type ProductTab = { id: string; label: string; time: string; panel: ReactNode };

// ARIA tabs: arrow keys move between tabs, Home/End jump, the panel is focusable. Every panel is server-rendered.
export default function ProductTabs({ tabs }: { tabs: ProductTab[] }) {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const go = (i: number, focus: boolean) => {
    const n = (i + tabs.length) % tabs.length;
    setActive(n);
    if (focus) refs.current[n]?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const map: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 };
    if (e.key in map) {
      e.preventDefault();
      go(map[e.key], true);
    }
  };

  const next = tabs[active + 1];
  const prev = tabs[active - 1];

  return (
    <div className={s.tabs}>
      <div className={s.tabbar}>
        <div role="tablist" aria-label="Steps of one booking" className={s.tablist}>
          {tabs.map((t, i) => (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`e-tab-${t.id}`}
              aria-selected={i === active}
              aria-controls={`e-panel-${t.id}`}
              tabIndex={i === active ? 0 : -1}
              className={s.tab}
              onClick={() => go(i, false)}
              onKeyDown={(e) => onKey(e, i)}
            >
              <span className={s.tabTime}>{t.time}</span>
              <span className={s.tabLabel}>{t.label}</span>
            </button>
          ))}
        </div>
      </div>
      {tabs.map((t, i) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`e-panel-${t.id}`}
          aria-labelledby={`e-tab-${t.id}`}
          hidden={i !== active}
          tabIndex={0}
          className={s.panel}
        >
          {t.panel}
        </div>
      ))}
      <div className={s.stepper}>
        <button type="button" className={s.stepBtn} disabled={!prev} onClick={() => go(active - 1, false)}>
          {prev ? `Previous: ${prev.label}` : "First step"}
        </button>
        <span className={s.stepCount} aria-live="polite">
          Step {active + 1} of {tabs.length}
        </span>
        <button type="button" className={s.stepBtn} disabled={!next} onClick={() => go(active + 1, false)}>
          {next ? `Next: ${next.label}` : "Last step"}
        </button>
      </div>
    </div>
  );
}
