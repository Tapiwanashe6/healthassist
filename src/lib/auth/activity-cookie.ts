import "server-only";
import { cookies, headers } from "next/headers";
import { getAppSigningSecret } from "@/lib/env.server";
import { hmacHex } from "@/lib/security/signing";
import {
  DEFAULT_IDLE_MINUTES,
  IDLE_COOKIE,
  encodeActivity,
  idleCookieOptions,
} from "@/lib/security/idle";
import { createClient } from "@/lib/supabase/server";

/**
 * D52: starts the idle clock at sign-in (and after the second step) with the
 * user's own limit from their country's settings.
 */
export async function startIdleClock(userId: string) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_my_session_policy");
  const minutes = typeof data === "number" ? data : DEFAULT_IDLE_MINUTES;
  (await cookies()).set(
    IDLE_COOKIE,
    await encodeActivity(getAppSigningSecret(), { userId, lastSeen: Date.now(), minutes }),
    idleCookieOptions,
  );
}

export async function clearIdleClock() {
  (await cookies()).delete(IDLE_COOKIE);
}

/**
 * D55: keyed hashes of the email and the client address for the rate limiter.
 * The address is the first `x-forwarded-for` entry, which is only trustworthy
 * behind a proxy that sets it (documented in SECURITY_REVIEW.md).
 */
export async function identityHashes(email: string) {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  const secret = getAppSigningSecret();
  const [emailHash, ipHash] = await Promise.all([
    hmacHex(secret, `email:${email.trim().toLowerCase()}`),
    hmacHex(secret, `ip:${ip}`),
  ]);
  return { emailHash, ipHash };
}
