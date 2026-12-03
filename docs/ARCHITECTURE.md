# HealthAssist AI — Architecture & Implementation Plan

Status: **v2.2, approved with decisions incorporated** · Last updated: 2026-12-03

This document is the source of truth for architectural decisions. Changes to it are made deliberately and recorded in §13 (Decision log).

---

## 1. Guiding principles

1. **Assist, never replace.** The AI collects and organises patient-reported information. It never diagnoses, prescribes, or advises stopping treatment. Every AI output is labelled as such.
2. **Consent is part of the data model, not a feature added later.** A clinician can read a patient's data only through a recorded basis for access: a consent grant, the hospital's own records, or audited emergency access. This rule lives in the database from the first migration.
3. **Provenance is first-class.** Patient-reported, AI-generated and clinician-verified information is stored in separate tables and displayed differently.
4. **Append-only medical history.** Clinical records and consent records are never overwritten or deleted. A correction creates a new record that links back to the old one, and revoking access never deletes anything.
5. **The database enforces security; the UI does not.** RLS is the last line of defence, and it has its own tests.
6. **Country-configurable, Rwanda first.** Anything that differs by jurisdiction is configuration, never code. That includes languages, emergency resources, licensing bodies, consent wording, time zones and retention rules.
7. **Build incrementally.** Each phase adds its own migration and tests. The consent and access tables are the exception: they are built in Phase 1 because every later phase depends on them.

---

## 2. System architecture

```
┌──────────────────────────── Browser ─────────────────────────────┐
│  Next.js App Router (React Server Components + client islands)  │
│  Patient UI · Doctor UI · Admin UI   (shadcn/ui, Tailwind, i18n)│
└───────────────┬───────────────────────────────┬──────────────────┘
                │ Server Actions (mutations)    │ fetch / SSE (AI streaming)
┌───────────────▼───────────────────────────────▼──────────────────┐
│                Next.js server on Vercel (Node runtime)            │
│  proxy.ts        → session refresh, coarse role-based routing    │
│  Server Actions  → zod-validated mutations as the signed-in user │
│  Route Handlers  → AI chat stream, report generation, uploads,   │
│                    future hospital API                            │
│  lib/ai          → OpenAI Responses API (server-only), safety    │
└───────┬───────────────────────────┬──────────────────┬───────────┘
        │ user-scoped client (JWT)  │ service role     │ HTTPS
        │ → RLS always applies      │ (rare, audited)  │
┌───────▼───────────────────────────▼───────┐   ┌──────▼──────────┐
│                  Supabase                  │   │  OpenAI API     │
│  Postgres + RLS · Auth · Storage (private) │   │  store: false   │
│  Consent & access-session functions        │   └─────────────────┘
│  Triggers: audit log, immutability guards  │
└────────────────────────────────────────────┘
```

| Decision                | Choice                                                                                                                                     | Why                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Data access             | A Supabase client using the **user's JWT**, so RLS always applies                                                                          | The service-role key is kept in a single server-only module, used only for invitations and seeding, and every use is audited |
| Mutations               | **Server Actions** for forms, **Route Handlers** for streaming AI responses and external APIs                                              | Typed and validated forms with little boilerplate; real HTTP endpoints where they're needed                                  |
| Sensitive state changes | Postgres `SECURITY DEFINER` **functions** for granting and revoking consent, opening a chart, and cancelling an appointment                | The permission check, the state change and the audit row happen in **one transaction**, so the audit trail can't be skipped  |
| Roles                   | Membership tables are the authority. JWT claims are only used for UI routing.                                                              | Revoking a membership takes effect immediately in RLS                                                                        |
| AI state                | Stored in our own database, with `store: false` sent to OpenAI                                                                             | Minimises how much health data a third party keeps                                                                           |
| Validation              | zod at every boundary                                                                                                                      | One schema provides the type, the OpenAI JSON Schema, and runtime validation                                                 |
| i18n                    | `next-intl` without locale-prefixed URLs. The locale comes from the user's profile, falling back to a cookie and then the browser setting. | Authenticated app pages don't need locale URLs. Every UI string goes through message catalogs from day one.                  |
| Local dev               | Supabase CLI and Docker                                                                                                                    | Migrations are version-controlled, RLS tests run locally, and only fictional data is used                                    |

---

## 3. Jurisdiction (country) configuration

Rwanda is the first jurisdiction. Expanding to a new country means adding configuration rows and translations, with no code change.

