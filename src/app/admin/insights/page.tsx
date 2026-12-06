import { BarChart3, Sigma } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { BarChart, type Point } from "@/components/insights/bar-chart";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { getAdminContext } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Insights" };

const WEEKS = 12;
const SERIES = ["appointments", "no_shows", "emergency_accesses"] as const;
const TOTALS = {
  no_show_rate: "percent",
  median_hours_to_schedule: "hours",
  pre_consultation_share_rate: "percent",
  emergency_unjustified: "count",
  data_requests_on_time_rate: "percent",
  conversations_awaiting_reply: "count",
} as const;

/**
 * D49/D50: operational totals for the current hospital (or, for a platform
 * administrator without one, all hospitals). Computed and suppressed in the
 * database; nothing clinical, no per-patient rows.
 */
export default async function InsightsPage() {
  const { hospital } = await getAdminContext();
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("insights"), getFormatter()]);
  const { data, error } = await supabase.rpc("get_operational_metrics", {
    p_hospital_id: hospital?.id,
    p_weeks: WEEKS,
  });
  if (error) throw new Error("Could not load insights");

  const series = (metric: string): Point[] =>
    data
      .filter((r) => r.metric === metric && r.period_start)
      .sort((a, b) => a.period_start.localeCompare(b.period_start))
      .map((r) => ({ week: r.period_start, value: r.value, suppressed: r.suppressed }));
  const total = (metric: keyof typeof TOTALS) => {
    const r = data.find((row) => row.metric === metric && !row.period_start);
    if (r?.suppressed) return t("fewerThan5");
    if (r?.value === null || r?.value === undefined) return t("notEnough");
    return t(`units.${TOTALS[metric]}`, {
      value: format.number(Number(r.value), { maximumFractionDigits: 1 }),
    });
  };

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle", { scope: hospital?.name ?? t("allHospitals") })}
      />
      <div className="space-y-6">
        <SectionCard
          title={t("totalsTitle")}
          icon={Sigma}
          action={
            <span className="text-muted-foreground text-sm">{t("weeks", { count: WEEKS })}</span>
          }
        >
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(Object.keys(TOTALS) as (keyof typeof TOTALS)[]).map((m) => (
              <div key={m} className="rounded-lg border p-4">
                <dt className="text-muted-foreground text-sm">{t(`totals.${m}`)}</dt>
                <dd className="text-primary mt-1 text-2xl font-semibold tabular-nums">
                  {total(m)}
                </dd>
              </div>
            ))}
          </dl>
        </SectionCard>
        <SectionCard title={t("weeks", { count: WEEKS })} icon={BarChart3}>
          <div className="grid gap-8 xl:grid-cols-2">
            {SERIES.map((m) => (
              <BarChart key={m} id={`chart-${m}`} title={t(`series.${m}`)} points={series(m)} />
            ))}
          </div>
        </SectionCard>
      </div>
    </>
  );
}
