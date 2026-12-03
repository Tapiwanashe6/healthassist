import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, Eye, History, ShieldOff } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextAreaField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { revokeConsent } from "@/server/actions/sharing";
import { cn } from "@/lib/utils";

export const metadata = { title: "Sharing details" };

type ConsentDetail = {
  id: string;
  scope: "full_history" | "selected";
  status: "active" | "revoked";
  is_expired: boolean;
  grantee_kind: "hospital" | "professional";
  grantee_name: string | null;
  granted_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  policy_title: string;
  policy_version: number;
  resource_types: string[];
  sessions: {
    id: string;
    opened_at: string;
    closed_at: string | null;
    accessor_name: string;
    hospital_name: string;
    reason: string | null;
  }[];
};

const ALL_TYPES = [
  "pre_consultation_report",
  "encounter",
  "diagnosis",
  "prescription",
  "investigation",
  "document",
  "allergy",
  "treatment_outcome",
] as const;

export default async function ConsentDetailPage({
  params,
  searchParams,
}: PageProps<"/patient/sharing/[id]">) {
  await requireWorkspace("patient");
  const [{ id }, { granted, revoked }] = await Promise.all([params, searchParams]);
  const supabase = await createClient();
  const [t, tr, format] = await Promise.all([
    getTranslations("sharing"),
    getTranslations("resourceTypes"),
    getFormatter(),
  ]);

  // Returns null unless the consent belongs to the signed-in patient.
  const { data, error } = await supabase.rpc("get_my_consent_detail", { p_consent_id: id });
  if (error) throw new Error("Could not load consent");
  if (!data) notFound();
  const c = data as unknown as ConsentDetail;

  const name = c.grantee_name ?? t("unknownGrantee");
  const status = c.status === "revoked" ? "revoked" : c.is_expired ? "expired" : "active";
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const types = c.scope === "full_history" ? [...ALL_TYPES] : c.resource_types;

  return (
    <>
      <Link
        href="/patient/sharing"
        className="text-brand-blue mb-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t("title")}
      </Link>
      <PageHeader title={t("detailTitle", { name })} />

      {granted === "1" && status === "active" && (
        <p
          role="status"
          className="bg-success-soft text-success mb-6 flex items-center gap-2 rounded-lg px-4 py-3 text-sm"
        >
          <CheckCircle2 className="size-4" aria-hidden="true" />
          {t("grantedSuccess", { name })}
        </p>
      )}

      {revoked === "1" && status === "revoked" && (
        <p
          role="status"
          className="bg-secondary text-secondary-foreground mb-6 flex items-center gap-2 rounded-lg px-4 py-3 text-sm"
        >
          <ShieldOff className="size-4" aria-hidden="true" />
          {t("revokedSuccess")}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title={t("covers")} icon={Eye}>
          <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-medium",
                status === "active"
                  ? "bg-success-soft text-success"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {t(`status.${status}`)}
            </span>
            <span className="text-muted-foreground">
              {[
                t("grantedOn", { date: date(c.granted_at) }),
                c.expires_at && status === "active"
                  ? t("expiresOn", { date: date(c.expires_at) })
                  : null,
                c.expires_at && status === "expired"
                  ? t("expiredOn", { date: date(c.expires_at) })
                  : null,
                c.revoked_at ? t("revokedOn", { date: date(c.revoked_at) }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          <p className="mb-2 font-medium">{t(`scope.${c.scope}`)}</p>
          <ul className="mb-4 grid gap-1.5 text-sm sm:grid-cols-2">
            {types.map((type) => (
              <li key={type} className="flex items-center gap-2">
                <Eye className="text-brand-blue size-4" aria-hidden="true" />
                {tr(type)}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">
            {t("termsVersion", { title: c.policy_title, version: c.policy_version })}
          </p>
          {c.revoked_reason && (
            <p className="mt-2 text-sm">{t("reason", { reason: c.revoked_reason })}</p>
          )}
        </SectionCard>

        <SectionCard title={t("usageTitle")} icon={History}>
          {c.sessions.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("usageEmpty")}</p>
          ) : (
            <ol className="space-y-3">
              {c.sessions.map((s) => (
                <li key={s.id} className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">{s.accessor_name}</p>
                  <p className="text-muted-foreground">{s.hospital_name}</p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {t("openedAt", { date: dateTime(s.opened_at) })}
                  </p>
                  {s.reason && <p className="mt-1">{t("reason", { reason: s.reason })}</p>}
                </li>
              ))}
            </ol>
          )}
        </SectionCard>

        {status === "active" && (
          <SectionCard title={t("revokeTitle")} icon={ShieldOff} className="lg:col-span-2">
            <p className="mb-4 text-sm">{t("revokeBody", { name })}</p>
            <ActionForm
              action={revokeConsent}
              submitLabel={t("revokeSubmit")}
              submitVariant="destructive"
              className="max-w-xl space-y-4"
            >
              <input type="hidden" name="consentId" value={c.id} />
              <TextAreaField name="reason" label={t("revokeReason")} maxLength={500} />
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" name="confirm" className="mt-0.5 size-5 shrink-0" />
                <span>{t("revokeConfirm", { name })}</span>
              </label>
            </ActionForm>
          </SectionCard>
        )}
      </div>
    </>
  );
}
