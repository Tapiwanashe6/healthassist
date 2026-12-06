import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Messages" };

/** D46: conversations with patients in the doctor's care (RLS). Urgent first. */
export default async function DoctorMessagesPage() {
  await requireWorkspace("doctor");
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("messages"), getFormatter()]);
  const { data, error } = await supabase
    .from("conversations")
    .select(
      "id, subject, status, urgent, last_message_at, last_sender, hospital:hospitals(name), patient:patient_profiles(full_name)",
    )
    .order("last_message_at", { ascending: false });
  if (error) throw new Error("Could not load conversations");
  const rank = (c: (typeof data)[number]) =>
    c.status === "closed" ? 2 : c.urgent && c.last_sender === "patient" ? 0 : 1;
  const rows = [...data].sort((a, b) => rank(a) - rank(b));

  return (
    <>
      <PageHeader title={t("title")} description={t("doctorSubtitle")} />
      <SectionCard title={t("listTitle")} icon={MessageSquare}>
        {rows.length === 0 ? (
          <EmptyState icon={MessageSquare} title={t("empty")} />
        ) : (
          <ul className="divide-y" aria-label={t("listTitle")}>
            {rows.map((c) => (
              <li key={c.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <Link
                    href={`/doctor/messages/${c.id}`}
                    className="text-brand-blue font-medium hover:underline"
                  >
                    {c.subject}
                  </Link>
                  <p className="text-muted-foreground text-xs">
                    {t("with", {
                      patient: c.patient?.full_name ?? "—",
                      hospital: c.hospital?.name ?? "—",
                    })}{" "}
                    ·{" "}
                    {t("lastMessage", {
                      date: format.dateTime(new Date(c.last_message_at), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }),
                    })}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {c.urgent && c.status === "open" && (
                    <span className="bg-destructive-soft text-destructive rounded-full px-2.5 py-0.5 text-xs font-semibold">
                      {t("urgent")}
                    </span>
                  )}
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-medium",
                      c.status === "closed"
                        ? "bg-muted text-muted-foreground"
                        : c.last_sender === "patient"
                          ? "bg-secondary text-primary"
                          : "bg-success-soft text-success",
                    )}
                  >
                    {c.status === "closed"
                      ? t("closedStatus")
                      : c.last_sender === "patient"
                        ? t("awaitingReply")
                        : t("replied")}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </>
  );
}
