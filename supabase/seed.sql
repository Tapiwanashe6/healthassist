-- =============================================================================
-- LOCAL DEVELOPMENT SEED — FICTIONAL DATA ONLY
--
-- Every person, hospital and record below is invented. Emails use the reserved
-- `.example.test` domain. Never load this file into a production database.
--
-- All seeded accounts share one local-only password: HealthAssist-Dev1
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Jurisdiction: Rwanda. No emergency phone numbers are seeded (D10): someone
-- must add and verify them deliberately.
-- -----------------------------------------------------------------------------
insert into public.jurisdictions (code, name, default_locale, supported_locales, timezone,
                                  licensing_body, data_protection_authority)
values ('RW', 'Rwanda', 'en', array['en', 'rw'], 'Africa/Kigali',
        'Rwanda Medical and Dental Council', 'National Cyber Security Authority (NCSA)');

-- Generic guidance shown when no verified number exists.
insert into public.emergency_resources (jurisdiction_code, label, instructions)
values ('RW', 'General emergency guidance', jsonb_build_object(
  'en', 'If you think this may be an emergency, go to the nearest health facility or emergency department now, or ask someone nearby to help you get there.'
));

-- -----------------------------------------------------------------------------
-- Policy texts. DRAFTS — not reviewed by legal counsel. Replace before any
-- real patient uses the system.
-- -----------------------------------------------------------------------------
insert into public.consent_policies (kind, jurisdiction_code, locale, version, title, summary, body, effective_from)
values
  ('terms', 'RW', 'en', 1, 'Terms of use (draft)',
   'HealthAssist AI helps you prepare for consultations. It does not give medical advice, diagnose or prescribe.',
   'DRAFT FOR DEVELOPMENT ONLY. Not reviewed by legal counsel. HealthAssist AI is a tool that helps you organise and share health information with healthcare professionals. It does not replace professional medical advice, diagnosis or treatment. In an emergency, go to the nearest health facility immediately.',
   now() - interval '1 day'),
  ('privacy', 'RW', 'en', 1, 'Privacy notice (draft)',
   'Your health information is sensitive personal data. We only share it with the hospitals and doctors you choose, and you can see every time it is accessed.',
   'DRAFT FOR DEVELOPMENT ONLY. Not reviewed by legal counsel. This notice will describe how personal and health data is processed under Law No. 058/2021 on the protection of personal data and privacy, including your rights of access, rectification, objection and erasure, and how to contact us.',
   now() - interval '1 day'),
  ('ai_processing', 'RW', 'en', 1, 'AI-assisted pre-consultation (draft)',
   'Your answers are processed by an AI service outside Rwanda to help prepare a summary for your doctor. The AI does not diagnose you.',
   'DRAFT FOR DEVELOPMENT ONLY. Not reviewed by legal counsel. To prepare your pre-consultation summary, the text you type is sent to an AI provider. This may involve transferring data outside Rwanda. You can choose not to use the AI assistant.',
   now() - interval '1 day'),
  ('record_sharing', 'RW', 'en', 1, 'Sharing your health record (draft)',
   'You choose who can see your health history. You can stop sharing at any time; records a hospital must legally keep stay with that hospital.',
   'DRAFT FOR DEVELOPMENT ONLY. Not reviewed by legal counsel. When you share your record, the hospital or doctor you choose can view it while you have an active care relationship with them. Every access is recorded and shown to you. You can revoke sharing at any time.',
   now() - interval '1 day');

