import { redirect } from "next/navigation";
import { Scale } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { DataRequestList } from "@/components/data-requests/request-list";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { getAdminContext } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Data requests" };

/**
 * D43: erasure and objection requests, answered by the platform's data
 * protection role. Nothing is deleted from here; a refusal states the law.
 * Patients are shown by record number only.
 */
export default async function DataRequestsPage() {
  const { isPlatformAdmin, viewer } = await getAdminContext();
  if (!isPlatformAdmin) redirect("/admin");
  const supabase = await createClient();
  const t = await getTranslations("dataRequests");
  const { data, error } = await supabase
    .from("data_subject_requests")
    .select(
      "id, kind, status, details, due_at, created_at, response, responded_at, hospital_id, patient_id, refusal_proposed_by, refusal_proposed_at, refusal_proposed_response",
    )
    .in("kind", ["erasure", "objection"])
    .order("due_at");
  if (error) throw new Error("Could not load requests");
  // Referred to by case number: answering does not need the patient's identity.
  const rows = data.map((r) => ({ ...r, patientLabel: t("caseRef", { ref: r.id.slice(0, 8) }) }));
  const open = rows.filter((r) => r.status === "open");
  const answered = rows.filter((r) => r.status !== "open");
  return (
    <>
      <PageHeader title={t("adminTitle")} description={t("adminSubtitle")} />
      <div className="grid gap-6 xl:grid-cols-2">
        <SectionCard title={t("openTitle")} icon={Scale}>
          {open.length === 0 ? (
            <EmptyState icon={Scale} title={t("empty")} />
          ) : (
            <DataRequestList requests={open} answerable viewerId={viewer.userId} />
          )}
        </SectionCard>
        <SectionCard title={t("answeredTitle")} icon={Scale}>
          {answered.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("answeredEmpty")}</p>
          ) : (
            <DataRequestList requests={answered} answerable={false} />
          )}
        </SectionCard>
      </div>
    </>
  );
}
