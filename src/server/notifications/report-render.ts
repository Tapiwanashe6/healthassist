/**
 * D68: what the data protection officer receives. Hashes and counts only:
 * never a name, record number, hospital name, message or clinical detail.
 * Every value is printed from a fixed list of keys, as a number or a
 * hex hash or a date, so nothing else can get in.
 */
export type OperatorReport = { kind: "audit_anchor" | "weekly"; body: Record<string, unknown> };

const WEEKLY_LINES: [string, string][] = [
  ["emergency_accesses", "Emergency accesses opened"],
  ["emergency_unjustified", "Emergency accesses reviewed as unjustified"],
  ["emergency_unreviewed", "Emergency accesses still waiting for review"],
  ["data_requests_open", "Data-protection requests open"],
  ["data_requests_overdue", "Data-protection requests overdue"],
  ["security_alerts_unacknowledged", "Security alerts not yet acknowledged"],
  ["fhir_clients_active", "Hospital systems connected (FHIR)"],
  ["fhir_requests", "Requests from hospital systems"],
  ["fhir_patients", "Patients whose records hospital systems read"],
  ["deliveries_failed", "Email and text messages that failed"],
  ["last_anchor_seq", "Last audit anchor (entry number)"],
];

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? String(v) : "0");
const hash = (v: unknown) => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v : "(invalid)");
const when = (v: unknown) => {
  const d = typeof v === "string" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : "(unknown)";
};
const ALERT_KIND = /^[a-z_]{1,40}$/;
const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function renderOperatorReport(r: OperatorReport): {
  subject: string;
  text: string;
  html: string;
} {
  let subject: string;
  let lines: string[];
  if (r.kind === "audit_anchor") {
    subject = `HealthAssist audit anchor ${num(r.body.chain_seq)}`;
    lines = [
      "Keep this email. It records the state of the HealthAssist audit log so that later changes can be detected.",
      "",
      `Entry number: ${num(r.body.chain_seq)}`,
      `Entry hash (SHA-256): ${hash(r.body.row_hash)}`,
      `Recorded at: ${when(r.body.anchored_at)}`,
      "",
      "To check: a platform administrator opens Security in HealthAssist; the audit chain check compares every anchor.",
    ];
  } else {
    subject = "HealthAssist weekly report";
    const alerts =
      r.body.security_alerts && typeof r.body.security_alerts === "object"
        ? Object.entries(r.body.security_alerts as Record<string, unknown>)
            .filter(([k]) => ALERT_KIND.test(k))
            .map(([k, v]) => `  ${k}: ${num(v)}`)
        : [];
    lines = [
      `Period: ${when(r.body.period_start)} to ${when(r.body.period_end)}`,
      "Counts only; details are in HealthAssist.",
      "",
      ...WEEKLY_LINES.map(([k, label]) => `${label}: ${num(r.body[k])}`),
      "",
      "Security alerts raised, by kind:",
      ...(alerts.length ? alerts : ["  none"]),
    ];
  }
  const text = lines.join("\n");
  const html = `<pre style="font-family:monospace;white-space:pre-wrap">${escape(text)}</pre>`;
  return { subject, text, html };
}
