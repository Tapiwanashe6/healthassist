import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, FileText, PencilLine, Share2 } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextAreaField, TextField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { ReportView } from "@/components/pre-consultation/report-view";
import { Button } from "@/components/ui/button";
import { requireWorkspace } from "@/lib/auth/session";
import { ITEM_LABEL_FIELD, parseReport, REPORT_SECTIONS } from "@/lib/pre-consultation";
import { createClient } from "@/lib/supabase/server";
import {
  generatePreConsultationReport,
  savePreConsultationReport,
  sharePreConsultationReport,
} from "@/server/actions/pre-consultation";

export const metadata = { title: "Your pre-consultation summary" };

const MAX_REPORTS = 3;
const ADD_KEYS = {
  symptoms: "addSymptoms",
  medications: "addMedications",
  allergies: "addAllergies",
  conditions: "addConditions",
} as const;

export default async function PreConsultationReportPage({
  params,
  searchParams,
}: PageProps<"/patient/pre-consultations/[id]/report">) {
  const viewer = await requireWorkspace("patient");
  const { id } = await params;
  const { done } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const t = await getTranslations("preConsultation");

  // RLS: the patient's own pre-consultation and report versions only.
  const [{ data: pc }, { data: latest }, { data: appointments }, { data: policies }] =
    await Promise.all([
      supabase
        .from("pre_consultations")
        .select("id, appointment_id, status, report_generations, consent_id, shared_report_id")
        .eq("id", id)
        .maybeSingle(),
      supabase
        .from("pre_consultation_reports")
        .select("id, version, author, content")
        .eq("pre_consultation_id", id)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.rpc("get_my_appointments"),
      supabase
        .from("consent_policies")
        .select("id, title, version, summary, body, locale")
        .eq("kind", "record_sharing")
        .eq("jurisdiction_code", viewer.jurisdictionCode)
        .in("locale", [viewer.locale, "en"])
        .lte("effective_from", new Date().toISOString())
        .order("version", { ascending: false }),
    ]);
  if (!pc) notFound();
  const report = latest ? parseReport(latest.content) : null;
  if (!report || !latest) notFound();
  const hospital = appointments?.find((a) => a.id === pc.appointment_id)?.hospital_name ?? "";
  const policy = policies?.find((p) => p.locale === viewer.locale) ?? policies?.[0];

  const editable = pc.status === "report_ready";
  const regenerationsLeft = MAX_REPORTS - pc.report_generations;

  return (
    <>
      <PageHeader
        title={t("reportTitle")}
        description={t("reportSubtitle")}
        actions={
          <Button asChild variant="outline">
            <Link href={`/patient/pre-consultations/${id}`}>{t("backToChat")}</Link>
          </Button>
        }
      />

      {done === "saved" && (
        <p role="status" className="bg-success-soft text-success mb-6 rounded-lg px-4 py-3 text-sm">
          {t("savedNotice")}
        </p>
      )}
      {pc.status === "shared" && (
        <div
          role="status"
          className="bg-success-soft text-success mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            {t("sharedNotice", { hospital })}
          </span>
          {pc.consent_id && (
            <Link href={`/patient/sharing/${pc.consent_id}`} className="font-medium underline">
              {t("manageSharing")}
            </Link>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title={t("aiLabel")}
          icon={FileText}
          action={
            <span className="text-muted-foreground text-xs">
              {t("version", { version: latest.version })} ·{" "}
              {t(latest.author === "ai" ? "authorAi" : "authorPatient")}
            </span>
          }
        >
          <ReportView report={report} />
        </SectionCard>

        <div className="grid content-start gap-6">
          {editable && policy && (
            <SectionCard title={t("shareTitle")} icon={Share2}>
              <p className="mb-4 text-sm">{t("shareBody", { hospital })}</p>
              <ActionForm action={sharePreConsultationReport} submitLabel={t("share")}>
                <input type="hidden" name="preConsultationId" value={id} />
                <input type="hidden" name="policyId" value={policy.id} />
                <details className="rounded-lg border p-3 text-sm">
                  <summary className="cursor-pointer font-medium">
                    {t("policyVersion", { title: policy.title, version: policy.version })}
                  </summary>
                  <p className="mt-2">{policy.summary}</p>
                  <p className="text-muted-foreground mt-2 whitespace-pre-line">{policy.body}</p>
                </details>
                <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" name="understood" className="mt-0.5 size-5 shrink-0" />
                  <span>{t("shareUnderstood", { hospital })}</span>
                </label>
              </ActionForm>
            </SectionCard>
          )}

          {editable && (
            <SectionCard title={t("editTitle")} icon={PencilLine}>
              <ActionForm
                key={latest.version}
                action={savePreConsultationReport}
                submitLabel={t("saveEdits")}
                submitVariant="outline"
              >
                <input type="hidden" name="preConsultationId" value={id} />
                <TextAreaField
                  name="summary"
                  label={t("summaryLabel")}
                  defaultValue={report.chief_concern.summary}
                  maxLength={300}
                  rows={2}
                />
                {REPORT_SECTIONS.map((section) => {
                  const items = report[section] as Record<string, string | null>[];
                  return (
                    <fieldset key={section} className="space-y-3">
                      <legend className="text-primary mb-2 text-sm font-semibold">
                        {t(section)}
                      </legend>
                      {items.map((item, i) => (
                        <div key={i} className="flex items-end gap-3">
                          <TextField
                            name={`label.${section}.${i}`}
                            label={t("itemLabel", { section: t(section), n: i + 1 })}
                            defaultValue={item[ITEM_LABEL_FIELD[section]] ?? ""}
                            maxLength={200}
                            className="flex-1"
                          />
                          <label className="flex h-11 items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              name={`remove.${section}.${i}`}
                              className="size-4"
                            />
                            {t("remove")}
                          </label>
                        </div>
                      ))}
                      <TextAreaField
                        name={`add.${section}`}
                        label={t(ADD_KEYS[section])}
                        rows={2}
                        maxLength={2000}
                      />
                    </fieldset>
                  );
                })}
                <fieldset className="space-y-3">
                  <legend className="text-primary mb-2 text-sm font-semibold">
                    {t("questions")}
                  </legend>
                  {report.patient_questions.map((q, i) => (
                    <label key={i} className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        name={`remove.questions.${i}`}
                        className="mt-0.5 size-4"
                      />
                      <span>
                        {t("remove")}: {q}
                      </span>
                    </label>
                  ))}
                  <TextAreaField
                    name="add.questions"
                    label={t("addQuestions")}
                    rows={2}
                    maxLength={3000}
                  />
                </fieldset>
              </ActionForm>
            </SectionCard>
          )}

          {editable && regenerationsLeft > 0 && (
            <SectionCard title={t("regenerate")} icon={FileText}>
              <p className="text-muted-foreground mb-4 text-sm">
                {t("regenerateHint", { count: regenerationsLeft })}
              </p>
              <ActionForm
                action={generatePreConsultationReport}
                submitLabel={t("regenerate")}
                submitVariant="outline"
              >
                <input type="hidden" name="preConsultationId" value={id} />
              </ActionForm>
            </SectionCard>
          )}
        </div>
      </div>
    </>
  );
}
