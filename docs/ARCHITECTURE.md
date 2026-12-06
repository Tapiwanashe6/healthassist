# HealthAssist AI — Architecture & Implementation Plan

Status: **v2.5: approved, including D18–D26** · Last updated: 2026-12-06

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

| Decision                | Choice                                                                                                                                     | Why                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data access             | A Supabase client using the **user's JWT**, so RLS always applies                                                                          | The secret key (`SUPABASE_SECRET_KEY`) is used in exactly one server-only module (`src/lib/supabase/admin.ts`) and only to send an invitation email, after the database has validated and audited the invitation (D19) |
| Mutations               | **Server Actions** for forms, **Route Handlers** for streaming AI responses and external APIs                                              | Typed and validated forms with little boilerplate; real HTTP endpoints where they're needed                                                                                                                            |
| Sensitive state changes | Postgres `SECURITY DEFINER` **functions** for granting and revoking consent, opening a chart, and cancelling an appointment                | The permission check, the state change and the audit row happen in **one transaction**, so the audit trail can't be skipped                                                                                            |
| Roles                   | Membership tables are the authority. JWT claims are only used for UI routing.                                                              | Revoking a membership takes effect immediately in RLS                                                                                                                                                                  |
| AI state                | Stored in our own database, with `store: false` sent to OpenAI                                                                             | Minimises how much health data a third party keeps                                                                                                                                                                     |
| Validation              | zod at every boundary                                                                                                                      | One schema provides the type, the OpenAI JSON Schema, and runtime validation                                                                                                                                           |
| i18n                    | `next-intl` without locale-prefixed URLs. The locale comes from the user's profile, falling back to a cookie and then the browser setting. | Authenticated app pages don't need locale URLs. Every UI string goes through message catalogs from day one.                                                                                                            |
| Local dev               | Supabase CLI and Docker                                                                                                                    | Migrations are version-controlled, RLS tests run locally, and only fictional data is used                                                                                                                              |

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
| Medical practice                                                    | Doctors must be licensed by the Rwanda Medical and Dental Council. Licences reference a licensing authority from per-country reference data (`licensing_authorities`) and are verified by platform licence verification officers against the official register (D23) before a doctor gets clinical access. Confirm the authority names, registers and acceptable evidence with counsel.                                                                                                                                                                    |
| Health records retention                                            | Retention periods depend on the jurisdiction and are set per country by counsel. They are never hard-coded. The app never hard-deletes clinical records.                                                                                                                                                                                                                                                                                                                                                                                                   |
| AI processing                                                       | Sending patient text to OpenAI is a cross-border transfer and a processing activity. It needs its own explicit consent, which the patient accepts before their first AI consultation.                                                                                                                                                                                                                                                                                                                                                                      |

---

## 4. Roles & identity

A person has **one** account (`auth.users` + `profiles`). Their roles come from relationships:

- **Patient:** has a `patient_profiles` row with a permanent record number (`HA-XXXXXXXX`). A patient can self-register, or a hospital can register them without an account; an account is linked to such a record only after an in-person identity check (D17, D21).
- **Doctor:** has a `doctor_profiles` row and an active `hospital_memberships` row with `role='doctor'`. Doctors are invited by a hospital admin (D19), and **clinical access requires a verified, unexpired licence** (D18). Uploading a licence never verifies it; only a licence verification officer can (D23).
- **Hospital admin:** has a `hospital_memberships` row with `role='admin'`. They run operations and have **no clinical read access by default**.
- **Platform admin:** `profiles.is_platform_admin`. Registers and verifies hospitals, and appoints licence verification officers (never themselves).
- **Licence verification officer (D23):** a platform role held in `licence_verifiers`, scoped to a jurisdiction and independent of any hospital. Officers verify or reject doctors' licences against the official register or the licensing authority, recording the method and evidence. They have no access to patient data.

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

