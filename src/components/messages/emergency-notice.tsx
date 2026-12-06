import { AlertTriangle, Info } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

/**
 * D47: messages are not for emergencies. The guidance comes from the
 * jurisdiction's emergency resources (never a hard-coded number); `urgent`
 * shows it prominently after the red-flag screen matched.
 */
export async function EmergencyNotice({ urgent = false }: { urgent?: boolean }) {
  const supabase = await createClient();
  const [t, locale] = await Promise.all([getTranslations("messages"), getLocale()]);
  const { data } = await supabase
    .from("emergency_resources")
    .select("label, phone, instructions, hospital_id")
    .is("hospital_id", null)
    .eq("active", true)
    .limit(3);
  const guidance = (data ?? [])
    .map((r) => {
      const text = r.instructions as Record<string, string> | null;
      return { label: r.label, phone: r.phone, text: text?.[locale] ?? text?.en ?? null };
    })
    .filter((r) => r.text || r.phone);
  const Icon = urgent ? AlertTriangle : Info;
  return (
    <div
      role={urgent ? "alert" : undefined}
      className={cn(
        "flex items-start gap-3 rounded-xl border p-4 text-sm",
        urgent
          ? "border-destructive/40 bg-destructive-soft text-destructive"
          : "border-warning/30 bg-warning-soft text-warning",
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="space-y-1">
        {urgent && <p className="font-semibold">{t("urgentTitle")}</p>}
        <p className={cn(!urgent && "font-medium")}>
          {urgent ? t("urgentBody") : t("notEmergency")}
        </p>
        {guidance.map((g) => (
          <p key={g.label}>
            {g.text}
            {g.phone && ` ${g.label}: ${g.phone}`}
          </p>
        ))}
      </div>
    </div>
  );
}