| Table                 | Purpose                                                                                                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jurisdictions`       | `code` (ISO 3166-1, e.g. `RW`), `name`, `default_locale`, `supported_locales[]`, `timezone` (`Africa/Kigali`), `licensing_body` (for Rwanda, the Rwanda Medical and Dental Council), `data_protection_authority`, `active` |
| `emergency_resources` | `jurisdiction_code`, `hospital_id?`, `label`, `phone?`, `instructions` per locale, **`verified_at`, `verified_by`, `source`**, `active`                                                                                    |
| `consent_policies`    | Versioned legal text for each jurisdiction and locale (§5.1)                                                                                                                                                               |

**Emergency guidance rule.** The UI shows a phone number only if it has been verified, meaning `verified_at` is set and a source is recorded. Without a verified number, patients see generic guidance: go to the nearest health facility or emergency department now. Seed data contains **no** emergency numbers. Someone has to add and verify them deliberately.

### Rwanda requirements to verify with legal counsel

The table below is based on my understanding and is **not legal advice**. Every item needs confirming before any real patient data is used.

| Area                                                                | What it means for the design                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Law No. 058/2021 on the protection of personal data and privacy** | Health data is "sensitive personal data", so processing it needs explicit consent: we keep consent records and accepted policy versions. Data subjects have rights of access, rectification and objection, and conditional erasure: we plan a `data_subject_requests` workflow. Controllers and processors must register with the national authority (NCSA). Breaches must be notified within a short deadline: we plan an incident process. **Storing data outside Rwanda needs authorisation**, which affects the choice of Supabase and OpenAI regions. |
| Medical practice                                                    | Doctors must be licensed by the Rwanda Medical and Dental Council. We store `license_number` and `licensing_body` and require admin verification before a doctor gets clinical access.                                                                                                                                                                                                                                                                                                                                                                     |
| Health records retention                                            | Retention periods depend on the jurisdiction and are set per country by counsel. They are never hard-coded. The app never hard-deletes clinical records.                                                                                                                                                                                                                                                                                                                                                                                                   |
| AI processing                                                       | Sending patient text to OpenAI is a cross-border transfer and a processing activity. It needs its own explicit consent, which the patient accepts before their first AI consultation.                                                                                                                                                                                                                                                                                                                                                                      |

---

## 4. Roles & identity

A person has **one** account (`auth.users` + `profiles`). Their roles come from relationships:

- **Patient:** has a `patient_profiles` row and can self-register.
- **Doctor:** has a `doctor_profiles` row and an active `hospital_memberships` row with `role='doctor'`. Doctors are invited by a hospital admin, and **clinical access requires `license_verified_at`**.
- **Hospital admin:** has a `hospital_memberships` row with `role='admin'`. They run operations and have **no clinical read access by default**.
- **Platform admin:** `profiles.is_platform_admin`. Registers hospitals and verifies them.

---

## 5. Consent & access model

### 5.1 Concepts

| Concept             | Table                                                                          | Description                                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Policy acceptance   | `consent_policies`, `policy_acceptances`                                       | Versioned texts, each with `kind` (`terms`, `privacy`, `ai_processing`, `record_sharing`), a jurisdiction and a locale. Each acceptance records the exact policy version and the time. Withdrawal is recorded as a new row and never by deleting one. |
| **Sharing consent** | `sharing_consents`                                                             | The patient grants a **hospital** or an **individual professional** access to their history.                                                                                                                                                          |
| Consent scope       | `sharing_consent_items`                                                        | Used when `scope = 'selected'`: a list of `(resource_type, resource_id?)`. A null `resource_id` means every record of that type.                                                                                                                      |
| **Access session**  | `record_access_sessions`                                                       | Every time a clinician opens a patient chart, it is recorded with its **basis** (`consent`, `own_hospital`, `emergency`), its consent ID, its expiry and an optional reason. This is the record patients see under "who accessed my record".          |
| Emergency access    | `record_access_sessions` with `basis='emergency'` + `emergency_access_reviews` | Requires a justification, lasts a short time, notifies the patient, and must be reviewed by a hospital admin. _(Schema in Phase 1; workflow in Phase 7.)_                                                                                             |

### 5.2 `sharing_consents`

```
id, patient_id
grantee_hospital_id?  | grantee_professional_id?      -- exactly one (CHECK)
scope            full_history | selected
purpose          treatment                              -- extensible
status           active | revoked | expired             -- expired derived from expires_at
policy_id        → consent_policies (the exact text the patient agreed to)
granted_at, expires_at?, revoked_at?, revoked_reason?
created_via      patient_portal | report_share | staff_recorded
```

- Patients create consents through `grant_sharing_consent()`. When a patient **shares a pre-consultation report** with an appointment, a `selected` consent is created that covers just that report. This makes the act of sharing an explicit, recorded consent.
- `revoke_sharing_consent()` sets `revoked_at` and stops **future** access sessions. Any open session based on that consent ends immediately. **Nothing is deleted.**
- No role has direct `UPDATE` or `DELETE` permission on this table.

### 5.3 How a clinician reads patient data

Doctors can't read patient tables just by having a role. Opening a chart calls:

```
open_patient_chart(patient_id, hospital_id, reason?, emergency=false, justification?)
```

The function checks the following, and only then creates a `record_access_sessions` row, writes an audit row, and returns the session:

1. The caller is an **active, license-verified doctor** at `hospital_id`.
2. The caller has an **active care relationship** with the patient at that hospital: a `care_assignment` or a non-cancelled appointment.
3. There is a basis for access: an active consent naming the hospital or this doctor, **or** the hospital already holds records for this patient, **or** the doctor has requested emergency access with a justification.

The session lasts a configurable time (8 hours by default). RLS on every clinical and patient-reported table then calls:

```
can_view_patient_record(patient_id, record_hospital_id, resource_type, resource_id) → boolean
```

This returns true when:

- the viewer **is the patient**; or
- the viewer has an **open access session** for that patient and one of these applies:
  - the session's basis is `emergency`;
  - the record was **created at the session's hospital** (own records);
  - an active `full_history` consent covers the hospital or doctor;
  - an active `selected` consent includes a matching `(resource_type, resource_id)` or `(resource_type, null)` item.

**Revocation and legal retention.** If a patient revokes a consent, Hospital B can no longer see records from Hospital A. Hospital B's own records stay with Hospital B, because it is the data controller for them and may be legally required to retain them. Hospital B's treating doctors can still open those records through the `own_hospital` basis. This is how the patient's two requirements fit together: revocation stops access to their history, and records a hospital must retain are kept.

**What patients see**

- **"Sharing & access" page:** active and past consents, the scope of each, and when it was granted or revoked.
- **"Access history":** every access session, showing the doctor, hospital, time, basis, and the emergency justification if there was one.
- **"Review before sharing":** before granting a consent, a preview showing how many records of each type the grant would expose. This uses the same rules as `can_view_patient_record`.

### 5.4 Selected-records support

`resource_type` values: `pre_consultation_report`, `encounter`, `diagnosis`, `prescription`, `investigation`, `document`, `allergy`, `treatment_outcome`.

The MVP UI supports two choices: share full history, or share specific reports and encounters. The schema already supports finer granularity, such as by record type.

---

## 6. Database schema

Postgres with UUID primary keys. Every table has `created_at`, and mutable tables also have `updated_at`. Enumerations are Postgres enums. Indexes are added on every foreign key and on common filters. **The Phase column shows the phase whose migration creates each table.**

### 6.1 Foundation: identity, jurisdiction, consent, audit (Phase 1)

| Table                      | Key columns                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `jurisdictions`            | see §3                                                                                                                                                                                           |
| `emergency_resources`      | see §3                                                                                                                                                                                           |
| `profiles`                 | `id` (= auth.users.id), `full_name`, `phone`, `preferred_locale`, `jurisdiction_code`, `is_platform_admin`                                                                                       |
| `patient_profiles`         | `id` (the patient identifier every clinical table references), `user_id?` (nullable account link, D17), `full_name`, `date_of_birth`, `sex_at_birth`, `national_id_hash?`, `emergency_contact_*` |
| `hospitals`                | `id`, `name`, `slug`, `jurisdiction_code`, `status` (`pending`/`active`/`suspended`), `access_session_minutes` (default 480), `emergency_session_minutes` (default 60), `verified_at`            |
| `departments`              | `hospital_id`, `name`                                                                                                                                                                            |
| `hospital_memberships`     | `user_id`, `hospital_id`, `department_id?`, `role` (`admin`/`doctor`), `status` (`invited`/`active`/`suspended`)                                                                                 |
| `doctor_profiles`          | `user_id`, `license_number`, `licensing_body`, `specialty`, `license_verified_at?`, `license_verified_by?`                                                                                       |
| `care_assignments`         | `patient_id`, `doctor_id`, `hospital_id`, `starts_at`, `ends_at?`, `assigned_by`                                                                                                                 |
| `consent_policies`         | `kind`, `jurisdiction_code`, `locale`, `version`, `title`, `body`, `effective_from`                                                                                                              |
| `policy_acceptances`       | `user_id`, `policy_id`, `action` (`accepted`/`withdrawn`), `created_at`                                                                                                                          |
| `sharing_consents`         | §5.2                                                                                                                                                                                             |
| `sharing_consent_items`    | `consent_id`, `resource_type`, `resource_id?`                                                                                                                                                    |
| `record_access_sessions`   | `id`, `patient_id`, `accessor_id`, `hospital_id`, `basis`, `consent_id?`, `reason?`, `justification?`, `opened_at`, `expires_at`, `closed_at?`                                                   |
| `emergency_access_reviews` | `session_id`, `reviewer_id`, `outcome`, `notes`, `reviewed_at`                                                                                                                                   |
| `audit_logs`               | `actor_id`, `hospital_id?`, `patient_id?`, `action`, `entity`, `entity_id`, `metadata`, `created_at`. **Append-only**, and a trigger blocks UPDATE and DELETE.                                   |
| `notifications`            | `user_id`, `type`, `payload`, `read_at?`                                                                                                                                                         |

`care_assignments` and `hospital_memberships` are created in Phase 1 because the consent functions depend on them. Their management screens come in Phases 2 and 3.

### 6.2 Appointments (Phase 3)

| Table              | Key columns                                                                                                                                                                                                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor_schedules` | `doctor_id`, `hospital_id`, `weekday`, `start_time`, `end_time`, `slot_minutes`, `valid_from`, `valid_to?`                                                                                                                                                                               |
| `appointments`     | `patient_id`, `hospital_id`, `department_id?`, `doctor_id?`, `starts_at`, `ends_at`, `status` (`requested`/`scheduled`/`checked_in`/`in_progress`/`completed`/`cancelled`/`no_show`), `reason`, `created_by`, `created_via` (`patient`/`staff`), `cancelled_by?`, `cancellation_reason?` |

