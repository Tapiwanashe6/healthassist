import { BadgeCheck, CircleAlert, Clock, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export type LicenceStatus = "pending" | "verified" | "rejected" | "expired";

const tone: Record<LicenceStatus | "none", { className: string; icon: typeof Clock }> = {
  verified: { className: "bg-success-soft text-success", icon: BadgeCheck },
  pending: { className: "bg-warning-soft text-warning", icon: Clock },
  rejected: { className: "bg-destructive-soft text-destructive", icon: XCircle },
  expired: { className: "bg-destructive-soft text-destructive", icon: CircleAlert },
  none: { className: "bg-muted text-muted-foreground", icon: CircleAlert },
};

/** Licence status is always shown in words, never colour alone. */
export function LicenceStatusBadge({ status }: { status: LicenceStatus | null | undefined }) {
  const t = useTranslations("licence.status");
  const key = status ?? "none";
  const { className, icon: Icon } = tone[key];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
        className,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {t(key)}
    </span>
  );
}
