import { AlertTriangle } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { BodyMarksView } from "@/components/body/body-marks-view";
import { SourceBadge } from "@/components/provenance/source-badge";
import { marksFromRows } from "@/lib/body-regions";
import { createClient } from "@/lib/supabase/server";
import type { EncounterWithItems } from "@/lib/clinical";

const SECTIONS = [
  "reason_for_visit",
  "history",
  "examination",
  "assessment",
  "plan",
  "follow_up",
] as const;

/**
 * A signed visit record. Patients see the doctor's plain-language summary
 * first and every signed note below it (open notes, D33); doctors see the
 * clinical sections first.
 */
export async function EncounterRecord({
  encounter: e,
  audience,
  showPrevious = true,
}: {
  encounter: EncounterWithItems;
  audience: "patient" | "doctor";
  showPrevious?: boolean;
}) {
  const supabase = await createClient();
  const [t, format, { data: marks }] = await Promise.all([
    getTranslations("clinical"),
    getFormatter(),
    // D48: examination marks (RLS: visible wherever the visit is).
    supabase
      .from("body_marks")
      .select("region, side, kind, note")
      .eq("encounter_id", e.id)
      .order("created_at"),
  ]);
  const visitDate = (e.previous.at(-1) ?? e).started_at;

  const summary = e.patient_summary && (
    <div className="bg-secondary rounded-lg p-3">
      <p className="text-primary mb-1 text-xs font-semibold tracking-wide uppercase">
        {t(audience === "patient" ? "summaryForYou" : "summaryForPatient")}
      </p>
      <p className="text-sm whitespace-pre-line">{e.patient_summary}</p>
    </div>
  );
  const notes = (
    <dl className="grid gap-3 text-sm">
      {SECTIONS.filter((s) => e[s]).map((s) => (
        <div key={s}>
          <dt className="text-muted-foreground text-xs font-medium">{t(`section.${s}`)}</dt>
          <dd className="whitespace-pre-line">{e[s]}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <article className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {format.dateTime(new Date(visitDate), { dateStyle: "long" })} · {e.hospitalName}
          </p>
          <p className="text-muted-foreground text-sm">
            {t("signedBy", {
              name: e.authorName,
              date: format.dateTime(new Date(e.signed_at ?? e.updated_at), {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </p>
        </div>
        <SourceBadge source="clinician_verified" />
      </header>

      {e.amendment_reason && (
        <p className="text-muted-foreground text-sm">
          {t("amendedNote", { reason: e.amendment_reason })}
        </p>
      )}

      {audience === "patient" ? (
        <>
          {summary}
          <details className="text-sm">
            <summary className="text-brand-blue cursor-pointer font-medium">
              {t("doctorNotes")}
            </summary>
            <div className="mt-3">{notes}</div>
          </details>
        </>
      ) : (
        <>
          {notes}
          {summary}
        </>
      )}

      {marks && marks.length > 0 && (
        <BodyMarksView
          marks={marksFromRows(marks)}
          source="clinician_verified"
          compact={!showPrevious}
        />
      )}

      {e.diagnoses.length > 0 && (
        <section>
          <h4 className="text-primary mb-1 text-sm font-semibold">{t("diagnoses")}</h4>
          <ul className="space-y-1 text-sm">
            {e.diagnoses.map((d) => (
              <li key={d.id}>
                <span className="font-medium">{d.description}</span>
                {d.icd10_code && (
                  <span className="text-muted-foreground font-mono"> ({d.icd10_code})</span>
                )}
                <span className="text-muted-foreground"> · {t(`diagnosisStatus.${d.status}`)}</span>
                {d.notes && <p className="text-muted-foreground">{d.notes}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {e.prescriptions.length > 0 && (
        <section>
          <h4 className="text-primary mb-1 text-sm font-semibold">{t("prescriptions")}</h4>
          <ul className="space-y-2 text-sm">
            {e.prescriptions.map((p) => (
              <li key={p.id}>
                <span className="font-medium">
                  {p.medicine}
                  {p.strength && ` ${p.strength}`}
                </span>
                <p>{[p.route, p.frequency, p.duration, p.quantity].filter(Boolean).join(" · ")}</p>
                {p.instructions && <p className="text-muted-foreground">{p.instructions}</p>}
                {audience === "doctor" && p.allergy_acknowledged && (
                  <p className="text-warning flex items-center gap-1 text-xs">
                    <AlertTriangle className="size-3" aria-hidden="true" />
                    {t("allergyAcknowledged", { allergies: p.allergy_matches.join(", ") })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {showPrevious && e.previous.length > 0 && (
        <details className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {t("previousVersions", { count: e.previous.length })}
          </summary>
          <div className="mt-3 space-y-4 opacity-80">
            {e.previous.map((p) => (
              <div key={p.id} className="border-t pt-3 first:border-t-0 first:pt-0">
                <p className="text-muted-foreground mb-2 text-xs">{t("supersededVersion")}</p>
                <EncounterRecord encounter={p} audience={audience} showPrevious={false} />
              </div>
            ))}
          </div>
        </details>
      )}
    </article>
  );
}
