import type { Workspace } from "@/lib/auth/roles";

/** D57: the categories each workspace's settings page offers (security first, always). */
export type Category =
  "security" | "messages" | "record" | "appointments" | "requests" | "work" | "account";

const BY_WORKSPACE: Record<Workspace, Category[]> = {
  patient: ["security", "messages", "record", "appointments", "requests", "account"],
  doctor: ["security", "messages", "work", "appointments", "requests", "account"],
  admin: ["security", "work", "appointments", "requests", "account"],
  verification: ["security", "account"],
};

export const categoriesFor = (workspace: Workspace): Category[] => BY_WORKSPACE[workspace];
