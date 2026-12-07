// Phase 9 (D58), local development: stores the delivery worker's address and
// secret in Supabase Vault so pg_cron runs the worker every minute.
// Reads .env.local; prints nothing secret. Production: call
// configure_delivery_worker() as the service role with the production URL.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const url = process.argv[2] ?? "http://host.docker.internal:3100/api/internal/deliveries/run";
if (!env.DELIVERY_WORKER_SECRET || env.DELIVERY_WORKER_SECRET.length < 32) {
  console.error("DELIVERY_WORKER_SECRET (32+ characters) is missing from .env.local");
  process.exit(1);
}
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
});
const { error } = await admin.rpc("configure_delivery_worker", {
  p_url: url,
  p_secret: env.DELIVERY_WORKER_SECRET,
});
if (error) {
  console.error(`Could not configure the worker: ${error.message}`);
  process.exit(1);
}
console.log(`Delivery worker configured: ${url}`);
