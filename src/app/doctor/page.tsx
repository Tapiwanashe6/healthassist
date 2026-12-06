import Link from "next/link";
import {
  AlertTriangle,
  CalendarClock,
  ClipboardList,
  FilePen,
  FolderOpen,
  Users,
} from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  DoctorAppointmentList,
  type DoctorAppointment,
} from "@/components/appointments/doctor-appointment-list";
import { WorkloadCard } from "@/components/insights/workload-card";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard, StatCard } from "@/components/layout/section-card";
import { localDate, requestTime } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { PendingInvitations } from "@/components/staff/pending-invitations";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Doctor dashboard" };

export default async function DoctorDashboard() {
  const viewer = await requireWorkspace("doctor");
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("doctor"), getFormatter()]);
  const now = new Date().toISOString();

  const [
    { data: assignments },
    { count: openCharts },
    { data: licences },
    { data: schedule },
    { data: drafts },
  ] = await Promise.all([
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
    supabase
      .from("doctor_licence_overview")
      .select("status")
      .eq("doctor_id", viewer.userId)
      .order("submitted_at", { ascending: false }),
    supabase.rpc("get_doctor_appointments", {
      p_from: new Date(requestTime() - 86400000).toISOString(),
      p_to: new Date(requestTime() + 14 * 86400000).toISOString(),
    }),
    // RLS: a doctor sees only their own drafts (D32).
    supabase
      .from("encounters")
      .select("id, started_at, patient:patient_profiles!encounters_patient_id_fkey(full_name)")
      .eq("doctor_id", viewer.userId)
      .eq("status", "draft")
      .order("started_at", { ascending: false })
      .limit(20),
  ]);
  // Summaries patients have shared (and not revoked) for upcoming visits.
  const reports = ((schedule ?? []) as DoctorAppointment[]).filter(
    (a) =>
      !!a.shared_report_id &&
      ["scheduled", "checked_in", "in_progress"].includes(a.status) &&
      Date.parse(a.ends_at) > requestTime(),
  );
  const todays = ((schedule ?? []) as DoctorAppointment[]).filter(
    (a) =>
      a.status !== "cancelled" &&
      localDate(a.timezone, new Date(a.starts_at)) === localDate(a.timezone),
  );

  // Patient identity is only visible where the doctor holds clinical access (RLS).
  const patients = (assignments ?? []).filter((a) => a.patient);
  // Any verified, unexpired licence grants clinical access; otherwise explain why not.
  const statuses = (licences ?? []).map((l) => l.status);
  const licenceState = statuses.includes("verified")
    ? "verified"
    : statuses.includes("pending")
      ? "pending"
      : (statuses[0] ?? "none"); // newest: rejected or expired
  const licenceNotice = {
    pending: { title: t("verificationPendingTitle"), body: t("verificationPendingBody2") },
    rejected: { title: t("verificationRejectedTitle"), body: t("verificationRejectedBody") },
    expired: { title: t("verificationExpiredTitle"), body: t("verificationExpiredBody") },
    none: { title: t("licenceCardTitle"), body: t("completeProfile") },
    verified: null,
  }[licenceState];
  // Licence valid, but a hospital (or membership) does not yet allow clinical access.
  const unverified =
    licenceState === "verified"
      ? viewer.roles.doctor_hospitals.filter((h) => !h.clinical_access)
      : [];

  return (
    <>
      <PendingInvitations />
      <PageHeader title={t("greeting", { name: viewer.fullName })} description={t("subtitle")} />

      {licenceNotice && (
        <div
          role="status"
          className="border-warning/30 bg-warning-soft text-warning mb-6 flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">{licenceNotice.title}</p>
              <p className="text-sm">{licenceNotice.body}</p>
            </div>
          </div>
          <Button asChild variant="outline" className="shrink-0">
            <Link href="/doctor/profile">{t("completeProfileCta")}</Link>
          </Button>
        </div>
      )}

      {unverified.map((h) => (
        <div
          key={h.id}
          role="status"
          className="border-warning/30 bg-warning-soft text-warning mb-6 flex items-start gap-3 rounded-xl border p-4"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">{t("verificationHospitalTitle")}</p>
            <p className="text-sm">{t("verificationPendingBody", { hospital: h.name })}</p>
          </div>
        </div>
      ))}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("statPatients")} value={patients.length} icon={Users} />
        <StatCard label={t("statToday")} value={todays.length} icon={CalendarClock} />
        <StatCard label={t("statPendingReports")} value={reports.length} icon={ClipboardList} />
        <StatCard label={t("statOpenCharts")} value={openCharts ?? 0} icon={FolderOpen} />
      </div>

      <WorkloadCard />

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title={t("todayTitle")}
          icon={CalendarClock}
          action={
            <Link
              href="/doctor/appointments"
              className="text-brand-blue text-sm font-medium hover:underline"
            >
              {t("fullSchedule")}
            </Link>
          }
        >
          {todays.length === 0 ? (
            <EmptyState icon={CalendarClock} title={t("todayEmpty")} />
          ) : (
            <DoctorAppointmentList rows={todays} />
          )}
        </SectionCard>
        <SectionCard title={t("pendingReportsTitle")} icon={ClipboardList}>
          {reports.length === 0 ? (
            <EmptyState icon={ClipboardList} title={t("pendingReportsEmpty")} />
          ) : (
            <DoctorAppointmentList rows={reports} showDate actions={false} />
          )}
        </SectionCard>
        <SectionCard title={t("unsignedTitle")} icon={FilePen} className="lg:col-span-2">
          {(drafts ?? []).length === 0 ? (
            <EmptyState icon={FilePen} title={t("unsignedEmpty")} />
          ) : (
            <ul className="divide-y">
              {(drafts ?? []).map((d) => (
                <li
                  key={d.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div>
                    <p className="font-medium">{d.patient?.full_name}</p>
                    <p className="text-muted-foreground text-sm">
                      {format.dateTime(new Date(d.started_at), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>
                  <Link
                    href={`/doctor/encounters/${d.id}`}
                    className="text-brand-blue text-sm font-medium hover:underline"
                  >
                    {t("unsignedContinue")}
                  </Link>
                </li>
              ))}
            </ul>
          )}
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
                    <Link
                      href={`/doctor/patients/${a.patient!.id}?hospital=${a.hospital_id}`}
                      className="font-medium hover:underline"
                    >
                      {a.patient!.full_name}
                    </Link>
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
