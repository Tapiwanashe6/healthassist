import { Building, Plus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireAdminHospital } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";
import { createDepartment, updateDepartment } from "@/server/actions/admin";

export const metadata = { title: "Departments" };

export default async function DepartmentsPage() {
  const { hospital } = await requireAdminHospital();
  const supabase = await createClient();
  const t = await getTranslations("admin");
  const { data: departments } = await supabase
    .from("departments")
    .select("id, name, active")
    .eq("hospital_id", hospital.id)
    .order("active", { ascending: false })
    .order("name");

  return (
    <>
      <PageHeader title={t("departmentsTitle")} description={t("departmentsSubtitle")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title={t("departmentsTitle")} icon={Building} className="lg:col-span-2">
          {!departments?.length ? (
            <EmptyState icon={Building} title={t("departmentsEmpty")} />
          ) : (
            <ul className="divide-y">
              {departments.map((d) => (
                <li key={d.id} className="flex flex-wrap items-end gap-3 py-3 first:pt-0 last:pb-0">
                  <ActionForm
                    action={updateDepartment}
                    submitLabel={t("rename")}
                    submitVariant="outline"
                    inlineSubmit
                    className="flex flex-1 flex-wrap items-end gap-3 space-y-0"
                  >
                    <input type="hidden" name="departmentId" value={d.id} />
                    <input type="hidden" name="active" value={d.active ? "true" : "false"} />
                    <TextField
                      name="name"
                      id={`department-${d.id}`}
                      label={t("departmentName")}
                      defaultValue={d.name}
                      required
                      className="min-w-48 flex-1"
                    />
                  </ActionForm>
                  <ActionForm
                    action={updateDepartment}
                    submitLabel={d.active ? t("deactivate") : t("activate")}
                    submitVariant="outline"
                    inlineSubmit
                    className="space-y-0"
                  >
                    <input type="hidden" name="departmentId" value={d.id} />
                    <input type="hidden" name="name" value={d.name} />
                    <input type="hidden" name="active" value={d.active ? "false" : "true"} />
                  </ActionForm>
                  {!d.active && (
                    <span className="text-muted-foreground text-xs">{t("inactive")}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        <SectionCard title={t("addDepartment")} icon={Plus}>
          <ActionForm action={createDepartment} submitLabel={t("addDepartment")}>
            <TextField
              name="name"
              id="new-department"
              label={t("departmentName")}
              required
              autoComplete="off"
            />
          </ActionForm>
        </SectionCard>
      </div>
    </>
  );
}
