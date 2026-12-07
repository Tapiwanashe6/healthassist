import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { getEmailConfig, getSmsConfig, type EmailConfig } from "@/lib/env.server";

/**
 * D59: delivery providers. Email goes over SMTP (Mailpit in development and
 * CI; any SMTP service in production). Text messages go to Africa's Talking in
 * production, or into the mail catcher with SMS_PROVIDER=test. Errors are
 * reduced to short codes; provider text never reaches the database.
 */
export type SendResult = { outcome: "sent" } | { outcome: "retry" | "bounced"; code: string };

let transport: { key: string; t: Transporter } | null = null;

function mailer(config: EmailConfig): Transporter {
  const key = JSON.stringify(config);
  if (transport?.key !== key) {
    const local = /^(127\.0\.0\.1|localhost)$/.test(config.host);
    transport = {
      key,
      t: nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        // Outside a developer's machine the connection must be encrypted.
        requireTLS: !config.secure && !local,
        auth: config.user ? { user: config.user, pass: config.pass ?? "" } : undefined,
        connectionTimeout: 10_000,
        socketTimeout: 15_000,
      }),
    };
  }
  return transport.t;
}

export function classifySmtpError(err: unknown): SendResult {
  const code = (err as { responseCode?: number }).responseCode;
  // Mailbox unavailable or address rejected: permanent.
  if (typeof code === "number" && [550, 551, 553].includes(code)) {
    return { outcome: "bounced", code: "bounced" };
  }
  return { outcome: "retry", code: typeof code === "number" ? `smtp_${code}` : "smtp_unavailable" };
}

export async function sendEmail(args: {
  to: string;
  subject: string;
  text: string;
  html: string;
  oneClickUrl?: string;
}): Promise<SendResult> {
  const config = getEmailConfig();
  if (!config) return { outcome: "retry", code: "email_not_configured" };
  try {
    await mailer(config).sendMail({
      from: config.from,
      to: args.to,
      subject: args.subject,
      text: args.text,
      html: args.html,
      headers: args.oneClickUrl
        ? {
            "List-Unsubscribe": `<${args.oneClickUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          }
        : undefined,
    });
    return { outcome: "sent" };
  } catch (err) {
    return classifySmtpError(err);
  }
}

/** The address the test SMS provider writes to in the mail catcher. */
export const testSmsAddress = (phone: string) => `sms-${phone.replace(/\D/g, "")}@sms.test`;

export async function sendSms(phone: string, text: string): Promise<SendResult> {
  const config = getSmsConfig();
  if (!config) return { outcome: "retry", code: "sms_not_configured" };
  if (config.kind === "test") {
    return sendEmail({ to: testSmsAddress(phone), subject: "SMS", text, html: "" });
  }
  try {
    const body = new URLSearchParams({ username: config.username, to: phone, message: text });
    if (config.senderId) body.set("from", config.senderId);
    const res = await fetch("https://api.africastalking.com/version1/messaging", {
      method: "POST",
      headers: {
        apiKey: config.apiKey,
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { outcome: "retry", code: `sms_http_${res.status}` };
    const json = (await res.json()) as {
      SMSMessageData?: { Recipients?: { statusCode?: number }[] };
    };
    return classifyAfricasTalking(json.SMSMessageData?.Recipients?.[0]?.statusCode);
  } catch {
    return { outcome: "retry", code: "sms_unavailable" };
  }
}

/** 100–102 accepted; 403 invalid number and 404 unsupported route are permanent. */
export function classifyAfricasTalking(statusCode: number | undefined): SendResult {
  if (statusCode !== undefined && statusCode >= 100 && statusCode <= 102)
    return { outcome: "sent" };
  if (statusCode === 403 || statusCode === 404) return { outcome: "bounced", code: "bounced" };
  return { outcome: "retry", code: statusCode ? `sms_status_${statusCode}` : "sms_unavailable" };
}
