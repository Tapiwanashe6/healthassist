// Phase 11 (D69): shared helpers for the backup and restore-check scripts.
// Runs pg_dump, pg_restore and psql either with local tools against a
// connection string, or inside the local Supabase database container.
// Never prints connection strings or data.
import { spawn } from "node:child_process";

export const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_healthassist-ai";
// The local stack's superuser ("postgres" cannot restore Supabase-owned objects).
const CONTAINER_USER = "supabase_admin";

/**
 * Runs a Postgres client tool. With `url`, uses local tools against that
 * connection string; otherwise runs inside the container against database
 * `db`. Resolves with stdout as text (unless `stdout` is a stream) and
 * rejects with the exit code and the tool's error output.
 */
export function pg(tool, args, { url, db = "postgres", stdin, stdout } = {}) {
  const [cmd, full] = url
    ? [tool, [...args, tool === "psql" ? url : `--dbname=${url}`]]
    : [
        "docker",
        [
          "exec",
          ...(stdin ? ["-i"] : []),
          CONTAINER,
          tool,
          "-U",
          CONTAINER_USER,
          ...args,
          "-d",
          db,
        ],
      ];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, full, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    if (stdout) child.stdout.pipe(stdout);
    else child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => reject(new Error(`${tool} could not start: ${e.code ?? e.message}`)));
    child.on("close", (code) => {
      if (code === 0) return resolve({ out, err });
      const e = new Error(`${tool} exited with code ${code}`);
      e.stderr = err;
      reject(e);
    });
    if (stdin) stdin.pipe(child.stdin);
    else child.stdin.end();
  });
}

/** Replaces the database name in a connection string. */
export function withDatabase(url, name) {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}
