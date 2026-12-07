import { readdirSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deploymentEnv, deploymentProblems } from "@/lib/deployment";
import { SCHEMA_VERSION } from "@/lib/schema-version";
import { MAX_OVERLAP_MS, secretsFor, withAnySecret } from "@/lib/security/rotation";
import { renderOperatorReport } from "@/server/notifications/report-render";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({}));

/** Fictional, test-only values. */
const A = "a".repeat(32) + "-test-only-secret-one";
const B = "b".repeat(32) + "-test-only-secret-two";
const NOW = Date.parse("2026-12-07T12:00:00Z");
const day = 24 * 60 * 60 * 1000;

describe("secret rotation (D67)", () => {
  it("uses only the current secret by default", () => {
    expect(secretsFor({ S: A }, "S", NOW)).toEqual([A]);
    expect(secretsFor({ S: "short" }, "S", NOW)).toEqual([]);
  });

  it("accepts the previous secret until its stated end", () => {
    const env = { S: B, S_PREVIOUS: A, S_PREVIOUS_UNTIL: new Date(NOW + day).toISOString() };
    expect(secretsFor(env, "S", NOW)).toEqual([B, A]);
    expect(secretsFor(env, "S", NOW + 2 * day)).toEqual([B]);
  });

  it("ignores a previous secret without an end, with too long an overlap, or equal to the current", () => {
    expect(secretsFor({ S: B, S_PREVIOUS: A }, "S", NOW)).toEqual([B]);
    expect(
      secretsFor(
        {
          S: B,
          S_PREVIOUS: A,
          S_PREVIOUS_UNTIL: new Date(NOW + MAX_OVERLAP_MS + day).toISOString(),
        },
        "S",
        NOW,
      ),
    ).toEqual([B]);
    expect(
      secretsFor(
        { S: B, S_PREVIOUS: B, S_PREVIOUS_UNTIL: new Date(NOW + day).toISOString() },
        "S",
        NOW,
      ),
    ).toEqual([B]);
  });

  it("tries each secret in turn", async () => {
    expect(await withAnySecret([B, A], async (s) => (s === A ? "ok" : null))).toBe("ok");
    expect(await withAnySecret([B], async (s) => (s === A ? "ok" : null))).toBeNull();
  });
});

describe("FHIR access tokens across a rotation (D67)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3100");
  });
  const client = "00000000-0000-4000-9000-000000000001";

  it("a token signed before the rotation works during the overlap, then not", async () => {
    vi.stubEnv("APP_SIGNING_SECRET", A);
    const { issueAccessToken, verifyAccessToken } = await import("@/server/fhir/auth");
    const token = await issueAccessToken(client, ["Patient"]);
    expect(await verifyAccessToken(`Bearer ${token}`)).toEqual({
      clientId: client,
      types: ["Patient"],
    });

    vi.stubEnv("APP_SIGNING_SECRET", B);
    vi.stubEnv("APP_SIGNING_SECRET_PREVIOUS", A);
    vi.stubEnv("APP_SIGNING_SECRET_PREVIOUS_UNTIL", new Date(Date.now() + day).toISOString());
    expect((await verifyAccessToken(`Bearer ${token}`))?.clientId).toBe(client);
    const fresh = await issueAccessToken(client, ["Patient"]);
    expect((await verifyAccessToken(`Bearer ${fresh}`))?.clientId).toBe(client);

    vi.stubEnv("APP_SIGNING_SECRET_PREVIOUS_UNTIL", new Date(Date.now() - day).toISOString());
    expect(await verifyAccessToken(`Bearer ${token}`)).toBeNull();
    expect((await verifyAccessToken(`Bearer ${fresh}`))?.clientId).toBe(client);
  });
});

describe("deployment checks (D69)", () => {
  const prod = {
    DEPLOYMENT_ENV: "production",
    NODE_ENV: "production",
    SUPABASE_SECRET_KEY: "sb_secret_test_only",
    APP_SIGNING_SECRET: A,
    DELIVERY_WORKER_SECRET: B,
    NEXT_PUBLIC_SITE_URL: "https://healthassist.example",
    NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.example",
    SMTP_HOST: "smtp.healthassist.example",
    EMAIL_FROM: "HealthAssist <no-reply@healthassist.example>",
    MALWARE_SCANNER: "clamav",
    SMS_PROVIDER: "africastalking",
  };

  it("development and test deployments are not checked", () => {
    expect(deploymentProblems({ DEPLOYMENT_ENV: "test", NODE_ENV: "production" })).toEqual([]);
    expect(deploymentProblems({ NODE_ENV: "development" })).toEqual([]);
  });

  it("a production build without DEPLOYMENT_ENV counts as production", () => {
    expect(deploymentEnv({ NODE_ENV: "production" })).toBe("production");
    expect(deploymentProblems({ NODE_ENV: "production" })).toContain("app_signing_secret_missing");
    expect(deploymentProblems({ DEPLOYMENT_ENV: "prod" })).toEqual(["deployment_env_invalid"]);
  });

  it("a complete production configuration passes", () => {
    expect(deploymentProblems(prod)).toEqual([]);
  });

  it("refuses development-only settings and missing secrets, naming codes only", () => {
    const problems = deploymentProblems({
      ...prod,
      SMS_PROVIDER: "test",
      MALWARE_SCANNER: "test",
      AI_PROVIDER: "mock",
      NEXT_PUBLIC_SITE_URL: "http://localhost:3100",
      SMTP_HOST: "127.0.0.1",
      DELIVERY_WORKER_SECRET: "",
      APP_SIGNING_SECRET_PREVIOUS: B,
    });
    expect(problems).toEqual([
      "delivery_worker_secret_missing",
      "app_signing_secret_previous_without_end",
      "site_url_not_https",
      "test_sms_provider",
      "malware_scanner_not_clamav",
      "mock_ai_provider",
      "smtp_host_local",
    ]);
    expect(problems.join(" ")).not.toContain(A);
  });

  it("the build expects the newest migration", () => {
    const newest = readdirSync("supabase/migrations").sort().at(-1)!;
    expect(newest.split("_")[0]).toBe(SCHEMA_VERSION);
  });
});

describe("operator reports (D68)", () => {
  it("an anchor carries the entry number and hash", () => {
    const m = renderOperatorReport({
      kind: "audit_anchor",
      body: { chain_seq: 42, row_hash: "f".repeat(64), anchored_at: "2026-12-07T02:05:00Z" },
    });
    expect(m.subject).toBe("HealthAssist audit anchor 42");
    expect(m.text).toContain(`Entry hash (SHA-256): ${"f".repeat(64)}`);
    expect(
      renderOperatorReport({ kind: "audit_anchor", body: { row_hash: "<script>" } }).text,
    ).toContain("(invalid)");
  });

  it("the weekly report prints listed counts only, never other content", () => {
    const m = renderOperatorReport({
      kind: "weekly",
      body: {
        emergency_accesses: 3,
        fhir_patients: 12,
        security_alerts: { fhir_volume: 1, "Alice <b>": 9 },
        full_name: "Alice Uwimana",
        record_number: "HA-AXR7K2M9",
        data_requests_open: "Esther",
      },
    });
    expect(m.text).toContain("Emergency accesses opened: 3");
    expect(m.text).toContain("Patients whose records hospital systems read: 12");
    expect(m.text).toContain("  fhir_volume: 1");
    expect(m.text).toContain("Data-protection requests open: 0");
    for (const s of ["Alice", "HA-", "Esther", "<b>"]) expect(m.text).not.toContain(s);
    expect(m.html).not.toContain("<b>");
  });
});
