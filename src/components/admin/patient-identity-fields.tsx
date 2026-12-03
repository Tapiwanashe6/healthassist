import { useTranslations } from "next-intl";
import { SelectField, TextField } from "@/components/forms/form-controls";

const SEXES = ["female", "male", "intersex", "prefer_not_to_say"] as const;

type Defaults = {
  fullName?: string;
  dateOfBirth?: string | null;
  sexAtBirth?: string | null;
  phone?: string | null;
  ecName?: string | null;
  ecPhone?: string | null;
  ecRelationship?: string | null;
};

/** Shared identity fields for registering or correcting a patient record. */
export function PatientIdentityFields({ defaults = {} }: { defaults?: Defaults }) {
  const t = useTranslations("admin");
  const to = useTranslations("onboarding");
  return (
    <>
      <TextField
        name="fullName"
        label={t("fullName")}
        required
        autoComplete="off"
        defaultValue={defaults.fullName}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="dateOfBirth"
          type="date"
          label={t("dateOfBirth")}
          required
          defaultValue={defaults.dateOfBirth ?? undefined}
        />
        <SelectField
          name="sexAtBirth"
          label={t("sexAtBirth")}
          required
          placeholder={to("selectPlaceholder")}
          defaultValue={defaults.sexAtBirth ?? ""}
          options={SEXES.map((s) => ({ value: s, label: to(`sexOptions.${s}`) }))}
        />
      </div>
      <TextField
        name="phone"
        type="tel"
        label={t("phone")}
        autoComplete="off"
        defaultValue={defaults.phone ?? undefined}
      />
      <fieldset className="space-y-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium">{to("emergencyContact")}</legend>
        <TextField
          name="ecName"
          label={t("ecName")}
          autoComplete="off"
          defaultValue={defaults.ecName ?? undefined}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            name="ecPhone"
            type="tel"
            label={t("ecPhone")}
            autoComplete="off"
            defaultValue={defaults.ecPhone ?? undefined}
          />
          <TextField
            name="ecRelationship"
            label={t("ecRelationship")}
            autoComplete="off"
            defaultValue={defaults.ecRelationship ?? undefined}
          />
        </div>
      </fieldset>
    </>
  );
}
