"use client";
import { useEffect, useRef, useState } from "react";
import s from "./page.module.css";

type Link = { label: string; href: string };

// Phone menu (<768px): one button, a full-width panel under the header. Escape closes and returns focus to the button.
export default function NavMenu({ links, signIn, demo }: { links: Link[]; signIn: Link; demo: Link }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => setOpen(false);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={s.menuBtn}
        aria-expanded={open}
        aria-controls="e-phone-menu"
        onClick={() => setOpen((o) => !o)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden focusable={false} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
        <span>{open ? "Close" : "Menu"}</span>
      </button>
      <div id="e-phone-menu" className={s.phonePanel} hidden={!open}>
        <nav aria-label="Main, phone">
          <ul>
            {links.map((l) => (
              <li key={l.label}>
                <a href={l.href} onClick={close}>
                  {l.label}
                </a>
              </li>
            ))}
            <li>
              <a href={signIn.href} onClick={close}>
                {signIn.label}
              </a>
            </li>
          </ul>
        </nav>
        <a className={s.btnPrimary} href={demo.href} onClick={close}>
          {demo.label}
        </a>
      </div>
    </>
  );
}
