import { Send, ShieldAlert, ShieldCheck } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { getAdminContext } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { acknowledgeSecurityAlert, sendOperatorReportsNow } from "@/server/actions/safety";

export const metadata = { title: "Security" };

/**
 * D54: alerts for the administrator's hospital (platform administrators see
 * all), and for platform administrators the audit log's integrity check.
 * Alerts carry a kind, counts and an id or hash, never a name.
 */
export default async function SecurityPage() {
  const { isPlatformAdmin } = await getAdminContext();
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("security"), getFormatter()]);
  const [{ data: alerts, error }, chain, deliveries] = await Promise.all([
    supabase
      .from("security_alerts")
      .select(
        "id, kind, observed, threshold, created_at, acknowledged_at, acknowledgement, hospital:hospitals(name)",
      )
      .order("created_at", { ascending: false })
      .limit(100),
    isPlatformAdmin ? supabase.rpc("verify_audit_chain") : Promise.resolve(null),
    // D58: delivery totals for the last 7 days (counts only).
    isPlatformAdmin ? supabase.rpc("get_delivery_counts", { p_days: 7 }) : Promise.resolve(null),
  ]);
  if (error) throw new Error("Could not load alerts");
  const when = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const rows = [...alerts].sort(
    (a, b) => Number(Boolean(a.acknowledged_at)) - Number(Boolean(b.acknowledged_at)),
  );
  const result = chain?.data?.[0];

  return (
    <>
      <PageHeader title={t("adminTitle")} description={t("adminSubtitle")} />
      <div className="grid gap-6 xl:grid-cols-3">
        <SectionCard title={t("alertsTitle")} icon={ShieldAlert} className="xl:col-span-2">
          {rows.length === 0 ? (
            <EmptyState icon={ShieldCheck} title={t("noAlerts")} />
          ) : (
            <ul className="space-y-3">
              {rows.map((a) => (
                <li key={a.id} className="rounded-lg border p-4 text-sm">
                  <article aria-label={t(`alertKinds.${a.kind}`)}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{t(`alertKinds.${a.kind}`)}</p>
                        <p className="text-muted-foreground text-xs">
                          {[a.hospital?.name ?? t("allHospitals"), when(a.created_at)].join(" · ")}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-xs font-medium",
                          a.acknowledged_at
                            ? "bg-muted text-muted-foreground"
                            : "bg-destructive-soft text-destructive",
                        )}
                      >
                        {a.acknowledged_at ? t("acknowledgedBadge") : t("newBadge")}
                      </span>
                    </div>
                    <p className="mt-2">
                      {t("observed", { observed: a.observed, threshold: a.threshold })}
                    </p>
                    {a.acknowledged_at ? (
                      <p className="text-muted-foreground mt-2">
                        {t("acknowledgedOn", { date: when(a.acknowledged_at) })}
                        {a.acknowledgement && `: ${a.acknowledgement}`}
                      </p>
                    ) : (
                      <ActionForm
                        action={acknowledgeSecurityAlert}
                        submitLabel={t("acknowledge")}
                        submitVariant="outline"
                        className="mt-3 space-y-2"
                      >
                        <input type="hidden" name="alertId" value={a.id} />
                        <TextField
                          name="note"
                          id={`note-${a.id}`}
                          label={t("acknowledgeNote")}
                          maxLength={500}
                        />
                      </ActionForm>
                    )}
                  </article>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        {isPlatformAdmin && (
          <SectionCard title={t("chainTitle")} icon={ShieldCheck}>
            {!result ? (
              <p className="text-muted-foreground text-sm">{t("chainUnavailable")}</p>
            ) : result.first_broken_seq === null ? (
              <p
                role="status"
                className="bg-success-soft text-success rounded-lg px-3 py-2.5 text-sm"
              >
                {t("chainIntact", { count: result.rows_checked })}
              </p>
            ) : (
              <p
                role="alert"
                className="bg-destructive-soft text-destructive rounded-lg px-3 py-2.5 text-sm"
              >
                {t("chainBroken", { seq: result.first_broken_seq })}
              </p>
            )}
            {result &&
              (result.first_anchor_mismatch === null ? (
                <p className="text-muted-foreground mt-3 text-sm">
                  {t("anchorsOk", { count: result.anchors_checked })}
                </p>
              ) : (
                <p
                  role="alert"
                  className="bg-destructive-soft text-destructive mt-3 rounded-lg px-3 py-2.5 text-sm"
                >
                  {t("anchorMismatch", { seq: result.first_anchor_mismatch })}
                </p>
              ))}
            <p className="text-muted-foreground mt-3 text-xs">{t("chainHint")}</p>
            <ActionForm
              action={sendOperatorReportsNow}
              submitLabel={t("sendReportNow")}
              submitVariant="outline"
              className="mt-4"
            >
              <p className="text-muted-foreground text-xs">{t("sendReportHint")}</p>
            </ActionForm>
          </SectionCard>
        )}

        {isPlatformAdmin && (
          <SectionCard title={t("deliveriesTitle")} icon={Send}>
            {!deliveries?.data?.length ? (
              <p className="text-muted-foreground text-sm">{t("deliveriesNone")}</p>
            ) : (
              <table className="w-full text-left text-sm">
                <caption className="sr-only">{t("deliveriesTitle")}</caption>
                <thead>
                  <tr className="border-b">
                    <th scope="col" className="py-1.5 font-medium">
                      {t("deliveriesChannel")}
                    </th>
                    <th scope="col" className="py-1.5 font-medium">
                      {t("deliveriesStatus")}
                    </th>
                    <th scope="col" className="py-1.5 text-right font-medium">
                      {t("deliveriesTotal")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {deliveries.data.map((r) => (
                    <tr key={`${r.channel}-${r.status}`}>
                      <td className="py-1.5">{t(`deliveryChannels.${r.channel}`)}</td>
                      <td className="py-1.5">{t(`deliveryStatuses.${r.status}`)}</td>
                      <td className="py-1.5 text-right tabular-nums">{r.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="text-muted-foreground mt-3 text-xs">{t("deliveriesHint")}</p>
          </SectionCard>
        )}
      </div>
    </>
  );
}
