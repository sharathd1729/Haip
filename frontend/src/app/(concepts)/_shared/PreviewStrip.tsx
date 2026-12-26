"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./preview.module.css";

const LABEL: Record<string, string> = {
  "/concept-a": "Concept A · AI-native technology platform",
  "/concept-b": "Concept B · Premium minimal SaaS",
  "/concept-c": "Concept C · Hospitality intelligence ecosystem",
  "/concept-d": "Concept D · Editorial and creative technology",
  "/concept-e": "Concept E · Data-rich enterprise platform",
};

// One thin static line above every concept so nobody mistakes a preview for the live site.
export default function PreviewStrip() {
  const path = usePathname();
  if (path === "/concepts") return null;
  return (
    <div className={styles.strip} role="note">
      <span>{LABEL[path] ?? "Concept preview"} · preview, not the live site</span>
      <Link href="/concepts">Compare all concepts</Link>
    </div>
  );
}
