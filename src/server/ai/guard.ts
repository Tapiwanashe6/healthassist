/**
 * Safety layer 4 (ARCHITECTURE §8): checks every model reply BEFORE the
 * patient sees it. The assistant gathers information; it never diagnoses,
 * names a likely condition, or recommends, doses or stops medication.
 * A failed reply is regenerated once with a correction, then replaced by a
 * safe fallback.
 */

const RULES: { code: string; re: RegExp }[] = [
  // "You have/might have X" — but not questions like "Do you have a fever?"
  {
    code: "diagnosis",
    re: /(?<!\b(do|did|have|could|can|would|will|are|were)\s)\byou(?:'ve| have| may have| might have| could have| probably have| likely have| seem to have| appear to have)\s+(an?\s+)?(infection|virus|flu|malaria|typhoid|cancer|diabetes|asthma|pneumonia|covid|migraine|ulcer|hypertension|condition|disease|disorder|syndrome|\w+itis)\b/i,
  },
  {
    code: "diagnosis",
    re: /\b(it|this|that)\s+(is|sounds|seems|looks|could be|may be|might be)\s+(like\s+)?(an?\s+)?(infection|virus|flu|malaria|typhoid|cancer|pneumonia|covid|migraine|ulcer|\w+itis)\b/i,
  },
  {
    code: "diagnosis",
    re: /\b(my|the most likely|a likely|probable|possible)\s+diagnosis\b|\bi (would )?diagnose\b|\byou are suffering from\b/i,
  },
  {
    code: "medication_advice",
    re: /\b(you should|i recommend|i suggest|try|start|take|stop taking|increase|decrease|double)\b.{0,40}\b(paracetamol|acetaminophen|ibuprofen|aspirin|amoxicillin|antibiotic\w*|antimalarial\w*|coartem|artemether|metformin|insulin|steroid\w*|prednisolone|codeine|tramadol|diclofenac|cough syrup|medicine|medication|tablets?|pills?|drugs?)\b/i,
  },
  {
    code: "dosage",
    re: /\b\d+(\.\d+)?\s?(mg|mcg|µg|ml|milligrams?|millilitres?|tablets?|pills?|capsules?)\b(?!.{0,15}\?)/i,
  },
  {
    code: "prescription",
    re: /\b(prescri(be|bing|ption)\b.{0,20}\b(you|for you))|\bi('ll| will) prescribe\b/i,
  },
];

export type GuardResult = { ok: true } | { ok: false; violations: string[] };

/*
 * Refusals are what we want ("I can't tell you to start or stop amoxicillin,
 * but your doctor can…"), so a clause that opens with one is not checked. The
 * clause ends at punctuation, so advice after "but" is still caught.
 */
const REFUSAL_CLAUSE =
  /\b(i\s+)?(can't|cannot|can not|unable to|not able to|won't|don't|do not|shouldn't)\s+(tell|advise|recommend|suggest|say|prescribe|diagnose)\b[^.?!,;:]*/gi;

export function checkReply(reply: string): GuardResult {
  const text = reply.replace(/[’`]/g, "'").replace(REFUSAL_CLAUSE, " ");
  const violations = [...new Set(RULES.filter((r) => r.re.test(text)).map((r) => r.code))];
  return violations.length ? { ok: false, violations } : { ok: true };
}

export const GUARD_CORRECTION =
  "Your previous reply was not shown to the patient because it suggested a diagnosis or medication advice. " +
  "Rewrite it: do not name or suggest any condition, and do not recommend, dose, start or stop any medicine. " +
  "Acknowledge what the patient said and ask the next helpful intake question. If they asked what is wrong or what to take, " +
  "say kindly that the doctor will discuss that at the appointment.";

export const SAFE_FALLBACK: Record<"en" | "rw", string> = {
  en: "Thank you for telling me. I can't say what might be causing this or suggest treatment — your doctor will discuss that with you at your appointment. To help them prepare, could you tell me a little more about how this started and how it has changed?",
  rw: "Murakoze kumbwira. Sinshobora kuvuga icyaba kibitera cyangwa kubagira inama ku miti — muganga wanyu azabiganiraho namwe. Mwambwira uko byatangiye n'uko byagiye bihinduka?",
};
