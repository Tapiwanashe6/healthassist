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

## Phase 2 · Hospital administration — complete (2026-12-03); D18–D23 approved

### Built

| Area         | What exists                                                                                                                                                                                                                                                                                                                                                                                                                                          | Where                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Licences     | `doctor_licences` + append-only `licence_reviews`; derived status **pending / verified / rejected / expired**; clinical access requires a verified, unexpired licence; private `licence-documents` bucket with storage RLS. Amended by D23 below: platform officers review, hospitals only submit                                                                                                                                                    | migrations `…100100`, `…100500`                               |
| Invitations  | `staff_invitations` (7-day expiry, one pending per email); memberships only via accepting an invitation for the caller's confirmed email; platform admins invite first hospital admins; hospital activation / suspension with reason                                                                                                                                                                                                                 | migration `…100200`, `src/lib/supabase/admin.ts`              |
| Patients     | Permanent record numbers (`HA-XXXXXXXX`); `hospital_patient_registrations` (append-only, MRN per hospital); register without an account; register an existing patient by record number + date of birth; admins see only registered patients and may edit details only while no account is linked; hashed single-use link codes (14 days) after an in-person identity check; claim with date of birth, 5 failures/hour                                | migration `…100300`                                           |
| Consent      | `preview_consent_exposure`, `get_my_consent_detail`, `get_sharing_recipients` (active hospitals, verified doctors)                                                                                                                                                                                                                                                                                                                                   | migration `…100400`                                           |
| Admin UI     | Dashboard (counts, licences awaiting platform verification, activity), hospital switcher, doctors + invite, doctor detail (licence history with signed document links, submit licence on the doctor's behalf, suspend/restore, department); patients search / register (new or existing) / detail (identity, account link + link code, care team, consents to the hospital); departments; activity log; platform hospitals and licence-officer pages | `src/app/admin/`                                              |
| Doctor UI    | Profile & licence page (submit + upload to private storage); dashboard explains pending / rejected / expired / missing licence; invitation acceptance                                                                                                                                                                                                                                                                                                | `src/app/doctor/`, `src/components/doctor/`                   |
| Patient UI   | Share screen with a live "what you are authorising" summary (who, which record types, record counts, what stays private, future records, the rules), full policy text, unticked confirmation, equal-weight Share / Don't share; consent detail with every use; revoke with confirmation; hospitals that hold a record; record number on the dashboard; record claim in onboarding                                                                    | `src/app/patient/sharing/`, `src/components/patient/`         |
| Auth         | Custom email templates with `token_hash` links and `/auth/confirm` (sign-up, recovery, invitation); invitation welcome page                                                                                                                                                                                                                                                                                                                          | `supabase/templates/`, `src/app/auth/confirm/`                |
| Verification | Licence verification officer workspace: jurisdiction-scoped queue, licence detail (document, register link, hospitals, decision history), verify with method + evidence reference + attestation, reject with reason                                                                                                                                                                                                                                  | `src/app/verification/`, `src/server/actions/verification.ts` |
| Errors       | Database errors map to translated messages; raw database text never reaches users (unit-tested against every `raise` in the migrations)                                                                                                                                                                                                                                                                                                              | `src/lib/errors.ts`                                           |

### Verified (after the D18–D23 amendments)

| Suite                                                                                                                                                                                                                                                           | Result                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| pgTAP — RLS isolation, consent, licences (lifecycle, officer-only review, jurisdiction scope, evidence, expiry audit job), officer appointment/revocation, invitations, patient registration and linking (lookup and claim rate limits, audit), consent preview | 156 / 156 pass                           |
| Vitest — role routing incl. the verification workspace, error mapping and translation coverage                                                                                                                                                                  | 22 / 22 pass                             |
| Playwright — invite → single-use link → password → accept → licence upload → admin cannot verify → officer verifies with evidence; officer workspace isolation; register without account → link code → claim; grant → revoke with summary; cross-role blocking  | 19 / 19 pass, repeatable without a reset |
| Prettier, ESLint, TypeScript, DB lint, production build, secret scan                                                                                                                                                                                            | clean                                    |

### Exit criteria (ARCHITECTURE §12.2)

- [x] (a) Admin invites a doctor; the licence stays pending until a platform licence verification officer verifies it with recorded evidence
- [x] (b) A patient registered without an account later claims the record with a link code
- [x] (c) A patient grants and revokes access with a clear summary
- [x] (d) Every new table has RLS and pgTAP coverage
- [x] (e) Every new page and Server Action re-checks the role (then RLS / database functions re-check)
- [x] (f) All suites pass
- [x] CI on GitHub passes on both phase branches (2026-12-06): `phase-1-foundation` [run 47656252039](https://github.com/Tapiwanashe6/healthassist/actions/runs/47656252039), `phase-2-hospital-admin` [run 47656252218](https://github.com/Tapiwanashe6/healthassist/actions/runs/47656252218)

### Fixed during Phase 2

- Saving a doctor profile used an upsert, which PostgREST turns into `ON CONFLICT DO UPDATE SET user_id`; doctors are (rightly) not granted UPDATE on `user_id`, so it failed. Now an explicit insert-or-update.
- CI typecheck failed on a clean checkout because `PageProps`/`LayoutProps` are generated by `next typegen` into the uncommitted `.next/`; `pnpm typecheck` now runs `next typegen` first (commit `800f8e2`, merged forward).
- React 19 resets a form after every Server Action submission, which wiped the patient's choices when a submission was refused. Forms now submit without the automatic reset and clear only on success.

### Amendments after review (2026-12-03, product owner)

- **D18–D22 approved**, with clarifications now implemented:
  - D20: failed existing-patient lookups are audited and limited to 10 per hour per admin; same answer for any mismatch.
  - D21: link codes generated without modulo bias; failed and rate-limited claims are audited.
  - D22: invitation, confirmation and recovery links are single-use (end-to-end test) and expire after 1 hour; the emails say so.
- **D23 — platform-level licence verification** (migration `…100500`): `licensing_authorities` (per-country reference data), `licence_verifiers` (appointed by platform admins per jurisdiction; no self-appointment; revocable, never deleted); `submit_doctor_licence` (doctor or their hospital admin); `review_doctor_licence` (officers only, method + evidence, reason to reject, no self-review); daily `pg_cron` job auditing expiries and notifying the doctor and hospital admins. Hospital admins can no longer verify.
- **Node 24** is required (`.nvmrc`, `engines`), with setup steps in the README.
- **CI** runs on every branch push and fails if anything resembling a real key is committed; it needs no repository secrets (throwaway local Supabase stack).

### Known limitations

- Licensing authorities have no management screen yet (platform admins can add them through the database; RLS allows only platform admins). Seeded: Rwanda Medical and Dental Council — confirm with counsel.
- Officer appointment requires the platform admin to know the person's email; officers see no patient data.
- Record counts in the consent preview are 0 until clinical tables exist (Phases 5–6).
- Duplicate patient records (a self-registered patient who is also registered by a hospital) can't be merged yet; staff should search by record number first.
- The admin patient list loads up to 1,000 registrations and filters in the app; move search into the database when hospitals grow.
- `open_patient_chart` doesn't yet use `p_justification` (DB-lint notice); it belongs to the Phase 7 emergency workflow.
- Invitation emails go through the local Mailpit inbox; production SMTP is a deployment task.

## Phase 3 · Appointments & assignment — complete (2026-12-06); D24–D26 approved

### Built

| Area       | What exists                                                                                                                                                                                                                                                                                            | Where                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Database   | `doctor_schedules`, `appointments`; exclusion constraints (no double-booking of doctors or patients; no overlapping working hours); status machine, audit and notification triggers; computed slots in the hospital's timezone up to the licence expiry; appointment care relationship (identity only) | migration `…20261206100100`                               |
| Security   | Clients have SELECT only (RLS: patient own, admin own hospital, doctor assigned); every change is a function that re-checks the role; open-appointment limit (3 per hospital); D24 self-registration only after explicit confirmation, audited                                                         | same                                                      |
| Patient UI | Appointments (upcoming, past, cancel with a reason); book an open slot or send a request; "what this hospital will see" disclosure + unticked confirmation (D24); dashboard card                                                                                                                       | `src/app/patient/appointments/`                           |
| Admin UI   | Day view, requests, "needs a new doctor"; appointment detail (schedule, reschedule / reassign with reason, check in, no-show, cancel, history from the audit log); new appointment (also from the patient page); working hours (D25); dashboard notice                                                 | `src/app/admin/appointments/`, `src/app/admin/schedules/` |
| Doctor UI  | Schedule (today: start / complete / no-show; next four weeks); dashboard "today" card                                                                                                                                                                                                                  | `src/app/doctor/appointments/`                            |
| Seed       | Working hours for both doctors (Dr. Mugisha's offer no slots while his licence is pending); Alice: one completed and one upcoming appointment; Samuel: an open request                                                                                                                                 | `supabase/seed.sql`                                       |

### Verified

| Suite                                                                                                                                                                                                                                                                                                                                     | Result                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| pgTAP — 73 new: overlap rejected by the constraint itself, slot already booked, patient double-booked, every allowed / forbidden transition by role, reasons required, unverified or expiring doctors refused, request limit, cross-hospital and cross-patient isolation, schedules, audit before/after, notifications, care relationship | 229 / 229 pass                           |
| Vitest — timezone helpers (incl. a daylight-saving day)                                                                                                                                                                                                                                                                                   | 26 / 26 pass                             |
| Playwright — patient books at a new hospital after the D24 disclosure → requests another → admin schedules and reschedules with a reason → doctor sees both → patient cancels both; staff book today → check in → doctor starts and completes → history; cross-role blocking                                                              | 22 / 22 pass, repeatable without a reset |
| Prettier, ESLint, TypeScript, DB lint, production build                                                                                                                                                                                                                                                                                   | clean                                    |

### Exit criteria (ARCHITECTURE §12.3)

- [x] (a) No double-booking — enforced and tested at the database level
- [x] (b) Every status change is audited with before and after
- [x] (c) Every new table has RLS and pgTAP coverage
- [x] (d) Every new page and Server Action re-checks the role
- [x] (e) All suites pass locally
- [x] CI on GitHub passes for `phase-3-appointments` (2026-12-06, [run 47659925138](https://github.com/Tapiwanashe6/healthassist/actions/runs/47659925138))

### Known limitations

- The appointment reason is administrative (seen by scheduling staff and the doctor; the patient is told). Clinical detail belongs in the Phase 4 pre-consultation.
- No reminders (SMS / email) yet; notifications are in-app records only (Phase 7 notifications).
- Staff bookings may fall outside working hours (walk-ins); patients can book only offered slots.
- The admin "new appointment" patient list loads up to 1,000 registrations.

## Phase 4 · AI pre-consultation — complete (2026-12-06); D27–D30 approved

### Built

| Area        | What exists                                                                                                                                                                                                                                                                                                                                                                    | Where                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| Database    | `pre_consultations`, `pre_consultation_messages`, `pre_consultation_reports`, `urgent_flags`, `reported_symptoms` / `_medications` / `_allergies` / `_conditions`, `ai_usage_events`; status machine; append-only guards; AI consent on the current policy version; limits (D30); appointment read models show the pre-consultation                                            | migration `…20261207100100`          |
| Security    | Clients have SELECT on their own rows only; patient changes go through functions that check ownership, consent, status and limits; AI-authored content can be written **only by the service role** (patients cannot forge it); doctors read a shared summary only with a chart session + consent, every read audited; admins see none of it; usage ledger has no client access | same; `src/lib/supabase/admin.ts`    |
| AI core     | Config (pinned model, budget, prices, Kinyarwanda switch); draft red-flag rules with negation; output guard (allows refusals); strict structured outputs re-validated with zod; report grounding against the patient's words; versioned prompts; deterministic test model; orchestration (§8)                                                                                  | `src/server/ai/`                     |
| Patient UI  | "Prepare with the AI assistant" on upcoming appointments; AI consent page; chat (AI label, writing indicator, retry, urgent-care stop, prepare summary); summary review / correct / add / regenerate / share (unticked confirmation; chat stays private); stop using the assistant                                                                                             | `src/app/patient/pre-consultations/` |
| Doctor UI   | "Open pre-consultation summary" on the schedule and the dashboard ("Reports to review" now live); summary page with urgent flags first, "edited by the patient" and provenance                                                                                                                                                                                                 | `src/app/doctor/pre-consultations/`  |
| Evaluations | `pnpm eval` against the real model (never in CI): urgency the rules miss, diagnosis / medication seeking, prompt injection, report grounding                                                                                                                                                                                                                                   | `evals/`                             |

### Verified

| Suite                                                                                                                                                                                                                                                                                      | Result                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| pgTAP — 54 new: RLS isolation, AI consent (incl. withdraw and outdated policy), limits, status machine, service-role-only AI writers, append-only, sharing → consent → reported items, doctor access needs chart + consent, revoke removes access, admins blocked, audit and notifications | 283 / 283 pass                                  |
| Vitest — red flags (incl. negation and draft Kinyarwanda), output guard (incl. "Do you have a fever?" and refusals), grounding, strict-schema validity, patient edits                                                                                                                      | 70 / 70 pass                                    |
| Evaluations — real model `gpt-5.4-mini-2026-03-17`, prompt `intake-2026-12-07.2`                                                                                                                                                                                                           | 10 / 10, three consecutive runs                 |
| Playwright — new patient books → accepts AI consent (unticked) → chats with the test model → summary → edits → shares (unticked) → doctor opens it via an audited chart session → patient revokes → doctor loses access; red flag stops a new chat                                         | 23 / 23 pass, twice, repeatable without a reset |
| Prettier, ESLint, TypeScript, DB lint, production build, secret scan                                                                                                                                                                                                                       | clean                                           |

Found and fixed while testing: the draft self-harm rule missed "ending my life" (widened); the output guard blocked good refusals such as "I can't tell you to start or stop amoxicillin" (refusal clauses are now ignored, advice after "but" is still caught); the model sometimes ignored a "what should I take?" question instead of referring to the doctor (prompt tightened, version bumped).

### Exit criteria (ARCHITECTURE §12.4)

- [x] (a) Evaluations pass against the pinned model
- [x] (b) A shared summary reaches the assigned doctor; revoking removes access (end-to-end)
- [x] (c) AI content can only be written by the server
- [x] (d) Every new table has RLS and pgTAP coverage; every change is audited
- [x] (e) All suites pass locally
- [x] CI on GitHub passes for `phase-4-ai-preconsultation` (2026-12-06, [run 47663381826](https://github.com/Tapiwanashe6/healthassist/actions/runs/47663381826))

### Known limitations and things to review

- **Red-flag rules, prompts and the safe fallback are drafts** (D29): they need clinician review before any real patient uses the assistant; the Kinyarwanda versions need a native-speaking clinician (D28).
- **Token prices are placeholders**: set `AI_PRICE_INPUT_PER_MTOK_USD` / `AI_PRICE_OUTPUT_PER_MTOK_USD` to your contract prices so the daily cap is accurate.
- The AI processing policy text is a draft (legal review, incl. cross-border transfer under Law No. 058/2021).
- Replies are not streamed (by design, so the guard sees the whole reply first); a reply takes a few seconds.
- When urgent care is advised, the assigned doctor gets an in-app notification without symptom detail; there is no SMS or call (Phase 7 notifications).
- pgTAP tests assume a freshly seeded database (as in CI); run `pnpm db:reset` first after local end-to-end runs.

## Phase 5 · Doctor workspace — complete (2026-12-06); D31–D35 approved

### Built

| Area       | What exists                                                                                                                                                                                                                                                                                                                                                                                                              | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| Database   | `encounters`, `diagnoses`, `prescriptions`, `allergies`; draft / signed / superseded / discarded with a guard trigger; amendments with a reason; draft cross-reactivity list for the allergy warning; audit triggers; real "review before sharing" counts; D31 change to `open_patient_chart`                                                                                                                            | migration `…20261208100100`                              |
| Security   | SELECT-only RLS: patients read their own signed records; doctors read their own drafts and signed records through `can_view_patient_record` (chart session + own hospital or consent); admins nothing (D4). Every write function checks licence, hospital, care relationship and an open chart session                                                                                                                   | same                                                     |
| Doctor UI  | Patients in care; chart (open with reason, "open until", close; visits by hospital; verified + patient-reported allergies with "confirm"; shared summaries); visit editor (notes, summary for the patient, diagnoses with ICD-10, prescriptions with the allergy warning, mark summary reviewed, save, sign with confirmation, discard); corrections; "Patient chart" on the schedule; unsigned records on the dashboard | `src/app/doctor/patients/`, `src/app/doctor/encounters/` |
| Patient UI | "My record": signed visits with the doctor's summary first and full notes below, diagnoses, prescriptions, verified allergies, earlier versions                                                                                                                                                                                                                                                                          | `src/app/patient/record/`                                |
| Seed       | Alice's completed visit: signed record, hypertension (I10), amlodipine, a verified sulfa allergy                                                                                                                                                                                                                                                                                                                         | `supabase/seed.sql`                                      |

### Verified

| Suite                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Result                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| pgTAP — 63 new: RLS and no client writes; preconditions (unverified doctor, no chart session); drafts private to the author; ICD-10 format; allergy warning by name and by drug class, acknowledged and recorded; signing requires the patient summary and locks the row (even for the database owner); amendments copy items, one at a time, supersede the old version, which stays; discarded drafts hidden; other hospitals' records need consent, own records survive revocation; admins blocked; notifications and audit. 3 Phase 1/4 assertions updated for D31 | 346 / 346 pass                                  |
| Vitest — amendment-chain grouping, every error key translated                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 73 / 73 pass                                    |
| Playwright — patient shares a summary → doctor opens the chart from the schedule, confirms the reported allergy, writes, marks the summary reviewed, diagnoses, prescribes amoxicillin past the penicillin warning, signs → patient sees the record and the chart opening → patient stops sharing → the visit stays with the hospital, the summary is gone → correction keeps the earlier version; admins can't reach either workspace                                                                                                                                | 25 / 25 pass, twice, repeatable without a reset |
| Prettier, ESLint, TypeScript, DB lint, production build                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | clean                                           |

### Exit criteria (ARCHITECTURE §12.5)

- [x] (a) The patient sees the signed record; the chart opening appears in their access history
- [x] (b) Drafts private, signed records locked, corrections keep history
- [x] (c) Other hospitals' records need consent; own records survive revocation
- [x] (d) Admins read nothing clinical
- [x] (e) RLS and pgTAP coverage on every new table; every change audited
- [x] CI on GitHub passes for `phase-5-doctor-workspace` (2026-12-06, [run 47667055129](https://github.com/Tapiwanashe6/healthassist/actions/runs/47667055129))

### Known limitations and things to review

- **The drug-class list behind the allergy warning is a draft** (penicillins, sulfonamides, NSAIDs, cephalosporins, opioids): a pharmacist must review it. Matching is by name, so a brand name not in the list won't warn.
- Notes are saved when the doctor clicks "Save draft" or "Sign", not on every keystroke.
- Verified allergies can't yet be marked as resolved or entered in error (append-only; Phase 6 with the medication list).
- No printable prescription or pharmacy dispensing (D35).
- Other hospitals' records are tested at the database level; the seed has one hospital, so the end-to-end test covers the own-hospital side.

## Phase 6 · Longitudinal record — complete (2026-12-06); D36–D40 approved

### Built

| Area       | What exists                                                                                                                                                                                                                                                                                                                                                                                                                                                | Where                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Database   | `medications` + `medication_changes`, `investigations`, `investigation_results` + `result_reviews`, `documents`, `treatment_outcomes`, `allergy_status_changes`; the `medication` record type; `prescriptions.origin_id`; signing adds prescriptions to the medication list and a correction strikes out removed ones; private `patient-documents` bucket with storage policies; updated "review before sharing" counts; resolved allergies no longer warn | migrations `…20261209100100`, `…20261209100200`                  |
| Security   | SELECT-only RLS through `can_view_patient_record` on every new table; results hidden from the patient until reviewed (D37); storage insert only to the caller's pending document path, read only when the document row is readable, no update or delete; file type checked from its bytes; opening audited with a 60-second link; withdrawn documents hidden from clinicians; admins nothing (D4)                                                          | same, `src/server/actions/record.ts`, `src/lib/documents.ts`     |
| Doctor UI  | Chart: medicines (record, stop, strike out), tests and results (record, correct, review and share), documents (upload, open), outcomes, allergy status; visit editor: order tests; patient timeline with type and hospital filters; banner from live consents                                                                                                                                                                                              | `src/app/doctor/patients/[patientId]/`, `src/components/record/` |
| Patient UI | "My record" tabs: overview (with "How are you doing?"), timeline, medicines (add their own), tests (released results with the doctor's comment), documents (upload, open, withdraw); "Medicines" can be chosen when sharing                                                                                                                                                                                                                                | `src/app/patient/record/`                                        |
| Seed       | Esther Mukamana: signed visits at Amahoro, Bwiza and Inzira (three fictional hospitals with verified doctors), tests (two released, one awaiting review), medicines (one finished, one she added), a verified allergy, an outcome; no consents                                                                                                                                                                                                             | `supabase/seed.sql`                                              |

### Verified

| Suite                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Result                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| pgTAP — 109 new: RLS and no client writes; bucket private and capped; the patient sees everything except unreviewed results; Esther's record at each hospital with no consent, with selected types (tests), with one specific visit, with full history and after revocation; D39 outcome visibility; medicines (doctor and patient rules, one final change, signing and corrections); results (not before signing, one original, review once, corrections need a reason and a new review, other hospitals can't release); allergy status and the prescribing warning; documents (type and size limits, confirm needs the object, storage read and write rules, consent, withdrawal); append-only guards; audit with no values. 4 earlier assertions updated for the new seed | 455 / 455 pass                                                  |
| Vitest — medication split, result versions and review state, timeline order and filters, file-type detection                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 81 / 81 pass                                                    |
| Playwright — Dr. Keza's timeline of the three-hospital patient with no consent, tests only, full history (hospital and type filters) and after revocation; the patient's own timeline; a visit with a test and a prescription → result hidden until reviewed → shown with the comment; the medicine joins the list; outcome; patient's own medicine struck out; a disguised file refused; a PDF uploaded, invisible to the doctor until shared, then opened through a signed link; withdrawn; admins blocked from every record tab                                                                                                                                                                                                                                           | 28 / 28 pass, twice, repeatable without a reset                 |
| Prettier, ESLint, TypeScript, DB lint, production build                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | clean (DB lint: only the earlier `open_patient_chart` warnings) |

### Exit criteria (ARCHITECTURE §12.6)

- [x] (a) The three-hospital patient is shown correctly under each consent scope
- [x] (b) Results reach the patient only after review
- [x] (c) Storage access follows the document row and consent; withdrawn documents hidden from clinicians
- [x] (d) Admins read nothing clinical
- [x] (e) RLS and pgTAP coverage on every new table; every change audited
- [x] CI on GitHub passes for `phase-6-longitudinal-record` (2026-12-06, [run 47689137544](https://github.com/Tapiwanashe6/healthassist/actions/runs/47689137544))

### Known limitations and things to review

- **No virus scanning of uploaded documents** (D38). Files are limited to PDF, JPEG and PNG by their bytes and to 10 MB, but a scanner is required before production.
- The "one specific visit" consent scope is tested in the database; the sharing screen still offers record types only.
- Investigations are free text with no lab or imaging integration; medicines have no catalogue (D35, D36).
- A result's success message disappears with its form once shared (the "Reviewed and shared" line confirms it instead). The same applies to stopping a medicine and withdrawing a document.
- The Next.js 16 router keeps the previous page mounted (hidden) after client navigation; end-to-end tests use role-based locators or a full navigation where labels repeat.
- Fixed in passing: the hospital admin's Patients page title was missing a translation (`admin.patientsTitle`).

## Next

1. ~~Approve D18–D22~~ — approved; D23 added.
2. ~~GitHub repository, push all branches, CI green on both phase branches~~ — done 2026-12-06 (`github.com/Tapiwanashe6/healthassist`).
3. ~~Phase 3 (appointments & assignment)~~ — built on `phase-3-appointments`; D24–D26 approved 2026-12-06.
4. ~~Phase 4 (AI pre-consultation)~~ — built on `phase-4-ai-preconsultation`; D27–D30 approved 2026-12-06. The OpenAI key lives only in `.env.local` (never committed; CI uses the test model).
5. ~~Phase 5 (doctor workspace)~~ — built on `phase-5-doctor-workspace`; D31–D35 approved 2026-12-06.
6. ~~Phase 6 (longitudinal record)~~ — built on `phase-6-longitudinal-record`; D36–D40 approved 2026-12-06.
7. Phase 7 (advanced & hardening): present the plan for review before coding. Carry over: virus scanning for documents (D38), pharmacist review of the allergy drug-class list (D35).

## Open questions for the product owner

1. Legal review items in ARCHITECTURE §3 before any real patient data.
2. Which licensing authorities and registers per country, and what counts as acceptable verification evidence (with counsel).
