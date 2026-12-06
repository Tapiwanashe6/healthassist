import Link from "next/link";
import { MessageSquare, PenLine } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { EmergencyNotice } from "@/components/messages/emergency-notice";
import { requestTime } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { startConversation } from "@/server/actions/messaging";

export const metadata = { title: "Messages" };

const CARE_STATUSES = ["scheduled", "checked_in", "in_progress"];

/** D46: the patient's conversations with the care teams looking after them. */
export default async function PatientMessagesPage() {
  await requireWorkspace("patient");
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("messages"), getFormatter()]);
  const now = requestTime();
  const nowIso = new Date(now).toISOString();

  const [{ data: conversations, error }, { data: assignments }, { data: appointments }] =
    await Promise.all([
      supabase
        .from("conversations")
        .select(
          "id, subject, status, urgent, last_message_at, last_sender, hospital:hospitals(name)",
        )
        .order("last_message_at", { ascending: false }),
      supabase
        .from("care_assignments")
        .select("hospital_id, hospital:hospitals(name)")
        .lte("starts_at", nowIso)
        .or(`ends_at.is.null,ends_at.gt.${nowIso}`),
      supabase.rpc("get_my_appointments"),
    ]);
  if (error) throw new Error("Could not load conversations");

  // Hospitals caring for the patient (the database checks this again).
  const hospitals = new Map<string, string>();
  for (const a of assignments ?? []) hospitals.set(a.hospital_id, a.hospital?.name ?? "—");
  for (const a of appointments ?? []) {
    const recent =
      a.status === "completed" && a.starts_at && Date.parse(a.starts_at) > now - 30 * 86400000;
    if (a.doctor_name && (CARE_STATUSES.includes(a.status) || recent))
      hospitals.set(a.hospital_id, a.hospital_name);
  }
  const options = [...hospitals].map(([value, label]) => ({ value, label }));

  return (
    <>
      <PageHeader title={t("title")} description={t("patientSubtitle")} />
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title={t("listTitle")} icon={MessageSquare}>
          {conversations.length === 0 ? (
            <EmptyState icon={MessageSquare} title={t("empty")} />
          ) : (
            <ul className="divide-y" aria-label={t("listTitle")}>
              {conversations.map((c) => (
                <li key={c.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <Link
                      href={`/patient/messages/${c.id}`}
                      className="text-brand-blue font-medium hover:underline"
                    >
                      {c.subject}
                    </Link>
                    <p className="text-muted-foreground text-xs">
                      {c.hospital?.name} ·{" "}
                      {t("lastMessage", {
                        date: format.dateTime(new Date(c.last_message_at), {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }),
                      })}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium",
                      c.status === "closed"
                        ? "bg-muted text-muted-foreground"
                        : c.last_sender === "clinician"
                          ? "bg-success-soft text-success"
                          : "bg-secondary text-primary",
                    )}
                  >
                    {c.status === "closed"
                      ? t("closedStatus")
                      : c.last_sender === "clinician"
                        ? t("replied")
                        : t("awaitingReply")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={t("newTitle")} icon={PenLine}>
          <div className="mb-4">
            <EmergencyNotice />
          </div>
          {options.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("noHospitals")}</p>
          ) : (
            <ActionForm action={startConversation} submitLabel={t("start")}>
              <SelectField
                name="hospitalId"
                label={t("hospital")}
                options={options}
                defaultValue={options[0]?.value}
                required
              />
              <TextField
                name="subject"
                label={t("subject")}
                required
                minLength={3}
                maxLength={120}
              />
              <TextAreaField name="body" label={t("body")} required maxLength={4000} rows={5} />
            </ActionForm>
          )}
        </SectionCard>
      </div>
    </>
  );
}
