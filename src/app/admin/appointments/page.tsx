import Link from "next/link";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { AppointmentStatusBadge } from "@/components/appointments/appointment-status-badge";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { requireAdminHospital } from "@/lib/admin/context";
import { addDays, dayBounds, isIsoDay, localDate } from "@/lib/appointments";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Appointments" };

type View = "day" | "requests" | "attention";

export default async function AdminAppointmentsPage({
  searchParams,
}: PageProps<"/admin/appointments">) {
  const { hospital } = await requireAdminHospital();
  const params = await searchParams;
  const view: View =
    params.view === "requests" || params.view === "attention" ? params.view : "day";
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("appointments"), getFormatter()]);

  const { data: h } = await supabase
    .from("hospitals")
    .select("jurisdiction:jurisdictions(timezone)")
    .eq("id", hospital.id)
    .single();
  const timeZone = h?.jurisdiction?.timezone ?? "UTC";
  const today = localDate(timeZone);
  const day = isIsoDay(params.date) ? params.date : today;
  const { from, to } = dayBounds(day, timeZone);

  // All scoped in the database to this admin's hospital.
  const [dayRes, requestsRes, upcomingRes] = await Promise.all([
    supabase.rpc("get_hospital_appointments", {
      p_hospital_id: hospital.id,
      p_from: from.toISOString(),
      p_to: to.toISOString(),
    }),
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
  if (dayRes.error || requestsRes.error || upcomingRes.error)
    throw new Error("Could not load appointments");
  const attention = upcomingRes.data.filter((a) => a.doctor_can_practise === false);
  const rows =
    view === "requests" ? requestsRes.data : view === "attention" ? attention : dayRes.data;

  const tabs: { view: View; label: string }[] = [
    { view: "day", label: t("tabDay") },
    { view: "requests", label: t("tabRequests", { count: requestsRes.data.length }) },
    { view: "attention", label: t("tabAttention", { count: attention.length }) },
  ];

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("adminSubtitle")}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/admin/schedules">
                <Clock aria-hidden="true" />
                {t("workingHours")}
              </Link>
            </Button>
            <Button asChild>
              <Link href="/admin/appointments/new">
                <CalendarPlus aria-hidden="true" />
                {t("newAppointment")}
              </Link>
            </Button>
          </>
        }
      />

      <nav aria-label={t("views")} className="mb-4 flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <Link
            key={tab.view}
            href={`/admin/appointments?view=${tab.view}`}
            aria-current={view === tab.view ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm font-medium",
              view === tab.view ? "bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      <SectionCard
        title={
          view === "day"
            ? format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: "full", timeZone: "UTC" })
            : tabs.find((x) => x.view === view)!.label
        }
        icon={CalendarDays}
        action={
          view === "day" && (
            <div className="flex items-center gap-1">
              <Button asChild variant="ghost" size="icon" aria-label={t("previousDay")}>
                <Link href={`/admin/appointments?date=${addDays(day, -1)}`}>
                  <ChevronLeft aria-hidden="true" />
                </Link>
              </Button>
              {day !== today && (
                <Link
                  href="/admin/appointments"
                  className="text-brand-blue px-2 text-sm font-medium hover:underline"
                >
                  {t("today")}
                </Link>
              )}
              <Button asChild variant="ghost" size="icon" aria-label={t("nextDay")}>
                <Link href={`/admin/appointments?date=${addDays(day, 1)}`}>
                  <ChevronRight aria-hidden="true" />
                </Link>
              </Button>
            </div>
          )
        }
      >
        {view === "attention" && rows.length > 0 && (
          <p className="bg-warning-soft text-warning mb-4 rounded-lg px-3 py-2 text-sm">
            {t("attentionHint")}
          </p>
        )}
        {rows.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title={t(
              view === "requests"
                ? "requestsEmpty"
                : view === "attention"
                  ? "attentionEmpty"
                  : "dayEmpty",
            )}
          />
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground text-xs tracking-wide uppercase">
                <tr>
                  <th className="px-2 py-2 font-medium">
                    {t(view === "requests" ? "colPreferred" : "colWhen")}
                  </th>
                  <th className="px-2 py-2 font-medium">{t("colPatient")}</th>
                  <th className="px-2 py-2 font-medium">{t("colDoctor")}</th>
                  <th className="px-2 py-2 font-medium">{t("colStatus")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className="px-2 py-3 whitespace-nowrap">
                      <Link
                        href={`/admin/appointments/${a.id}`}
                        className="text-primary font-medium underline-offset-4 hover:underline"
                      >
                        {a.starts_at
                          ? format.dateTime(new Date(a.starts_at), {
                              ...(view === "day" ? {} : { dateStyle: "medium" }),
                              timeStyle: "short",
                              timeZone,
                            })
                          : `${a.preferred_date ?? "—"} · ${t(`period.${a.preferred_period ?? "any"}`)}`}
                      </Link>
                    </td>
                    <td className="px-2 py-3">
                      <p className="font-medium">{a.patient_name}</p>
                      <p className="text-muted-foreground font-mono text-xs">{a.record_number}</p>
                    </td>
                    <td className="px-2 py-3">
                      {a.doctor_name ?? (
                        <span className="text-muted-foreground">
                          {a.department_name ?? t("unassigned")}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-3">
                      <AppointmentStatusBadge status={a.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </>
  );
}
