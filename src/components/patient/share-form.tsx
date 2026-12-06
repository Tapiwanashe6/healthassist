"use client";

import { startTransition, useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Check, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage, SubmitButton } from "@/components/forms/form-controls";
import { grantConsent } from "@/server/actions/sharing";
import { initialActionState } from "@/server/actions/types";
import { cn } from "@/lib/utils";

export type Recipient = {
  value: string;
  kind: "hospital" | "professional";
  name: string;
  detail: string | null;
};
export type ResourceType =
  | "pre_consultation_report"
  | "encounter"
  | "diagnosis"
  | "prescription"
  | "investigation"
  | "document"
  | "allergy"
  | "treatment_outcome"
  | "medication";

/**
 * Consent is informed and specific: the summary on the right is always what
 * will be granted, the "understood" box starts unticked, and declining is as
 * easy as agreeing.
 */
export function ShareForm({
  recipients,
  counts,
  policy,
  defaultRecipient,
}: {
  recipients: Recipient[];
  counts: Record<ResourceType, number>;
  policy: { id: string; title: string; version: number; summary: string; body: string };
  defaultRecipient?: string;
}) {
  const t = useTranslations("sharing");
  const tr = useTranslations("resourceTypes");
  const [state, formAction, pending] = useActionState(grantConsent, initialActionState);
  const [recipient, setRecipient] = useState(
    recipients.some((r) => r.value === defaultRecipient) ? defaultRecipient! : "",
  );
  const [scope, setScope] = useState<"full_history" | "selected">("selected");
  const [types, setTypes] = useState<ResourceType[]>([]);
  const [duration, setDuration] = useState<"none" | "3m" | "1y">("3m");

  const allTypes = Object.keys(counts) as ResourceType[];
  const covered = scope === "full_history" ? allTypes : types;
  const chosen = recipients.find((r) => r.value === recipient);
  const hiddenTypes = useMemo(
    () => allTypes.filter((x) => !covered.includes(x)),
    [allTypes, covered],
  );

  const toggle = (type: ResourceType) =>
    setTypes((cur) => (cur.includes(type) ? cur.filter((x) => x !== type) : [...cur, type]));

  const hospitals = recipients.filter((r) => r.kind === "hospital");
  const doctors = recipients.filter((r) => r.kind === "professional");

  return (
    <form
      // onSubmit (not action=) so a refused submission keeps the patient's choices.
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="grid gap-6 lg:grid-cols-5"
    >
      <input type="hidden" name="policyId" value={policy.id} />
      <div className="space-y-6 lg:col-span-3">
        <FormMessage messageKey={state.error} />

        <fieldset className="bg-card space-y-3 rounded-xl border p-5">
          <legend className="text-primary px-1 font-semibold">1. {t("step1")}</legend>
          <label htmlFor="recipient" className="sr-only">
            {t("step1")}
          </label>
          <select
            id="recipient"
            name="recipient"
            required
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            className="border-input h-11 w-full rounded-md border bg-transparent px-3 text-base"
          >
            <option value="">{t("recipientPlaceholder")}</option>
            {hospitals.length > 0 && (
              <optgroup label={t("hospitalsGroup")}>
                {hospitals.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.name}
                  </option>
                ))}
              </optgroup>
            )}
            {doctors.length > 0 && (
              <optgroup label={t("doctorsGroup")}>
                {doctors.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.detail ? `${r.name} · ${r.detail}` : r.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </fieldset>

        <fieldset className="bg-card space-y-3 rounded-xl border p-5">
          <legend className="text-primary px-1 font-semibold">2. {t("step2")}</legend>
          {(["selected", "full_history"] as const).map((s) => (
            <label
              key={s}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border p-4",
                scope === s && "border-brand-blue bg-secondary",
              )}
            >
              <input
                type="radio"
                name="scope"
                value={s}
                checked={scope === s}
                onChange={() => setScope(s)}
                className="mt-1 size-4"
              />
              <span>
                <span className="block font-medium">
                  {s === "full_history" ? t("scopeFullTitle") : t("scopeSelectedTitle")}
                </span>
                <span className="text-muted-foreground block text-sm">
                  {s === "full_history" ? t("scopeFullBody") : t("scopeSelectedBody")}
                </span>
              </span>
            </label>
          ))}
          {scope === "selected" && (
            <div
              className="grid gap-2 pt-1 sm:grid-cols-2"
              role="group"
              aria-label={t("scopeSelectedTitle")}
            >
              {allTypes.map((type) => (
                <label
                  key={type}
                  className="flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm"
                >
                  <input
                    type="checkbox"
                    name="types"
                    value={type}
                    checked={types.includes(type)}
                    onChange={() => toggle(type)}
                    className="size-4"
                  />
                  <span className="flex-1">{tr(type)}</span>
                  <span className="text-muted-foreground text-xs">{counts[type]}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <fieldset className="bg-card space-y-3 rounded-xl border p-5">
          <legend className="text-primary px-1 font-semibold">3. {t("step3")}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {(["3m", "1y", "none"] as const).map((d) => (
              <label
                key={d}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm",
                  duration === d && "border-brand-blue bg-secondary",
                )}
              >
                <input
                  type="radio"
                  name="duration"
                  value={d}
                  checked={duration === d}
                  onChange={() => setDuration(d)}
                  className="size-4"
                />
                {d === "none" ? t("durationNone") : d === "3m" ? t("duration3m") : t("duration1y")}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <aside className="lg:col-span-2" aria-labelledby="summary-title">
        <div className="border-brand-blue/40 bg-card space-y-4 rounded-xl border-2 p-5 lg:sticky lg:top-6">
          <h2 id="summary-title" className="text-primary font-semibold">
            4. {t("step4")}
          </h2>

          <div aria-live="polite" className="space-y-3 text-sm">
            <p className="font-medium">{t("summaryWho", { name: chosen?.name ?? "…" })}</p>
            {covered.length === 0 ? (
              <p className="text-muted-foreground">{t("summaryNothingYet")}</p>
            ) : (
              <ul className="space-y-1.5">
                {covered.map((type) => (
                  <li key={type} className="flex items-start gap-2">
                    <Eye className="text-brand-blue mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      {tr(type)}{" "}
                      <span className="text-muted-foreground">
                        ({t("summaryCounts", { count: counts[type] })})
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {hiddenTypes.length > 0 && covered.length > 0 && (
              <ul className="text-muted-foreground space-y-1.5">
                {hiddenTypes.map((type) => (
                  <li key={type} className="flex items-start gap-2">
                    <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span className="decoration-muted-foreground/50 line-through">{tr(type)}</span>
                  </li>
                ))}
              </ul>
            )}
            {covered.length > 0 && <p>{t("summaryFuture")}</p>}
            <ul className="space-y-1.5">
              {[
                t("summaryRules1"),
                t("summaryRules2"),
                t("summaryRules3"),
                t("summaryNotIncluded"),
              ].map((rule) => (
                <li key={rule} className="flex items-start gap-2">
                  <Check className="text-success mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </div>

          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">{t("policyRead")}</summary>
            <p className="mt-2 font-medium">{policy.title}</p>
            <p className="mt-1">{policy.summary}</p>
            <p className="text-muted-foreground mt-2 whitespace-pre-line">{policy.body}</p>
          </details>

          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="understood" className="mt-0.5 size-5 shrink-0" />
            <span>{t("understood", { version: policy.version })}</span>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <Button asChild variant="outline" size="lg" className="w-full">
              <Link href="/patient/sharing">{t("dontShare")}</Link>
            </Button>
            <SubmitButton pending={pending}>{t("share")}</SubmitButton>
          </div>
        </div>
      </aside>
    </form>
  );
}
