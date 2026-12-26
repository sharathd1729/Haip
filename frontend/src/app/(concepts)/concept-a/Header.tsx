"use client";
import { useEffect, useRef, useState } from "react";
import { NAV, CTA } from "../_shared/content";
import { IconClose, IconMenu } from "./Icons";
import s from "./page.module.css";

// Pricing has no page yet ("#"), so it is left out rather than shown as a dead link.
const LINKS = NAV.filter((n) => n.href !== "#");

// Top bar. Below 768px the links move into a full-width panel behind a menu button (aria-expanded, Escape closes).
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
    <header className={`${s.header} ${s.dark}`}>
      <div className={s.headerInner}>
        <a href="#hero" className={s.wordmark} aria-label="HAIP home">
          <span className={s.wordmarkMark} aria-hidden="true" />
          HAIP
        </a>
        <nav className={s.navDesktop} aria-label="Main">
          {LINKS.map((n) => (
            <a key={n.label} href={n.href} className={s.navLink}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className={s.headerActions}>
          <a href={CTA.signIn.href} className={s.navLink}>
            {CTA.signIn.label}
          </a>
          <a href="/book-demo" className={`${s.btn} ${s.btnSignal} ${s.btnSmall}`}>
            Book a demo
          </a>
        </div>
        <button
          ref={buttonRef}
          type="button"
          className={s.menuButton}
          aria-expanded={open}
          aria-controls="concept-a-menu"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <IconClose /> : <IconMenu />}
          <span>{open ? "Close" : "Menu"}</span>
        </button>
      </div>
      <div id="concept-a-menu" className={s.menuPanel} hidden={!open}>
        <nav aria-label="Main, phone">
          {LINKS.map((n) => (
            <a key={n.label} href={n.href} className={s.menuLink} onClick={() => setOpen(false)}>
              {n.label}
            </a>
          ))}
          <a href={CTA.signIn.href} className={s.menuLink}>
            {CTA.signIn.label}
          </a>
        </nav>
        <a href="/book-demo" className={`${s.btn} ${s.btnSignal} ${s.btnBlock}`}>
          Book a demo
        </a>
      </div>
    </header>
  );
}
