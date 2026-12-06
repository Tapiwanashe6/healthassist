import { getFormatter, getTranslations } from "next-intl/server";

export type Point = { week: string; value: number | null; suppressed: boolean };

const W = 640;
const H = 200;
const PAD = { top: 12, right: 8, bottom: 28, left: 36 };

/**
 * D50: a server-drawn bar chart (one series, no client script) with the same
 * figures in a table. Suppressed weeks (1–4) draw a hatched stub and read
 * "fewer than 5"; nothing is plotted from a value we may not show.
 */
export async function BarChart({
  id,
  title,
  points,
}: {
  id: string;
  title: string;
  points: Point[];
}) {
  const [t, format] = await Promise.all([getTranslations("insights"), getFormatter()]);
  const max = Math.max(5, ...points.map((p) => p.value ?? 0));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(points.length, 1);
  const barW = Math.max(4, Math.min(28, slot - 6));
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const label = (p: Point) =>
    p.suppressed ? t("fewerThan5") : p.value === null ? t("notEnough") : format.number(p.value);
  const week = (iso: string) =>
    format.dateTime(new Date(`${iso}T00:00:00Z`), {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });

  return (
    <figure className="space-y-3">
      <figcaption id={`${id}-title`} className="text-primary text-sm font-semibold">
        {title}
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-table`}
      >
        <defs>
          <pattern
            id={`${id}-hatch`}
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="4"
              className="stroke-muted-foreground"
              strokeWidth="1.5"
            />
          </pattern>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(v)}
              y2={y(v)}
              className="stroke-border"
              strokeWidth={v === 0 ? 1 : 0.5}
            />
            <text
              x={PAD.left - 6}
              y={y(v) + 3}
              textAnchor="end"
              className="fill-muted-foreground text-[10px]"
            >
              {format.number(v)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const x = PAD.left + i * slot + (slot - barW) / 2;
          // Suppressed: a fixed-height hatched stub, not the hidden value.
          const v = p.suppressed ? top * 0.06 : (p.value ?? 0);
          const h = Math.max(0, y(0) - y(v));
          const showTick = points.length <= 13 || i % 2 === 0;
          return (
            <g key={p.week}>
              <title>{`${week(p.week)}: ${label(p)}`}</title>
              {/* A full-height, invisible hit area so the tooltip is easy to reach. */}
              <rect
                x={PAD.left + i * slot}
                y={PAD.top}
                width={slot}
                height={plotH}
                fill="transparent"
              />
              {h > 0 && (
                <path
                  d={roundedTop(x, y(0) - h, barW, h, Math.min(4, h))}
                  className={p.suppressed ? undefined : "fill-brand-blue"}
                  fill={p.suppressed ? `url(#${id}-hatch)` : undefined}
                />
              )}
              {showTick && (
                <text
                  x={x + barW / 2}
                  y={H - PAD.bottom + 14}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px]"
                >
                  {week(p.week)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <details>
        <summary className="text-brand-blue cursor-pointer text-sm">
          {t("chartTable", { title })}
        </summary>
        <table id={`${id}-table`} className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-muted-foreground text-left">
              <th scope="col" className="py-1 font-medium">
                {t("weekOf")}
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                {t("value")}
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.week} className="border-t">
                <td className="py-1">{week(p.week)}</td>
                <td className="py-1 text-right tabular-nums">{label(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

function niceStep(max: number) {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
