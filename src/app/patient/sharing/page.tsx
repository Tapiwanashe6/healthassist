import Link from "next/link";
import {
  Building2,
  ChevronRight,
  History,
  Hospital,
  Server,
  Share2,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Sharing & access" };

/** ARCHITECTURE §5.3 "What patients see": who can see the record, and every access. */
export default async function SharingPage() {
  await requireWorkspace("patient");
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("sharing"), getFormatter()]);

  const [
    { data: consents, error: consentsError },
    { data: history, error: historyError },
    { data: registrations, error: registrationsError },
    { data: systems, error: systemsError },
  ] = await Promise.all([
    supabase.rpc("get_my_sharing_consents"),
    supabase.rpc("get_my_access_history", { p_limit: 50 }),
    // RLS: patients read their own registrations; hospital names via hospitals_read.
    supabase
      .from("hospital_patient_registrations")
      .select("id, registered_at, hospital_mrn, hospital:hospitals(name)")
      .order("registered_at", { ascending: false }),
    // D64: hospital systems that read the record through the FHIR API, per day.
    supabase.rpc("get_my_system_access", { p_days: 90 }),
  ]);
  if (consentsError || historyError || registrationsError || systemsError)
    throw new Error("Could not load sharing information");

  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button asChild size="lg">
            <Link href="/patient/sharing/new">
              <Share2 aria-hidden="true" />
              {t("shareCta")}
            </Link>
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title={t("consentsTitle")} icon={ShieldCheck}>
          {consents.length === 0 ? (
            <EmptyState icon={ShieldCheck} title={t("consentsEmpty")} />
          ) : (
            <ul className="space-y-3">
              {consents.map((c) => {
                const status =
                  c.status === "revoked" ? "revoked" : c.is_expired ? "expired" : "active";
                const Icon = c.grantee_kind === "hospital" ? Building2 : UserRound;
                return (
                  <li key={c.id} className="rounded-lg border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <Icon className="text-brand-blue mt-0.5 size-5" aria-hidden="true" />
                        <div>
                          <p className="font-medium">{c.grantee_name ?? t("unknownGrantee")}</p>
                          <p className="text-muted-foreground text-sm">{t(`scope.${c.scope}`)}</p>
                        </div>
                      </div>
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-xs font-medium",
                          status === "active" && "bg-success-soft text-success",
                          status !== "active" && "bg-muted text-muted-foreground",
                        )}
                      >
                        {t(`status.${status}`)}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-muted-foreground text-xs">
                        {[
                          t("grantedOn", { date: date(c.granted_at) }),
                          c.expires_at && !c.revoked_at
                            ? t(c.is_expired ? "expiredOn" : "expiresOn", {
                                date: date(c.expires_at),
                              })
                            : null,
                          c.revoked_at ? t("revokedOn", { date: date(c.revoked_at) }) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <Link
                        href={`/patient/sharing/${c.id}`}
                        className="text-brand-blue inline-flex items-center text-sm font-medium hover:underline"
                        aria-label={`${t("viewDetails")}: ${c.grantee_name ?? t("unknownGrantee")}`}
                      >
                        {t("viewDetails")}
                        <ChevronRight className="size-4" aria-hidden="true" />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={t("historyTitle")} icon={History}>
          <p className="text-muted-foreground -mt-2 mb-2 text-sm">{t("historySubtitle")}</p>
          <p className="text-muted-foreground mb-4 text-xs">{t("emergencyExplainer")}</p>
          {history.length === 0 ? (
            <EmptyState icon={History} title={t("historyEmpty")} />
          ) : (
            <ol className="space-y-3">
              {history.map((h) => (
                <li key={h.id} className="rounded-lg border p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{h.accessor_name}</p>
                      <p className="text-muted-foreground text-sm">{h.hospital_name}</p>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-medium",
                        h.basis === "emergency"
                          ? "bg-destructive-soft text-destructive"
                          : "bg-secondary text-secondary-foreground",
                      )}
                    >
                      {t(`basis.${h.basis}`)}
                    </span>
                  </div>
                  <p className="text-muted-foreground mt-2 text-xs">
                    {t("openedAt", { date: dateTime(h.opened_at) })}
                  </p>
                  {(h.justification ?? h.reason) && (
                    <p className="mt-1 text-sm">
                      {t("reason", { reason: h.justification ?? h.reason ?? "" })}
                    </p>
                  )}
                  {h.basis === "emergency" && (
                    <p
                      className={cn(
                        "mt-2 text-xs font-medium",
                        h.review_outcome === "unjustified" ? "text-destructive" : "text-primary",
                      )}
                    >
                      {t(`reviewOutcome.${h.review_outcome ?? "pending"}`)}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </SectionCard>
        <SectionCard title={t("systemsTitle")} icon={Server} className="lg:col-span-2">
          <p className="text-muted-foreground -mt-2 mb-4 text-sm">{t("systemsSubtitle")}</p>
          {systems.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("systemsEmpty")}</p>
          ) : (
            <ul className="divide-y text-sm" aria-label={t("systemsTitle")}>
              {systems.map((s, i) => (
                <li
                  key={`${s.day}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <span>
                    {t("systemRead", { hospital: s.hospital_name, system: s.client_name })}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {format.dateTime(new Date(`${s.day}T12:00:00Z`), { dateStyle: "medium" })} ·{" "}
                    {t("systemRequests", { count: s.requests })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        <SectionCard title={t("registrationsTitle")} icon={Hospital} className="lg:col-span-2">
          {registrations.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("registrationsEmpty")}</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {registrations.map((r) => (
                <li key={r.id} className="rounded-lg border p-4 text-sm">
                  <p className="font-medium">{r.hospital?.name ?? "—"}</p>
                  <p className="text-muted-foreground">
                    {t("registeredOn", { date: date(r.registered_at) })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}
