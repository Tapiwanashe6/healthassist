import { notFound } from "next/navigation";
import { BadgeCheck, FileUp, KeyRound, UserRound } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField } from "@/components/forms/form-controls";
import { LicenceSubmitForm } from "@/components/doctor/licence-submit-form";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { LicenceHistory } from "@/components/staff/licence-history";
import { requireAdminHospital } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";
import { updateMembership } from "@/server/actions/admin";
import { resetStaffMfa } from "@/server/actions/mfa";

export const metadata = { title: "Doctor" };

export default async function DoctorDetailPage({ params }: PageProps<"/admin/doctors/[userId]">) {
  const { userId } = await params;
  const { hospital, viewer } = await requireAdminHospital();
  const supabase = await createClient();
  const [t, ts] = await Promise.all([getTranslations("admin"), getTranslations("security")]);

  const { data: membership } = await supabase
    .from("hospital_memberships")
    .select(
      "status, department_id, profile:profiles!hospital_memberships_user_id_fkey(full_name, phone)",
    )
    .eq("hospital_id", hospital.id)
    .eq("user_id", userId)
    .eq("role", "doctor")
    .maybeSingle();
  if (!membership) notFound();

  const [{ data: profile }, { data: licences }, { data: departments }, { data: authorities }] =
    await Promise.all([
      supabase.from("doctor_profiles").select("specialty").eq("user_id", userId).maybeSingle(),
      supabase
        .from("doctor_licence_overview")
        .select("*")
        .eq("doctor_id", userId)
        .order("submitted_at", { ascending: false }),
      supabase
        .from("departments")
        .select("id, name")
        .eq("hospital_id", hospital.id)
        .eq("active", true)
        .order("name"),
      supabase.from("licensing_authorities").select("id, name").eq("active", true).order("name"),
    ]);

  const isSelf = userId === viewer.userId;

  return (
    <>
      <PageHeader
        title={membership.profile?.full_name ?? "—"}
        description={profile?.specialty ?? t("doctorDetail")}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <SectionCard title={t("licencesTitle")} icon={BadgeCheck}>
            <LicenceHistory licences={licences ?? []} emptyText={t("licencesEmpty")} />
          </SectionCard>

          {/* D23: hospitals submit licence information; platform officers verify it. */}
          {!isSelf && (
            <SectionCard title={t("submitOnBehalfTitle")} icon={FileUp}>
              <p className="text-muted-foreground mb-4 text-sm">{t("platformVerifiesNotice")}</p>
              <LicenceSubmitForm doctorId={userId} authorities={authorities ?? []} />
            </SectionCard>
          )}
        </div>

        <SectionCard title={t("membershipTitle")} icon={UserRound}>
          <p className="mb-4 text-sm">{t(`membership.${membership.status}`)}</p>
          {!isSelf && (
            <div className="space-y-5">
              <ActionForm
                action={updateMembership}
                submitLabel={t("changeDepartment")}
                submitVariant="outline"
              >
                <input type="hidden" name="userId" value={userId} />
                <SelectField
                  name="departmentId"
                  label={t("colDepartment")}
                  placeholder={t("noDepartment")}
                  defaultValue={membership.department_id ?? ""}
                  options={(departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
                />
              </ActionForm>
              <ActionForm
                action={updateMembership}
                submitLabel={membership.status === "active" ? t("suspend") : t("reactivate")}
                submitVariant={membership.status === "active" ? "destructive" : "default"}
              >
                <input type="hidden" name="userId" value={userId} />
                <input
                  type="hidden"
                  name="status"
                  value={membership.status === "active" ? "suspended" : "active"}
                />
              </ActionForm>
            </div>
          )}
        </SectionCard>

        {!isSelf && membership.status === "active" && (
          <SectionCard title={ts("resetTitle")} icon={KeyRound}>
            <p className="text-muted-foreground mb-3 text-sm">{ts("resetHint")}</p>
            <ActionForm
              action={resetStaffMfa}
              submitLabel={ts("resetSubmit")}
              submitVariant="outline"
            >
              <input type="hidden" name="userId" value={userId} />
              <TextAreaField
                name="reason"
                label={ts("resetReason")}
                required
                minLength={10}
                maxLength={500}
              />
            </ActionForm>
          </SectionCard>
        )}
      </div>
    </>
  );
}
