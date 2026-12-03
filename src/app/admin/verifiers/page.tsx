import { notFound } from "next/navigation";
import { UserCheck, UserPlus } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { getAdminContext } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";
import { grantVerifier, revokeVerifier } from "@/server/actions/platform";

export const metadata = { title: "Licence verification officers" };

/** Platform administrators appoint and revoke licence verification officers (D23). */
export default async function VerifiersPage() {
  const { isPlatformAdmin } = await getAdminContext();
  if (!isPlatformAdmin) notFound();
  const supabase = await createClient();
  const [tp, t, format] = await Promise.all([
    getTranslations("platform"),
    getTranslations("admin"),
    getFormatter(),
  ]);

  const [{ data: verifiers }, { data: jurisdictions }] = await Promise.all([
    supabase
      .from("licence_verifiers")
      .select(
        "id, jurisdiction_code, granted_at, revoked_at, revoked_reason, person:profiles!licence_verifiers_user_id_fkey(full_name)",
      )
      .order("revoked_at", { ascending: true, nullsFirst: true })
      .order("granted_at", { ascending: false }),
    supabase.from("jurisdictions").select("code, name").order("name"),
  ]);
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });

  return (
    <>
      <PageHeader title={tp("verifiersTitle")} description={tp("verifiersSubtitle")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title={tp("verifiersTitle")} icon={UserCheck} className="lg:col-span-2">
          {!verifiers?.length ? (
            <EmptyState icon={UserCheck} title={tp("verifiersEmpty")} />
          ) : (
            <ul className="space-y-3">
              {verifiers.map((v) => (
                <li
                  key={v.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-4"
                >
                  <div className="text-sm">
                    <p className="font-medium">
                      {v.person?.full_name ?? "—"} · {v.jurisdiction_code}
                    </p>
                    <p className="text-muted-foreground">
                      {v.revoked_at
                        ? tp("revokedOn", {
                            date: date(v.revoked_at),
                            reason: v.revoked_reason ?? "",
                          })
                        : tp("appointedOn", { date: date(v.granted_at) })}
                    </p>
                  </div>
                  {!v.revoked_at && (
                    <ActionForm
                      action={revokeVerifier}
                      submitLabel={tp("revoke")}
                      submitVariant="destructive"
                      className="w-full space-y-2 sm:w-72"
                    >
                      <input type="hidden" name="verifierId" value={v.id} />
                      <TextField
                        name="reason"
                        id={`revoke-reason-${v.id}`}
                        label={tp("revokeReason")}
                        required
                        minLength={5}
                        autoComplete="off"
                      />
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        <SectionCard title={tp("grantTitle")} icon={UserPlus}>
          <p className="text-muted-foreground mb-4 text-sm">{tp("grantBody")}</p>
          <ActionForm action={grantVerifier} submitLabel={tp("grantSubmit")}>
            <TextField name="fullName" label={t("inviteFullName")} required autoComplete="off" />
            <TextField
              name="email"
              type="email"
              label={t("inviteEmail")}
              required
              autoComplete="off"
            />
            <SelectField
              name="jurisdiction"
              label={tp("jurisdiction")}
              required
              defaultValue={jurisdictions?.[0]?.code}
              options={(jurisdictions ?? []).map((j) => ({ value: j.code, label: j.name }))}
            />
          </ActionForm>
        </SectionCard>
      </div>
    </>
  );
}
