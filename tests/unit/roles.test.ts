import { describe, expect, it } from "vitest";
import { homePathFor, rolesSchema, workspacesFor, type Roles } from "@/lib/auth/roles";

const base: Roles = {
  user_id: "00000000-0000-4000-a000-000000000001",
  is_platform_admin: false,
  patient_id: null,
  admin_hospitals: [],
  doctor_hospitals: [],
  licence_verifier_jurisdictions: [],
};
const hospital = { id: "00000000-0000-4000-b000-000000000001", name: "Demo", status: "active" };

describe("role routing", () => {
  it("sends users without any role to onboarding", () => {
    expect(workspacesFor(base)).toEqual([]);
    expect(homePathFor(base)).toBe("/onboarding");
  });

  it("routes each single role to its workspace", () => {
    expect(homePathFor({ ...base, patient_id: hospital.id })).toBe("/patient");
    expect(
      homePathFor({ ...base, doctor_hospitals: [{ ...hospital, clinical_access: false }] }),
    ).toBe("/doctor");
    expect(homePathFor({ ...base, admin_hospitals: [hospital] })).toBe("/admin");
    expect(homePathFor({ ...base, is_platform_admin: true })).toBe("/admin");
    expect(homePathFor({ ...base, licence_verifier_jurisdictions: ["RW"] })).toBe("/verification");
  });

  it("treats a missing verifier list as no verifier role", () => {
    const legacy: Partial<Roles> = { ...base };
    delete legacy.licence_verifier_jurisdictions;
    expect(rolesSchema.parse(legacy).licence_verifier_jurisdictions).toEqual([]);
  });

  it("lists every workspace for a user with several roles", () => {
    const roles = {
      ...base,
      patient_id: hospital.id,
      doctor_hospitals: [{ ...hospital, clinical_access: true }],
    };
    expect(workspacesFor(roles)).toEqual(["doctor", "patient"]);
  });

  it("rejects malformed role payloads", () => {
    expect(() => rolesSchema.parse({ ...base, user_id: "not-a-uuid" })).toThrow();
  });
});
