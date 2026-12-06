import { describe, expect, it } from "vitest";
import { describeNotification } from "@/lib/notifications";
import { buildCsp, newNonce } from "@/lib/security/csp";

describe("buildCsp (D45)", () => {
  const policy = (dev = false, url = "https://abc.supabase.co") =>
    Object.fromEntries(
      buildCsp({ nonce: "n0nce", supabaseUrl: url, dev })
        .split("; ")
        .map((d) => {
          const [name, ...values] = d.split(" ");
          return [name, values];
        }),
    );

  it("runs scripts only with the request nonce, never inline or eval in production", () => {
    const p = policy();
    expect(p["script-src"]).toEqual(["'self'", "'nonce-n0nce'", "'strict-dynamic'"]);
    expect(p["script-src"]).not.toContain("'unsafe-inline'");
    expect(p["script-src"]).not.toContain("'unsafe-eval'");
    expect(policy(true)["script-src"]).toContain("'unsafe-eval'");
  });

  it("connects only to this site and our Supabase project, and allows no frames", () => {
    const p = policy();
    expect(p["connect-src"]).toEqual([
      "'self'",
      "https://abc.supabase.co",
      "wss://abc.supabase.co",
    ]);
    expect(p["frame-src"]).toEqual(["'none'"]);
    expect(p["frame-ancestors"]).toEqual(["'none'"]);
    expect(p["object-src"]).toEqual(["'none'"]);
    expect(p["form-action"]).toEqual(["'self'"]);
    expect(p["upgrade-insecure-requests"]).toEqual([]);
  });

  it("does not upgrade requests to a local http Supabase", () => {
    const p = policy(false, "http://127.0.0.1:54321");
    expect(p["connect-src"]).toEqual(["'self'", "http://127.0.0.1:54321", "ws://127.0.0.1:54321"]);
    expect(p).not.toHaveProperty("upgrade-insecure-requests");
  });

  it("makes a fresh 128-bit nonce each time", () => {
    const a = newNonce();
    expect(atob(a)).toHaveLength(16);
    expect(newNonce()).not.toBe(a);
  });
});

describe("describeNotification (D42)", () => {
  const id = "00000000-0000-4000-a000-000000000001";

  it("links each type to the right page in the workspace", () => {
    expect(
      describeNotification(
        "appointment.scheduled",
        { status: "scheduled", hospital_name: "Inzira" },
        "patient",
      ),
    ).toMatchObject({
      key: "appointmentAt",
      href: "/patient/appointments",
      hospital: "Inzira",
      status: "scheduled",
    });
    expect(describeNotification("appointment.requested", {}, "doctor").href).toBe(
      "/doctor/appointments",
    );
    expect(
      describeNotification("access.emergency_opened", { hospital_name: "Bwiza" }, "patient"),
    ).toMatchObject({ key: "emergency_opened", href: "/patient/sharing" });
    expect(describeNotification("emergency.review_needed", {}, "admin").href).toBe(
      "/admin/emergency",
    );
    expect(
      describeNotification("access.emergency_reviewed", { outcome: "justified" }, "doctor").href,
    ).toBe("/doctor/emergency");
    expect(
      describeNotification("data_request.received", { kind: "correction" }, "doctor").href,
    ).toBe("/doctor/requests");
    expect(describeNotification("data_request.received", { kind: "erasure" }, "admin").href).toBe(
      "/admin/data-requests",
    );
    expect(
      describeNotification("pre_consultation.shared", { pre_consultation_id: id }, "doctor").href,
    ).toBe(`/doctor/pre-consultations/${id}`);
  });

  it("never builds a link from untrusted payload text", () => {
    expect(
      describeNotification(
        "pre_consultation.shared",
        { pre_consultation_id: "../../evil" },
        "doctor",
      ).href,
    ).toBe("/doctor/appointments");
    expect(
      describeNotification("access.emergency_reviewed", { outcome: "<b>x</b>" }, "patient").outcome,
    ).toBe(undefined);
    expect(describeNotification("unknown.type", { href: "https://evil.example" }, "admin")).toEqual(
      {
        key: "other",
        href: "/admin",
      },
    );
    expect(describeNotification("encounter.signed", null, "patient").href).toBe("/patient/record");
  });
});
