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

// -----------------------------------------------------------------------------
// Phase 6: the longitudinal record
// -----------------------------------------------------------------------------
export type Medication = Tables<"medications">;
export type MedicationChange = Tables<"medication_changes">;
export type Investigation = Tables<"investigations">;
export type InvestigationResult = Tables<"investigation_results">;
export type ResultReview = Tables<"result_reviews">;
export type PatientDocument = Tables<"documents">;
export type TreatmentOutcome = Tables<"treatment_outcomes">;
export type AllergyStatusChange = Tables<"allergy_status_changes">;

type Names = Map<string, string>;
const nameOf = (names: Names, id: string | null) => (id ? (names.get(id) ?? "—") : null);

export type MedicationEntry = Medication & {
  change: MedicationChange | null;
  /** Null for a medicine the patient added themselves. */
  hospitalName: string | null;
};

/** D36: a medicine is current until it has a (single, final) change. */
export function splitMedications(
  medications: Medication[],
  changes: MedicationChange[],
  hospitalName: Names,
): { current: MedicationEntry[]; past: MedicationEntry[] } {
  const byMedication = new Map(changes.map((c) => [c.medication_id, c]));
  const entries = medications.map((m) => ({
    ...m,
    change: byMedication.get(m.id) ?? null,
    hospitalName: nameOf(hospitalName, m.hospital_id),
  }));
  const started = (m: MedicationEntry) => Date.parse(m.started_on ?? m.created_at);
  return {
    current: entries.filter((m) => !m.change).sort((a, b) => started(b) - started(a)),
    past: entries
      .filter((m) => m.change)
      .sort((a, b) => Date.parse(b.change!.created_at) - Date.parse(a.change!.created_at)),
  };
}

export type ResultVersion = InvestigationResult & { review: ResultReview | null };
export type InvestigationEntry = Investigation & {
  hospitalName: string;
  /** Result versions the viewer may see, newest first (corrections on top). */
  results: ResultVersion[];
};

