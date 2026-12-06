import Link from "next/link";
import { Bot, CalendarDays, CalendarPlus, History } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { AppointmentStatusBadge } from "@/components/appointments/appointment-status-badge";
import { CancelAppointment } from "@/components/appointments/cancel-appointment";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { OPEN_STATUSES, requestTime } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/forms/action-form";
import { cancelMyAppointment } from "@/server/actions/appointments";
import { startPreConsultation } from "@/server/actions/pre-consultation";

export const metadata = { title: "Appointments" };

export default async function PatientAppointmentsPage({
  searchParams,
}: PageProps<"/patient/appointments">) {
  await requireWorkspace("patient");
  const { done } = await searchParams;
  const supabase = await createClient();
  const [t, tPc, format] = await Promise.all([
    getTranslations("appointments"),
    getTranslations("preConsultation"),
    getFormatter(),
  ]);

  // Scoped in the database to the signed-in patient.
  const { data: rows, error } = await supabase.rpc("get_my_appointments");
  if (error) throw new Error("Could not load appointments");

  const now = requestTime();
  const upcoming = rows
    .filter((a) => OPEN_STATUSES.includes(a.status))
    .sort((a, b) => sortKey(a) - sortKey(b));
  const past = rows.filter((a) => !OPEN_STATUSES.includes(a.status));

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("patientSubtitle")}
        actions={
          <Button asChild>
            <Link href="/patient/appointments/new">
              <CalendarPlus aria-hidden="true" />
              {t("bookOrRequest")}
            </Link>
          </Button>
        }
      />
      {(done === "booked" || done === "requested") && (
        <p role="status" className="bg-success-soft text-success mb-6 rounded-lg px-4 py-3 text-sm">
          {t(done === "booked" ? "bookedNotice" : "requestedNotice")}
        </p>
      )}

      {done === "ai_withdrawn" && (
        <p role="status" className="bg-success-soft text-success mb-6 rounded-lg px-4 py-3 text-sm">
          {tPc("withdrawnNotice")}
        </p>
      )}

      <div className="grid gap-6">
        <SectionCard title={t("upcoming")} icon={CalendarDays}>
          {upcoming.length === 0 ? (
            <EmptyState icon={CalendarDays} title={t("upcomingEmpty")} />
          ) : (
            <ul className="divide-y">
              {upcoming.map((a) => {
                const canCancel =
                  a.status === "requested" ||
                  (a.status === "scheduled" && !!a.starts_at && Date.parse(a.starts_at) > now);
                return (
                  <li key={a.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">
                          {a.starts_at
                            ? format.dateTime(new Date(a.starts_at), {
                                dateStyle: "full",
                                timeStyle: "short",
                                timeZone: a.timezone,
                              })
                            : t("requestedFor", {
                                date: format.dateTime(new Date(`${a.preferred_date}T12:00:00Z`), {
                                  dateStyle: "long",
                                  timeZone: "UTC",
                                }),
                                period: t(`period.${a.preferred_period ?? "any"}`),
                              })}
                        </p>
                        <p className="text-muted-foreground text-sm">
                          {[a.hospital_name, a.department_name, a.doctor_name]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <AppointmentStatusBadge status={a.status} />
                    </div>
                    {a.status === "requested" && (
                      <p className="text-muted-foreground text-sm">{t("requestPending")}</p>
                    )}
                    {a.reason && (
                      <p className="text-sm">
                        <span className="text-muted-foreground">{t("reason")}: </span>
                        {a.reason}
                      </p>
                    )}
                    <PrepareLink
                      appointmentId={a.id}
                      preConsultationId={a.pre_consultation_id}
                      status={a.pre_consultation_status}
                      eligible={
                        a.status === "requested" ||
                        (a.status === "scheduled" && !!a.starts_at && Date.parse(a.starts_at) > now)
                      }
                      labels={{
                        prepare: tPc("prepare"),
                        hint: tPc("prepareHint"),
                        continue: tPc("continue"),
                        review: tPc("reviewSummary"),
                        shared: tPc("sharedWithDoctor"),
                        urgent: tPc("urgentStopped"),
                      }}
                    />
                    {canCancel && (
                      <CancelAppointment appointmentId={a.id} action={cancelMyAppointment} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={t("past")} icon={History}>
          {past.length === 0 ? (
            <EmptyState icon={History} title={t("pastEmpty")} />
          ) : (
            <ul className="divide-y">
              {past.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-wrap items-start justify-between gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <div>
                    <p className="font-medium">
                      {a.starts_at
                        ? format.dateTime(new Date(a.starts_at), {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: a.timezone,
                          })
                        : t("neverScheduled")}
                    </p>
                    <p className="text-muted-foreground text-sm">
                      {[a.hospital_name, a.doctor_name].filter(Boolean).join(" · ")}
                    </p>
                    {a.status === "cancelled" && a.cancellation_reason && (
                      <p className="text-muted-foreground text-sm">
                        {t(a.cancelled_by_me ? "cancelledByYou" : "cancelledByHospital", {
                          reason: a.cancellation_reason,
                        })}
                      </p>
                    )}
                  </div>
                  <AppointmentStatusBadge status={a.status} />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}

function sortKey(a: {
  starts_at: string | null;
  preferred_date: string | null;
  created_at: string;
}) {
  return Date.parse(a.starts_at ?? a.preferred_date ?? a.created_at);
}

type PcStatus = "in_progress" | "urgent" | "report_ready" | "shared" | "abandoned";

/** Entry to the AI pre-consultation for one upcoming appointment. */
function PrepareLink({
  appointmentId,
  preConsultationId,
  status,
  eligible,
  labels,
}: {
  appointmentId: string;
  preConsultationId: string | null;
  status: PcStatus | null;
  eligible: boolean;
  labels: Record<"prepare" | "hint" | "continue" | "review" | "shared" | "urgent", string>;
}) {
  if (preConsultationId && status) {
    const [href, label] =
      status === "report_ready" || status === "shared"
        ? [
            `/patient/pre-consultations/${preConsultationId}/report`,
            labels[status === "shared" ? "shared" : "review"],
          ]
        : [
            `/patient/pre-consultations/${preConsultationId}`,
            labels[status === "urgent" ? "urgent" : "continue"],
          ];
    return (
      <Link
        href={href}
        className="text-brand-blue inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
      >
        <Bot className="size-4" aria-hidden="true" />
        {label}
      </Link>
    );
  }
  if (!eligible) return null;
  return (
    <div className="bg-secondary/60 space-y-2 rounded-lg p-3">
      <p className="text-muted-foreground text-sm">{labels.hint}</p>
      <ActionForm
        action={startPreConsultation}
        submitLabel={labels.prepare}
        submitVariant="outline"
        inlineSubmit
        className="space-y-2"
      >
        <input type="hidden" name="appointmentId" value={appointmentId} />
      </ActionForm>
    </div>
  );
}
