"use client";

import { useActionState } from "react";
import { submitWithoutReset } from "@/lib/forms";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton, TextField } from "@/components/forms/form-controls";
import { signUp } from "@/server/actions/auth";
import { initialActionState } from "@/server/actions/types";

export function RegisterForm() {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(signUp, initialActionState);
  const fe = state.fieldErrors ?? {};

  return (
    <form onSubmit={submitWithoutReset(action)} className="space-y-5" noValidate>
      <FormMessage namespace="auth" messageKey={state.error} />
      <TextField
        name="fullName"
        label={t("fullName")}
        autoComplete="name"
        required
        error={fe.fullName && t(fe.fullName)}
      />
      <TextField
        name="email"
        type="email"
        label={t("email")}
        autoComplete="email"
        required
        error={fe.email && t(fe.email)}
      />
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
      <SubmitButton pending={pending}>{t("registerSubmit")}</SubmitButton>
    </form>
  );
}
