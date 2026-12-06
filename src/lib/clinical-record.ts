import type { Tables } from "@/types/database";

/*
 * Pure helpers for the clinical record (no I/O), shared by the doctor chart
 * and the patient's record, and unit-tested.
 */

export type Encounter = Tables<"encounters">;
export type Diagnosis = Tables<"diagnoses">;
export type Prescription = Tables<"prescriptions">;

export type EncounterWithItems = Encounter & {
  diagnoses: Diagnosis[];
  prescriptions: Prescription[];
  hospitalName: string;
  authorName: string;
  /** Earlier signed versions this one replaced (newest first). */
  previous: EncounterWithItems[];
};

/**
 * Current signed versions (newest visit first), each with the chain of
 * versions it superseded, plus drafts. Superseded versions never appear on
 * their own (D32).
 */
export function groupEncounters(
  encounters: Encounter[],
  diagnoses: Diagnosis[],
  prescriptions: Prescription[],
  names: { hospitalName: Map<string, string>; authorName: Map<string, string> },
): { visits: EncounterWithItems[]; drafts: EncounterWithItems[] } {
  const byId = new Map<string, EncounterWithItems>(
    encounters.map((e) => [
      e.id,
      {
        ...e,
        diagnoses: diagnoses.filter((d) => d.encounter_id === e.id),
        prescriptions: prescriptions.filter((p) => p.encounter_id === e.id),
        hospitalName: names.hospitalName.get(e.hospital_id) ?? "—",
        authorName: names.authorName.get(e.doctor_id) ?? "—",
        previous: [],
      },
    ]),
  );

  const visits = [...byId.values()]
    .filter((e) => e.status === "signed")
    .map((e) => {
      const seen = new Set([e.id]);
      let prev = e.amends_id ? byId.get(e.amends_id) : undefined;
      while (prev && !seen.has(prev.id)) {
        seen.add(prev.id);
        e.previous.push(prev);
        prev = prev.amends_id ? byId.get(prev.amends_id) : undefined;
      }
      return e;
    })
    .sort((a, b) => visitTime(b) - visitTime(a));

  return { visits, drafts: [...byId.values()].filter((e) => e.status === "draft") };
}

/** A visit's date is when it started; corrections keep the original visit's date. */
export function visitTime(e: EncounterWithItems) {
  return Date.parse((e.previous.at(-1) ?? e).started_at);
}
