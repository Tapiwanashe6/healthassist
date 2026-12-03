# HealthAssist AI — Progress

The running record of what is built, verified and outstanding. Architecture and decisions live in [ARCHITECTURE.md](ARCHITECTURE.md).

## Phase 1 · Foundation — complete (2026-12-03, commit `2a84f15`)

### Built

| Area             | What exists                                                                                                                                                                                                           | Where                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Database         | 17 tables (jurisdictions, identity, hospitals, memberships, doctor profiles, care assignments, policies, consents, access sessions, emergency reviews, audit log, notifications), enums, indexes on every foreign key | `supabase/migrations/`                                 |
| Consent & access | `grant_sharing_consent`, `revoke_sharing_consent`, `open_patient_chart`, `close_patient_chart`, `can_view_patient_record`; read models for the patient's sharing and access history                                   | migration `…0400`                                      |
| Immutability     | Triggers block UPDATE/DELETE on the audit log, policy texts, acceptances and consent items; consents can only go active → revoked; access sessions can only be closed                                                 | migrations `…0300`, `…0400`                            |
| Security         | RLS on every table, column-level grants, no client write access to consents, sessions or the audit log; functions run with `search_path = ''`                                                                         | migration `…0500`                                      |
| Auth             | Patient sign-up with email confirmation, sign-in, sign-out, password reset, versioned terms/privacy acceptance, patient profile creation, role routing, `requireWorkspace()`                                          | `src/server/actions/`, `src/lib/auth/`, `src/proxy.ts` |
| UI               | Design tokens, Inter, shadcn/ui base, provenance badge, patient shell (top bar + mobile tab bar), doctor/admin shell (sidebar), landing, auth pages, onboarding, three dashboards, read-only Sharing & access         | `src/app/`, `src/components/`                          |
| i18n             | Complete English catalog; Kinyarwanda falls back to English until reviewed by a native speaker; language switcher saved to profile                                                                                    | `messages/`, `src/i18n/`                               |
| Seed             | RW jurisdiction (no emergency numbers), one fictional hospital, 3 departments, platform admin, hospital admin, 2 doctors (1 verified), 3 patients, draft policy texts                                                 | `supabase/seed.sql`                                    |
| CI               | Lint, typecheck, unit, DB lint, pgTAP, type-drift check, build, Playwright                                                                                                                                            | `.github/workflows/ci.yml`                             |

### Verified

| Suite                                                                   | Result       |
| ----------------------------------------------------------------------- | ------------ |
| pgTAP (RLS, consent, revocation, append-only)                           | 52 / 52 pass |
| Vitest (redirect safety, role routing, locales)                         | 18 / 18 pass |
| Playwright (every role, cross-role blocking, full sign-up flow, mobile) | 13 / 13 pass |
| ESLint, TypeScript, production build                                    | clean        |

### Known limitations (by design for Phase 1)

- Emergency access is rejected (`emergency_access_not_enabled`) until the Phase 7 workflow (notification + admin review) exists.
- `hospital_holds_records()` returns false until encounters exist (Phase 5), so the `own_hospital` basis is unused.
- ~~Granting/revoking consent has no UI yet~~ — done in Phase 2.
- Policy texts are drafts, not reviewed by counsel.

## Phase 2 · Hospital administration — complete (2026-12-03), awaiting your approval of D18–D22

### Built

