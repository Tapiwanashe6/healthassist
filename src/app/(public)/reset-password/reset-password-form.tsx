"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton, TextField } from "@/components/forms/form-controls";
import { updatePassword } from "@/server/actions/auth";
import { initialActionState } from "@/server/actions/types";

export function ResetPasswordForm() {
  const t = useTranslations("auth");
  const [state, action] = useActionState(updatePassword, initialActionState);
  const fe = state.fieldErrors ?? {};

  return (
    <form action={action} className="space-y-5" noValidate>
      <FormMessage namespace="auth" messageKey={state.error} />
      <TextField
        name="password"
        type="password"
        label={t("password")}
        autoComplete="new-password"
        required
        hint={t("passwordHint")}
        error={fe.password && t(fe.password)}
      />
      <TextField
        name="confirmPassword"
        type="password"
        label={t("confirmPassword")}
        autoComplete="new-password"
        required
        error={fe.confirmPassword && t(fe.confirmPassword)}
      />
      <SubmitButton>{t("resetSubmit")}</SubmitButton>
    </form>
  );
}
