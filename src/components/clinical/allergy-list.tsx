import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextField } from "@/components/forms/form-controls";
import { SourceBadge } from "@/components/provenance/source-badge";
import type { ClinicalRecord } from "@/lib/clinical";
import { changeAllergyStatus } from "@/server/actions/record";

/**
 * Verified allergies (clinician) — patient-reported ones are listed separately
 * (D3). Allergies marked resolved or entered in error move to a collapsed
 * list with the reason; nothing is deleted. Doctors with an open chart can
 * mark an allergy from their hospital.
 */
export async function AllergyList({
  allergies,
  pastAllergies = [],
  hospitalId,
}: {
  allergies: ClinicalRecord["allergies"];
  pastAllergies?: ClinicalRecord["pastAllergies"];
  /** Doctors: the hospital they are writing from. */
  hospitalId?: string;
}) {
  const [t, tr, format] = await Promise.all([
    getTranslations("clinical"),
    getTranslations("record"),
    getFormatter(),
  ]);
  return (
    <div className="space-y-3">
      {allergies.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("noAllergies")}</p>
      ) : (
        <ul className="space-y-3">
          {allergies.map((a) => (
            <li key={a.id} className="space-y-1 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="font-medium">{a.substance}</span>
                  {a.reaction && <span> · {a.reaction}</span>}
                  <span className="text-muted-foreground"> · {t(`severity.${a.severity}`)}</span>
                  <p className="text-muted-foreground text-xs">{a.hospitalName}</p>
                </div>
                <SourceBadge source="clinician_verified" />
              </div>
              {hospitalId && (
                <details>
                  <summary className="text-brand-blue cursor-pointer text-xs font-medium">
                    {tr("changeAllergy")}
                  </summary>
                  <ActionForm
                    action={changeAllergyStatus}
                    submitLabel={tr("saveChange")}
                    submitVariant="outline"
                    inlineSubmit
                    className="mt-2 space-y-3"
                  >
                    <input type="hidden" name="allergyId" value={a.id} />
                    <input type="hidden" name="hospitalId" value={hospitalId} />
                    <SelectField
                      name="kind"
                      id={`allergy-kind-${a.id}`}
                      label={tr("changeKind")}
                      defaultValue="resolved"
                      options={(["resolved", "entered_in_error"] as const).map((k) => ({
                        value: k,
                        label: tr(`allergyChange.${k}`),
                      }))}
                    />
                    <TextField
                      name="reason"
                      id={`allergy-reason-${a.id}`}
                      label={tr("changeReason")}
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
      {pastAllergies.length > 0 && (
        <details className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {tr("pastAllergies", { count: pastAllergies.length })}
          </summary>
          <ul className="mt-3 space-y-2">
            {pastAllergies.map((a) => (
              <li key={a.id}>
                <span className="font-medium">{a.substance}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {tr(`allergyChange.${a.change!.kind as "resolved" | "entered_in_error"}`)}{" "}
                  {format.dateTime(new Date(a.change!.created_at), { dateStyle: "medium" })}
                </span>
                <p className="text-muted-foreground">{a.change!.reason}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
