import Link from "next/link";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { SectionCard } from "@/components/layout/section-card";
import { createClient } from "@/lib/supabase/server";

/**
 * D41/D43: what administrators must act on — unreviewed emergency access and
 * open data-protection requests. Counts only; no patient or request text.
 */
export async function SafetyFlags({
  hospitalId,
  isPlatformAdmin,
}: {
  hospitalId?: string;
  isPlatformAdmin: boolean;
}) {
  const supabase = await createClient();
  const t = await getTranslations("emergency");
  const [hospitalCounts, platformCounts] = await Promise.all([
    hospitalId ? supabase.rpc("get_safety_counts", { p_hospital_id: hospitalId }) : null,
    isPlatformAdmin ? supabase.rpc("get_safety_counts", {}) : null,
  ]);
  const h = hospitalCounts?.data?.[0];
  const p = platformCounts?.data?.[0];
  // Hospital admins see how many corrections are open, not their text (D4);
  // the patient's doctors answer them.
  const items: { key: string; text: string; href?: string; overdue?: number }[] = [];
  const emergencies = (h?.emergencies_unreviewed ?? 0) + (p?.emergencies_unreviewed ?? 0);
  if (emergencies > 0)
    items.push({
      key: "em",
      text: t("flagEmergencies", { count: emergencies }),
      href: "/admin/emergency",
    });
  if (h && h.corrections_open > 0)
    items.push({
      key: "corr",
      text: t("flagCorrections", { count: h.corrections_open }),
      overdue: h.corrections_overdue,
    });
  if (p && p.rights_open > 0)
    items.push({
      key: "rights",
      text: t("flagRights", { count: p.rights_open }),
      href: "/admin/data-requests",
      overdue: p.rights_overdue,
    });

  return (
    <SectionCard
      title={t("flagTitle")}
      icon={items.length ? AlertTriangle : CheckCircle2}
      className="mb-6"
    >
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("flagNone")}</p>
      ) : (
        <ul className="space-y-2 text-sm" aria-label={t("flagTitle")}>
          {items.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center gap-2">
              {i.href ? (
                <Link href={i.href} className="text-destructive font-medium hover:underline">
                  {i.text}
                </Link>
              ) : (
                <span className="font-medium">{i.text}</span>
              )}
              {i.overdue ? (
                <span className="bg-destructive-soft text-destructive rounded-full px-2 py-0.5 text-xs font-medium">
                  {t("flagOverdue", { count: i.overdue })}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
