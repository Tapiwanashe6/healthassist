import { cn } from "@/lib/utils";

export function Logo({ className, showText = true }: { className?: string; showText?: boolean }) {
  return (
    <span className={cn("text-primary inline-flex items-center gap-2.5 font-semibold", className)}>
      <svg viewBox="0 0 32 32" aria-hidden="true" className="size-8 shrink-0">
        <rect width="32" height="32" rx="9" fill="currentColor" />
        <path d="M13.5 8.5h5v5h5v5h-5v5h-5v-5h-5v-5h5z" fill="#fff" />
        <circle cx="23.5" cy="8.5" r="2.5" fill="var(--brand-blue)" />
      </svg>
      {showText && <span className="text-[1.05rem] tracking-tight">HealthAssist AI</span>}
    </span>
  );
}
