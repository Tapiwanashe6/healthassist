import Link from "next/link";
import {
  FileText,
  FlaskConical,
  HeartPulse,
  MessageSquareText,
  Pill,
  ShieldAlert,
  Stethoscope,
} from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  TIMELINE_KINDS,
  filterTimeline,
  timelineHospitals,
  type TimelineEntry,
  type TimelineKind,
} from "@/lib/clinical-record";
import { cn } from "@/lib/utils";

const ICONS: Record<TimelineKind, typeof Pill> = {
  visit: Stethoscope,
  test: FlaskConical,
  medication: Pill,
  document: FileText,
  allergy: ShieldAlert,
  outcome: HeartPulse,
  summary: MessageSquareText,
};

/**
 * The whole record in date order (newest first), filtered by type and
 * hospital through the URL. Built only from what the viewer may read; it
 * never hints at hidden records (D40).
 */
export async function Timeline({
  entries,
  basePath,
  filter,
  audience,
  query = {},
  hospitalParam = "hospital",
}: {
  entries: TimelineEntry[];
  basePath: string;
  /** Query parameters to keep on every filter link (e.g. the chart's hospital). */
  query?: Record<string, string>;
  /** The parameter name used for the hospital filter. */
  hospitalParam?: string;
  filter: { kind?: string; hospital?: string };
  audience: "patient" | "doctor";
}) {
  const [t, format] = await Promise.all([getTranslations("record"), getFormatter()]);
  const kind = TIMELINE_KINDS.includes(filter.kind as TimelineKind) ? filter.kind : undefined;
  const hospitals = timelineHospitals(entries);
  const hasSelf = entries.some((e) => e.hospitalId === null && e.kind !== "summary");
  const hospital =
    filter.hospital === "self" || hospitals.some((h) => h.id === filter.hospital)
      ? filter.hospital
      : undefined;
  const shown = filterTimeline(entries, { kind, hospital });

  const href = (next: { kind?: string; hospital?: string }) => {
    const q = new URLSearchParams(query);
    if (next.kind) q.set("kind", next.kind);
    if (next.hospital) q.set(hospitalParam, next.hospital);
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const chip = (label: string, to: string, active: boolean) => (
    <Link
      key={to + label}
      href={to}
      aria-current={active ? "true" : undefined}
      className={cn(
        "rounded-full border px-3 py-1 text-xs font-medium",
        active ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted",
      )}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="text-muted-foreground text-xs font-medium">{t("filterType")}</p>
        <div className="flex flex-wrap gap-2">
          {chip(t("all"), href({ hospital }), !kind)}
          {TIMELINE_KINDS.map((k) => chip(t(`kind.${k}`), href({ kind: k, hospital }), kind === k))}
        </div>
        {(hospitals.length > 1 || hasSelf) && (
          <>
            <p className="text-muted-foreground pt-2 text-xs font-medium">{t("filterHospital")}</p>
            <div className="flex flex-wrap gap-2">
              {chip(t("allHospitals"), href({ kind }), !hospital)}
              {hospitals.map((h) =>
                chip(h.name, href({ kind, hospital: h.id }), hospital === h.id),
              )}
              {hasSelf &&
                chip(
                  t(audience === "patient" ? "addedByYou" : "addedByPatient"),
                  href({ kind, hospital: "self" }),
                  hospital === "self",
                )}
            </div>
          </>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("timelineEmpty")}</p>
      ) : (
        <ol className="relative space-y-4 border-l pl-6">
          {shown.map((e) => {
            const Icon = ICONS[e.kind];
            return (
              <li key={e.id} className="relative text-sm">
                <span className="bg-background absolute top-0.5 -left-[2.05rem] flex size-6 items-center justify-center rounded-full border">
                  <Icon className="text-primary size-3.5" aria-hidden="true" />
                </span>
                <p className="text-muted-foreground text-xs">
                  <time dateTime={e.at}>
                    {format.dateTime(new Date(e.at), { dateStyle: "medium" })}
                  </time>
                  {" · "}
                  {e.hospitalName ?? t(audience === "patient" ? "addedByYou" : "addedByPatient")}
                </p>
                <p>
                  <span className="font-medium">{t(`event.${e.kind}.${e.event}`)}</span>
                  {e.title && (
                    <>
                      {": "}
                      {e.kind === "outcome" ? t(`rating.${e.title}`) : e.title}
                    </>
                  )}
                </p>
                {e.detail && <p className="text-muted-foreground line-clamp-3">{e.detail}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
