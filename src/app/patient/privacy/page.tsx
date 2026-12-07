import Link from "next/link";
import { Download, FilePen, KeyRound, LockKeyhole, Scale } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { turnOffMfa } from "@/server/actions/mfa";
import { submitCorrectionRequest, submitRightsRequest } from "@/server/actions/safety";

export const metadata = { title: "My data" };

/** D43: the patient's data-protection rights in one place. */
export default async function PrivacyPage({ searchParams }: PageProps<"/patient/privacy">) {
  const viewer = await requireWorkspace("patient");
  const supabase = await createClient();
  const [t, ts, format, { mfa }] = await Promise.all([
    getTranslations("privacy"),
    getTranslations("security"),
    getFormatter(),
    searchParams,
  ]);
  const [{ data: requests, error }, { data: registrations }] = await Promise.all([
    supabase
      .from("data_subject_requests")
      .select(
        "id, kind, status, details, due_at, created_at, response, responded_at, hospital:hospitals(name)",
      )
      .order("created_at", { ascending: false }),
    supabase
      .from("hospital_patient_registrations")
      .select("hospital_id, hospital:hospitals(name)")
      .order("registered_at"),
  ]);
  if (error) throw new Error("Could not load requests");
  const hospitals = (registrations ?? []).map((r) => ({
    value: r.hospital_id,
    label: r.hospital?.name ?? "—",
  }));
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });

  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-6 lg:grid-cols-2">
        {/* D51: optional for patients. */}
        <SectionCard title={ts("patientTitle")} icon={KeyRound} className="lg:col-span-2">
          {mfa === "off" && (
            <p
              role="status"
              className="bg-secondary text-primary mb-3 rounded-lg px-3 py-2.5 text-sm"
            >
              {ts("turnedOff")}
            </p>
          )}
          {viewer.mfa.enrolled ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">{ts("patientOn")}</p>
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline">
                  <Link href="/mfa">{ts("manageCodes")}</Link>
                </Button>
                {!viewer.mfa.required && (
                  <form action={turnOffMfa}>
                    <Button type="submit" variant="outline">
                      {ts("turnOff")}
                    </Button>
                  </form>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground text-sm">{ts("patientOff")}</p>
              <Button asChild>
                <Link href="/mfa?setup=1">{ts("turnOn")}</Link>
              </Button>
            </div>
          )}
        </SectionCard>
        <SectionCard title={t("copyTitle")} icon={Download}>
          <p className="text-muted-foreground mb-4 text-sm">{t("copyBody")}</p>
          {/* A plain POST: the response is a file, not a page. */}
          <form method="post" action="/patient/privacy/export">
            <Button type="submit" size="lg">
              <Download aria-hidden="true" />
              {t("download")}
            </Button>
          </form>
        </SectionCard>

        <SectionCard title={t("correctionTitle")} icon={FilePen}>
          <p className="text-muted-foreground mb-4 text-sm">{t("correctionBody")}</p>
          <ActionForm action={submitCorrectionRequest} submitLabel={t("correctionSubmit")}>
            <SelectField
              name="hospitalId"
              id="correction-hospital"
              label={t("hospital")}
              options={hospitals}
              defaultValue={hospitals[0]?.value}
              required
            />
            <TextAreaField
              name="details"
              id="correction-details"
              label={t("details")}
              required
              minLength={10}
              maxLength={2000}
            />
          </ActionForm>
        </SectionCard>

        <SectionCard title={t("rightsTitle")} icon={Scale}>
          <p className="text-muted-foreground mb-4 text-sm">{t("rightsBody")}</p>
          <ActionForm action={submitRightsRequest} submitLabel={t("rightsSubmit")}>
            <SelectField
              name="kind"
              id="rights-kind"
              label={t("kind")}
              defaultValue="erasure"
              options={(["erasure", "objection"] as const).map((k) => ({
                value: k,
                label: t(`kinds.${k}`),
              }))}
            />
            <TextAreaField
              name="details"
              id="rights-details"
              label={t("rightsDetails")}
              required
              minLength={10}
              maxLength={2000}
            />
          </ActionForm>
        </SectionCard>

        <SectionCard title={t("requestsTitle")} icon={LockKeyhole}>
          {requests.length === 0 ? (
            <EmptyState icon={LockKeyhole} title={t("requestsEmpty")} />
          ) : (
            <ul className="space-y-3" aria-label={t("requestsTitle")}>
              {requests.map((r) => (
                <li key={r.id} className="rounded-lg border p-4 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">
                        {t(`kinds.${r.kind}`)}
                        {r.hospital?.name && ` · ${t("to", { hospital: r.hospital.name })}`}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {t("submittedOn", { date: date(r.created_at) })}
                        {r.status === "open" && ` · ${t("dueOn", { date: date(r.due_at) })}`}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-medium",
                        r.status === "open"
                          ? "bg-warning-soft text-warning"
                          : r.status === "completed"
                            ? "bg-success-soft text-success"
                            : "bg-muted text-muted-foreground",
                      )}
                    >
                      {t(`status.${r.status}`)}
                    </span>
                  </div>
                  {r.kind !== "access" && <p className="mt-2">{r.details}</p>}
                  {r.response && r.kind !== "access" && (
                    <p className="bg-muted mt-2 rounded-md px-3 py-2">
                      <span className="font-medium">
                        {t("answeredOn", { date: date(r.responded_at!) })}:
                      </span>{" "}
                      {r.response}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}
