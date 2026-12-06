import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-controls";
import { SourceBadge } from "@/components/provenance/source-badge";
import { requestTime } from "@/lib/appointments";
import type { InvestigationEntry } from "@/lib/clinical";
import { awaitingReview, type ResultVersion } from "@/lib/clinical-record";
import { cn } from "@/lib/utils";
import { recordResult, reviewResult } from "@/server/actions/record";

const INTERPRETATIONS = ["normal", "abnormal", "inconclusive"] as const;

/**
 * Tests and results (D37). Doctors see results at once and release each one
 * to the patient by reviewing it; patients see only released results, with
 * the doctor's comment.
 */
export async function InvestigationList({
  investigations,
  audience,
  hospitalId,
  signedEncounterIds,
}: {
  investigations: InvestigationEntry[];
  audience: "patient" | "doctor";
  /** Doctors: results are recorded at the hospital that ordered the test. */
  hospitalId?: string;
  signedEncounterIds?: Set<string>;
}) {
  const [t, format] = await Promise.all([getTranslations("record"), getFormatter()]);
  const today = new Date(requestTime()).toISOString().slice(0, 10);
  const day = (d: string) =>
    format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  const when = (d: string) => format.dateTime(new Date(d), { dateStyle: "medium" });

  if (investigations.length === 0)
    return <p className="text-muted-foreground text-sm">{t("noTests")}</p>;

  const resultBody = (r: ResultVersion) => (
    <div className="space-y-1">
      <p className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-medium",
            r.interpretation === "abnormal"
              ? "bg-warning-soft text-warning"
              : "bg-secondary text-primary",
          )}
        >
          {t(`interpretation.${r.interpretation}`)}
        </span>
        <span className="text-muted-foreground text-xs">
          {t("resultedOn", { date: day(r.resulted_on) })}
        </span>
      </p>
      <p className="whitespace-pre-line">{r.result_text}</p>
      {r.correction_reason && (
        <p className="text-muted-foreground text-xs">
          {t("resultCorrected", { reason: r.correction_reason })}
        </p>
      )}
      {r.review?.comment_for_patient && (
        <div className="bg-secondary rounded-lg p-2">
          <p className="text-primary text-xs font-semibold">
            {t(audience === "patient" ? "doctorComment" : "commentForPatient")}
          </p>
          <p className="whitespace-pre-line">{r.review.comment_for_patient}</p>
        </div>
      )}
    </div>
  );

  return (
    <ul className="divide-y">
      {investigations.map((i) => {
        const latest = i.results[0];
        const writable =
          audience === "doctor" &&
          hospitalId === i.hospital_id &&
          (signedEncounterIds?.has(i.encounter_id) ?? false);
        return (
          <li key={i.id} className="space-y-2 py-4 text-sm first:pt-0">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium">{i.name}</p>
                <p className="text-muted-foreground text-xs">
                  {t(`testKind.${i.kind}`)} · {i.hospitalName} ·{" "}
                  {t("orderedOn", { date: when(i.created_at) })}
                </p>
              </div>
              <SourceBadge source="clinician_verified" />
            </div>
            {audience === "doctor" && i.clinical_notes && (
              <p className="text-muted-foreground">{i.clinical_notes}</p>
            )}

            {!latest ? (
              <p className="text-muted-foreground">
                {t(audience === "patient" ? "resultNotYetShared" : "awaitingResult")}
              </p>
            ) : (
              <>
                {resultBody(latest)}
                {audience === "doctor" &&
                  (latest.review ? (
                    <p className="text-success text-xs">
                      {t("sharedWithPatient", { date: when(latest.review.created_at) })}
                    </p>
                  ) : (
                    <p className="text-warning text-xs font-medium">{t("notYetShared")}</p>
                  ))}
                {i.results.length > 1 && (
                  <details className="text-xs">
                    <summary className="cursor-pointer font-medium">
                      {t("earlierResults", { count: i.results.length - 1 })}
                    </summary>
                    <div className="mt-2 space-y-3 opacity-80">
                      {i.results.slice(1).map((r) => (
                        <div key={r.id}>{resultBody(r)}</div>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}

            {writable && latest && awaitingReview(i) && (
              <ActionForm
                action={reviewResult}
                submitLabel={t("reviewAndShare")}
                inlineSubmit
                className="space-y-2 rounded-lg border p-3"
              >
                <input type="hidden" name="resultId" value={latest.id} />
                <TextAreaField
                  name="comment"
                  id={`review-comment-${latest.id}`}
                  label={t("commentForPatientOptional")}
                  maxLength={2000}
                  rows={2}
                />
              </ActionForm>
            )}

            {writable && (
              <details className="text-sm">
                <summary className="text-brand-blue cursor-pointer font-medium">
                  {t(latest ? "correctResult" : "recordResult")}
                </summary>
                <ActionForm
                  action={recordResult}
                  submitLabel={t(latest ? "saveCorrection" : "saveResult")}
                  className="mt-3 space-y-3"
                >
                  <input type="hidden" name="investigationId" value={i.id} />
                  {latest && <input type="hidden" name="supersedesId" value={latest.id} />}
                  <TextAreaField
                    name="resultText"
                    id={`result-text-${i.id}`}
                    label={t("resultText")}
                    required
                    maxLength={4000}
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SelectField
                      name="interpretation"
                      id={`result-interp-${i.id}`}
                      label={t("interpretationLabel")}
                      defaultValue="normal"
                      options={INTERPRETATIONS.map((v) => ({
                        value: v,
                        label: t(`interpretation.${v}`),
                      }))}
                    />
                    <TextField
                      name="resultedOn"
                      id={`result-date-${i.id}`}
                      type="date"
                      label={t("resultDate")}
                      defaultValue={today}
                      max={today}
                      required
                    />
                  </div>
                  {latest && (
                    <TextField
                      name="correctionReason"
                      id={`result-reason-${i.id}`}
                      label={t("correctionReason")}
                      required
                      minLength={5}
                      maxLength={500}
                    />
                  )}
                  <label className="flex items-start gap-3">
                    <input type="checkbox" name="release" className="mt-0.5 size-5 shrink-0" />
                    <span>{t("releaseNow")}</span>
                  </label>
                  <TextAreaField
                    name="comment"
                    id={`result-comment-${i.id}`}
                    label={t("commentForPatientOptional")}
                    maxLength={2000}
                    rows={2}
                  />
                </ActionForm>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}
