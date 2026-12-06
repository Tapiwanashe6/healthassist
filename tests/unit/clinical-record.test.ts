import { describe, expect, it } from "vitest";
import { groupEncounters, type Encounter } from "@/lib/clinical-record";

const base: Encounter = {
  id: "",
  patient_id: "p",
  hospital_id: "h",
  doctor_id: "d",
  appointment_id: null,
  pre_consultation_id: null,
  amends_id: null,
  amendment_reason: null,
  status: "signed",
  reason_for_visit: null,
  history: null,
  examination: null,
  assessment: null,
  plan: null,
  follow_up: null,
  patient_summary: null,
  report_reviewed_at: null,
  started_at: "2026-11-01T09:00:00Z",
  signed_at: "2026-11-01T10:00:00Z",
  created_at: "2026-11-01T09:00:00Z",
  updated_at: "2026-11-01T10:00:00Z",
};
const enc = (over: Partial<Encounter>): Encounter => ({ ...base, ...over });
const names = {
  hospitalName: new Map([["h", "Test Hospital"]]),
  authorName: new Map([["d", "Dr. Test"]]),
};

describe("groupEncounters (D32)", () => {
  it("shows only the current version of an amended visit, with its history, dated by the original visit", () => {
    const { visits, drafts } = groupEncounters(
      [
        enc({ id: "v1", status: "superseded" }),
        enc({
          id: "v2",
          status: "superseded",
          amends_id: "v1",
          amendment_reason: "Typo",
          started_at: "2026-12-01T09:00:00Z",
        }),
        enc({
          id: "v3",
          amends_id: "v2",
          amendment_reason: "Dose",
          started_at: "2026-12-02T09:00:00Z",
        }),
        enc({ id: "other", started_at: "2026-11-15T09:00:00Z" }),
        enc({ id: "draft", status: "draft", signed_at: null }),
      ],
      [],
      [],
      names,
    );
    expect(visits.map((v) => v.id)).toEqual(["other", "v3"]);
    expect(visits[1].previous.map((p) => p.id)).toEqual(["v2", "v1"]);
    expect(drafts.map((d) => d.id)).toEqual(["draft"]);
    expect(visits[0]).toMatchObject({ hospitalName: "Test Hospital", authorName: "Dr. Test" });
  });

  it("attaches items to their own version only", () => {
    const { visits } = groupEncounters(
      [enc({ id: "a" })],
      [{ id: "d1", encounter_id: "a" } as never, { id: "d2", encounter_id: "b" } as never],
      [],
      names,
    );
    expect(visits[0].diagnoses.map((d) => d.id)).toEqual(["d1"]);
  });

  it("hides a superseded version whose newer version is not visible", () => {
    expect(groupEncounters([enc({ id: "x", status: "superseded" })], [], [], names).visits).toEqual(
      [],
    );
  });
});
