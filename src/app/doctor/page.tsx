import { AlertTriangle, CalendarClock, ClipboardList, FolderOpen, Users } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard, StatCard } from "@/components/layout/section-card";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Doctor dashboard" };

export default async function DoctorDashboard() {
  const viewer = await requireWorkspace("doctor");
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("doctor"), getFormatter()]);
  const now = new Date().toISOString();

  const [{ data: assignments }, { count: openCharts }] = await Promise.all([
    supabase
      .from("care_assignments")
      .select(
        "id, starts_at, hospital_id, patient:patient_profiles!care_assignments_patient_id_fkey(id, full_name, date_of_birth)",
      )
      .eq("doctor_id", viewer.userId)
      .lte("starts_at", now)
      .or(`ends_at.is.null,ends_at.gt.${now}`)
      .order("starts_at", { ascending: false }),
    supabase
      .from("record_access_sessions")
      .select("id", { count: "exact", head: true })
      .eq("accessor_id", viewer.userId)
      .is("closed_at", null)
      .gt("expires_at", now),
  ]);

  // Patient identity is only visible where the doctor holds clinical access (RLS).
  const patients = (assignments ?? []).filter((a) => a.patient);
  const unverified = viewer.roles.doctor_hospitals.filter((h) => !h.clinical_access);

  return (
    <>
      <PageHeader title={t("greeting", { name: viewer.fullName })} description={t("subtitle")} />

      {unverified.map((h) => (
        <div
          key={h.id}
          role="status"
          className="border-warning/30 bg-warning-soft text-warning mb-6 flex items-start gap-3 rounded-xl border p-4"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">{t("verificationPendingTitle")}</p>
            <p className="text-sm">{t("verificationPendingBody", { hospital: h.name })}</p>
          </div>
        </div>
      ))}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("statPatients")} value={patients.length} icon={Users} />
        <StatCard label={t("statToday")} value={0} icon={CalendarClock} />
        <StatCard label={t("statPendingReports")} value={0} icon={ClipboardList} />
        <StatCard label={t("statOpenCharts")} value={openCharts ?? 0} icon={FolderOpen} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title={t("todayTitle")} icon={CalendarClock}>
          <EmptyState icon={CalendarClock} title={t("todayEmpty")} />
        </SectionCard>
        <SectionCard title={t("pendingReportsTitle")} icon={ClipboardList}>
          <EmptyState icon={ClipboardList} title={t("pendingReportsEmpty")} />
        </SectionCard>
        <SectionCard title={t("patientsTitle")} icon={Users} className="lg:col-span-2">
          {patients.length === 0 ? (
            <EmptyState icon={Users} title={t("patientsEmpty")} />
          ) : (
            <ul className="divide-y">
              {patients.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div>
                    <p className="font-medium">{a.patient!.full_name}</p>
                    <p className="text-muted-foreground text-sm">
                      {t("since", {
                        date: format.dateTime(new Date(a.starts_at), { dateStyle: "medium" }),
                      })}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}
