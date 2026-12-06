import Link from "next/link";
import { Gauge } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { SectionCard } from "@/components/layout/section-card";
import { createClient } from "@/lib/supabase/server";

const ITEMS = [
  ["appointments_next_7_days", "/doctor/appointments"],
  ["draft_visits", "/doctor/patients"],
  ["results_to_review", "/doctor/patients"],
  ["conversations_awaiting_reply", "/doctor/messages"],
  ["correction_requests_open", "/doctor/requests"],
] as const;

/** D49: the doctor's own workload (their counts only; no suppression needed). */
export async function WorkloadCard() {
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("insights"), getFormatter()]);
  const { data, error } = await supabase.rpc("get_my_workload");
  if (error) return null;
  const value = (m: string) => Number(data.find((r) => r.metric === m)?.value ?? 0);
  return (
    <SectionCard title={t("workloadTitle")} icon={Gauge} className="mb-6">
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {ITEMS.map(([m, href]) => (
          <div key={m} className="rounded-lg border p-3">
            <dt className="text-muted-foreground text-xs">
              <Link href={href} className="hover:underline">
                {t(`workload.${m}`)}
              </Link>
            </dt>
            <dd className="text-primary mt-1 text-xl font-semibold tabular-nums">
              {format.number(value(m))}
            </dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}
