"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BadgeCheck,
  BarChart3,
  Building2,
  Cable,
  CalendarDays,
  ClipboardList,
  Clock,
  FileHeart,
  FilePen,
  FileSearch,
  Layers,
  LayoutDashboard,
  LockKeyhole,
  MessagesSquare,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Stethoscope,
  UserCheck,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";

// Icons are looked up by name: components cannot cross the server→client boundary.
const icons = {
  dashboard: LayoutDashboard,
  sharing: ShieldCheck,
  patients: Users,
  audit: ClipboardList,
  hospitals: Building2,
  doctors: Stethoscope,
  departments: Layers,
  profile: BadgeCheck,
  verification: FileSearch,
  verifiers: UserCheck,
  appointments: CalendarDays,
  schedules: Clock,
  record: FileHeart,
  emergency: Siren,
  requests: FilePen,
  privacy: LockKeyhole,
  dataRequests: Scale,
  messages: MessagesSquare,
  insights: BarChart3,
  security: ShieldAlert,
  integrations: Cable,
} as const;

export type NavIcon = keyof typeof icons;
export type NavItem = { href: string; label: string; icon: NavIcon; exact?: boolean };

export function NavLink({ item, variant }: { item: NavItem; variant: "sidebar" | "top" | "tab" }) {
  const pathname = usePathname();
  const active = item.exact
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(`${item.href}/`);
  const Icon = icons[item.icon];

  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "transition-colors",
        variant === "sidebar" &&
          "text-muted-foreground hover:bg-muted hover:text-primary flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium",
        variant === "sidebar" && active && "bg-secondary text-primary",
        variant === "top" &&
          "text-muted-foreground hover:text-primary flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium",
        variant === "top" && active && "bg-secondary text-primary",
        variant === "tab" &&
          "text-muted-foreground flex flex-1 flex-col items-center gap-1 py-2 text-xs font-medium",
        variant === "tab" && active && "text-primary",
      )}
    >
      <Icon className={variant === "tab" ? "size-5" : "size-4"} aria-hidden="true" />
      {item.label}
    </Link>
  );
}
