import { Siren } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requestTime } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { openEmergencyChart } from "@/server/actions/safety";

export const metadata = { title: "Emergency access" };

/** D41: break-glass access, read-only, capped, notified and reviewed. */
export default async function EmergencyAccessPage() {
  const viewer = await requireWorkspace("doctor");
  const supabase = await createClient();
  const [t, tn, format] = await Promise.all([
    getTranslations("emergency"),
    getTranslations("sharing"),
    getFormatter(),
  ]);
  const clinical = viewer.roles.doctor_hospitals.filter((h) => h.clinical_access);
  const since = new Date(requestTime() - 24 * 3600 * 1000).toISOString();
  // RLS: doctors read their own sessions.
  const { data: recent } = await supabase
    .from("record_access_sessions")
    .select("id, opened_at, hospital_id, emergency_access_reviews(outcome)")
    .eq("accessor_id", viewer.userId)
    .eq("basis", "emergency")
    .order("opened_at", { ascending: false })
    .limit(20);
  const usedToday = (recent ?? []).filter((s) => s.opened_at > since).length;
  const hospitalName = new Map(viewer.roles.doctor_hospitals.map((h) => [h.id, h.name]));
  const rules = t.raw("rules") as string[];

  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title={t("title")} icon={Siren} className="lg:col-span-2">
          <div className="bg-destructive-soft text-destructive mb-5 rounded-lg px-4 py-3 text-sm">
            <p className="font-semibold">{t("rulesTitle")}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
          <p className="text-muted-foreground mb-4 text-sm">
            {t("usedToday", { count: usedToday })}
          </p>
          <ActionForm
            action={openEmergencyChart}
            submitLabel={t("submit")}
            submitVariant="destructive"
          >
            <SelectField
              name="hospitalId"
              label={t("hospital")}
              options={clinical.map((h) => ({ value: h.id, label: h.name }))}
              defaultValue={clinical[0]?.id}
              required
            />
            <TextField
              name="recordNumber"
              label={t("recordNumber")}
              hint={t("recordNumberHint")}
              autoComplete="off"
              required
              maxLength={20}
            />
            <TextAreaField
              name="justification"
              label={t("justification")}
              aria-describedby="justification-hint"
              required
              minLength={20}
              maxLength={2000}
            />
            <p id="justification-hint" className="text-muted-foreground -mt-2 text-xs">
              {t("justificationHint")}
            </p>
          </ActionForm>
        </SectionCard>

        <SectionCard title={t("reviewedTitle")} icon={Siren}>
          {(recent ?? []).length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("noReviewed")}</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {(recent ?? []).map((s) => {
                const outcome = s.emergency_access_reviews?.outcome;
                return (
                  <li key={s.id}>
                    <p className="font-medium">{hospitalName.get(s.hospital_id) ?? "—"}</p>
                    <p className="text-muted-foreground text-xs">
                      {format.dateTime(new Date(s.opened_at), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}{" "}
                      · {tn(`reviewOutcome.${outcome ?? "pending"}`)}
                    </p>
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
