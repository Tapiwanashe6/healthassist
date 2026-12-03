import { Building2, History, Info, ShieldCheck, UserRound } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Sharing & access" };

/**
 * ARCHITECTURE §5.3 "What patients see". Read-only in Phase 1: granting and
 * revoking arrive in Phase 2 (the database functions already exist).
 */
export default async function SharingPage() {
  await requireWorkspace("patient");
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("sharing"), getFormatter()]);

  const [{ data: consents, error: consentsError }, { data: history, error: historyError }] =
    await Promise.all([
      supabase.rpc("get_my_sharing_consents"),
      supabase.rpc("get_my_access_history", { p_limit: 50 }),
    ]);
  if (consentsError || historyError) throw new Error("Could not load sharing information");

  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />

      <p className="bg-secondary text-secondary-foreground mb-6 flex items-start gap-2 rounded-lg px-4 py-3 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {t("readOnlyNotice")}
      </p>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title={t("consentsTitle")} icon={ShieldCheck}>
          {consents.length === 0 ? (
            <EmptyState icon={ShieldCheck} title={t("consentsEmpty")} />
          ) : (
            <ul className="space-y-3">
              {consents.map((c) => {
                const status =
                  c.status === "revoked" ? "revoked" : c.is_expired ? "expired" : "active";
                const Icon = c.grantee_kind === "hospital" ? Building2 : UserRound;
                return (
                  <li key={c.id} className="rounded-lg border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <Icon className="text-brand-blue mt-0.5 size-5" aria-hidden="true" />
                        <div>
                          <p className="font-medium">{c.grantee_name ?? t("unknownGrantee")}</p>
                          <p className="text-muted-foreground text-sm">{t(`scope.${c.scope}`)}</p>
                        </div>
                      </div>
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-xs font-medium",
                          status === "active" && "bg-success-soft text-success",
                          status !== "active" && "bg-muted text-muted-foreground",
                        )}
                      >
                        {t(`status.${status}`)}
                      </span>
                    </div>
                    <p className="text-muted-foreground mt-3 text-xs">
                      {[
                        t("grantedOn", { date: date(c.granted_at) }),
                        c.expires_at && !c.revoked_at
                          ? t("expiresOn", { date: date(c.expires_at) })
                          : null,
                        c.revoked_at ? t("revokedOn", { date: date(c.revoked_at) }) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={t("historyTitle")} icon={History}>
          <p className="text-muted-foreground -mt-2 mb-4 text-sm">{t("historySubtitle")}</p>
          {history.length === 0 ? (
            <EmptyState icon={History} title={t("historyEmpty")} />
          ) : (
            <ol className="space-y-3">
              {history.map((h) => (
                <li key={h.id} className="rounded-lg border p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{h.accessor_name}</p>
                      <p className="text-muted-foreground text-sm">{h.hospital_name}</p>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-medium",
                        h.basis === "emergency"
                          ? "bg-destructive-soft text-destructive"
                          : "bg-secondary text-secondary-foreground",
                      )}
                    >
                      {t(`basis.${h.basis}`)}
                    </span>
                  </div>
                  <p className="text-muted-foreground mt-2 text-xs">
                    {t("openedAt", { date: dateTime(h.opened_at) })}
                  </p>
                  {(h.justification ?? h.reason) && (
                    <p className="mt-1 text-sm">
                      {t("reason", { reason: h.justification ?? h.reason ?? "" })}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </SectionCard>
      </div>
    </>
  );
}
