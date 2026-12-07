import { redirect } from "next/navigation";
import { homePathFor } from "@/lib/auth/roles";
import { requireViewer } from "@/lib/auth/session";

/** The "choose your notifications" link in every email: the viewer's own settings page. */
export default async function NotificationSettingsRedirect() {
  const viewer = await requireViewer();
  if (viewer.workspaces.length === 0) redirect("/onboarding");
  redirect(`${homePathFor(viewer.roles)}/notifications/settings`);
}
