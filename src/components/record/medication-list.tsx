import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextField } from "@/components/forms/form-controls";
import { SourceBadge } from "@/components/provenance/source-badge";
import type { ClinicalRecord, MedicationEntry } from "@/lib/clinical";
import { stopMedication } from "@/server/actions/record";

/**
 * The medication list (D36): current medicines first, past ones (stopped or
 * entered in error, with the reason) below. Patients may change only what
 * they added; doctors change from the hospital whose chart is open.
 */
export async function MedicationList({
  medications,
  audience,
  hospitalId,
}: {
  medications: ClinicalRecord["medications"];
  audience: "patient" | "doctor";
  /** Doctors: the hospital they are writing from. */
  hospitalId?: string;
}) {
  const [t, format] = await Promise.all([getTranslations("record"), getFormatter()]);
  const date = (d: string) =>
    format.dateTime(new Date(d.length === 10 ? `${d}T12:00:00Z` : d), {
      dateStyle: "medium",
      timeZone: d.length === 10 ? "UTC" : undefined,
    });
  const source = (m: MedicationEntry) =>
    m.hospitalName ?? t(audience === "patient" ? "addedByYou" : "addedByPatient");
  const canChange = (m: MedicationEntry) =>
    audience === "doctor" ? Boolean(hospitalId) : m.source === "patient";

  if (medications.current.length === 0 && medications.past.length === 0)
    return <p className="text-muted-foreground text-sm">{t("noMedicines")}</p>;

  return (
    <div className="space-y-4">
      {medications.current.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("noCurrentMedicines")}</p>
      ) : (
        <ul className="divide-y">
          {medications.current.map((m) => (
            <li key={m.id} className="space-y-1 py-3 text-sm first:pt-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="font-medium">
                  {m.medicine}
                  {m.strength && ` ${m.strength}`}
                </span>
                <SourceBadge
                  source={m.source === "patient" ? "patient_reported" : "clinician_verified"}
                />
              </div>
              <p>{[m.route, m.frequency, m.duration].filter(Boolean).join(" · ")}</p>
              {m.instructions && <p className="text-muted-foreground">{m.instructions}</p>}
              <p className="text-muted-foreground text-xs">
                {source(m)}
                {m.started_on && ` · ${t("since", { date: date(m.started_on) })}`}
              </p>
              {canChange(m) && (
                <details className="pt-1">
                  <summary className="text-brand-blue cursor-pointer text-xs font-medium">
                    {t("changeMedicine")}
                  </summary>
                  <ActionForm
                    action={stopMedication}
                    submitLabel={t("saveChange")}
                    submitVariant="outline"
                    inlineSubmit
                    className="mt-2 space-y-3"
                  >
                    <input type="hidden" name="medicationId" value={m.id} />
                    {audience === "doctor" && (
                      <input type="hidden" name="hospitalId" value={hospitalId} />
                    )}
                    <SelectField
                      name="kind"
                      id={`med-kind-${m.id}`}
                      label={t("changeKind")}
                      defaultValue="stopped"
                      options={(["stopped", "entered_in_error"] as const).map((k) => ({
                        value: k,
                        label: t(`medicationChange.${k}`),
                      }))}
                    />
                    <TextField
                      name="reason"
                      id={`med-reason-${m.id}`}
                      label={t("changeReason")}
                      required
                      minLength={5}
                      maxLength={500}
                    />
                  </ActionForm>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      {medications.past.length > 0 && (
        <details className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {t("pastMedicines", { count: medications.past.length })}
          </summary>
          <ul className="mt-3 space-y-3">
            {medications.past.map((m) => (
              <li key={m.id}>
                <span className="font-medium">
                  {m.medicine}
                  {m.strength && ` ${m.strength}`}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · {t(`medicationChange.${m.change!.kind as "stopped" | "entered_in_error"}`)}{" "}
                  {date(m.change!.created_at)}
                </span>
                <p className="text-muted-foreground">{m.change!.reason}</p>
                <p className="text-muted-foreground text-xs">{source(m)}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
