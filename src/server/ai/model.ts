import "server-only";
import type { z } from "zod";
import { aiConfig, type AiConfig } from "./config";
import type { Report, Turn } from "./schemas";

export type ChatMessage = { role: "user" | "assistant" | "developer"; content: string };

export type StructuredResult<T> = {
  data: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
};

export class AiUnavailableError extends Error {
  constructor(reason: string) {
    super(`AI unavailable: ${reason}`);
  }
}

/**
 * One structured call to the model (OpenAI Responses API). `store: false`:
 * OpenAI keeps no conversation state; our database is the record (D5). Only
 * the conversation itself and an age band are sent — never names, record
 * numbers or dates of birth.
 */
export async function generateStructured<T>(args: {
  purpose: "turn" | "report";
  instructions: string;
  messages: ChatMessage[];
  name: string;
  jsonSchema: object;
  schema: z.ZodType<T>;
  maxOutputTokens?: number;
}): Promise<StructuredResult<T>> {
  const config = aiConfig();
  if (config.AI_PROVIDER === "mock") return mockStructured(args, config);
  if (!config.OPENAI_API_KEY) throw new AiUnavailableError("OPENAI_API_KEY is not set");

  const body = JSON.stringify({
    model: config.OPENAI_MODEL,
    store: false,
    instructions: args.instructions,
    input: args.messages.map((m) => ({ role: m.role, content: m.content })),
    text: {
      format: { type: "json_schema", name: args.name, schema: args.jsonSchema, strict: true },
    },
    reasoning: { effort: "low" },
    max_output_tokens: args.maxOutputTokens ?? 2500,
  });

  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.OPENAI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body,
        signal: AbortSignal.timeout(60_000),
        cache: "no-store",
      });
    } catch {
      response = null;
    }
    if (response && response.status !== 429 && response.status < 500) break;
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
  if (!response || !response.ok)
    throw new AiUnavailableError(`HTTP ${response?.status ?? "network"}`);

  const json = (await response.json()) as {
    status?: string;
    model?: string;
    output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const text = json.output
    ?.filter((o) => o.type === "message")
    .flatMap((o) => o.content ?? [])
    .find((c) => c.type === "output_text")?.text;
  if (json.status !== "completed" || !text) throw new AiUnavailableError(`status ${json.status}`);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AiUnavailableError("invalid JSON");
  }
  const result = args.schema.safeParse(parsed);
  if (!result.success) throw new AiUnavailableError("output failed validation");

  return {
    data: result.data,
    model: json.model ?? config.OPENAI_MODEL,
    inputTokens: json.usage?.input_tokens ?? 0,
    outputTokens: json.usage?.output_tokens ?? 0,
  };
}

// -----------------------------------------------------------------------------
// Deterministic test model (AI_PROVIDER=mock): CI, end-to-end tests, demos
// without a key. Every reply is visibly labelled.
// -----------------------------------------------------------------------------
const MOCK_QUESTIONS = [
  "When did this start, and has it changed since?",
  "How severe is it — mild, moderate or severe?",
  "Are you taking any medicines, including herbal or traditional remedies?",
  "Do you have any allergies?",
  "Is there anything you would like to ask your doctor?",
];

function mockStructured<T>(
  args: { purpose: "turn" | "report"; messages: ChatMessage[]; schema: z.ZodType<T> },
  config: AiConfig,
): StructuredResult<T> {
  const patient = args.messages.filter((m) => m.role === "user").map((m) => m.content);
  let data: Turn | Report;
  if (args.purpose === "turn") {
    const done = patient.length > MOCK_QUESTIONS.length;
    data = {
      reply: `[Test model] ${done ? "Thank you, that is everything I need. You can now prepare your summary." : MOCK_QUESTIONS[patient.length - 1]}`,
      reply_en: null,
      patient_message_en: null,
      urgent: { is_urgent: false, reason: null },
      intake: {
        chief_concern: patient[0]?.slice(0, 200) ?? null,
        covered: done
          ? ["main_concern", "onset_and_duration", "severity", "medications", "allergies"]
          : ["main_concern"],
        ready_for_summary: done,
      },
    } satisfies Turn;
  } else {
    const first = patient[0] ?? "";
    const meds = patient.find((p) => /paracetamol|ibuprofen|medicine|tablet/i.test(p));
    data = {
      chief_concern: {
        summary: `Test model summary: ${first.slice(0, 120)}`,
        patient_quote: first.slice(0, 1000),
      },
      symptoms: first
        ? [
            {
              name: "Reported concern",
              body_region: null,
              onset: null,
              severity: "unknown",
              patient_quote: first.slice(0, 1000),
            },
          ]
        : [],
      medications: meds
        ? [{ name: "As described", how_taken: null, patient_quote: meds.slice(0, 1000) }]
        : [],
      allergies: [],
      conditions: [],
      patient_questions: [],
      missing_or_unclear: ["Generated by the test model: details are placeholders"],
    } satisfies Report;
  }
  const parsed = args.schema.parse(data);
  return { data: parsed, model: `mock (${config.OPENAI_MODEL})`, inputTokens: 0, outputTokens: 0 };
}
