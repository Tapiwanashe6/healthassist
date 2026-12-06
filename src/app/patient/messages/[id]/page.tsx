import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MessageSquare } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextAreaField } from "@/components/forms/form-controls";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { ClosedNotice } from "@/components/messages/conversation-status";
import { EmergencyNotice } from "@/components/messages/emergency-notice";
import { Thread } from "@/components/messages/thread";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { sendMessage } from "@/server/actions/messaging";

export const metadata = { title: "Conversation" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** D46/D47: one conversation with a care team (RLS: the patient's own). */
export default async function PatientConversationPage({
  params,
}: PageProps<"/patient/messages/[id]">) {
  await requireWorkspace("patient");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();
  const t = await getTranslations("messages");
  const [{ data: c }, { data: messages, error }] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, subject, status, closed_at, close_note, hospital:hospitals(name)")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("messages")
      .select("id, sender, sender_name, body, red_flag_code, created_at")
      .eq("conversation_id", id)
      .order("created_at"),
  ]);
  if (!c) notFound();
  if (error) throw new Error("Could not load messages");
  // Urgent advice stays visible while the latest patient message was flagged.
  const lastOwn = [...messages].reverse().find((m) => m.sender === "patient");
  const urgent = Boolean(lastOwn?.red_flag_code);

  return (
    <>
      <Link
        href="/patient/messages"
        className="text-brand-blue mb-3 inline-flex items-center gap-1 text-sm hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t("back")}
      </Link>
      <PageHeader title={c.subject} description={c.hospital?.name ?? undefined} />
      <div className="space-y-6">
        <EmergencyNotice urgent={urgent} />
        <SectionCard title={t("listTitle")} icon={MessageSquare}>
          <Thread messages={messages} viewer="patient" />
        </SectionCard>
        {c.status === "closed" && c.closed_at ? (
          <ClosedNotice closedAt={c.closed_at} note={c.close_note} />
        ) : (
          <SectionCard title={t("reply")}>
            <ActionForm action={sendMessage} submitLabel={t("send")}>
              <input type="hidden" name="workspace" value="patient" />
              <input type="hidden" name="conversationId" value={c.id} />
              <TextAreaField name="body" label={t("body")} required maxLength={4000} rows={4} />
            </ActionForm>
          </SectionCard>
        )}
      </div>
    </>
  );
}
