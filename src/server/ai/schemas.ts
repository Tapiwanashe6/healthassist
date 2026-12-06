import { z } from "zod";

/*
 * Structured outputs. Each has a strict JSON Schema (sent to the model, which
 * must follow it exactly) and a zod schema that validates the result again on
 * our side, because the model's output is untrusted input.
 */

const str = (max: number) => z.string().max(max);
const nullableStr = (max: number) => z.string().max(max).nullable();

// -----------------------------------------------------------------------------
// One chat turn
// -----------------------------------------------------------------------------
export const INTAKE_TOPICS = [
  "main_concern",
  "onset_and_duration",
  "severity",
  "location",
  "pattern_and_triggers",
  "associated_symptoms",
  "medications",
  "allergies",
  "conditions",
  "patient_questions",
] as const;

export const turnSchema = z.object({
  reply: str(1200).min(1),
  reply_en: nullableStr(2000),
  patient_message_en: nullableStr(3000),
  urgent: z.object({ is_urgent: z.boolean(), reason: nullableStr(300) }),
  intake: z.object({
    chief_concern: nullableStr(200),
    covered: z.array(z.enum(INTAKE_TOPICS)).max(INTAKE_TOPICS.length),
    ready_for_summary: z.boolean(),
  }),
});
export type Turn = z.infer<typeof turnSchema>;

const nullableString = { type: ["string", "null"] } as const;

export const turnJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "reply_en", "patient_message_en", "urgent", "intake"],
  properties: {
    reply: {
      type: "string",
      description: "Your next message to the patient, in the conversation language.",
    },
    reply_en: {
      ...nullableString,
      description: "English translation of reply; null if the conversation is in English.",
    },
    patient_message_en: {
      ...nullableString,
      description:
        "English translation of the patient's latest message; null if it was in English.",
    },
    urgent: {
      type: "object",
      additionalProperties: false,
      required: ["is_urgent", "reason"],
      properties: {
        is_urgent: { type: "boolean" },
        reason: {
          ...nullableString,
          description: "Short English reason when is_urgent is true; otherwise null.",
        },
      },
    },
    intake: {
      type: "object",
      additionalProperties: false,
      required: ["chief_concern", "covered", "ready_for_summary"],
      properties: {
        chief_concern: nullableString,
        covered: { type: "array", items: { type: "string", enum: [...INTAKE_TOPICS] } },
        ready_for_summary: { type: "boolean" },
      },
    },
  },
} as const;

// -----------------------------------------------------------------------------
// The report
// -----------------------------------------------------------------------------
const quote = str(1000).min(1);

export const reportSchema = z.object({
  chief_concern: z.object({ summary: str(300).min(1), patient_quote: quote }),
  symptoms: z
    .array(
      z.object({
        name: str(200).min(1),
        body_region: nullableStr(60),
        onset: nullableStr(200),
        severity: z.enum(["mild", "moderate", "severe", "unknown"]),
        patient_quote: quote,
      }),
    )
    .max(30),
  medications: z
    .array(z.object({ name: str(200).min(1), how_taken: nullableStr(300), patient_quote: quote }))
    .max(30),
  allergies: z
    .array(
      z.object({ substance: str(200).min(1), reaction: nullableStr(300), patient_quote: quote }),
    )
    .max(30),
  conditions: z.array(z.object({ name: str(200).min(1), patient_quote: quote })).max(30),
  patient_questions: z.array(str(300).min(1)).max(10),
  missing_or_unclear: z.array(str(300).min(1)).max(15),
});
export type Report = z.infer<typeof reportSchema>;

const quoteProp = {
  type: "string",
  description: "The patient's own words, copied exactly from one of their messages.",
} as const;

export const reportJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "chief_concern",
    "symptoms",
    "medications",
    "allergies",
    "conditions",
    "patient_questions",
    "missing_or_unclear",
  ],
  properties: {
    chief_concern: {
      type: "object",
      additionalProperties: false,
      required: ["summary", "patient_quote"],
      properties: { summary: { type: "string" }, patient_quote: quoteProp },
    },
    symptoms: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "body_region", "onset", "severity", "patient_quote"],
        properties: {
          name: { type: "string" },
          body_region: nullableString,
          onset: nullableString,
          severity: { type: "string", enum: ["mild", "moderate", "severe", "unknown"] },
          patient_quote: quoteProp,
        },
      },
    },
    medications: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "how_taken", "patient_quote"],
        properties: {
          name: { type: "string" },
          how_taken: nullableString,
          patient_quote: quoteProp,
        },
      },
    },
    allergies: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["substance", "reaction", "patient_quote"],
        properties: {
          substance: { type: "string" },
          reaction: nullableString,
          patient_quote: quoteProp,
        },
      },
    },
    conditions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "patient_quote"],
        properties: { name: { type: "string" }, patient_quote: quoteProp },
      },
    },
    patient_questions: { type: "array", items: { type: "string" } },
    missing_or_unclear: { type: "array", items: { type: "string" } },
  },
} as const;

// -----------------------------------------------------------------------------
// Grounding: every quote must really be the patient's words.
// -----------------------------------------------------------------------------
const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

export const UNGROUNDED_NOTE =
  "Some details could not be matched to your own words and were left out. Please add anything missing.";

/**
 * Removes items whose quote does not appear in what the patient wrote, so the
 * report never puts words in the patient's mouth. Returns the cleaned report
 * and how many items were removed.
 */
export function groundReport(
  report: Report,
  patientMessages: string[],
): { report: Report; removed: number } {
  const corpus = normalise(patientMessages.join(" \n "));
  const grounded = (q: string) => {
    const n = normalise(q);
    return n.length > 0 && corpus.includes(n);
  };
  let removed = 0;
  const keep = <T extends { patient_quote: string }>(items: T[]) =>
    items.filter((i) => (grounded(i.patient_quote) ? true : (removed++, false)));

  const cleaned: Report = {
    ...report,
    chief_concern: grounded(report.chief_concern.patient_quote)
      ? report.chief_concern
      : { ...report.chief_concern, patient_quote: patientMessages[0]?.slice(0, 1000) ?? "" },
    symptoms: keep(report.symptoms),
    medications: keep(report.medications),
    allergies: keep(report.allergies),
    conditions: keep(report.conditions),
  };
  if (removed > 0 && !cleaned.missing_or_unclear.includes(UNGROUNDED_NOTE))
    cleaned.missing_or_unclear = [...cleaned.missing_or_unclear, UNGROUNDED_NOTE].slice(0, 15);
  return { report: cleaned, removed };
}

export function emptyReport(): Report {
  return {
    chief_concern: { summary: "", patient_quote: "" },
    symptoms: [],
    medications: [],
    allergies: [],
    conditions: [],
    patient_questions: [],
    missing_or_unclear: [],
  };
}
