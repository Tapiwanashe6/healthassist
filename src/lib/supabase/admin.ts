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
 * 3. Phase 8 security plumbing, each authorised first in the database or
 *    acting only on the caller's own verified identity:
 *    - the sign-in, sign-up and password-reset rate limiter (D55), which
 *      receives keyed hashes, never an email or IP address;
 *    - removing authenticator factors after a recovery code or an admin
 *      reset, only when consume_mfa_reset() finds the recorded grant (D51);
 *    - recording a document's malware-scan result and deleting a
 *      quarantined file (D53), after the upload action checked, as the
 *      signed-in user, that the document is theirs.
 *
 * 4. Phase 9 notification delivery (D56–D60):
 *    - the delivery worker claims and completes outbox rows; it receives a
 *      template key, an address and a language, never notification text;
 *    - starting phone verification for the signed-in user (requireViewer
 *      first), so the code goes to the phone, never back to the browser;
 *    - unsubscribing one category after the signed link has been checked.
 *
 * 5. Phase 10 FHIR read API (D61–D65), for hospital systems that have no
 *    Supabase session. The route has already verified a short-lived access
 *    token issued after a signed client assertion; every read then goes
 *    through fhir_search / fhir_everything / fhir_document_for_download,
 *    which re-check that the client is active and in scope and filter rows
 *    with private.system_can_view (the hospital's own records plus consented
 *    ones, never emergency access), and audit each call.
 *
 * 6. Phase 11 operations (D68–D70): sending audit anchors and the weekly
 *    report (counts and hashes only); per-address limits on public endpoints
 *    (keyed hashes); the deployment status for the health check.
 *
 * Apart from (5), which reads only what that rule allows, nothing here reads
 * patient data or bypasses RLS for reading.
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

// -----------------------------------------------------------------------------
// Phase 8 (D51, D53, D55)
// -----------------------------------------------------------------------------
export type AuthAction = "sign_in" | "sign_up" | "password_reset";

/** True if the action may go ahead. Fails open only if the limiter errors. */
export async function checkAuthRateLimit(
  action: AuthAction,
  emailHash: string,
  ipHash: string,
): Promise<boolean> {
  const { data, error } = await adminClient().rpc("check_auth_rate_limit", {
    p_action: action,
    p_email_hash: emailHash,
    p_ip_hash: ipHash,
  });
  if (error) throw new Error("Rate limiter unavailable");
  return data === true;
}

export async function recordSignInFailure(emailHash: string, ipHash: string) {
  await adminClient().rpc("record_sign_in_failure", {
    p_email_hash: emailHash,
    p_ip_hash: ipHash,
  });
}

/**
 * Removes a user's authenticator factors, only if the database holds a fresh,
 * unused reset grant for them (a recovery code or an admin reset). Returns
 * false when there was no grant.
 */
export async function removeFactorsAfterReset(userId: string): Promise<boolean> {
  const admin = adminClient();
  const { data: granted, error } = await admin.rpc("consume_mfa_reset", { p_user_id: userId });
  if (error) throw new Error("Could not check the reset");
  if (!granted) return false;
  const { data, error: listError } = await admin.auth.admin.mfa.listFactors({ userId });
  if (listError) throw new Error("Could not list factors");
  for (const f of data.factors) {
    const { error: delError } = await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId });
    if (delError) throw new Error("Could not remove a factor");
  }
  return true;
}

export async function recordDocumentScan(args: {
  documentId: string;
  clean: boolean;
  engine: string;
  signature?: string;
}): Promise<"available" | "quarantined"> {
  const { data, error } = await adminClient().rpc("record_document_scan", {
    p_document_id: args.documentId,
    p_clean: args.clean,
    p_engine: args.engine,
    p_signature: args.signature,
  });
  if (error || !data) throw new Error("Could not record the scan");
  return data as "available" | "quarantined";
}

/** Deletes a quarantined file's bytes; the row and its audit trail stay. */
export async function deleteQuarantinedFile(storagePath: string) {
  await adminClient().storage.from("patient-documents").remove([storagePath]);
}

// -----------------------------------------------------------------------------
// Phase 9 (D56–D60)
// -----------------------------------------------------------------------------
export type ClaimedDelivery = {
  id: string;
  user_id: string;
  channel: "email" | "sms";
  category: Database["public"]["Enums"]["notification_category"];
  template: string;
  item_count: number;
  locale: string;
  email: string | null;
  phone: string | null;
};

export async function claimDeliveries(limit: number): Promise<ClaimedDelivery[]> {
  const { data, error } = await adminClient().rpc("claim_notification_deliveries", {
    p_limit: limit,
  });
  if (error) throw new Error("Could not claim deliveries");
  return (data ?? []) as ClaimedDelivery[];
}

export type DeliveryOutcome = "sent" | "retry" | "failed" | "skipped" | "bounced";

export async function completeDelivery(id: string, outcome: DeliveryOutcome, errorCode?: string) {
  const { error } = await adminClient().rpc("complete_notification_delivery", {
    p_id: id,
    p_outcome: outcome,
    p_error: errorCode,
  });
  if (error) throw new Error("Could not complete a delivery");
}