A Postgres **exclusion constraint** (`btree_gist`) prevents double-booking: a doctor can't have two overlapping active appointments. Patients can **request** an appointment (department and preferred time) or **book** an open slot. Staff can create, assign, reschedule and cancel appointments. Every status change is audited.

### 6.3 Pre-consultation & AI (Phase 4)

`pre_consultations` (with a required `appointment_id` for the shared flow), `pre_consultation_messages`, `pre_consultation_reports` (versioned: `author` = `ai` or `patient`), `urgent_flags`, `reported_symptoms` (with a `body_region` code), `reported_medications`, `reported_allergies`, `reported_conditions`. Before the first AI consultation, the patient must have an active `ai_processing` policy acceptance.

### 6.4 Clinical record (Phases 5–6), append-only

`encounters`, `clinical_notes`, `diagnoses` (ICD-10 optional), `medications` (catalogue), `prescriptions`, `treatment_plans`, `treatment_outcomes` (`reported_by` = `patient` or `clinician`), `allergies` (verified), `investigations`, `documents` (in a private storage bucket under `patients/{patient_id}/`). Corrections go through `amends_id` plus a status change made by a guarded function. These tables have **no UPDATE or DELETE grants**.

### 6.5 Later (Phase 7)

`data_subject_requests` (access, export, rectification, erasure, all subject to retention rules), `messages` (doctor–patient), `retention_rules` (per jurisdiction and record class), and integration clients for the FHIR API.

