import { useEffect, useState } from "react";

/** True from 1024px up. Starts true (and stays true where there is no matchMedia, as in tests), so the desktop layout is
 *  what renders before the screen is measured. */
export function useWide(query = "(min-width: 1024px)"): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return wide;
}
