"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Workspace } from "@/lib/auth/roles";
import { requireWorkspace } from "@/lib/auth/session";
import { getSmsConfig } from "@/lib/env.server";
import { errorKey } from "@/lib/errors";
import { categoriesFor } from "@/lib/notification-settings";
import { beginPhoneVerification } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { sendSms } from "@/server/notifications/providers";
import { renderPhoneCode } from "@/server/notifications/templates";
import type { ActionState } from "./types";

/*
 * Phase 9 (D57, D60). Every change is made by a database function as the
 * signed-in user, which re-checks the rules and audits; only starting a phone
 * verification uses the server key, so the code goes to the phone and never
 * back to the browser.
 */

const workspaceSchema = z.enum(["patient", "doctor", "admin", "verification"]);
const settingsPath = (w: Workspace) => `/${w}/notifications/settings`;

export async function saveNotificationPreferences(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const workspace = workspaceSchema.safeParse(formData.get("workspace"));
  if (!workspace.success) return { error: "errors.invalid_input" };
  await requireWorkspace(workspace.data);
  const supabase = await createClient();
  const { data: contact } = await supabase.rpc("get_my_contact");
  const phoneVerified = contact?.[0]?.phone_verified ?? false;

  for (const category of categoriesFor(workspace.data)) {
    if (category !== "security") {
      const { error } = await supabase.rpc("set_notification_preference", {
        p_category: category,
        p_channel: "email",
        p_enabled: formData.get(`email:${category}`) === "on",
      });
      if (error) return { error: errorKey(error) };
    }
    if (phoneVerified) {
      const { error } = await supabase.rpc("set_notification_preference", {
        p_category: category,
        p_channel: "sms",
        p_enabled: formData.get(`sms:${category}`) === "on",
      });
      if (error) return { error: errorKey(error) };
    }
  }
  revalidatePath(settingsPath(workspace.data));
  return { success: "notificationSettings.saved" };
}

/** E.164 after removing spaces, dashes and brackets. */
const phoneSchema = z
  .string()
  .transform((v) => v.replace(/[\s\-()]/g, ""))
  .pipe(z.string().regex(/^\+[1-9][0-9]{7,14}$/));

export async function sendPhoneCode(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const workspace = workspaceSchema.safeParse(formData.get("workspace"));
  if (!workspace.success) return { error: "errors.invalid_input" };
  const viewer = await requireWorkspace(workspace.data);
  if (!getSmsConfig()) return { error: "errors.sms_unavailable" };
  const phone = phoneSchema.safeParse(formData.get("phone"));
  if (!phone.success) return { error: "errors.invalid_phone" };

  const started = await beginPhoneVerification(viewer.userId, phone.data);
  if ("error" in started) return { error: errorKey({ message: started.error }) };
  const sent = await sendSms(phone.data, renderPhoneCode(started.code, viewer.locale));
  if (sent.outcome !== "sent") return { error: "errors.sms_send_failed" };
  revalidatePath(settingsPath(workspace.data));
  return { success: "notificationSettings.codeSent" };
}

export async function confirmPhone(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const workspace = workspaceSchema.safeParse(formData.get("workspace"));
  if (!workspace.success) return { error: "errors.invalid_input" };
  await requireWorkspace(workspace.data);
  const code = z
    .string()
    .transform((v) => v.replace(/\s/g, ""))
    .pipe(z.string().regex(/^\d{6}$/))
    .safeParse(formData.get("code"));
  if (!code.success) return { error: "errors.phone_code_invalid" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("confirm_my_phone", { p_code: code.data });
  if (error) return { error: errorKey(error) };
  if (!data) return { error: "errors.phone_code_invalid" };
  revalidatePath(settingsPath(workspace.data));
  return { success: "notificationSettings.phoneVerified" };
}

export async function removePhone(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const workspace = workspaceSchema.safeParse(formData.get("workspace"));
  if (!workspace.success) return { error: "errors.invalid_input" };
  await requireWorkspace(workspace.data);
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_my_phone");
  if (error) return { error: errorKey(error) };
  revalidatePath(settingsPath(workspace.data));
  return { success: "notificationSettings.phoneRemoved" };
}

export async function resumeChannel(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const workspace = workspaceSchema.safeParse(formData.get("workspace"));
  const channel = z.enum(["email", "sms"]).safeParse(formData.get("channel"));
  if (!workspace.success || !channel.success) return { error: "errors.invalid_input" };
  await requireWorkspace(workspace.data);
  const supabase = await createClient();
  const { error } = await supabase.rpc("resume_my_channel", { p_channel: channel.data });
  if (error) return { error: errorKey(error) };
  revalidatePath(settingsPath(workspace.data));
  return { success: "notificationSettings.resumed" };
}
