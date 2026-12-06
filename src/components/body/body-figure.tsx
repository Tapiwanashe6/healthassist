import { SPOTS, type View } from "@/lib/body-regions";
import { cn } from "@/lib/utils";

/**
 * D48: front and back figures. Purely visual: the accessible control is the
 * checkbox list beside it (BodyMarksForm), and the accessible summary is the
 * list of marks (BodyMarksView). `onToggle` lets a click on a shape tick the
 * matching checkbox.
 */
export function BodyFigure({
  selected,
  onToggle,
  labels,
  className,
}: {
  selected: Set<string>;
  onToggle?: (key: string) => void;
  labels: { front: string; back: string; right: string; left: string };
  className?: string;
}) {
  const view = (v: View) => (
    <figure className="flex flex-col items-center gap-1">
      <svg viewBox="0 0 120 250" className="h-64 w-auto" aria-hidden="true" focusable="false">
        {/* Side markers: front shows the patient's right on the viewer's left. */}
        <text x="4" y="248" className="fill-muted-foreground text-[8px]">
          {v === "front" ? labels.right : labels.left}
        </text>
        <text x="116" y="248" textAnchor="end" className="fill-muted-foreground text-[8px]">
          {v === "front" ? labels.left : labels.right}
        </text>
        {SPOTS.filter((s) => s.view === v).map((s) => {
          const on = selected.has(s.key);
          const common = {
            className: cn(
              "stroke-[1.2] transition-colors",
              on ? "fill-brand-blue stroke-primary" : "fill-muted stroke-border",
              onToggle && "cursor-pointer hover:fill-secondary",
            ),
            onClick: onToggle ? () => onToggle(s.key) : undefined,
          };
          return s.shape.type === "ellipse" ? (
            <ellipse
              key={s.key}
              cx={s.shape.cx}
              cy={s.shape.cy}
              rx={s.shape.rx}
              ry={s.shape.ry}
              {...common}
            />
          ) : (
            <rect
              key={s.key}
              x={s.shape.x}
              y={s.shape.y}
              width={s.shape.w}
              height={s.shape.h}
              rx={3}
              {...common}
            />
          );
        })}
      </svg>
      <figcaption className="text-muted-foreground text-xs">
        {v === "front" ? labels.front : labels.back}
      </figcaption>
    </figure>
  );
  return (
    <div className={cn("flex justify-center gap-6", className)}>
      {view("front")}
      {view("back")}
    </div>
  );
}
