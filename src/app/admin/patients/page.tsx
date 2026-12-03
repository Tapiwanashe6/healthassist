import Link from "next/link";
import { Search, UserPlus, Users } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireAdminHospital } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Patients" };

const MAX_ROWS = 1000;

export default async function PatientsPage({ searchParams }: PageProps<"/admin/patients">) {
  const { hospital } = await requireAdminHospital();
  const { q } = await searchParams;
  const query = (typeof q === "string" ? q : "").trim().toLowerCase().slice(0, 100);
  const supabase = await createClient();
  const [t, tc, format] = await Promise.all([
    getTranslations("admin"),
    getTranslations("common"),
    getFormatter(),
  ]);

  // RLS limits this to patients registered at hospitals the viewer administers.
  const { data, error } = await supabase
    .from("hospital_patient_registrations")
    .select(
      "hospital_mrn, registered_at, patient:patient_profiles!inner(id, full_name, record_number, date_of_birth, user_id)",
    )
    .eq("hospital_id", hospital.id)
    .order("registered_at", { ascending: false })
    .limit(MAX_ROWS);
  if (error) throw new Error("Could not load patients");

  const rows = data.filter(
    (r) =>
      !query ||
      r.patient.full_name.toLowerCase().includes(query) ||
      r.patient.record_number.toLowerCase().includes(query) ||
      (r.hospital_mrn ?? "").toLowerCase().includes(query),
  );

  return (
    <>
      <PageHeader
        title={t("patientsTitle")}
        description={t("patientsSubtitle")}
        actions={
          <Button asChild size="lg">
            <Link href="/admin/patients/new">
              <UserPlus aria-hidden="true" />
              {t("registerPatient")}
            </Link>
          </Button>
        }
      />

      <SectionCard title={t("patientsTitle")} icon={Users}>
        <form role="search" className="mb-4 flex gap-2" action="/admin/patients">
          <label htmlFor="q" className="sr-only">
            {tc("search")}
          </label>
          <input
            id="q"
            name="q"
            defaultValue={query}
            placeholder={t("searchPlaceholder")}
            className="border-input h-11 w-full max-w-md rounded-md border bg-transparent px-3 text-base"
          />
          <Button type="submit" variant="outline" size="lg">
            <Search aria-hidden="true" />
            {tc("search")}
          </Button>
        </form>

        {rows.length === 0 ? (
          <EmptyState icon={Users} title={t("patientsEmpty")} />
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground text-xs tracking-wide uppercase">
                <tr>
                  <th className="px-2 py-2 font-medium">{t("colName")}</th>
                  <th className="px-2 py-2 font-medium">{t("colRecord")}</th>
                  <th className="px-2 py-2 font-medium">{t("colMrn")}</th>
                  <th className="px-2 py-2 font-medium">{t("colDob")}</th>
                  <th className="px-2 py-2 font-medium">{t("colAccount")}</th>
                  <th className="px-2 py-2 font-medium">{t("colRegistered")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.patient.id}>
                    <td className="px-2 py-3">
                      <Link
                        href={`/admin/patients/${r.patient.id}`}
                        className="text-primary font-medium underline-offset-4 hover:underline"
                      >
                        {r.patient.full_name}
                      </Link>
                    </td>
                    <td className="px-2 py-3 font-mono">{r.patient.record_number}</td>
                    <td className="px-2 py-3">{r.hospital_mrn ?? "—"}</td>
                    <td className="px-2 py-3">
                      {r.patient.date_of_birth
                        ? format.dateTime(new Date(r.patient.date_of_birth), {
                            dateStyle: "medium",
                          })
                        : "—"}
                    </td>
                    <td className="px-2 py-3">{r.patient.user_id ? tc("yes") : tc("no")}</td>
                    <td className="px-2 py-3">
                      {format.dateTime(new Date(r.registered_at), { dateStyle: "medium" })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </>
  );
}
