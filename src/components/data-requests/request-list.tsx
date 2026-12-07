import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField } from "@/components/forms/form-controls";
import { requestTime } from "@/lib/appointments";
import { cn } from "@/lib/utils";
import { answerDataRequest, confirmDataRequestRefusal } from "@/server/actions/safety";

export type DataRequestRow = {
  id: string;
  kind: "access" | "correction" | "erasure" | "objection";
  status: "open" | "completed" | "declined";
  details: string;
  due_at: string;
  created_at: string;
  response: string | null;
  responded_at: string | null;
  hospital_id: string | null;
  patient_id: string;
  patientLabel?: string;
  /** D55: a refusal one platform administrator proposed, awaiting a second. */
  refusal_proposed_by?: string | null;
  refusal_proposed_at?: string | null;
  refusal_proposed_response?: string | null;
};

/** D43: requests for the doctor or platform administrator who must answer them. */
export async function DataRequestList({
  requests,
  answerable,
  chartLinks = false,
  viewerId,
}: {
  requests: DataRequestRow[];
  answerable: boolean;
  chartLinks?: boolean;
  viewerId?: string;
}) {
  const [t, tp, format] = await Promise.all([
    getTranslations("dataRequests"),
    getTranslations("privacy"),
    getFormatter(),
  ]);
  const now = requestTime();
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  return (
    <ul className="space-y-4">
      {requests.map((r) => {
        const overdue = r.status === "open" && Date.parse(r.due_at) < now;
        return (
          <li key={r.id} className="rounded-lg border p-4 text-sm">
            <article aria-label={`${tp(`kinds.${r.kind}`)} · ${r.patientLabel ?? ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">
                    {tp(`kinds.${r.kind}`)}
                    {r.patientLabel && ` · ${r.patientLabel}`}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {tp("submittedOn", { date: date(r.created_at) })}
                  </p>
                </div>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-xs font-medium",
                    overdue
                      ? "bg-destructive-soft text-destructive"
                      : r.status === "open"
                        ? "bg-warning-soft text-warning"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  {r.status === "open"
                    ? overdue
                      ? t("overdue", { date: date(r.due_at) })
                      : t("due", { date: date(r.due_at) })
                    : tp(`status.${r.status}`)}
                </span>
              </div>
              <blockquote className="bg-muted mt-3 rounded-md px-3 py-2">{r.details}</blockquote>
              {chartLinks && r.hospital_id && (
                <Link
                  href={`/doctor/patients/${r.patient_id}?hospital=${r.hospital_id}`}
                  className="text-brand-blue mt-2 inline-block font-medium hover:underline"
                >
                  {t("openChart")}
                </Link>
              )}
              {r.response && (
                <p className="mt-3">
                  <span className="font-medium">
                    {tp("answeredOn", { date: date(r.responded_at!) })}:
                  </span>{" "}
                  {r.response}
                </p>
              )}
              {r.status === "open" && r.refusal_proposed_by && r.refusal_proposed_at && (
                <div className="border-warning/30 bg-warning-soft mt-3 space-y-2 rounded-md border px-3 py-2">
                  <p className="font-medium">
                    {t("refusalProposed", { date: date(r.refusal_proposed_at) })}
                  </p>
                  <p>{r.refusal_proposed_response}</p>
                  {r.refusal_proposed_by === viewerId ? (
                    <p className="text-muted-foreground text-xs">{t("awaitingSecondAdmin")}</p>
                  ) : (
                    answerable && (
                      <ActionForm
                        action={confirmDataRequestRefusal}
                        submitLabel={t("confirmRefusal")}
                        className="space-y-2"
                      >
                        <input type="hidden" name="requestId" value={r.id} />
                      </ActionForm>
                    )
                  )}
                </div>
              )}
              {answerable && r.status === "open" && (
                <ActionForm
                  action={answerDataRequest}
                  submitLabel={t("submit")}
                  className="mt-3 space-y-3"
                >
                  <input type="hidden" name="requestId" value={r.id} />
                  <SelectField
                    name="status"
                    id={`decision-${r.id}`}
                    label={t("decision")}
                    defaultValue={r.kind === "correction" ? "completed" : "declined"}
                    options={(["completed", "declined"] as const).map((s) => ({
                      value: s,
                      label: t(`decisions.${s}`),
                    }))}
                  />
                  <TextAreaField
                    name="response"
                    id={`response-${r.id}`}
                    label={t("answer")}
                    required
                    maxLength={4000}
                  />
                </ActionForm>
              )}
            </article>
          </li>
        );
      })}
    </ul>
  );
}
