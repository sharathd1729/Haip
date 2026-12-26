import { Suspense } from "react";
import type { Metadata } from "next";
import { TeamApp } from "@/components/team/TeamApp";

// The link is the key to this person's jobs: never indexed, never passed on as a referrer.
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  return { title: "My jobs", description: "Jobs for the team.", robots: { index: false, follow: false }, referrer: "no-referrer", manifest: `/r/team/${token}/manifest.webmanifest`, appleWebApp: { capable: true, title: "My jobs", statusBarStyle: "default" } };
}

export default async function TeamPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <Suspense><TeamApp token={token} /></Suspense>;
}
