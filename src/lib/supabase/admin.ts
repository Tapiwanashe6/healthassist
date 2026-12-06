import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";
import { getSupabaseSecretKey } from "@/lib/env.server";
import type { Database, Json } from "@/types/database";

/**
 * The ONLY uses of the secret (service-role) key (ARCHITECTURE §2, D19):
 *
 * 1. Sending invitation emails. Authorization and the audit record happen
 *    beforehand in create_staff_invitation(), as the signed-in admin.
 * 2. Recording what the AI produced in a pre-consultation (Phase 4): replies,
 *    urgent flags, report versions and usage. These database functions are
 *    not executable by signed-in users, so a patient cannot forge AI content.
 *    The caller has already checked, as the signed-in patient, that the
 *    pre-consultation is theirs (src/server/ai/service.ts).
 *
 * Nothing here reads patient data or bypasses RLS for reading.
 */
function adminClient() {
  return createClient<Database>(publicEnv.NEXT_PUBLIC_SUPABASE_URL, getSupabaseSecretKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Returns "sent" for a new account, or "existing_account" when the address
 * already has one (that person sees the invitation after signing in).
 */
export async function sendInvitationEmail(
  email: string,
  fullName: string,
): Promise<"sent" | "existing_account"> {
  const { error } = await adminClient().auth.admin.inviteUserByEmail(email, {
    data: { full_name: fullName },
  });
  if (!error) return "sent";
  if (error.code === "email_exists" || error.status === 422) return "existing_account";
  throw new Error("Invitation email could not be sent");
}

// -----------------------------------------------------------------------------
// AI writers (Phase 4)
// -----------------------------------------------------------------------------
export type AiUsage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
};

class AiWriteError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function fail(error: { message?: string } | null): never {
  throw new AiWriteError(error?.message ?? "ai_write_failed");
}

/** Today's total AI spend in micro-dollars (UTC day), for the budget cap (D30). */
export async function aiUsageTodayMicroUsd(): Promise<number> {
  const { data, error } = await adminClient().rpc("ai_usage_today_micro_usd");
  if (error) fail(error);
  return Number(data ?? 0);
}

export async function aiRecordTurn(args: {
  preConsultationId: string;
  patientMessageId: number;
  patientMessageEn: string | null;
  reply: string;
  replyEn: string | null;
  guardResult: "passed" | "replaced";
  intakeState: Json;
  promptVersion: string;
  usage: AiUsage;
}) {
  // Translations are null for English conversations (the generated types mark
  // every SQL argument as non-null; SQL accepts null here).
  const { error } = await adminClient().rpc("ai_record_turn", {
    p_pre_consultation_id: args.preConsultationId,
    p_patient_message_id: args.patientMessageId,
    p_patient_message_en: args.patientMessageEn as string,
    p_reply: args.reply,
    p_reply_en: args.replyEn as string,
    p_guard_result: args.guardResult,
    p_intake_state: args.intakeState,
    p_model: args.usage.model,
    p_prompt_version: args.promptVersion,
    p_input_tokens: args.usage.inputTokens,
    p_output_tokens: args.usage.outputTokens,
    p_cost_micro_usd: args.usage.costMicroUsd,
  });
  if (error) fail(error);
}

export async function aiRecordUrgent(args: {
  preConsultationId: string;
  source: "rule" | "model";
  code: string;
  detail: string;
  message: string;
  usage?: AiUsage;
}) {
  const { error } = await adminClient().rpc("ai_record_urgent", {
    p_pre_consultation_id: args.preConsultationId,
    p_source: args.source,
    p_code: args.code,
    p_detail: args.detail,
    p_message: args.message,
    p_model: args.usage?.model,
    p_input_tokens: args.usage?.inputTokens,
    p_output_tokens: args.usage?.outputTokens,
    p_cost_micro_usd: args.usage?.costMicroUsd,
  });
  if (error) fail(error);
}

export async function aiSaveReport(args: {
  preConsultationId: string;
  content: Json;
  usage: AiUsage;
}) {
  const { data, error } = await adminClient().rpc("ai_save_report", {
    p_pre_consultation_id: args.preConsultationId,
    p_content: args.content,
    p_model: args.usage.model,
    p_input_tokens: args.usage.inputTokens,
    p_output_tokens: args.usage.outputTokens,
    p_cost_micro_usd: args.usage.costMicroUsd,
  });
  if (error) fail(error);
  return data;
}

export function aiWriteErrorCode(e: unknown): string | null {
  return e instanceof AiWriteError ? e.code : null;
}
