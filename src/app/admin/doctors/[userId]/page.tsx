import { notFound } from "next/navigation";
import { BadgeCheck, ShieldCheck, UserRound } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { LicenceHistory } from "@/components/staff/licence-history";
import { requireAdminHospital } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";
import { reviewLicence, updateMembership } from "@/server/actions/admin";

export const metadata = { title: "Doctor" };

const METHODS = [
  "registry_lookup",
  "licensing_body_confirmation",
  "original_document_inspected",
] as const;

export default async function DoctorDetailPage({ params }: PageProps<"/admin/doctors/[userId]">) {
  const { userId } = await params;
  const { hospital, viewer } = await requireAdminHospital();
  const supabase = await createClient();
  const [t, tl] = await Promise.all([getTranslations("admin"), getTranslations("licence")]);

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

  const [{ data: profile }, { data: licences }, { data: departments }] = await Promise.all([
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
  ]);

  const latest = licences?.[0];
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

          {latest?.id && !isSelf && (
            <SectionCard title={t("reviewTitle")} icon={ShieldCheck}>
              <p className="text-muted-foreground mb-4 text-sm">{t("reviewIntro")}</p>
              <div className="grid gap-6 md:grid-cols-2">
                <ActionForm action={reviewLicence} submitLabel={t("verify")}>
                  <input type="hidden" name="decision" value="verified" />
                  <input type="hidden" name="licenceId" value={latest.id} />
                  <SelectField
                    name="method"
                    label={t("reviewMethod")}
                    placeholder="—"
                    required
                    options={METHODS.map((m) => ({ value: m, label: tl(`method.${m}`) }))}
                  />
                  <label className="flex items-start gap-3 text-sm">
                    <input type="checkbox" name="attest" className="mt-0.5 size-5 shrink-0" />
                    <span>{t("reviewAttest")}</span>
                  </label>
                </ActionForm>
                <ActionForm
                  action={reviewLicence}
                  submitLabel={t("reject")}
                  submitVariant="outline"
                >
                  <input type="hidden" name="decision" value="rejected" />
                  <input type="hidden" name="licenceId" value={latest.id} />
                  <TextAreaField
                    name="reason"
                    label={t("rejectReason")}
                    minLength={10}
                    maxLength={1000}
                    required
                  />
                </ActionForm>
              </div>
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
      </div>
    </>
  );
}