| Area        | What exists                                                                                                                                                                                                                                                                                                                                                                                                           | Where                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Licences    | `doctor_licences` + append-only `licence_reviews`; derived status **pending / verified / rejected / expired** (expiry automatic, in the jurisdiction's time zone); clinical access requires a verified, unexpired licence; private `licence-documents` bucket with storage RLS; review needs a method + attestation, rejection a reason; no self-review                                                               | migration `…100100`                                   |
| Invitations | `staff_invitations` (7-day expiry, one pending per email); memberships only via accepting an invitation for the caller's confirmed email; platform admins invite first hospital admins; hospital activation / suspension with reason                                                                                                                                                                                  | migration `…100200`, `src/lib/supabase/admin.ts`      |
| Patients    | Permanent record numbers (`HA-XXXXXXXX`); `hospital_patient_registrations` (append-only, MRN per hospital); register without an account; register an existing patient by record number + date of birth; admins see only registered patients and may edit details only while no account is linked; hashed single-use link codes (14 days) after an in-person identity check; claim with date of birth, 5 failures/hour | migration `…100300`                                   |
| Consent     | `preview_consent_exposure`, `get_my_consent_detail`, `get_sharing_recipients` (active hospitals, verified doctors)                                                                                                                                                                                                                                                                                                    | migration `…100400`                                   |
| Admin UI    | Dashboard (counts, licence review queue, activity), hospital switcher, doctors + invite, doctor detail with licence history, signed document links, verify/reject, suspend/restore, department; patients search / register (new or existing) / detail (identity, account link + link code, care team, consents to the hospital); departments; activity log; platform hospitals page                                   | `src/app/admin/`                                      |
| Doctor UI   | Profile & licence page (submit + upload to private storage); dashboard explains pending / rejected / expired / missing licence; invitation acceptance                                                                                                                                                                                                                                                                 | `src/app/doctor/`, `src/components/doctor/`           |
| Patient UI  | Share screen with a live "what you are authorising" summary (who, which record types, record counts, what stays private, future records, the rules), full policy text, unticked confirmation, equal-weight Share / Don't share; consent detail with every use; revoke with confirmation; hospitals that hold a record; record number on the dashboard; record claim in onboarding                                     | `src/app/patient/sharing/`, `src/components/patient/` |
| Auth        | Custom email templates with `token_hash` links and `/auth/confirm` (sign-up, recovery, invitation); invitation welcome page                                                                                                                                                                                                                                                                                           | `supabase/templates/`, `src/app/auth/confirm/`        |
| Errors      | Database errors map to translated messages; raw database text never reaches users (unit-tested against every `raise` in the migrations)                                                                                                                                                                                                                                                                               | `src/lib/errors.ts`                                   |

### Verified

| Suite                                                                                                                                                                  | Result                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| pgTAP — RLS isolation, licences (status, expiry, self-review, storage), invitations, patient registration and linking, consent preview                                 | 119 / 119 pass                           |
| Vitest — adds error mapping and translation coverage                                                                                                                   | 21 / 21 pass                             |
| Playwright — adds invite → password → accept → licence upload → verify; register without account → link code → claim; grant → revoke with summary; cross-role blocking | 18 / 18 pass, repeatable without a reset |
| Prettier, ESLint, TypeScript, DB lint, production build                                                                                                                | clean                                    |

### Exit criteria (ARCHITECTURE §12.2)

- [x] (a) Admin invites a doctor; the licence stays pending until an admin verifies it
- [x] (b) A patient registered without an account later claims the record with a link code
- [x] (c) A patient grants and revokes access with a clear summary
- [x] (d) Every new table has RLS and pgTAP coverage
- [x] (e) Every new page and Server Action re-checks the role (then RLS / database functions re-check)
- [x] (f) All suites pass
- [ ] CI run on GitHub — **blocked: the repository has no remote yet** (see README)

### Fixed during Phase 2

- Saving a doctor profile used an upsert, which PostgREST turns into `ON CONFLICT DO UPDATE SET user_id`; doctors are (rightly) not granted UPDATE on `user_id`, so it failed. Now an explicit insert-or-update.
- React 19 resets a form after every Server Action submission, which wiped the patient's choices when a submission was refused. Forms now submit without the automatic reset and clear only on success.

### Known limitations

- Record counts in the consent preview are 0 until clinical tables exist (Phases 5–6).
- Duplicate patient records (a self-registered patient who is also registered by a hospital) can't be merged yet; staff should search by record number first.
- The admin patient list loads up to 1,000 registrations and filters in the app; move search into the database when hospitals grow.
- `open_patient_chart` doesn't yet use `p_justification` (DB-lint notice); it belongs to the Phase 7 emergency workflow.
- Invitation emails go through the local Mailpit inbox; production SMTP is a deployment task.

## Next: Phase 3 · Appointments & assignment — not started

Waiting for your approval of D18–D22 and of Phase 2.

## Open questions for the product owner

1. Legal review items in ARCHITECTURE §3 before any real patient data.
2. Approve or change D18–D22 (ARCHITECTURE §13).
3. Who may verify a licence: any admin of a hospital the doctor belongs to (current), or a national/platform role?
