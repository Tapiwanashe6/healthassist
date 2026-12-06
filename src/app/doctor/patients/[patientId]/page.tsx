import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ClipboardList,
  FilePlus2,
  FileText,
  FlaskConical,
  FolderLock,
  FolderOpen,
  History,
  MessageSquareText,
  PencilLine,
  Pill,
  ShieldAlert,
  Siren,
  Stethoscope,
} from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { AllergyList } from "@/components/clinical/allergy-list";
import { EncounterRecord } from "@/components/clinical/encounter-record";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { SourceBadge } from "@/components/provenance/source-badge";
import { DocumentList, DocumentUploadForm } from "@/components/record/document-list";
import { InvestigationList } from "@/components/record/investigation-list";
import { MedicationList } from "@/components/record/medication-list";
import { OutcomeForm, OutcomeList } from "@/components/record/outcomes";
import { requestTime } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { loadClinicalRecord, sharesWithViewer } from "@/lib/clinical";
import { createClient } from "@/lib/supabase/server";
import { closeChart, openChart, recordAllergy, startEncounter } from "@/server/actions/clinical";
import { addMedication } from "@/server/actions/record";

export const metadata = { title: "Patient chart" };

const UUID = /^[0-9a-f-]{36}$/i;

export default async function PatientChartPage({
  params,
  searchParams,
}: PageProps<"/doctor/patients/[patientId]">) {
  const viewer = await requireWorkspace("doctor");
  const [{ patientId }, { hospital }] = await Promise.all([params, searchParams]);
  if (!UUID.test(patientId)) notFound();
  const clinical = viewer.roles.doctor_hospitals.filter((h) => h.clinical_access);
  const hospitalId =
    typeof hospital === "string" && clinical.some((h) => h.id === hospital)
      ? hospital
      : clinical[0]?.id;
  const hospitalName = clinical.find((h) => h.id === hospitalId)?.name ?? "";
  const supabase = await createClient();
  const [t, tr, te, format] = await Promise.all([
    getTranslations("clinical"),
    getTranslations("record"),
    getTranslations("emergency"),
    getFormatter(),
  ]);
  const nowIso = new Date(requestTime()).toISOString();

  // Identity is visible only with a care relationship (RLS).
  const [{ data: patient }, { data: session }] = await Promise.all([
    supabase
      .from("patient_profiles")
      .select("id, full_name, record_number, date_of_birth, sex_at_birth")
      .eq("id", patientId)
      .maybeSingle(),
    hospitalId
      ? supabase
          .from("record_access_sessions")
          .select("id, basis, expires_at")
          .eq("patient_id", patientId)
          .eq("hospital_id", hospitalId)
          .eq("accessor_id", viewer.userId)
          .is("closed_at", null)
          .gt("expires_at", nowIso)
          .order("opened_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!patient || !hospitalId) notFound();

  const identity = [
    patient.record_number,
    patient.date_of_birth &&
      t("born", {
        date: format.dateTime(new Date(`${patient.date_of_birth}T12:00:00Z`), {
          dateStyle: "medium",
          timeZone: "UTC",
        }),
      }),
    patient.sex_at_birth && t(`sex.${patient.sex_at_birth}`),
    hospitalName,
  ]
    .filter(Boolean)
    .join(" · ");

  // ---------------------------------------------------------------------------
  // No open chart: ask first. Opening is recorded and shown to the patient.
  // ---------------------------------------------------------------------------
  if (!session) {
    return (
      <>
        <PageHeader title={patient.full_name} description={identity} />
        <SectionCard title={t("openChartTitle")} icon={FolderLock} className="max-w-2xl">
          <p className="text-muted-foreground mb-4 text-sm">{t("openChartBody")}</p>
          <ActionForm action={openChart} submitLabel={t("openChart")}>
            <input type="hidden" name="patientId" value={patient.id} />
            <input type="hidden" name="hospitalId" value={hospitalId} />
            <TextField
              name="reason"
              label={t("openReason")}
              maxLength={500}
              placeholder={t("openReasonPlaceholder")}
            />
          </ActionForm>
        </SectionCard>
      </>
    );
  }

  const [record, { data: reported }, { data: reports }, { data: appts }, shared] =
    await Promise.all([
      loadClinicalRecord(supabase, patient.id, { audience: "doctor", hospitalId }),
      // Patient-reported allergies from summaries shared with this hospital (RLS).
      supabase
        .from("reported_allergies")
        .select("id, substance, reaction, patient_quote")
        .eq("patient_id", patient.id)
        .order("created_at"),
      supabase.rpc("get_patient_shared_reports", { p_patient_id: patient.id }),
      supabase.rpc("get_doctor_appointments", {}),
      sharesWithViewer(supabase, patient.id, hospitalId, viewer.userId, nowIso),
    ]);
  const confirmed = new Set(
    [...record.allergies, ...record.pastAllergies]
      .map((a) => a.reported_allergy_id)
      .filter(Boolean),
  );
  const usedAppointments = new Set(
    [...record.visits, ...record.drafts].map((e) => e.appointment_id).filter(Boolean),
  );
  const appointmentOptions = (appts ?? [])
    .filter(
      (a) =>
        a.patient_id === patient.id &&
        a.hospital_id === hospitalId &&
        ["scheduled", "checked_in", "in_progress", "completed"].includes(a.status) &&
        !usedAppointments.has(a.id),
    )
    .map((a) => ({
      value: a.id,
      label: format.dateTime(new Date(a.starts_at), {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: a.timezone,
      }),
    }));
  const signedEncounterIds = new Set(
    record.visits.flatMap((v) => [v.id, ...v.previous.map((p) => p.id)]),
  );
  const today = new Date(requestTime()).toISOString().slice(0, 10);
  // D41: emergency sessions are read-only (the database refuses writes too).
  const emergency = session.basis === "emergency";
  const writeHospital = emergency ? undefined : hospitalId;
  const myDrafts = record.drafts.filter(
    (d) => d.doctor_id === viewer.userId && d.hospital_id === hospitalId,
  );

  return (
    <>
      <PageHeader
        title={patient.full_name}
        description={identity}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={`/doctor/patients/${patient.id}/timeline?hospital=${hospitalId}`}
              className="text-brand-blue inline-flex items-center gap-1 text-sm font-medium hover:underline"
            >
              <History className="size-4" aria-hidden="true" />
              {tr("timeline")}
            </Link>
            <ActionForm
              action={closeChart}
              submitLabel={t("closeChart")}
              submitVariant="outline"
              inlineSubmit
              className="space-y-0"
            >
              <input type="hidden" name="sessionId" value={session.id} />
            </ActionForm>
          </div>
        }
      />
      {emergency ? (
        <p
          role="status"
          className="bg-destructive-soft text-destructive mb-6 flex items-start gap-2 rounded-lg px-4 py-3 text-sm font-medium"
        >
          <Siren className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {te("banner", {
            until: format.dateTime(new Date(session.expires_at), { timeStyle: "short" }),
          })}
        </p>
      ) : (
        <p
          role="status"
          className="bg-secondary text-primary mb-6 flex items-start gap-2 rounded-lg px-4 py-3 text-sm"
        >
          <FolderOpen className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {t(shared ? "sessionConsent" : "sessionOwnHospital", {
            until: format.dateTime(new Date(session.expires_at), { timeStyle: "short" }),
          })}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid content-start gap-6 lg:col-span-2">
          {!emergency && (
            <SectionCard title={t("recordVisit")} icon={FilePlus2}>
              {myDrafts.length > 0 && (
                <ul className="mb-4 space-y-2">
                  {myDrafts.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-2 text-sm">
                      <span>
                        {t("draftStarted", {
                          date: format.dateTime(new Date(d.started_at), {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }),
                        })}
                        {d.amends_id && ` · ${t("amendmentDraft")}`}
                      </span>
                      <Link
                        href={`/doctor/encounters/${d.id}`}
                        className="text-brand-blue inline-flex items-center gap-1 font-medium hover:underline"
                      >
                        <PencilLine className="size-4" aria-hidden="true" />
                        {t("continueDraft")}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <ActionForm action={startEncounter} submitLabel={t("startVisit")}>
                <input type="hidden" name="patientId" value={patient.id} />
                <input type="hidden" name="hospitalId" value={hospitalId} />
                <SelectField
                  name="appointmentId"
                  label={t("forAppointment")}
                  options={appointmentOptions}
                  defaultValue={appointmentOptions[0]?.value}
                  placeholder={t("walkIn")}
                />
              </ActionForm>
            </SectionCard>
          )}

          <SectionCard title={t("visits")} icon={Stethoscope}>
            {record.visits.length === 0 ? (
              <EmptyState icon={Stethoscope} title={t("noVisitsVisible")} />
            ) : (
              <div className="divide-y">
                {record.visits.map((v) => {
                  const versions = new Set([v.id, ...v.previous.map((p) => p.id)]);
                  return (
                    <div key={v.id} className="space-y-3 py-5 first:pt-0 last:pb-0">
                      <EncounterRecord encounter={v} audience="doctor" />
                      <OutcomeList
                        outcomes={record.outcomes.filter((o) => versions.has(o.encounter_id))}
                      />
                      {!emergency && v.hospital_id === hospitalId && (
                        <div className="flex flex-wrap items-start gap-4">
                          <Link
                            href={`/doctor/encounters/${v.id}`}
                            className="text-brand-blue text-sm font-medium hover:underline"
                          >
                            {t("openRecord")}
                          </Link>
                          <OutcomeForm encounterId={v.id} audience="doctor" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {!shared && !emergency && (
              <p className="text-muted-foreground mt-4 text-xs">{t("otherHospitalsHidden")}</p>
            )}
          </SectionCard>

          <SectionCard title={tr("medicines")} icon={Pill}>
            <MedicationList
              medications={record.medications}
              audience="doctor"
              hospitalId={writeHospital}
            />
            {!emergency && (
              <details className="mt-4 border-t pt-4 text-sm">
                <summary className="text-brand-blue cursor-pointer font-medium">
                  {tr("recordMedicine")}
                </summary>
                <p className="text-muted-foreground mt-2">{tr("recordMedicineBody")}</p>
                <ActionForm action={addMedication} submitLabel={tr("addMedicine")} className="mt-3">
                  <input type="hidden" name="patientId" value={patient.id} />
                  <input type="hidden" name="hospitalId" value={hospitalId} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TextField
                      name="medicine"
                      id="med-medicine"
                      label={tr("medicineName")}
                      required
                      maxLength={200}
                    />
                    <TextField
                      name="strength"
                      id="med-strength"
                      label={tr("strength")}
                      maxLength={100}
                    />
                    <TextField name="route" id="med-route" label={tr("route")} maxLength={60} />
                    <TextField
                      name="frequency"
                      id="med-frequency"
                      label={tr("howOften")}
                      maxLength={100}
                    />
                    <TextField
                      name="startedOn"
                      id="med-started"
                      type="date"
                      label={tr("startedOn")}
                      max={today}
                    />
                    <TextField
                      name="instructions"
                      id="med-notes"
                      label={tr("notes")}
                      maxLength={1000}
                    />
                  </div>
                </ActionForm>
              </details>
            )}
          </SectionCard>

          <SectionCard title={tr("tests")} icon={FlaskConical}>
            <InvestigationList
              investigations={record.investigations}
              audience="doctor"
              hospitalId={writeHospital}
              signedEncounterIds={signedEncounterIds}
            />
            <p className="text-muted-foreground mt-4 text-xs">{tr("orderTestsOnVisit")}</p>
          </SectionCard>

          <SectionCard title={tr("documents")} icon={FileText}>
            <DocumentList documents={record.documents} audience="doctor" />
            {!emergency && (
              <details className="mt-4 border-t pt-4 text-sm">
                <summary className="text-brand-blue cursor-pointer font-medium">
                  {tr("uploadDocument")}
                </summary>
                <div className="mt-3">
                  <DocumentUploadForm patientId={patient.id} hospitalId={hospitalId} />
                </div>
              </details>
            )}
          </SectionCard>
        </div>

        <div className="grid content-start gap-6">
          <SectionCard title={t("allergies")} icon={ShieldAlert}>
            <AllergyList
              allergies={record.allergies}
              pastAllergies={record.pastAllergies}
              hospitalId={writeHospital}
            />
            {(reported ?? []).length > 0 && (
              <div className="mt-4 space-y-3 border-t pt-4">
                <p className="text-sm font-medium">{t("reportedAllergies")}</p>
                {(reported ?? []).map((r) => (
                  <div key={r.id} className="space-y-1 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {r.substance}
                        {r.reaction && ` · ${r.reaction}`}
                      </span>
                      <SourceBadge source="patient_reported" />
                    </div>
                    {confirmed.has(r.id) ? (
                      <p className="text-success text-xs">{t("confirmedAllergy")}</p>
                    ) : emergency ? null : (
                      <ActionForm
                        action={recordAllergy}
                        submitLabel={t("confirmAllergy")}
                        submitVariant="outline"
                        inlineSubmit
                        className="space-y-1"
                      >
                        <input type="hidden" name="patientId" value={patient.id} />
                        <input type="hidden" name="hospitalId" value={hospitalId} />
                        <input type="hidden" name="substance" value={r.substance} />
                        <input type="hidden" name="reaction" value={r.reaction ?? ""} />
                        <input type="hidden" name="reportedAllergyId" value={r.id} />
                      </ActionForm>
                    )}
                  </div>
                ))}
              </div>
            )}
            {!emergency && (
              <details className="mt-4 border-t pt-4 text-sm">
                <summary className="text-brand-blue cursor-pointer font-medium">
                  {t("addAllergy")}
                </summary>
                <ActionForm action={recordAllergy} submitLabel={t("saveAllergy")} className="mt-3">
                  <input type="hidden" name="patientId" value={patient.id} />
                  <input type="hidden" name="hospitalId" value={hospitalId} />
                  <TextField
                    name="substance"
                    id="allergy-substance"
                    label={t("substance")}
                    required
                    maxLength={200}
                  />
                  <TextField
                    name="reaction"
                    id="allergy-reaction"
                    label={t("reaction")}
                    maxLength={300}
                  />
                  <SelectField
                    name="severity"
                    id="allergy-severity"
                    label={t("severityLabel")}
                    defaultValue="unknown"
                    options={(["mild", "moderate", "severe", "unknown"] as const).map((s) => ({
                      value: s,
                      label: t(`severity.${s}`),
                    }))}
                  />
                </ActionForm>
              </details>
            )}
          </SectionCard>

          <SectionCard title={t("sharedSummaries")} icon={MessageSquareText}>
            {(reports ?? []).length === 0 ? (
              <p className="text-muted-foreground text-sm">{t("noSharedSummaries")}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {(reports ?? []).map((r) => (
                  <li key={r.pre_consultation_id}>
                    <Link
                      href={`/doctor/pre-consultations/${r.pre_consultation_id}`}
                      className="text-brand-blue inline-flex items-center gap-1 font-medium hover:underline"
                    >
                      <FileText className="size-4" aria-hidden="true" />
                      {t("summaryFor", {
                        date: r.appointment_starts_at
                          ? format.dateTime(new Date(r.appointment_starts_at), {
                              dateStyle: "medium",
                            })
                          : "—",
                      })}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          <p className="text-muted-foreground flex items-start gap-2 text-xs">
            <ClipboardList className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {t("chartAudited")}
          </p>
        </div>
      </div>
    </>
  );
}
