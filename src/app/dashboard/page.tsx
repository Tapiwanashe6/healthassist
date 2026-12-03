import { redirect } from "next/navigation";
import { homePathFor } from "@/lib/auth/roles";
import { getViewer } from "@/lib/auth/session";

/**
 * Sends a signed-in user to their own workspace (or onboarding). A page rather
 * than a Route Handler so Server Action redirects and client navigations work.
 */
export default async function DashboardRedirect() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  redirect(homePathFor(viewer.roles));
}
