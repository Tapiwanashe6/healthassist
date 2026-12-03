import { BadgeCheck, FileUp, UserRound } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { LicenceSubmitForm } from "@/components/doctor/licence-submit-form";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { LicenceHistory } from "@/components/staff/licence-history";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { saveDoctorProfile } from "@/server/actions/doctor";

export const metadata = { title: "Profile & licence" };

export default async function DoctorProfilePage() {
  const viewer = await requireWorkspace("doctor");
  const supabase = await createClient();
  const t = await getTranslations("doctor");
  const [{ data: profile }, { data: licences }, { data: authorities }] = await Promise.all([
    supabase.from("doctor_profiles").select("specialty").eq("user_id", viewer.userId).maybeSingle(),
    supabase
      .from("doctor_licence_overview")
      .select("*")
      .eq("doctor_id", viewer.userId)
      .order("submitted_at", { ascending: false }),
    supabase.from("licensing_authorities").select("id, name").eq("active", true).order("name"),
  ]);

  return (
    <>
      <PageHeader title={t("profileTitle")} description={t("profileSubtitle")} />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <SectionCard title={t("historyTitle")} icon={BadgeCheck}>
            <LicenceHistory licences={licences ?? []} emptyText={t("completeProfile")} />
          </SectionCard>
        </div>
        <div className="space-y-6">
          <SectionCard title={t("profileTitle")} icon={UserRound}>
            <ActionForm action={saveDoctorProfile} submitLabel={t("profileSave")}>
              <TextField
                name="specialty"
                label={t("specialty")}
                defaultValue={profile?.specialty ?? ""}
                autoComplete="off"
              />
            </ActionForm>
          </SectionCard>
          <SectionCard title={t("submitTitle")} icon={FileUp}>
            <p className="text-muted-foreground mb-4 text-sm">{t("submitBody")}</p>
            {profile ? (
              <LicenceSubmitForm doctorId={viewer.userId} authorities={authorities ?? []} />
            ) : (
              <p className="text-sm">{t("saveProfileFirst")}</p>
            )}
          </SectionCard>
        </div>
      </div>
    </>
  );
}
