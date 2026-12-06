import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REGIONS, SPOTS, marksForModel, marksFromForm, marksFromRows } from "@/lib/body-regions";
import { describeNotification } from "@/lib/notifications";
import en from "../../messages/en.json";

const migration = readFileSync(
  "supabase/migrations/20261211100100_messaging_body_metrics.sql",
  "utf8",
);

/** The region lists in private.body_region_is_valid: [central, lateral]. */
function dbRegions(): [string[], string[]] {
  const fn = migration.slice(migration.indexOf("function private.body_region_is_valid"));
  const arrays = [...fn.matchAll(/array\[([^\]]+)\]/g)].slice(0, 2);
  return arrays.map((m) => [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1])) as [
    string[],
    string[],
  ];
}

describe("body regions (D48)", () => {
  it("match the database's list exactly, central and lateral", () => {
    const [central, lateral] = dbRegions();
    expect(
      REGIONS.filter((r) => !r.lateral)
        .map((r) => r.code)
        .sort(),
    ).toEqual(central.sort());
    expect(
      REGIONS.filter((r) => r.lateral)
        .map((r) => r.code)
        .sort(),
    ).toEqual(lateral.sort());
  });

  it("have a label for every region", () => {
    for (const r of REGIONS) expect(en.body.regions).toHaveProperty(r.code);
  });

  it("mirror lateral spots across the middle of the figure", () => {
    for (const r of REGIONS.filter((x) => x.lateral)) {
      const right = SPOTS.find((s) => s.key === `${r.code}:right`)!;
      const left = SPOTS.find((s) => s.key === `${r.code}:left`)!;
      const centre = (s: typeof right) =>
        s.shape.type === "ellipse" ? s.shape.cx : s.shape.x + s.shape.w / 2;
      expect(centre(right) + centre(left)).toBeCloseTo(120);
    }
    expect(SPOTS.filter((s) => s.side === null)).toHaveLength(
      REGIONS.filter((r) => !r.lateral).length,
    );
  });

  it("reads ticked places from a form and refuses unknown ones", () => {
    const form = new FormData();
    form.append("spot", "knee:left");
    form.append("kind:knee:left", "swelling");
    form.append("note:knee:left", "  since Monday  ");
    form.append("spot", "chest");
    expect(marksFromForm(form)).toEqual([
      { region: "knee", side: "left", kind: "swelling", note: "since Monday" },
      { region: "chest", side: null, kind: "pain", note: null },
    ]);

    const bad = new FormData();
    bad.append("spot", "knee");
    expect(marksFromForm(bad)).toBeNull();
    const badKind = new FormData();
    badKind.append("spot", "chest");
    badKind.append("kind:chest", "diagnosis");
    expect(marksFromForm(badKind)).toBeNull();
    const twice = new FormData();
    twice.append("spot", "chest");
    twice.append("spot", "chest");
    expect(marksFromForm(twice)).toBeNull();
  });

  it("shows a mark on both sides on each side, and describes marks for the model", () => {
    const marks = marksFromRows([{ region: "hand", side: "both", kind: "rash", note: null }]);
    expect(marks.map((m) => m.side)).toEqual(["right", "left"]);
    expect(marksForModel(marks)).toBe("- right hand: rash\n- left hand: rash");
  });
});

describe("message notifications (D46)", () => {
  const id = "00000000-0000-4000-a000-000000000001";

  it("link to the conversation in the reader's workspace", () => {
    expect(
      describeNotification("message.received", { conversation_id: id }, "patient"),
    ).toMatchObject({
      key: "message_received",
      href: `/patient/messages/${id}`,
    });
    expect(
      describeNotification("message.received", { conversation_id: id }, "doctor"),
    ).toMatchObject({
      key: "message_received_team",
      href: `/doctor/messages/${id}`,
    });
    expect(describeNotification("message.urgent", { conversation_id: id }, "doctor").href).toBe(
      `/doctor/messages/${id}`,
    );
  });

  it("never builds a link from anything but a conversation id", () => {
    const view = describeNotification(
      "message.received",
      { conversation_id: "../../admin" },
      "patient",
    );
    expect(view.href).not.toContain("admin");
  });
});
