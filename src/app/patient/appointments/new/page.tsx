import Link from "next/link";
import { Building2, CalendarClock, Send } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  RegistrationConfirm,
  RegistrationDisclosure,
} from "@/components/appointments/registration-disclosure";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { addDays, localDate } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { bookAppointment, requestAppointment } from "@/server/actions/appointments";

export const metadata = { title: "Book an appointment" };

const isId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

export default async function NewPatientAppointmentPage({
  searchParams,
}: PageProps<"/patient/appointments/new">) {
  const viewer = await requireWorkspace("patient");
  const patientId = viewer.roles.patient_id!;
  const params = await searchParams;
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("appointments"), getFormatter()]);

  const [{ data: hospitals }, { data: registrations }] = await Promise.all([
    supabase
      .from("hospitals")
      .select("id, name, jurisdiction:jurisdictions(timezone)")
      .eq("status", "active")
      .order("name"),
    supabase
      .from("hospital_patient_registrations")
      .select("hospital_id")
      .eq("patient_id", patientId),
  ]);
  const registered = new Set((registrations ?? []).map((r) => r.hospital_id));
  const hospital = isId(params.hospital)
    ? hospitals?.find((h) => h.id === params.hospital)
    : undefined;

  // Step 1: choose a hospital.
  if (!hospital) {
    return (
      <>
        <PageHeader title={t("newTitle")} description={t("chooseHospital")} />
        <SectionCard title={t("hospitals")} icon={Building2}>
          {!hospitals?.length ? (
            <EmptyState icon={Building2} title={t("noHospitals")} />
          ) : (
            <ul className="divide-y">
              {hospitals.map((h) => (
                <li
                  key={h.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div>
                    <p className="font-medium">{h.name}</p>
                    <p className="text-muted-foreground text-xs">
                      {registered.has(h.id) ? t("holdsYourRecord") : t("noRecordYet")}
                    </p>
                  </div>
                  <Button asChild variant="outline">
                    <Link href={`/patient/appointments/new?hospital=${h.id}`}>{t("choose")}</Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </>
    );
  }

  // Step 2: book an open time or send a request.
  const timeZone = hospital.jurisdiction?.timezone ?? "UTC";
  const departmentId = isId(params.department) ? params.department : undefined;
  const isRegistered = registered.has(hospital.id);
  const today = localDate(timeZone);

  const [{ data: departments }, { data: slots }] = await Promise.all([
    supabase
      .from("departments")
      .select("id, name")
      .eq("hospital_id", hospital.id)
      .eq("active", true)
      .order("name"),
    supabase.rpc("get_available_slots", {
      p_hospital_id: hospital.id,
      p_days: 14,
      p_department_id: departmentId,
    }),
  ]);

  const byDay = new Map<string, NonNullable<typeof slots>>();
  for (const s of slots ?? []) {
    const day = localDate(timeZone, new Date(s.starts_at));
    byDay.set(day, [...(byDay.get(day) ?? []), s]);
  }
  const departmentOptions = (departments ?? []).map((d) => ({ value: d.id, label: d.name }));

  return (
    <>
      <PageHeader
        title={t("newTitle")}
        description={hospital.name}
        actions={
          <Button asChild variant="outline">
            <Link href="/patient/appointments/new">{t("otherHospital")}</Link>
          </Button>
        }
      />

      {!isRegistered && (
        <div className="mb-6">
          <RegistrationDisclosure hospitalName={hospital.name} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <SectionCard title={t("bookTitle")} icon={CalendarClock} className="lg:col-span-3">
          <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
            <input type="hidden" name="hospital" value={hospital.id} />
            <SelectField
              name="department"
              id="slot-department"
              label={t("department")}
              options={departmentOptions}
              defaultValue={departmentId}
              placeholder={t("anyDepartment")}
              className="min-w-48 flex-1"
            />
            <Button type="submit" variant="outline" className="h-11">
              {t("showTimes")}
            </Button>
          </form>

          {byDay.size === 0 ? (
            <EmptyState icon={CalendarClock} title={t("noSlots")} />
          ) : (
            <ActionForm action={bookAppointment} submitLabel={t("bookSubmit")}>
              <input type="hidden" name="hospitalId" value={hospital.id} />
              <div className="max-h-[28rem] space-y-4 overflow-y-auto pr-1">
                {[...byDay.entries()].map(([day, daySlots]) => (
                  <fieldset key={day} className="space-y-2">
                    <legend className="text-sm font-medium">
                      {format.dateTime(new Date(`${day}T12:00:00Z`), {
                        dateStyle: "full",
                        timeZone: "UTC",
                      })}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {daySlots.map((s) => (
                        <label
                          key={`${s.doctor_id}${s.starts_at}`}
                          className="has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-ring cursor-pointer rounded-md border px-3 py-2 text-sm has-[:focus-visible]:ring-2"
                        >
                          <input
                            type="radio"
                            name="slot"
                            value={`${s.doctor_id}|${s.starts_at}`}
                            required
                            className="sr-only"
                          />
                          <span className="font-medium tabular-nums">
                            {format.dateTime(new Date(s.starts_at), {
                              timeStyle: "short",
                              timeZone,
                            })}
                          </span>
                          <span className="ml-2 opacity-80">{s.doctor_name}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
              <TextAreaField
                name="reason"
                id="book-reason"
                label={t("reasonOptional")}
                maxLength={500}
              />
              <p className="text-muted-foreground -mt-2 text-xs">{t("reasonVisibility")}</p>
              {!isRegistered && (
                <RegistrationConfirm id="book-confirm" hospitalName={hospital.name} />
              )}
            </ActionForm>
          )}
        </SectionCard>

        <SectionCard title={t("requestTitle")} icon={Send} className="lg:col-span-2">
          <p className="text-muted-foreground mb-4 text-sm">{t("requestHint")}</p>
          <ActionForm action={requestAppointment} submitLabel={t("requestSubmit")}>
            <input type="hidden" name="hospitalId" value={hospital.id} />
            <SelectField
              name="departmentId"
              id="request-department"
              label={t("department")}
              options={departmentOptions}
              defaultValue={departmentId}
              placeholder={t("anyDepartment")}
            />
            <TextField
              name="preferredDate"
              id="request-date"
              type="date"
              label={t("preferredDate")}
              min={today}
              max={addDays(today, 90)}
              defaultValue={addDays(today, 1)}
              required
            />
            <SelectField
              name="preferredPeriod"
              id="request-period"
              label={t("preferredPeriod")}
              defaultValue="any"
              options={(["any", "morning", "afternoon"] as const).map((p) => ({
                value: p,
                label: t(`period.${p}`),
              }))}
            />
            <TextAreaField
              name="reason"
              id="request-reason"
              label={t("reasonOptional")}
              maxLength={500}
            />
            <p className="text-muted-foreground -mt-2 text-xs">{t("reasonVisibility")}</p>
            {!isRegistered && (
              <RegistrationConfirm id="request-confirm" hospitalName={hospital.name} />
            )}
          </ActionForm>
        </SectionCard>
      </div>
    </>
  );
}
