"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireViewer, requireWorkspace } from "@/lib/auth/session";
import { DOCUMENT_CATEGORIES, MAX_DOCUMENT_BYTES, detectDocumentType } from "@/lib/documents";
import { errorKey } from "@/lib/errors";
import { ScannerUnavailableError, scanDocument } from "@/lib/security/malware-scanner";
import { deleteQuarantinedFile, recordDocumentScan } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/*
 * The longitudinal record (Phase 6, D36–D40). Every action re-checks the
 * workspace, then calls a database function as the signed-in user; the
 * function re-checks the role, hospital, care relationship, open chart and
 * the patient's consents, and every change is audited in the database.
 */

const id = z.guid();
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .or(z.literal("").transform(() => undefined));
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

function revalidateRecord() {
  revalidatePath("/doctor", "layout");
  revalidatePath("/patient", "layout");
}

// -----------------------------------------------------------------------------
// Medications (D36)
// -----------------------------------------------------------------------------
const medicationFields = (formData: FormData) => ({
  medicine: field(formData, "medicine"),
  strength: field(formData, "strength"),
  route: field(formData, "route"),
  frequency: field(formData, "frequency"),
  instructions: field(formData, "instructions"),
  startedOn: field(formData, "startedOn"),
});
const medicationSchema = z.object({
  medicine: z.string().trim().min(2).max(200),
  strength: optional(100),
  route: optional(60),
  frequency: optional(100),
  instructions: optional(1000),
  startedOn: isoDate,
});

export async function addMedication(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = medicationSchema.extend({ patientId: id, hospitalId: id }).safeParse({
    ...medicationFields(formData),
    patientId: field(formData, "patientId"),
    hospitalId: field(formData, "hospitalId"),
  });
  if (!parsed.success) return { error: "errors.invalid_medication" };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_medication", {
    p_patient_id: d.patientId,
    p_hospital_id: d.hospitalId,
    p_medicine: d.medicine,
    p_strength: d.strength,
    p_route: d.route,
    p_frequency: d.frequency,
    p_instructions: d.instructions,
    p_started_on: d.startedOn,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: "record.medicationAdded" };
}

export async function addMyMedication(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = medicationSchema.safeParse(medicationFields(formData));
  if (!parsed.success) return { error: "errors.invalid_medication" };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_my_medication", {
    p_medicine: d.medicine,
    p_strength: d.strength,
    p_frequency: d.frequency,
    p_instructions: d.instructions,
    p_started_on: d.startedOn,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: "record.medicationAdded" };
}

/** Patients (their own entries) and doctors (with a hospital) both use this. */
export async function stopMedication(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const hospitalId = field(formData, "hospitalId") || undefined;
  await requireWorkspace(hospitalId ? "doctor" : "patient");
  const parsed = z
    .object({
      medicationId: id,
      kind: z.enum(["stopped", "entered_in_error"]),
      reason: z.string().trim().min(5).max(500),
      hospitalId: id.optional(),
    })
    .safeParse({
      medicationId: field(formData, "medicationId"),
      kind: field(formData, "kind") ?? "stopped",
      reason: field(formData, "reason"),
      hospitalId,
    });
  if (!parsed.success) return { error: "errors.change_reason_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("stop_medication", {
    p_medication_id: parsed.data.medicationId,
    p_kind: parsed.data.kind,
    p_reason: parsed.data.reason,
    p_hospital_id: parsed.data.hospitalId,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: "record.medicationChanged" };
}

// -----------------------------------------------------------------------------
// Investigations and results (D37)
// -----------------------------------------------------------------------------
export async function orderInvestigation(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({
      encounterId: id,
      kind: z.enum(["laboratory", "imaging", "other"]),
      name: z.string().trim().min(2).max(200),
      notes: optional(1000),
    })
    .safeParse({
      encounterId: field(formData, "encounterId"),
      kind: field(formData, "kind") ?? "laboratory",
      name: field(formData, "name"),
      notes: field(formData, "notes"),
    });
  if (!parsed.success) return { error: "errors.invalid_investigation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("order_investigation", {
    p_encounter_id: parsed.data.encounterId,
    p_kind: parsed.data.kind,
    p_name: parsed.data.name,
    p_clinical_notes: parsed.data.notes,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(`/doctor/encounters/${parsed.data.encounterId}`);
  return { success: "record.testOrdered" };
}

export async function recordResult(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({
      investigationId: id,
      resultText: z.string().trim().min(1).max(4000),
      interpretation: z.enum(["normal", "abnormal", "inconclusive"]),
      resultedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      supersedesId: id.optional(),
      correctionReason: optional(500),
      release: z.boolean(),
      comment: optional(2000),
    })
    .safeParse({
      investigationId: field(formData, "investigationId"),
      resultText: field(formData, "resultText"),
      interpretation: field(formData, "interpretation"),
      resultedOn: field(formData, "resultedOn"),
      supersedesId: field(formData, "supersedesId") || undefined,
      correctionReason: field(formData, "correctionReason"),
      release: field(formData, "release") === "on",
      comment: field(formData, "comment"),
    });
  if (!parsed.success) return { error: "errors.invalid_result" };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_investigation_result", {
    p_investigation_id: d.investigationId,
    p_result_text: d.resultText,
    p_interpretation: d.interpretation,
    p_resulted_on: d.resultedOn,
    p_supersedes_id: d.supersedesId,
    p_correction_reason: d.correctionReason,
    p_release: d.release,
    p_comment: d.comment,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: d.release ? "record.resultReleased" : "record.resultSaved" };
}

/** D37: the review releases the result to the patient (notified, audited). */
export async function reviewResult(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({ resultId: id, comment: optional(2000) })
    .safeParse({ resultId: field(formData, "resultId"), comment: field(formData, "comment") });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_investigation_result", {
    p_result_id: parsed.data.resultId,
    p_comment: parsed.data.comment,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: "record.resultReleased" };
}

