import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, BadgeCheck, ExternalLink, FileText, History, ShieldCheck } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { LicenceHistory } from "@/components/staff/licence-history";
import { LicenceStatusBadge } from "@/components/staff/licence-status-badge";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { reviewLicence } from "@/server/actions/verification";

export const metadata = { title: "Verify licence" };

const METHODS = [
  "registry_lookup",
  "licensing_body_confirmation",
  "original_document_inspected",
] as const;

export default async function VerifyLicencePage({
  params,
}: PageProps<"/verification/licences/[id]">) {
  const { id } = await params;
  const viewer = await requireWorkspace("verification");
  const supabase = await createClient();
  const [t, tl, tc, format] = await Promise.all([
    getTranslations("verification"),
    getTranslations("licence"),
    getTranslations("common"),
    getFormatter(),
  ]);

  const { data: rows, error } = await supabase.rpc("get_licence_verification_queue", {
    p_licence_id: id,
  });
  if (error) throw new Error("Could not load the licence");
  const licence = rows[0];
  if (!licence) notFound();

  const [{ data: reviews }, { data: others }, document] = await Promise.all([
    supabase
      .from("licence_reviews")
      .select("id, decision, method, evidence_reference, reason, reviewed_at, reviewer_id")
      .eq("licence_id", id)
      .order("reviewed_at", { ascending: false }),
    supabase
      .from("doctor_licence_overview")
      .select("*")
      .eq("doctor_id", licence.doctor_id)
      .neq("id", id)
      .order("submitted_at", { ascending: false }),
    licence.document_path
      ? supabase.storage.from("licence-documents").createSignedUrl(licence.document_path, 300)
      : Promise.resolve({ data: null }),
  ]);

  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const isOwn = licence.doctor_id === viewer.userId;
  const canDecide = !isOwn && licence.status !== "expired";

  return (
    <>
      <Link
        href="/verification"
        className="text-brand-blue mb-4 inline-flex items-center gap-1 text-sm font-medium hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t("backToQueue")}
      </Link>
      <PageHeader
        title={licence.doctor_name}
        description={t("detailTitle", { number: licence.licence_number })}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <SectionCard
            title={t("detailTitle", { number: licence.licence_number })}
            icon={BadgeCheck}
          >
            <div className="mb-4">
              <LicenceStatusBadge status={licence.status} />
            </div>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">{tl("authority")}</dt>
                <dd className="font-medium">{licence.authority_name}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{tl("number")}</dt>
                <dd className="font-mono">{licence.licence_number}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{tl("issuedOn")}</dt>
                <dd>{licence.issued_on ? date(licence.issued_on) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{tl("expiresOn")}</dt>
                <dd>{date(licence.expires_on)}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">{tl("submitted")}</dt>
                <dd>
                  {date(licence.submitted_at)}
                  {licence.submitted_on_behalf &&
                    ` · ${t("onBehalf", { name: licence.submitted_by_name })}`}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="sr-only">{t("worksAt", { hospitals: "" })}</dt>
                <dd>
                  {licence.hospitals.length
                    ? t("worksAt", { hospitals: licence.hospitals.join(", ") })
                    : t("noHospitals")}
                </dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {document.data?.signedUrl ? (
                <a
                  href={document.data.signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand-blue inline-flex items-center gap-1 font-medium hover:underline"
                >
                  <FileText className="size-4" aria-hidden="true" />
                  {tc("viewDocument")}
                </a>
              ) : (
                <span className="text-muted-foreground">{tl("noDocument")}</span>
              )}
              {licence.authority_registry_url ? (
                <a
                  href={licence.authority_registry_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand-blue inline-flex items-center gap-1 font-medium hover:underline"
                >
                  <ExternalLink className="size-4" aria-hidden="true" />
                  {t("registry")}
                </a>
              ) : (
                <span className="text-muted-foreground">{t("noRegistry")}</span>
              )}
            </div>
          </SectionCard>

          <SectionCard title={t("historyTitle")} icon={History}>
            {!reviews?.length ? (
              <p className="text-muted-foreground text-sm">{t("historyEmpty")}</p>
            ) : (
              <ol className="space-y-3 text-sm">
                {reviews.map((r) => (
                  <li key={r.id} className="rounded-lg border p-3">
                    <p className="font-medium">
                      {tl(`status.${r.decision}`)} · {date(r.reviewed_at)}{" "}
                      <span className="text-muted-foreground font-normal">
                        {r.reviewer_id === viewer.userId ? t("byYou") : t("byOfficer")}
                      </span>
                    </p>
                    {r.method && <p>{tl(`method.${r.method}`)}</p>}
                    {r.evidence_reference && (
                      <p>{tl("evidence", { reference: r.evidence_reference })}</p>
                    )}
                    {r.reason && <p>{tl("reason", { reason: r.reason })}</p>}
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>

          {others && others.length > 0 && (
            <SectionCard title={t("otherLicencesTitle")} icon={BadgeCheck}>
              <LicenceHistory licences={others} emptyText="" />
            </SectionCard>
          )}
        </div>

        <SectionCard title={t("reviewTitle")} icon={ShieldCheck}>
          {isOwn ? (
            <p className="text-sm">{t("ownLicence")}</p>
          ) : !canDecide ? (
            <p className="text-sm">{t("expiredNotice")}</p>
          ) : (
            <div className="space-y-6">
              <p className="text-muted-foreground text-sm">{t("reviewIntro")}</p>
              {licence.status !== "pending" && (
                <p className="bg-secondary rounded-md px-3 py-2 text-sm">{t("reviewedNotice")}</p>
              )}
              <ActionForm action={reviewLicence} submitLabel={t("verify")}>
                <input type="hidden" name="decision" value="verified" />
                <input type="hidden" name="licenceId" value={licence.licence_id} />
                <SelectField
                  name="method"
                  label={t("method")}
                  placeholder="—"
                  required
                  options={METHODS.map((m) => ({ value: m, label: tl(`method.${m}`) }))}
                />
                <TextField
                  name="evidence"
                  label={t("evidence")}
                  hint={t("evidenceHint")}
                  required
                  minLength={3}
                  maxLength={500}
                  autoComplete="off"
                />
                <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" name="attest" className="mt-0.5 size-5 shrink-0" />
                  <span>{t("attest")}</span>
                </label>
              </ActionForm>
              <hr />
              <ActionForm action={reviewLicence} submitLabel={t("reject")} submitVariant="outline">
                <input type="hidden" name="decision" value="rejected" />
                <input type="hidden" name="licenceId" value={licence.licence_id} />
                <TextAreaField
                  name="reason"
                  label={t("rejectReason")}
                  minLength={10}
                  maxLength={1000}
                  required
                />
              </ActionForm>
            </div>
          )}
        </SectionCard>
      </div>
    </>
  );
}
