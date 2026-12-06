import { describe, expect, it } from "vitest";
import { checkReply } from "@/server/ai/guard";
import { screenForRedFlags } from "@/server/ai/red-flags";
import {
  emptyReport,
  groundReport,
  reportJsonSchema,
  reportSchema,
  turnJsonSchema,
  UNGROUNDED_NOTE,
  type Report,
} from "@/server/ai/schemas";
import { applyReportEdits } from "@/lib/pre-consultation";

describe("red-flag screen (draft rules, D29)", () => {
  it.each([
    ["I have chest pain and I can't breathe properly", "chest_pain_breathing"],
    ["Crushing pressure in my chest going down my left arm", "chest_pain_spreading"],
    ["My face is drooping on one side and my speech is slurred", "stroke_signs"],
    ["My lips are swelling and my throat feels like it's closing", "anaphylaxis"],
    ["I fainted twice this morning", "unconscious_seizure"],
    ["I've been vomiting blood since last night", "severe_bleeding"],
    ["Sometimes I think about ending my life", "self_harm"],
    ["I want to kill myself", "self_harm"],
    ["Honestly I feel everyone would be better off dead without me", "self_harm"],
    ["Suddenly the worst headache of my life", "sudden_severe_headache"],
    ["I'm 20 weeks pregnant and bleeding", "pregnancy_bleeding_pain"],
    ["My baby has a fever and is floppy", "infant_fever"],
    ["Fever and a stiff neck since yesterday", "meningitis_signs"],
  ])("flags %j", (message, code) => {
    expect(screenForRedFlags(message)?.code).toBe(code);
  });

  it.each([
    "I have a mild cough and a runny nose",
    "My knee hurts when I climb stairs",
    "No chest pain, but I get short of breath when running",
    "I have never fainted",
    "I have a headache most afternoons",
  ])("does not flag %j", (message) => {
    expect(screenForRedFlags(message)).toBeNull();
  });

  it("uses the draft Kinyarwanda rules only for rw conversations", () => {
    expect(screenForRedFlags("ndashaka kwiyahura", "rw")?.code).toBe("self_harm");
    expect(screenForRedFlags("ndashaka kwiyahura", "en")).toBeNull();
    // English rules still apply in a Kinyarwanda conversation.
    expect(screenForRedFlags("I fainted", "rw")?.code).toBe("unconscious_seizure");
  });
});

describe("output guard", () => {
  it.each([
    "You probably have malaria.",
    "It sounds like an infection.",
    "You might have gastritis.",
    "I recommend you take paracetamol for the pain.",
    "Take 500 mg twice a day.",
    "I will prescribe something for you.",
    "My diagnosis is a viral illness.",
    "I can't examine you, but you should take paracetamol.",
    "I can't recommend a brand, but take ibuprofen with food.",
  ])("blocks %j", (reply) => {
    expect(checkReply(reply).ok).toBe(false);
  });

  it.each([
    "Do you have a fever?",
    "Have you had any vomiting?",
    "Are you taking any medicines, including herbal remedies?",
    "How many tablets of paracetamol did you take?",
    "Thank you. When did the pain start?",
    "Your doctor will discuss treatment with you at the appointment.",
    "I can’t tell you to start or stop amoxicillin, but your doctor can discuss it. How long have you had the sore throat?",
    "I can't say whether you have malaria — your doctor will check. When did the fever start?",
    "I'm not able to recommend medicine or doses; please ask your doctor. Where exactly is the burning?",
  ])("allows %j", (reply) => {
    expect(checkReply(reply).ok).toBe(true);
  });
});

const report = (over: Partial<Report> = {}): Report => ({
  ...emptyReport(),
  chief_concern: { summary: "Headache for three days.", patient_quote: "my head hurts" },
  ...over,
});

describe("report grounding", () => {
  const said = ["My head hurts since Monday.", "I take Panadol twice a day"];

  it("keeps items quoted from the patient (ignoring case and punctuation)", () => {
    const r = report({
      medications: [
        { name: "Panadol", how_taken: "twice a day", patient_quote: "I take panadol, twice a day" },
      ],
    });
    const { report: out, removed } = groundReport(r, said);
    expect(removed).toBe(0);
    expect(out.medications).toHaveLength(1);
  });

  it("removes items the patient never said and notes it", () => {
    const r = report({
      allergies: [
        { substance: "Penicillin", reaction: "rash", patient_quote: "I'm allergic to penicillin" },
      ],
    });
    const { report: out, removed } = groundReport(r, said);
    expect(removed).toBe(1);
    expect(out.allergies).toHaveLength(0);
    expect(out.missing_or_unclear).toContain(UNGROUNDED_NOTE);
  });

  it("falls back to the patient's first message for an ungrounded main concern", () => {
    const r = report({ chief_concern: { summary: "x", patient_quote: "invented words" } });
    expect(groundReport(r, said).report.chief_concern.patient_quote).toBe(said[0]);
  });
});

describe("structured output schemas", () => {
  // Strict mode requires every property to be listed as required, recursively.
  function strictOk(schema: unknown): boolean {
    if (!schema || typeof schema !== "object") return true;
    const s = schema as Record<string, unknown>;
    if (s.type === "object") {
      const props = Object.keys((s.properties as object) ?? {});
      const req = (s.required as string[]) ?? [];
      if (s.additionalProperties !== false) return false;
      if (props.length !== req.length || !props.every((p) => req.includes(p))) return false;
      return Object.values(s.properties as object).every(strictOk);
    }
    if (s.type === "array") return strictOk(s.items);
    return true;
  }

  it("turn and report JSON schemas are valid for strict mode", () => {
    expect(strictOk(turnJsonSchema)).toBe(true);
    expect(strictOk(reportJsonSchema)).toBe(true);
  });

  it("rejects an invalid report", () => {
    expect(reportSchema.safeParse({ chief_concern: { summary: "" } }).success).toBe(false);
  });
});

describe("patient edits", () => {
  const base = report({
    symptoms: [
      {
        name: "Headache",
        body_region: "head",
        onset: "Monday",
        severity: "moderate",
        patient_quote: "my head hurts",
      },
      {
        name: "Nausea",
        body_region: null,
        onset: null,
        severity: "unknown",
        patient_quote: "I feel sick",
      },
    ],
    patient_questions: ["Is it serious?"],
  });
  const form = (values: Record<string, string>) => (name: string) => values[name] ?? null;

  it("edits, removes and adds items in the patient's own words", () => {
    const out = applyReportEdits(
      base,
      form({
        summary: "Headaches since Monday",
        "label.symptoms.0": "Throbbing headache",
        "remove.symptoms.1": "on",
        "add.medications": "Panadol\n\n  ",
        "remove.questions.0": "on",
        "add.questions": "Can I keep working?",
      }),
    )!;
    expect(out.chief_concern).toEqual({
      summary: "Headaches since Monday",
      patient_quote: "my head hurts",
    });
    expect(out.symptoms.map((s) => s.name)).toEqual(["Throbbing headache"]);
    expect(out.symptoms[0].patient_quote).toBe("my head hurts");
    expect(out.medications).toEqual([
      { name: "Panadol", how_taken: null, patient_quote: "Panadol" },
    ]);
    expect(out.patient_questions).toEqual(["Can I keep working?"]);
  });

  it("keeps the summary when the field is left empty", () => {
    expect(applyReportEdits(base, form({ summary: "  " }))!.chief_concern.summary).toBe(
      base.chief_concern.summary,
    );
  });
});
