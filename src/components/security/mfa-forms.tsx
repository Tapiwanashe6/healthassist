"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton, TextField } from "@/components/forms/form-controls";
import { submitWithoutReset } from "@/lib/forms";
import {
  createRecoveryCodes,
  redeemRecoveryCode,
  startEnrolment,
  verifyEnrolment,
  verifyMfa,
  type CodesState,
  type EnrolState,
} from "@/server/actions/mfa";
import { initialActionState } from "@/server/actions/types";

function CodeField({ id = "code" }: { id?: string }) {
  const t = useTranslations("security");
  return (
    <TextField
      id={id}
      name="code"
      label={t("codeLabel")}
      hint={t("codeHint")}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9 ]{6,7}"
      maxLength={7}
      required
    />
  );
}

/** D51: set up an authenticator app (scan or type the key, then confirm a code). */
export function MfaEnrol() {
  const t = useTranslations("security");
  const [setup, start, starting] = useActionState<EnrolState>(startEnrolment, initialActionState);
  const [checked, verify, verifying] = useActionState<EnrolState, FormData>(
    verifyEnrolment,
    initialActionState,
  );

  if (!setup.factorId) {
    return (
      <form action={start} className="space-y-4">
        <FormMessage messageKey={setup.error} />
        <ol className="text-muted-foreground list-decimal space-y-1 pl-5 text-sm">
          <li>{t("enrolStep1")}</li>
          <li>{t("enrolStep2")}</li>
          <li>{t("enrolStep3")}</li>
        </ol>
        <SubmitButton pending={starting}>{t("enrolStart")}</SubmitButton>
      </form>
    );
  }
  return (
    <form onSubmit={submitWithoutReset(verify)} className="space-y-4">
      <FormMessage messageKey={checked.error} />
      <input type="hidden" name="factorId" value={setup.factorId} />
      {/* A data: URL from Supabase Auth; allowed by the CSP's img-src. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={setup.qrCode}
        alt={t("qrAlt")}
        width={180}
        height={180}
        className="mx-auto rounded-lg border bg-white p-2"
      />
      <div className="space-y-1">
        <p className="text-muted-foreground text-sm">{t("secretLabel")}</p>
        <p
          data-testid="totp-secret"
          className="bg-muted rounded-md px-3 py-2 font-mono text-sm break-all"
        >
          {setup.secret}
        </p>
      </div>
      <CodeField />
      <SubmitButton pending={verifying}>{t("enrolConfirm")}</SubmitButton>
    </form>
  );
}

export function MfaVerify() {
  const t = useTranslations("security");
  const [state, action, pending] = useActionState(verifyMfa, initialActionState);
  return (
    <form onSubmit={submitWithoutReset(action)} className="space-y-4">
      <FormMessage messageKey={state.error} />
      <CodeField />
      <SubmitButton pending={pending}>{t("verifySubmit")}</SubmitButton>
    </form>
  );
}

/** Shown once; regenerating replaces the earlier set. */
export function RecoveryCodes({ left }: { left: number }) {
  const t = useTranslations("security");
  const [state, action, pending] = useActionState<CodesState>(
    createRecoveryCodes,
    initialActionState,
  );
  if (state.codes) {
    return (
      <div className="space-y-3">
        <p role="status" className="bg-success-soft text-success rounded-lg px-3 py-2.5 text-sm">
          {t("codesShownOnce")}
        </p>
        <ol aria-label={t("codesTitle")} className="grid grid-cols-2 gap-2 font-mono text-sm">
          {state.codes.map((c) => (
            <li key={c} className="bg-muted rounded-md px-3 py-1.5 text-center">
              {c}
            </li>
          ))}
        </ol>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-3">
      <FormMessage messageKey={state.error} />
      <p className="text-muted-foreground text-sm">
        {left > 0 ? t("codesLeft", { count: left }) : t("codesNone")}
      </p>
      <SubmitButton pending={pending} variant={left > 0 ? "outline" : "default"}>
        {left > 0 ? t("codesRegenerate") : t("codesCreate")}
      </SubmitButton>
    </form>
  );
}

export function RecoverForm() {
  const t = useTranslations("security");
  const [state, action, pending] = useActionState(redeemRecoveryCode, initialActionState);
  return (
    <form onSubmit={submitWithoutReset(action)} className="space-y-4">
      <FormMessage messageKey={state.error} />
      <TextField
        name="code"
        label={t("recoveryCodeLabel")}
        autoComplete="off"
        spellCheck={false}
        maxLength={20}
        required
      />
      <SubmitButton pending={pending}>{t("recoverSubmit")}</SubmitButton>
    </form>
  );
}
