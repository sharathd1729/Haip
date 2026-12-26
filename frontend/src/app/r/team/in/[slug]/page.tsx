import type { Metadata } from "next";
import { SignIn } from "@/components/guest/SignIn";

export const metadata: Metadata = { title: "Team sign in", description: "Sign in to see your jobs.", robots: { index: false }, manifest: null };

export default async function TeamSignInPage({ params }: { params: Promise<{ slug: string }> }) {
  return <SignIn slug={(await params).slug} kind="team" />;
}
