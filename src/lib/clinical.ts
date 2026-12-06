import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/types/database";
import { groupEncounters, type EncounterWithItems } from "./clinical-record";

/*
 * Reads a patient's clinician-verified record (Phase 5) as the signed-in user.
 * RLS decides what is returned: the patient sees every signed record; a doctor
 * sees what their chart session and the patient's consents allow, plus their
 * own drafts. Nothing here widens access.
 */

type UserClient = Awaited<ReturnType<typeof createClient>>;
export type { EncounterWithItems };
type Allergy = Tables<"allergies">;

export type ClinicalRecord = {
  /** Current signed versions, newest first. */
  visits: EncounterWithItems[];
  /** The caller's own drafts (doctors only; RLS hides others'). */
  drafts: EncounterWithItems[];
  allergies: (Allergy & { hospitalName: string })[];
};

export async function loadClinicalRecord(
  supabase: UserClient,
  patientId: string,
): Promise<ClinicalRecord> {
  const [encounters, diagnoses, prescriptions, allergies] = await Promise.all([
    supabase.from("encounters").select("*").eq("patient_id", patientId).neq("status", "discarded"),
    supabase.from("diagnoses").select("*").eq("patient_id", patientId).order("created_at"),
    supabase.from("prescriptions").select("*").eq("patient_id", patientId).order("created_at"),
    supabase.from("allergies").select("*").eq("patient_id", patientId).order("created_at"),
  ]);
  if (encounters.error || diagnoses.error || prescriptions.error || allergies.error)
    throw new Error("Could not load the clinical record");

  const hospitalIds = [
    ...new Set([
      ...encounters.data.map((e) => e.hospital_id),
      ...allergies.data.map((a) => a.hospital_id),
    ]),
  ];
  const authorIds = [...new Set(encounters.data.map((e) => e.doctor_id))];
  const [{ data: hospitals }, { data: authors }] = await Promise.all([
    hospitalIds.length
      ? supabase.from("hospitals").select("id, name").in("id", hospitalIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    authorIds.length
      ? supabase.rpc("get_record_authors", { p_ids: authorIds })
      : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
  ]);
  const hospitalName = new Map((hospitals ?? []).map((h) => [h.id, h.name]));
  const authorName = new Map((authors ?? []).map((a) => [a.id, a.full_name]));

  const { visits, drafts } = groupEncounters(encounters.data, diagnoses.data, prescriptions.data, {
    hospitalName,
    authorName,
  });

  return {
    visits,
    drafts,
    allergies: allergies.data.map((a) => ({
      ...a,
      hospitalName: hospitalName.get(a.hospital_id) ?? "—",
    })),
  };
}
