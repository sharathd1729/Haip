"use client";
import { useState } from "react";
import styles from "./concepts.module.css";

type View = "both" | "desktop" | "phone";
const VIEWS: { key: View; label: string }[] = [
  { key: "both", label: "Desktop and phone" },
  { key: "desktop", label: "Desktop only" },
  { key: "phone", label: "Phone only" },
];

// Shows or hides the desktop / phone frames of every concept at once (data-view on the wrapper; CSS does the rest).
export default function ViewToggle({ children }: { children: React.ReactNode }) {
  const [view, setView] = useState<View>("both");
  return (
    <div data-view={view} className={styles.views}>
      <div className={styles.toggle} role="group" aria-label="Which widths to show">
        {VIEWS.map(v => (
          <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)}>
            {v.label}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}