| Table                      | Key columns                                                                                                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jurisdictions`            | see §3                                                                                                                                                                                                                                                                                            |
| `emergency_resources`      | see §3                                                                                                                                                                                                                                                                                            |
| `profiles`                 | `id` (= auth.users.id), `full_name`, `phone`, `preferred_locale`, `jurisdiction_code`, `is_platform_admin`                                                                                                                                                                                        |
| `patient_profiles`         | `id` (the patient identifier every clinical table references), `record_number` (Phase 2, immutable, shown to the patient), `user_id?` (nullable account link, D17; once set it cannot change), `full_name`, `date_of_birth`, `sex_at_birth`, `phone?`, `national_id_hash?`, `emergency_contact_*` |
| `hospitals`                | `id`, `name`, `slug`, `jurisdiction_code`, `status` (`pending`/`active`/`suspended`), `access_session_minutes` (default 480), `emergency_session_minutes` (default 60), `verified_at`                                                                                                             |
| `departments`              | `hospital_id`, `name`                                                                                                                                                                                                                                                                             |
| `hospital_memberships`     | `user_id`, `hospital_id`, `department_id?`, `role` (`admin`/`doctor`), `status` (`invited`/`active`/`suspended`)                                                                                                                                                                                  |
| `doctor_profiles`          | `user_id`, `specialty`. (Phase 1's licence columns moved to `doctor_licences` in Phase 2.)                                                                                                                                                                                                        |
| `care_assignments`         | `patient_id`, `doctor_id`, `hospital_id`, `starts_at`, `ends_at?`, `assigned_by`                                                                                                                                                                                                                  |
| `consent_policies`         | `kind`, `jurisdiction_code`, `locale`, `version`, `title`, `body`, `effective_from`                                                                                                                                                                                                               |
| `policy_acceptances`       | `user_id`, `policy_id`, `action` (`accepted`/`withdrawn`), `created_at`                                                                                                                                                                                                                           |
| `sharing_consents`         | §5.2                                                                                                                                                                                                                                                                                              |
| `sharing_consent_items`    | `consent_id`, `resource_type`, `resource_id?`                                                                                                                                                                                                                                                     |
| `record_access_sessions`   | `id`, `patient_id`, `accessor_id`, `hospital_id`, `basis`, `consent_id?`, `reason?`, `justification?`, `opened_at`, `expires_at`, `closed_at?`                                                                                                                                                    |
| `emergency_access_reviews` | `session_id`, `reviewer_id`, `outcome`, `notes`, `reviewed_at`                                                                                                                                                                                                                                    |
| `audit_logs`               | `actor_id`, `hospital_id?`, `patient_id?`, `action`, `entity`, `entity_id`, `metadata`, `created_at`. **Append-only**, and a trigger blocks UPDATE and DELETE.                                                                                                                                    |
| `notifications`            | `user_id`, `type`, `payload`, `read_at?`                                                                                                                                                                                                                                                          |

`care_assignments` and `hospital_memberships` are created in Phase 1 because the consent functions depend on them. Their management screens come in Phases 2 and 3.

### 6.1a Hospital administration (Phase 2)

| Table                            | Key columns                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor_licences`                | `doctor_id`, `authority_id` (D23), `licence_number`, `licensing_body` (snapshot of the authority's name), `jurisdiction_code`, `issued_on?`, `expires_on` (required), `document_path?` (private bucket, set once, before review), `submitted_by` (the doctor or a hospital admin), `submitted_at`. Created only through `submit_doctor_licence()`. |
| `licence_reviews`                | `licence_id`, `reviewer_id` (a licence verification officer), `decision` (`verified`/`rejected`), `method` and `evidence_reference` (both required to verify), `reason` (required to reject), `reviewed_at`; `hospital_id` only on reviews made before D23. **Append-only**; the latest review decides.                                            |
| `licensing_authorities`          | `jurisdiction_code`, `name`, `abbreviation`, `profession`, `registry_url?`, `active`. Reference data managed by platform admins; adding a country or profession is configuration.                                                                                                                                                                  |
| `licence_verifiers`              | `user_id`, `jurisdiction_code`, `granted_by`, `granted_at`, `revoked_at?`, `revoked_by?`, `revoked_reason?`. Appointed and revoked only through functions; never edited or deleted.                                                                                                                                                                |
| `patient_lookup_attempts`        | `user_id`, `hospital_id`, `succeeded`, `attempted_at`. No client access. Rate limit: 10 failed existing-patient lookups per hour (D20).                                                                                                                                                                                                            |
| `staff_invitations`              | `hospital_id`, `email` (lower-case), `full_name`, `role`, `department_id?`, `status` (`pending`/`accepted`/`revoked`), `invited_by`, `expires_at` (7 days), `accepted_by?`. One pending invitation per hospital and email.                                                                                                                         |
| `hospital_patient_registrations` | `hospital_id`, `patient_id`, `hospital_mrn?` (unique per hospital), `registered_by`, `registered_at`. **Append-only.** Defines which patients a hospital's admins can see.                                                                                                                                                                         |
| `patient_link_codes`             | `patient_id`, `hospital_id`, `code_hash` (sha256, never readable by clients), `issued_by`, `issued_at`, `expires_at` (14 days), `used_at?`, `used_by?`, `revoked_at?`                                                                                                                                                                              |
| `patient_link_attempts`          | `user_id`, `succeeded`, `attempted_at`. Rate limit: 5 failed claims per hour.                                                                                                                                                                                                                                                                      |

Licence status is **derived, never stored**, so access ends exactly at expiry. A daily `pg_cron` job (`record_licence_expiries`) records each expiry once in the audit log and notifies the doctor and their hospitals' admins. Status: `pending` (no review yet), `verified`, `rejected`, or `expired` (verified, but `expires_on` has passed in the jurisdiction's time zone). `private.doctor_has_valid_licence()` is what `is_active_doctor_at()` and the clinician directory use. Licence documents live in the private `licence-documents` bucket under `{doctor_id}/{licence_id}/`, readable only by the doctor and by admins of hospitals the doctor belongs to, through five-minute signed links.

