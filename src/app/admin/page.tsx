import Link from "next/link";
import {
  Activity,
  Building2,
  CalendarClock,
  ClipboardCheck,
  MailPlus,
  Stethoscope,
  UserPlus,
  Users,
} from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SafetyFlags } from "@/components/admin/safety-flags";
import { SectionCard, StatCard } from "@/components/layout/section-card";
import { LicenceStatusBadge } from "@/components/staff/licence-status-badge";
import { PendingInvitations } from "@/components/staff/pending-invitations";
import { Button } from "@/components/ui/button";
import { getAdminContext } from "@/lib/admin/context";
import { listHospitalDoctors } from "@/lib/admin/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Administration" };

export default async function AdminDashboard() {
  const { hospital, isPlatformAdmin } = await getAdminContext();
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("admin"), getFormatter()]);

  if (!hospital) {
    const { data: hospitals } = await supabase
      .from("hospitals")
      .select("id, name, status")
      .order("name");
    return (
      <>
        <PendingInvitations />
        <PageHeader
          title={t("platformTitle")}
          actions={
            isPlatformAdmin && (
              <Button asChild>
                <Link href="/admin/hospitals">{t("hospitalsTitle")}</Link>
              </Button>
            )
          }
        />
        <SafetyFlags isPlatformAdmin={isPlatformAdmin} />
        <SectionCard title={t("hospitalsTitle")} icon={Building2}>
          {!hospitals?.length ? (
            <EmptyState icon={Building2} title={t("noHospital")} />
          ) : (
            <ul className="divide-y">
              {hospitals.map((h) => (
                <li
                  key={h.id}
                  className="flex items-center justify-between py-3 first:pt-0 last:pb-0"
                >
                  <span className="font-medium">{h.name}</span>
                  <span className="bg-muted rounded-full px-2.5 py-0.5 text-xs font-medium">
                    {t(`hospitalStatus.${h.status}`)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </>
    );
  }

  const [
    doctors,
    { count: patientCount },
    { count: inviteCount },
    { data: activity },
    { data: requests },
    { data: upcoming },
  ] = await Promise.all([
    listHospitalDoctors(hospital.id),
    supabase
      .from("hospital_patient_registrations")
      .select("id", { count: "exact", head: true })
      .eq("hospital_id", hospital.id),
    supabase
      .from("staff_invitations")
      .select("id", { count: "exact", head: true })
      .eq("hospital_id", hospital.id)
      .eq("status", "pending"),
    supabase
      .from("audit_logs")
      .select("id, action, created_at, actor:profiles!audit_logs_actor_id_fkey(full_name)")
      .eq("hospital_id", hospital.id)
      .order("created_at", { ascending: false })
      .limit(6),
    supabase.rpc("get_hospital_appointments", {
      p_hospital_id: hospital.id,
      p_statuses: ["requested"],
    }),
    supabase.rpc("get_hospital_appointments", {
      p_hospital_id: hospital.id,
      p_from: new Date().toISOString(),
      p_statuses: ["scheduled"],
    }),
  ]);
  const needsReassignment = (upcoming ?? []).filter((a) => a.doctor_can_practise === false);
  const reviewQueue = doctors.filter((d) => d.licenceStatus === "pending");

  return (
    <>
      <PendingInvitations />
      <PageHeader
        title={t("title")}
        description={t("subtitle", { hospital: hospital.name })}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/admin/doctors#invite">
                <MailPlus aria-hidden="true" />
                {t("inviteDoctor")}
              </Link>
            </Button>
            <Button asChild>
              <Link href="/admin/patients/new">
                <UserPlus aria-hidden="true" />
                {t("registerPatient")}
              </Link>
            </Button>
          </>
        }
      />

      <SafetyFlags hospitalId={hospital.id} isPlatformAdmin={isPlatformAdmin} />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("statPatients")} value={patientCount ?? 0} icon={Users} />
        <StatCard label={t("statDoctors")} value={doctors.length} icon={Stethoscope} />
        <StatCard
          label={t("statPendingReviews")}
          value={reviewQueue.length}
          icon={ClipboardCheck}
        />
        <StatCard label={t("statPendingInvites")} value={inviteCount ?? 0} icon={MailPlus} />
      </div>

      {((requests?.length ?? 0) > 0 || needsReassignment.length > 0) && (
        <div className="bg-warning-soft mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl px-5 py-4 text-sm">
          <CalendarClock className="text-warning size-5" aria-hidden="true" />
          {(requests?.length ?? 0) > 0 && (
            <Link href="/admin/appointments?view=requests" className="font-medium hover:underline">
              {t("appointmentRequests", { count: requests!.length })}
            </Link>
          )}
          {needsReassignment.length > 0 && (
            <Link href="/admin/appointments?view=attention" className="font-medium hover:underline">
              {t("appointmentsNeedReassignment", { count: needsReassignment.length })}
            </Link>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title={t("reviewQueueTitle")} icon={ClipboardCheck}>
          {reviewQueue.length === 0 ? (
            <EmptyState icon={ClipboardCheck} title={t("reviewQueueEmpty")} />
          ) : (
            <ul className="divide-y">
              {reviewQueue.map((d) => (
                <li
                  key={d.userId}
                  className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <Link
                    href={`/admin/doctors/${d.userId}`}
                    className="text-primary font-medium underline-offset-4 hover:underline"
                  >
                    {d.fullName}
                  </Link>
                  <LicenceStatusBadge status={d.licenceStatus} />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title={t("activityTitle")}
          icon={Activity}
          action={
            <Link
              href="/admin/audit"
              className="text-brand-blue text-sm font-medium hover:underline"
            >
              {t("viewAllActivity")}
            </Link>
          }
        >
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
      </div>
    </>
  );
}
