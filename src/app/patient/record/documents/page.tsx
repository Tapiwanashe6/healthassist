import Link from "next/link";
import { FileHeart, FileText, Upload } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { DocumentList, DocumentUploadForm } from "@/components/record/document-list";
import { RecordTabs } from "@/components/record/record-tabs";
import { loadMyRecord } from "@/lib/patient-record";

export const metadata = { title: "My documents" };

/** D38: the patient's own uploads reach doctors only if they share documents. */
export default async function PatientDocumentsPage() {
  const [mine, t, tr] = await Promise.all([
    loadMyRecord(),
    getTranslations("clinical"),
    getTranslations("record"),
  ]);
  if (!mine) return <EmptyState icon={FileHeart} title={t("noProfile")} />;
  return (
    <>
      <PageHeader title={t("myRecordTitle")} description={tr("documentsSubtitle")} />
      <RecordTabs active="documents" />
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title={tr("documents")} icon={FileText} className="lg:col-span-2">
          <DocumentList documents={mine.record.documents} audience="patient" />
        </SectionCard>
        <SectionCard title={tr("uploadDocument")} icon={Upload}>
          <p className="text-muted-foreground mb-4 text-sm">
            {tr("uploadDocumentBody")}{" "}
            <Link href="/patient/sharing" className="text-brand-blue font-medium hover:underline">
              {t("manageSharing")}
            </Link>
          </p>
          <DocumentUploadForm patientId={mine.patientId} />
        </SectionCard>
      </div>
    </>
  );
}
