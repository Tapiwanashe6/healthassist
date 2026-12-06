import "server-only";
import { requireWorkspace } from "@/lib/auth/session";
import { loadClinicalRecord, type ClinicalRecord } from "@/lib/clinical";
import { createClient } from "@/lib/supabase/server";

/** The signed-in patient's own record (RLS: a patient reads only their own). */
export async function loadMyRecord(): Promise<{
  patientId: string;
  record: ClinicalRecord;
} | null> {
  const viewer = await requireWorkspace("patient");
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("patient_profiles")
    .select("id")
    .eq("user_id", viewer.userId)
    .maybeSingle();
  if (!profile) return null;
  return {
    patientId: profile.id,
    record: await loadClinicalRecord(supabase, profile.id, { audience: "patient" }),
  };
}
