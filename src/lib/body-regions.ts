/**
 * D48: our own body-region list (mirrors private.body_region_is_valid).
 * Lateral regions are marked per side; central ones have no side. Shapes are
 * simple original artwork on a 120 × 250 grid per view. On the front view the
 * patient's right side is on the viewer's left, as when facing someone; on the
 * back view their right is on the viewer's right.
 */

export const MARK_KINDS = ["pain", "swelling", "rash", "injury", "other"] as const;
export type MarkKind = (typeof MARK_KINDS)[number];
export type Side = "left" | "right";
export type View = "front" | "back";

type Shape =
  | { type: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { type: "rect"; x: number; y: number; w: number; h: number };

type Region = {
  code: string;
  view: View;
  lateral: boolean;
  /** For lateral regions: the shape of the patient's RIGHT side; the left is mirrored. */
  shape: Shape;
};

const e = (cx: number, cy: number, rx: number, ry = rx): Shape => ({
  type: "ellipse",
  cx,
  cy,
  rx,
  ry,
});
const r = (x: number, y: number, w: number, h: number): Shape => ({ type: "rect", x, y, w, h });

// Front: the patient's right is on the viewer's left (x < 60).
export const REGIONS: Region[] = [
  { code: "head", view: "front", lateral: false, shape: e(60, 14, 15, 9) },
  { code: "face", view: "front", lateral: false, shape: e(60, 31, 13, 12) },
  { code: "eye", view: "front", lateral: true, shape: e(55, 28, 3) },
  { code: "ear", view: "front", lateral: true, shape: e(45, 30, 3, 6) },
  { code: "neck", view: "front", lateral: false, shape: r(52, 43, 16, 11) },
  { code: "shoulder", view: "front", lateral: true, shape: e(37, 62, 9, 7) },
  { code: "chest", view: "front", lateral: false, shape: r(44, 55, 32, 29) },
  { code: "upper_abdomen", view: "front", lateral: false, shape: r(44, 84, 32, 20) },
  { code: "lower_abdomen", view: "front", lateral: false, shape: r(44, 104, 32, 17) },
  { code: "groin", view: "front", lateral: false, shape: r(49, 121, 22, 12) },
  { code: "upper_arm", view: "front", lateral: true, shape: r(26, 69, 10, 29) },
  { code: "elbow", view: "front", lateral: true, shape: e(31, 103, 6) },
  { code: "forearm", view: "front", lateral: true, shape: r(25, 109, 10, 27) },
  { code: "hand", view: "front", lateral: true, shape: e(30, 145, 7, 9) },
  { code: "hip", view: "front", lateral: true, shape: e(41, 122, 6, 8) },
  { code: "thigh", view: "front", lateral: true, shape: r(44, 134, 14, 41) },
  { code: "knee", view: "front", lateral: true, shape: e(51, 181, 7) },
  { code: "lower_leg", view: "front", lateral: true, shape: r(45, 189, 12, 39) },
  { code: "foot", view: "front", lateral: true, shape: e(51, 235, 9, 5) },
  { code: "back_of_head", view: "back", lateral: false, shape: e(60, 24, 15, 19) },
  { code: "back_of_neck", view: "back", lateral: false, shape: r(52, 43, 16, 11) },
  { code: "upper_back", view: "back", lateral: false, shape: r(40, 55, 40, 35) },
  { code: "lower_back", view: "back", lateral: false, shape: r(42, 90, 36, 30) },
  { code: "buttocks", view: "back", lateral: false, shape: r(43, 120, 34, 17) },
  // Back: the patient's right is on the viewer's right, so these are drawn at x > 60.
  { code: "back_of_thigh", view: "back", lateral: true, shape: r(62, 138, 14, 40) },
  { code: "calf", view: "back", lateral: true, shape: r(63, 186, 12, 40) },
  { code: "heel", view: "back", lateral: true, shape: e(69, 233, 7, 5) },
];

/** A place the patient can tick: a region, and a side for lateral regions. */
export type Spot = { key: string; region: string; side: Side | null; view: View; shape: Shape };

function mirror(shape: Shape): Shape {
  return shape.type === "ellipse"
    ? { ...shape, cx: 120 - shape.cx }
    : { ...shape, x: 120 - shape.x - shape.w };
}

export const SPOTS: Spot[] = REGIONS.flatMap((reg): Spot[] =>
  reg.lateral
    ? (["right", "left"] as const).map((side) => ({
        key: `${reg.code}:${side}`,
        region: reg.code,
        side,
        view: reg.view,
        shape: side === "right" ? reg.shape : mirror(reg.shape),
      }))
    : [{ key: reg.code, region: reg.code, side: null, view: reg.view, shape: reg.shape }],
);

export type BodyMark = { region: string; side: Side | null; kind: MarkKind; note?: string | null };

const SPOT_KEYS = new Set(SPOTS.map((s) => s.key));
export const spotKey = (m: { region: string; side: string | null }) =>
  m.side ? `${m.region}:${m.side}` : m.region;

/**
 * Reads marks from a form: one checkbox `spot` per ticked place, with
 * `kind:<spot>` and `note:<spot>` beside it. Unknown places are refused.
 */
export function marksFromForm(formData: FormData): BodyMark[] | null {
  const spots = formData.getAll("spot").map(String);
  if (spots.length > 30 || new Set(spots).size !== spots.length) return null;
  const marks: BodyMark[] = [];
  for (const key of spots) {
    if (!SPOT_KEYS.has(key)) return null;
    const [region, side] = key.split(":");
    const kind = String(formData.get(`kind:${key}`) ?? "pain");
    if (!(MARK_KINDS as readonly string[]).includes(kind)) return null;
    const note = String(formData.get(`note:${key}`) ?? "")
      .trim()
      .slice(0, 200);
    marks.push({
      region,
      side: (side as Side | undefined) ?? null,
      kind: kind as MarkKind,
      note: note || null,
    });
  }
  return marks;
}

/** One line per mark for the AI's context, in plain English (D48: context only). */
export function marksForModel(marks: BodyMark[]): string {
  return marks
    .map((m) => {
      const place = `${m.side ? `${m.side} ` : ""}${m.region.replaceAll("_", " ")}`;
      return `- ${place}: ${m.kind}${m.note ? ` ("${m.note}")` : ""}`;
    })
    .join("\n");
}

/** Rows from `body_marks` as marks; a mark on "both" sides shows on each side. */
export function marksFromRows(
  rows: {
    region: string;
    side: "left" | "right" | "both" | null;
    kind: MarkKind;
    note: string | null;
  }[],
): BodyMark[] {
  return rows.flatMap((r) =>
    r.side === "both"
      ? (["right", "left"] as const).map((side) => ({ ...r, side }))
      : [{ ...r, side: r.side }],
  );
}
