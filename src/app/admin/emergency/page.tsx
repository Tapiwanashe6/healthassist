import { CheckCircle2, Siren } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { getAdminContext } from "@/lib/admin/context";
import { createClient } from "@/lib/supabase/server";
import { reviewEmergency } from "@/server/actions/safety";

export const metadata = { title: "Emergency reviews" };

/**
 * D41: every emergency access is reviewed by an administrator of that
 * hospital or a platform administrator. The queue shows the record number
 * and the doctor's justification, not the patient's name.
 */
export default async function EmergencyReviewsPage() {
  await getAdminContext();
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("emergency"), getFormatter()]);
  const { data, error } = await supabase.rpc("get_emergency_access_reviews", {});
  if (error) throw new Error("Could not load emergency reviews");
  const pending = data.filter((r) => !r.outcome);
  const reviewed = data.filter((r) => r.outcome);
  const when = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <PageHeader title={t("reviewTitle")} description={t("reviewSubtitle")} />
      <div className="grid gap-6 xl:grid-cols-2">
        <SectionCard title={t("pendingTitle")} icon={Siren}>
          {pending.length === 0 ? (
            <EmptyState icon={CheckCircle2} title={t("noPending")} />
          ) : (
            <ul className="space-y-4">
              {pending.map((r) => (
                <li key={r.session_id} className="rounded-lg border p-4">
                  <article aria-label={t("record", { number: r.record_number })}>
                    <p className="font-medium">
                      {t("openedBy", { doctor: r.doctor_name, hospital: r.hospital_name })}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {t("openedAt", { date: when(r.opened_at) })} ·{" "}
                      {t("record", { number: r.record_number })}
                    </p>
                    <blockquote className="bg-muted mt-3 rounded-md px-3 py-2 text-sm">
                      {r.justification}
                    </blockquote>
                    <ActionForm
                      action={reviewEmergency}
                      submitLabel={t("submitReview")}
                      className="mt-3 space-y-3"
                    >
                      <input type="hidden" name="sessionId" value={r.session_id} />
                      <SelectField
                        name="outcome"
                        id={`outcome-${r.session_id}`}
                        label={t("outcome")}
                        defaultValue="justified"
                        options={(["justified", "unjustified", "needs_follow_up"] as const).map(
                          (o) => ({ value: o, label: t(`outcomes.${o}`) }),
                        )}
                      />
                      <TextAreaField
                        name="notes"
                        id={`notes-${r.session_id}`}
                        label={t("notes")}
                        maxLength={4000}
                        aria-describedby={`notes-hint-${r.session_id}`}
                      />
                      <p
                        id={`notes-hint-${r.session_id}`}
                        className="text-muted-foreground -mt-2 text-xs"
                      >
                        {t("notesHint")}
                      </p>
                    </ActionForm>
                  </article>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={t("reviewedTitle")} icon={CheckCircle2}>
          {reviewed.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("noReviewed")}</p>
          ) : (
            <ul className="divide-y">
              {reviewed.map((r) => (
                <li key={r.session_id} className="space-y-1 py-3 text-sm first:pt-0">
                  <p className="font-medium">
                    {t("openedBy", { doctor: r.doctor_name, hospital: r.hospital_name })} ·{" "}
                    {t(`outcomes.${r.outcome!}`)}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {t("record", { number: r.record_number })} ·{" "}
                    {t("reviewedBy", {
                      name: r.reviewer_name ?? "—",
                      date: when(r.reviewed_at!),
                    })}
                  </p>
                  {r.notes && <p>{r.notes}</p>}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}
