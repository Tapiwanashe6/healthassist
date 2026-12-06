import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Bot, FileText, Info, PersonStanding } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { BodyMarksForm } from "@/components/body/body-marks-form";
import { BodyMarksView } from "@/components/body/body-marks-view";
import { ActionForm } from "@/components/forms/action-form";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { ChatComposer } from "@/components/pre-consultation/chat-composer";
import { MessageBubble } from "@/components/pre-consultation/message-bubble";
import { Button } from "@/components/ui/button";
import { requireWorkspace } from "@/lib/auth/session";
import { marksFromRows } from "@/lib/body-regions";
import { createClient } from "@/lib/supabase/server";
import { savePreConsultationBodyMarks } from "@/server/actions/messaging";
import {
  generatePreConsultationReport,
  retryPreConsultationReply,
  withdrawAiProcessing,
} from "@/server/actions/pre-consultation";

export const metadata = { title: "Prepare for your appointment" };

const MAX_TURNS = 40;
const MAX_REPORTS = 3;

export default async function PreConsultationChatPage({
  params,
}: PageProps<"/patient/pre-consultations/[id]">) {
  await requireWorkspace("patient");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("preConsultation"), getFormatter()]);

  // RLS: a patient reads only their own pre-consultations and messages.
  const [{ data: pc }, { data: messages }, { data: appointments }, { data: marks }] =
    await Promise.all([
      supabase
        .from("pre_consultations")
        .select(
          "id, appointment_id, status, locale, patient_turns, report_generations, intake_state",
        )
        .eq("id", id)
        .maybeSingle(),
      supabase
        .from("pre_consultation_messages")
        .select("id, role, content")
        .eq("pre_consultation_id", id)
        .order("id", { ascending: true }),
      supabase.rpc("get_my_appointments"),
      supabase
        .from("body_marks")
        .select("region, side, kind, note")
        .eq("pre_consultation_id", id)
        .order("created_at"),
    ]);
  const bodyMarks = marksFromRows(marks ?? []);
  const marksLocked = pc?.status === "shared" || pc?.status === "abandoned";
  const tb = await getTranslations("body");
  if (!pc || !messages) notFound();
  const appt = appointments?.find((a) => a.id === pc.appointment_id);

  const open = pc.status === "in_progress";
  const last = messages.at(-1);
  const awaitingReply = open && last?.role === "patient";
  const patientTurns = messages.filter((m) => m.role === "patient").length;
  const ready =
    (pc.intake_state as { ready_for_summary?: boolean } | null)?.ready_for_summary === true;
  const canGenerate =
    pc.report_generations < MAX_REPORTS &&
    patientTurns > 0 &&
    !awaitingReply &&
    (pc.status === "in_progress" || pc.status === "urgent");
  const hasReport = pc.report_generations > 0 || pc.status === "shared";

  const when = appt?.starts_at
    ? format.dateTime(new Date(appt.starts_at), {
        dateStyle: "full",
        timeStyle: "short",
        timeZone: appt.timezone,
      })
    : t("requestedAppointment");
  const where = [appt?.hospital_name, appt?.doctor_name].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader
        title={t("chatTitle")}
        description={t("chatSubtitle", { when, where })}
        actions={
          hasReport ? (
            <Button asChild variant="outline">
              <Link href={`/patient/pre-consultations/${id}/report`}>
                <FileText aria-hidden="true" />
                {t("viewSummary")}
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className="grid max-w-3xl gap-6">
        <p className="border-brand-blue/30 bg-secondary text-primary flex items-start gap-3 rounded-xl border p-4 text-sm">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {t("notDoctorBanner")}
        </p>
        {pc.locale === "rw" && (
          <p
            role="status"
            className="border-warning/30 bg-warning-soft text-warning flex items-start gap-3 rounded-xl border p-4 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {t("unreviewedBanner")}
          </p>
        )}

        <SectionCard title={t("assistant")} icon={Bot}>
          <div className="space-y-4" aria-live="polite">
            <MessageBubble role="assistant" content={t("welcome")} />
            {messages.map((m) => (
              <MessageBubble key={m.id} role={m.role} content={m.content} />
            ))}
          </div>

          {awaitingReply && (
            <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <span className="text-muted-foreground">{t("noReply")}</span>
              <ActionForm
                action={retryPreConsultationReply}
                submitLabel={t("retry")}
                submitVariant="outline"
                inlineSubmit
                className="space-y-0"
              >
                <input type="hidden" name="preConsultationId" value={id} />
              </ActionForm>
            </div>
          )}

          {open && !awaitingReply && (
            <div className="mt-6 border-t pt-6">
              {ready && <p className="text-success mb-3 text-sm font-medium">{t("readyHint")}</p>}
              <ChatComposer preConsultationId={id} />
              <p className="text-muted-foreground mt-2 text-xs">
                {t("turnsLeft", { count: Math.max(0, MAX_TURNS - pc.patient_turns) })}
              </p>
            </div>
          )}
          {!open && pc.status !== "urgent" && (
            <p className="text-muted-foreground mt-6 border-t pt-6 text-sm">{t("closed")}</p>
          )}
        </SectionCard>

        {(!marksLocked || bodyMarks.length > 0) && (
          <SectionCard title={tb("title")} icon={PersonStanding}>
            {marksLocked ? (
              <BodyMarksView marks={bodyMarks} source="patient_reported" />
            ) : (
              <>
                <p className="text-muted-foreground mb-4 text-sm">{tb("subtitle")}</p>
                <BodyMarksForm
                  action={savePreConsultationBodyMarks}
                  hidden={{ preConsultationId: id }}
                  initial={bodyMarks}
                  submitLabel={tb("save")}
                />
              </>
            )}
          </SectionCard>
        )}

        {canGenerate && (
          <SectionCard title={t("prepareSummary")} icon={FileText}>
            <p className="text-muted-foreground mb-4 text-sm">
              {pc.status === "urgent" ? t("urgentSummaryHint") : t("prepareSummaryHint")}
            </p>
            <ActionForm
              action={generatePreConsultationReport}
              submitLabel={t("prepareSummary")}
              submitVariant={ready || pc.status === "urgent" ? "default" : "outline"}
            >
              <input type="hidden" name="preConsultationId" value={id} />
            </ActionForm>
          </SectionCard>
        )}

        <details className="text-sm">
          <summary className="text-destructive cursor-pointer font-medium select-none hover:underline">
            {t("withdrawTitle")}
          </summary>
          <div className="mt-3 space-y-3">
            <p className="text-muted-foreground">{t("withdrawBody")}</p>
            <ActionForm
              action={withdrawAiProcessing}
              submitLabel={t("withdraw")}
              submitVariant="destructive"
            >
              <label className="flex items-start gap-3">
                <input type="checkbox" name="confirm" className="mt-0.5 size-5 shrink-0" />
                <span>{t("withdrawConfirm")}</span>
              </label>
            </ActionForm>
          </div>
        </details>
      </div>
    </>
  );
}
