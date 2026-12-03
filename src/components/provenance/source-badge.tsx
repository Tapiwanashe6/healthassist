import { BadgeCheck, MessageSquareText, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export type Provenance = "patient_reported" | "ai_summary" | "clinician_verified";

const styles: Record<Provenance, { className: string; icon: typeof BadgeCheck }> = {
  patient_reported: {
    className: "bg-muted text-muted-foreground border-border",
    icon: MessageSquareText,
  },
  ai_summary: { className: "bg-secondary text-brand-blue border-brand-blue/20", icon: Sparkles },
  clinician_verified: {
    className: "bg-primary text-primary-foreground border-primary",
    icon: BadgeCheck,
  },
};

/** ARCHITECTURE §11: every piece of clinical content shows where it came from. */
export function SourceBadge({ source, className }: { source: Provenance; className?: string }) {
  const t = useTranslations("provenance");
  const { className: tone, icon: Icon } = styles[source];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium",
        tone,
        className,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {t(source)}
    </span>
  );
}
