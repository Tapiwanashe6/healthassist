import { createTranslator } from "next-intl";
import en from "../../../messages/en.json";

/**
 * D56: what an email or text message says. Each notification type maps to one
 * fixed sentence per language: a category of event and a sign-in link, never
 * clinical details, patient names or hospital names. The database holds the
 * same list (private.notification_category) and refuses any other template.
 */
export const OUTBOUND_CATEGORIES = [
  "security",
  "messages",
  "record",
  "appointments",
  "requests",
  "work",
  "account",
] as const;
export type OutboundCategory = (typeof OUTBOUND_CATEGORIES)[number];
export type OutboundChannel = "email" | "sms";

const EXACT: Record<string, string> = {
  "security.mfa_removed": "security_mfa_removed",
  "security.alert": "security_alert",
  "access.emergency_opened": "access_emergency_opened",
  "access.emergency_reviewed": "access_emergency_reviewed",
  "document.quarantined": "document_quarantined",
  "message.received": "message_received",
  "message.urgent": "message_urgent",
  "message.closed": "message_closed",
  "encounter.signed": "encounter_signed",
  "encounter.amended": "encounter_amended",
  "result.released": "result_released",
  "data_request.received": "data_request_received",
  "data_request.answered": "data_request_answered",
  "data_request.refusal_proposed": "data_request_refusal_proposed",
  "emergency.review_needed": "emergency_review_needed",
  "pre_consultation.shared": "pre_consultation_shared",
  "pre_consultation.urgent_advice": "pre_consultation_urgent_advice",
  "invitation.received": "invitation_received",
  "invitation.accepted": "invitation_accepted",
  "licence_verifier.granted": "licence_verifier_granted",
  "patient.registered_at_hospital": "patient_registered_at_hospital",
};

/** The catalogue key for a notification type, or null if it never leaves the app. */
export function templateKey(type: string): string | null {
  if (EXACT[type]) return EXACT[type];
  if (/^appointment\.[a-z_]+$/.test(type)) return "appointment";
  if (/^licence\.[a-z_]+$/.test(type)) return "licence";
  return null;
}

type Messages = typeof en;

function translator(locale: string, messages: Messages) {
  return createTranslator({ locale, messages, namespace: "outbound" });
}

export type RenderInput = {
  template: string;
  category: OutboundCategory;
  channel: OutboundChannel;
  itemCount: number;
  siteUrl: string;
  /** Signed one-click link; absent for security notices (they can't be turned off). */
  unsubscribeUrl?: string;
  locale?: string;
  messages?: Messages;
};

export type Rendered = { subject: string; text: string; html: string };

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderOutbound(input: RenderInput): Rendered {
  const key = templateKey(input.template);
  if (!key) throw new Error("unknown_template");
  const t = translator(input.locale ?? "en", input.messages ?? en);
  const summary = t(`templates.${key}` as never);
  const more = input.itemCount > 1 ? t("more", { count: input.itemCount - 1 }) : "";
  const signInUrl = `${input.siteUrl.replace(/\/$/, "")}/dashboard`;
  const settingsUrl = `${input.siteUrl.replace(/\/$/, "")}/settings/notifications`;
  const subject = t("subject", { summary });

  if (input.channel === "sms") {
    const text = [t("smsPrefix"), summary, more, t("signIn", { url: signInUrl })]
      .filter(Boolean)
      .join(" ");
    return { subject, text, html: "" };
  }

  const footer = [
    t("privacyNote"),
    input.category === "security"
      ? t("securityNote")
      : input.unsubscribeUrl
        ? t("unsubscribe", { url: input.unsubscribeUrl })
        : "",
    t("manage", { url: settingsUrl }),
  ].filter(Boolean);
  const body = [summary, more, t("signIn", { url: signInUrl })].filter(Boolean);
  const text = [...body, "", "—", ...footer].join("\n");
  const html = [
    `<p>${escapeHtml(summary)}</p>`,
    more && `<p>${escapeHtml(more)}</p>`,
    `<p><a href="${escapeHtml(signInUrl)}">${escapeHtml(t("signInLink"))}</a></p>`,
    `<hr><p style="color:#555;font-size:12px">${footer.map(escapeHtml).join("<br>")}</p>`,
  ]
    .filter(Boolean)
    .join("\n");
  return { subject, text, html };
}

/** The phone verification text (D57). */
export function renderPhoneCode(code: string, locale = "en", messages: Messages = en): string {
  return translator(locale, messages)("phoneCode", { code });
}
