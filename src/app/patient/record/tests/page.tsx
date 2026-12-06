import { FileHeart, FlaskConical } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { InvestigationList } from "@/components/record/investigation-list";
import { RecordTabs } from "@/components/record/record-tabs";
import { loadMyRecord } from "@/lib/patient-record";

export const metadata = { title: "My tests and results" };

/** D37: results appear once a doctor has reviewed them. */
export default async function PatientTestsPage() {
  const [mine, t, tr] = await Promise.all([
    loadMyRecord(),
    getTranslations("clinical"),
    getTranslations("record"),
  ]);
  if (!mine) return <EmptyState icon={FileHeart} title={t("noProfile")} />;
  return (
    <>
      <PageHeader title={t("myRecordTitle")} description={tr("testsSubtitle")} />
      <RecordTabs active="tests" />
      <SectionCard title={tr("tests")} icon={FlaskConical}>
        <InvestigationList investigations={mine.record.investigations} audience="patient" />
      </SectionCard>
    </>
  );
}
