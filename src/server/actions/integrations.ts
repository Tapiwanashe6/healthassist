"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth/session";
import { errorKey } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { FHIR_TYPES } from "@/server/fhir/scopes";
import type { ActionState } from "./types";

/*
 * Phase 10 (D62). Each action runs as the signed-in admin; the database
 * functions check who may register (hospital admin), approve (platform
 * admin) or revoke (either), validate the key set and write the audit log.
 */

const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

export async function registerFhirClient(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("admin");
  const parsed = z
    .object({
      hospitalId: z.guid(),
      name: z.string().trim().min(3).max(120),
      jwks: z.string().trim().min(2).max(20000),
    })
    .safeParse({
      hospitalId: field(formData, "hospitalId"),
      name: field(formData, "name"),
      jwks: field(formData, "jwks"),
    });
  if (!parsed.success) {
    const which = parsed.error.issues[0]?.path[0];
    return {
      error:
        which === "name"
          ? "errors.fhir_client_name_required"
          : which === "jwks"
            ? "errors.invalid_jwks"
            : "errors.invalid_input",
    };
  }
  let jwks: unknown;
  try {
    jwks = JSON.parse(parsed.data.jwks);
  } catch {
    return { error: "errors.invalid_jwks" };
  }
  const chosen = formData
    .getAll("types")
    .filter(
      (t): t is string => typeof t === "string" && (FHIR_TYPES as readonly string[]).includes(t),
    );
  const types = formData.get("all") === "on" || chosen.length === 0 ? ["*"] : chosen;

  const supabase = await createClient();
  const { error } = await supabase.rpc("register_fhir_client", {
    p_hospital_id: parsed.data.hospitalId,
    p_name: parsed.data.name,
    p_jwks: jwks as never,
    p_resource_types: types,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/integrations");
  return { success: "integrations.registeredMessage" };
}

export async function approveFhirClient(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("admin");
  const id = z.guid().safeParse(field(formData, "clientId"));
  if (!id.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("approve_fhir_client", { p_client_id: id.data });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/integrations");
  return { success: "integrations.approved" };
}

export async function revokeFhirClient(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("admin");
  const parsed = z
    .object({ clientId: z.guid(), reason: z.string().trim().min(10).max(500) })
    .safeParse({ clientId: field(formData, "clientId"), reason: field(formData, "reason") });
  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.path[0] === "reason"
          ? "errors.revoke_reason_required"
          : "errors.invalid_input",
    };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_fhir_client", {
    p_client_id: parsed.data.clientId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/integrations");
  return { success: "integrations.revoked" };
}
