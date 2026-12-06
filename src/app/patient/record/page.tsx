import Link from "next/link";
import { FileHeart, Pill, ShieldAlert, Stethoscope } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { AllergyList } from "@/components/clinical/allergy-list";
import { EncounterRecord } from "@/components/clinical/encounter-record";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { OutcomeForm, OutcomeList } from "@/components/record/outcomes";
import { RecordTabs } from "@/components/record/record-tabs";
import { loadMyRecord } from "@/lib/patient-record";

export const metadata = { title: "My health record" };

/** D33: the patient sees every signed record from every hospital (never drafts). */
export default async function PatientRecordPage() {
  const [mine, t, tr] = await Promise.all([
    loadMyRecord(),
    getTranslations("clinical"),
    getTranslations("record"),
  ]);
  if (!mine) {
    return (
      <>
        <PageHeader title={t("myRecordTitle")} />
        <EmptyState icon={FileHeart} title={t("noProfile")} />
      </>
    );
  }
  const { record } = mine;

  return (
    <>
      <PageHeader title={t("myRecordTitle")} description={t("myRecordSubtitle")} />
      <RecordTabs active="overview" />
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title={t("visits")} icon={Stethoscope} className="lg:col-span-2">
          {record.visits.length === 0 ? (
            <EmptyState icon={Stethoscope} title={t("noVisits")} />
          ) : (
            <div className="divide-y">
              {record.visits.map((v) => {
                const versions = new Set([v.id, ...v.previous.map((p) => p.id)]);
                return (
                  <div key={v.id} className="space-y-4 py-5 first:pt-0 last:pb-0">
                    <EncounterRecord encounter={v} audience="patient" />
                    <OutcomeList
                      outcomes={record.outcomes.filter((o) => versions.has(o.encounter_id))}
                    />
                    <OutcomeForm encounterId={v.id} audience="patient" />
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
        <div className="grid content-start gap-6">
          <SectionCard title={t("allergies")} icon={ShieldAlert}>
            <AllergyList allergies={record.allergies} pastAllergies={record.pastAllergies} />
          </SectionCard>
          <SectionCard title={tr("currentMedicines")} icon={Pill}>
            {record.medications.current.length === 0 ? (
              <p className="text-muted-foreground text-sm">{tr("noCurrentMedicines")}</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {record.medications.current.map((m) => (
                  <li key={m.id}>
                    <span className="font-medium">{m.medicine}</span>
                    {m.strength && ` ${m.strength}`}
                    {m.frequency && <span className="text-muted-foreground"> · {m.frequency}</span>}
                  </li>
                ))}
              </ul>
            )}
            <Link
              href="/patient/record/medicines"
              className="text-brand-blue mt-3 inline-block text-sm font-medium hover:underline"
            >
              {tr("manageMedicines")}
            </Link>
          </SectionCard>
          <p className="text-muted-foreground text-sm">
            {t("whoSeesThis")}{" "}
            <Link href="/patient/sharing" className="text-brand-blue font-medium hover:underline">
              {t("manageSharing")}
            </Link>
          </p>
        </div>
      </div>
    </>
  );
}
