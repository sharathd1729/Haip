"use client";
import { useEffect, useRef, useState } from "react";
import { NAV, CTA } from "../_shared/content";
import { Icon } from "./icons";
import s from "./concept-c.module.css";

export default function Header() {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className={s.header}>
      <div className={`${s.wrap} ${s.headerRow}`}>
        <a href="#hero" className={s.brand} aria-label="HAIP home">
          <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
            <path d="M3 15L16 5l13 10" fill="none" stroke="#A3431F" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />
            <path d="M8 13.5V27h16V13.5" fill="none" stroke="#2A211C" strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M13.5 27v-7h5v7" fill="none" stroke="#2D5A45" strokeWidth="2.2" strokeLinejoin="round" />
          </svg>
          <span>HAIP</span>
        </a>
        <nav className={s.navLinks} aria-label="Main">
          {NAV.map((n) => (
            <a key={n.label} href={n.href}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className={s.headerActions}>
          <a href={CTA.signIn.href} className={s.signIn}>
            {CTA.signIn.label}
          </a>
          <a href="/book-demo" className={`${s.btn} ${s.btnPrimary} ${s.headerDemo}`}>
            Book a demo
          </a>
          <button
            ref={buttonRef}
            type="button"
            className={s.menuButton}
            aria-expanded={open}
            aria-controls="cc-mobile-menu"
            onClick={() => setOpen((v) => !v)}
          >
            <Icon name={open ? "close" : "menu"} size={22} />
            <span>{open ? "Close" : "Menu"}</span>
          </button>
        </div>
      </div>
      <div id="cc-mobile-menu" className={s.mobilePanel} hidden={!open}>
        <nav aria-label="Main, phone">
          {NAV.map((n) => (
            <a key={n.label} href={n.href} onClick={() => setOpen(false)}>
              {n.label}
            </a>
          ))}
          <a href={CTA.signIn.href} onClick={() => setOpen(false)}>
            {CTA.signIn.label}
          </a>
        </nav>
        <a href="/book-demo" className={`${s.btn} ${s.btnPrimary} ${s.mobileDemo}`}>
          Book a demo
        </a>
      </div>
    </header>
  );
}
