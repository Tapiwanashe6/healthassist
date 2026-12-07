/**
 * D69: what must be true before a staging or production server starts.
 * Returns problem codes only, never a configured value.
 *
 * DEPLOYMENT_ENV is development, test, staging or production. A production
 * build (NODE_ENV=production) without it is treated as production, so a
 * forgotten setting fails closed; local runs and CI set it explicitly.
 */
export type DeploymentEnv = "development" | "test" | "staging" | "production";

export function deploymentEnv(env: Record<string, string | undefined>): DeploymentEnv | "invalid" {
  const v = env.DEPLOYMENT_ENV;
  if (v === undefined || v === "")
    return env.NODE_ENV === "production" ? "production" : "development";
  return v === "development" || v === "test" || v === "staging" || v === "production"
    ? v
    : "invalid";
}

const isHttps = (v: string | undefined) => {
  try {
    return new URL(v ?? "").protocol === "https:";
  } catch {
    return false;
  }
};
const isLocalHost = (v: string | undefined) =>
  /^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1|host\.docker\.internal)$/i.test(v ?? "");
const long = (v: string | undefined) => (v?.length ?? 0) >= 32;

export function deploymentProblems(env: Record<string, string | undefined>): string[] {
  const kind = deploymentEnv(env);
  if (kind === "invalid") return ["deployment_env_invalid"];
  if (kind === "development" || kind === "test") return [];
  const p: string[] = [];
  if (!env.SUPABASE_SECRET_KEY) p.push("supabase_secret_key_missing");
  if (!long(env.APP_SIGNING_SECRET)) p.push("app_signing_secret_missing");
  if (!long(env.DELIVERY_WORKER_SECRET)) p.push("delivery_worker_secret_missing");
  for (const name of ["APP_SIGNING_SECRET", "DELIVERY_WORKER_SECRET"]) {
    if (env[`${name}_PREVIOUS`] && Number.isNaN(Date.parse(env[`${name}_PREVIOUS_UNTIL`] ?? ""))) {
      p.push(`${name.toLowerCase()}_previous_without_end`);
    }
  }
  if (!isHttps(env.NEXT_PUBLIC_SITE_URL)) p.push("site_url_not_https");
  if (!isHttps(env.NEXT_PUBLIC_SUPABASE_URL)) p.push("supabase_url_not_https");
  if (!env.SMTP_HOST || !env.EMAIL_FROM) p.push("email_not_configured");
  if (env.SMS_PROVIDER === "test") p.push("test_sms_provider");
  if (env.MALWARE_SCANNER !== "clamav") p.push("malware_scanner_not_clamav");
  if (env.AI_PROVIDER === "mock") p.push("mock_ai_provider");
  if (kind === "production" && isLocalHost(env.SMTP_HOST)) p.push("smtp_host_local");
  return p;
}
