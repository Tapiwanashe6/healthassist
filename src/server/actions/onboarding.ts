"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { errorKey } from "@/lib/errors";
import { getViewer } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/**
 * Records acceptance of the pending terms/privacy versions. Only the versions
 * the server considers pending are accepted; nothing is ticked by default and
 * every box must be ticked (ARCHITECTURE §11, consent screens).
 */
export async function acceptPolicies(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");

  const accepted = new Set(formData.getAll("policy").map(String));
  const pending = viewer.pendingPolicies;
  if (pending.length === 0) redirect("/onboarding");
  if (!pending.every((p) => accepted.has(p.id))) return { error: "mustAcceptAll" };

  const supabase = await createClient();
  const { error } = await supabase.from("policy_acceptances").insert(
    pending.map((p) => ({
      user_id: viewer.userId,
      policy_id: p.id,
      action: "accepted" as const,
    })),
  );
  if (error) return { error: "errors.generic" };
  redirect("/onboarding");
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length === 0 ? null : v));

const patientProfileSchema = z.object({
  dateOfBirth: z.iso.date().refine((d) => {
    const date = new Date(`${d}T00:00:00Z`);
    return date <= new Date() && date >= new Date("1900-01-01T00:00:00Z");
  }),
  sexAtBirth: z.enum(["female", "male", "intersex", "prefer_not_to_say"]),
  emergencyContactName: optionalText(200),
  emergencyContactPhone: optionalText(32),
  emergencyContactRelationship: optionalText(60),
});

/** Creates the signed-in user's own patient profile (self-registration). */
export async function createPatientProfile(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (viewer.pendingPolicies.length > 0) redirect("/onboarding");
  if (viewer.roles.patient_id) redirect("/patient");

  const parsed = patientProfileSchema.safeParse({
    dateOfBirth: formData.get("dateOfBirth"),
    sexAtBirth: formData.get("sexAtBirth"),
    emergencyContactName: formData.get("emergencyContactName") ?? "",
    emergencyContactPhone: formData.get("emergencyContactPhone") ?? "",
    emergencyContactRelationship: formData.get("emergencyContactRelationship") ?? "",
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0]);
      fieldErrors[key] = key === "dateOfBirth" ? "errors.invalidDate" : "errors.generic";
    }
    return { fieldErrors };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("patient_profiles").insert({
    user_id: viewer.userId,
    created_by: viewer.userId,
    full_name: viewer.fullName,
    jurisdiction_code: viewer.jurisdictionCode,
    date_of_birth: parsed.data.dateOfBirth,
    sex_at_birth: parsed.data.sexAtBirth,
    emergency_contact_name: parsed.data.emergencyContactName,
    emergency_contact_phone: parsed.data.emergencyContactPhone,
    emergency_contact_relationship: parsed.data.emergencyContactRelationship,
  });
  if (error) return { error: "errors.generic" };
  redirect("/patient");
}

/** Accepts a staff invitation addressed to the user's confirmed email. */
export async function acceptInvitation(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  const invitationId = z.guid().safeParse(formData.get("invitationId"));
  if (!invitationId.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("accept_staff_invitation", {
    p_invitation_id: invitationId.data,
  });
  if (error) return { error: errorKey(error) };
  redirect("/dashboard");
}

/** Links the account to a record a hospital created, using a link code. */
export async function claimRecord(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (viewer.pendingPolicies.length > 0) redirect("/onboarding");

  const parsed = z
    .object({ code: z.string().trim().min(10).max(20), dateOfBirth: z.iso.date() })
    .safeParse({ code: formData.get("code"), dateOfBirth: formData.get("claimDateOfBirth") });
  if (!parsed.success) return { error: "errors.invalid_link_code" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("claim_patient_record", {
    p_code: parsed.data.code,
    p_date_of_birth: parsed.data.dateOfBirth,
  });
  if (error) return { error: errorKey(error) };
  const result = data as { ok: boolean; error?: string };
  if (!result.ok) return { error: errorKey({ message: result.error }) };
  redirect("/patient");
}