-- -----------------------------------------------------------------------------
-- Accounts (auth.users + auth.identities). The on_auth_user_created trigger
-- creates each profile row.
-- -----------------------------------------------------------------------------
create temporary table seed_users (id uuid, email text, full_name text);
insert into seed_users values
  ('00000000-0000-4000-a000-000000000001', 'platform.admin@example.test', 'Grace Platform-Admin'),
  ('00000000-0000-4000-a000-000000000002', 'hospital.admin@inzira.example.test', 'Eric Hospital-Admin'),
  ('00000000-0000-4000-a000-000000000003', 'licence.officer@example.test', 'Claudine Licence-Officer'),
  ('00000000-0000-4000-a000-000000000011', 'dr.keza@inzira.example.test', 'Dr. Amina Keza'),
  ('00000000-0000-4000-a000-000000000012', 'dr.mugisha@inzira.example.test', 'Dr. Jean-Paul Mugisha'),
  ('00000000-0000-4000-a000-000000000021', 'patient.alice@example.test', 'Alice Uwimana'),
  ('00000000-0000-4000-a000-000000000022', 'patient.samuel@example.test', 'Samuel Habimana'),
  ('00000000-0000-4000-a000-000000000023', 'patient.diane@example.test', 'Diane Ingabire');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt('HealthAssist-Dev1', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', u.full_name, 'preferred_locale', 'en'),
  now(), now(), '', '', '', ''
from seed_users u;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now(), now(), now()
from seed_users u;

update public.profiles set is_platform_admin = true
where id = '00000000-0000-4000-a000-000000000001';

-- Seeded users have accepted the current terms and privacy notice.
insert into public.policy_acceptances (user_id, policy_id, action)
select u.id, p.id, 'accepted'
from seed_users u
cross join public.consent_policies p
where p.kind in ('terms', 'privacy');

-- -----------------------------------------------------------------------------
-- Hospital (fictional), departments, memberships
-- -----------------------------------------------------------------------------
insert into public.hospitals (id, name, slug, jurisdiction_code, status, verified_at, verified_by)
values ('00000000-0000-4000-b000-000000000001', 'Inzira Demo Hospital (fictional)', 'inzira-demo',
        'RW', 'active', now(), '00000000-0000-4000-a000-000000000001');

insert into public.departments (id, hospital_id, name) values
  ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-b000-000000000001', 'Internal Medicine'),
  ('00000000-0000-4000-c000-000000000002', '00000000-0000-4000-b000-000000000001', 'Paediatrics'),
  ('00000000-0000-4000-c000-000000000003', '00000000-0000-4000-b000-000000000001', 'Outpatient Clinic');

insert into public.hospital_memberships (user_id, hospital_id, department_id, role, status, invited_by) values
  ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-b000-000000000001', null, 'admin', 'active',
   '00000000-0000-4000-a000-000000000001'),
  ('00000000-0000-4000-a000-000000000011', '00000000-0000-4000-b000-000000000001',
   '00000000-0000-4000-c000-000000000001', 'doctor', 'active', '00000000-0000-4000-a000-000000000002'),
  ('00000000-0000-4000-a000-000000000012', '00000000-0000-4000-b000-000000000001',
   '00000000-0000-4000-c000-000000000003', 'doctor', 'active', '00000000-0000-4000-a000-000000000002');

-- Dr. Keza holds a verified licence; Dr. Mugisha's is awaiting verification
-- (shows the "pending" state and has no clinical access).
insert into public.doctor_profiles (user_id, specialty) values
  ('00000000-0000-4000-a000-000000000011', 'Internal Medicine'),
  ('00000000-0000-4000-a000-000000000012', 'General Practice');

-- Licensing authority (reference data; confirm names and registers with counsel,
-- ARCHITECTURE §3) and a platform licence verification officer for RW (D23).
insert into public.licensing_authorities (id, jurisdiction_code, name, abbreviation, profession) values
  ('00000000-0000-4000-f000-000000000001', 'RW', 'Rwanda Medical and Dental Council', 'RMDC', 'medicine');

insert into public.licence_verifiers (user_id, jurisdiction_code, granted_by) values
  ('00000000-0000-4000-a000-000000000003', 'RW', '00000000-0000-4000-a000-000000000001');

insert into public.doctor_licences (id, doctor_id, licence_number, licensing_body, authority_id, jurisdiction_code,
                                    issued_on, expires_on, submitted_by) values
  ('00000000-0000-4000-e000-000000000011', '00000000-0000-4000-a000-000000000011', 'DEMO-RMDC-0001',
   'Rwanda Medical and Dental Council', '00000000-0000-4000-f000-000000000001', 'RW',
   current_date - 200, current_date + 165, '00000000-0000-4000-a000-000000000011'),
  ('00000000-0000-4000-e000-000000000012', '00000000-0000-4000-a000-000000000012', 'DEMO-RMDC-0002',
   'Rwanda Medical and Dental Council', '00000000-0000-4000-f000-000000000001', 'RW',
   current_date - 30, current_date + 335, '00000000-0000-4000-a000-000000000002');

insert into public.licence_reviews (licence_id, reviewer_id, decision, method, evidence_reference) values
  ('00000000-0000-4000-e000-000000000011', '00000000-0000-4000-a000-000000000003',
   'verified', 'registry_lookup', 'Fictional register entry DEMO-RMDC-0001');

-- A second, pending hospital for the platform-admin verification flow.
insert into public.hospitals (id, name, slug, jurisdiction_code, status)
values ('00000000-0000-4000-b000-000000000002', 'Umucyo Demo Clinic (fictional)', 'umucyo-demo', 'RW', 'pending');

