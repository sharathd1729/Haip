import { TravelerPlanner } from "@/components/itinerary/TravelerPlanner";

export default async function PlanTenantPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  return <TravelerPlanner tenantSlug={tenantSlug} />;
}
