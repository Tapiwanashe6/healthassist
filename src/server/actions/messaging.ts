"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth/session";
import { marksFromForm } from "@/lib/body-regions";
import { errorKey } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";
import { screenForRedFlags } from "@/server/ai/red-flags";
import type { ActionState } from "./types";

/*
 * Phase 7b (D46–D48). Each action checks the workspace, validates input and
 * calls a database function as the signed-in user; the functions re-check
 * the care relationship, limits and state, and audit.
 */

const id = z.guid();
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};
const body = z.string().trim().min(1).max(4000);

/**
 * D47: the Phase 4 red-flag screen runs on every patient message (both rule
 * sets: over-inclusive on purpose). A hit is still delivered, marked urgent,
 * and the thread shows urgent-care advice.
 */
function redFlag(text: string): string | undefined {
  return (screenForRedFlags(text, "en") ?? screenForRedFlags(text, "rw"))?.code;
}

export async function startConversation(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = z
    .object({ hospitalId: id, subject: z.string().trim().min(3).max(120), body })
    .safeParse({
      hospitalId: field(formData, "hospitalId"),
      subject: field(formData, "subject"),
      body: field(formData, "body"),
    });
  if (!parsed.success) {
    const subject = parsed.error.issues.some((i) => i.path[0] === "subject");
    return { error: subject ? "errors.message_subject_required" : "errors.message_length" };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("start_conversation", {
    p_hospital_id: parsed.data.hospitalId,
    p_subject: parsed.data.subject,
    p_body: parsed.data.body,
    p_red_flag: redFlag(parsed.data.body),
  });
  if (error || !data) return { error: errorKey(error) };
  redirect(`/patient/messages/${data}`);
}

export async function sendMessage(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const workspace = z.enum(["patient", "doctor"]).safeParse(field(formData, "workspace"));
  if (!workspace.success) return { error: "errors.invalid_input" };
  await requireWorkspace(workspace.data);
  const parsed = z.object({ conversationId: id, body }).safeParse({
    conversationId: field(formData, "conversationId"),
    body: field(formData, "body"),
  });
  if (!parsed.success) return { error: "errors.message_length" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("send_message", {
    p_conversation_id: parsed.data.conversationId,
    p_body: parsed.data.body,
    // Only patients' messages are screened; the database ignores it otherwise.
    p_red_flag: workspace.data === "patient" ? redFlag(parsed.data.body) : undefined,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(`/${workspace.data}/messages/${parsed.data.conversationId}`);
  return { success: "messages.sent" };
}

export async function closeConversation(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const parsed = z
    .object({ conversationId: id, note: z.string().trim().max(500).optional() })
    .safeParse({
      conversationId: field(formData, "conversationId"),
      note: field(formData, "note"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_conversation", {
    p_conversation_id: parsed.data.conversationId,
    p_note: parsed.data.note || undefined,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(`/doctor/messages/${parsed.data.conversationId}`);
  return { success: "messages.closed" };
}

// -----------------------------------------------------------------------------
// D48 body marks
// -----------------------------------------------------------------------------
export async function savePreConsultationBodyMarks(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const pcId = id.safeParse(field(formData, "preConsultationId"));
  const marks = marksFromForm(formData);
  if (!pcId.success || !marks) return { error: "errors.invalid_body_marks" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_pre_consultation_body_marks", {
    p_pre_consultation_id: pcId.data,
    p_marks: marks as unknown as Json,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(`/patient/pre-consultations/${pcId.data}`);
  return { success: "body.saved" };
}

export async function saveEncounterBodyMarks(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  const encounterId = id.safeParse(field(formData, "encounterId"));
  const marks = marksFromForm(formData);
  if (!encounterId.success || !marks) return { error: "errors.invalid_body_marks" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_encounter_body_marks", {
    p_encounter_id: encounterId.data,
    p_marks: marks as unknown as Json,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(`/doctor/encounters/${encounterId.data}`);
  return { success: "body.saved" };
}
