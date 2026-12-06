import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/types/database";
import {
  buildTimeline,
  groupEncounters,
  groupInvestigations,
  splitMedications,
  type AllergyStatusChange,
  type EncounterWithItems,
  type InvestigationEntry,
  type MedicationEntry,
  type PatientDocument,
  type TimelineEntry,
  type TreatmentOutcome,
} from "./clinical-record";

/*
 * Reads a patient's record (Phases 5 and 6) as the signed-in user. RLS
 * decides what is returned: the patient sees every signed record (results
 * only once reviewed, D37); a doctor sees what their chart session and the
 * patient's consents allow, plus their own drafts. Nothing here widens
 * access, and nothing reveals records the viewer can't see (D40).
 */

type UserClient = Awaited<ReturnType<typeof createClient>>;
export type { EncounterWithItems, InvestigationEntry, MedicationEntry, TimelineEntry };
type Allergy = Tables<"allergies">;

export type AllergyEntry = Allergy & { hospitalName: string; change: AllergyStatusChange | null };
export type DocumentEntry = PatientDocument & { hospitalName: string | null };
export type OutcomeEntry = TreatmentOutcome & { hospitalName: string };

export type ClinicalRecord = {
  /** Current signed versions, newest first. */
  visits: EncounterWithItems[];
  /** The caller's own drafts (doctors only; RLS hides others'). */
  drafts: EncounterWithItems[];
  /** Allergies still in force, and those resolved or entered in error. */
  allergies: AllergyEntry[];
  pastAllergies: AllergyEntry[];
  medications: { current: MedicationEntry[]; past: MedicationEntry[] };
  investigations: InvestigationEntry[];
  documents: DocumentEntry[];
  outcomes: OutcomeEntry[];
  timeline: TimelineEntry[];
};

type Options = {
  audience: "patient" | "doctor";
  /** Doctors: the hospital whose chart is open (shared summaries are for it). */
  hospitalId?: string;
};

export async function loadClinicalRecord(
  supabase: UserClient,
  patientId: string,
  options: Options = { audience: "patient" },
): Promise<ClinicalRecord> {
  const [
    encounters,
    diagnoses,
    prescriptions,
    allergies,
    allergyChanges,
    medications,
    medicationChanges,
    investigations,
    results,
    reviews,
    documents,
    outcomes,
  ] = await Promise.all([
    supabase.from("encounters").select("*").eq("patient_id", patientId).neq("status", "discarded"),
    supabase.from("diagnoses").select("*").eq("patient_id", patientId).order("created_at"),
    supabase.from("prescriptions").select("*").eq("patient_id", patientId).order("created_at"),
    supabase.from("allergies").select("*").eq("patient_id", patientId).order("created_at"),
    supabase.from("allergy_status_changes").select("*").eq("patient_id", patientId),
    supabase.from("medications").select("*").eq("patient_id", patientId),
    supabase.from("medication_changes").select("*").eq("patient_id", patientId),
    supabase.from("investigations").select("*").eq("patient_id", patientId),
    supabase.from("investigation_results").select("*").eq("patient_id", patientId),
    supabase.from("result_reviews").select("*").eq("patient_id", patientId),
    supabase
      .from("documents")
      .select("*")
      .eq("patient_id", patientId)
      .neq("status", "pending")
      .order("created_at", { ascending: false }),
    supabase.from("treatment_outcomes").select("*").eq("patient_id", patientId).order("created_at"),
  ]);
  if (
    encounters.error ||
    diagnoses.error ||
    prescriptions.error ||
    allergies.error ||
    allergyChanges.error ||
    medications.error ||
    medicationChanges.error ||
    investigations.error ||
    results.error ||
    reviews.error ||
    documents.error ||
    outcomes.error
  )
    throw new Error("Could not load the clinical record");

  const summaries = await loadSharedSummaries(supabase, patientId, options);

  const hospitalIds = [
    ...new Set(
      [
        ...encounters.data.map((e) => e.hospital_id),
        ...allergies.data.map((a) => a.hospital_id),
        ...medications.data.map((m) => m.hospital_id),
        ...investigations.data.map((i) => i.hospital_id),
        ...documents.data.map((d) => d.hospital_id),
        ...summaries.map((s) => s.hospitalId),
      ].filter((v): v is string => Boolean(v)),
    ),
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
  const nameOf = (id: string | null) => (id ? (hospitalName.get(id) ?? "—") : null);

  const { visits, drafts } = groupEncounters(encounters.data, diagnoses.data, prescriptions.data, {
    hospitalName,
    authorName,
  });
  const changeOf = new Map(allergyChanges.data.map((c) => [c.allergy_id, c]));
  const allergyEntries: AllergyEntry[] = allergies.data.map((a) => ({
    ...a,
    hospitalName: nameOf(a.hospital_id) ?? "—",
    change: changeOf.get(a.id) ?? null,
  }));
  const meds = splitMedications(medications.data, medicationChanges.data, hospitalName);
  const tests = groupInvestigations(investigations.data, results.data, reviews.data, hospitalName);
  const docs = documents.data.map((d) => ({ ...d, hospitalName: nameOf(d.hospital_id) }));
  const outcomeEntries = outcomes.data.map((o) => ({
    ...o,
    hospitalName: nameOf(o.hospital_id) ?? "—",
  }));

  return {
    visits,
    drafts,
    allergies: allergyEntries.filter((a) => !a.change),
    pastAllergies: allergyEntries.filter((a) => a.change),
    medications: meds,
    investigations: tests,
    documents: docs,
    outcomes: outcomeEntries,
    timeline: buildTimeline({
      visits,
      medications: [...meds.current, ...meds.past],
      investigations: tests,
      documents: docs,
      allergies: allergyEntries,
      outcomes: outcomeEntries,
      summaries: summaries.map((s) => ({ ...s, hospitalName: nameOf(s.hospitalId) })),
    }),
  };
}

/** Pre-consultation summaries: the patient's own shared ones, or those shared with the doctor. */
async function loadSharedSummaries(
  supabase: UserClient,
  patientId: string,
  options: Options,
): Promise<{ id: string; at: string; hospitalId: string | null }[]> {
  if (options.audience === "doctor") {
    const { data } = await supabase.rpc("get_patient_shared_reports", { p_patient_id: patientId });
    return (data ?? []).map((r) => ({
      id: r.pre_consultation_id,
      at: r.shared_at ?? r.appointment_starts_at ?? new Date(0).toISOString(),
      hospitalId: options.hospitalId ?? null,
    }));
  }
  const { data } = await supabase
    .from("pre_consultations")
    .select("id, shared_at, appointments(hospital_id)")
    .eq("patient_id", patientId)
    .eq("status", "shared");
  return (data ?? [])
    .filter((p) => p.shared_at)
    .map((p) => ({
      id: p.id,
      at: p.shared_at!,
      hospitalId: p.appointments?.hospital_id ?? null,
    }));
}

/**
 * Whether the patient currently shares records with this hospital or doctor.
 * Access follows consent live (§5.3), so the chart banner uses this rather
 * than the basis recorded when the chart was opened. RLS: doctors read only
 * consents granted to them or their hospitals.
 */
export async function sharesWithViewer(
  supabase: UserClient,
  patientId: string,
  hospitalId: string,
  doctorId: string,
  nowIso: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("sharing_consents")
    .select("id")
    .eq("patient_id", patientId)
    .eq("status", "active")
    .lte("granted_at", nowIso)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .or(`grantee_hospital_id.eq.${hospitalId},grantee_professional_id.eq.${doctorId}`)
    .limit(1);
  return (data ?? []).length > 0;
}
