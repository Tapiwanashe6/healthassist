import { FilePlus2, Link2 } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { PatientIdentityFields } from "@/components/admin/patient-identity-fields";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireAdminHospital } from "@/lib/admin/context";
import { registerExistingPatient, registerNewPatient } from "@/server/actions/admin";

export const metadata = { title: "Register a patient" };

export default async function NewPatientPage() {
  await requireAdminHospital();
  const t = await getTranslations("admin");

  return (
    <>
      <PageHeader title={t("newPatientTitle")} />
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title={t("existingRecordTitle")} icon={Link2}>
          <p className="text-muted-foreground mb-4 text-sm">{t("existingRecordBody")}</p>
          <ActionForm action={registerExistingPatient} submitLabel={t("registerExistingSubmit")}>
            <TextField
              name="recordNumber"
              label={t("recordNumber")}
              required
              placeholder="HA-XXXXXXXX"
              autoComplete="off"
            />
            <TextField
              name="dateOfBirth"
              id="existing-dob"
              type="date"
              label={t("dateOfBirth")}
              required
            />
            <TextField name="mrn" id="existing-mrn" label={t("mrn")} autoComplete="off" />
          </ActionForm>
        </SectionCard>

        <SectionCard title={t("newRecordTitle")} icon={FilePlus2}>
          <p className="text-muted-foreground mb-4 text-sm">{t("newRecordBody")}</p>
          <ActionForm action={registerNewPatient} submitLabel={t("registerSubmit")}>
            <PatientIdentityFields />
            <TextField name="mrn" label={t("mrn")} autoComplete="off" />
          </ActionForm>
        </SectionCard>
      </div>
    </>
  );
}
