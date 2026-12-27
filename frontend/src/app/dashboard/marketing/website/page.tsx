// Canonical Website Builder v2 entry point.
// Redirects straight into PuckDesignStudio so the legacy SimpleWebsite / Overview UI is never shown.
import { redirect } from "next/navigation";

export default function WebsitePage() {
  redirect("/dashboard/marketing/website/studio");
}
