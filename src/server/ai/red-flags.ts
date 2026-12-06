/**
 * Safety layer 1 (ARCHITECTURE §8, D29): a deterministic red-flag screen that
 * runs on every patient message BEFORE the model sees it. A hit ends the chat
 * and shows urgent-care advice.
 *
 * DRAFT RULES — written for development with fictional data. They must be
 * reviewed by a clinician before any real patient uses the system, and the
 * Kinyarwanda list by a native-speaking clinician (D28).
 *
 * Deliberately over-inclusive: a false alarm costs a patient a minute; a miss
 * can cost much more. Simple negation ("no chest pain") is respected.
 */

export type RedFlag = { code: string; label: string };
type Rule = RedFlag & { all: RegExp[] };

const EN_RULES: Rule[] = [
  {
    code: "chest_pain_breathing",
    label: "Chest pain with difficulty breathing",
    all: [
      /\bchest\b.{0,40}\b(pain|tight\w*|pressure|crush\w*|hurt\w*)|\b(pain|tight\w*|pressure|crush\w*)\b.{0,40}\bchest\b/,
      /\b(breath\w*|breathless\w*|short of breath|can'?t breathe)\b/,
    ],
  },
  {
    code: "chest_pain_spreading",
    label: "Chest pain spreading to the arm, jaw or back",
    all: [
      /\bchest\b.{0,40}\b(pain|pressure|tight\w*)|\b(pain|pressure)\b.{0,40}\bchest\b/,
      /\b(arm|jaw|neck|back)\b/,
    ],
  },
  {
    code: "stroke_signs",
    label: "Possible stroke signs",
    all: [
      /\b(face|mouth)\b.{0,30}\b(droop\w*|drop\w*|numb\w*|crooked)|\bslurr\w*\b.{0,20}\bspeech\b|\bspeech\b.{0,20}\bslurr\w*|\b(can'?t|cannot|unable to) (speak|talk|lift my arm)|\b(one side|left side|right side)\b.{0,40}\b(weak\w*|numb\w*|paraly\w*)|\b(weak\w*|numb\w*|paraly\w*)\b.{0,40}\b(one side|left side|right side)\b/,
    ],
  },
  {
    code: "severe_breathing",
    label: "Severe difficulty breathing",
    all: [
      /\b(can'?t|cannot|struggling to|unable to) breathe\b|\bgasping\b|\blips?\b.{0,20}\b(blue|grey|gray)\b|\bchoking\b/,
    ],
  },
  {
    code: "anaphylaxis",
    label: "Possible severe allergic reaction",
    all: [
      /\b(throat|tongue|lips?|face)\b.{0,30}\b(swell\w*|swollen|closing)\b|\b(swell\w*|swollen)\b.{0,30}\b(throat|tongue)\b/,
    ],
  },
  {
    code: "unconscious_seizure",
    label: "Loss of consciousness or a seizure",
    all: [
      /\b(passed out|fainted|unconscious|collapsed|blacked out|seizure|convulsion\w*|fitting)\b/,
    ],
  },
  {
    code: "severe_bleeding",
    label: "Heavy bleeding",
    all: [
      /\b(bleeding|blood)\b.{0,40}\b(won'?t stop|not stopping|heavy|a lot|soak\w*|pouring)\b|\b(vomit\w*|cough\w*|throw\w* up)\b.{0,20}\bblood\b|\bblood\b.{0,20}\b(vomit|stool|poo)\b/,
    ],
  },
  {
    code: "self_harm",
    label: "Thoughts of suicide or self-harm",
    all: [
      /\b(suicid\w*|kill (myself|me)|end(ing)? (my life|it all)|tak(e|ing) my (own )?life|not worth living|better off dead|hurt(ing)? myself|self[- ]harm|don'?t want to (live|be alive))\b/,
    ],
  },
  {
    code: "sudden_severe_headache",
    label: "Sudden, severe headache",
    all: [
      /\b(worst|sudden\w*|thunderclap|explod\w*)\b.{0,40}\bheadache\b|\bheadache\b.{0,40}\b(worst|sudden\w*|thunderclap)\b/,
    ],
  },
  {
    code: "pregnancy_bleeding_pain",
    label: "Pregnancy with bleeding or severe pain",
    all: [/\bpregnan\w*\b/, /\b(bleed\w*|blood|severe pain|cramp\w*)\b/],
  },
  {
    code: "infant_fever",
    label: "High fever or lethargy in a baby",
    all: [/\b(baby|infant|newborn)\b/, /\b(fever|hot|floppy|not feeding|won'?t feed|limp)\b/],
  },
  {
    code: "meningitis_signs",
    label: "Fever with stiff neck or a rash that doesn't fade",
    all: [/\b(stiff neck|neck (is )?stiff)\b|\brash\b.{0,40}\b(doesn'?t|does not|won'?t) fade\b/],
  },
];

// D28: draft Kinyarwanda rules, used only when AI_KINYARWANDA_ENABLED (dev).
const RW_RULES: Rule[] = [
  {
    code: "chest_pain_breathing",
    label: "Chest pain with difficulty breathing",
    all: [/\bigituza\b/, /\b(guhumeka|sinshobora guhumeka|kubura umwuka)\b/],
  },
  {
    code: "unconscious_seizure",
    label: "Loss of consciousness or a seizure",
    all: [/\b(nataye ubwenge|guta ubwenge|igicuri)\b/],
  },
  {
    code: "self_harm",
    label: "Thoughts of suicide or self-harm",
    all: [/\b(kwiyahura|kwiyica)\b/],
  },
  {
    code: "severe_bleeding",
    label: "Heavy bleeding",
    all: [/\b(kuva amaraso menshi|amaraso adahagarara)\b/],
  },
];

const NEGATION =
  /\b(no|not|never|without|denies|deny|don'?t have|haven'?t had|nta)\s+(\w+\s+){0,2}$/;

function negated(text: string, index: number) {
  return NEGATION.test(text.slice(Math.max(0, index - 40), index));
}

function matches(text: string, re: RegExp) {
  const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of text.matchAll(global)) if (!negated(text, m.index ?? 0)) return true;
  return false;
}

/** Returns the first red flag found in a patient's message, or null. */
export function screenForRedFlags(message: string, locale: "en" | "rw" = "en"): RedFlag | null {
  const text = message.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ");
  const rules = locale === "rw" ? [...RW_RULES, ...EN_RULES] : EN_RULES;
  for (const rule of rules) {
    if (rule.all.every((re) => matches(text, re))) return { code: rule.code, label: rule.label };
  }
  return null;
}
