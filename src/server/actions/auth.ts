"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { publicEnv } from "@/lib/env";
import { clearIdleClock, identityHashes, startIdleClock } from "@/lib/auth/activity-cookie";
import { safeNextPath } from "@/lib/auth/redirect";
import { checkAuthRateLimit, recordSignInFailure } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isLocale, LOCALE_COOKIE } from "@/i18n/locales";
import { setLocaleCookie } from "@/i18n/cookie";
import type { ActionState } from "./types";

const email = z
  .email()
  .max(254)
  .transform((v) => v.trim().toLowerCase());

const strongPassword = z.string().min(10).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/);

function authErrorKey(code: string | undefined): string {
  switch (code) {
    case "invalid_credentials":
      return "errors.invalidCredentials";
    case "email_not_confirmed":
      return "errors.emailNotConfirmed";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return "errors.rateLimited";
    case "weak_password":
      return "errors.weakPassword";
    default:
      return "errors.generic";
  }
}

// -----------------------------------------------------------------------------
// Sign in
// -----------------------------------------------------------------------------
export async function signIn(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z
    .object({ email, password: z.string().min(1).max(128) })
    .safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: "errors.invalidCredentials" };

  // D55: refuse early after repeated failures for this account or address.
  const ids = await identityHashes(parsed.data.email);
  if (!(await checkAuthRateLimit("sign_in", ids.emailHash, ids.ipHash))) {
    return { error: "errors.rateLimited" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error || !data.user) {
    if (error?.code === "invalid_credentials") await recordSignInFailure(ids.emailHash, ids.ipHash);
    return { error: authErrorKey(error?.code) };
  }
  await startIdleClock(data.user.id);

  // Carry the profile's language into the locale cookie (i18n, ARCHITECTURE §2).
  const { data: profile } = await supabase
    .from("profiles")
    .select("preferred_locale")
    .eq("id", data.user.id)
    .single();
  if (profile && isLocale(profile.preferred_locale))
    await setLocaleCookie(profile.preferred_locale);

  redirect(safeNextPath(formData.get("next")));
}

// -----------------------------------------------------------------------------
// Patient self-registration (doctors and staff are invited, never self-register)
// -----------------------------------------------------------------------------
export async function signUp(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const raw = {
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  };

  const fieldErrors: Record<string, string> = {};
  const fullName = z.string().trim().min(2).max(200).safeParse(raw.fullName);
  if (!fullName.success) fieldErrors.fullName = "errors.nameRequired";
  const parsedEmail = email.safeParse(raw.email);
  if (!parsedEmail.success) fieldErrors.email = "errors.invalidEmail";
  const password = strongPassword.safeParse(raw.password);
  if (!password.success) fieldErrors.password = "errors.weakPassword";
  else if (raw.password !== raw.confirmPassword)
    fieldErrors.confirmPassword = "errors.passwordMismatch";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  const ids = await identityHashes(parsedEmail.data!);
  if (!(await checkAuthRateLimit("sign_up", ids.emailHash, ids.ipHash))) {
    return { error: "errors.rateLimited" };
  }

  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email: parsedEmail.data!,
    password: password.data!,
    options: {
      emailRedirectTo: `${publicEnv.NEXT_PUBLIC_SITE_URL}/auth/callback?next=/onboarding`,
      data: {
        full_name: fullName.data,
        preferred_locale: isLocale(cookieLocale) ? cookieLocale : "en",
      },
    },
  });

  // Do not reveal whether the address already has an account.
  if (error && error.code !== "user_already_exists") return { error: authErrorKey(error.code) };
  redirect("/check-email");
}

// -----------------------------------------------------------------------------
// Sign out
// -----------------------------------------------------------------------------
export async function signOut() {
  const supabase = await createClient();
  // D52: the user's open chart sessions close with the sign-out.
  await supabase.rpc("close_my_chart_sessions");
  await supabase.auth.signOut();
  await clearIdleClock();
  redirect("/login");
}

// -----------------------------------------------------------------------------
// Password reset
// -----------------------------------------------------------------------------
export async function requestPasswordReset(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = email.safeParse(formData.get("email"));
  if (!parsed.success) return { fieldErrors: { email: "errors.invalidEmail" } };

  const ids = await identityHashes(parsed.data);
  if (!(await checkAuthRateLimit("password_reset", ids.emailHash, ids.ipHash))) {
    return { error: "errors.rateLimited" };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, {
    redirectTo: `${publicEnv.NEXT_PUBLIC_SITE_URL}/auth/callback?next=/reset-password`,
  });
  if (error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return { error: "errors.rateLimited" };
  }
  // Same response whether or not the account exists.
  return { success: "forgotSent" };
}

export async function updatePassword(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const password = strongPassword.safeParse(formData.get("password"));
  if (!password.success) return { fieldErrors: { password: "errors.weakPassword" } };
  if (formData.get("password") !== formData.get("confirmPassword")) {
    return { fieldErrors: { confirmPassword: "errors.passwordMismatch" } };
  }

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) return { error: "linkInvalid" };

  const { error } = await supabase.auth.updateUser({ password: password.data });
  if (error) return { error: authErrorKey(error.code) };
  redirect("/dashboard");
}
