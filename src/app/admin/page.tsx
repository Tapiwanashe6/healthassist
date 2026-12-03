import { Activity, BadgeCheck, Building2, Clock, Layers, Stethoscope, Users } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard, StatCard } from "@/components/layout/section-card";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Administration" };

export default async function AdminDashboard() {
  const viewer = await requireWorkspace("admin");
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("admin"), getFormatter()]);

  // Multi-hospital switching arrives in Phase 2; show the first hospital for now.
  const hospital = viewer.roles.admin_hospitals[0];

  const hospitalsList = viewer.roles.is_platform_admin
    ? ((await supabase.from("hospitals").select("id, name, status").order("name")).data ?? [])
    : [];

  if (!hospital) {
    return (
      <>
        <PageHeader title={t("platformTitle")} />
        <SectionCard title={t("hospitalsTitle")} icon={Building2}>
          {hospitalsList.length === 0 ? (
            <EmptyState icon={Building2} title={t("noHospital")} />
          ) : (
            <HospitalList hospitals={hospitalsList} statusLabel={(s) => t(`hospitalStatus.${s}`)} />
          )}
        </SectionCard>
      </>
    );
  }

  const [{ data: departments }, { data: doctorMemberships }, { data: care }, { data: activity }] =
    await Promise.all([
      supabase
        .from("departments")
        .select("id, name, active")
        .eq("hospital_id", hospital.id)
        .order("name"),
      supabase
        .from("hospital_memberships")
        .select(
          "user_id, status, profile:profiles!hospital_memberships_user_id_fkey(full_name), department:departments(name)",
        )
        .eq("hospital_id", hospital.id)
        .eq("role", "doctor")
        .order("created_at"),
      supabase.from("care_assignments").select("patient_id").eq("hospital_id", hospital.id),
      supabase
        .from("audit_logs")
        .select("id, action, created_at, actor:profiles!audit_logs_actor_id_fkey(full_name)")
        .eq("hospital_id", hospital.id)
        .order("created_at", { ascending: false })
        .limit(8),
    ]);

  const doctorIds = (doctorMemberships ?? []).map((m) => m.user_id);
  const { data: doctorProfiles } = doctorIds.length
    ? await supabase
        .from("doctor_profiles")
        .select("user_id, specialty, license_verified_at")
        .in("user_id", doctorIds)
    : { data: [] };

  const patientCount = new Set((care ?? []).map((c) => c.patient_id)).size;

  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle", { hospital: hospital.name })} />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("statPatients")} value={patientCount} icon={Users} />
        <StatCard
          label={t("statDoctors")}
          value={doctorMemberships?.length ?? 0}
          icon={Stethoscope}
        />
        <StatCard label={t("statDepartments")} value={departments?.length ?? 0} icon={Layers} />
        <StatCard label={t("statConsultations")} value={0} icon={Activity} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title={t("doctorsTitle")} icon={Stethoscope} className="lg:col-span-2">
          {!doctorMemberships?.length ? (
            <EmptyState icon={Stethoscope} title={t("doctorsEmpty")} />
          ) : (
            <ul className="divide-y">
              {doctorMemberships.map((m) => {
                const dp = doctorProfiles?.find((d) => d.user_id === m.user_id);
                const verified = Boolean(dp?.license_verified_at);
                return (
                  <li
                    key={m.user_id}
                    className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div>
                      <p className="font-medium">{m.profile?.full_name}</p>
                      <p className="text-muted-foreground text-sm">
                        {[...new Set([dp?.specialty, m.department?.name].filter(Boolean))].join(
                          " · ",
                        )}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
                        verified ? "bg-success-soft text-success" : "bg-warning-soft text-warning",
                      )}
                    >
                      {verified ? (
                        <BadgeCheck className="size-3" aria-hidden="true" />
                      ) : (
                        <Clock className="size-3" aria-hidden="true" />
                      )}
                      {verified ? t("licenseVerified") : t("licensePending")}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={t("departmentsTitle")} icon={Layers}>
          {!departments?.length ? (
            <EmptyState icon={Layers} title={t("departmentsEmpty")} />
          ) : (
            <ul className="space-y-2">
              {departments.map((d) => (
                <li key={d.id} className="bg-muted rounded-lg px-3 py-2 text-sm font-medium">
                  {d.name}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={t("activityTitle")} icon={Activity} className="lg:col-span-3">
          {!activity?.length ? (
            <EmptyState icon={Activity} title={t("activityEmpty")} />
          ) : (
            <ul className="divide-y text-sm">
              {activity.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                >
                  <span>
                    <code className="bg-muted rounded px-1.5 py-0.5 text-xs">{a.action}</code>
                    {a.actor?.full_name && (
                      <span className="text-muted-foreground ml-2">{a.actor.full_name}</span>
                    )}
                  </span>
                  <time className="text-muted-foreground" dateTime={a.created_at}>
                    {format.dateTime(new Date(a.created_at), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        {hospitalsList.length > 0 && (
          <SectionCard title={t("hospitalsTitle")} icon={Building2} className="lg:col-span-3">
            <HospitalList hospitals={hospitalsList} statusLabel={(s) => t(`hospitalStatus.${s}`)} />
          </SectionCard>
        )}
      </div>
    </>
  );
}

function HospitalList({
  hospitals,
  statusLabel,
}: {
  hospitals: { id: string; name: string; status: string }[];
  statusLabel: (status: string) => string;
}) {
  return (
    <ul className="divide-y">
      {hospitals.map((h) => (
        <li key={h.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
          <span className="font-medium">{h.name}</span>
          <span className="bg-muted rounded-full px-2.5 py-0.5 text-xs font-medium">
            {statusLabel(h.status)}
          </span>
        </li>
      ))}
    </ul>
  );
}
