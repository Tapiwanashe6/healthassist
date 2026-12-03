import Link from "next/link";
import { MailPlus, Stethoscope } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { LicenceStatusBadge } from "@/components/staff/licence-status-badge";
import { requireAdminHospital } from "@/lib/admin/context";
import { listHospitalDoctors } from "@/lib/admin/queries";
import { createClient } from "@/lib/supabase/server";
import { inviteStaff, revokeInvitation } from "@/server/actions/admin";

export const metadata = { title: "Doctors" };

export default async function DoctorsPage() {
  const { hospital } = await requireAdminHospital();
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("admin"), getFormatter()]);

  const [doctors, { data: departments }, { data: invitations }] = await Promise.all([
    listHospitalDoctors(hospital.id),
    supabase
      .from("departments")
      .select("id, name")
      .eq("hospital_id", hospital.id)
      .eq("active", true)
      .order("name"),
    supabase
      .from("staff_invitations")
      .select("id, full_name, email, role, created_at, expires_at")
      .eq("hospital_id", hospital.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false }),
  ]);

  return (
    <>
      <PageHeader title={t("doctorsTitle")} description={t("doctorsSubtitle")} />

      <div className="grid gap-6 xl:grid-cols-3">
        <SectionCard title={t("doctorsTitle")} icon={Stethoscope} className="xl:col-span-2">
          {doctors.length === 0 ? (
            <EmptyState icon={Stethoscope} title={t("doctorsEmpty")} />
          ) : (
            <div className="-mx-2 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-muted-foreground text-xs tracking-wide uppercase">
                  <tr>
                    <th className="px-2 py-2 font-medium">{t("colName")}</th>
                    <th className="px-2 py-2 font-medium">{t("colDepartment")}</th>
                    <th className="px-2 py-2 font-medium">{t("colMembership")}</th>
                    <th className="px-2 py-2 font-medium">{t("colLicence")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {doctors.map((d) => (
                    <tr key={d.userId}>
                      <td className="px-2 py-3">
                        <Link
                          href={`/admin/doctors/${d.userId}`}
                          className="text-primary font-medium underline-offset-4 hover:underline"
                        >
                          {d.fullName}
                        </Link>
                        {d.specialty && (
                          <p className="text-muted-foreground text-xs">{d.specialty}</p>
                        )}
                      </td>
                      <td className="px-2 py-3">{d.department ?? "—"}</td>
                      <td className="px-2 py-3">{t(`membership.${d.membershipStatus}`)}</td>
                      <td className="px-2 py-3">
                        <LicenceStatusBadge status={d.licenceStatus} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <div className="space-y-6">
          <SectionCard title={t("inviteTitle")} icon={MailPlus}>
            <div id="invite" />
            <ActionForm action={inviteStaff} submitLabel={t("inviteSubmit")}>
              <input type="hidden" name="role" value="doctor" />
              <TextField name="fullName" label={t("inviteFullName")} required autoComplete="off" />
              <TextField
                name="email"
                type="email"
                label={t("inviteEmail")}
                required
                autoComplete="off"
              />
              <SelectField
                name="departmentId"
                label={t("inviteDepartment")}
                placeholder={t("noDepartment")}
                options={(departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
              />
            </ActionForm>
          </SectionCard>

          <SectionCard title={t("invitationsTitle")} icon={MailPlus}>
            {!invitations?.length ? (
              <p className="text-muted-foreground text-sm">{t("invitationsEmpty")}</p>
            ) : (
              <ul className="space-y-3">
                {invitations.map((inv) => (
                  <li
                    key={inv.id}
                    className="flex items-start justify-between gap-3 rounded-lg border p-3"
                  >
                    <div className="min-w-0 text-sm">
                      <p className="font-medium">{inv.full_name}</p>
                      <p className="text-muted-foreground truncate">{inv.email}</p>
                      <p className="text-muted-foreground text-xs">
                        {t("invitedOn", {
                          date: format.dateTime(new Date(inv.created_at), { dateStyle: "medium" }),
                        })}
                      </p>
                    </div>
                    <ActionForm
                      action={revokeInvitation}
                      submitLabel={t("revoke")}
                      submitVariant="outline"
                      inlineSubmit
                      className="shrink-0 space-y-2"
                    >
                      <input type="hidden" name="invitationId" value={inv.id} />
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      </div>
    </>
  );
}