### 6.6 RLS summary

| Data                               | Patient (self)                              | Doctor                                                | Hospital admin                                   | Platform admin |
| ---------------------------------- | ------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------ | -------------- |
| Own profile                        | read/write                                  | basic identity, if the doctor has a care relationship | basic identity of patients at their hospital     | ✗              |
| Patient-reported and clinical data | read (and write reported data)              | `can_view_patient_record()`                           | ✗                                                | ✗              |
| Consents                           | read, and grant or revoke **via functions** | read consents that name them or their hospital        | read consents for their hospital (metadata only) | ✗              |
| Access sessions                    | read their own (the access history)         | read their own                                        | read their hospital's                            | ✗              |
| Memberships and departments        | ✗                                           | read their own                                        | manage their own hospital                        | manage all     |
| Hospitals, jurisdictions           | read active ones                            | read                                                  | read and update their own                        | manage         |
| Audit logs                         | ✗ (they see access history instead)         | ✗                                                     | read their hospital's                            | read all       |

---

## 7. Folder structure

```
healthassist-ai/
├─ docs/                       ARCHITECTURE.md · PROGRESS.md · ai-safety.md (Phase 4)
├─ messages/                   en.json · rw.json   (UI strings; rw reviewed by a native speaker)
├─ supabase/
│  ├─ config.toml
│  ├─ migrations/              timestamped SQL, never edited after merge
│  ├─ seed.sql                 fictional data only (@example.test)
│  └─ tests/                   pgTAP RLS & consent tests
├─ src/
│  ├─ app/
│  │  ├─ (public)/             landing, login, register, password reset, auth callback
│  │  ├─ patient/              dashboard, consultations, history, medications, appointments, sharing, settings
│  │  ├─ doctor/               dashboard, patients/[id], consultations/[id], schedule
│  │  ├─ admin/                dashboard, doctors, patients, departments, appointments, access, audit
│  │  └─ api/                  pre-consultations/*, documents/*, (v1/fhir later)
│  ├─ components/              ui/ (shadcn) · layout/ · consent/ · consultation/ · timeline/ · provenance/
│  ├─ i18n/                    request config, locale resolution
│  ├─ lib/                     supabase/ · auth/ · ai/ · audit/ · validation/ · env.ts
│  ├─ server/actions/          Server Actions by domain
│  └─ types/database.ts        generated by `supabase gen types`
├─ tests/                      unit/ (Vitest) · e2e/ (Playwright) · ai-evals/ (Phase 4)
└─ .env.example
```

