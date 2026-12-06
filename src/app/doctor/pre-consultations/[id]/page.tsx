import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, FileText, Lock, PersonStanding } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { BodyMarksView } from "@/components/body/body-marks-view";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { ReportView } from "@/components/pre-consultation/report-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireWorkspace } from "@/lib/auth/session";
import { marksFromRows, type MarkKind } from "@/lib/body-regions";
import { parseReport } from "@/lib/pre-consultation";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Pre-consultation summary" };

type SharedReport = {
  patient_name: string;
  record_number: string;
  appointment_starts_at: string | null;
  locale: string;
  shared_at: string;
  version: number;
  edited_by_patient: boolean;
  model: string | null;
  prompt_version: string | null;
  content: unknown;
  urgent_flags: {
    source: "rule" | "model";
    code: string;
    detail: string | null;
    created_at: string;
  }[];
  /** D48: where the patient marked symptoms (patient-reported). */
  body_marks?: {
    region: string;
    side: "left" | "right" | "both" | null;
    kind: MarkKind;
    note: string | null;
  }[];
};

export default async function DoctorPreConsultationPage({
  params,
}: PageProps<"/doctor/pre-consultations/[id]">) {
  await requireWorkspace("doctor");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [t, tErrors, format] = await Promise.all([
    getTranslations("preConsultation"),
    getTranslations("errors"),
    getFormatter(),
  ]);

  // Needs an open chart session and the patient's active consent; every read
  // is audited (get_pre_consultation_report).
  const { data, error } = await supabase.rpc("get_pre_consultation_report", {
    p_pre_consultation_id: id,
  });
  const shared = data as SharedReport | null;
  const report = shared ? parseReport(shared.content) : null;

  if (error || !shared || !report) {
    return (
      <>
        <PageHeader title={t("doctorTitle")} />
        <SectionCard title={t("noAccessTitle")} icon={Lock} className="max-w-2xl">
          <EmptyState icon={Lock} title={tErrors("no_access")} />
          <Button asChild variant="outline" className="mt-4">
            <Link href="/doctor/appointments">{t("backToSchedule")}</Link>
          </Button>
        </SectionCard>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t("doctorTitle")}
        description={t("doctorSubtitle", {
          patient: shared.patient_name,
          record: shared.record_number,
          when: shared.appointment_starts_at
            ? format.dateTime(new Date(shared.appointment_starts_at), {
                dateStyle: "medium",
                timeStyle: "short",
              })
            : "—",
        })}
        actions={
          <Button asChild variant="outline">
            <Link href="/doctor/appointments">{t("backToSchedule")}</Link>
          </Button>
        }
      />

      <div className="grid max-w-3xl gap-6">
        <p className="border-warning/30 bg-warning-soft text-warning flex items-start gap-3 rounded-xl border p-4 text-sm font-medium">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {t("doctorLabel")}
        </p>

        {shared.urgent_flags.length > 0 && (
          <section
            role="alert"
            className="border-destructive/30 bg-destructive-soft text-destructive rounded-xl border p-4"
          >
            <h2 className="mb-2 font-semibold">{t("urgentFlags")}</h2>
            <ul className="space-y-1 text-sm">
              {shared.urgent_flags.map((f, i) => (
                <li key={i}>
                  <span className="font-medium">
                    {t(f.source === "rule" ? "flagRule" : "flagModel")}:
                  </span>{" "}
                  {f.detail ?? f.code} ·{" "}
                  {format.dateTime(new Date(f.created_at), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </li>
              ))}
            </ul>
          </section>
        )}

        <SectionCard
          title={t("aiLabel")}
          icon={FileText}
          action={
            shared.edited_by_patient ? (
              <Badge variant="secondary">{t("editedByPatient")}</Badge>
            ) : undefined
          }
        >
          {shared.locale === "rw" && (
            <p className="text-muted-foreground mb-4 text-xs">{t("machineTranslated")}</p>
          )}
          <ReportView report={report} audience="doctor" />
          <p className="text-muted-foreground mt-6 border-t pt-3 text-xs">
            {t("provenance", {
              date: format.dateTime(new Date(shared.shared_at), { dateStyle: "medium" }),
              version: shared.version,
              model: shared.model ?? "—",
              prompt: shared.prompt_version ?? "—",
            })}
          </p>
        </SectionCard>

        {(shared.body_marks?.length ?? 0) > 0 && (
          <SectionCard title={t("bodyMarksTitle")} icon={PersonStanding}>
            <BodyMarksView
              marks={marksFromRows(shared.body_marks ?? [])}
              source="patient_reported"
            />
          </SectionCard>
        )}
      </div>
    </>
  );
}
