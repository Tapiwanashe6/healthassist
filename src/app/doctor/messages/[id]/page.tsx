import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, MessageSquare } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextAreaField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { ClosedNotice } from "@/components/messages/conversation-status";
import { Thread } from "@/components/messages/thread";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { closeConversation, sendMessage } from "@/server/actions/messaging";

export const metadata = { title: "Conversation" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * D46: a conversation with a patient in the doctor's care. Opening it is
 * audited (`conversation.viewed`); the text never reaches the audit log.
 */
export default async function DoctorConversationPage({
  params,
}: PageProps<"/doctor/messages/[id]">) {
  await requireWorkspace("doctor");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();
  const t = await getTranslations("messages");
  const { data: c } = await supabase
    .from("conversations")
    .select(
      "id, subject, status, urgent, closed_at, close_note, patient_id, hospital:hospitals(name), patient:patient_profiles(full_name)",
    )
    .eq("id", id)
    .maybeSingle();
  if (!c) notFound();
  const { error: viewError } = await supabase.rpc("record_conversation_view", {
    p_conversation_id: c.id,
  });
  if (viewError) notFound();
  const { data: messages, error } = await supabase
    .from("messages")
    .select("id, sender, sender_name, body, red_flag_code, created_at")
    .eq("conversation_id", id)
    .order("created_at");
  if (error) throw new Error("Could not load messages");

  return (
    <>
      <Link
        href="/doctor/messages"
        className="text-brand-blue mb-3 inline-flex items-center gap-1 text-sm hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t("back")}
      </Link>
      <PageHeader
        title={c.subject}
        description={t("with", {
          patient: c.patient?.full_name ?? "—",
          hospital: c.hospital?.name ?? "—",
        })}
        actions={
          <Link
            href={`/doctor/patients/${c.patient_id}`}
            className="text-brand-blue text-sm font-medium hover:underline"
          >
            {t("openChart")}
          </Link>
        }
      />
      <div className="space-y-6">
        {c.urgent && (
          <div
            role="alert"
            className="border-destructive/40 bg-destructive-soft text-destructive flex items-start gap-3 rounded-xl border p-4 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="font-medium">{t("urgentTeam")}</p>
          </div>
        )}
        <SectionCard title={t("listTitle")} icon={MessageSquare}>
          <Thread messages={messages} viewer="doctor" />
        </SectionCard>
        {c.status === "closed" && c.closed_at ? (
          <ClosedNotice closedAt={c.closed_at} note={c.close_note} />
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title={t("reply")}>
              <ActionForm action={sendMessage} submitLabel={t("send")}>
                <input type="hidden" name="workspace" value="doctor" />
                <input type="hidden" name="conversationId" value={c.id} />
                <TextAreaField name="body" label={t("reply")} required maxLength={4000} rows={4} />
              </ActionForm>
            </SectionCard>
            <SectionCard title={t("closeTitle")}>
              <ActionForm
                action={closeConversation}
                submitLabel={t("close")}
                submitVariant="outline"
              >
                <input type="hidden" name="conversationId" value={c.id} />
                <TextAreaField
                  name="note"
                  id="close-note"
                  label={t("closeNote")}
                  maxLength={500}
                  rows={2}
                />
              </ActionForm>
            </SectionCard>
          </div>
        )}
      </div>
    </>
  );
}
