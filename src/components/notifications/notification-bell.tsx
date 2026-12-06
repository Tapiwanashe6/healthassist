import Link from "next/link";
import { Bell } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { Workspace } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";

/** D42: unread count in the header, linking to this workspace's inbox. */
export async function NotificationBell({ workspace }: { workspace: Workspace }) {
  const supabase = await createClient();
  const t = await getTranslations("notifications");
  // RLS: only the caller's own notifications are counted.
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .is("read_at", null);
  const unread = count ?? 0;
  return (
    <Link
      href={`/${workspace}/notifications`}
      aria-label={unread > 0 ? t("bellUnread", { count: unread }) : t("bell")}
      className="text-muted-foreground hover:bg-muted hover:text-primary relative inline-flex size-10 items-center justify-center rounded-full"
    >
      <Bell className="size-5" aria-hidden="true" />
      {unread > 0 && (
        <span
          aria-hidden="true"
          className="bg-destructive absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-4 font-semibold text-white"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
