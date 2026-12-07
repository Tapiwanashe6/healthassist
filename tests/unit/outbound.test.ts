import { describe, expect, it, vi } from "vitest";
import en from "../../messages/en.json";

vi.mock("server-only", () => ({}));

const { templateKey, renderOutbound, renderPhoneCode, OUTBOUND_CATEGORIES } =
  await import("@/server/notifications/templates");
const { signUnsubscribe, verifyUnsubscribe } = await import("@/lib/security/unsubscribe");
const { classifySmtpError, classifyAfricasTalking, testSmsAddress } =
  await import("@/server/notifications/providers");
const { categoriesFor } = await import("@/lib/notification-settings");
const { describeNotification } = await import("@/lib/notifications");

const SECRET = "test-only-signing-secret-0123456789abcdef";
const USER = "00000000-0000-4000-a000-000000000021";
const SITE = "https://healthassist.example";

/** The same list as private.notification_category (tests 15_outbound_notifications). */
const DB_TEMPLATES: Record<string, string> = {
  "security.mfa_removed": "security",
  "security.alert": "security",
  "access.emergency_opened": "security",
  "access.emergency_reviewed": "security",
  "document.quarantined": "security",
  "message.received": "messages",
  "message.urgent": "messages",
  "message.closed": "messages",
  "encounter.signed": "record",
  "encounter.amended": "record",
  "result.released": "record",
  "appointment.scheduled": "appointments",
  "appointment.cancelled": "appointments",
  "data_request.received": "requests",
  "data_request.answered": "requests",
  "data_request.refusal_proposed": "requests",
  "emergency.review_needed": "work",
  "pre_consultation.shared": "work",
  "pre_consultation.urgent_advice": "work",
  "invitation.received": "account",
  "invitation.accepted": "account",
  "licence_verifier.granted": "account",
  "patient.registered_at_hospital": "account",
  "licence.verified": "account",
};

describe("outbound templates (D56)", () => {
  it("has a sentence for every type the database lets out", () => {
    const sentences = en.outbound.templates as Record<string, string>;
    for (const type of Object.keys(DB_TEMPLATES)) {
      const key = templateKey(type);
      expect(key, type).not.toBeNull();
      expect(sentences[key!], type).toBeTruthy();
    }
  });

  it("lets nothing else out", () => {
    for (const type of [
      "document.opened",
      "delivery.paused",
      "appointment",
      "message.received.x",
    ]) {
      expect(templateKey(type), type).toBeNull();
    }
  });

  it("uses only the database's categories", () => {
    expect(new Set(Object.values(DB_TEMPLATES))).toEqual(new Set(OUTBOUND_CATEGORIES));
  });

  it("never carries a placeholder (so no names or clinical text can be inserted)", () => {
    for (const sentence of Object.values(en.outbound.templates)) {
      expect(sentence).not.toMatch(/[{}]/);
    }
  });

  it("renders an email with a sign-in link and a one-category unsubscribe", () => {
    const m = renderOutbound({
      template: "result.released",
      category: "record",
      channel: "email",
      itemCount: 3,
      siteUrl: `${SITE}/`,
      unsubscribeUrl: `${SITE}/unsubscribe?t=abc`,
    });
    expect(m.subject).toBe("HealthAssist: A test result is ready to view.");
    expect(m.text).toContain(`${SITE}/dashboard`);
    expect(m.text).toContain("2 more updates like this are waiting.");
    expect(m.text).toContain(`${SITE}/unsubscribe?t=abc`);
    expect(m.text).toContain(`${SITE}/settings/notifications`);
    expect(m.html).toContain(`href="${SITE}/dashboard"`);
  });

  it("security emails say they can't be turned off and have no unsubscribe link", () => {
    const m = renderOutbound({
      template: "access.emergency_opened",
      category: "security",
      channel: "email",
      itemCount: 1,
      siteUrl: SITE,
      unsubscribeUrl: `${SITE}/unsubscribe?t=ignored`,
    });
    expect(m.text).toContain("can't be turned off");
    expect(m.text).not.toContain("unsubscribe?t=");
  });

  it("renders a short text message", () => {
    const m = renderOutbound({
      template: "message.received",
      category: "messages",
      channel: "sms",
      itemCount: 1,
      siteUrl: SITE,
    });
    expect(m.text).toBe(
      `HealthAssist: You have a new message. Sign in to see it: ${SITE}/dashboard`,
    );
    expect(m.text.length).toBeLessThanOrEqual(160);
  });

  it("escapes HTML in the email body", () => {
    const m = renderOutbound({
      template: "message.received",
      category: "messages",
      channel: "email",
      itemCount: 1,
      siteUrl: `${SITE}/"><script>`,
    });
    expect(m.html).not.toContain("<script>");
  });

  it("refuses an unknown template", () => {
    expect(() =>
      renderOutbound({
        template: "document.opened",
        category: "record",
        channel: "email",
        itemCount: 1,
        siteUrl: SITE,
      }),
    ).toThrow("unknown_template");
  });

  it("renders the phone verification code", () => {
    expect(renderPhoneCode("123456")).toContain("HealthAssist code: 123456.");
  });
});

