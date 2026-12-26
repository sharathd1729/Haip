"use client";
// Masthead: wordmark, section links, Sign in, Book a demo. Below 768px a menu button opens a full-width panel.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CTA, NAV } from "../_shared/content";
import h from "./masthead.module.css";

const LINKS = NAV.filter((n) => n.href !== "#");

export default function Masthead() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className={h.header}>
      <div className={h.inner}>
        <a href="#hero" className={h.mark} aria-label="HAIP, back to the top">
          <span className={h.word}>HAIP</span>
          <span className={h.tag}>Hospitality software</span>
        </a>

        <nav className={h.nav} aria-label="Main">
          {LINKS.map((n) => (
            <a key={n.href} href={n.href} className={h.link}>
              {n.label}
            </a>
          ))}
        </nav>

        <div className={h.right}>
          <Link href={CTA.signIn.href} className={h.signIn}>
            {CTA.signIn.label}
          </Link>
          <Link href="/book-demo" className={h.demo}>
            Book a demo
          </Link>
          <button
            ref={button}
            type="button"
            className={h.menuBtn}
            aria-expanded={open}
            aria-controls="cd-menu"
            onClick={() => setOpen((o) => !o)}
          >
            <span className={h.menuIcon} aria-hidden="true">
              <i />
              <i />
            </span>
            {open ? "Close" : "Menu"}
          </button>
        </div>
      </div>

      <div id="cd-menu" className={h.panel} hidden={!open}>
        <nav aria-label="Main, phone">
          <ul>
            {LINKS.map((n) => (
              <li key={n.href}>
                <a href={n.href} onClick={() => setOpen(false)}>
                  {n.label}
                </a>
              </li>
            ))}
            <li>
              <Link href={CTA.signIn.href}>{CTA.signIn.label}</Link>
            </li>
          </ul>
        </nav>
        <Link href="/book-demo" className={h.panelDemo}>
          Book a demo
        </Link>
      </div>
    </header>
  );
}
