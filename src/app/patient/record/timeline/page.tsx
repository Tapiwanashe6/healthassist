import { FileHeart, History } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { RecordTabs } from "@/components/record/record-tabs";
import { Timeline } from "@/components/record/timeline";
import { loadMyRecord } from "@/lib/patient-record";

export const metadata = { title: "My health timeline" };

export default async function PatientTimelinePage({
  searchParams,
}: PageProps<"/patient/record/timeline">) {
  const [mine, { kind, hospital }, t, tr] = await Promise.all([
    loadMyRecord(),
    searchParams,
    getTranslations("clinical"),
    getTranslations("record"),
  ]);
  if (!mine) return <EmptyState icon={FileHeart} title={t("noProfile")} />;
  return (
    <>
      <PageHeader title={t("myRecordTitle")} description={tr("timelineSubtitle")} />
      <RecordTabs active="timeline" />
      <SectionCard title={tr("timeline")} icon={History}>
        <Timeline
          entries={mine.record.timeline}
          basePath="/patient/record/timeline"
          filter={{
            kind: typeof kind === "string" ? kind : undefined,
            hospital: typeof hospital === "string" ? hospital : undefined,
          }}
          audience="patient"
        />
      </SectionCard>
    </>
  );
}
