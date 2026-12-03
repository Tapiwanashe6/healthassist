"use client";

import Link from "next/link";
import { useActionState } from "react";
import { submitWithoutReset } from "@/lib/forms";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton, TextField } from "@/components/forms/form-controls";
import { signIn } from "@/server/actions/auth";
import { initialActionState } from "@/server/actions/types";

export function LoginForm({ next, linkError }: { next?: string; linkError?: boolean }) {
  const t = useTranslations("auth");
  const tCommon = useTranslations("common");
  const [state, action, pending] = useActionState(signIn, initialActionState);

  return (
    <form onSubmit={submitWithoutReset(action)} className="space-y-5" noValidate>
      {next && <input type="hidden" name="next" value={next} />}
      <FormMessage
        namespace="auth"
        messageKey={state.error ?? (linkError ? "linkInvalid" : undefined)}
      />
      <TextField name="email" type="email" label={t("email")} autoComplete="email" required />
      <div className="space-y-1.5">
        <TextField
          name="password"
          type="password"
          label={t("password")}
          autoComplete="current-password"
          required
        />
        <Link
          href="/forgot-password"
          className="text-brand-blue inline-block text-sm font-medium underline-offset-4 hover:underline"
        >
          {t("forgotPassword")}
        </Link>
      </div>
      <SubmitButton pending={pending}>{tCommon("signIn")}</SubmitButton>
    </form>
  );
}
