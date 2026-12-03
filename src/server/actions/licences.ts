"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { errorKey } from "@/lib/errors";
import { requireViewer } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Licence submission, by the doctor or by an admin of one of the doctor's
 * hospitals (D23). Submitting never verifies anything: only a platform licence
 * verification officer can (actions/verification.ts).
 */
const licenceSchema = z
  .object({
    doctorId: z.guid(),
    authorityId: z.guid(),
    licenceNumber: z.string().trim().min(2).max(64),
    issuedOn: z.iso.date().optional(),
    expiresOn: z.iso.date(),
  })
  .refine((d) => !d.issuedOn || d.expiresOn > d.issuedOn, { path: ["expiresOn"] });

export type LicenceInput = {
  doctorId: string;
  authorityId: string;
  licenceNumber: string;
  issuedOn?: string;
  expiresOn: string;
};

async function requireSubmitter(doctorId: string) {
  const viewer = await requireViewer();
  // Coarse check; submit_doctor_licence() re-checks the exact relationship.
  const allowed =
    doctorId === viewer.userId
      ? viewer.workspaces.includes("doctor")
      : viewer.workspaces.includes("admin");
  if (!allowed) throw new Error("Not allowed to submit a licence for this doctor");
  return viewer;
}

/** Returns the new licence id so the browser can upload the document. */
export async function submitLicence(
  input: LicenceInput,
): Promise<{ ok: true; licenceId: string } | { ok: false; error: string }> {
  const parsed = licenceSchema.safeParse({ ...input, issuedOn: input.issuedOn || undefined });
  if (!parsed.success) return { ok: false, error: "errors.invalid_licence" };
  await requireSubmitter(parsed.data.doctorId);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("submit_doctor_licence", {
    p_doctor_id: parsed.data.doctorId,
    p_authority_id: parsed.data.authorityId,
    p_licence_number: parsed.data.licenceNumber,
    p_expires_on: parsed.data.expiresOn,
    p_issued_on: parsed.data.issuedOn,
  });
  if (error || !data) return { ok: false, error: errorKey(error) };
  revalidatePath("/doctor", "layout");
  revalidatePath("/admin", "layout");
  return { ok: true, licenceId: data };
}

/** Records the uploaded document's path (RLS + trigger: submitter, once, before review). */
export async function attachLicenceDocument(
  doctorId: string,
  licenceId: string,
  path: string,
): Promise<{ ok: boolean }> {
  if (
    !z.guid().safeParse(doctorId).success ||
    !z.guid().safeParse(licenceId).success ||
    !path.startsWith(`${doctorId}/${licenceId}/`)
  ) {
    return { ok: false };
  }
  await requireSubmitter(doctorId);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("doctor_licences")
    .update({ document_path: path })
    .eq("id", licenceId)
    .eq("doctor_id", doctorId)
    .select("id");
  revalidatePath("/doctor", "layout");
  revalidatePath("/admin", "layout");
  return { ok: !error && Boolean(data?.length) };
}
