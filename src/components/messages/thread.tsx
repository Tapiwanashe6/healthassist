import { getFormatter, getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";

export type ThreadMessage = {
  id: string;
  sender: "patient" | "clinician";
  sender_name: string;
  body: string;
  red_flag_code: string | null;
  created_at: string;
};

/** A conversation, oldest first. Text is shown as typed (React escapes it). */
export async function Thread({
  messages,
  viewer,
}: {
  messages: ThreadMessage[];
  viewer: "patient" | "doctor";
}) {
  const [t, format] = await Promise.all([getTranslations("messages"), getFormatter()]);
  return (
    <ol className="space-y-3" aria-label={t("listTitle")}>
      {messages.map((m) => {
        const mine = (viewer === "patient") === (m.sender === "patient");
        const who =
          viewer === "patient" && m.sender === "patient"
            ? t("you")
            : m.sender === "clinician"
              ? t("careTeam", { name: m.sender_name })
              : m.sender_name;
        return (
          <li key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
            <article
              aria-label={who}
              className={cn(
                "max-w-[85%] rounded-xl px-4 py-3 text-sm",
                mine ? "bg-secondary text-primary" : "bg-card border",
              )}
            >
              <p className="text-muted-foreground mb-1 text-xs">
                <span className="font-medium">{who}</span> ·{" "}
                {format.dateTime(new Date(m.created_at), {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
              <p className="whitespace-pre-wrap">{m.body}</p>
              {viewer === "doctor" && m.red_flag_code && (
                <p className="text-destructive mt-2 text-xs font-semibold">{t("flagged")}</p>
              )}
            </article>
          </li>
        );
      })}
    </ol>
  );
}
