"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireViewer, requireWorkspace } from "@/lib/auth/session";
import { errorKey } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/*
 * Phase 7a (D41, D43). Each action checks the workspace, validates input, and
 * calls a database function as the signed-in user. The functions re-check
 * every rule (who, where, how many, how long) and write the audit log.
 */

const id = z.guid();
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

// -----------------------------------------------------------------------------
// D41 emergency access
// -----------------------------------------------------------------------------
export async function openEmergencyChart(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({
      hospitalId: id,
      recordNumber: z.string().trim().min(3).max(20),
      justification: z.string().trim().min(20).max(2000),
    })
    .safeParse({
      hospitalId: field(formData, "hospitalId"),
      recordNumber: field(formData, "recordNumber"),
      justification: field(formData, "justification"),
    });
  if (!parsed.success) {
    const tooShort = parsed.error.issues.some((i) => i.path[0] === "justification");
    return { error: tooShort ? "errors.emergency_justification_required" : "errors.invalid_input" };
  }
  const supabase = await createClient();
  const { data: patientId, error } = await supabase.rpc("open_emergency_chart", {
    p_hospital_id: parsed.data.hospitalId,
    p_record_number: parsed.data.recordNumber,
    p_justification: parsed.data.justification,
  });
  if (error) return { error: errorKey(error) };
  // No patient: unknown number or not registered here (the same answer, audited).
  if (!patientId) return { error: "errors.patient_not_registered_here" };
  redirect(`/doctor/patients/${patientId}?hospital=${parsed.data.hospitalId}`);
}

export async function reviewEmergency(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("admin");
  const parsed = z
    .object({
      sessionId: id,
      outcome: z.enum(["justified", "unjustified", "needs_follow_up"]),
      notes: z.string().trim().max(4000).optional(),
    })
    .safeParse({
      sessionId: field(formData, "sessionId"),
      outcome: field(formData, "outcome"),
      notes: field(formData, "notes"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_emergency_access", {
    p_session_id: parsed.data.sessionId,
    p_outcome: parsed.data.outcome,
    p_notes: parsed.data.notes || undefined,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin", "layout");
  return { success: "emergency.reviewed" };
}

// -----------------------------------------------------------------------------
// D43 data-protection requests
// -----------------------------------------------------------------------------
const details = z.string().trim().min(10).max(2000);

export async function submitCorrectionRequest(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = z
    .object({ hospitalId: id, details })
    .safeParse({ hospitalId: field(formData, "hospitalId"), details: field(formData, "details") });
  if (!parsed.success) {
    const short = parsed.error.issues.some((i) => i.path[0] === "details");
    return { error: short ? "errors.data_request_details_required" : "errors.invalid_input" };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_data_request", {
    p_kind: "correction",
    p_details: parsed.data.details,
    p_hospital_id: parsed.data.hospitalId,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/patient/privacy");
  return { success: "privacy.correctionSent" };
}

export async function submitRightsRequest(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = z
    .object({ kind: z.enum(["erasure", "objection"]), details })
    .safeParse({ kind: field(formData, "kind"), details: field(formData, "details") });
  if (!parsed.success) {
    const short = parsed.error.issues.some((i) => i.path[0] === "details");
    return { error: short ? "errors.data_request_details_required" : "errors.invalid_input" };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_data_request", {
    p_kind: parsed.data.kind,
    p_details: parsed.data.details,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/patient/privacy");
  return { success: "privacy.rightsSent" };
}

/** Doctors answer corrections; platform administrators answer erasure and objection. */
export async function answerDataRequest(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireViewer();
  const parsed = z
    .object({
      requestId: id,
      status: z.enum(["completed", "declined"]),
      response: z.string().trim().min(1).max(4000),
    })
    .safeParse({
      requestId: field(formData, "requestId"),
      status: field(formData, "status"),
      response: field(formData, "response"),
    });
  if (!parsed.success) return { error: "errors.data_request_response_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("answer_data_request", {
    p_request_id: parsed.data.requestId,
    p_status: parsed.data.status,
    p_response: parsed.data.response,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/doctor/requests");
  revalidatePath("/admin/data-requests");
  // D55: refusing erasure or objection only proposes it; it stays open.
  const { data: after } = await supabase
    .from("data_subject_requests")
    .select("status")
    .eq("id", parsed.data.requestId)
    .maybeSingle();
  return {
    success: after?.status === "open" ? "dataRequests.refusalSent" : "dataRequests.answered",
  };
}

/** D55: a second platform administrator confirms a proposed refusal. */
export async function confirmDataRequestRefusal(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("admin");
  const requestId = id.safeParse(field(formData, "requestId"));
  if (!requestId.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_data_request_refusal", {
    p_request_id: requestId.data,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/data-requests");
  return { success: "dataRequests.refusalConfirmed" };
}

/** D54: an administrator records that they have looked into an alert. */
export async function acknowledgeSecurityAlert(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("admin");
  const parsed = z
    .object({ alertId: id, note: z.string().trim().max(500).optional() })
    .safeParse({ alertId: field(formData, "alertId"), note: field(formData, "note") });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("acknowledge_security_alert", {
    p_alert_id: parsed.data.alertId,
    p_note: parsed.data.note || undefined,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/security");
  return { success: "security.acknowledged" };
}

/** D68: a platform admin anchors the audit log and sends the weekly report now. */
export async function sendOperatorReportsNow(): Promise<ActionState> {
  await requireWorkspace("admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("send_operator_reports_now");
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/security");
  return { success: "security.reportQueued" };
}
