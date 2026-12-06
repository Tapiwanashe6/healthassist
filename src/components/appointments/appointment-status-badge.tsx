import {
  CalendarCheck,
  CalendarClock,
  CircleCheck,
  CircleX,
  Clock,
  Stethoscope,
  UserX,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { AppointmentStatus } from "@/lib/appointments";
import { cn } from "@/lib/utils";

const tone: Record<AppointmentStatus, { className: string; icon: typeof Clock }> = {
  requested: { className: "bg-warning-soft text-warning", icon: Clock },
  scheduled: { className: "bg-secondary text-primary", icon: CalendarClock },
  checked_in: { className: "bg-secondary text-primary", icon: CalendarCheck },
  in_progress: { className: "bg-secondary text-primary", icon: Stethoscope },
  completed: { className: "bg-success-soft text-success", icon: CircleCheck },
  cancelled: { className: "bg-muted text-muted-foreground", icon: CircleX },
  no_show: { className: "bg-destructive-soft text-destructive", icon: UserX },
};

/** Status is always shown in words, never colour alone. */
export function AppointmentStatusBadge({ status }: { status: AppointmentStatus }) {
  const t = useTranslations("appointments.status");
  const { className, icon: Icon } = tone[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        className,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {t(status)}
    </span>
  );
}
