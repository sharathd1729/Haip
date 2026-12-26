import type { Metadata } from "next";
import { GuestShell } from "@/components/guest/GuestApp";
import { guestLook } from "@/lib/guestLook";

type Props = { params: Promise<{ token: string }>; children: React.ReactNode };

// The link is the key to the booking: never indexed, never sent on as a referrer, and the preview shows no guest details.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const look = await guestLook(token);
  const description = `Check-in, extras and help for your ${look.booking}, in one place.`;
  return {
    title: look.name, description, manifest: `/r/app/${token}/manifest.webmanifest`, robots: { index: false, follow: false }, referrer: "no-referrer",
    icons: { icon: `/r/app/${token}/icon`, apple: `/r/app/${token}/icon` }, appleWebApp: { capable: true, title: look.name, statusBarStyle: "default" },
    openGraph: { title: look.name, description }, twitter: { card: "summary", title: look.name, description },
  };
}

export default async function GuestTokenLayout({ params, children }: Props) {
  const { token } = await params;
  return <GuestShell token={token}>{children}</GuestShell>;
}
