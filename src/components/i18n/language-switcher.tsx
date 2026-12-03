"use client";

import { useTransition } from "react";
import { Languages } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { locales } from "@/i18n/locales";
import { changeLocale } from "@/server/actions/preferences";

export function LanguageSwitcher() {
  const t = useTranslations("common");
  const locale = useLocale();
  const [pending, startTransition] = useTransition();

  return (
    <label className="text-muted-foreground flex items-center gap-2 text-sm">
      <Languages className="size-4" aria-hidden="true" />
      <span className="sr-only">{t("language")}</span>
      <select
        className="bg-card text-foreground h-9 rounded-md border px-2 text-sm disabled:opacity-60"
        value={locale}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value;
          startTransition(() => changeLocale(next));
        }}
      >
        {locales.map((l) => (
          <option key={l} value={l}>
            {t(`languages.${l}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
