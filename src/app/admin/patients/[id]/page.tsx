import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CalendarPlus,
  HeartHandshake,
  IdCard,
  KeyRound,
  ShieldCheck,
  Stethoscope,
} from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { PatientIdentityFields } from "@/components/admin/patient-identity-fields";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { requireAdminHospital } from "@/lib/admin/context";
import { listHospitalDoctors } from "@/lib/admin/queries";
import { createClient } from "@/lib/supabase/server";
import {
  assignDoctor,
  endCareAssignment,
  issueLinkCode,
  updatePatientDetails,
} from "@/server/actions/admin";

export const metadata = { title: "Patient" };

export default async function AdminPatientPage({ params }: PageProps<"/admin/patients/[id]">) {
  const { id } = await params;
  const { hospital } = await requireAdminHospital();
  const supabase = await createClient();
  const [t, tc, to, ts, format] = await Promise.all([
    getTranslations("admin"),
    getTranslations("common"),
    getTranslations("onboarding"),
    getTranslations("sharing"),
    getFormatter(),
  ]);

  // Admins only see patients registered at their hospital (RLS).
  const [{ data: registration }, { data: patient }] = await Promise.all([
    supabase
      .from("hospital_patient_registrations")
      .select("hospital_mrn, registered_at")
      .eq("hospital_id", hospital.id)
      .eq("patient_id", id)
      .maybeSingle(),
    supabase.from("patient_profiles").select("*").eq("id", id).maybeSingle(),
  ]);
  if (!registration || !patient) notFound();

  const [doctors, { data: care }, { data: consents }, { data: codes }] = await Promise.all([
    listHospitalDoctors(hospital.id),
    supabase
      .from("care_assignments")
      .select("id, doctor_id, starts_at, ends_at")
      .eq("hospital_id", hospital.id)
      .eq("patient_id", id)
      .is("ends_at", null)
      .order("starts_at", { ascending: false }),
    supabase
      .from("sharing_consents")
      .select("id, scope, granted_at, expires_at")
      .eq("grantee_hospital_id", hospital.id)
      .eq("patient_id", id)
      .eq("status", "active")
      .order("granted_at", { ascending: false }),
    patient.user_id
      ? Promise.resolve({ data: [] })
      : supabase
          .from("patient_link_codes")
          .select("id, issued_at, expires_at")
          .eq("patient_id", id)
          .is("used_at", null)
          .is("revoked_at", null)
          .gt("expires_at", new Date().toISOString())
          .order("issued_at", { ascending: false })
          .limit(1),
  ]);

  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const doctorName = (doctorId: string) =>
    doctors.find((d) => d.userId === doctorId)?.fullName ?? "—";
  const assignable = doctors.filter(
    (d) =>
      d.membershipStatus === "active" &&
      d.licenceStatus === "verified" &&
      !care?.some((c) => c.doctor_id === d.userId),
  );
  const claimed = Boolean(patient.user_id);
  const liveConsents = (consents ?? []).filter(
    (c) => !c.expires_at || new Date(c.expires_at) > new Date(),
  );
  const openCode = codes?.[0];

  return (
    <>
      <PageHeader
        title={patient.full_name}
        description={`${patient.record_number} · ${t("mrn")}: ${registration.hospital_mrn ?? "—"}`}
        actions={
          <Button asChild>
            <Link href={`/admin/appointments/new?patient=${patient.id}`}>
              <CalendarPlus aria-hidden="true" />
              {t("bookAppointment")}
            </Link>
          </Button>
        }
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <SectionCard title={t("patientIdentity")} icon={IdCard}>
            <dl className="mb-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">{t("recordNumber")}</dt>
                <dd className="font-mono">{patient.record_number}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("dateOfBirth")}</dt>
                <dd>{patient.date_of_birth ? date(patient.date_of_birth) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("sexAtBirth")}</dt>
                <dd>{patient.sex_at_birth ? to(`sexOptions.${patient.sex_at_birth}`) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("phone")}</dt>
                <dd>{patient.phone ?? tc("notProvided")}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">{t("ecName")}</dt>
                <dd>
                  {patient.emergency_contact_name
                    ? [
                        patient.emergency_contact_name,
                        patient.emergency_contact_relationship,
                        patient.emergency_contact_phone,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : tc("notProvided")}
                </dd>
              </div>
            </dl>
            {claimed ? (
              <p className="bg-muted rounded-md px-3 py-2 text-sm">{t("ownsDetailsNotice")}</p>
            ) : (
              <details className="rounded-lg border p-4">
                <summary className="cursor-pointer text-sm font-medium">{t("editDetails")}</summary>
                <ActionForm
                  action={updatePatientDetails}
                  submitLabel={tc("save")}
                  className="mt-4 space-y-4"
                >
                  <input type="hidden" name="patientId" value={patient.id} />
                  <PatientIdentityFields
                    defaults={{
                      fullName: patient.full_name,
                      dateOfBirth: patient.date_of_birth,
                      sexAtBirth: patient.sex_at_birth,
                      phone: patient.phone,
                      ecName: patient.emergency_contact_name,
                      ecPhone: patient.emergency_contact_phone,
                      ecRelationship: patient.emergency_contact_relationship,
                    }}
                  />
                </ActionForm>
              </details>
            )}
          </SectionCard>

          <SectionCard title={t("careTitle")} icon={Stethoscope}>
            {!care?.length ? (
              <p className="text-muted-foreground mb-4 text-sm">{t("careEmpty")}</p>
            ) : (
              <ul className="mb-4 space-y-2">
                {care.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                  >
                    <div>
                      <p className="font-medium">{doctorName(c.doctor_id)}</p>
                      <p className="text-muted-foreground">
                        {t("since", { date: date(c.starts_at) })}
                      </p>
                    </div>
                    <ActionForm
                      action={endCareAssignment}
                      submitLabel={t("endCare")}
                      submitVariant="outline"
                      inlineSubmit
                      className="space-y-2"
                    >
                      <input type="hidden" name="assignmentId" value={c.id} />
                      <input type="hidden" name="patientId" value={patient.id} />
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
            {assignable.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t("noVerifiedDoctors")}</p>
            ) : (
              <ActionForm action={assignDoctor} submitLabel={t("assign")} submitVariant="outline">
                <input type="hidden" name="patientId" value={patient.id} />
                <SelectField
                  name="doctorId"
                  label={t("assignDoctor")}
                  required
                  placeholder={to("selectPlaceholder")}
                  options={assignable.map((d) => ({
                    value: d.userId,
                    label: d.specialty ? `${d.fullName} · ${d.specialty}` : d.fullName,
                  }))}
                />
              </ActionForm>
            )}
          </SectionCard>
        </div>

        <div className="space-y-6">
          <SectionCard title={t("accountTitle")} icon={claimed ? ShieldCheck : KeyRound}>
            <p className="font-medium">{claimed ? t("accountLinked") : t("accountNone")}</p>
            <p className="text-muted-foreground mt-1 mb-4 text-sm">
              {claimed ? t("accountLinkedBody") : t("accountNoneBody")}
            </p>
            {!claimed && (
              <>
                {openCode && (
                  <p className="text-muted-foreground mb-3 text-sm">
                    {t("codeOutstanding", { date: date(openCode.expires_at) })}
                  </p>
                )}
                <ActionForm action={issueLinkCode} submitLabel={t("issueCode")}>
                  <input type="hidden" name="patientId" value={patient.id} />
                  <label className="flex items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      name="identityChecked"
                      className="mt-0.5 size-5 shrink-0"
                    />
                    <span>{t("identityChecked")}</span>
                  </label>
                </ActionForm>
              </>
            )}
          </SectionCard>

          <SectionCard title={t("consentTitle")} icon={HeartHandshake}>
            {liveConsents.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t("consentNone")}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {liveConsents.map((c) => (
                  <li key={c.id} className="rounded-lg border p-3">
                    {t("consentActive", {
                      scope: ts(`scope.${c.scope}`),
                      date: date(c.granted_at),
                    })}
                    {c.expires_at && (
                      <p className="text-muted-foreground">
                        {ts("expiresOn", { date: date(c.expires_at) })}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-muted-foreground mt-3 text-xs">
              {t("registeredSince", { date: date(registration.registered_at) })}
            </p>
          </SectionCard>
        </div>
      </div>
    </>
  );
}
