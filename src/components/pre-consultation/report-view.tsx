import { getTranslations } from "next-intl/server";
import type { Report } from "@/server/ai/schemas";

/**
 * A pre-consultation summary as the doctor will read it. Every item shows the
 * patient's own words, so nothing reads as a clinical finding.
 */
function Section({
  title,
  empty,
  emptyText,
  children,
}: {
  title: string;
  empty: boolean;
  emptyText: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h3 className="text-primary text-sm font-semibold">{title}</h3>
      {empty ? (
        <p className="text-muted-foreground text-sm">{emptyText}</p>
      ) : (
        <ul className="space-y-2">{children}</ul>
      )}
    </section>
  );
}

export async function ReportView({
  report,
  audience = "patient",
}: {
  report: Report;
  audience?: "patient" | "doctor";
}) {
  const t = await getTranslations("preConsultation");
  const quoteKey = audience === "doctor" ? "inTheirWords" : "inYourWords";
  const quote = (q: string) =>
    q ? (
      <p className="text-muted-foreground mt-0.5 text-xs italic">{t(quoteKey, { quote: q })}</p>
    ) : null;
  const details = (parts: (string | null)[]) => parts.filter(Boolean).join(" · ");
  const none = t("none");

  return (
    <div className="space-y-5">
      <section className="space-y-1">
        <h3 className="text-primary text-sm font-semibold">{t("chiefConcern")}</h3>
        <p>{report.chief_concern.summary}</p>
        {quote(report.chief_concern.patient_quote)}
      </section>

      <Section title={t("symptoms")} emptyText={none} empty={report.symptoms.length === 0}>
        {report.symptoms.map((s, i) => (
          <li key={i} className="text-sm">
            <span className="font-medium">{s.name}</span>{" "}
            <span className="text-muted-foreground">({t(`severity.${s.severity}`)})</span>
            {(s.body_region || s.onset) && (
              <p className="text-sm">
                {details([
                  s.body_region && t("region", { value: s.body_region }),
                  s.onset && t("onset", { value: s.onset }),
                ])}
              </p>
            )}
            {quote(s.patient_quote)}
          </li>
        ))}
      </Section>

      <Section title={t("medications")} emptyText={none} empty={report.medications.length === 0}>
        {report.medications.map((m, i) => (
          <li key={i} className="text-sm">
            <span className="font-medium">{m.name}</span>
            {m.how_taken && <p>{t("howTaken", { value: m.how_taken })}</p>}
            {quote(m.patient_quote)}
          </li>
        ))}
      </Section>

      <Section title={t("allergies")} emptyText={none} empty={report.allergies.length === 0}>
        {report.allergies.map((a, i) => (
          <li key={i} className="text-sm">
            <span className="font-medium">{a.substance}</span>
            {a.reaction && <p>{t("reaction", { value: a.reaction })}</p>}
            {quote(a.patient_quote)}
          </li>
        ))}
      </Section>

      <Section title={t("conditions")} emptyText={none} empty={report.conditions.length === 0}>
        {report.conditions.map((c, i) => (
          <li key={i} className="text-sm">
            <span className="font-medium">{c.name}</span>
            {quote(c.patient_quote)}
          </li>
        ))}
      </Section>

      <Section
        title={t("questions")}
        emptyText={none}
        empty={report.patient_questions.length === 0}
      >
        {report.patient_questions.map((q, i) => (
          <li key={i} className="text-sm">
            {q}
          </li>
        ))}
      </Section>

      {report.missing_or_unclear.length > 0 && (
        <Section title={t("missing")} emptyText={none} empty={false}>
          {report.missing_or_unclear.map((m, i) => (
            <li key={i} className="text-muted-foreground text-sm">
              {m}
            </li>
          ))}
        </Section>
      )}
    </div>
  );
}
