"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { errorKey } from "@/lib/errors";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

const reviewSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("verified"),
    licenceId: z.guid(),
    method: z.enum([
      "registry_lookup",
      "licensing_body_confirmation",
      "original_document_inspected",
    ]),
    evidence: z.string().trim().min(3).max(500),
    attest: z.literal("on"),
  }),
  z.object({
    decision: z.literal("rejected"),
    licenceId: z.guid(),
    reason: z.string().trim().min(10).max(1000),
  }),
]);

/**
 * A licence verification officer's decision (D23). The database re-checks the
 * officer's jurisdiction, forbids self-review, and writes the audit log.
 */
export async function reviewLicence(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("verification");
  const parsed = reviewSchema.safeParse({
    decision: field(formData, "decision"),
    licenceId: field(formData, "licenceId"),
    method: field(formData, "method"),
    evidence: field(formData, "evidence"),
    attest: field(formData, "attest"),
    reason: field(formData, "reason"),
  });
  if (!parsed.success) {
    return {
      error:
        field(formData, "decision") === "rejected"
          ? "errors.rejection_reason_required"
          : "errors.verification_attestation_required",
    };
  }

  const supabase = await createClient();
  const d = parsed.data;
  const { error } = await supabase.rpc("review_doctor_licence", {
    p_licence_id: d.licenceId,
    p_decision: d.decision,
    p_method: d.decision === "verified" ? d.method : undefined,
    p_evidence_reference: d.decision === "verified" ? d.evidence : undefined,
    p_reason: d.decision === "rejected" ? d.reason : undefined,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/verification", "layout");
  return {
    success: d.decision === "verified" ? "verification.verified" : "verification.rejected",
  };
}
