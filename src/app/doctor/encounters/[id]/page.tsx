import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  FileText,
  FlaskConical,
  ListChecks,
  Lock,
  NotebookPen,
  PersonStanding,
  Pill,
  Stethoscope,
} from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { BodyMarksForm } from "@/components/body/body-marks-form";
import { EncounterNotesForm } from "@/components/clinical/encounter-notes-form";
import { EncounterRecord } from "@/components/clinical/encounter-record";
import { PrescriptionForm } from "@/components/clinical/prescription-form";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { InvestigationList } from "@/components/record/investigation-list";
import { OutcomeForm, OutcomeList } from "@/components/record/outcomes";
import { Button } from "@/components/ui/button";
import { requestTime } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { loadClinicalRecord, type EncounterWithItems } from "@/lib/clinical";
import { marksFromRows } from "@/lib/body-regions";
import { createClient } from "@/lib/supabase/server";
import { saveEncounterBodyMarks } from "@/server/actions/messaging";
import {
  addDiagnosis,
  amendEncounter,
  discardEncounter,
  markReportReviewed,
  removeEncounterItem,
} from "@/server/actions/clinical";
import { orderInvestigation } from "@/server/actions/record";

export const metadata = { title: "Visit record" };

export default async function EncounterPage({
  params,
  searchParams,
}: PageProps<"/doctor/encounters/[id]">) {
  const viewer = await requireWorkspace("doctor");
  const [{ id }, { done }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [t, tr, format] = await Promise.all([
    getTranslations("clinical"),
    getTranslations("record"),
    getFormatter(),
  ]);

  // RLS: a draft only for its author; a signed record with an open chart
  // session (own hospital, or another hospital's under consent).
  const { data: row } = await supabase
    .from("encounters")
    .select("id, patient_id, hospital_id, status")
    .eq("id", id)
    .maybeSingle();
  if (!row) {
    return (
      <>
        <PageHeader title={t("visitRecord")} />
        <SectionCard title={t("notAvailableTitle")} icon={Lock} className="max-w-2xl">
          <EmptyState icon={Lock} title={t("notAvailableBody")} />
          <Button asChild variant="outline" className="mt-4">
            <Link href="/doctor/patients">{t("backToPatients")}</Link>
          </Button>
        </SectionCard>
      </>
    );
  }

  const nowIso = new Date(requestTime()).toISOString();
  const [{ data: patient }, { data: session }, record, { data: reported }] = await Promise.all([
    supabase
      .from("patient_profiles")
      .select("id, full_name, record_number")
      .eq("id", row.patient_id)
      .maybeSingle(),
    supabase
      .from("record_access_sessions")
      .select("id")
      .eq("patient_id", row.patient_id)
      .eq("hospital_id", row.hospital_id)
      .eq("accessor_id", viewer.userId)
      .is("closed_at", null)
      .gt("expires_at", nowIso)
      .limit(1)
      .maybeSingle(),
    loadClinicalRecord(supabase, row.patient_id, {
      audience: "doctor",
      hospitalId: row.hospital_id,
    }),
    supabase.from("reported_allergies").select("substance").eq("patient_id", row.patient_id),
  ]);
  const all: EncounterWithItems[] = [
    ...record.drafts,
    ...record.visits,
    ...record.visits.flatMap((v) => v.previous),
  ];
  const e = all.find((x) => x.id === id);
  if (!e) notFound();
  const chartHref = `/doctor/patients/${row.patient_id}?hospital=${row.hospital_id}`;
  const title = patient?.full_name ?? t("visitRecord");
  const description = [patient?.record_number, e.hospitalName].filter(Boolean).join(" · ");
  const editable = e.status === "draft" && e.doctor_id === viewer.userId && !!session;
  // Tests and outcomes belong to the visit across its versions (D32, D37).
  const current = record.visits.find((v) => v.id === e.id || v.previous.some((p) => p.id === e.id));
  const versionIds = new Set(current ? [current.id, ...current.previous.map((p) => p.id)] : [e.id]);
  const tests = record.investigations.filter((i) => versionIds.has(i.encounter_id));
  const knownAllergies = [
    ...record.allergies.map((a) => a.substance),
    ...(reported ?? []).map((r) => `${r.substance} (${t("patientReportedShort")})`),
  ];

  const header = (
    <PageHeader
      title={title}
      description={description}
      actions={
        <Button asChild variant="outline">
          <Link href={chartHref}>{t("backToChart")}</Link>
        </Button>
      }
    />
  );

  // ---------------------------------------------------------------------------
  // Signed or superseded: read-only; amend with a reason (D32).
  // ---------------------------------------------------------------------------
  if (e.status !== "draft") {
    return (
      <>
        {header}
        {done === "signed" && (
          <p
            role="status"
            className="bg-success-soft text-success mb-6 rounded-lg px-4 py-3 text-sm"
          >
            {t("signedNotice")}
          </p>
        )}
        <div className="grid max-w-3xl gap-6">
          {e.status === "superseded" && (
            <p className="text-muted-foreground text-sm">{t("supersededVersion")}</p>
          )}
          <SectionCard title={t("visitRecord")} icon={Stethoscope}>
            <div className="space-y-4">
              <EncounterRecord encounter={e} audience="doctor" />
              <OutcomeList
                outcomes={record.outcomes.filter((o) => versionIds.has(o.encounter_id))}
              />
              {e.status === "signed" && session && (
                <OutcomeForm encounterId={e.id} audience="doctor" />
              )}
            </div>
          </SectionCard>
          {tests.length > 0 && (
            <SectionCard title={tr("tests")} icon={FlaskConical}>
              <InvestigationList
                investigations={tests}
                audience="doctor"
                hospitalId={session ? row.hospital_id : undefined}
                signedEncounterIds={versionIds}
              />
            </SectionCard>
          )}
          {e.status === "signed" && session && (
            <SectionCard title={t("amendTitle")} icon={NotebookPen}>
              <p className="text-muted-foreground mb-4 text-sm">{t("amendBody")}</p>
              <ActionForm action={amendEncounter} submitLabel={t("amend")} submitVariant="outline">
                <input type="hidden" name="encounterId" value={e.id} />
                <TextAreaField
                  name="reason"
                  label={t("amendReason")}
                  required
                  minLength={5}
                  maxLength={500}
                  rows={2}
                />
              </ActionForm>
            </SectionCard>
          )}
        </div>
      </>
    );
  }

  // ---------------------------------------------------------------------------
  // Draft
  // ---------------------------------------------------------------------------
  if (!editable) {
    return (
      <>
        {header}
        <SectionCard title={t("openChartTitle")} icon={Lock} className="max-w-2xl">
          <p className="text-muted-foreground mb-4 text-sm">{t("reopenToContinue")}</p>
          <Button asChild>
            <Link href={chartHref}>{t("backToChart")}</Link>
          </Button>
        </SectionCard>
      </>
    );
  }

  const [tb, { data: examMarks }] = await Promise.all([
    getTranslations("body"),
    supabase
      .from("body_marks")
      .select("region, side, kind, note")
      .eq("encounter_id", e.id)
      .order("created_at"),
  ]);

  return (
    <>
      {header}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid content-start gap-6 lg:col-span-2">
          {e.amendment_reason && (
            <p className="bg-secondary rounded-lg px-4 py-3 text-sm">
              {t("amendingNote", { reason: e.amendment_reason })}
            </p>
          )}
          <SectionCard title={t("notes")} icon={NotebookPen}>
            <EncounterNotesForm key={e.id} encounterId={e.id} content={e} />
          </SectionCard>
          <SectionCard title={tb("doctorTitle")} icon={PersonStanding}>
            <p className="text-muted-foreground mb-4 text-sm">{tb("doctorSubtitle")}</p>
            <BodyMarksForm
              key={`marks-${e.id}`}
              action={saveEncounterBodyMarks}
              hidden={{ encounterId: e.id }}
              initial={marksFromRows(examMarks ?? [])}
              submitLabel={tb("save")}
            />
          </SectionCard>
        </div>

        <div className="grid content-start gap-6">
          <section
            className={
              knownAllergies.length
                ? "border-warning/30 bg-warning-soft text-warning rounded-xl border p-4 text-sm"
                : "text-muted-foreground rounded-xl border p-4 text-sm"
            }
          >
            <p className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="size-4" aria-hidden="true" />
              {t("knownAllergies")}
            </p>
            <p className="mt-1">
              {knownAllergies.length ? knownAllergies.join(", ") : t("noAllergies")}
            </p>
          </section>

          {e.pre_consultation_id && (
            <SectionCard title={t("preConsultation")} icon={FileText}>
              <Link
                href={`/doctor/pre-consultations/${e.pre_consultation_id}`}
                className="text-brand-blue text-sm font-medium hover:underline"
              >
                {t("readSummary")}
              </Link>
              {e.report_reviewed_at ? (
                <p className="text-success mt-3 text-sm">
                  {t("reviewedAt", {
                    date: format.dateTime(new Date(e.report_reviewed_at), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  })}
                </p>
              ) : (
                <ActionForm
                  action={markReportReviewed}
                  submitLabel={t("markReviewed")}
                  submitVariant="outline"
                  inlineSubmit
                  className="mt-3 space-y-2"
                >
                  <input type="hidden" name="encounterId" value={e.id} />
                </ActionForm>
              )}
            </SectionCard>
          )}

          <SectionCard title={t("diagnoses")} icon={ListChecks}>
            {e.diagnoses.length > 0 && (
              <ul className="mb-4 space-y-2 text-sm">
                {e.diagnoses.map((d) => (
                  <li key={d.id} className="flex items-start justify-between gap-2">
                    <span>
                      <span className="font-medium">{d.description}</span>
                      {d.icd10_code && (
                        <span className="text-muted-foreground font-mono"> ({d.icd10_code})</span>
                      )}
                      <span className="text-muted-foreground">
                        {" "}
                        · {t(`diagnosisStatus.${d.status}`)}
                      </span>
                    </span>
                    <RemoveButton
                      encounterId={e.id}
                      kind="diagnosis"
                      itemId={d.id}
                      label={t("remove")}
                    />
                  </li>
                ))}
              </ul>
            )}
            <ActionForm
              action={addDiagnosis}
              submitLabel={t("addDiagnosis")}
              submitVariant="outline"
            >
              <input type="hidden" name="encounterId" value={e.id} />
              <TextField
                name="description"
                id="dx-description"
                label={t("diagnosis")}
                required
                maxLength={300}
              />
              <TextField
                name="icd10Code"
                id="dx-code"
                label={t("icd10")}
                maxLength={12}
                placeholder="J02.9"
                hint={t("icd10Hint")}
              />
              <SelectField
                name="status"
                id="dx-status"
                label={t("diagnosisStatusLabel")}
                defaultValue="provisional"
                options={(["provisional", "confirmed", "ruled_out"] as const).map((s) => ({
                  value: s,
                  label: t(`diagnosisStatus.${s}`),
                }))}
              />
            </ActionForm>
          </SectionCard>

          <SectionCard title={t("prescriptions")} icon={Pill}>
            {e.prescriptions.length > 0 && (
              <ul className="mb-4 space-y-2 text-sm">
                {e.prescriptions.map((p) => (
                  <li key={p.id} className="flex items-start justify-between gap-2">
                    <span>
                      <span className="font-medium">
                        {p.medicine}
                        {p.strength && ` ${p.strength}`}
                      </span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {[p.route, p.frequency, p.duration].filter(Boolean).join(" · ")}
                      </span>
                      {p.allergy_acknowledged && (
                        <span className="text-warning block text-xs">
                          {t("allergyAcknowledged", { allergies: p.allergy_matches.join(", ") })}
                        </span>
                      )}
                    </span>
                    <RemoveButton
                      encounterId={e.id}
                      kind="prescription"
                      itemId={p.id}
                      label={t("remove")}
                    />
                  </li>
                ))}
              </ul>
            )}
            <PrescriptionForm encounterId={e.id} />
          </SectionCard>

          <SectionCard title={tr("tests")} icon={FlaskConical}>
            {tests.filter((i) => i.encounter_id === e.id).length > 0 && (
              <ul className="mb-4 space-y-2 text-sm">
                {tests
                  .filter((i) => i.encounter_id === e.id)
                  .map((i) => (
                    <li key={i.id} className="flex items-start justify-between gap-2">
                      <span>
                        <span className="font-medium">{i.name}</span>
                        <span className="text-muted-foreground"> · {tr(`testKind.${i.kind}`)}</span>
                      </span>
                      <RemoveButton
                        encounterId={e.id}
                        kind="investigation"
                        itemId={i.id}
                        label={t("remove")}
                      />
                    </li>
                  ))}
              </ul>
            )}
            {tests.some((i) => i.encounter_id !== e.id) && (
              <p className="text-muted-foreground mb-3 text-xs">{tr("testsOnEarlierVersion")}</p>
            )}
            <ActionForm
              action={orderInvestigation}
              submitLabel={tr("orderTest")}
              submitVariant="outline"
            >
              <input type="hidden" name="encounterId" value={e.id} />
              <TextField
                name="name"
                id="test-name"
                label={tr("testName")}
                required
                maxLength={200}
              />
              <SelectField
                name="kind"
                id="test-kind"
                label={tr("testKindLabel")}
                defaultValue="laboratory"
                options={(["laboratory", "imaging", "other"] as const).map((k) => ({
                  value: k,
                  label: tr(`testKind.${k}`),
                }))}
              />
              <TextField name="notes" id="test-notes" label={tr("testNotes")} maxLength={1000} />
            </ActionForm>
          </SectionCard>

          <details className="text-sm">
            <summary className="text-destructive cursor-pointer font-medium select-none hover:underline">
              {t("discardTitle")}
            </summary>
            <ActionForm
              action={discardEncounter}
              submitLabel={t("discard")}
              submitVariant="destructive"
              className="mt-3"
            >
              <input type="hidden" name="encounterId" value={e.id} />
              <input type="hidden" name="patientId" value={e.patient_id} />
              <input type="hidden" name="hospitalId" value={e.hospital_id} />
              <label className="flex items-start gap-3">
                <input type="checkbox" name="confirm" className="mt-0.5 size-5 shrink-0" />
                <span>{t("discardConfirm")}</span>
              </label>
            </ActionForm>
          </details>
        </div>
      </div>
    </>
  );
}

function RemoveButton({
  encounterId,
  kind,
  itemId,
  label,
}: {
  encounterId: string;
  kind: "diagnosis" | "prescription" | "investigation";
  itemId: string;
  label: string;
}) {
  return (
    <ActionForm
      action={removeEncounterItem}
      submitLabel={label}
      submitVariant="outline"
      inlineSubmit
      className="space-y-0"
    >
      <input type="hidden" name="encounterId" value={encounterId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="itemId" value={itemId} />
    </ActionForm>
  );
}
