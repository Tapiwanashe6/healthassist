import { CalendarRange, Clock } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { LicenceStatusBadge } from "@/components/staff/licence-status-badge";
import { requireAdminHospital } from "@/lib/admin/context";
import { listHospitalDoctors } from "@/lib/admin/queries";
import { WEEKDAYS } from "@/lib/appointments";
import { createClient } from "@/lib/supabase/server";
import { addDoctorSchedule, endDoctorSchedule } from "@/server/actions/appointments";

export const metadata = { title: "Working hours" };

export default async function SchedulesPage() {
  const { hospital } = await requireAdminHospital();
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("schedules"), getFormatter()]);

  const [doctors, { data: schedules, error }] = await Promise.all([
    listHospitalDoctors(hospital.id),
    supabase
      .from("doctor_schedules")
      .select(
        "id, doctor_id, weekday, start_time, end_time, slot_minutes, valid_from, valid_to, department:departments(name)",
      )
      .eq("hospital_id", hospital.id)
      .is("ended_at", null)
      .order("weekday")
      .order("start_time"),
  ]);
  if (error) throw new Error("Could not load schedules");

  const active = doctors.filter((d) => d.membershipStatus === "active");
  const hhmm = (v: string) => v.slice(0, 5);
  const date = (v: string) =>
    format.dateTime(new Date(`${v}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });

  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {active.length === 0 && (
            <SectionCard title={t("title")} icon={Clock}>
              <EmptyState icon={Clock} title={t("noDoctors")} />
            </SectionCard>
          )}
          {active.map((d) => {
            const rows = (schedules ?? []).filter((s) => s.doctor_id === d.userId);
            return (
              <SectionCard
                key={d.userId}
                title={d.fullName}
                icon={Clock}
                action={<LicenceStatusBadge status={d.licenceStatus} />}
              >
                {d.licenceStatus !== "verified" && (
                  <p className="bg-warning-soft text-warning mb-3 rounded-lg px-3 py-2 text-sm">
                    {t("notBookable")}
                  </p>
                )}
                {rows.length === 0 ? (
                  <p className="text-muted-foreground text-sm">{t("none")}</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {rows.map((s) => (
                      <li
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                      >
                        <span>
                          <span className="inline-block w-28 font-medium">
                            {t(`weekday.${s.weekday}`)}
                          </span>
                          <span className="tabular-nums">
                            {hhmm(s.start_time)}–{hhmm(s.end_time)}
                          </span>
                          <span className="text-muted-foreground">
                            {" · "}
                            {t("slotLength", { minutes: s.slot_minutes })}
                            {s.department?.name ? ` · ${s.department.name}` : ""}
                            {" · "}
                            {s.valid_to
                              ? t("validRange", { from: date(s.valid_from), to: date(s.valid_to) })
                              : t("validFrom", { from: date(s.valid_from) })}
                          </span>
                        </span>
                        <ActionForm
                          action={endDoctorSchedule}
                          submitLabel={t("end")}
                          submitVariant="outline"
                          inlineSubmit
                          className="space-y-0"
                        >
                          <input type="hidden" name="scheduleId" value={s.id} />
                        </ActionForm>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            );
          })}
        </div>

        <SectionCard title={t("addTitle")} icon={CalendarRange} className="self-start">
          <ActionForm action={addDoctorSchedule} submitLabel={t("addSubmit")}>
            <SelectField
              name="doctorId"
              id="schedule-doctor"
              label={t("doctor")}
              options={active.map((d) => ({ value: d.userId, label: d.fullName }))}
              placeholder={t("chooseDoctor")}
              required
            />
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("days")}</legend>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((w) => (
                  <label
                    key={w}
                    className="has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-ring cursor-pointer rounded-md border px-2.5 py-1.5 text-sm has-[:focus-visible]:ring-2"
                  >
                    <input type="checkbox" name="weekday" value={w} className="sr-only" />
                    {t(`weekdayShort.${w}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              <TextField
                name="startTime"
                id="schedule-start"
                type="time"
                label={t("start")}
                defaultValue="08:00"
                required
              />
              <TextField
                name="endTime"
                id="schedule-end"
                type="time"
                label={t("endTime")}
                defaultValue="12:00"
                required
              />
            </div>
            <TextField
              name="slotMinutes"
              id="schedule-slot"
              type="number"
              label={t("slotMinutes")}
              min={5}
              max={240}
              step={5}
              defaultValue={30}
              required
            />
            <div className="grid grid-cols-2 gap-3">
              <TextField name="validFrom" id="schedule-from" type="date" label={t("from")} />
              <TextField name="validTo" id="schedule-to" type="date" label={t("to")} />
            </div>
            <p className="text-muted-foreground text-xs">{t("hint")}</p>
          </ActionForm>
        </SectionCard>
      </div>
    </>
  );
}