/** Returns the code to send, or an error key (invalid_phone, rate_limited). */
export async function beginPhoneVerification(
  userId: string,
  phone: string,
): Promise<{ code: string } | { error: string }> {
  const { data, error } = await adminClient().rpc("begin_phone_verification", {
    p_user_id: userId,
    p_phone: phone,
  });
  if (error) return { error: error.message };
  return { code: data as string };
}

export async function unsubscribeCategory(
  userId: string,
  category: Database["public"]["Enums"]["notification_category"],
  channel: "email" | "sms",
) {
  const { error } = await adminClient().rpc("unsubscribe_notification", {
    p_user_id: userId,
    p_category: category,
    p_channel: channel,
  });
  if (error) throw new Error("Could not unsubscribe");
}

// -----------------------------------------------------------------------------
// Phase 10 (D61–D65): FHIR for registered hospital systems
// -----------------------------------------------------------------------------
export type FhirClientAuth = {
  status: Database["public"]["Enums"]["fhir_client_status"];
  hospital_id: string;
  jwks: Json;
  resource_types: string[];
  hospital_active: boolean;
};

export async function fhirClientForAuth(clientId: string): Promise<FhirClientAuth | null> {
  const { data, error } = await adminClient().rpc("fhir_client_for_auth", {
    p_client_id: clientId,
  });
  if (error) throw new Error("Could not load the client");
  return (data?.[0] as FhirClientAuth | undefined) ?? null;
}

/** "ok", or the refusal (assertion_replayed, rate_limited, fhir_client_inactive…). */
export async function recordFhirAssertion(
  clientId: string,
  jti: string,
  expiresAt: Date,
): Promise<string> {
  const { error } = await adminClient().rpc("record_fhir_assertion", {
    p_client_id: clientId,
    p_jti: jti,
    p_expires_at: expiresAt.toISOString(),
  });
  return error ? (error.message ?? "invalid_assertion") : "ok";
}

export class FhirDbError extends Error {}

export async function fhirSearch(args: {
  clientId: string;
  type: string;
  id?: string;
  patientId?: string;
  identifier?: string;
  since?: string;
  limit: number;
  offset: number;
}): Promise<unknown[]> {
  const { data, error } = await adminClient().rpc("fhir_search", {
    p_client_id: args.clientId,
    p_type: args.type,
    p_id: args.id,
    p_patient_id: args.patientId,
    p_identifier: args.identifier,
    p_since: args.since,
    p_limit: args.limit,
    p_offset: args.offset,
  });
  if (error) throw new FhirDbError(error.message);
  return (data as unknown[]) ?? [];
}

export async function fhirEverything(clientId: string, patientId: string): Promise<unknown[]> {
  const { data, error } = await adminClient().rpc("fhir_everything", {
    p_client_id: clientId,
    p_patient_id: patientId,
  });
  if (error) throw new FhirDbError(error.message);
  return (data as unknown[]) ?? [];
}

/** The file of a document the client may read, or null. */
export async function fhirDocumentFile(
  clientId: string,
  documentId: string,
): Promise<{ bytes: ArrayBuffer; mimeType: string } | null> {
  const admin = adminClient();
  const { data, error } = await admin.rpc("fhir_document_for_download", {
    p_client_id: clientId,
    p_document_id: documentId,
  });
  if (error) throw new FhirDbError(error.message);
  const row = data?.[0];
  if (!row) return null;
  const file = await admin.storage.from("patient-documents").download(row.storage_path);
  if (file.error || !file.data) return null;
  return { bytes: await file.data.arrayBuffer(), mimeType: row.mime_type };
}

// -----------------------------------------------------------------------------
// Phase 11 (D68–D70): operator reports, public rate limits, deployment status
// -----------------------------------------------------------------------------
export type ClaimedReport = {
  id: string;
  kind: "audit_anchor" | "weekly";
  body: Record<string, unknown>;
  admin_emails: string[];
};

export async function claimOperatorReports(limit: number): Promise<ClaimedReport[]> {
  const { data, error } = await adminClient().rpc("claim_operator_reports", { p_limit: limit });
  if (error) throw new Error("Could not claim reports");
  return (data ?? []) as ClaimedReport[];
}

export async function completeOperatorReport(id: string, sent: boolean) {
  const { error } = await adminClient().rpc("complete_operator_report", {
    p_id: id,
    p_sent: sent,
  });
  if (error) throw new Error("Could not complete a report");
}

export type PublicBucket = "fhir_token_ip" | "unsubscribe_ip" | "worker_refused_ip";

/** False when the address is over its limit. Fails open if the limiter errors. */
export async function takePublicRateLimit(bucket: PublicBucket, ipHash: string): Promise<boolean> {
  const { data, error } = await adminClient().rpc("take_public_rate_limit", {
    p_bucket: bucket,
    p_ip_hash: ipHash,
  });
  return error ? true : data !== false;
}

export async function deploymentStatus(): Promise<{
  schemaVersion: string | null;
  seedAccountsPresent: boolean;
} | null> {
  const { data, error } = await adminClient().rpc("deployment_status");
  if (error || !data?.[0]) return null;
  return {
    schemaVersion: data[0].schema_version ?? null,
    seedAccountsPresent: data[0].seed_accounts_present === true,
  };
}
