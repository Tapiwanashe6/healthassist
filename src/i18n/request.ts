import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import en from "../../messages/en.json";
import {
  defaultLocale,
  isLocale,
  LOCALE_COOKIE,
  localeFromAcceptLanguage,
  type Locale,
} from "./locales";

type Messages = typeof en;

/**
 * Locale resolution (ARCHITECTURE §2, i18n): the profile's preferred locale is
 * copied into the locale cookie at sign-in and when the user changes language,
 * so here we read cookie → Accept-Language → English. No locale in URLs.
 */
async function resolveLocale(): Promise<Locale> {
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(cookieLocale)) return cookieLocale;
  return localeFromAcceptLanguage((await headers()).get("accept-language")) ?? defaultLocale;
}

/** Deep-merges a partial catalog over English so untranslated keys fall back. */
function withFallback(base: Messages, override: Record<string, unknown>): Messages {
  const merge = (
    a: Record<string, unknown>,
    b: Record<string, unknown>,
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...a };
    for (const [key, value] of Object.entries(b)) {
      const existing = a[key];
      out[key] =
        value && typeof value === "object" && existing && typeof existing === "object"
          ? merge(existing as Record<string, unknown>, value as Record<string, unknown>)
          : value;
    }
    return out;
  };
  return merge(base, override) as Messages;
}

export default getRequestConfig(async () => {
  const locale = await resolveLocale();
  const messages =
    locale === "en"
      ? en
      : withFallback(en, (await import(`../../messages/${locale}.json`)).default);
  return { locale, messages, timeZone: "Africa/Kigali" };
});
