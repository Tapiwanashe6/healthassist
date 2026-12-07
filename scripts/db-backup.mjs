// Phase 11 (D69): `pnpm db:backup` writes a custom-format dump to
// backups/healthassist-<time>.dump (gitignored). Uses DATABASE_URL with local
// pg_dump when set, otherwise the local Supabase container. See
// docs/OPERATIONS.md §5.
import { createWriteStream, mkdirSync, statSync } from "node:fs";
import { finished } from "node:stream/promises";
import { pg } from "./db-tools.mjs";

mkdirSync("backups", { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = `backups/healthassist-${stamp}.dump`;
const out = createWriteStream(file, { mode: 0o600 });

try {
  await pg("pg_dump", ["--format=custom"], {
    url: process.env.DATABASE_URL,
    stdout: out,
  });
  out.end();
  await finished(out);
} catch (e) {
  console.error(`Backup failed: ${e.message}`);
  if (e.stderr) console.error(e.stderr.split("\n").slice(0, 5).join("\n"));
  process.exit(1);
}
const size = statSync(file).size;
console.log(`Backup written: ${file} (${(size / 1024).toFixed(0)} KiB)`);
console.log(`Check it: pnpm db:restore-check ${file}`);
