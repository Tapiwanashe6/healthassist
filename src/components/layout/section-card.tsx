import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** The standard dashboard card: icon + title header, content below. */
export function SectionCard({
  title,
  icon: Icon,
  action,
  className,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("bg-card rounded-xl border p-5 shadow-xs sm:p-6", className)}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-primary flex items-center gap-2 text-base font-semibold">
          {Icon && <Icon className="text-brand-blue size-4.5" aria-hidden="true" />}
          {title}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function StatCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number | string;
  icon: LucideIcon;
}) {
  return (
    <div className="bg-card flex items-center gap-4 rounded-xl border p-5 shadow-xs">
      <span className="bg-secondary text-primary flex size-11 items-center justify-center rounded-lg">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div>
        <p className="text-primary text-2xl font-semibold tabular-nums">{value}</p>
        <p className="text-muted-foreground text-sm">{label}</p>
      </div>
    </div>
  );
}
