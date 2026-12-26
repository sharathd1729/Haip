import { Suspense } from "react";
import { GuestRoute } from "@/components/guest/GuestApp";

export default async function GuestAppPage({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params;
  return <Suspense><GuestRoute path={path} /></Suspense>;
}
