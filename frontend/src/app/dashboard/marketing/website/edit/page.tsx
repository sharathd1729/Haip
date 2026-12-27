import { redirect } from "next/navigation";

// Website Builder v2 (Puck Design Studio) is the single canonical builder.
// Legacy /dashboard/marketing/website/edit links redirect directly here.
export default function WebsiteEditPage() {
  redirect("/dashboard/marketing/website/studio");
}
