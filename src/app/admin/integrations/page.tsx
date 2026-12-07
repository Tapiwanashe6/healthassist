import { Cable, KeyRound, Server } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/forms/action-form";
import { TextAreaField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { getAdminContext } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import {
  approveFhirClient,
  registerFhirClient,
  revokeFhirClient,
} from "@/server/actions/integrations";
import { fhirBaseUrl, tokenUrl } from "@/server/fhir/auth";
import { FHIR_TYPES } from "@/server/fhir/scopes";

export const metadata = { title: "Integrations" };

/**
 * D62/D64: hospital systems connected through the FHIR API. A hospital admin
 * registers a system with its public keys; a platform admin approves it;
 * either can revoke it at once. RLS shows platform admins every system and
 * hospital admins their hospital's. Counts only, never which patients.
 */
export default async function IntegrationsPage() {
  const { hospital, isPlatformAdmin } = await getAdminContext();
  if (!hospital && !isPlatformAdmin) redirect("/admin");
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("integrations"), getFormatter()]);

  let query = supabase
    .from("fhir_clients")
    .select(
      "id, name, status, resource_types, created_at, approved_at, revoked_at, revoke_reason, hospital_id, hospital:hospitals(name)",
    )
    .order("created_at", { ascending: false });
  if (!isPlatformAdmin && hospital) query = query.eq("hospital_id", hospital.id);
  const [clients, usage] = await Promise.all([
    query,
    supabase.rpc("get_fhir_client_usage", { p_days: 7 }),
  ]);
  if (clients.error || usage.error) throw new Error("Could not load integrations");
  const usageFor = (id: string) => usage.data.find((u) => u.client_id === id);
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });

  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-6 xl:grid-cols-2">
        <SectionCard title={t("endpointsTitle")} icon={Cable}>
          <dl className="grid gap-3 text-sm">
            <div>
              <dt className="font-medium">{t("baseUrl")}</dt>
              <dd className="font-mono text-xs break-all">{fhirBaseUrl()}</dd>
            </div>
            <div>
              <dt className="font-medium">{t("tokenUrl")}</dt>
              <dd className="font-mono text-xs break-all">{tokenUrl()}</dd>
            </div>
          </dl>
          <p className="text-muted-foreground mt-4 text-xs">{t("endpointsNote")}</p>
        </SectionCard>

        {hospital && (
          <SectionCard title={t("registerTitle")} icon={KeyRound}>
            <p className="text-muted-foreground mb-4 text-sm">{t("registerNote")}</p>
            <ActionForm action={registerFhirClient} submitLabel={t("register")}>
              <input type="hidden" name="hospitalId" value={hospital.id} />
              <TextField
                name="name"
                label={t("name")}
                hint={t("nameHint")}
                minLength={3}
                maxLength={120}
                required
              />
              <TextAreaField
                name="jwks"
                label={t("jwks")}
                rows={6}
                required
                spellCheck={false}
                className="font-mono"
              />
              <fieldset className="space-y-2 text-sm">
                <legend className="mb-1 font-medium">{t("access")}</legend>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="all" defaultChecked className="size-4" />
                  {t("accessAll")}
                </label>
                <p className="text-muted-foreground text-xs">{t("accessHint")}</p>
                <div className="grid grid-cols-2 gap-1">
                  {FHIR_TYPES.map((type) => (
                    <label key={type} className="flex items-center gap-2 font-mono text-xs">
                      <input type="checkbox" name="types" value={type} className="size-4" />
                      {type}
                    </label>
                  ))}
                </div>
              </fieldset>
            </ActionForm>
          </SectionCard>
        )}

        <SectionCard title={t("clientsTitle")} icon={Server} className="xl:col-span-2">
          {clients.data.length === 0 ? (
            <EmptyState icon={Server} title={t("clientsEmpty")} />
          ) : (
            <ul className="space-y-4">
              {clients.data.map((c) => {
                const u = usageFor(c.id);
                return (
                  <li key={c.id}>
                    <article aria-label={c.name} className="space-y-3 rounded-lg border p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="font-medium">{c.name}</h3>
                          <p className="text-muted-foreground text-sm">{c.hospital?.name}</p>
                        </div>
                        <span
                          className={cn(
                            "rounded-full px-2.5 py-0.5 text-xs font-medium",
                            c.status === "active" && "bg-success-soft text-success",
                            c.status === "pending" && "bg-warning-soft text-warning",
                            c.status === "revoked" && "bg-muted text-muted-foreground",
                          )}
                        >
                          {t(`status.${c.status}`)}
                        </span>
                      </div>
                      <dl className="grid gap-2 text-sm sm:grid-cols-2">
                        <div>
                          <dt className="text-muted-foreground text-xs">{t("clientId")}</dt>
                          <dd className="font-mono text-xs break-all">{c.id}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground text-xs">{t("scopes")}</dt>
                          <dd className="text-xs">
                            {c.resource_types.includes("*")
                              ? t("scopesAll")
                              : c.resource_types.join(", ")}
                          </dd>
                        </div>
                      </dl>
                      <p className="text-muted-foreground text-xs">
                        {[
                          t("registeredOn", { date: date(c.created_at) }),
                          c.approved_at ? t("approvedOn", { date: date(c.approved_at) }) : null,
                          c.revoked_at
                            ? t("revokedOn", {
                                date: date(c.revoked_at),
                                reason: c.revoke_reason ?? "",
                              })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <p className="text-sm">
                        {t("usage", {
                          requests: Number(u?.requests ?? 0),
                          patients: Number(u?.patients ?? 0),
                        })}
                      </p>
                      <div className="flex flex-wrap gap-6">
                        {c.status === "pending" &&
                          (isPlatformAdmin ? (
                            <ActionForm action={approveFhirClient} submitLabel={t("approve")}>
                              <input type="hidden" name="clientId" value={c.id} />
                            </ActionForm>
                          ) : (
                            <p className="text-muted-foreground text-xs">{t("approvePending")}</p>
                          ))}
                        {c.status !== "revoked" && (
                          <ActionForm
                            action={revokeFhirClient}
                            submitLabel={t("revoke")}
                            submitVariant="destructive"
                            className="min-w-64 flex-1"
                          >
                            <input type="hidden" name="clientId" value={c.id} />
                            <TextAreaField
                              name="reason"
                              id={`reason-${c.id}`}
                              label={t("revokeReason")}
                              rows={2}
                              minLength={10}
                              maxLength={500}
                              required
                            />
                          </ActionForm>
                        )}
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}
