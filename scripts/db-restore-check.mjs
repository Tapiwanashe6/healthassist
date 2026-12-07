// Phase 11 (D69): `pnpm db:restore-check <file>` restores a dump made by
// `pnpm db:backup` into a new scratch database, then checks that
//   1. the audit chain and its anchors verify (verify_audit_chain), and
//   2. the security posture check finds no problems,
// and deletes the scratch database. Prints counts and results only.
//
// Server: RESTORE_SERVER_URL (a superuser connection to a non-production
// server; local pg_restore and psql) when set, otherwise the local Supabase
// container. It never uses DATABASE_URL, so it cannot touch the database the
// backup came from. See docs/OPERATIONS.md §5.
import { createReadStream, existsSync } from "node:fs";
import { pg, withDatabase } from "./db-tools.mjs";

const file = process.argv[2];
if (!file || !existsSync(file)) {
  console.error("Usage: pnpm db:restore-check <backup .dump file>");
  process.exit(1);
}
const server = process.env.RESTORE_SERVER_URL;
const scratch = `restore_check_${Date.now()}`;
const on = (name) => (server ? { url: withDatabase(server, name) } : { db: name });
const sql = (name, query) =>
  pg("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", query], on(name));

// The posture check runs as the superuser; the chain check as a platform
// admin of the restored data. Both run in a transaction that is rolled back.
const CHECK = `
begin;
create temporary table restore_posture on commit drop as
  select count(*) as n from private.security_posture_problems();
grant select on restore_posture to authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub', (select id from public.profiles where is_platform_admin order by created_at limit 1),
  'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;
select json_build_object(
  'chain', (select row_to_json(v) from public.verify_audit_chain() v),
  'posture', (select n from restore_posture));
rollback;`;

let ok = false;
try {
  await sql("postgres", `create database ${scratch}`);
  try {
    // Owners and grants are restored too: the posture check depends on them.
    await pg("pg_restore", [], {
      ...on(scratch),
      stdin: createReadStream(file),
    });
  } catch (e) {
    // pg_cron runs in one database only, so its objects cannot be restored
    // into a scratch database. Any other restore error fails the check.
    const errors = (e.stderr ?? "").split("\n").filter((l) => l.startsWith("pg_restore: error:"));
    const other = errors.filter(
      (l) =>
        !/schema "cron" does not exist|relation "cron\.\w+" does not exist|extension "pg_cron" does not exist|can only create extension in database postgres/.test(
          l,
        ),
    );
    console.log(`pg_restore: ${errors.length - other.length} expected error(s) (pg_cron).`);
    if (other.length > 0) {
      throw Object.assign(new Error(`pg_restore reported ${other.length} other error(s)`), {
        stderr: other.join("\n"),
      });
    }
  }
  const { out } = await sql(scratch, CHECK);
  const line = out.split("\n").find((l) => l.startsWith(`{"chain"`));
  if (!line) throw new Error("the check returned nothing (no platform admin in the backup?)");
  const { chain, posture } = JSON.parse(line);
  console.log(`Audit entries checked: ${chain.rows_checked}`);
  console.log(
    `Audit chain: ${chain.first_broken_seq === null ? "intact" : `broken at entry ${chain.first_broken_seq}`}`,
  );
  console.log(`Anchors checked: ${chain.anchors_checked}`);
  console.log(
    `Anchors: ${chain.first_anchor_mismatch === null ? "all match" : `mismatch at entry ${chain.first_anchor_mismatch}`}`,
  );
  console.log(`Security posture problems: ${posture}`);
  ok = chain.first_broken_seq === null && chain.first_anchor_mismatch === null && posture === 0;
} catch (e) {
  console.error(`Restore check failed: ${e.message}`);
  if (e.stderr) console.error(e.stderr.split("\n").slice(0, 5).join("\n"));
} finally {
  await sql("postgres", `drop database if exists ${scratch} with (force)`).catch(() =>
    console.error(`Could not delete the scratch database ${scratch}; delete it by hand.`),
  );
}
console.log(ok ? "Restore check passed." : "Restore check FAILED.");
process.exit(ok ? 0 : 1);
