import { FileHeart, Pill, PlusCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { MedicationList } from "@/components/record/medication-list";
import { RecordTabs } from "@/components/record/record-tabs";
import { requestTime } from "@/lib/appointments";
import { loadMyRecord } from "@/lib/patient-record";
import { addMyMedication } from "@/server/actions/record";

export const metadata = { title: "My medicines" };

/** D36: prescribed medicines join the list when signed; patients may add their own. */
export default async function PatientMedicinesPage() {
  const [mine, t, tr] = await Promise.all([
    loadMyRecord(),
    getTranslations("clinical"),
    getTranslations("record"),
  ]);
  if (!mine) return <EmptyState icon={FileHeart} title={t("noProfile")} />;
  const today = new Date(requestTime()).toISOString().slice(0, 10);
  return (
    <>
      <PageHeader title={t("myRecordTitle")} description={tr("medicinesSubtitle")} />
      <RecordTabs active="medicines" />
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title={tr("medicines")} icon={Pill} className="lg:col-span-2">
          <MedicationList medications={mine.record.medications} audience="patient" />
        </SectionCard>
        <SectionCard title={tr("addMyMedicine")} icon={PlusCircle}>
          <p className="text-muted-foreground mb-4 text-sm">{tr("addMyMedicineBody")}</p>
          <ActionForm action={addMyMedication} submitLabel={tr("addMedicine")}>
            <TextField name="medicine" label={tr("medicineName")} required maxLength={200} />
            <TextField
              name="strength"
              label={tr("strength")}
              maxLength={100}
              placeholder="500 mg"
            />
            <TextField name="frequency" label={tr("howOften")} maxLength={100} />
            <TextField name="instructions" label={tr("notes")} maxLength={1000} />
            <TextField name="startedOn" type="date" label={tr("startedOn")} max={today} />
          </ActionForm>
        </SectionCard>
      </div>
    </>
  );
}
