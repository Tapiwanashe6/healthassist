import { deploymentEnv, deploymentProblems } from "./lib/deployment";
import { deploymentStatus } from "./lib/supabase/admin";

/**
 * D69: Node-only startup checks (see instrumentation.ts). A staging or
 * production server with a missing secret or a development-only setting
 * refuses to start, and a production server refuses a database that holds
 * the fictional development accounts (supabase/seed.sql, with its
 * development two-step secret). Only problem codes are logged.
 */
export async function checkDeployment() {
  const problems = deploymentProblems(process.env);
  if (problems.length > 0) {
    console.error(`HealthAssist will not start: ${problems.join(", ")}`);
    process.exit(1);
  }
  if (deploymentEnv(process.env) === "production") {
    const status = await deploymentStatus().catch(() => null);
    if (status?.seedAccountsPresent) {
      console.error("HealthAssist will not start: development seed accounts are in the database");
      process.exit(1);
    }
  }
}
