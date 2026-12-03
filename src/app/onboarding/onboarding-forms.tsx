"use client";

import { useActionState } from "react";
import { submitWithoutReset } from "@/lib/forms";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton, TextField } from "@/components/forms/form-controls";
import { Label } from "@/components/ui/label";
import type { PendingPolicy } from "@/lib/auth/session";
import { acceptPolicies, createPatientProfile } from "@/server/actions/onboarding";
import { initialActionState } from "@/server/actions/types";

export function PolicyAcceptanceForm({ policies }: { policies: PendingPolicy[] }) {
  const t = useTranslations("onboarding");
  const [state, action, pending] = useActionState(acceptPolicies, initialActionState);

  return (
    <form onSubmit={submitWithoutReset(action)} className="space-y-5">
      <FormMessage namespace="onboarding" messageKey={state.error} />
      {policies.map((policy) => (
        <div key={policy.id} className="space-y-3 rounded-xl border p-4">
          <div>
            <h2 className="text-primary font-semibold">{policy.title}</h2>
            <p className="text-muted-foreground text-xs">
              {t("version", { version: policy.version })}
            </p>
          </div>
          <p>{policy.summary}</p>
          <details className="bg-muted rounded-lg px-3 py-2 text-sm">
            <summary className="text-primary cursor-pointer font-medium">
              {t("readFullText")}
            </summary>
            <p className="text-muted-foreground mt-2 whitespace-pre-line">{policy.body}</p>
          </details>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              name="policy"
              value={policy.id}
              className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
            />
            <span>{t("acceptLabel", { title: policy.title })}</span>
          </label>
        </div>
      ))}
      <SubmitButton pending={pending}>{t("acceptSubmit")}</SubmitButton>
    </form>
  );
}

const SEX_OPTIONS = ["female", "male", "intersex", "prefer_not_to_say"] as const;

export function PatientProfileForm({ maxDate }: { maxDate: string }) {
  const t = useTranslations("onboarding");
  const [state, action, pending] = useActionState(createPatientProfile, initialActionState);
  const fe = state.fieldErrors ?? {};

  return (
    <form onSubmit={submitWithoutReset(action)} className="space-y-5" noValidate>
      <FormMessage namespace="onboarding" messageKey={state.error} />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          name="dateOfBirth"
          type="date"
          label={t("dateOfBirth")}
          min="1900-01-01"
          max={maxDate}
          required
          error={fe.dateOfBirth && t(fe.dateOfBirth)}
        />
        <div className="space-y-1.5">
          <Label htmlFor="sexAtBirth">{t("sexAtBirth")}</Label>
          <select
            id="sexAtBirth"
            name="sexAtBirth"
            required
            defaultValue=""
            aria-invalid={Boolean(fe.sexAtBirth) || undefined}
            className="border-input h-11 w-full rounded-md border bg-transparent px-3 text-base"
          >
            <option value="" disabled>
              {t("selectPlaceholder")}
            </option>
            {SEX_OPTIONS.map((o) => (
              <option key={o} value={o}>
                {t(`sexOptions.${o}`)}
              </option>
            ))}
          </select>
          {fe.sexAtBirth && <p className="text-destructive text-sm">{t(fe.sexAtBirth)}</p>}
        </div>
      </div>
      <fieldset className="space-y-4 rounded-xl border p-4">
        <legend className="text-primary px-1 text-sm font-semibold">{t("emergencyContact")}</legend>
        <TextField
          name="emergencyContactName"
          label={t("emergencyContactName")}
          autoComplete="off"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            name="emergencyContactPhone"
            type="tel"
            label={t("emergencyContactPhone")}
            autoComplete="off"
          />
          <TextField
            name="emergencyContactRelationship"
            label={t("emergencyContactRelationship")}
            autoComplete="off"
          />
        </div>
      </fieldset>
      <SubmitButton pending={pending}>{t("profileSubmit")}</SubmitButton>
    </form>
  );
}
