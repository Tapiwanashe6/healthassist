import { CalendarClock, CalendarDays } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { DoctorAppointmentList } from "@/components/appointments/doctor-appointment-list";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { localDate } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Schedule" };

export default async function DoctorSchedulePage() {
  await requireWorkspace("doctor");
  const supabase = await createClient();
  const t = await getTranslations("appointments");

  // Scoped in the database to the signed-in doctor's own appointments.
  const now = new Date();
  const { data, error } = await supabase.rpc("get_doctor_appointments", {
    p_from: new Date(now.getTime() - 86400000).toISOString(),
    p_to: new Date(now.getTime() + 28 * 86400000).toISOString(),
  });
  if (error) throw new Error("Could not load the schedule");

  const rows = data.filter(
    (a) => a.status !== "cancelled" && a.starts_at && a.ends_at,
  ) as Parameters<typeof DoctorAppointmentList>[0]["rows"];
  const today = rows.filter(
    (a) => localDate(a.timezone, new Date(a.starts_at)) === localDate(a.timezone, now),
  );
  const upcoming = rows.filter(
    (a) => localDate(a.timezone, new Date(a.starts_at)) > localDate(a.timezone, now),
  );

  return (
    <>
      <PageHeader title={t("doctorTitle")} description={t("doctorSubtitle")} />
      <div className="grid gap-6">
        <SectionCard title={t("today")} icon={CalendarClock}>
          {today.length === 0 ? (
            <EmptyState icon={CalendarClock} title={t("doctorTodayEmpty")} />
          ) : (
            <DoctorAppointmentList rows={today} />
          )}
        </SectionCard>
        <SectionCard title={t("next4Weeks")} icon={CalendarDays}>
          {upcoming.length === 0 ? (
            <EmptyState icon={CalendarDays} title={t("doctorUpcomingEmpty")} />
          ) : (
            <DoctorAppointmentList rows={upcoming} showDate actions={false} />
          )}
        </SectionCard>
      </div>
    </>
  );
}
