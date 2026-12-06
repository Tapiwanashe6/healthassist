import { AlertTriangle, Bot, User } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/** One message in the pre-consultation chat. */
export function MessageBubble({
  role,
  content,
}: {
  role: "patient" | "assistant" | "notice";
  content: string;
}) {
  const t = useTranslations("preConsultation");
  if (role === "notice") {
    return (
      <div
        role="alert"
        className="border-destructive/30 bg-destructive-soft text-destructive flex items-start gap-3 rounded-xl border p-4"
      >
        <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">{t("urgentTitle")}</p>
          <p className="mt-1 text-sm whitespace-pre-line">{content}</p>
        </div>
      </div>
    );
  }
  const mine = role === "patient";
  const Icon = mine ? User : Bot;
  return (
    <div className={cn("flex gap-3", mine && "flex-row-reverse")}>
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full",
          mine ? "bg-primary text-primary-foreground" : "bg-secondary text-primary",
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-line sm:max-w-[75%]",
          mine ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground",
        )}
      >
        <span className="sr-only">{t(mine ? "you" : "assistant")}: </span>
        {content}
      </div>
    </div>
  );
}
