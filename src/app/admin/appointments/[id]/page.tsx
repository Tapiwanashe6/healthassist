import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, ClipboardList, History, UserCheck } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { AppointmentStatusBadge } from "@/components/appointments/appointment-status-badge";
import { CancelAppointment } from "@/components/appointments/cancel-appointment";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireAdminHospital } from "@/lib/admin/context";
import { listHospitalDoctors } from "@/lib/admin/queries";
import { addDays, localDate, localTime, requestTime } from "@/lib/appointments";
import { createClient } from "@/lib/supabase/server";
import {
  cancelAppointmentAsAdmin,
  scheduleAppointment,
  updateAppointmentStatusAsAdmin,
} from "@/server/actions/appointments";

export const metadata = { title: "Appointment" };

const NOTICES = ["saved", "cancelled", "checked_in", "no_show"] as const;

export default async function AdminAppointmentPage({
  params,
  searchParams,
}: PageProps<"/admin/appointments/[id]">) {
  const { hospital } = await requireAdminHospital();
  const { id } = await params;
  const { done } = await searchParams;
  const notice = NOTICES.find((n) => n === done);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("appointments"), getFormatter()]);

  const [{ data: rows }, { data: h }, doctors, { data: history }] = await Promise.all([
    supabase.rpc("get_hospital_appointments", {
      p_hospital_id: hospital.id,
      p_appointment_id: id,
    }),
    supabase
      .from("hospitals")
      .select("jurisdiction:jurisdictions(timezone)")
      .eq("id", hospital.id)
      .single(),
    listHospitalDoctors(hospital.id),
    supabase
      .from("audit_logs")
      .select(
        "id, action, metadata, created_at, actor:profiles!audit_logs_actor_id_fkey(full_name)",
      )
      .eq("hospital_id", hospital.id)
      .eq("entity", "appointments")
      .eq("entity_id", id)
      .order("id"),
  ]);
  const a = rows?.[0];
  if (!a) notFound();

  const timeZone = h?.jurisdiction?.timezone ?? "UTC";
  const today = localDate(timeZone);
  const fmt = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "full", timeStyle: "short", timeZone });
  const bookable = doctors.filter(
    (d) => d.membershipStatus === "active" && d.licenceStatus === "verified",
  );
  const canSchedule = a.status === "requested" || a.status === "scheduled";
  const started = !!a.starts_at && Date.parse(a.starts_at) <= requestTime();
  const isToday = !!a.starts_at && localDate(timeZone, new Date(a.starts_at)) === today;
  const minutes =
    a.starts_at && a.ends_at ? (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000 : 30;
  const defaultDate = a.starts_at
    ? localDate(timeZone, new Date(a.starts_at))
    : a.preferred_date && a.preferred_date >= today
      ? a.preferred_date
      : addDays(today, 1);
  const defaultTime = a.starts_at
    ? localTime(timeZone, new Date(a.starts_at))
    : a.preferred_period === "afternoon"
      ? "14:00"
      : "09:00";

  return (
    <>
      <PageHeader
        title={a.patient_name}
        description={a.starts_at ? fmt(a.starts_at) : t("awaitingScheduling")}
        actions={<AppointmentStatusBadge status={a.status} />}
      />
      {notice && (
        <p role="status" className="bg-success-soft text-success mb-6 rounded-lg px-4 py-3 text-sm">
          {t(`notice.${notice}`)}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-3" key={`${a.status}${a.starts_at}${a.doctor_id}`}>
        <SectionCard title={t("details")} icon={ClipboardList} className="lg:col-span-2">
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <Item label={t("colPatient")}>
              <Link
                href={`/admin/patients/${a.patient_id}`}
                className="text-primary font-medium underline-offset-4 hover:underline"
              >
                {a.patient_name}
              </Link>
              <span className="text-muted-foreground ml-2 font-mono text-xs">
                {a.record_number}
              </span>
            </Item>
            <Item label={t("colDoctor")}>
              {a.doctor_name ?? t("unassigned")}
              {a.doctor_can_practise === false && (
                <p className="text-destructive text-xs">{t("doctorCannotPractise")}</p>
              )}
            </Item>
            <Item label={t("department")}>{a.department_name ?? "—"}</Item>
            <Item label={t("source")}>{t(`createdVia.${a.created_via}`)}</Item>
            {a.preferred_date && (
              <Item label={t("preferredDate")}>
                {a.preferred_date} · {t(`period.${a.preferred_period ?? "any"}`)}
              </Item>
            )}
            {a.reason && <Item label={t("reason")}>{a.reason}</Item>}
            {a.cancellation_reason && (
              <Item label={t("cancelReason")}>{a.cancellation_reason}</Item>
            )}
          </dl>
        </SectionCard>

        <div className="space-y-6">
          {(a.status === "scheduled" || a.status === "checked_in") && (
            <SectionCard title={t("visit")} icon={UserCheck}>
              <div className="space-y-3">
                {a.status === "scheduled" &&
                  (isToday ? (
                    <ActionForm action={updateAppointmentStatusAsAdmin} submitLabel={t("checkIn")}>
                      <input type="hidden" name="appointmentId" value={a.id} />
                      <input type="hidden" name="status" value="checked_in" />
                    </ActionForm>
                  ) : (
                    <p className="text-muted-foreground text-sm">{t("checkInOnTheDay")}</p>
                  ))}
                {started && (
                  <ActionForm
                    action={updateAppointmentStatusAsAdmin}
                    submitLabel={t("markNoShow")}
                    submitVariant="outline"
                  >
                    <input type="hidden" name="appointmentId" value={a.id} />
                    <input type="hidden" name="status" value="no_show" />
                  </ActionForm>
                )}
              </div>
            </SectionCard>
          )}

          {canSchedule && (
            <SectionCard
              title={a.status === "requested" ? t("scheduleTitle") : t("rescheduleTitle")}
              icon={CalendarClock}
            >
              <ActionForm
                action={scheduleAppointment}
                submitLabel={a.status === "requested" ? t("scheduleSubmit") : t("rescheduleSubmit")}
              >
                <input type="hidden" name="appointmentId" value={a.id} />
                <SelectField
                  name="doctorId"
                  label={t("colDoctor")}
                  options={bookable.map((d) => ({
                    value: d.userId,
                    label: d.department ? `${d.fullName} · ${d.department}` : d.fullName,
                  }))}
                  defaultValue={a.doctor_can_practise ? (a.doctor_id ?? undefined) : undefined}
                  placeholder={t("chooseDoctor")}
                  required
                />
                <div className="grid grid-cols-2 gap-3">
                  <TextField
                    name="date"
                    type="date"
                    label={t("date")}
                    min={today}
                    defaultValue={defaultDate}
                    required
                  />
                  <TextField
                    name="time"
                    type="time"
                    label={t("time")}
                    defaultValue={defaultTime}
                    required
                  />
                </div>
                <TextField
                  name="minutes"
                  type="number"
                  label={t("minutes")}
                  min={5}
                  max={240}
                  step={5}
                  defaultValue={minutes}
                  required
                />
                {a.status === "scheduled" && (
                  <TextAreaField
                    name="reason"
                    id="reschedule-reason"
                    label={t("rescheduleReason")}
                    required
                    minLength={3}
                    maxLength={500}
                  />
                )}
                <p className="text-muted-foreground text-xs">{t("timezoneNote", { timeZone })}</p>
              </ActionForm>
            </SectionCard>
          )}

          {(canSchedule || a.status === "checked_in") && (
            <SectionCard title={t("cancelTitle")} icon={CalendarClock}>
              <CancelAppointment appointmentId={a.id} action={cancelAppointmentAsAdmin} />
            </SectionCard>
          )}
        </div>

        <SectionCard title={t("historyTitle")} icon={History} className="lg:col-span-3">
          <ol className="space-y-2 text-sm">
            {(history ?? []).map((e) => {
              const m = (e.metadata ?? {}) as Record<string, string>;
              return (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <time className="text-muted-foreground tabular-nums" dateTime={e.created_at}>
                    {format.dateTime(new Date(e.created_at), {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone,
                    })}
                  </time>
                  <span className="font-medium">
                    {m.previous_status && m.new_status && m.previous_status !== m.new_status
                      ? `${t(`status.${m.previous_status}`)} → ${t(`status.${m.new_status}`)}`
                      : e.action === "appointment.created"
                        ? t("historyCreated")
                        : t("historyRescheduled")}
                  </span>
                  {m.new_starts_at && m.previous_starts_at !== m.new_starts_at && (
                    <span className="text-muted-foreground">
                      {m.previous_starts_at ? `${fmt(m.previous_starts_at)} → ` : ""}
                      {fmt(m.new_starts_at)}
                    </span>
                  )}
                  {m.reason && <span className="text-muted-foreground">“{m.reason}”</span>}
                  {e.actor?.full_name && (
                    <span className="text-muted-foreground">· {e.actor.full_name}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </SectionCard>
      </div>
    </>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
