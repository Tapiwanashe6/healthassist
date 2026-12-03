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
