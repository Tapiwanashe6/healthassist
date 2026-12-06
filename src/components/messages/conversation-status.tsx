import { getFormatter, getTranslations } from "next-intl/server";

/** Shown once a doctor has closed a conversation (D46). */
export async function ClosedNotice({ closedAt, note }: { closedAt: string; note: string | null }) {
  const [t, format] = await Promise.all([getTranslations("messages"), getFormatter()]);
  return (
    <p role="status" className="bg-muted text-muted-foreground rounded-lg px-3 py-2.5 text-sm">
      {t("closedNotice", {
        date: format.dateTime(new Date(closedAt), { dateStyle: "medium" }),
        note: note ? `: ${note}` : "",
      })}
    </p>
  );
}
