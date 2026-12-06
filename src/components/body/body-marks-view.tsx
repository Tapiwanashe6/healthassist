import { getTranslations } from "next-intl/server";
import { SourceBadge } from "@/components/provenance/source-badge";
import { spotKey, type BodyMark } from "@/lib/body-regions";
import { BodyFigure } from "./body-figure";

/** D48: marks as a figure and, for everyone, as a list. */
export async function BodyMarksView({
  marks,
  source,
  compact = false,
}: {
  marks: BodyMark[];
  source: "patient_reported" | "clinician_verified";
  compact?: boolean;
}) {
  const tb = await getTranslations("body");
  if (marks.length === 0) return null;
  const label = (m: BodyMark) =>
    m.side
      ? tb("withSide", { side: tb(`sides.${m.side}`), region: tb(`regions.${m.region}`) })
      : tb(`regions.${m.region}`);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-primary text-sm font-semibold">{tb("marksTitle")}</h3>
        <SourceBadge source={source} />
      </div>
      {!compact && (
        <BodyFigure
          selected={new Set(marks.map(spotKey))}
          labels={{
            front: tb("front"),
            back: tb("back"),
            right: tb("sides.right"),
            left: tb("sides.left"),
          }}
        />
      )}
      <ul className="space-y-1 text-sm" aria-label={tb("marksTitle")}>
        {marks.map((m) => (
          <li key={spotKey(m)}>
            <span className="font-medium">{label(m)}</span>: {tb(`kinds.${m.kind}`)}
            {m.note && <span className="text-muted-foreground"> — {m.note}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
