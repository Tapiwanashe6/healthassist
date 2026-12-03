"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminContext } from "@/lib/admin/context";
import { errorKey } from "@/lib/errors";
import { sendInvitationEmail } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/** Platform-administrator actions. The database re-checks is_platform_admin. */
async function requirePlatformAdmin() {
  const ctx = await getAdminContext();
  if (!ctx.isPlatformAdmin) throw new Error("Not a platform administrator");
  return ctx;
}

const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

export async function createHospital(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(200),
      slug: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
        .max(80),
    })
    .safeParse({ name: field(formData, "name"), slug: field(formData, "slug") });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("hospitals")
    .insert({ name: parsed.data.name, slug: parsed.data.slug, jurisdiction_code: "RW" });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/hospitals");
  return { success: "platform.hospitalCreated" };
}

export async function setHospitalStatus(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = z
    .object({
      hospitalId: z.guid(),
      status: z.enum(["active", "suspended", "pending"]),
      reason: z.string().trim().max(500).optional(),
    })
    .safeParse({
      hospitalId: field(formData, "hospitalId"),
      status: field(formData, "status"),
      reason: field(formData, "reason") || undefined,
    });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_hospital_status", {
    p_hospital_id: parsed.data.hospitalId,
    p_status: parsed.data.status,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin", "layout");
  return { success: "platform.statusChanged" };
}

export async function inviteHospitalAdmin(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = z
    .object({
      hospitalId: z.guid(),
      fullName: z.string().trim().min(2).max(200),
      email: z.email().max(254),
    })
    .safeParse({
      hospitalId: field(formData, "hospitalId"),
      fullName: field(formData, "fullName"),
      email: field(formData, "email"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_staff_invitation", {
    p_hospital_id: parsed.data.hospitalId,
    p_email: parsed.data.email,
    p_full_name: parsed.data.fullName,
    p_role: "admin",
  });
  if (error) return { error: errorKey(error) };

  try {
    const delivery = await sendInvitationEmail(
      parsed.data.email.toLowerCase(),
      parsed.data.fullName,
    );
    return { success: delivery === "sent" ? "admin.inviteSent" : "admin.inviteExistingAccount" };
  } catch {
    return { error: "errors.invite_email_failed" };
  }
}

// -----------------------------------------------------------------------------
// Licence verification officers (D23)
// -----------------------------------------------------------------------------
export async function grantVerifier(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = z
    .object({
      fullName: z.string().trim().min(2).max(200),
      email: z.email().max(254),
      jurisdiction: z.string().trim().length(2),
    })
    .safeParse({
      fullName: field(formData, "fullName"),
      email: field(formData, "email"),
      jurisdiction: field(formData, "jurisdiction"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const email = parsed.data.email.toLowerCase();

  const supabase = await createClient();
  const grant = () =>
    supabase.rpc("grant_licence_verifier", {
      p_email: email,
      p_jurisdiction_code: parsed.data.jurisdiction,
    });

  let { error } = await grant();
  if (error?.message === "user_not_found") {
    // No account yet: send an invitation (creates the account), then appoint.
    try {
      await sendInvitationEmail(email, parsed.data.fullName);
    } catch {
      return { error: "errors.invite_email_failed" };
    }
    ({ error } = await grant());
  }
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/verifiers");
  return { success: "platform.verifierGranted" };
}

export async function revokeVerifier(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = z
    .object({ verifierId: z.guid(), reason: z.string().trim().min(5).max(500) })
    .safeParse({ verifierId: field(formData, "verifierId"), reason: field(formData, "reason") });
  if (!parsed.success) return { error: "errors.revocation_reason_required" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_licence_verifier", {
    p_verifier_id: parsed.data.verifierId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/verifiers");
  return { success: "platform.verifierRevoked" };
}
