import { describe, expect, it } from "vitest";
import { isLocale, localeFromAcceptLanguage } from "@/i18n/locales";
import en from "../../messages/en.json";
import rw from "../../messages/rw.json";

describe("locales", () => {
  it("recognises supported locales only", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("rw")).toBe(true);
    expect(isLocale("fr")).toBe(false);
  });

  it("picks the best supported Accept-Language", () => {
    expect(localeFromAcceptLanguage("fr-FR,fr;q=0.9,rw;q=0.8,en;q=0.5")).toBe("rw");
    expect(localeFromAcceptLanguage("en-GB")).toBe("en");
    expect(localeFromAcceptLanguage("de")).toBeNull();
    expect(localeFromAcceptLanguage(undefined)).toBeNull();
  });

  it("keeps the Kinyarwanda catalog a subset of English (fallback merge)", () => {
    const keys = (o: object, p = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`],
      );
    const enKeys = new Set(keys(en));
    expect(keys(rw).filter((k) => !enKeys.has(k))).toEqual([]);
  });
});
