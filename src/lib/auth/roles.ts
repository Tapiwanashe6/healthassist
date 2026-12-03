import { z } from "zod";

/** Shape returned by the get_my_roles() database function. */
const hospitalRef = z.object({ id: z.guid(), name: z.string(), status: z.string() });

export const rolesSchema = z.object({
  user_id: z.guid(),
  is_platform_admin: z.boolean(),
  patient_id: z.guid().nullable(),
  admin_hospitals: z.array(hospitalRef),
  doctor_hospitals: z.array(hospitalRef.extend({ clinical_access: z.boolean() })),
  /** Jurisdictions the user verifies licences for (platform role, D23). */
  licence_verifier_jurisdictions: z.array(z.string().length(2)).default([]),
});

export type Roles = z.infer<typeof rolesSchema>;
export type Workspace = "patient" | "doctor" | "admin" | "verification";

export const WORKSPACE_PATHS: Record<Workspace, `/${Workspace}`> = {
  patient: "/patient",
  doctor: "/doctor",
  admin: "/admin",
  verification: "/verification",
};

export function workspacesFor(roles: Roles): Workspace[] {
  const result: Workspace[] = [];
  if (roles.admin_hospitals.length > 0 || roles.is_platform_admin) result.push("admin");
  if (roles.licence_verifier_jurisdictions.length > 0) result.push("verification");
  if (roles.doctor_hospitals.length > 0) result.push("doctor");
  if (roles.patient_id) result.push("patient");
  return result;
}

/** Where a user lands after sign-in. Users with no role finish onboarding. */
export function homePathFor(roles: Roles): string {
  const [first] = workspacesFor(roles);
  return first ? WORKSPACE_PATHS[first] : "/onboarding";
}
