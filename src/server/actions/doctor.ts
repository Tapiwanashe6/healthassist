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
  await requireWorkspace("doctor");
  const specialty = z
    .string()
    .trim()
    .max(120)
    .safeParse(field(formData, "specialty") ?? "");
  if (!specialty.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("save_my_doctor_profile", { p_specialty: specialty.data });
  if (error) return { error: errorKey(error) };
  revalidatePath("/doctor", "layout");
  return { success: "doctor.profileSaved" };
}
