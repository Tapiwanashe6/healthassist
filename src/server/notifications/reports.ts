import "server-only";
import { getDpoEmail, getEmailConfig } from "@/lib/env.server";
import { claimOperatorReports, completeOperatorReport } from "@/lib/supabase/admin";
import { sendEmail } from "./providers";
import { renderOperatorReport } from "./report-render";

/**
 * D68: sends audit anchors and the weekly report to DPO_EMAIL, or to the
 * platform administrators when it is not set. Run with the delivery worker.
 */
export async function runOperatorReports(): Promise<{ sent: number; retried: number }> {
  const result = { sent: 0, retried: 0 };
  if (!getEmailConfig()) return result;
  const reports = await claimOperatorReports(10);
  for (const r of reports) {
    const dpo = getDpoEmail();
    const to = dpo ? [dpo] : r.admin_emails;
    let ok = to.length > 0;
    if (ok) {
      const message = renderOperatorReport({ kind: r.kind, body: r.body });
      for (const address of to) {
        const sent = await sendEmail({ to: address, ...message }).catch(() => null);
        if (sent?.outcome !== "sent") ok = false;
      }
    }
    await completeOperatorReport(r.id, ok);
    if (ok) result.sent++;
    else result.retried++;
  }
  return result;
}
