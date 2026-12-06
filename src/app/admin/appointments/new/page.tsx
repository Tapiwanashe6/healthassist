import Link from "next/link";
import { CalendarPlus, UserPlus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { requireAdminHospital } from "@/lib/admin/context";
import { listHospitalDoctors } from "@/lib/admin/queries";
import { addDays, localDate } from "@/lib/appointments";
import { createClient } from "@/lib/supabase/server";
import { createAppointment } from "@/server/actions/appointments";

export const metadata = { title: "New appointment" };

export default async function NewAdminAppointmentPage({
  searchParams,
}: PageProps<"/admin/appointments/new">) {
  const { hospital } = await requireAdminHospital();
  const { patient } = await searchParams;
  const supabase = await createClient();
  const t = await getTranslations("appointments");

  // RLS limits these to patients registered at this hospital.
  const [{ data: registrations }, doctors, { data: h }] = await Promise.all([
    supabase
      .from("hospital_patient_registrations")
      .select("patient:patient_profiles!inner(id, full_name, record_number)")
      .eq("hospital_id", hospital.id)
      .limit(1000),
    listHospitalDoctors(hospital.id),
    supabase
      .from("hospitals")
      .select("jurisdiction:jurisdictions(timezone)")
      .eq("id", hospital.id)
      .single(),
  ]);
  const timeZone = h?.jurisdiction?.timezone ?? "UTC";
  const today = localDate(timeZone);
  const patients = (registrations ?? [])
    .map((r) => r.patient)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  const bookable = doctors.filter(
    (d) => d.membershipStatus === "active" && d.licenceStatus === "verified",
  );

  return (
    <>
      <PageHeader title={t("newAppointment")} description={t("newAppointmentHint")} />
      <SectionCard title={t("newAppointment")} icon={CalendarPlus} className="max-w-2xl">
        {patients.length === 0 ? (
          <EmptyState icon={UserPlus} title={t("noRegisteredPatients")} />
        ) : bookable.length === 0 ? (
          <EmptyState icon={UserPlus} title={t("noBookableDoctors")} />
        ) : (
          <ActionForm action={createAppointment} submitLabel={t("createSubmit")}>
            <SelectField
              name="patientId"
              label={t("colPatient")}
              options={patients.map((p) => ({
                value: p.id,
                label: `${p.full_name} · ${p.record_number}`,
              }))}
              defaultValue={typeof patient === "string" ? patient : undefined}
              placeholder={t("choosePatient")}
              required
            />
            <SelectField
              name="doctorId"
              label={t("colDoctor")}
              options={bookable.map((d) => ({
                value: d.userId,
                label: d.department ? `${d.fullName} · ${d.department}` : d.fullName,
              }))}
              placeholder={t("chooseDoctor")}
              required
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <TextField
                name="date"
                type="date"
                label={t("date")}
                min={today}
                defaultValue={addDays(today, 1)}
                required
              />
              <TextField name="time" type="time" label={t("time")} defaultValue="09:00" required />
              <TextField
                name="minutes"
                type="number"
                label={t("minutes")}
                min={5}
                max={240}
                step={5}
                defaultValue={30}
                required
              />
            </div>
            <TextAreaField name="reason" label={t("reasonOptional")} maxLength={500} />
            <p className="text-muted-foreground text-xs">{t("timezoneNote", { timeZone })}</p>
          </ActionForm>
        )}
        <Button asChild variant="link" className="mt-2 px-0">
          <Link href="/admin/patients/new">{t("registerFirst")}</Link>
        </Button>
      </SectionCard>
    </>
  );
}
