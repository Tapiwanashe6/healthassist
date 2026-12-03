"use server";

import { revalidatePath } from "next/cache";
import { isLocale } from "@/i18n/locales";
import { setLocaleCookie } from "@/i18n/cookie";
import { getViewer } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/** Changes the interface language; persisted on the profile when signed in. */
export async function changeLocale(locale: string) {
  if (!isLocale(locale)) return;
  await setLocaleCookie(locale);

  const viewer = await getViewer();
  if (viewer) {
    const supabase = await createClient();
    await supabase.from("profiles").update({ preferred_locale: locale }).eq("id", viewer.userId);
  }
  revalidatePath("/", "layout");
}
