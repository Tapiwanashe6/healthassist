import "server-only";
import { publicEnv } from "@/lib/env";
import { getAppSigningSecret, getEmailConfig, getSmsConfig } from "@/lib/env.server";
import { signUnsubscribe } from "@/lib/security/unsubscribe";
import { claimDeliveries, completeDelivery, type ClaimedDelivery } from "@/lib/supabase/admin";
import { sendEmail, sendSms, type SendResult } from "./providers";
import { renderOutbound } from "./templates";

/**
 * D58: one pass of the delivery worker. Claims due deliveries, renders the
 * fixed template in the person's language, sends, and records the outcome.
 * Called by POST /api/internal/deliveries/run (pg_cron, every minute).
 */
export type WorkerSummary = Record<"claimed" | "sent" | "retried" | "failed" | "skipped", number>;

async function deliver(
  d: ClaimedDelivery,
): Promise<SendResult | { outcome: "skipped"; code: string }> {
  if (d.channel === "email" && !getEmailConfig()) {
    return { outcome: "skipped", code: "email_not_configured" };
  }
  if (d.channel === "sms" && !getSmsConfig())
    return { outcome: "skipped", code: "sms_not_configured" };
  const address = d.channel === "email" ? d.email : d.phone;
  if (!address) return { outcome: "skipped", code: "no_address" };

  const site = publicEnv.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  // Security notices can't be turned off, so they carry no unsubscribe link.
  const token =
    d.channel === "email" && d.category !== "security"
      ? await signUnsubscribe(getAppSigningSecret(), {
          userId: d.user_id,
          category: d.category,
          channel: "email",
        })
      : null;
  const unsubscribeUrl = token ? `${site}/unsubscribe?t=${token}` : undefined;
  const message = renderOutbound({
    template: d.template,
    category: d.category,
    channel: d.channel,
    itemCount: d.item_count,
    siteUrl: site,
    unsubscribeUrl,
    // The English catalogue is the fallback for every language (as in the app).
    locale: d.locale,
  });
  return d.channel === "email"
    ? sendEmail({
        to: address,
        ...message,
        // RFC 8058 one-click: mail providers POST to this address.
        oneClickUrl: token ? `${site}/api/unsubscribe?t=${token}` : undefined,
      })
    : sendSms(address, message.text);
}

export async function runDeliveries(limit = 50): Promise<WorkerSummary> {
  const summary: WorkerSummary = { claimed: 0, sent: 0, retried: 0, failed: 0, skipped: 0 };
  const claimed = await claimDeliveries(limit);
  summary.claimed = claimed.length;
  for (const d of claimed) {
    let result: Awaited<ReturnType<typeof deliver>>;
    try {
      result = await deliver(d);
    } catch {
      result = { outcome: "retry", code: "worker_error" };
    }
    if (result.outcome === "sent") {
      await completeDelivery(d.id, "sent");
      summary.sent++;
    } else if (result.outcome === "skipped") {
      await completeDelivery(d.id, "skipped", result.code);
      summary.skipped++;
    } else if (result.outcome === "bounced") {
      await completeDelivery(d.id, "bounced");
      summary.failed++;
    } else {
      await completeDelivery(d.id, "retry", result.code);
      summary.retried++;
    }
  }
  return summary;
}
