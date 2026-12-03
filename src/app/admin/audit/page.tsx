import { History } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireAdminHospital } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Activity log" };

const PAGE_SIZE = 200;

export default async function AuditPage() {
  const { hospital } = await requireAdminHospital();
  const supabase = await createClient();
  const [t, tn, format] = await Promise.all([
    getTranslations("admin"),
    getTranslations("nav"),
    getFormatter(),
  ]);

  // Read-only for everyone (append-only table, admin read policy).
  const { data: entries } = await supabase
    .from("audit_logs")
    .select(
      "id, action, entity, created_at, actor:profiles!audit_logs_actor_id_fkey(full_name), patient:patient_profiles(record_number)",
    )
    .eq("hospital_id", hospital.id)
    .order("created_at", { ascending: false })
    .limit(PAGE_SIZE);

  return (
    <>
      <PageHeader title={tn("audit")} description={t("auditSubtitle")} />
      <SectionCard title={tn("audit")} icon={History}>
        {!entries?.length ? (
          <EmptyState icon={History} title={t("activityEmpty")} />
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground text-xs tracking-wide uppercase">
                <tr>
                  <th className="px-2 py-2 font-medium">{t("colWhen")}</th>
                  <th className="px-2 py-2 font-medium">{t("colWho")}</th>
                  <th className="px-2 py-2 font-medium">{t("colAction")}</th>
                  <th className="px-2 py-2 font-medium">{t("colRecord")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className="px-2 py-2 whitespace-nowrap">
                      {format.dateTime(new Date(e.created_at), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </td>
                    <td className="px-2 py-2">{e.actor?.full_name ?? t("system")}</td>
                    <td className="px-2 py-2">
                      <code className="bg-muted rounded px-1.5 py-0.5 text-xs">{e.action}</code>
                    </td>
                    <td className="px-2 py-2 font-mono text-xs">
                      {e.patient?.record_number ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </>
  );
}
