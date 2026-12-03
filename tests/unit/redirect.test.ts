import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/auth/redirect";

describe("safeNextPath", () => {
  it("keeps same-origin relative paths", () => {
    expect(safeNextPath("/patient/sharing")).toBe("/patient/sharing");
    expect(safeNextPath("/doctor?tab=today#x")).toBe("/doctor?tab=today#x");
  });

  it.each<{ input: unknown; reason: string }>([
    { input: "https://evil.example", reason: "absolute URL" },
    { input: "//evil.example", reason: "protocol-relative URL" },
    { input: "/\\evil.example", reason: "backslash trick" },
    { input: "javascript:alert(1)", reason: "javascript scheme" },
    { input: "patient", reason: "relative without slash" },
    { input: "/\u0000x", reason: "control characters" },
    { input: "", reason: "empty" },
    { input: null, reason: "null" },
    { input: 42, reason: "non-string" },
  ])("rejects $reason", ({ input }) => {
    expect(safeNextPath(input)).toBe("/dashboard");
  });

  it("uses the provided fallback", () => {
    expect(safeNextPath("//x", "/login")).toBe("/login");
  });
});
