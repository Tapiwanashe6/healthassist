"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { startIdleClock } from "@/lib/auth/activity-cookie";
import { getViewer, requireViewer, requireWorkspace } from "@/lib/auth/session";
import { errorKey } from "@/lib/errors";
import { removeFactorsAfterReset } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/*
 * D51: two-step sign-in with an authenticator app (TOTP). Supabase Auth
 * holds the factor and issues the `aal2` session; the database checks that
 * session for every staff read and write.
 */

const code = z
  .string()
  .transform((v) => v.replace(/\s/g, ""))
  .pipe(z.string().regex(/^\d{6}$/));

async function signedIn() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  return viewer;
}

export type EnrolState = ActionState & { factorId?: string; qrCode?: string; secret?: string };

/** Step 1: a new authenticator secret (stale unfinished ones are removed). */
export async function startEnrolment(): Promise<EnrolState> {
  const viewer = await signedIn();
  if (viewer.mfa.enrolled) return { error: "errors.mfa_already_enrolled" };
  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}`,
  });
  if (error || !data) return { error: "errors.generic" };
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Step 2: the first code proves the app is set up; the session becomes aal2. */
export async function verifyEnrolment(prev: EnrolState, formData: FormData): Promise<EnrolState> {
  const viewer = await signedIn();
  const factorId = z.guid().safeParse(formData.get("factorId"));
  const parsed = code.safeParse(formData.get("code"));
  if (!factorId.success) return { error: "errors.invalid_input" };
  if (!parsed.success) return { ...prev, error: "errors.mfa_invalid_code" };
  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: factorId.data,
    code: parsed.data,
  });
  if (error) return { ...prev, error: "errors.mfa_invalid_code" };
  await startIdleClock(viewer.userId);
  redirect("/mfa?step=codes");
}

/** At sign-in: the code from the authenticator app. */
export async function verifyMfa(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await signedIn();
  const parsed = code.safeParse(formData.get("code"));
  if (!parsed.success) return { error: "errors.mfa_invalid_code" };
  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.totp.find((f) => f.status === "verified");
  if (!factor) redirect("/mfa");
  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: parsed.data,
  });
  if (error) return { error: "errors.mfa_invalid_code" };
  await startIdleClock(viewer.userId);
  redirect("/dashboard");
}

export type CodesState = ActionState & { codes?: string[] };

/** Ten one-time recovery codes, shown once (D51). */
export async function createRecoveryCodes(): Promise<CodesState> {
  await requireViewer();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_mfa_recovery_codes");
  if (error || !data) return { error: errorKey(error) };
  return { codes: data };
}

/** Lost the authenticator: a recovery code removes it; the user then enrols again. */
export async function redeemRecoveryCode(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const viewer = await signedIn();
  const value = z.string().trim().min(10).max(20).safeParse(formData.get("code"));
  if (!value.success) return { error: "errors.mfa_invalid_recovery_code" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("redeem_mfa_recovery_code", { p_code: value.data });
  if (error) return { error: errorKey(error) };
  if (!data) return { error: "errors.mfa_invalid_recovery_code" };
  await removeFactorsAfterReset(viewer.userId);
  redirect("/mfa?recovered=1");
}

/** An administrator resets a colleague's lost authenticator (audited, with a reason). */
export async function resetStaffMfa(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireWorkspace("admin");
  const parsed = z
    .object({ userId: z.guid(), reason: z.string().trim().min(10).max(500) })
    .safeParse({ userId: formData.get("userId"), reason: formData.get("reason") });
  if (!parsed.success) return { error: "errors.mfa_reset_reason_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reset_staff_mfa", {
    p_user_id: parsed.data.userId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  await removeFactorsAfterReset(parsed.data.userId);
  revalidatePath("/admin/doctors");
  return { success: "security.mfaResetDone" };
}

/** Patients may turn two-step sign-in off again; staff may not. */
export async function turnOffMfa(): Promise<void> {
  const viewer = await requireViewer();
  if (viewer.mfa.required) redirect("/mfa");
  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.totp ?? []) await supabase.auth.mfa.unenroll({ factorId: f.id });
  revalidatePath("/patient/privacy");
  redirect("/patient/privacy?mfa=off");
}
