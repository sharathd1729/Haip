"use client";
import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import s from "./page.module.css";

const LINKS = [
  { label: "Product", href: "#product" },
  { label: "Capabilities", href: "#capabilities" },
  { label: "Solutions", href: "#use-cases" },
  { label: "Integrations", href: "#integrations" },
];

export default function Nav() {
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
      <div className={s.headerInner}>
        <a href="#hero" className={s.brand} aria-label="HAIP, back to top">
          <span className={s.brandMark} aria-hidden="true" />
          HAIP
        </a>
        <nav aria-label="Main" className={s.navDesk}>
          <ul>
            {LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href}>{l.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <div className={s.navActions}>
          <a href="/login" className={s.signIn}>
            Sign in
          </a>
          <a href="/book-demo" className={s.btnPrimary}>
            Book a demo
          </a>
        </div>
        <button
          ref={buttonRef}
          type="button"
          className={s.menuBtn}
          aria-expanded={open}
          aria-controls="concept-b-menu"
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name={open ? "close" : "menu"} size={20} />
          <span>{open ? "Close" : "Menu"}</span>
        </button>
      </div>
      <div id="concept-b-menu" className={s.menuPanel} hidden={!open}>
        <nav aria-label="Main, mobile">
          <ul>
            {LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href} onClick={() => setOpen(false)}>
                  {l.label}
                </a>
              </li>
            ))}
            <li>
              <a href="/login" onClick={() => setOpen(false)}>
                Sign in
              </a>
            </li>
          </ul>
          <a href="/book-demo" className={`${s.btnPrimary} ${s.menuCta}`}>
            Book a demo
          </a>
        </nav>
      </div>
    </header>
  );
}
