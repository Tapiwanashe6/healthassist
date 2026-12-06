"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth/session";
import { errorKey } from "@/lib/errors";
import { applyReportEdits, parseReport } from "@/lib/pre-consultation";
import { aiWriteErrorCode } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";
import { aiConfig } from "@/server/ai/config";
import {
  AiBudgetError,
  AiUnavailableError,
  generateReport,
  respondToPatient,
} from "@/server/ai/service";
import type { ActionState } from "./types";

/*
 * AI pre-consultation (Phase 4, ARCHITECTURE §8). Patient actions run as the
 * signed-in patient: the database functions check ownership, consent, status
 * and limits. Only what the AI produces is written with the service role,
 * after those checks (src/server/ai/service.ts).
 */

const id = z.guid();
const str = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : null;
};
const chatPath = (pcId: string) => `/patient/pre-consultations/${pcId}`;

/** Maps AI and database failures to message keys; never raw error text. */
function aiErrorKey(e: unknown): string {
  if (e instanceof AiBudgetError) return "errors.ai_daily_limit";
  if (e instanceof AiUnavailableError) return "errors.ai_unavailable";
  const code = aiWriteErrorCode(e) ?? (e instanceof Error ? e.message : null);
  const key = errorKey({ message: code ?? undefined });
  return key === "errors.generic" ? "errors.ai_unavailable" : key;
}

function preferredLocale(viewerLocale: string): "en" | "rw" {
  // D28: Kinyarwanda only where explicitly enabled (never in production).
  return viewerLocale === "rw" && aiConfig().kinyarwanda ? "rw" : "en";
}

// -----------------------------------------------------------------------------
// Consent and starting
// -----------------------------------------------------------------------------
export async function acceptAiAndStart(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const viewer = await requireWorkspace("patient");
  const parsed = z.object({ appointmentId: id, understood: z.literal("on") }).safeParse({
    appointmentId: str(formData, "appointmentId"),
    understood: str(formData, "understood"),
  });
  if (!parsed.success) return { error: "errors.ai_understanding_required" };

  const supabase = await createClient();
  const { error: aError } = await supabase.rpc("accept_ai_processing");
  if (aError) return { error: errorKey(aError) };
  const { data: pcId, error } = await supabase.rpc("start_pre_consultation", {
    p_appointment_id: parsed.data.appointmentId,
    p_locale: preferredLocale(viewer.locale),
  });
  if (error || !pcId) return { error: errorKey(error) };
  revalidatePath("/patient", "layout");
  redirect(chatPath(pcId));
}

export async function startPreConsultation(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const viewer = await requireWorkspace("patient");
  const appointmentId = id.safeParse(str(formData, "appointmentId"));
  if (!appointmentId.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { data: pcId, error } = await supabase.rpc("start_pre_consultation", {
    p_appointment_id: appointmentId.data,
    p_locale: preferredLocale(viewer.locale),
  });
  if (error?.message === "ai_consent_required")
    redirect(`/patient/pre-consultations/start?appointment=${appointmentId.data}`);
  if (error || !pcId) return { error: errorKey(error) };
  revalidatePath("/patient", "layout");
  redirect(chatPath(pcId));
}

export async function withdrawAiProcessing(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  if (str(formData, "confirm") !== "on")
    return { error: "errors.ai_withdraw_confirmation_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_ai_processing");
  if (error) return { error: errorKey(error) };
  revalidatePath("/patient", "layout");
  redirect("/patient/appointments?done=ai_withdrawn");
}

// -----------------------------------------------------------------------------
// Chat
// -----------------------------------------------------------------------------
export async function sendPreConsultationMessage(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = z
    .object({ preConsultationId: id, content: z.string().trim().min(1).max(2000) })
    .safeParse({
      preConsultationId: str(formData, "preConsultationId"),
      content: str(formData, "content"),
    });
  if (!parsed.success) return { error: "errors.invalid_message" };
  const { preConsultationId, content } = parsed.data;

  const supabase = await createClient();
  // Ownership, consent, status and limits (D30) are checked here, as the patient.
  const { error } = await supabase.rpc("append_patient_message", {
    p_pre_consultation_id: preConsultationId,
    p_content: content,
  });
  if (error) return { error: errorKey(error) };

  try {
    await respondToPatient(supabase, preConsultationId);
  } catch (e) {
    // The patient's message is saved; the page offers "Try again".
    revalidatePath(chatPath(preConsultationId));
    return { error: aiErrorKey(e), value: "saved" };
  }
  revalidatePath(chatPath(preConsultationId));
  return { success: "preConsultation.sent" };
}

export async function retryPreConsultationReply(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const pcId = id.safeParse(str(formData, "preConsultationId"));
  if (!pcId.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  try {
    await respondToPatient(supabase, pcId.data);
  } catch (e) {
    return { error: aiErrorKey(e) };
  }
  revalidatePath(chatPath(pcId.data));
  return {};
}

// -----------------------------------------------------------------------------
// Report
// -----------------------------------------------------------------------------
export async function generatePreConsultationReport(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const pcId = id.safeParse(str(formData, "preConsultationId"));
  if (!pcId.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  try {
    await generateReport(supabase, pcId.data);
  } catch (e) {
    return { error: aiErrorKey(e) };
  }
  revalidatePath("/patient", "layout");
  redirect(`${chatPath(pcId.data)}/report`);
}

export async function savePreConsultationReport(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const pcId = id.safeParse(str(formData, "preConsultationId"));
  if (!pcId.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  // RLS: only the patient's own reports are readable.
  const { data: latest, error: rError } = await supabase
    .from("pre_consultation_reports")
    .select("content")
    .eq("pre_consultation_id", pcId.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (rError) return { error: "errors.generic" };
  const current = latest ? parseReport(latest.content) : null;
  if (!current) return { error: "errors.report_not_ready" };

  const edited = applyReportEdits(current, (name) => str(formData, name));
  if (!edited) return { error: "errors.invalid_report" };

  const { error } = await supabase.rpc("save_report_edit", {
    p_pre_consultation_id: pcId.data,
    p_content: edited as unknown as Json,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(`${chatPath(pcId.data)}/report`);
  redirect(`${chatPath(pcId.data)}/report?done=saved`);
}

export async function sharePreConsultationReport(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = z
    .object({ preConsultationId: id, policyId: id, understood: z.literal("on") })
    .safeParse({
      preConsultationId: str(formData, "preConsultationId"),
      policyId: str(formData, "policyId"),
      understood: str(formData, "understood"),
    });
  if (!parsed.success) return { error: "errors.consent_understanding_required" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("share_pre_consultation_report", {
    p_pre_consultation_id: parsed.data.preConsultationId,
    p_policy_id: parsed.data.policyId,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/patient", "layout");
  redirect(`${chatPath(parsed.data.preConsultationId)}/report?done=shared`);
}

// -----------------------------------------------------------------------------
// Doctors
// -----------------------------------------------------------------------------
/**
 * Opens an audited chart session (care relationship + consent checked in the
 * database), then shows the shared report.
 */
export async function openSharedReport(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z.object({ preConsultationId: id, patientId: id, hospitalId: id }).safeParse({
    preConsultationId: str(formData, "preConsultationId"),
    patientId: str(formData, "patientId"),
    hospitalId: str(formData, "hospitalId"),
  });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("open_patient_chart", {
    p_patient_id: parsed.data.patientId,
    p_hospital_id: parsed.data.hospitalId,
    p_reason: "Pre-consultation summary for an upcoming appointment",
  });
  if (error) return { error: errorKey(error) };
  redirect(`/doctor/pre-consultations/${parsed.data.preConsultationId}`);
}
