import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import { errorKey } from "@/lib/errors";

const root = join(__dirname, "../..");
const errors = (en as { errors: Record<string, string> }).errors;

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name), ext) : ext.test(e.name) ? [join(dir, e.name)] : [],
  );
}

describe("errorKey", () => {
  it("maps known database messages to translation keys", () => {
    expect(errorKey({ message: "already_registered", code: "22023" })).toBe(
      "errors.already_registered",
    );
  });

  it("never passes raw database text through", () => {
    expect(errorKey({ message: 'relation "x" does not exist', code: "42P01" })).toBe(
      "errors.generic",
    );
    expect(errorKey({ message: "duplicate key value", code: "23505" })).toBe("errors.duplicate");
    expect(errorKey({ message: "permission denied", code: "42501" })).toBe("errors.forbidden");
    expect(errorKey(null)).toBe("errors.generic");
  });

  it("has an English message for every error key the app can return", () => {
    const used = new Set<string>(["generic", "duplicate", "forbidden"]);
    for (const file of files(join(root, "src"), /\.tsx?$/)) {
      for (const m of readFileSync(file, "utf8").matchAll(/["'`]errors\.([a-z][a-z_]*)["'`]/g))
        used.add(m[1]);
    }
    // Every snake_case message our SQL functions raise must be mapped and translated.
    const raised = new Set<string>();
    for (const file of files(join(root, "supabase/migrations"), /\.sql$/)) {
      for (const m of readFileSync(file, "utf8").matchAll(/raise exception '([a-z_]+)'/g))
        raised.add(m[1]);
    }
    const missing = [...used, ...raised].filter((k) => !(k in errors));
    expect(missing).toEqual([]);
    const unmapped = [...raised].filter((k) => errorKey({ message: k }) === "errors.generic");
    expect(unmapped).toEqual([]);
  });
});
