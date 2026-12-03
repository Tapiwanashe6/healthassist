import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireWorkspace, type Viewer } from "@/lib/auth/session";

export const ADMIN_HOSPITAL_COOKIE = "ha_admin_hospital";

export type AdminContext = {
  viewer: Viewer;
  hospital: { id: string; name: string; status: string } | null;
  isPlatformAdmin: boolean;
};

/**
 * The hospital an admin is currently managing. The cookie is only a
 * preference: it must name a hospital the viewer administers, and every
 * database call re-checks membership anyway.
 */
export async function getAdminContext(): Promise<AdminContext> {
  const viewer = await requireWorkspace("admin");
  const hospitals = viewer.roles.admin_hospitals;
  const preferred = (await cookies()).get(ADMIN_HOSPITAL_COOKIE)?.value;
  const hospital = hospitals.find((h) => h.id === preferred) ?? hospitals[0] ?? null;
  return { viewer, hospital, isPlatformAdmin: viewer.roles.is_platform_admin };
}

/** For pages that only make sense inside a hospital. */
export async function requireAdminHospital() {
  const ctx = await getAdminContext();
  if (!ctx.hospital) redirect("/admin");
  return ctx as AdminContext & { hospital: NonNullable<AdminContext["hospital"]> };
}
