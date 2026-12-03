import Link from "next/link";
import { FileSearch } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { LicenceStatusBadge } from "@/components/staff/licence-status-badge";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Licence verification" };

export default async function VerificationQueuePage({ searchParams }: PageProps<"/verification">) {
  const viewer = await requireWorkspace("verification");
  const { all } = await searchParams;
  const showAll = all === "1";
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("verification"), getFormatter()]);

  // Scoped in the database to the officer's jurisdictions.
  const { data: rows, error } = await supabase.rpc("get_licence_verification_queue", {
    p_include_reviewed: showAll,
  });
  if (error) throw new Error("Could not load the verification queue");

  return (
    <>
      <PageHeader
        title={t("title")}
        description={`${t("subtitle")} ${t("jurisdictions", { codes: viewer.roles.licence_verifier_jurisdictions.join(", ") })}`}
      />
      <SectionCard title={showAll ? t("allTitle") : t("queueTitle")} icon={FileSearch}>
        <Link
          href={showAll ? "/verification" : "/verification?all=1"}
          className="text-brand-blue mb-4 inline-block text-sm font-medium hover:underline"
        >
          {showAll ? t("showPending") : t("showAll")}
        </Link>
        {rows.length === 0 ? (
          <EmptyState icon={FileSearch} title={t("queueEmpty")} />
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground text-xs tracking-wide uppercase">
                <tr>
                  <th className="px-2 py-2 font-medium">{t("colDoctor")}</th>
                  <th className="px-2 py-2 font-medium">{t("colAuthority")}</th>
                  <th className="px-2 py-2 font-medium">{t("colSubmitted")}</th>
                  <th className="px-2 py-2 font-medium">{t("colStatus")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.licence_id}>
                    <td className="px-2 py-3">
                      <Link
                        href={`/verification/licences/${r.licence_id}`}
                        className="text-primary font-medium underline-offset-4 hover:underline"
                      >
                        {r.doctor_name}
                      </Link>
                      <p className="text-muted-foreground font-mono text-xs">{r.licence_number}</p>
                    </td>
                    <td className="px-2 py-3">{r.authority_name}</td>
                    <td className="px-2 py-3">
                      {format.dateTime(new Date(r.submitted_at), { dateStyle: "medium" })}
                    </td>
                    <td className="px-2 py-3">
                      <LicenceStatusBadge status={r.status} />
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
