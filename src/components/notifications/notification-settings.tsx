import Link from "next/link";
import { BellRing, History, Smartphone } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/form-controls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import type { Workspace } from "@/lib/auth/roles";
import { requireWorkspace } from "@/lib/auth/session";
import { getSmsConfig } from "@/lib/env.server";
import { categoriesFor } from "@/lib/notification-settings";
import { createClient } from "@/lib/supabase/server";
import {
  confirmPhone,
  removePhone,
  resumeChannel,
  saveNotificationPreferences,
  sendPhoneCode,
} from "@/server/actions/notification-settings";

/**
 * D57/D60: which notifications reach this person by email and text message.
 * Security notices always go by email. Text messages need a verified number.
 */
export async function NotificationSettings({ workspace }: { workspace: Workspace }) {
  await requireWorkspace(workspace);
  const supabase = await createClient();
  const [t, format, prefs, contactRows, deliveries] = await Promise.all([
    getTranslations("notificationSettings"),
    getFormatter(),
    supabase.from("notification_preferences").select("category, channel, enabled"),
    supabase.rpc("get_my_contact"),
    supabase
      .from("notification_deliveries")
      .select("id, channel, category, status, created_at")
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  if (prefs.error || contactRows.error || deliveries.error) {
    throw new Error("Could not load notification settings");
  }
  const contact = contactRows.data[0] ?? {
    phone_masked: null,
    phone_verified: false,
    phone_pending: false,
    email_paused: false,
    sms_paused: false,
  };
  const smsAvailable = getSmsConfig() !== null;
  const enabled = (category: string, channel: "email" | "sms") =>
    prefs.data.find((p) => p.category === category && p.channel === channel)?.enabled ??
    channel === "email";
  const categories = categoriesFor(workspace);
  const showSms = smsAvailable && contact.phone_verified;

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Link
            href={`/${workspace}/notifications`}
            className="text-brand-blue text-sm font-medium hover:underline"
          >
            {t("backToInbox")}
          </Link>
        }
      />
      <div className="grid max-w-4xl gap-6">
        {(contact.email_paused || contact.sms_paused) && (
          <div
            role="status"
            className="border-warning/30 bg-warning-soft space-y-3 rounded-lg border p-4 text-sm"
          >
            {(["email", "sms"] as const)
              .filter((c) => (c === "email" ? contact.email_paused : contact.sms_paused))
              .map((channel) => (
                <ActionForm
                  key={channel}
                  action={resumeChannel}
                  submitLabel={t(`resume.${channel}`)}
                  submitVariant="outline"
                  className="space-y-2"
                >
                  <p>{t(`paused.${channel}`)}</p>
                  <input type="hidden" name="workspace" value={workspace} />
                  <input type="hidden" name="channel" value={channel} />
                </ActionForm>
              ))}
          </div>
        )}

        <SectionCard title={t("choicesTitle")} icon={BellRing}>
          <p className="text-muted-foreground mb-4 text-sm">{t("privacyNote")}</p>
          <ActionForm action={saveNotificationPreferences} submitLabel={t("save")}>
            <input type="hidden" name="workspace" value={workspace} />
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t("choicesTitle")}</caption>
              <thead>
                <tr className="border-b">
                  <th scope="col" className="py-2 pr-4 font-medium">
                    {t("category")}
                  </th>
                  <th scope="col" className="w-24 py-2 text-center font-medium">
                    {t("email")}
                  </th>
                  {showSms && (
                    <th scope="col" className="w-24 py-2 text-center font-medium">
                      {t("sms")}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y">
                {categories.map((category) => {
                  const label = t(`categories.${category}.label`);
                  return (
                    <tr key={category}>
                      <th scope="row" className="py-3 pr-4 align-top font-normal">
                        <span className="font-medium">{label}</span>
                        <span className="text-muted-foreground block text-xs">
                          {t(`categories.${category}.hint`)}
                        </span>
                      </th>
                      <td className="py-3 text-center align-top">
                        {category === "security" ? (
                          <input
                            type="checkbox"
                            checked
                            disabled
                            aria-label={`${t("email")}: ${label} (${t("alwaysOn")})`}
                            className="size-4"
                          />
                        ) : (
                          <input
                            type="checkbox"
                            name={`email:${category}`}
                            defaultChecked={enabled(category, "email")}
                            aria-label={`${t("email")}: ${label}`}
                            className="size-4"
                          />
                        )}
                      </td>
                      {showSms && (
                        <td className="py-3 text-center align-top">
                          <input
                            type="checkbox"
                            name={`sms:${category}`}
                            defaultChecked={enabled(category, "sms")}
                            aria-label={`${t("sms")}: ${label}`}
                            className="size-4"
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="text-muted-foreground text-xs">{t("securityNote")}</p>
          </ActionForm>
        </SectionCard>

        <SectionCard title={t("phoneTitle")} icon={Smartphone}>
          {!smsAvailable ? (
            <p className="text-muted-foreground text-sm">{t("smsUnavailable")}</p>
          ) : contact.phone_verified ? (
            <ActionForm
              action={removePhone}
              submitLabel={t("removePhone")}
              submitVariant="outline"
              className="space-y-3"
            >
              <p className="text-sm">{t("phoneVerified", { phone: contact.phone_masked ?? "" })}</p>
              <input type="hidden" name="workspace" value={workspace} />
            </ActionForm>
          ) : (
            <div className="space-y-6">
              <p className="text-muted-foreground text-sm">{t("phoneIntro")}</p>
              <ActionForm action={sendPhoneCode} submitLabel={t("sendCode")}>
                <input type="hidden" name="workspace" value={workspace} />
                <TextField
                  name="phone"
                  label={t("phoneLabel")}
                  hint={t("phoneHint")}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={20}
                  required
                />
              </ActionForm>
              {contact.phone_pending && (
                <ActionForm action={confirmPhone} submitLabel={t("confirmCode")}>
                  <input type="hidden" name="workspace" value={workspace} />
                  <TextField
                    name="code"
                    label={t("codeLabel")}
                    hint={t("codeHint")}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9 ]{6,7}"
                    maxLength={7}
                    required
                  />
                </ActionForm>
              )}
            </div>
          )}
        </SectionCard>

        <SectionCard title={t("historyTitle")} icon={History}>
          {deliveries.data.length === 0 ? (
            <EmptyState icon={History} title={t("historyEmpty")} />
          ) : (
            <ul className="divide-y text-sm" aria-label={t("historyTitle")}>
              {deliveries.data.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {t(`categories.${d.category}.label`)} · {t(d.channel)}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {t(`status.${d.status}`)} ·{" "}
                    {format.dateTime(new Date(d.created_at), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}
