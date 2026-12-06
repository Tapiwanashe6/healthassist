"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton, TextField } from "@/components/forms/form-controls";
import { addPrescription } from "@/server/actions/clinical";
import { initialActionState } from "@/server/actions/types";

/**
 * D35: if the medicine may match a known allergy, the database refuses it
 * until the doctor ticks that they checked; the match is kept with the
 * prescription.
 */
export function PrescriptionForm({ encounterId }: { encounterId: string }) {
  const t = useTranslations("clinical");
  const tAll = useTranslations();
  const [state, action, pending] = useActionState(addPrescription, initialActionState);
  const formRef = useRef<HTMLFormElement>(null);
  const conflict = state.error === "errors.allergy_conflict" ? state.value : undefined;

  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state]);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3">
      {conflict ? (
        <div
          role="alert"
          className="border-warning/30 bg-warning-soft text-warning space-y-2 rounded-lg border p-3 text-sm"
        >
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="size-4" aria-hidden="true" />
            {t("allergyWarning", { allergies: conflict })}
          </p>
          <label className="text-foreground flex items-start gap-3">
            <input type="checkbox" name="allergyAcknowledged" className="mt-0.5 size-5 shrink-0" />
            <span>{t("allergyAcknowledge")}</span>
          </label>
        </div>
      ) : (
        <FormMessage messageKey={state.error} />
      )}
      {state.success && (
        <p role="status" className="bg-success-soft text-success rounded-lg px-3 py-2 text-sm">
          {tAll(state.success)}
        </p>
      )}
      <input type="hidden" name="encounterId" value={encounterId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          name="medicine"
          id="rx-medicine"
          label={t("medicine")}
          required
          maxLength={200}
        />
        <TextField
          name="strength"
          id="rx-strength"
          label={t("strength")}
          maxLength={100}
          placeholder="500 mg"
        />
        <TextField
          name="route"
          id="rx-route"
          label={t("route")}
          required
          maxLength={60}
          placeholder={t("routePlaceholder")}
        />
        <TextField
          name="frequency"
          id="rx-frequency"
          label={t("frequency")}
          required
          maxLength={100}
          placeholder={t("frequencyPlaceholder")}
        />
        <TextField
          name="duration"
          id="rx-duration"
          label={t("duration")}
          maxLength={100}
          placeholder={t("durationPlaceholder")}
        />
        <TextField name="quantity" id="rx-quantity" label={t("quantity")} maxLength={60} />
      </div>
      <TextField
        name="instructions"
        id="rx-instructions"
        label={t("instructions")}
        maxLength={1000}
      />
      <SubmitButton pending={pending} variant="outline" className="w-auto">
        {t("addPrescription")}
      </SubmitButton>
    </form>
  );
}
