import { FilePen } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { DataRequestList } from "@/components/data-requests/request-list";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Correction requests" };

/** D43: corrections asked of the doctor's hospital by patients in their care (RLS). */
export default async function DoctorRequestsPage() {
  await requireWorkspace("doctor");
  const supabase = await createClient();
  const t = await getTranslations("dataRequests");
  const { data, error } = await supabase
    .from("data_subject_requests")
    .select(
      "id, kind, status, details, due_at, created_at, response, responded_at, hospital_id, patient_id, patient:patient_profiles!data_subject_requests_patient_id_fkey(full_name)",
    )
    .eq("kind", "correction")
    .order("due_at");
  if (error) throw new Error("Could not load requests");
  const rows = data.map((r) => ({ ...r, patientLabel: r.patient?.full_name }));
  const open = rows.filter((r) => r.status === "open");
  const answered = rows.filter((r) => r.status !== "open");
  return (
    <>
      <PageHeader title={t("doctorTitle")} description={t("doctorSubtitle")} />
      <div className="grid gap-6 xl:grid-cols-2">
        <SectionCard title={t("openTitle")} icon={FilePen}>
          {open.length === 0 ? (
            <EmptyState icon={FilePen} title={t("empty")} />
          ) : (
            <DataRequestList requests={open} answerable chartLinks />
          )}
        </SectionCard>
        <SectionCard title={t("answeredTitle")} icon={FilePen}>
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
