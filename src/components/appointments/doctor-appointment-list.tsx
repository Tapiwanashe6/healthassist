import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { AppointmentStatusBadge } from "@/components/appointments/appointment-status-badge";
import { ActionForm } from "@/components/forms/action-form";
import { requestTime, type AppointmentStatus } from "@/lib/appointments";
import { updateAppointmentStatusAsDoctor } from "@/server/actions/appointments";
import { openSharedReport } from "@/server/actions/pre-consultation";

export type DoctorAppointment = {
  id: string;
  hospital_name: string;
  timezone: string;
  patient_name: string;
  record_number: string;
  department_name: string | null;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  reason: string | null;
  hospital_id?: string;
  patient_id?: string;
  /** The pre-consultation the patient shared for this appointment (if still shared). */
  shared_report_id?: string | null;
};

/** The doctor's own appointments, with the visit actions they may take. */
export async function DoctorAppointmentList({
  rows,
  showDate = false,
  actions = true,
}: {
  rows: DoctorAppointment[];
  showDate?: boolean;
  actions?: boolean;
}) {
  const [t, tPc, tC, format] = await Promise.all([
    getTranslations("appointments"),
    getTranslations("preConsultation"),
    getTranslations("clinical"),
    getFormatter(),
  ]);
  const now = requestTime();
  return (
    <ul className="divide-y">
      {rows.map((a) => {
        const next =
          a.status === "checked_in"
            ? { status: "in_progress", label: t("startVisit") }
            : a.status === "in_progress"
              ? { status: "completed", label: t("completeVisit") }
              : null;
        const canNoShow =
          (a.status === "scheduled" || a.status === "checked_in") && Date.parse(a.starts_at) <= now;
        return (
          <li key={a.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium">
                  <span className="tabular-nums">
                    {format.dateTime(new Date(a.starts_at), {
                      ...(showDate ? { dateStyle: "medium" } : {}),
                      timeStyle: "short",
                      timeZone: a.timezone,
                    })}
                  </span>
                  {" · "}
                  {a.patient_name}
                </p>
                <p className="text-muted-foreground text-xs">
                  <span className="font-mono">{a.record_number}</span>
                  {" · "}
                  {[a.hospital_name, a.department_name].filter(Boolean).join(" · ")}
                </p>
                {a.reason && (
                  <p className="mt-1 text-sm">
                    <span className="text-muted-foreground">{t("reason")}: </span>
                    {a.reason}
                  </p>
                )}
              </div>
              <AppointmentStatusBadge status={a.status} />
            </div>
            {a.patient_id &&
              a.hospital_id &&
              a.status !== "cancelled" &&
              a.status !== "no_show" && (
                <Link
                  href={`/doctor/patients/${a.patient_id}?hospital=${a.hospital_id}`}
                  className="text-brand-blue inline-block text-sm font-medium hover:underline"
                >
                  {tC("patientChart")}
                </Link>
              )}
            {a.shared_report_id && a.patient_id && a.hospital_id && (
              <ActionForm
                action={openSharedReport}
                submitLabel={tPc("doctorOpen")}
                submitVariant="outline"
                inlineSubmit
                className="space-y-0"
              >
                <input type="hidden" name="preConsultationId" value={a.shared_report_id} />
                <input type="hidden" name="patientId" value={a.patient_id} />
                <input type="hidden" name="hospitalId" value={a.hospital_id} />
              </ActionForm>
            )}
            {actions && (next || canNoShow) && (
              <div className="flex flex-wrap gap-2">
                {next && (
                  <ActionForm
                    action={updateAppointmentStatusAsDoctor}
                    submitLabel={next.label}
                    inlineSubmit
                    className="space-y-0"
                  >
                    <input type="hidden" name="appointmentId" value={a.id} />
                    <input type="hidden" name="status" value={next.status} />
                  </ActionForm>
                )}
                {canNoShow && (
                  <ActionForm
                    action={updateAppointmentStatusAsDoctor}
                    submitLabel={t("markNoShow")}
                    submitVariant="outline"
                    inlineSubmit
                    className="space-y-0"
                  >
                    <input type="hidden" name="appointmentId" value={a.id} />
                    <input type="hidden" name="status" value="no_show" />
                  </ActionForm>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