export function groupInvestigations(
  investigations: Investigation[],
  results: InvestigationResult[],
  reviews: ResultReview[],
  hospitalName: Names,
): InvestigationEntry[] {
  const reviewOf = new Map(reviews.map((r) => [r.result_id, r]));
  return investigations
    .map((i) => ({
      ...i,
      hospitalName: nameOf(hospitalName, i.hospital_id) ?? "—",
      results: results
        .filter((r) => r.investigation_id === i.id)
        .map((r) => ({ ...r, review: reviewOf.get(r.id) ?? null }))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    }))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** The newest result version has not been released to the patient yet (D37). */
export function awaitingReview(i: InvestigationEntry) {
  return i.results.length > 0 && !i.results[0].review;
}

export const TIMELINE_KINDS = [
  "visit",
  "test",
  "medication",
  "document",
  "allergy",
  "outcome",
  "summary",
] as const;
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

export type TimelineEntry = {
  id: string;
  kind: TimelineKind;
  /** What happened, for labelling (e.g. "started", "stopped", "resulted"). */
  event: string;
  at: string;
  hospitalId: string | null;
  hospitalName: string | null;
  title: string;
  detail?: string;
  /** Link to the visit the entry belongs to, when there is one. */
  encounterId?: string;
};

export type TimelineInput = {
  visits: EncounterWithItems[];
  medications: MedicationEntry[];
  investigations: InvestigationEntry[];
  documents: (PatientDocument & { hospitalName: string | null })[];
  allergies: {
    id: string;
    substance: string;
    reaction: string | null;
    created_at: string;
    hospital_id: string;
    hospitalName: string;
    change: AllergyStatusChange | null;
  }[];
  outcomes: (TreatmentOutcome & { hospitalName: string })[];
  summaries: { id: string; at: string; hospitalId: string | null; hospitalName: string | null }[];
};

/**
 * One chronological list (newest first) built only from records the viewer
 * could already read (RLS). Nothing hints at records they can't see (D40).
 */
export function buildTimeline(input: TimelineInput): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  for (const v of input.visits) {
    out.push({
      id: `visit:${v.id}`,
      kind: "visit",
      event: "visit",
      at: new Date(visitTime(v)).toISOString(),
      hospitalId: v.hospital_id,
      hospitalName: v.hospitalName,
      title: v.reason_for_visit ?? "",
      detail: v.diagnoses.map((d) => d.description).join(", ") || undefined,
      encounterId: v.id,
    });
  }
  for (const m of input.medications) {
    const title = [m.medicine, m.strength].filter(Boolean).join(" ");
    out.push({
      id: `medication:${m.id}`,
      kind: "medication",
      event: "started",
      at: m.started_on ? `${m.started_on}T12:00:00Z` : m.created_at,
      hospitalId: m.hospital_id,
      hospitalName: m.hospitalName,
      title,
      detail: [m.frequency, m.duration].filter(Boolean).join(" · ") || undefined,
      encounterId: m.encounter_id ?? undefined,
    });
    if (m.change)
      out.push({
        id: `medication-change:${m.change.id}`,
        kind: "medication",
        event: m.change.kind,
        at: m.change.created_at,
        hospitalId: m.change.hospital_id,
        hospitalName: m.change.hospital_id ? m.hospitalName : null,
        title,
        detail: m.change.reason,
      });
  }
  for (const i of input.investigations) {
    out.push({
      id: `test:${i.id}`,
      kind: "test",
      event: "ordered",
      at: i.created_at,
      hospitalId: i.hospital_id,
      hospitalName: i.hospitalName,
      title: i.name,
      encounterId: i.encounter_id,
    });
    for (const r of i.results)
      out.push({
        id: `result:${r.id}`,
        kind: "test",
        event: r.supersedes_id ? "corrected" : "resulted",
        at: r.created_at,
        hospitalId: r.hospital_id,
        hospitalName: i.hospitalName,
        title: i.name,
        detail: r.result_text,
        encounterId: i.encounter_id,
      });
  }
  for (const d of input.documents) {
    out.push({
      id: `document:${d.id}`,
      kind: "document",
      event: d.status === "withdrawn" ? "withdrawn" : "added",
      at: d.available_at ?? d.created_at,
      hospitalId: d.hospital_id,
      hospitalName: d.hospitalName,
      title: d.title,
      encounterId: d.encounter_id ?? undefined,
    });
  }
  for (const a of input.allergies) {
    out.push({
      id: `allergy:${a.id}`,
      kind: "allergy",
      event: "verified",
      at: a.created_at,
      hospitalId: a.hospital_id,
      hospitalName: a.hospitalName,
      title: a.substance,
      detail: a.reaction ?? undefined,
    });
    if (a.change)
      out.push({
        id: `allergy-change:${a.change.id}`,
        kind: "allergy",
        event: a.change.kind,
        at: a.change.created_at,
        hospitalId: a.change.hospital_id,
        hospitalName: a.hospitalName,
        title: a.substance,
        detail: a.change.reason,
      });
  }
  for (const o of input.outcomes) {
    out.push({
      id: `outcome:${o.id}`,
      kind: "outcome",
      event: o.reported_by,
      at: o.created_at,
      hospitalId: o.hospital_id,
      hospitalName: o.hospitalName,
      title: o.rating,
      detail: o.note ?? undefined,
      encounterId: o.encounter_id,
    });
  }
  for (const s of input.summaries) {
    out.push({
      id: `summary:${s.id}`,
      kind: "summary",
      event: "shared",
      at: s.at,
      hospitalId: s.hospitalId,
      hospitalName: s.hospitalName,
      title: "",
    });
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
}

/** `hospital` is a hospital id, or "self" for what the patient added. */
export function filterTimeline(
  entries: TimelineEntry[],
  filter: { kind?: string; hospital?: string },
): TimelineEntry[] {
  return entries.filter(
    (e) =>
      (!filter.kind || e.kind === filter.kind) &&
      (!filter.hospital ||
        (filter.hospital === "self" ? e.hospitalId === null : e.hospitalId === filter.hospital)),
  );
}

/** The hospitals that appear in the entries, for the filter (name order). */
export function timelineHospitals(entries: TimelineEntry[]) {
  const seen = new Map<string, string>();
  for (const e of entries)
    if (e.hospitalId && e.hospitalName) seen.set(e.hospitalId, e.hospitalName);
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}
