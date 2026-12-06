import Link from "next/link";
import {
  CalendarDays,
  HeartPulse,
  MessageSquarePlus,
  Pill,
  ShieldCheck,
  Stethoscope,
  UserRound,
} from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { AppointmentStatusBadge } from "@/components/appointments/appointment-status-badge";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { PendingInvitations } from "@/components/staff/pending-invitations";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { OPEN_STATUSES } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "My health" };

export default async function PatientDashboard() {
  const viewer = await requireWorkspace("patient");
  const patientId = viewer.roles.patient_id!;
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("patient"), getFormatter()]);

  const [{ data: profile }, { data: careTeam }, { data: consents }, { data: appointments }] =
    await Promise.all([
      supabase
        .from("patient_profiles")
        .select(
          "full_name, record_number, date_of_birth, emergency_contact_name, emergency_contact_phone",
        )
        .eq("id", patientId)
        .single(),
      supabase
        .from("care_assignments")
        .select("id, doctor_id, hospital_id, starts_at, ends_at")
        .eq("patient_id", patientId)
        .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`),
      supabase.rpc("get_my_sharing_consents"),
      supabase.rpc("get_my_appointments"),
    ]);
  const upcoming = (appointments ?? [])
    .filter((a) => OPEN_STATUSES.includes(a.status))
    .sort(
      (a, b) =>
        Date.parse(a.starts_at ?? a.preferred_date ?? a.created_at) -
        Date.parse(b.starts_at ?? b.preferred_date ?? b.created_at),
    )
    .slice(0, 3);

  const doctorIds = [...new Set((careTeam ?? []).map((c) => c.doctor_id))];
  const { data: directory } = doctorIds.length
    ? await supabase
        .from("clinician_directory")
        .select("user_id, full_name, specialty, hospital_id, hospital_name")
        .in("user_id", doctorIds)
    : { data: [] };

  const activeShares = (consents ?? []).filter(
    (c) => c.status === "active" && !c.is_expired,
  ).length;
  const profileComplete = Boolean(
    profile?.emergency_contact_name && profile?.emergency_contact_phone,
  );
  const firstName = (profile?.full_name ?? viewer.fullName).split(" ")[0];

  return (
    <>
      <PendingInvitations />
      <PageHeader title={t("greeting", { name: firstName })} description={t("greetingSubtitle")} />

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="bg-primary text-primary-foreground flex flex-col gap-4 self-start rounded-xl p-6 lg:col-span-2">
          <div className="space-y-2">
            <MessageSquarePlus className="size-6 opacity-80" aria-hidden="true" />
            <h2 className="text-lg font-semibold">{t("startConsultationTitle")}</h2>
            <p className="text-primary-foreground/80 max-w-xl">{t("startConsultationBody")}</p>
          </div>
        </section>

        <SectionCard title={t("profileTitle")} icon={UserRound}>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-muted-foreground">{t("recordNumber")}</dt>
              <dd className="font-mono font-medium tracking-wide">{profile?.record_number}</dd>
              <dd className="text-muted-foreground text-xs">{t("recordNumberHint")}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("dateOfBirth")}</dt>
              <dd className="font-medium">
                {profile?.date_of_birth
                  ? format.dateTime(new Date(`${profile.date_of_birth}T00:00:00`), {
                      dateStyle: "long",
                    })
                  : t("notProvided")}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("emergencyContact")}</dt>
              <dd className="font-medium">{profile?.emergency_contact_name ?? t("notProvided")}</dd>
            </div>
          </dl>
          <p
            className={`mt-4 rounded-lg px-3 py-2 text-sm ${profileComplete ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}
          >
            {profileComplete ? t("profileComplete") : t("profileIncomplete")}
          </p>
        </SectionCard>

        <SectionCard
          title={t("appointmentsTitle")}
          icon={CalendarDays}
          action={
            <Link
              href="/patient/appointments"
              className="text-brand-blue text-sm font-medium hover:underline"
            >
              {t("appointmentsManage")}
            </Link>
          }
        >
          {upcoming.length === 0 ? (
            <EmptyState icon={CalendarDays} title={t("appointmentsEmpty")} />
          ) : (
            <ul className="divide-y text-sm">
              {upcoming.map((a) => (
                <li
                  key={a.id}
                  className="flex items-start justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                >
                  <div>
                    <p className="font-medium">
                      {a.starts_at
                        ? format.dateTime(new Date(a.starts_at), {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: a.timezone,
                          })
                        : t("appointmentRequested")}
                    </p>
                    <p className="text-muted-foreground">{a.doctor_name ?? a.hospital_name}</p>
                  </div>
                  <AppointmentStatusBadge status={a.status} />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={t("consultationsTitle")} icon={HeartPulse}>
          <EmptyState icon={HeartPulse} title={t("consultationsEmpty")} />
        </SectionCard>

        <SectionCard title={t("medicationsTitle")} icon={Pill}>
          <EmptyState icon={Pill} title={t("medicationsEmpty")} />
        </SectionCard>

        <SectionCard title={t("careTeamTitle")} icon={Stethoscope} className="lg:col-span-2">
          {careTeam && careTeam.length > 0 ? (
            <ul className="divide-y">
              {careTeam.map((c) => {
                const doc = directory?.find(
                  (d) => d.user_id === c.doctor_id && d.hospital_id === c.hospital_id,
                );
                return (
                  <li key={c.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="bg-secondary text-primary flex size-9 items-center justify-center rounded-full">
                      <Stethoscope className="size-4" aria-hidden="true" />
                    </span>
                    <div>
                      <p className="font-medium">{doc?.full_name ?? "—"}</p>
                      <p className="text-muted-foreground text-sm">
                        {[doc?.specialty, doc?.hospital_name].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState icon={Stethoscope} title={t("careTeamEmpty")} />
          )}
        </SectionCard>

        <SectionCard title={t("sharingTitle")} icon={ShieldCheck}>
          <p className="mb-4 text-sm">{t("sharingActive", { count: activeShares })}</p>
          <Button asChild variant="outline" className="w-full">
            <Link href="/patient/sharing">{t("manageSharing")}</Link>
          </Button>
        </SectionCard>
      </div>
    </>
  );
}
