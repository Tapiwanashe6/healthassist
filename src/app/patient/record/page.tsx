import Link from "next/link";
import { FileHeart, ShieldAlert, Stethoscope } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { AllergyList } from "@/components/clinical/allergy-list";
import { EncounterRecord } from "@/components/clinical/encounter-record";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireWorkspace } from "@/lib/auth/session";
import { loadClinicalRecord } from "@/lib/clinical";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "My health record" };

/** D33: the patient sees every signed record from every hospital (never drafts). */
export default async function PatientRecordPage() {
  const viewer = await requireWorkspace("patient");
  const supabase = await createClient();
  const t = await getTranslations("clinical");

  // RLS: a patient reads only their own profile and record.
  const { data: profile } = await supabase
    .from("patient_profiles")
    .select("id")
    .eq("user_id", viewer.userId)
    .maybeSingle();
  if (!profile) {
    return (
      <>
        <PageHeader title={t("myRecordTitle")} />
        <EmptyState icon={FileHeart} title={t("noProfile")} />
      </>
    );
  }
  const record = await loadClinicalRecord(supabase, profile.id);

  return (
    <>
      <PageHeader title={t("myRecordTitle")} description={t("myRecordSubtitle")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title={t("visits")} icon={Stethoscope} className="lg:col-span-2">
          {record.visits.length === 0 ? (
            <EmptyState icon={Stethoscope} title={t("noVisits")} />
          ) : (
            <div className="divide-y">
              {record.visits.map((v) => (
                <div key={v.id} className="py-5 first:pt-0 last:pb-0">
                  <EncounterRecord encounter={v} audience="patient" />
                </div>
              ))}
            </div>
          )}
        </SectionCard>
        <div className="grid content-start gap-6">
          <SectionCard title={t("allergies")} icon={ShieldAlert}>
            <AllergyList allergies={record.allergies} />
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
