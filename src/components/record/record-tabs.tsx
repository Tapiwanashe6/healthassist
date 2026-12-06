import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";

const TABS = [
  ["overview", "/patient/record"],
  ["timeline", "/patient/record/timeline"],
  ["medicines", "/patient/record/medicines"],
  ["tests", "/patient/record/tests"],
  ["documents", "/patient/record/documents"],
] as const;

export type RecordTab = (typeof TABS)[number][0];

/** Sub-navigation of the patient's record (Phase 6). */
export async function RecordTabs({ active }: { active: RecordTab }) {
  const t = await getTranslations("record.tabs");
  return (
    <nav aria-label={t("label")} className="mb-6 flex gap-1 overflow-x-auto border-b">
      {TABS.map(([key, href]) => (
        <Link
          key={key}
          href={href}
          aria-current={key === active ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap",
            key === active
              ? "border-primary text-primary"
              : "text-muted-foreground hover:text-foreground border-transparent",
          )}
        >
          {t(key)}
        </Link>
      ))}
    </nav>
  );
}