---

## 8. AI integration architecture (Phase 4)

**Per patient message:** an auth and ownership check, then a **rule-based red-flag screen for the patient's locale**. A hit triggers escalation and stops the session. Otherwise the server calls the OpenAI Responses API (streaming, `store:false`, with a versioned system prompt and the history from our database). The model has three tools: `update_intake_state`, `flag_urgent` and `finish_intake`. The server then saves the reply and streams it to the patient.

**Report:** a separate Structured Outputs call with a strict schema produced from zod. It is validated again and saved as version 1 (`author=ai`). Each item carries a `patient_quote` with the patient's own words, and the report includes a `missing_or_unclear[]` list. The patient reviews and edits the report (each edit is a new version), then shares it. Sharing creates a `selected` consent for the appointment's hospital and doctor.

**Safety layers:**

1. A deterministic red-flag screen runs before the model.
2. The model can call its urgency tool.
3. The system prompt forbids diagnosing and giving medication advice.
4. An output guard checks for diagnostic or prescriptive language.
5. An evaluation suite of fictional patients runs in English and Kinyarwanda.

**Kinyarwanda:** conversations can take place in Kinyarwanda. Messages are stored in the original language, with `content_en` holding a translation for clinicians that is labelled "machine-translated". Kinyarwanda red-flag rules and prompts **must be reviewed by a native-speaking clinician** before they're used with real patients.

---

## 9. Main user flows

- **Patient onboarding:** register → accept the terms and privacy policy (versioned, for their jurisdiction) → create a health profile.
- **Appointments:** the patient requests an appointment or books a slot, or staff create one → a doctor is assigned → status is tracked → either side can cancel, giving a reason.
- **Pre-consultation:** from an upcoming appointment → accept AI processing consent (first time only) → chat → review and edit the report → **preview what will be shared** → share, which creates the consent → the doctor is notified.
- **Doctor:** schedule → open the patient chart (creates an access session) → read the AI report, which is labelled, and any history the patient has consented to share → encounter → notes, diagnoses, prescriptions, plan.
- **Revoke:** Sharing & access → revoke → open sessions end and future access is blocked → the patient sees confirmation.
- **Emergency access (Phase 7):** the doctor asks for emergency access and gives a justification → a short session opens → the patient is notified → an admin review is required.

---

## 10. API surface

Most mutations are Server Actions. HTTP endpoints exist only where they're required:

