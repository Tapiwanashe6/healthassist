import "server-only";
import { z } from "zod";
import { secretsFor } from "@/lib/security/rotation";

/**
 * Server-only secrets. Read lazily so pages that never need them still build
 * and run without them.
 */
export function getSupabaseSecretKey(): string {
  return z
    .string()
    .min(20, "SUPABASE_SECRET_KEY is not configured")
    .parse(process.env.SUPABASE_SECRET_KEY);
}

/**
 * D52/D55: key for signing the idle-activity cookie and for hashing emails and
 * IP addresses before they reach the rate limiter. At least 32 characters;
 * generate with `openssl rand -hex 32`. Never committed; CI makes a fresh one
 * per run.
 */
export function getAppSigningSecret(): string {
  return z
    .string()
    .min(32, "APP_SIGNING_SECRET is not configured (openssl rand -hex 32)")
    .parse(process.env.APP_SIGNING_SECRET);
}

/**
 * D67: every APP_SIGNING_SECRET value that may verify a signature: the
 * current one first, then the previous one during a stated overlap.
 * Always sign with getAppSigningSecret().
 */
export function getAppSigningSecrets(): string[] {
  return [getAppSigningSecret(), ...secretsFor(process.env, "APP_SIGNING_SECRET").slice(1)];
}

/** D53: which malware scanner checks uploads. Unset = uploads are refused. */
export function getScannerConfig():
  { kind: "clamav"; host: string; port: number } | { kind: "test" } | null {
  const kind = process.env.MALWARE_SCANNER;
  if (kind === "test") return { kind: "test" };
  if (kind === "clamav") {
    return {
      kind: "clamav",
      host: z
        .string()
        .min(1)
        .parse(process.env.CLAMAV_HOST ?? "127.0.0.1"),
      port: z.coerce
        .number()
        .int()
        .min(1)
        .max(65535)
        .parse(process.env.CLAMAV_PORT ?? "3310"),
    };
  }
  return null;
}

/** D58: the bearer secret the notification worker route requires. 32+ characters. */
export function getDeliveryWorkerSecret(): string | null {
  const v = process.env.DELIVERY_WORKER_SECRET;
  return v && v.length >= 32 ? v : null;
}

/** D67: the worker secret and, during a rotation, the previous one. */
export function getDeliveryWorkerSecrets(): string[] {
  return secretsFor(process.env, "DELIVERY_WORKER_SECRET");
}

export type EmailConfig = {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
};

/** D59: SMTP for notification email. Unset = email is not sent (deliveries are skipped). */
export function getEmailConfig(): EmailConfig | null {
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  return {
    host,
    port: z.coerce
      .number()
      .int()
      .min(1)
      .max(65535)
      .parse(process.env.SMTP_PORT ?? "587"),
    secure: process.env.SMTP_SECURE === "true",
    user: process.env.SMTP_USER || undefined,
    pass: process.env.SMTP_PASS || undefined,
    from: z
      .string()
      .min(3)
      .parse(process.env.EMAIL_FROM ?? "HealthAssist <no-reply@healthassist.example>"),
  };
}

export type SmsConfig =
  | { kind: "test" }
  | { kind: "africastalking"; username: string; apiKey: string; senderId?: string };

/**
 * D59: the SMS provider. "test" delivers into the local mail catcher (development
 * and CI only). Unset = text messages are turned off (fail closed).
 */
export function getSmsConfig(): SmsConfig | null {
  const kind = process.env.SMS_PROVIDER;
  if (kind === "test") return { kind: "test" };
  if (kind === "africastalking") {
    const username = process.env.AT_USERNAME;
    const apiKey = process.env.AT_API_KEY;
    if (!username || !apiKey) return null;
    return { kind, username, apiKey, senderId: process.env.AT_SENDER_ID || undefined };
  }
  return null;
}

/**
 * D68: where audit anchors and the weekly report go. Unset = the platform
 * administrators' addresses.
 */
export function getDpoEmail(): string | null {
  const v = process.env.DPO_EMAIL?.trim();
  return v && z.email().safeParse(v).success ? v : null;
}
