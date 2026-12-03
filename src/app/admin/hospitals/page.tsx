import { notFound } from "next/navigation";
import { Building2, Plus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { getAdminContext } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";
import { createHospital, inviteHospitalAdmin, setHospitalStatus } from "@/server/actions/platform";

export const metadata = { title: "Hospitals" };

export default async function HospitalsPage() {
  const { isPlatformAdmin } = await getAdminContext();
  if (!isPlatformAdmin) notFound();
  const supabase = await createClient();
  const [t, tp] = await Promise.all([getTranslations("admin"), getTranslations("platform")]);
  const { data: hospitals } = await supabase
    .from("hospitals")
    .select("id, name, slug, status")
    .order("name");

  return (
    <>
      <PageHeader title={t("hospitalsTitle")} description={tp("hospitalsSubtitle")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {hospitals?.map((h) => (
            <SectionCard key={h.id} title={h.name} icon={Building2}>
              <p className="mb-4 text-sm">
                <span className="bg-muted rounded-full px-2.5 py-0.5 text-xs font-medium">
                  {t(`hospitalStatus.${h.status}`)}
                </span>
                <span className="text-muted-foreground ml-2 font-mono text-xs">{h.slug}</span>
              </p>
              <div className="grid gap-6 md:grid-cols-2">
                {h.status === "active" ? (
                  <ActionForm
                    action={setHospitalStatus}
                    submitLabel={tp("suspend")}
                    submitVariant="destructive"
                  >
                    <input type="hidden" name="hospitalId" value={h.id} />
                    <input type="hidden" name="status" value="suspended" />
                    <TextField
                      name="reason"
                      id={`reason-${h.id}`}
                      label={tp("reason")}
                      required
                      minLength={5}
                    />
                  </ActionForm>
                ) : (
                  <ActionForm action={setHospitalStatus} submitLabel={tp("activate")}>
                    <input type="hidden" name="hospitalId" value={h.id} />
                    <input type="hidden" name="status" value="active" />
                  </ActionForm>
                )}
                <ActionForm
                  action={inviteHospitalAdmin}
                  submitLabel={tp("inviteAdminSubmit")}
                  submitVariant="outline"
                >
                  <input type="hidden" name="hospitalId" value={h.id} />
                  <p className="text-sm font-medium">{tp("inviteAdmin")}</p>
                  <TextField
                    name="fullName"
                    id={`admin-name-${h.id}`}
                    label={t("inviteFullName")}
                    required
                    autoComplete="off"
                  />
                  <TextField
                    name="email"
                    id={`admin-email-${h.id}`}
                    type="email"
                    label={t("inviteEmail")}
                    required
                    autoComplete="off"
                  />
                </ActionForm>
              </div>
            </SectionCard>
          ))}
        </div>
        <SectionCard title={tp("createTitle")} icon={Plus}>
          <ActionForm action={createHospital} submitLabel={tp("create")}>
            <TextField name="name" label={tp("name")} required autoComplete="off" />
            <TextField
              name="slug"
              label={tp("slug")}
              required
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              autoComplete="off"
            />
          </ActionForm>
        </SectionCard>
      </div>
    </>
  );
}
