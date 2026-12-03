"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { initialActionState, type ActionState } from "@/server/actions/types";
import { FormMessage, SubmitButton } from "./form-controls";
import { cn } from "@/lib/utils";

/**
 * A form bound to a Server Action returning ActionState. Messages are full
 * translation keys (e.g. "errors.not_hospital_admin"). `success` may carry a
 * value to show once (e.g. a link code) in `state.value`.
 */
export function ActionForm({
  action,
  submitLabel,
  children,
  className,
  submitVariant = "default",
  inlineSubmit = false,
}: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  submitLabel: string;
  children?: React.ReactNode;
  className?: string;
  submitVariant?: "default" | "outline" | "destructive";
  inlineSubmit?: boolean;
}) {
  const t = useTranslations();
  const [state, formAction, pending] = useActionState(action, initialActionState);
  const formRef = useRef<HTMLFormElement>(null);

  // Clear the fields only after success. (A plain `action={…}` would make
  // React reset the form after every submit, wiping input when it's refused.)
  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state]);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className={cn("space-y-4", className)}>
      <FormMessage messageKey={state.error} />
      {state.success && (
        <div
          role="status"
          className="bg-success-soft text-success space-y-1 rounded-lg px-3 py-2.5 text-sm"
        >
          <p>{t(state.success)}</p>
          {state.value && (
            <p className="font-mono text-lg font-semibold tracking-widest">{state.value}</p>
          )}
        </div>
      )}
      {children}
      <SubmitButton
        pending={pending}
        variant={submitVariant}
        className={inlineSubmit ? "w-auto" : undefined}
      >
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
