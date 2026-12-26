import type { Metadata } from "next";
import { SignIn } from "@/components/guest/SignIn";

export const metadata: Metadata = { title: "Open your booking", description: "Sign in with the phone number on your booking.", robots: { index: false }, manifest: null };

export default async function GuestSignInPage({ params }: { params: Promise<{ slug: string }> }) {
  return <SignIn slug={(await params).slug} kind="app" />;
}
