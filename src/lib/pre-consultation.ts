import { reportSchema, type Report } from "@/server/ai/schemas";

/*
 * Patient edits to a report (Phase 4). The patient can correct the summary,
 * correct or remove any item, and add items in their own words. Added items
 * are quoted from what the patient typed, so the report stays grounded.
 */

export const REPORT_SECTIONS = ["symptoms", "medications", "allergies", "conditions"] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

/** The field that names an item, per section. */
export const ITEM_LABEL_FIELD = {
  symptoms: "name",
  medications: "name",
  allergies: "substance",
  conditions: "name",
} as const satisfies Record<ReportSection, string>;

type Field = (name: string) => string | null;

const clean = (v: string | null, max: number) =>
  (v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const lines = (v: string | null, maxItems: number, maxLen: number) =>
  (v ?? "")
    .split(/\r?\n/)
    .map((l) => clean(l, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);

/**
 * Applies the edit form to the latest report. Returns null if the result is
 * not a valid report (it is validated with the same schema as AI output).
 */
export function applyReportEdits(report: Report, field: Field): Report | null {
  const summary = clean(field("summary"), 300) || report.chief_concern.summary;
  const kept = <T extends object>(section: ReportSection, items: T[]): T[] =>
    items.flatMap((item, i) => {
      if (field(`remove.${section}.${i}`) === "on") return [];
      const key = ITEM_LABEL_FIELD[section] as keyof T;
      const edited = clean(field(`label.${section}.${i}`), 200);
      return [edited ? { ...item, [key]: edited } : item];
    });

  const added = (section: ReportSection) => lines(field(`add.${section}`), 10, 200);

  const next: Report = {
    chief_concern: { ...report.chief_concern, summary },
    symptoms: [
      ...kept("symptoms", report.symptoms),
      ...added("symptoms").map((t) => ({
        name: t,
        body_region: null,
        onset: null,
        severity: "unknown" as const,
        patient_quote: t,
      })),
    ].slice(0, 30),
    medications: [
      ...kept("medications", report.medications),
      ...added("medications").map((t) => ({ name: t, how_taken: null, patient_quote: t })),
    ].slice(0, 30),
    allergies: [
      ...kept("allergies", report.allergies),
      ...added("allergies").map((t) => ({ substance: t, reaction: null, patient_quote: t })),
    ].slice(0, 30),
    conditions: [
      ...kept("conditions", report.conditions),
      ...added("conditions").map((t) => ({ name: t, patient_quote: t })),
    ].slice(0, 30),
    patient_questions: [
      ...report.patient_questions.filter((_, i) => field(`remove.questions.${i}`) !== "on"),
      ...lines(field("add.questions"), 10, 300),
    ].slice(0, 10),
    missing_or_unclear: report.missing_or_unclear,
  };
  const parsed = reportSchema.safeParse(next);
  return parsed.success ? parsed.data : null;
}

/** Safely reads a stored report (untrusted JSON) as a Report. */
export function parseReport(content: unknown): Report | null {
  const parsed = reportSchema.safeParse(content);
  return parsed.success ? parsed.data : null;
}
