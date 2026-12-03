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

export async function saveDoctorProfile(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const viewer = await requireWorkspace("doctor");
  const specialty = z
    .string()
    .trim()
    .max(120)
    .safeParse(field(formData, "specialty") ?? "");
  if (!specialty.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  // Not an upsert: ON CONFLICT DO UPDATE would also set user_id, which doctors
  // are (deliberately) not granted UPDATE on.
  const { data: existing } = await supabase
    .from("doctor_profiles")
    .select("user_id")
    .eq("user_id", viewer.userId)
    .maybeSingle();
  const value = specialty.data || null;
  const { error } = existing
    ? await supabase
        .from("doctor_profiles")
        .update({ specialty: value })
        .eq("user_id", viewer.userId)
    : await supabase.from("doctor_profiles").insert({ user_id: viewer.userId, specialty: value });
  if (error) return { error: errorKey(error) };
  revalidatePath("/doctor", "layout");
  return { success: "doctor.profileSaved" };
}

const licenceSchema = z
  .object({
    licenceNumber: z.string().trim().min(2).max(64),
    licensingBody: z.string().trim().min(2).max(200),
    issuedOn: z.iso.date().optional(),
    expiresOn: z.iso.date(),
  })
  .refine((d) => !d.issuedOn || d.expiresOn > d.issuedOn, { path: ["expiresOn"] });

/**
 * Submits a licence for verification. The status is always "pending" until a
 * hospital administrator reviews it; attaching a document changes nothing.
 * Returns the new licence id so the browser can upload the document.
 */
export async function submitLicence(input: {
  licenceNumber: string;
  licensingBody: string;
  issuedOn?: string;
  expiresOn: string;
}): Promise<{ ok: true; licenceId: string } | { ok: false; error: string }> {
  const viewer = await requireWorkspace("doctor");
  const parsed = licenceSchema.safeParse({ ...input, issuedOn: input.issuedOn || undefined });
  if (!parsed.success) return { ok: false, error: "errors.invalid_licence" };

  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("doctor_profiles")
    .select("user_id")
    .eq("user_id", viewer.userId)
    .maybeSingle();
  if (!profile) return { ok: false, error: "errors.profile_required" };

  const { data, error } = await supabase
    .from("doctor_licences")
    .insert({
      doctor_id: viewer.userId,
      licence_number: parsed.data.licenceNumber,
      licensing_body: parsed.data.licensingBody,
      jurisdiction_code: viewer.jurisdictionCode,
      issued_on: parsed.data.issuedOn ?? null,
      expires_on: parsed.data.expiresOn,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: errorKey(error) };
  revalidatePath("/doctor", "layout");
  return { ok: true, licenceId: data.id };
}

/** Records the uploaded document's path (RLS + trigger: own licence, once, before review). */
export async function attachLicenceDocument(
  licenceId: string,
  path: string,
): Promise<{ ok: boolean }> {
  const viewer = await requireWorkspace("doctor");
  if (
    !z.guid().safeParse(licenceId).success ||
    !path.startsWith(`${viewer.userId}/${licenceId}/`)
  ) {
    return { ok: false };
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from("doctor_licences")
    .update({ document_path: path })
    .eq("id", licenceId);
  revalidatePath("/doctor", "layout");
  return { ok: !error };
}