-- -----------------------------------------------------------------------------
-- Patients (fictional)
-- -----------------------------------------------------------------------------
insert into public.patient_profiles (id, user_id, record_number, full_name, date_of_birth, sex_at_birth, created_by) values
  ('00000000-0000-4000-d000-000000000021', '00000000-0000-4000-a000-000000000021', 'HA-AXR7K2M9', 'Alice Uwimana',
   '1988-04-12', 'female', '00000000-0000-4000-a000-000000000021'),
  ('00000000-0000-4000-d000-000000000022', '00000000-0000-4000-a000-000000000022', 'HA-SMH4P8Q3', 'Samuel Habimana',
   '1975-09-30', 'male', '00000000-0000-4000-a000-000000000022'),
  ('00000000-0000-4000-d000-000000000023', '00000000-0000-4000-a000-000000000023', 'HA-DGN5T6W2', 'Diane Ingabire',
   '2001-01-05', 'female', '00000000-0000-4000-a000-000000000023'),
  -- Registered by the hospital; no HealthAssist account yet.
  ('00000000-0000-4000-d000-000000000024', null, 'HA-JBN9K3R7', 'Jean Bosco Nkurunziza',
   '1962-11-20', 'male', '00000000-0000-4000-a000-000000000002');

-- Alice, Samuel and Jean Bosco hold records at Inzira. Diane self-registered
-- and is not registered at any hospital.
insert into public.hospital_patient_registrations (hospital_id, patient_id, hospital_mrn, registered_by) values
  ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-d000-000000000021', 'INZ-000101', '00000000-0000-4000-a000-000000000002'),
  ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-d000-000000000022', 'INZ-000102', '00000000-0000-4000-a000-000000000002'),
  ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-d000-000000000024', 'INZ-000103', '00000000-0000-4000-a000-000000000002');

-- Alice and Samuel are in Dr. Keza's care. Diane has no care relationship.
insert into public.care_assignments (patient_id, doctor_id, hospital_id, assigned_by) values
  ('00000000-0000-4000-d000-000000000021', '00000000-0000-4000-a000-000000000011',
   '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-000000000002'),
  ('00000000-0000-4000-d000-000000000022', '00000000-0000-4000-a000-000000000011',
   '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-000000000002');

-- Alice has shared her full history with the hospital; Samuel has not shared.
insert into public.sharing_consents (patient_id, grantee_hospital_id, scope, policy_id, created_via, created_by)
select '00000000-0000-4000-d000-000000000021', '00000000-0000-4000-b000-000000000001', 'full_history',
       p.id, 'patient_portal', '00000000-0000-4000-a000-000000000021'
from public.consent_policies p
where p.kind = 'record_sharing' and p.jurisdiction_code = 'RW' and p.locale = 'en' and p.version = 1;

insert into public.policy_acceptances (user_id, policy_id, action)
select '00000000-0000-4000-a000-000000000021', p.id, 'accepted'
from public.consent_policies p
where p.kind = 'record_sharing' and p.jurisdiction_code = 'RW' and p.locale = 'en' and p.version = 1;

-- Phase 3: weekly hours (set by the hospital admin, D25). Dr. Mugisha's
-- licence is still pending, so his hours offer no bookable slots.
insert into public.doctor_schedules (id, doctor_id, hospital_id, department_id, weekday, start_time, end_time,
                                     slot_minutes, valid_from, created_by)
select ('00000000-0000-4000-9000-0000000001' || lpad(wd::text, 2, '0'))::uuid,
       '00000000-0000-4000-a000-000000000011'::uuid, '00000000-0000-4000-b000-000000000001'::uuid,
       '00000000-0000-4000-c000-000000000001'::uuid, wd::smallint, time '08:00', time '12:00', 30, current_date - 30,
       '00000000-0000-4000-a000-000000000002'::uuid
from generate_series(1, 5) as wd
union all
select ('00000000-0000-4000-9000-0000000002' || lpad(wd::text, 2, '0'))::uuid,
       '00000000-0000-4000-a000-000000000012', '00000000-0000-4000-b000-000000000001',
       '00000000-0000-4000-c000-000000000003', wd, '13:00', '16:00', 20, current_date - 30,
       '00000000-0000-4000-a000-000000000002'
from generate_series(1, 5) as wd;

-- Appointments (times in Africa/Kigali): Alice has a completed visit last week
-- and one booked next Tuesday 09:00 with Dr. Keza; Samuel has an open request.
insert into public.appointments (id, patient_id, hospital_id, department_id, doctor_id, starts_at, ends_at, status,
                                 reason, created_by, created_via, checked_in_at, started_at, completed_at, created_at)