| Endpoint                                   | Purpose                                 | Phase |
| ------------------------------------------ | --------------------------------------- | ----- |
| `GET /auth/callback`                       | Supabase code exchange                  | 1     |
| `POST /api/pre-consultations/:id/messages` | Streamed AI chat                        | 4     |
| `POST /api/pre-consultations/:id/report`   | Generate the structured report          | 4     |
| `POST /api/documents/upload-url`           | Signed upload URL after an access check | 6     |
| `/api/v1/fhir/*`                           | Hospital integration                    | 7+    |

Database functions (RPC) handle the consent-critical operations: `grant_sharing_consent`, `revoke_sharing_consent`, `open_patient_chart`, `close_patient_chart`, `can_view_patient_record`, `preview_consent_exposure` (Phase 2, once record tables exist).

Read models: `get_my_roles` (routing only), `get_my_sharing_consents` and `get_my_access_history` (the patient's own rows, with doctor and hospital names resolved even after a doctor leaves), and the `clinician_directory` view (verified doctors' name, specialty and hospital; no contact details).

---

## 11. Design system

- **Colours:** navy `#0F2A4A` for primary, soft blue `#3B82C4` and `#E8F0FA` for secondary, neutral `#F7F8FA` surfaces, slate text, green `#1F8A5B` only for positive health states, and amber or red only for warnings and urgent states.
- **Type:** Inter. Body text is at least 16px on patient screens, with a clear type scale.
- **Provenance badges:** patient-reported (neutral), AI summary (soft blue), clinician-verified (navy with a check).
- **Shells:** patients get a top bar on desktop and a bottom tab bar on mobile. Doctors and admins get a collapsible sidebar.
- **Accessibility:** WCAG 2.2 AA, keyboard navigation, visible focus states, reduced motion, plain language.
- **Consent screens:** short, plain-language summaries with the full policy available under a "Read full text" control. Nothing is pre-ticked, and "Share" and "Don't share" buttons carry equal visual weight.

---

## 12. Roadmap

| #     | Phase                     | Scope                                                                                                                                                                                           | Exit criteria                                                                           |
| ----- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **1** | **Foundation**            | Scaffold, design system, i18n (en plus an rw catalog), layouts, auth, **jurisdiction + identity + consent + access-session + audit schema with RLS and pgTAP tests**, seed, role dashboards, CI | §12.1                                                                                   |
| 2     | Hospital administration   | Platform admin registers hospitals. Hospital admins manage departments, invite doctors, verify licences, and manage patients (via care relationships). Patient UI to grant and revoke consents. | An admin onboards a doctor, and a patient grants and revokes access to a hospital       |
| 3     | Appointments & assignment | Schedules, requesting and booking, staff creating appointments, assignment, status tracking, cancellation                                                                                       | No double-booking, and every status change is audited                                   |
| 4     | AI pre-consultation       | Chat, safety layers, report, review, share (creating a consent), AI processing consent, evals                                                                                                   | Evals pass, and a report reaches the assigned doctor                                    |
| 5     | Doctor workspace          | Opening a chart (access session), report review, encounters, notes, diagnoses, prescriptions, plans                                                                                             | The patient sees the verified record and the access appears in their history            |
| 6     | Longitudinal record       | Timeline, medications, outcomes, investigations, documents                                                                                                                                      | A seeded patient with three hospital visits is shown correctly under each consent scope |
| 7     | Advanced & hardening      | Emergency access workflow, data subject requests, body diagram, notifications, messaging, analytics, full E2E tests, accessibility and security review                                          |                                                                                         |

### 12.1 Phase 1: Foundation (detailed)

1. **Scaffold:** Next.js (latest, App Router, TypeScript strict, `src/`), Tailwind v4, ESLint, Prettier, shadcn/ui, Lucide, zod, next-intl, pnpm.
2. **Supabase local:** CLI as a dev dependency, local stack in Docker, `.env.example`, generated types.
3. **Design system:** theme tokens, Inter font, base components, `SourceBadge`, `PageHeader`, empty states.
4. **i18n:** a complete `en` catalog. The `rw` catalog **falls back to English** until translations are reviewed by a native speaker. I won't invent Kinyarwanda medical wording. There is a language switcher.
5. **Migrations:** the §6.1 tables, the enums, the helper functions, the consent and access-session functions, the audit trigger and append-only guards, and the trigger that creates a profile on signup.
6. **RLS + pgTAP tests:** patient isolation, membership-scoped admin access, a doctor without consent or with a revoked consent can't open a chart, revocation ends open sessions, consents can't be deleted, and audit logs can't be modified.
7. **Auth:** patient signup with email confirmation, acceptance of the terms and privacy policy, login, logout, password reset, `src/proxy.ts` (session refresh and redirects by role), and `requireRole()`.
8. **Seed:** the RW jurisdiction (with no emergency numbers), one fictional hospital, departments, an admin, two doctors and three patients. All of them are clearly fictional.
9. **Dashboards:** one shell for each role with real (empty) queries, and a patient **Sharing & access** page that is read-only in Phase 1.
10. **Quality:** Vitest, Playwright smoke tests for each role, and GitHub Actions running lint, typecheck, unit tests and `supabase test db`.

