"use client";
// Phone list pages (owner, 28 Nov 2026): the top hides while the list is scrolled down and comes back on the first scroll up,
// so the content gets the whole screen. It is always shown at the top of the list, and it never slides for a person who asked
// for reduced motion (it simply stays). The page passes the element that scrolls; this sets `data-phone-top-hidden` on <html>,
// and globals.css moves the app's top bar (.haip-phone-top) and the page's own sticky row (.haip-phone-row) out of the way.
// The bottom bar never moves.
import { useEffect, type RefObject } from "react";

export const TOP_HIDDEN_ATTR = "data-phone-top-hidden";
const STEP = 6;          // px of movement before it counts as a scroll in that direction (a resting finger jitters)
const NEAR_TOP = 8;      // px from the top where the bar is always shown
const MIN_RANGE = 160;   // a list that barely scrolls keeps its bar: hiding it would change the height and bounce

/** What the bar should do after a scroll from `last` to `y`: true = hide, false = show, null = leave it. Exported for tests. */
export function topHideAfter(last: number, y: number, range: number): boolean | null {
  if (y <= NEAR_TOP || range < MIN_RANGE) return false;
  if (y > last + STEP) return true;
  if (y < last - STEP) return false;
  return null;
}

export function usePhoneTopHide(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    let last = el.scrollTop;
    const onScroll = () => {
      const y = el.scrollTop;
      const hide = topHideAfter(last, y, el.scrollHeight - el.clientHeight);
      if (hide === true) root.setAttribute(TOP_HIDDEN_ATTR, "");
      else if (hide === false) root.removeAttribute(TOP_HIDDEN_ATTR);
      if (hide !== null) last = y;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); root.removeAttribute(TOP_HIDDEN_ATTR); };
  }, [ref]);
}
