# HealthAssist AI — Operations runbook

For the people who deploy and run HealthAssist. Architecture and decisions live in [ARCHITECTURE.md](ARCHITECTURE.md); open security items in [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

> **Status:** written for Phase 11 (D66–D70) against a development stack. Nothing here has been rehearsed in a real production environment yet. Items marked **(counsel)** need confirmation by legal counsel before launch.

## 1. Environments

`DEPLOYMENT_ENV` is `development`, `test`, `staging` or `production`. A production build (`NODE_ENV=production`) without it counts as production, so a forgotten setting fails closed.

| Setting                                                               | development / test | staging and production                                |
| --------------------------------------------------------------------- | ------------------ | ----------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`                    | any                | `https://` only                                       |
| `SUPABASE_SECRET_KEY`, `APP_SIGNING_SECRET`, `DELIVERY_WORKER_SECRET` | as needed          | required (signing and worker secrets: 32+ characters) |
| `MALWARE_SCANNER`                                                     | `test` allowed     | `clamav`                                              |
| `SMS_PROVIDER`                                                        | `test` allowed     | not `test`                                            |
| `AI_PROVIDER`                                                         | `mock` allowed     | not `mock`                                            |
| `SMTP_HOST`, `EMAIL_FROM`                                             | Mailpit            | required; production refuses a local SMTP host        |
| `DPO_EMAIL`                                                           | optional           | set it (audit anchors and the weekly report go there) |

A staging or production server that breaks a rule **does not start**. It logs only the problem codes, for example `HealthAssist will not start: test_sms_provider, site_url_not_https`. Production also refuses to start on a database that holds the fictional development accounts from `supabase/seed.sql`, because their two-step secret is public. Never run the seed against a real database.

## 2. Deploying

1. Back up the database (§5).
2. Apply migrations: `supabase db push` (or the platform's migration step). Migrations only add to the schema; there are no down-migrations.
3. Deploy the app with the same commit.
4. Check `GET /api/health`. It returns `200 {"status":"ok"}` when the database is reachable, at the version this build expects, and (in production) free of development accounts. It returns `503 {"status":"not_ready"}` otherwise. It never shows versions or settings. Point the platform's readiness probe at it.
5. After the first deploy, or after changing the worker's address or secret, run `configure_delivery_worker(url, secret)` as the service role. `pnpm deliveries:configure` does this locally. It stores both in Vault for pg_cron.

## 3. Scheduled jobs (pg_cron)

| Job                             | When              | What                                                         |
| ------------------------------- | ----------------- | ------------------------------------------------------------ |
| `healthassist-deliveries`       | every minute      | calls the worker route when email, texts or reports wait     |
| `healthassist-security-alerts`  | every 15 minutes  | scheduled security alerts; prunes the rate limiter           |
| `healthassist-audit-anchor`     | daily 02:05 UTC   | records the audit chain's head and emails it (D68)           |
| `healthassist-weekly-report`    | Mondays 06:00 UTC | weekly counts to the data protection officer (D68)           |
| `healthassist-deliveries-prune` | daily             | deletes sent, failed and skipped delivery rows after 90 days |
| `record-licence-expiries`       | daily             | records licences that expired                                |

## 4. Rotating secrets (D67)

Signatures are always made with the current secret. During the overlap, the previous secret is also accepted for checking signatures, until its stated end date.

### `APP_SIGNING_SECRET`

This secret signs the idle-timeout cookie, unsubscribe links and FHIR access tokens, and keys the rate-limiter hashes.

1. Generate a new value: `openssl rand -hex 32`.
2. Set `APP_SIGNING_SECRET_PREVIOUS` to the old value, and `APP_SIGNING_SECRET_PREVIOUS_UNTIL` to an ISO date at most 30 days ahead. Fourteen days covers unsubscribe links in recent emails.
3. Set `APP_SIGNING_SECRET` to the new value and deploy.
4. After the end date, remove both `_PREVIOUS` settings and deploy.

Rate-limit counters restart, because they are keyed by this secret. Links in emails older than the overlap stop working; the page then offers the notification settings instead.

### `DELIVERY_WORKER_SECRET`

1. Set `DELIVERY_WORKER_SECRET_PREVIOUS` (the old value) and `_PREVIOUS_UNTIL` (for example, one day ahead). Set the new value and deploy.
2. Run `configure_delivery_worker(url, new_secret)` so pg_cron uses the new value.
3. Remove the `_PREVIOUS` settings after the end date.

### Other keys

- **Supabase keys:** rotate in the Supabase dashboard, update `SUPABASE_SECRET_KEY` and the publishable key, then deploy.
- **A hospital system's key (FHIR):** the hospital admin registers a new client with the new key set, a platform admin approves it, and the old client is revoked. A key set can hold up to five keys, so a system can also publish its new key before it switches.
- **SMTP and SMS credentials:** replace them at the provider, update the settings, and deploy.

## 5. Backups and restore checks

- **Backups:** use the platform's daily backups with point-in-time recovery, plus `pnpm db:backup` before every deploy. It writes `backups/healthassist-<time>.dump` (gitignored) using `pg_dump`. It uses `DATABASE_URL` when set, otherwise the local Supabase container. Keep backups encrypted, in another region, for the retention period set by counsel **(counsel)**.
- **Restore check:** `pnpm db:restore-check <file>` restores a dump into a scratch database and checks it. It checks that the audit chain and anchors verify and that the posture check is empty, then deletes the scratch database. It restores into the server named by `RESTORE_SERVER_URL` (a superuser connection to a non-production server), or into the local Supabase container when unset. It never uses `DATABASE_URL`, so it cannot write to the database the backup came from. On Supabase, pg_cron objects cannot be restored into a second database; the check expects those errors and fails on any other. Run it at least monthly and after every restore, and record the result.
- **Restoring for real:** restore into a new database, run the restore check, and run the readiness checks in §2. Only then switch the app over. Restored data may predate later consents or revocations. Review consents changed after the backup time before reopening access.

## 6. Audit log integrity (D54, D68)

Every audit entry is linked to the one before it by a SHA-256 hash. Every day, the newest hash is stored as an anchor and emailed to `DPO_EMAIL`, so a copy exists outside HealthAssist's control. On Security, the audit chain check walks the chain and compares every anchor. A platform admin can send an anchor and the weekly report at any time ("Send the weekly report now", up to ten times an hour).

**If the chain is broken or an anchor does not match:** treat it as a security incident (§8). Do not repair the log. Keep the database and its backups as they are, and compare the emailed anchors with backups to find when the change happened.

## 7. Weekly report

On Mondays the data protection officer receives counts for the past week:

- emergency accesses: opened, found unjustified, and still unreviewed;
- data requests: open and overdue;
- security alerts by kind, and how many are unacknowledged;
- hospital systems connected, their requests, and the number of patients they read;
- failed messages;
- the last audit anchor.

The report contains no names, record numbers, hospital names or clinical details. Follow up in the app.

## 8. Incident response

1. **Contain.** Revoke the affected access: suspend a membership or hospital, revoke a FHIR client, or rotate a secret (§4). If needed, take the app offline by failing the readiness check or using the platform's maintenance mode.
2. **Preserve.** Keep the audit log, the emailed anchors, the application logs and the backups. Do not delete or "fix" anything.
3. **Assess.** Use the audit log and the security alerts to find which records, patients and hospitals were affected.
4. **Notify.** Notify the supervisory authority and affected people under Law 058/2021 on the protection of personal data and privacy, within the time limits counsel confirms **(counsel)**. Tell the affected hospitals.
5. **Review.** Record the cause and the fix, and update SECURITY_REVIEW.md.

## 9. Per-address limits (D70)

The FHIR token endpoint takes 120 requests a minute per address. The unsubscribe endpoint takes 30. Refused calls to the worker route are limited to 20 a minute. Addresses are stored only as keyed hashes. The address is the first `x-forwarded-for` entry, so run HealthAssist behind a proxy that sets it. Add edge rate limiting at the hosting provider as well (SECURITY_REVIEW O7).