### 6.2 Appointments (Phase 3) — built

| Table              | Key columns                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor_schedules` | `doctor_id`, `hospital_id`, `department_id?`, `weekday` (ISO 1–7), `start_time`, `end_time`, `slot_minutes`, `valid_from`, `valid_to?`, `created_by`, `ended_at?`, `ended_by?`. Hours are never rewritten, only ended; never deleted                                                                                                                  |
| `appointments`     | `patient_id`, `hospital_id`, `department_id?`, `doctor_id?`, `starts_at?`, `ends_at?`, `status` (`requested`/`scheduled`/`checked_in`/`in_progress`/`completed`/`cancelled`/`no_show`), `reason?`, `preferred_date?`, `preferred_period?`, `created_by`, `created_via` (`patient`/`staff`), visit timestamps, `cancelled_by?`, `cancellation_reason?` |

- **No double-booking**, enforced by the database: `btree_gist` exclusion constraints stop a doctor, or a patient, having two overlapping active appointments (`scheduled`, `checked_in`, `in_progress`, `completed`), so even simultaneous bookings cannot both succeed. A doctor's working hours cannot overlap either, at any hospital.
- **Slots are computed, not stored** (`get_available_slots`): schedules minus booked time, in the hospital's timezone, only for doctors who can practise now and only up to their licence's expiry date, at most 31 days at a time.
- **Status machine** in a guard trigger: requested → scheduled | cancelled; scheduled → checked_in | cancelled | no_show; checked_in → in_progress | cancelled | no_show; in_progress → completed. Completed, cancelled and no-show are final. Doctor, time and department change only before the visit starts. Appointments are never deleted.
- **Who does what:** patients request, book open slots and cancel their own (before the start, with a reason); hospital admins create, schedule, reschedule / reassign (D26, reason required), check in (on the day), mark no-show (after the start) and cancel (with a reason); the assigned doctor starts and completes the visit (while able to practise) and may mark a no-show. Clients have SELECT only; every change is a SECURITY DEFINER function that re-checks the caller.
- **Audit:** a trigger writes every creation, status change, reschedule and reassignment with before and after values (status, doctor, start, end). A staff reschedule reason is kept in the log; patients' free text is not.
- **Notifications:** the patient, the doctor(s) and — for requests and patient cancellations — the hospital admins; never the person who made the change.
- **Limits:** at most three open appointments (requests, or booked and not yet started) per patient per hospital; preferred dates up to 90 days ahead; reasons up to 500 characters.
- **Care relationship:** an assigned appointment counts from scheduling until 30 days after completion. It gives the doctor the patient's basic identity only; opening records still needs the patient's consent (`open_patient_chart`). Cancelling ends it.
- **Reason for the visit:** optional and short. It is administrative information seen by the hospital's scheduling staff and the doctor (the patient is told so on the form); clinical detail belongs in the Phase 4 pre-consultation, which hospital admins cannot read (D4).
- **Licence expiry or suspension:** future appointments whose doctor can no longer practise on that date are listed for the admin to reassign ("Needs a new doctor").

### 6.3 Pre-consultation & AI (Phase 4)

`pre_consultations` (with a required `appointment_id` for the shared flow), `pre_consultation_messages`, `pre_consultation_reports` (versioned: `author` = `ai` or `patient`), `urgent_flags`, `reported_symptoms` (with a `body_region` code), `reported_medications`, `reported_allergies`, `reported_conditions`. Before the first AI consultation, the patient must have an active `ai_processing` policy acceptance.

### 6.4 Clinical record (Phases 5–6), append-only

`encounters`, `clinical_notes`, `diagnoses` (ICD-10 optional), `medications` (catalogue), `prescriptions`, `treatment_plans`, `treatment_outcomes` (`reported_by` = `patient` or `clinician`), `allergies` (verified), `investigations`, `documents` (in a private storage bucket under `patients/{patient_id}/`). Corrections go through `amends_id` plus a status change made by a guarded function. These tables have **no UPDATE or DELETE grants**.

### 6.5 Later (Phase 7)

`data_subject_requests` (access, export, rectification, erasure, all subject to retention rules), `messages` (doctor–patient), `retention_rules` (per jurisdiction and record class), and integration clients for the FHIR API.

### 6.6 RLS summary

| Data                               | Patient (self)                                          | Doctor                                                                  | Hospital admin                                                                                   | Platform admin                                                                                            |
| ---------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Own profile                        | read/write                                              | basic identity, if the doctor has a care relationship                   | basic identity of patients at their hospital                                                     | ✗                                                                                                         |
| Patient-reported and clinical data | read (and write reported data)                          | `can_view_patient_record()`                                             | ✗                                                                                                | ✗                                                                                                         |
| Consents                           | read, and grant or revoke **via functions**             | read consents that name them or their hospital                          | read consents for their hospital (metadata only)                                                 | ✗                                                                                                         |
| Access sessions                    | read their own (the access history)                     | read their own                                                          | read their hospital's                                                                            | ✗                                                                                                         |
| Memberships and departments        | ✗                                                       | read their own                                                          | manage their own hospital (memberships only via invitations)                                     | manage all                                                                                                |
| Licences and reviews               | ✗                                                       | read and submit their own; never review                                 | read and submit for doctors of their hospital; never review                                      | read; appoint officers. **Officers** read and review licences in their jurisdiction only, never their own |
| Staff invitations                  | ✗ (invitees see their own via a function)               | ✗                                                                       | create and revoke for their hospital                                                             | admins only                                                                                               |
| Hospital registrations             | read their own                                          | read their hospital's                                                   | read and create for their hospital                                                               | ✗                                                                                                         |
| Link codes                         | ✗ (claim via a function)                                | ✗                                                                       | issue; read metadata only, never the code                                                        | ✗                                                                                                         |
| Doctor schedules                   | ✗ (open slots via a function)                           | read their own                                                          | read; add and end **via functions** (D25)                                                        | ✗                                                                                                         |
| Appointments                       | read their own; request, book, cancel **via functions** | read those assigned to them; start, complete, no-show **via functions** | read their hospital's; create, schedule, reschedule, check in, no-show, cancel **via functions** | ✗                                                                                                         |
| Hospitals, jurisdictions           | read active ones                                        | read                                                                    | read and update their own                                                                        | manage                                                                                                    |
| Audit logs                         | ✗ (they see access history instead)                     | ✗                                                                       | read their hospital's                                                                            | read all                                                                                                  |

---

## 7. Folder structure

```
healthassist-ai/
├─ docs/                       ARCHITECTURE.md · PROGRESS.md · ai-safety.md (Phase 4)
├─ messages/                   en.json · rw.json   (UI strings; rw reviewed by a native speaker)
├─ supabase/
│  ├─ config.jsonc
│  ├─ templates/               auth email templates (token_hash links, D22)
│  ├─ migrations/              timestamped SQL, never edited after merge
│  ├─ seed.sql                 fictional data only (@example.test)
│  └─ tests/                   pgTAP RLS & consent tests
├─ src/
│  ├─ app/
│  │  ├─ (public)/             landing, login, register, password reset
│  │  ├─ auth/                 callback (code exchange) · confirm (email token_hash)
│  │  ├─ onboarding/           policies, invitations, record claim, patient profile
│  │  ├─ patient/              dashboard, consultations, history, medications, appointments, sharing, settings
│  │  ├─ doctor/               dashboard, profile (licences), patients/[id], consultations/[id], schedule
│  │  ├─ admin/                dashboard, doctors/[userId], patients/[id] + new, departments, audit, hospitals + verifiers (platform), appointments
│  │  ├─ verification/         licence verification officers: queue, licences/[id] (D23)
│  │  └─ api/                  pre-consultations/*, documents/*, (v1/fhir later)
│  ├─ components/              ui/ (shadcn) · layout/ · forms/ · admin/ · staff/ · doctor/ · patient/ · provenance/ · consultation/ · timeline/
│  ├─ i18n/                    request config, locale resolution
│  ├─ lib/                     supabase/ (server, browser, admin = secret key) · auth/ · admin/ · errors.ts · env.server.ts · ai/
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

- **Patient onboarding:** register → accept the terms and privacy policy (versioned, for their jurisdiction) → create a health profile, **or** enter a hospital link code and date of birth to connect an existing record.
- **Staff onboarding (Phase 2):** an admin invites a doctor by email → the single-use invitation link (1 hour) opens `/auth/confirm` → the doctor chooses a password → accepts terms → accepts the invitation → the doctor (or the hospital admin on their behalf) submits licence details, authority and document (status `pending`) → a **licence verification officer** checks the official register and verifies it (method, evidence reference, attestation) or rejects it (reason). Clinical access begins only on verification and ends automatically on expiry.
- **Patient registration (Phase 2):** a hospital registers a new patient (no account needed) or registers an existing HealthAssist patient by record number **and** date of birth (D20). To let the patient manage the record, staff check identity in person and issue a single-use link code (D21).
- **Grant (Phase 2):** Sharing & access → choose a hospital or verified doctor → choose all or selected record types → choose a duration → a live summary shows exactly what will be visible, with record counts → tick "I understand" (never pre-ticked) → Share. "Don't share" has equal weight.
- **Appointments (Phase 3):** the patient books an open slot or sends a request (department, preferred date and time of day); at a hospital that doesn't hold their record yet they first see exactly what it will see and agree (D24). Staff create appointments for registered patients, or schedule requests → the hospital admin checks the patient in on the day → the assigned doctor starts and completes the visit. Admins reschedule or reassign in place with a reason (D26). The patient or the admin can cancel, giving a reason.
- **Pre-consultation:** from an upcoming appointment → accept AI processing consent (first time only) → chat → review and edit the report → **preview what will be shared** → share, which creates the consent → the doctor is notified.
- **Doctor:** schedule → open the patient chart (creates an access session) → read the AI report, which is labelled, and any history the patient has consented to share → encounter → notes, diagnoses, prescriptions, plan.
- **Revoke:** Sharing & access → revoke → open sessions end and future access is blocked → the patient sees confirmation.
- **Emergency access (Phase 7):** the doctor asks for emergency access and gives a justification → a short session opens → the patient is notified → an admin review is required.

---

## 10. API surface

Most mutations are Server Actions. HTTP endpoints exist only where they're required:

| Endpoint                                   | Purpose                                                                                         | Phase |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- | ----- |
| `GET /auth/callback`                       | Supabase code exchange                                                                          | 1     |
| `GET /auth/confirm`                        | Verifies email links (`token_hash`): sign-up, recovery, invitations; works across devices (D22) | 2     |
| `POST /api/pre-consultations/:id/messages` | Streamed AI chat                                                                                | 4     |
| `POST /api/pre-consultations/:id/report`   | Generate the structured report                                                                  | 4     |
| `POST /api/documents/upload-url`           | Signed upload URL after an access check                                                         | 6     |
| `/api/v1/fhir/*`                           | Hospital integration                                                                            | 7+    |

Database functions (RPC) handle the consent-critical operations: `grant_sharing_consent`, `revoke_sharing_consent`, `open_patient_chart`, `close_patient_chart`, `can_view_patient_record`, `preview_consent_exposure` (counts are zero until clinical tables exist).

Phase 2 functions (each checks the caller's role itself and writes the audit log): `submit_doctor_licence`, `review_doctor_licence` (officers only), `get_licence_verification_queue`, `grant_licence_verifier`, `revoke_licence_verifier`, `create_staff_invitation`, `revoke_staff_invitation`, `accept_staff_invitation`, `get_my_invitations`, `set_hospital_status`, `register_new_patient`, `register_existing_patient`, `issue_patient_link_code`, `claim_patient_record`, `get_my_consent_detail`, `get_sharing_recipients`.

Phase 3 functions (each re-checks the caller; changes are audited by trigger): `get_available_slots`, `request_appointment`, `book_appointment`, `cancel_appointment`, `create_appointment`, `schedule_appointment`, `update_appointment_status`, `add_doctor_schedule` (several weekdays, all or nothing), `end_doctor_schedule`; read models `get_my_appointments`, `get_hospital_appointments`, `get_doctor_appointments`.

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

| #     | Phase                         | Scope                                                                                                                                                                                                                        | Exit criteria                                                                           |
| ----- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **1** | **Foundation**                | Scaffold, design system, i18n (en plus an rw catalog), layouts, auth, **jurisdiction + identity + consent + access-session + audit schema with RLS and pgTAP tests**, seed, role dashboards, CI                              | §12.1                                                                                   |
| **2** | **Hospital administration**   | Platform admin registers and verifies hospitals. Hospital admins manage departments, invite doctors, verify licences, register patients (with or without accounts) and assign care. Patient UI to grant and revoke consents. | §12.2                                                                                   |
| **3** | **Appointments & assignment** | Schedules, requesting and booking, staff creating appointments, assignment, status tracking, cancellation                                                                                                                    | §12.3                                                                                   |
| 4     | AI pre-consultation           | Chat, safety layers, report, review, share (creating a consent), AI processing consent, evals                                                                                                                                | Evals pass, and a report reaches the assigned doctor                                    |
| 5     | Doctor workspace              | Opening a chart (access session), report review, encounters, notes, diagnoses, prescriptions, plans                                                                                                                          | The patient sees the verified record and the access appears in their history            |
| 6     | Longitudinal record           | Timeline, medications, outcomes, investigations, documents                                                                                                                                                                   | A seeded patient with three hospital visits is shown correctly under each consent scope |
| 7     | Advanced & hardening          | Emergency access workflow, data subject requests, body diagram, notifications, messaging, analytics, full E2E tests, accessibility and security review                                                                       |                                                                                         |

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

### 12.2 Phase 2: Hospital administration (detailed)

1. **Licences (D18, D23):** `doctor_licences` + append-only `licence_reviews`; derived status pending / verified / rejected / expired with an audited daily expiry job; per-country licensing authorities; private document bucket; submission by the doctor or their hospital admin; review only by platform licence verification officers for the jurisdiction, with method, evidence and attestation, or a reason to reject; no self-review.
2. **Invitations (D19):** `staff_invitations`; memberships are created only by accepting an invitation for the caller's confirmed email; the invitation email is sent with the secret key from one server-only module.
3. **Patients (D17, D20, D21):** permanent record numbers; registration without an account; registration of an existing patient by record number + date of birth; admin visibility follows registration; link codes after an in-person identity check, hashed, single-use, expiring, rate-limited.
4. **Consent UI:** grant screen with a live "what you're authorising" summary, record counts, policy text and an unticked confirmation; consent detail with every use; revoke with explicit confirmation; hospitals that hold a record for the patient.
5. **Admin UI:** dashboard (counts, licences awaiting platform verification, activity), doctors, doctor detail (licence history, submit licence information on the doctor's behalf, membership), patients (search, register, detail, care team, link codes, consents to the hospital), departments, activity log, hospital switcher; platform hospitals and licence-officer pages.
6. **Doctor UI:** profile and licence submission (authority, details, document upload); dashboard explains pending, rejected, expired or missing licences.
7. **Verification UI (D23):** officer workspace with the jurisdiction-scoped queue, licence detail (document, register link, hospitals, history) and the verify / reject decision.

**Exit criteria:** (a) an admin invites a doctor, who sets a password, accepts and submits a licence that stays pending until a platform licence verification officer verifies it with recorded evidence; (b) a hospital registers a patient without an account, and the patient later claims the record with a link code; (c) a patient grants and revokes access with a clear summary; (d) every new table has RLS and pgTAP coverage; (e) every new page and action re-checks the role; (f) lint, typecheck, unit, pgTAP, build and Playwright all pass.

### 12.3 Phase 3: Appointments & assignment (detailed)

1. **Schema:** `doctor_schedules`, `appointments` (§6.2), exclusion constraints for doctors, patients and working hours; status machine, audit and notification triggers; RLS read-only for clients.
2. **Patients:** appointments page (upcoming, past, cancel with a reason); book an open slot or send a request; the D24 disclosure and confirmation at a hospital that doesn't hold their record; dashboard card.
3. **Hospital admins:** appointments (day view, requests, needs a new doctor); appointment detail (schedule, reschedule / reassign with a reason, check in, no-show, cancel, full history from the audit log); new appointment for a registered patient (also from the patient page); working hours (D25); dashboard notice.
4. **Doctors:** schedule page (today with start / complete / no-show; next four weeks); dashboard "today" card.

**Exit criteria:** (a) no double-booking, proven by database tests including the constraint itself; (b) every status change is audited with before and after; (c) every new table has RLS and pgTAP coverage; (d) every new page and action re-checks the role; (e) lint, typecheck, unit, pgTAP, build and Playwright all pass, and CI is green.

---

## 13. Decision log

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Status                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| D1  | The patient owns the record. Sharing consent is explicit, per hospital or professional, and either full history or selected records.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | **Approved**                                                                                                  |
| D2  | Append-only clinical and consent records. Revocation stops future access and never deletes records.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | **Approved**                                                                                                  |
| D3  | Three provenance layers in separate tables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Approved                                                                                                      |
| D4  | Hospital admins have no clinical read access                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Approved                                                                                                      |
| D5  | Conversation history stored by us, `store:false` to OpenAI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Approved                                                                                                      |
| D6  | Rule-based red-flag screen runs before the LLM                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Approved                                                                                                      |
| D7  | Server Actions for mutations, Route Handlers for streaming and external APIs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Approved                                                                                                      |
| D8  | Rwanda is the first jurisdiction. Country-specific behaviour lives in configuration tables.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | **Approved**                                                                                                  |
| D9  | English is the primary language and Kinyarwanda is supported. Kinyarwanda medical content needs native-speaker clinical review.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | **Approved**                                                                                                  |
| D10 | Emergency numbers are shown only when verified. Otherwise patients get generic guidance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | **Approved**                                                                                                  |
| D11 | Clinician reads go through access sessions (`open_patient_chart`), so every access is recorded in the same transaction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | **Approved** (new)                                                                                            |
| D12 | Emergency access is a separate basis with justification, time limit, patient notification and admin review                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | **Approved**; workflow in Phase 7                                                                             |
| D13 | Patients can both request and book appointments, staff can create them, and an exclusion constraint prevents double-booking                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | **Approved**                                                                                                  |
| D14 | Consent, access-session and audit schema built in Phase 1, before any clinical data exists                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | **Approved**                                                                                                  |
| D15 | Next.js 16 renamed `middleware.ts` to `proxy.ts` (exported function `proxy`). Session refresh and coarse role routing live in `src/proxy.ts`. Proxy is only a convenience: authorization is enforced again in layouts and Server Actions, and finally by RLS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | **Approved**                                                                                                  |
| D16 | `cacheComponents` is enabled. Any page that reads the session or patient data renders inside a `<Suspense>` boundary and is never cached (no `"use cache"` on code that touches user or patient data), so one user's data can never be served to another. `"use cache"` is reserved for public, non-personal content. `createClient()` calls `await connection()` first, so no Supabase read ever runs during a prerender or prefetch.                                                                                                                                                                                                                                                                                                                                                                             | **Approved**                                                                                                  |
| D17 | `patient_profiles` has its own `id`, and `user_id` is a nullable link to an account, so a hospital can register a patient who has no account yet (needed for `staff_recorded` consent). All clinical tables reference `patient_profiles.id`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | **Approved** (2026-12-03). Linking an account to an existing record requires identity verification (Phase 2). |
| D18 | Licences are separate records (`doctor_licences`) with an append-only review history (`licence_reviews`). Status is derived (pending / verified / rejected / expired), so it can't drift, and expiry ends clinical access without a scheduled job; a daily job only records each expiry in the audit log. Verification must rest on actual evidence (a recorded method and evidence reference, plus an attestation); uploading a document never verifies anything. A later review overrides an earlier one. Who reviews: see D23.                                                                                                                                                                                                                                                                                  | **Approved** (2026-12-03)                                                                                     |
| D19 | Doctors and admins join only through `staff_invitations` sent to the person's email; direct inserts into `hospital_memberships` are revoked, and accepting requires that email to be confirmed. The invitation email is sent with the Supabase secret key from one server-only module, after the database has validated and audited the invitation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                | **Approved** (2026-12-03)                                                                                     |
| D20 | A hospital registers an existing HealthAssist patient using the record number **and** date of birth. Protections against discovery: one generic "not found" answer for any mismatch; record numbers are random (31^8 combinations) and never appear in errors; failed lookups are audited (with the attempted number) and limited to 10 per hour per admin; hospital admins see only patients registered at their hospital, and the patient is notified of every registration.                                                                                                                                                                                                                                                                                                                                     | **Approved** (2026-12-03)                                                                                     |
| D21 | Linking an account to a hospital-created record uses a single-use link code issued after staff check identity in person. Codes come from a cryptographic random source without modulo bias; only a sha256 hash is stored; codes expire after 14 days and issuing a new one cancels older ones; claims need the date of birth, are limited to 5 failures per hour, and every issue, claim, failure and rate-limit event is audited. A record's account link can't be changed once set. Merging duplicate records is deferred.                                                                                                                                                                                                                                                                                       | **Approved** (2026-12-03)                                                                                     |
| D22 | Email links use the `token_hash` flow (`/auth/confirm`, custom templates in `supabase/templates/`) instead of PKCE code exchange, because server-sent invitations have no browser verifier and patients often open emails on a different device. Links are single-use (verified by an end-to-end test), expire after 1 hour (`otp_expiry`), and only redirect to same-site paths. An expired invitation is re-sent by inviting again; the invitation record itself expires after 7 days.                                                                                                                                                                                                                                                                                                                           | **Approved** (2026-12-03)                                                                                     |
| D23 | **Licences are verified at platform level, not by hospitals.** Licence verification officers (`licence_verifiers`) are appointed by platform admins per jurisdiction, are independent of hospitals, and verify against the official register or licensing authority (`licensing_authorities`, per-country reference data so new countries and professions are configuration). Hospital admins may submit licence information for their doctors but cannot review. Officers record method, evidence and decision; rejections need a reason; nobody reviews their own licence or appoints themself; every submission, decision, expiry, appointment and revocation is in the immutable audit log. Direct integration with official registers is a later extension point (a new `method` plus an automated reviewer). | **Approved** (2026-12-03, product owner direction)                                                            |
| D24 | A patient may book at a hospital that doesn't yet hold their record. Before booking they see exactly what that hospital will see (name, date of birth and sex, phone, emergency contact, record number — not health records) and must tick an unticked confirmation; only then are they registered there (audited as `patient.self_registered`). Without the confirmation the database refuses the booking.                                                                                                                                                                                                                                                                                                                                                                                                        | **Approved** (2026-12-06, product owner)                                                                      |
| D25 | Doctors' working hours are set and ended by hospital admins only; doctors read their own. Hours are never rewritten or deleted, only ended, and cannot overlap at any hospital.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | **Approved** (2026-12-06, product owner)                                                                      |
| D26 | Rescheduling or reassigning changes the same appointment in place. A reason is required once an appointment is scheduled, and the audit log keeps the old and new doctor and time with the reason.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | **Approved** (2026-12-06, product owner)                                                                      |
