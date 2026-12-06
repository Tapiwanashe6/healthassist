import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextField } from "@/components/forms/form-controls";
import { SourceBadge } from "@/components/provenance/source-badge";
import type { OutcomeEntry } from "@/lib/clinical";
import { recordClinicalOutcome, reportOutcome } from "@/server/actions/record";

const RATINGS = ["better", "same", "worse", "resolved"] as const;

/** Outcomes recorded after a visit (D39), oldest first. */
export async function OutcomeList({ outcomes }: { outcomes: OutcomeEntry[] }) {
  const [t, format] = await Promise.all([getTranslations("record"), getFormatter()]);
  if (outcomes.length === 0) return null;
  return (
    <section>
      <h4 className="text-primary mb-1 text-sm font-semibold">{t("outcomes")}</h4>
      <ul className="space-y-2 text-sm">
        {outcomes.map((o) => (
          <li key={o.id} className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className="font-medium">{t(`rating.${o.rating}`)}</span>
              <span className="text-muted-foreground">
                {" "}
                · {format.dateTime(new Date(o.created_at), { dateStyle: "medium" })}
              </span>
              {o.note && <p className="text-muted-foreground">{o.note}</p>}
            </div>
            <SourceBadge
              source={o.reported_by === "patient" ? "patient_reported" : "clinician_verified"}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "How are you doing?" (patient) or a clinical outcome (doctor). */
export async function OutcomeForm({
  encounterId,
  audience,
}: {
  encounterId: string;
  audience: "patient" | "doctor";
}) {
  const t = await getTranslations("record");
  return (
    <details className="text-sm">
      <summary className="text-brand-blue cursor-pointer font-medium">
        {t(audience === "patient" ? "reportOutcome" : "recordOutcome")}
      </summary>
      <ActionForm
        action={audience === "patient" ? reportOutcome : recordClinicalOutcome}
        submitLabel={t("saveOutcome")}
        inlineSubmit
        className="mt-3 space-y-3"
      >
        <input type="hidden" name="encounterId" value={encounterId} />
        <SelectField
          name="rating"
          id={`outcome-rating-${encounterId}`}
          label={t(audience === "patient" ? "ratingQuestion" : "ratingLabel")}
          options={RATINGS.map((r) => ({ value: r, label: t(`rating.${r}`) }))}
          placeholder=""
          required
        />
        <TextField
          name="note"
          id={`outcome-note-${encounterId}`}
          label={t("outcomeNote")}
          maxLength={1000}
        />
      </ActionForm>
    </details>
  );
}
