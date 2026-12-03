import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";
import { getSupabaseSecretKey } from "@/lib/env.server";

/**
 * The ONLY use of the secret (service-role) key (ARCHITECTURE §2, D19).
 * It sends invitation emails and nothing else: authorization and the audit
 * record happen beforehand in create_staff_invitation(), as the signed-in admin.
 *
 * Returns "sent" for a new account, or "existing_account" when the address
 * already has one (that person sees the invitation after signing in).
 */
export async function sendInvitationEmail(
  email: string,
  fullName: string,
): Promise<"sent" | "existing_account"> {
  const admin = createClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, getSupabaseSecretKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { full_name: fullName },
  });
  if (!error) return "sent";
  if (error.code === "email_exists" || error.status === 422) return "existing_account";
  throw new Error("Invitation email could not be sent");
}