values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-d000-000000000021',
   '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-c000-000000000001',
   '00000000-0000-4000-a000-000000000011',
   (date_trunc('week', current_date - 7)::date + 2 + time '10:00') at time zone 'Africa/Kigali',
   (date_trunc('week', current_date - 7)::date + 2 + time '10:30') at time zone 'Africa/Kigali',
   'completed', 'Blood pressure review (fictional)', '00000000-0000-4000-a000-000000000002', 'staff',
   (date_trunc('week', current_date - 7)::date + 2 + time '09:50') at time zone 'Africa/Kigali',
   (date_trunc('week', current_date - 7)::date + 2 + time '10:02') at time zone 'Africa/Kigali',
   (date_trunc('week', current_date - 7)::date + 2 + time '10:25') at time zone 'Africa/Kigali',
   now() - interval '14 days'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-d000-000000000021',
   '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-c000-000000000001',
   '00000000-0000-4000-a000-000000000011',
   (date_trunc('week', current_date + 7)::date + 1 + time '09:00') at time zone 'Africa/Kigali',
   (date_trunc('week', current_date + 7)::date + 1 + time '09:30') at time zone 'Africa/Kigali',
   'scheduled', 'Follow-up visit (fictional)', '00000000-0000-4000-a000-000000000002', 'staff',
   null, null, null, now() - interval '2 days');

insert into public.appointments (id, patient_id, hospital_id, department_id, status, reason, preferred_date,
                                 preferred_period, created_by, created_via)
values
  ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-d000-000000000022',
   '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-c000-000000000001', 'requested',
   'Routine check-up (fictional)', current_date + 5, 'morning', '00000000-0000-4000-a000-000000000022', 'patient');

-- -----------------------------------------------------------------------------
-- Clinical record (Phase 5): Alice's completed blood-pressure visit with
-- Dr. Keza, signed, with a diagnosis, a prescription and a verified allergy.
-- All fictional.
-- -----------------------------------------------------------------------------
insert into public.encounters (id, patient_id, hospital_id, doctor_id, appointment_id, status, reason_for_visit, history,
                               examination, assessment, plan, follow_up, patient_summary, started_at, signed_at, created_at)
select '00000000-0000-4000-7000-000000000001', a.patient_id, a.hospital_id, a.doctor_id, a.id, 'signed',
       'Blood pressure review (fictional)',
       'Known raised blood pressure for one year. Occasional morning headaches. No chest pain or breathlessness.',
       'BP 148/94 seated, repeated 146/92. Heart sounds normal. No ankle swelling.',
       'Blood pressure above target on lifestyle measures alone.',
       'Start amlodipine. Reduce salt; walk 30 minutes most days. Home BP readings if possible.',
       'Review in 4 weeks with BP readings.',
       'Your blood pressure is still higher than we would like, so we are starting a daily tablet (amlodipine). Please cut down on salt, keep walking, and come back in 4 weeks.',
       a.started_at, a.completed_at, a.started_at
from public.appointments a where a.id = '00000000-0000-4000-8000-000000000001';

insert into public.diagnoses (id, encounter_id, patient_id, hospital_id, description, icd10_code, status, created_by, created_at)
select '00000000-0000-4000-6000-000000000001', e.id, e.patient_id, e.hospital_id, 'Essential hypertension', 'I10',
       'confirmed', e.doctor_id, e.signed_at
from public.encounters e where e.id = '00000000-0000-4000-7000-000000000001';

insert into public.prescriptions (id, encounter_id, patient_id, hospital_id, medicine, strength, route, frequency,
                                  duration, quantity, instructions, created_by, created_at)
select '00000000-0000-4000-5000-000000000001', e.id, e.patient_id, e.hospital_id, 'Amlodipine', '5 mg', 'By mouth',
       'Once daily', '30 days', '30 tablets', 'Take in the morning.', e.doctor_id, e.signed_at
from public.encounters e where e.id = '00000000-0000-4000-7000-000000000001';

insert into public.allergies (id, patient_id, hospital_id, substance, reaction, severity, encounter_id, recorded_by, created_at)
select '00000000-0000-4000-4000-000000000001', e.patient_id, e.hospital_id, 'Sulfa drugs (fictional)', 'Itchy rash',
       'moderate', e.id, e.doctor_id, e.signed_at
from public.encounters e where e.id = '00000000-0000-4000-7000-000000000001';

drop table seed_users;
