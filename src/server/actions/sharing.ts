"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { errorKey } from "@/lib/errors";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

const RESOURCE_TYPES = [
  "pre_consultation_report",
  "encounter",
  "diagnosis",
  "prescription",
  "investigation",
  "document",
  "allergy",
  "treatment_outcome",
  "medication",
] as const;

const DURATIONS = { none: null, "3m": 3, "1y": 12 } as const;

const grantSchema = z
  .object({
    recipient: z.string().regex(/^(hospital|professional):[0-9a-f-]{36}$/i),
    scope: z.enum(["full_history", "selected"]),
    types: z.array(z.enum(RESOURCE_TYPES)),
    duration: z.enum(["none", "3m", "1y"]),
    policyId: z.guid(),
    understood: z.literal("on"),
  })
  .refine((d) => d.scope === "full_history" || d.types.length > 0, { path: ["types"] });

/** Patient grants access through grant_sharing_consent() (audited in the DB). */
export async function grantConsent(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = grantSchema.safeParse({
    recipient: formData.get("recipient"),
    scope: formData.get("scope"),
    types: formData.getAll("types"),
    duration: formData.get("duration") ?? "none",
    policyId: formData.get("policyId"),
    understood: formData.get("understood"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.path[0];
    return {
      error:
        issue === "understood"
          ? "errors.consent_understanding_required"
          : issue === "types"
            ? "errors.selected_scope_requires_items"
            : issue === "recipient"
              ? "errors.recipient_required"
              : "errors.invalid_input",
    };
  }
  const d = parsed.data;
  const [kind, recipientId] = d.recipient.split(":") as ["hospital" | "professional", string];
  const months = DURATIONS[d.duration];
  const expiresAt = months
    ? new Date(Date.now() + months * 30.4375 * 24 * 3600 * 1000).toISOString()
    : undefined;

  const supabase = await createClient();
  const { data: consentId, error } = await supabase.rpc("grant_sharing_consent", {
    p_scope: d.scope,
    p_policy_id: d.policyId,
    p_grantee_hospital_id: kind === "hospital" ? recipientId : undefined,
    p_grantee_professional_id: kind === "professional" ? recipientId : undefined,
    p_items: d.scope === "selected" ? d.types.map((t) => ({ resource_type: t })) : [],
    p_expires_at: expiresAt,
    p_created_via: "patient_portal",
  });
  if (error || !consentId) return { error: errorKey(error) };
  revalidatePath("/patient", "layout");
  redirect(`/patient/sharing/${consentId}?granted=1`);
}

export async function revokeConsent(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = z
    .object({
      consentId: z.guid(),
      reason: z.string().trim().max(500).optional(),
      confirm: z.literal("on"),
    })
    .safeParse({
      consentId: formData.get("consentId"),
      reason: (formData.get("reason") as string) || undefined,
      confirm: formData.get("confirm"),
    });
  if (!parsed.success) return { error: "errors.revoke_confirmation_required" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_sharing_consent", {
    p_consent_id: parsed.data.consentId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/patient", "layout");
  // The revoke form disappears once the consent is revoked, so confirm on the page.
  redirect(`/patient/sharing/${parsed.data.consentId}?revoked=1`);
}
