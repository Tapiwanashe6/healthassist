import { Info } from "lucide-react";
import { useTranslations } from "next-intl";

/**
 * D24: before a patient books at a hospital that doesn't hold their record,
 * show exactly what that hospital will see, and require an explicit tick.
 */
export function RegistrationDisclosure({ hospitalName }: { hospitalName: string }) {
  const t = useTranslations("appointments.disclosure");
  return (
    <div className="bg-warning-soft space-y-3 rounded-lg p-4 text-sm">
      <p className="flex items-start gap-2 font-medium">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {t("title", { hospital: hospitalName })}
      </p>
      <ul className="list-disc space-y-1 pl-6">
        <li>{t("name")}</li>
        <li>{t("dob")}</li>
        <li>{t("contact")}</li>
        <li>{t("emergency")}</li>
        <li>{t("recordNumber")}</li>
      </ul>
      <p>{t("notRecords")}</p>
      <p className="text-muted-foreground">{t("permanent")}</p>
    </div>
  );
}

export function RegistrationConfirm({ id, hospitalName }: { id: string; hospitalName: string }) {
  const t = useTranslations("appointments.disclosure");
  return (
    <label htmlFor={id} className="flex items-start gap-3 text-sm">
      <input
        id={id}
        name="confirmRegistration"
        type="checkbox"
        required
        className="accent-primary mt-0.5 size-4 shrink-0"
      />
      <span>{t("confirm", { hospital: hospitalName })}</span>
    </label>
  );
}
