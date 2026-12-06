import { getTranslations } from "next-intl/server";
import { SourceBadge } from "@/components/provenance/source-badge";
import type { ClinicalRecord } from "@/lib/clinical";

/** Verified allergies (clinician) — patient-reported ones are listed separately (D3). */
export async function AllergyList({ allergies }: { allergies: ClinicalRecord["allergies"] }) {
  const t = await getTranslations("clinical");
  if (allergies.length === 0)
    return <p className="text-muted-foreground text-sm">{t("noAllergies")}</p>;
  return (
    <ul className="space-y-2">
      {allergies.map((a) => (
        <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 text-sm">
          <div>
            <span className="font-medium">{a.substance}</span>
            {a.reaction && <span> · {a.reaction}</span>}
            <span className="text-muted-foreground"> · {t(`severity.${a.severity}`)}</span>
            <p className="text-muted-foreground text-xs">{a.hospitalName}</p>
          </div>
          <SourceBadge source="clinician_verified" />
        </li>
      ))}
    </ul>
  );
}
