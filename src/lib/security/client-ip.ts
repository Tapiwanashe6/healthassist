import "server-only";
import { getAppSigningSecret } from "@/lib/env.server";
import { hmacHex } from "./signing";

/**
 * D70: a keyed hash of the caller's address for per-address limits (the same
 * form as the sign-in limiter, D55). The address is the first
 * `x-forwarded-for` entry, trustworthy only behind a proxy that sets it.
 */
export async function clientIpHash(headers: Headers): Promise<string> {
  const ip =
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown";
  return hmacHex(getAppSigningSecret(), `ip:${ip}`);
}
