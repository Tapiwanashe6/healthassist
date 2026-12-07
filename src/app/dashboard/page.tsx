import { redirect } from "next/navigation";
import { homePathFor } from "@/lib/auth/roles";
import { getViewer, mfaGate } from "@/lib/auth/session";

/**
 * Sends a signed-in user to their own workspace (or onboarding). A page rather
 * than a Route Handler so Server Action redirects and client navigations work.
 */
export default async function DashboardRedirect() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  // D51: staff roles only count once the second step is passed (the database
  // hides them until then), so send them there before choosing a workspace.
  if (viewer.pendingPolicies.length === 0 && mfaGate(viewer.mfa)) redirect("/mfa");
  redirect(homePathFor(viewer.roles));
}
