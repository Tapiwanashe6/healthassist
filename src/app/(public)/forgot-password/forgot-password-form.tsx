"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton, TextField } from "@/components/forms/form-controls";
import { requestPasswordReset } from "@/server/actions/auth";
import { initialActionState } from "@/server/actions/types";

export function ForgotPasswordForm() {
  const t = useTranslations("auth");
  const [state, action] = useActionState(requestPasswordReset, initialActionState);

  return (
    <form action={action} className="space-y-5" noValidate>
      <FormMessage namespace="auth" messageKey={state.error} />
      <FormMessage namespace="auth" tone="success" messageKey={state.success} />
      <TextField
        name="email"
        type="email"
        label={t("email")}
        autoComplete="email"
        required
        error={state.fieldErrors?.email && t(state.fieldErrors.email)}
      />
      <SubmitButton>{t("forgotSubmit")}</SubmitButton>
    </form>
  );
}