// -----------------------------------------------------------------------------
// Documents (D38)
// -----------------------------------------------------------------------------
const BUCKET = "patient-documents";

async function upload(formData: FormData, as: "patient" | "doctor"): Promise<ActionState> {
  const parsed = z
    .object({
      title: z.string().trim().min(2).max(200),
      category: z.enum(DOCUMENT_CATEGORIES),
      patientId: id,
      hospitalId: as === "doctor" ? id : z.undefined(),
      encounterId: id.optional(),
    })
    .safeParse({
      title: field(formData, "title"),
      category: field(formData, "category"),
      patientId: field(formData, "patientId"),
      hospitalId: as === "doctor" ? field(formData, "hospitalId") : undefined,
      encounterId: field(formData, "encounterId") || undefined,
    });
  if (!parsed.success) return { error: "errors.invalid_document" };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "errors.invalid_document" };
  if (file.size > MAX_DOCUMENT_BYTES) return { error: "errors.document_too_large" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = detectDocumentType(bytes.subarray(0, 16));
  if (!mime) return { error: "errors.document_type_mismatch" };

  const d = parsed.data;
  const supabase = await createClient();
  const { data: registered, error } = await supabase.rpc("register_document", {
    p_patient_id: d.patientId,
    p_title: d.title,
    p_category: d.category,
    p_mime_type: mime,
    p_size_bytes: bytes.byteLength,
    p_hospital_id: d.hospitalId,
    p_encounter_id: d.encounterId,
  });
  const target = registered?.[0];
  if (error || !target) return { error: errorKey(error) };

  // Uploaded with the user's own session: storage RLS allows only the path
  // of the document just registered (D38).
  const { error: uError } = await supabase.storage
    .from(BUCKET)
    .upload(target.storage_path, bytes, { contentType: mime, upsert: false });
  if (uError) return { error: "errors.document_upload_failed" };

  // D53: scan the bytes just stored; only the server's result can make the
  // document available. Without a working scanner it stays pending, unseen.
  let result;
  try {
    result = await scanDocument(bytes);
  } catch (e) {
    if (e instanceof ScannerUnavailableError) return { error: "errors.document_scan_unavailable" };
    throw e;
  }
  const status = await recordDocumentScan({
    documentId: target.document_id,
    clean: result.clean,
    engine: result.engine,
    signature: result.signature,
  });
  revalidateRecord();
  if (status === "quarantined") {
    await deleteQuarantinedFile(target.storage_path);
    return { error: "errors.document_quarantined" };
  }
  return { success: "record.documentUploaded" };
}

export async function uploadMyDocument(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  return upload(formData, "patient");
}

export async function uploadPatientDocument(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  return upload(formData, "doctor");
}

/** Audited in the database, then a link valid for 60 seconds (D38). */
export async function openDocument(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireViewer();
  const documentId = id.safeParse(field(formData, "documentId"));
  if (!documentId.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { data: path, error } = await supabase.rpc("open_document", {
    p_document_id: documentId.data,
  });
  if (error || !path) return { error: errorKey(error) };
  const { data: signed, error: sError } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(path, 60);
  if (sError || !signed) return { error: "errors.document_not_found" };
  redirect(signed.signedUrl);
}

export async function withdrawMyDocument(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = z
    .object({ documentId: id, reason: optional(500), confirm: z.literal("on") })
    .safeParse({
      documentId: field(formData, "documentId"),
      reason: field(formData, "reason"),
      confirm: field(formData, "confirm"),
    });
  if (!parsed.success) return { error: "errors.withdraw_confirmation_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_my_document", {
    p_document_id: parsed.data.documentId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: "record.documentWithdrawn" };
}

// -----------------------------------------------------------------------------
// Treatment outcomes (D39) and allergy status
// -----------------------------------------------------------------------------
const outcomeSchema = z.object({
  encounterId: id,
  rating: z.enum(["better", "same", "worse", "resolved"]),
  note: optional(1000),
});

export async function reportOutcome(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = outcomeSchema.safeParse({
    encounterId: field(formData, "encounterId"),
    rating: field(formData, "rating"),
    note: field(formData, "note"),
  });
  if (!parsed.success) return { error: "errors.outcome_rating_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("report_treatment_outcome", {
    p_encounter_id: parsed.data.encounterId,
    p_rating: parsed.data.rating,
    p_note: parsed.data.note,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: "record.outcomeSaved" };
}

export async function recordClinicalOutcome(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = outcomeSchema.safeParse({
    encounterId: field(formData, "encounterId"),
    rating: field(formData, "rating"),
    note: field(formData, "note"),
  });
  if (!parsed.success) return { error: "errors.outcome_rating_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_clinical_outcome", {
    p_encounter_id: parsed.data.encounterId,
    p_rating: parsed.data.rating,
    p_note: parsed.data.note,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: "record.outcomeSaved" };
}

export async function changeAllergyStatus(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({
      allergyId: id,
      hospitalId: id,
      kind: z.enum(["resolved", "entered_in_error"]),
      reason: z.string().trim().min(5).max(500),
    })
    .safeParse({
      allergyId: field(formData, "allergyId"),
      hospitalId: field(formData, "hospitalId"),
      kind: field(formData, "kind"),
      reason: field(formData, "reason"),
    });
  if (!parsed.success) return { error: "errors.change_reason_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("change_allergy_status", {
    p_allergy_id: parsed.data.allergyId,
    p_hospital_id: parsed.data.hospitalId,
    p_kind: parsed.data.kind,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidateRecord();
  return { success: "record.allergyChanged" };
}
