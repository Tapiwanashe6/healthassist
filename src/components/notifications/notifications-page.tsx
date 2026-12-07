import Link from "next/link";
import { Bell } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import type { Workspace } from "@/lib/auth/roles";
import { requireWorkspace } from "@/lib/auth/session";
import { describeNotification } from "@/lib/notifications";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { markAllNotificationsRead, openNotification } from "@/server/actions/notifications";

/** D42: the in-app inbox, the same in every workspace. */
export async function NotificationsPage({ workspace }: { workspace: Workspace }) {
  await requireWorkspace(workspace);
  const supabase = await createClient();
  const [t, tAll, format] = await Promise.all([
    getTranslations("notifications"),
    getTranslations(),
    getFormatter(),
  ]);
  const { data, error } = await supabase
    .from("notifications")
    .select("id, type, payload, read_at, created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error("Could not load notifications");

  // Status-like words come from their own namespaces; unknown ones read as plain words.
  const word = (namespace: string, value?: string) => {
    if (!value) return "";
    const key = `${namespace}.${value}`;
    return tAll.has(key) ? tAll(key) : value.replaceAll("_", " ");
  };
  const unread = data.filter((n) => !n.read_at).length;

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Link
            href={`/${workspace}/notifications/settings`}
            className="text-brand-blue text-sm font-medium hover:underline"
          >
            {t("settingsLink")}
          </Link>
        }
      />
      <SectionCard title={t("title")} icon={Bell} className="max-w-3xl">
        {unread > 0 && (
          <ActionForm
            action={markAllNotificationsRead}
            submitLabel={t("markAllRead")}
            submitVariant="outline"
            inlineSubmit
            className="mb-4 space-y-2"
          >
            <input type="hidden" name="workspace" value={workspace} />
          </ActionForm>
        )}
        {data.length === 0 ? (
          <EmptyState icon={Bell} title={t("empty")} />
        ) : (
          <ul className="divide-y" aria-label={t("title")}>
            {data.map((n) => {
              const v = describeNotification(n.type, n.payload, workspace);
              const statusNamespace = v.key.startsWith("appointment")
                ? "appointments.status"
                : v.key === "licence"
                  ? "licence.status"
                  : "privacy.status";
              const status = word(statusNamespace, v.status);
              const text = t(`types.${v.key}`, {
                hospital: v.hospital ?? "",
                status,
                outcome: word("emergency.outcomes", v.outcome),
                kind: word("privacy.kinds", v.kind).toLowerCase(),
              });
              return (
                <li key={n.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className={cn("text-sm", !n.read_at && "font-semibold")}>
                      {!n.read_at && <span className="sr-only">{t("unread")}: </span>}
                      {text}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {format.dateTime(new Date(n.created_at), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>
                  <form action={openNotification}>
                    <input type="hidden" name="id" value={n.id} />
                    <input type="hidden" name="workspace" value={workspace} />
                    <button
                      type="submit"
                      className="text-brand-blue shrink-0 text-sm font-medium hover:underline"
                      aria-label={`${t("open")}: ${text}`}
                    >
                      {t("open")}
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>
    </>
  );
}