**Done when:** every seeded role logs in, lands on its own dashboard, and can't reach other roles' routes; all RLS and consent tests pass; and CI is green.

---

## 13. Decision log

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                               | Status                                                                                                        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| D1  | The patient owns the record. Sharing consent is explicit, per hospital or professional, and either full history or selected records.                                                                                                                                                                                                                                                                                                   | **Approved**                                                                                                  |
| D2  | Append-only clinical and consent records. Revocation stops future access and never deletes records.                                                                                                                                                                                                                                                                                                                                    | **Approved**                                                                                                  |
| D3  | Three provenance layers in separate tables                                                                                                                                                                                                                                                                                                                                                                                             | Approved                                                                                                      |
| D4  | Hospital admins have no clinical read access                                                                                                                                                                                                                                                                                                                                                                                           | Approved                                                                                                      |
| D5  | Conversation history stored by us, `store:false` to OpenAI                                                                                                                                                                                                                                                                                                                                                                             | Approved                                                                                                      |
| D6  | Rule-based red-flag screen runs before the LLM                                                                                                                                                                                                                                                                                                                                                                                         | Approved                                                                                                      |
| D7  | Server Actions for mutations, Route Handlers for streaming and external APIs                                                                                                                                                                                                                                                                                                                                                           | Approved                                                                                                      |
| D8  | Rwanda is the first jurisdiction. Country-specific behaviour lives in configuration tables.                                                                                                                                                                                                                                                                                                                                            | **Approved**                                                                                                  |
| D9  | English is the primary language and Kinyarwanda is supported. Kinyarwanda medical content needs native-speaker clinical review.                                                                                                                                                                                                                                                                                                        | **Approved**                                                                                                  |
| D10 | Emergency numbers are shown only when verified. Otherwise patients get generic guidance.                                                                                                                                                                                                                                                                                                                                               | **Approved**                                                                                                  |
| D11 | Clinician reads go through access sessions (`open_patient_chart`), so every access is recorded in the same transaction                                                                                                                                                                                                                                                                                                                 | **Approved** (new)                                                                                            |
| D12 | Emergency access is a separate basis with justification, time limit, patient notification and admin review                                                                                                                                                                                                                                                                                                                             | **Approved**; workflow in Phase 7                                                                             |
| D13 | Patients can both request and book appointments, staff can create them, and an exclusion constraint prevents double-booking                                                                                                                                                                                                                                                                                                            | **Approved**                                                                                                  |
| D14 | Consent, access-session and audit schema built in Phase 1, before any clinical data exists                                                                                                                                                                                                                                                                                                                                             | **Approved**                                                                                                  |
| D15 | Next.js 16 renamed `middleware.ts` to `proxy.ts` (exported function `proxy`). Session refresh and coarse role routing live in `src/proxy.ts`. Proxy is only a convenience: authorization is enforced again in layouts and Server Actions, and finally by RLS.                                                                                                                                                                          | **Approved**                                                                                                  |
| D16 | `cacheComponents` is enabled. Any page that reads the session or patient data renders inside a `<Suspense>` boundary and is never cached (no `"use cache"` on code that touches user or patient data), so one user's data can never be served to another. `"use cache"` is reserved for public, non-personal content. `createClient()` calls `await connection()` first, so no Supabase read ever runs during a prerender or prefetch. | **Approved**                                                                                                  |
| D17 | `patient_profiles` has its own `id`, and `user_id` is a nullable link to an account, so a hospital can register a patient who has no account yet (needed for `staff_recorded` consent). All clinical tables reference `patient_profiles.id`.                                                                                                                                                                                           | **Approved** (2026-12-03). Linking an account to an existing record requires identity verification (Phase 2). |
