"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireViewer } from "@/lib/auth/session";
import type { Workspace } from "@/lib/auth/roles";
import { errorKey } from "@/lib/errors";
import { describeNotification } from "@/lib/notifications";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/*
 * D42 inbox. Read state changes only through mark_notifications_read, which
 * touches the caller's own rows and is audited.
 */
const WORKSPACES = ["patient", "doctor", "admin", "verification"] as const;
const workspaceOf = (formData: FormData): Workspace | null => {
  const ws = z.enum(WORKSPACES).safeParse(formData.get("workspace"));
  return ws.success ? ws.data : null;
};

export async function markAllNotificationsRead(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const viewer = await requireViewer();
  const workspace = workspaceOf(formData);
  if (!workspace || !viewer.workspaces.includes(workspace))
    return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_notifications_read", {});
  if (error) return { error: errorKey(error) };
  revalidatePath(`/${workspace}`, "layout");
  return { success: "notifications.allRead" };
}

/** Marks one notification read and follows its link (built from its type, never from input). */
export async function openNotification(formData: FormData): Promise<void> {
  const viewer = await requireViewer();
  const workspace = workspaceOf(formData);
  const id = z.guid().safeParse(formData.get("id"));
  if (!workspace || !viewer.workspaces.includes(workspace) || !id.success) redirect("/dashboard");
  const supabase = await createClient();
  const { data } = await supabase
    .from("notifications")
    .select("id, type, payload")
    .eq("id", id.data)
    .maybeSingle();
  if (!data) redirect(`/${workspace}/notifications`);
  await supabase.rpc("mark_notifications_read", { p_ids: [data.id] });
  redirect(describeNotification(data.type, data.payload, workspace).href);
}
