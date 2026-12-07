import "server-only";
import { z } from "zod";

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
