"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { errorKey } from "@/lib/errors";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

export async function saveDoctorProfile(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const viewer = await requireWorkspace("doctor");
  const specialty = z
    .string()
    .trim()
    .max(120)
    .safeParse(field(formData, "specialty") ?? "");
  if (!specialty.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  // Not an upsert: ON CONFLICT DO UPDATE would also set user_id, which doctors
  // are (deliberately) not granted UPDATE on.
  const { data: existing } = await supabase
    .from("doctor_profiles")
    .select("user_id")
    .eq("user_id", viewer.userId)
    .maybeSingle();
  const value = specialty.data || null;
  const { error } = existing
    ? await supabase
        .from("doctor_profiles")
        .update({ specialty: value })
        .eq("user_id", viewer.userId)
    : await supabase.from("doctor_profiles").insert({ user_id: viewer.userId, specialty: value });
  if (error) return { error: errorKey(error) };
  revalidatePath("/doctor", "layout");
  return { success: "doctor.profileSaved" };
}
