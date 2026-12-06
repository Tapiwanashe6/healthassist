"use client";

import { startTransition, useActionState } from "react";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton, TextAreaField } from "@/components/forms/form-controls";
import { saveEncounterDraft, signEncounter } from "@/server/actions/clinical";
import { initialActionState } from "@/server/actions/types";

export type DraftContent = {
  reason_for_visit: string | null;
  history: string | null;
  examination: string | null;
  assessment: string | null;
  plan: string | null;
  follow_up: string | null;
  patient_summary: string | null;
};

const FIELDS = [
  ["reasonForVisit", "reason_for_visit", 2000, 2],
  ["history", "history", 8000, 4],
  ["examination", "examination", 8000, 4],
  ["assessment", "assessment", 8000, 3],
  ["plan", "plan", 8000, 3],
  ["followUp", "follow_up", 1000, 2],
] as const;

/**
 * The visit note. "Save draft" keeps it private to the author; "Sign" saves
 * the latest text and locks the record (D32) after an explicit confirmation.
 */
export function EncounterNotesForm({
  encounterId,
  content,
}: {
  encounterId: string;
  content: DraftContent;
}) {
  const t = useTranslations("clinical");
  const tAll = useTranslations();
  const [saved, save, saving] = useActionState(saveEncounterDraft, initialActionState);
  const [signed, sign, signing] = useActionState(signEncounter, initialActionState);
  const state = signing || signed.error ? signed : saved;

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    startTransition(() => (submitter?.value === "sign" ? sign(data) : save(data)));
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <FormMessage messageKey={state.error} />
      {state.success && (
        <p role="status" className="bg-success-soft text-success rounded-lg px-3 py-2.5 text-sm">
          {tAll(state.success)}
        </p>
      )}
      <input type="hidden" name="encounterId" value={encounterId} />
      {FIELDS.map(([name, key, max, rows]) => (
        <TextAreaField
          key={name}
          name={name}
          label={t(`section.${key}`)}
          defaultValue={content[key] ?? ""}
          maxLength={max}
          rows={rows}
        />
      ))}
      <div className="space-y-1.5">
        <TextAreaField
          name="patientSummary"
          label={t("summaryForPatient")}
          defaultValue={content.patient_summary ?? ""}
          maxLength={4000}
          rows={3}
          aria-describedby="patient-summary-hint"
        />
        <p id="patient-summary-hint" className="text-muted-foreground text-xs">
          {t("summaryForPatientHint")}
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <SubmitButton pending={saving} variant="outline" className="w-auto">
          {t("saveDraft")}
        </SubmitButton>
      </div>

      <div className="space-y-3 rounded-lg border p-4">
        <p className="text-sm font-medium">{t("signTitle")}</p>
        <p className="text-muted-foreground text-sm">{t("signBody")}</p>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="confirmSign" className="mt-0.5 size-5 shrink-0" />
          <span>{t("signConfirm")}</span>
        </label>
        <button
          type="submit"
          value="sign"
          disabled={signing}
          aria-busy={signing}
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 items-center rounded-md px-6 text-sm font-medium disabled:opacity-50"
        >
          {t("sign")}
        </button>
      </div>
    </form>
  );
}