describe("unsubscribe links (D60)", () => {
  it("round-trip for one person, category and channel", async () => {
    const token = await signUnsubscribe(SECRET, {
      userId: USER,
      category: "record",
      channel: "email",
    });
    expect(await verifyUnsubscribe(SECRET, token)).toEqual({
      userId: USER,
      category: "record",
      channel: "email",
    });
  });

  it("cannot be redirected to another category or person, or forged", async () => {
    const token = await signUnsubscribe(SECRET, {
      userId: USER,
      category: "record",
      channel: "email",
    });
    const [, , , sig] = token.split(".");
    expect(await verifyUnsubscribe(SECRET, `${USER}.messages.email.${sig}`)).toBeNull();
    expect(
      await verifyUnsubscribe(SECRET, `00000000-0000-4000-a000-000000000022.record.email.${sig}`),
    ).toBeNull();
    expect(await verifyUnsubscribe(`${SECRET}x`, token)).toBeNull();
    expect(await verifyUnsubscribe(SECRET, `${token}.extra`)).toBeNull();
    expect(await verifyUnsubscribe(SECRET, null)).toBeNull();
  });

  it("never covers security notices", async () => {
    const sig = "0".repeat(64);
    expect(await verifyUnsubscribe(SECRET, `${USER}.security.email.${sig}`)).toBeNull();
  });
});

describe("providers (D59)", () => {
  it("treats a rejected mailbox as a bounce and other errors as temporary", () => {
    expect(classifySmtpError({ responseCode: 550 })).toEqual({
      outcome: "bounced",
      code: "bounced",
    });
    expect(classifySmtpError({ responseCode: 421 })).toEqual({
      outcome: "retry",
      code: "smtp_421",
    });
    expect(classifySmtpError(new Error("ECONNREFUSED"))).toEqual({
      outcome: "retry",
      code: "smtp_unavailable",
    });
  });

  it("reads Africa's Talking status codes", () => {
    expect(classifyAfricasTalking(101)).toEqual({ outcome: "sent" });
    expect(classifyAfricasTalking(403)).toEqual({ outcome: "bounced", code: "bounced" });
    expect(classifyAfricasTalking(405)).toEqual({ outcome: "retry", code: "sms_status_405" });
    expect(classifyAfricasTalking(undefined)).toEqual({
      outcome: "retry",
      code: "sms_unavailable",
    });
  });

  it("addresses test text messages to the mail catcher", () => {
    expect(testSmsAddress("+250 788 000 123")).toBe("sms-250788000123@sms.test");
  });
});

describe("settings and in-app notice", () => {
  it("every workspace lists security first", () => {
    for (const w of ["patient", "doctor", "admin", "verification"] as const) {
      expect(categoriesFor(w)[0]).toBe("security");
    }
  });

  it("a paused channel links to the settings page", () => {
    expect(describeNotification("delivery.paused", { kind: "email" }, "patient")).toEqual({
      key: "delivery_paused",
      kind: "email",
      href: "/patient/notifications/settings",
    });
  });
});
