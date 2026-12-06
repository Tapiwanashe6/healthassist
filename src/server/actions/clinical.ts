"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth/session";
import { errorKey } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/*
 * Doctor workspace (Phase 5, D31–D35). Every action re-checks the doctor
 * workspace, then calls a database function as the signed-in doctor. The
 * functions re-check the licence, the hospital, the care relationship and the
 * open chart session, and every change is audited in the database.
 */

const id = z.guid();
const text = (max: number) =>
  z
    .string()
    .max(max)
    .optional()
    .transform((v) => v?.trim() ?? "");
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};
const chartPath = (patientId: string, hospitalId: string) =>
  `/doctor/patients/${patientId}?hospital=${hospitalId}`;
const encounterPath = (encounterId: string) => `/doctor/encounters/${encounterId}`;

// -----------------------------------------------------------------------------
// Chart sessions
// -----------------------------------------------------------------------------
export async function openChart(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z.object({ patientId: id, hospitalId: id, reason: optional(500) }).safeParse({
    patientId: field(formData, "patientId"),
    hospitalId: field(formData, "hospitalId"),
    reason: field(formData, "reason"),
  });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("open_patient_chart", {
    p_patient_id: parsed.data.patientId,
    p_hospital_id: parsed.data.hospitalId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  redirect(chartPath(parsed.data.patientId, parsed.data.hospitalId));
}

export async function closeChart(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const sessionId = id.safeParse(field(formData, "sessionId"));
  if (!sessionId.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_patient_chart", { p_session_id: sessionId.data });
  if (error) return { error: errorKey(error) };
  redirect("/doctor/patients?done=closed");
}

// -----------------------------------------------------------------------------
// Visit records
// -----------------------------------------------------------------------------
export async function startEncounter(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({ patientId: id, hospitalId: id, appointmentId: id.optional() })
    .safeParse({
      patientId: field(formData, "patientId"),
      hospitalId: field(formData, "hospitalId"),
      appointmentId: field(formData, "appointmentId") || undefined,
    });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("start_encounter", {
    p_patient_id: parsed.data.patientId,
    p_hospital_id: parsed.data.hospitalId,
    p_appointment_id: parsed.data.appointmentId,
  });
  if (error || !data) return { error: errorKey(error) };
  redirect(encounterPath(data));
}

const draftSchema = z.object({
  encounterId: id,
  reasonForVisit: text(2000),
  history: text(8000),
  examination: text(8000),
  assessment: text(8000),
  plan: text(8000),
  followUp: text(1000),
  patientSummary: text(4000),
});

async function saveDraft(formData: FormData) {
  const parsed = draftSchema.safeParse({
    encounterId: field(formData, "encounterId"),
    reasonForVisit: field(formData, "reasonForVisit"),
    history: field(formData, "history"),
    examination: field(formData, "examination"),
    assessment: field(formData, "assessment"),
    plan: field(formData, "plan"),
    followUp: field(formData, "followUp"),
    patientSummary: field(formData, "patientSummary"),
  });
  if (!parsed.success) return { parsed: null, error: "errors.encounter_too_long" };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_encounter_draft", {
    p_encounter_id: d.encounterId,
    p_reason_for_visit: d.reasonForVisit,
    p_history: d.history,
    p_examination: d.examination,
    p_assessment: d.assessment,
    p_plan: d.plan,
    p_follow_up: d.followUp,
    p_patient_summary: d.patientSummary,
  });
  return { parsed: d, error: error ? errorKey(error) : null, supabase };
}

export async function saveEncounterDraft(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const { parsed, error } = await saveDraft(formData);
  if (error || !parsed) return { error: error ?? "errors.invalid_input" };
  revalidatePath(encounterPath(parsed.encounterId));
  return { success: "clinical.saved" };
}

/** Saves the latest text, then signs (D32). Requires an explicit confirmation. */
export async function signEncounter(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  if (field(formData, "confirmSign") !== "on")
    return { error: "errors.sign_confirmation_required" };
  const { parsed, error, supabase } = await saveDraft(formData);
  if (error || !parsed || !supabase) return { error: error ?? "errors.invalid_input" };
  const { error: sError } = await supabase.rpc("sign_encounter", {
    p_encounter_id: parsed.encounterId,
  });
  if (sError) return { error: errorKey(sError) };
  revalidatePath("/doctor", "layout");
  redirect(`${encounterPath(parsed.encounterId)}?done=signed`);
}

export async function discardEncounter(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({ encounterId: id, patientId: id, hospitalId: id, confirm: z.literal("on") })
    .safeParse({
      encounterId: field(formData, "encounterId"),
      patientId: field(formData, "patientId"),
      hospitalId: field(formData, "hospitalId"),
      confirm: field(formData, "confirm"),
    });
  if (!parsed.success) return { error: "errors.discard_confirmation_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("discard_encounter_draft", {
    p_encounter_id: parsed.data.encounterId,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/doctor", "layout");
  redirect(chartPath(parsed.data.patientId, parsed.data.hospitalId));
}

export async function amendEncounter(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({ encounterId: id, reason: z.string().trim().min(5).max(500) })
    .safeParse({ encounterId: field(formData, "encounterId"), reason: field(formData, "reason") });
  if (!parsed.success) return { error: "errors.amendment_reason_required" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("amend_encounter", {
    p_encounter_id: parsed.data.encounterId,
    p_reason: parsed.data.reason,
  });
  if (error || !data) return { error: errorKey(error) };
  redirect(encounterPath(data));
}

export async function markReportReviewed(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const encounterId = id.safeParse(field(formData, "encounterId"));
  if (!encounterId.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_pre_consultation_reviewed", {
    p_encounter_id: encounterId.data,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(encounterPath(encounterId.data));
  return { success: "clinical.reviewedSaved" };
}

// -----------------------------------------------------------------------------
// Diagnoses, prescriptions, allergies
// -----------------------------------------------------------------------------
export async function addDiagnosis(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({
      encounterId: id,
      description: z.string().trim().min(2).max(300),
      icd10Code: optional(12),
      status: z.enum(["provisional", "confirmed", "ruled_out"]),
      notes: optional(1000),
    })
    .safeParse({
      encounterId: field(formData, "encounterId"),
      description: field(formData, "description"),
      icd10Code: field(formData, "icd10Code"),
      status: field(formData, "status") ?? "provisional",
      notes: field(formData, "notes"),
    });
  if (!parsed.success) return { error: "errors.invalid_diagnosis" };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_diagnosis", {
    p_encounter_id: d.encounterId,
    p_description: d.description,
    p_icd10_code: d.icd10Code,
    p_status: d.status,
    p_notes: d.notes,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(encounterPath(d.encounterId));
  return { success: "clinical.diagnosisAdded" };
}

/**
 * D35: a possible allergy match is returned as `value` (the matching
 * allergies) so the form can ask the doctor to confirm and try again.
 */
export async function addPrescription(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({
      encounterId: id,
      medicine: z.string().trim().min(2).max(200),
      strength: optional(100),
      route: z.string().trim().min(2).max(60),
      frequency: z.string().trim().min(2).max(100),
      duration: optional(100),
      quantity: optional(60),
      instructions: optional(1000),
      acknowledged: z.boolean(),
    })
    .safeParse({
      encounterId: field(formData, "encounterId"),
      medicine: field(formData, "medicine"),
      strength: field(formData, "strength"),
      route: field(formData, "route"),
      frequency: field(formData, "frequency"),
      duration: field(formData, "duration"),
      quantity: field(formData, "quantity"),
      instructions: field(formData, "instructions"),
      acknowledged: field(formData, "allergyAcknowledged") === "on",
    });
  if (!parsed.success) return { error: "errors.invalid_prescription" };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_prescription", {
    p_encounter_id: d.encounterId,
    p_medicine: d.medicine,
    p_strength: d.strength,
    p_route: d.route,
    p_frequency: d.frequency,
    p_duration: d.duration,
    p_quantity: d.quantity,
    p_instructions: d.instructions,
    p_allergy_acknowledged: d.acknowledged,
  });
  if (error?.message === "allergy_conflict")
    return { error: "errors.allergy_conflict", value: error.details || "—" };
  if (error) return { error: errorKey(error) };
  revalidatePath(encounterPath(d.encounterId));
  return { success: "clinical.prescriptionAdded" };
}

export async function removeEncounterItem(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({
      encounterId: id,
      kind: z.enum(["diagnosis", "prescription", "investigation"]),
      itemId: id,
    })
    .safeParse({
      encounterId: field(formData, "encounterId"),
      kind: field(formData, "kind"),
      itemId: field(formData, "itemId"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_encounter_item", {
    p_encounter_id: parsed.data.encounterId,
    p_kind: parsed.data.kind,
    p_item_id: parsed.data.itemId,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(encounterPath(parsed.data.encounterId));
  return {};
}

export async function recordAllergy(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({
      patientId: id,
      hospitalId: id,
      substance: z.string().trim().min(2).max(200),
      reaction: optional(300),
      severity: z.enum(["mild", "moderate", "severe", "unknown"]),
      reportedAllergyId: id.optional(),
      encounterId: id.optional(),
    })
    .safeParse({
      patientId: field(formData, "patientId"),
      hospitalId: field(formData, "hospitalId"),
      substance: field(formData, "substance"),
      reaction: field(formData, "reaction"),
      severity: field(formData, "severity") ?? "unknown",
      reportedAllergyId: field(formData, "reportedAllergyId") || undefined,
      encounterId: field(formData, "encounterId") || undefined,
    });
  if (!parsed.success) return { error: "errors.invalid_allergy" };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_allergy", {
    p_patient_id: d.patientId,
    p_hospital_id: d.hospitalId,
    p_substance: d.substance,
    p_reaction: d.reaction,
    p_severity: d.severity,
    p_reported_allergy_id: d.reportedAllergyId,
    p_encounter_id: d.encounterId,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/doctor", "layout");
  return { success: "clinical.allergyRecorded" };
}
