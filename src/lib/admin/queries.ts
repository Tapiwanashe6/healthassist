import "server-only";
import type { LicenceStatus } from "@/components/staff/licence-status-badge";
import { createClient } from "@/lib/supabase/server";

export type DoctorRow = {
  userId: string;
  fullName: string;
  specialty: string | null;
  department: string | null;
  departmentId: string | null;
  membershipStatus: "active" | "suspended" | "invited";
  licenceStatus: LicenceStatus | null;
  latestLicenceId: string | null;
};

/** Doctors of a hospital with the status of their most recent licence (RLS-scoped). */
export async function listHospitalDoctors(hospitalId: string): Promise<DoctorRow[]> {
  const supabase = await createClient();
  const { data: members, error } = await supabase
    .from("hospital_memberships")
    .select(
      "user_id, status, department_id, profile:profiles!hospital_memberships_user_id_fkey(full_name), department:departments(name)",
    )
    .eq("hospital_id", hospitalId)
    .eq("role", "doctor")
    .order("created_at");
  if (error) throw new Error("Could not load doctors");

  const ids = members.map((m) => m.user_id);
  const [{ data: profiles }, { data: licences }] = await Promise.all([
    ids.length
      ? supabase.from("doctor_profiles").select("user_id, specialty").in("user_id", ids)
      : { data: [] },
    ids.length
      ? supabase
          .from("doctor_licence_overview")
          .select("id, doctor_id, status, submitted_at")
          .in("doctor_id", ids)
          .order("submitted_at", { ascending: false })
      : { data: [] },
  ]);

  return members.map((m) => {
    const latest = licences?.find((l) => l.doctor_id === m.user_id);
    return {
      userId: m.user_id,
      fullName: m.profile?.full_name ?? "—",
      specialty: profiles?.find((p) => p.user_id === m.user_id)?.specialty ?? null,
      department: m.department?.name ?? null,
      departmentId: m.department_id,
      membershipStatus: m.status,
      licenceStatus: (latest?.status as LicenceStatus | undefined) ?? null,
      latestLicenceId: latest?.id ?? null,
    };
  });
}
