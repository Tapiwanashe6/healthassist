import { describe, expect, it } from "vitest";
import {
  awaitingReview,
  buildTimeline,
  filterTimeline,
  groupInvestigations,
  splitMedications,
  timelineHospitals,
  type Investigation,
  type InvestigationResult,
  type Medication,
  type MedicationChange,
  type ResultReview,
  type TimelineInput,
} from "@/lib/clinical-record";
import { detectDocumentType } from "@/lib/documents";

const hospitals = new Map([
  ["hA", "Amahoro (fictional)"],
  ["hB", "Bwiza (fictional)"],
]);

const med = (over: Partial<Medication>): Medication => ({
  id: "",
  patient_id: "p",
  hospital_id: "hA",
  source: "clinician",
  prescription_id: null,
  encounter_id: null,
  medicine: "Medicine",
  strength: null,
  route: null,
  frequency: null,
  duration: null,
  instructions: null,
  started_on: null,
  recorded_by: "d",
  created_at: "2026-10-01T09:00:00Z",
  ...over,
});
const change = (over: Partial<MedicationChange>): MedicationChange => ({
  id: "c",
  medication_id: "",
  patient_id: "p",
  hospital_id: "hA",
  kind: "stopped",
  reason: "Course completed",
  changed_by: "d",
  created_at: "2026-11-01T09:00:00Z",
  ...over,
});

describe("splitMedications (D36)", () => {
  it("keeps medicines current until a final change, newest start first", () => {
    const { current, past } = splitMedications(
      [
        med({ id: "old", started_on: "2026-01-01" }),
        med({ id: "new", started_on: "2026-09-01" }),
        med({
          id: "mine",
          hospital_id: null,
          source: "patient",
          created_at: "2026-05-01T00:00:00Z",
        }),
        med({ id: "done" }),
      ],
      [change({ medication_id: "done" })],
      hospitals,
    );
    expect(current.map((m) => m.id)).toEqual(["new", "mine", "old"]);
    expect(past.map((m) => m.id)).toEqual(["done"]);
    expect(past[0].change?.reason).toBe("Course completed");
    expect(current.find((m) => m.id === "mine")?.hospitalName).toBeNull();
    expect(current[0].hospitalName).toBe("Amahoro (fictional)");
  });
});

const inv = (over: Partial<Investigation>): Investigation => ({
  id: "i",
  encounter_id: "e",
  patient_id: "p",
  hospital_id: "hA",
  kind: "laboratory",
  name: "Full blood count",
  clinical_notes: null,
  ordered_by: "d",
  created_at: "2026-10-01T09:00:00Z",
  ...over,
});
const res = (over: Partial<InvestigationResult>): InvestigationResult => ({
  id: "",
  investigation_id: "i",
  patient_id: "p",
  hospital_id: "hA",
  result_text: "Hb 9.8",
  interpretation: "abnormal",
  resulted_on: "2026-10-02",
  supersedes_id: null,
  correction_reason: null,
  recorded_by: "d",
  created_at: "2026-10-02T09:00:00Z",
  ...over,
});
const review = (resultId: string): ResultReview => ({
  id: `rv-${resultId}`,
  result_id: resultId,
  patient_id: "p",
  hospital_id: "hA",
  comment_for_patient: null,
  reviewed_by: "d",
  created_at: "2026-10-03T09:00:00Z",
});

describe("groupInvestigations (D37)", () => {
  it("puts the newest result version first and flags an unreviewed one", () => {
    const [i] = groupInvestigations(
      [inv({})],
      [
        res({ id: "r1" }),
        res({
          id: "r2",
          supersedes_id: "r1",
          correction_reason: "Typo",
          created_at: "2026-10-04T09:00:00Z",
        }),
      ],
      [review("r1")],
      hospitals,
    );
    expect(i.results.map((r) => r.id)).toEqual(["r2", "r1"]);
    expect(i.results[1].review?.id).toBe("rv-r1");
    expect(awaitingReview(i)).toBe(true);
  });

  it("is not awaiting review without results, or once the newest is reviewed", () => {
    const [none] = groupInvestigations([inv({})], [], [], hospitals);
    expect(awaitingReview(none)).toBe(false);
    const [done] = groupInvestigations([inv({})], [res({ id: "r1" })], [review("r1")], hospitals);
    expect(awaitingReview(done)).toBe(false);
  });
});

describe("timeline (D40)", () => {
  const input: TimelineInput = {
    visits: [],
    medications: splitMedications(
      [
        med({ id: "m1", hospital_id: "hA", started_on: "2026-03-01", medicine: "Salbutamol" }),
        med({
          id: "m2",
          hospital_id: null,
          source: "patient",
          started_on: "2026-06-01",
          medicine: "Vitamin D",
        }),
      ],
      [change({ id: "c1", medication_id: "m1", created_at: "2026-07-01T09:00:00Z" })],
      hospitals,
    ).current.concat(
      splitMedications(
        [med({ id: "m1", hospital_id: "hA", started_on: "2026-03-01", medicine: "Salbutamol" })],
        [change({ id: "c1", medication_id: "m1", created_at: "2026-07-01T09:00:00Z" })],
        hospitals,
      ).past,
    ),
    investigations: groupInvestigations(
      [inv({ id: "i1", hospital_id: "hB", created_at: "2026-05-01T09:00:00Z" })],
      [
        res({
          id: "r1",
          investigation_id: "i1",
          hospital_id: "hB",
          created_at: "2026-05-02T09:00:00Z",
        }),
      ],
      [],
      hospitals,
    ),
    documents: [],
    allergies: [],
    outcomes: [],
    summaries: [
      {
        id: "s1",
        at: "2026-04-01T09:00:00Z",
        hospitalId: "hA",
        hospitalName: "Amahoro (fictional)",
      },
    ],
  };
  const entries = buildTimeline(input);

  it("lists every event newest first", () => {
    expect(entries.map((e) => `${e.kind}:${e.event}`)).toEqual([
      "medication:stopped",
      "medication:started",
      "test:resulted",
      "test:ordered",
      "summary:shared",
      "medication:started",
    ]);
    expect(entries[1].title).toBe("Vitamin D");
  });

  it("filters by type and by hospital, with 'self' for what the patient added", () => {
    expect(filterTimeline(entries, { kind: "test" })).toHaveLength(2);
    expect(filterTimeline(entries, { hospital: "hB" }).every((e) => e.kind === "test")).toBe(true);
    expect(filterTimeline(entries, { hospital: "self" }).map((e) => e.title)).toEqual([
      "Vitamin D",
    ]);
    expect(filterTimeline(entries, { kind: "medication", hospital: "hA" })).toHaveLength(2);
  });

  it("offers only the hospitals that appear, by name", () => {
    expect(timelineHospitals(entries).map((h) => h.id)).toEqual(["hA", "hB"]);
    expect(timelineHospitals([])).toEqual([]);
  });
});

describe("detectDocumentType (D38)", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  it("recognises PDF, PNG and JPEG from their first bytes", () => {
    expect(detectDocumentType(new TextEncoder().encode("%PDF-1.7\n"))).toBe("application/pdf");
    expect(detectDocumentType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe(
      "image/png",
    );
    expect(detectDocumentType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
  });
  it("refuses anything else, whatever its name says", () => {
    expect(detectDocumentType(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(detectDocumentType(new TextEncoder().encode("%PD"))).toBeNull();
    expect(detectDocumentType(bytes())).toBeNull();
  });
});
