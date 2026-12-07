-- Clinical record (Phase 5, D31–D35): visit records, diagnoses, prescriptions,
-- verified allergies. Writes need an active verified doctor + care
-- relationship + open chart session; drafts are private to their author;
-- signed records are locked and corrected by amendment; patients see signed
-- records; other hospitals' records need consent; admins see nothing.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(63);

\set alice_user '\'00000000-0000-4000-a000-000000000021\''
\set diane_user '\'00000000-0000-4000-a000-000000000023\''
\set alice      '\'00000000-0000-4000-d000-000000000021\''
\set diane      '\'00000000-0000-4000-d000-000000000023\''
\set keza       '\'00000000-0000-4000-a000-000000000011\''
\set mugisha    '\'00000000-0000-4000-a000-000000000012\''
\set hadmin     '\'00000000-0000-4000-a000-000000000002\''
\set hospital   '\'00000000-0000-4000-b000-000000000001\''
\set hospital_b '\'00000000-0000-4000-b000-0000000000b2\''
\set alice_next '\'00000000-0000-4000-8000-000000000002\''
\set alice_enc  '\'00000000-0000-4000-7000-000000000001\''
\set b_enc      '\'00000000-0000-4000-7000-0000000000b1\''
\set diane_appt '\'00000000-0000-4000-8000-0000000000d1\''

-- Fixtures: Diane is registered with an upcoming appointment with Dr. Keza.
-- Another (fictional) hospital holds a signed visit record for Alice, who has
-- shared her full history with Dr. Keza's hospital (seed).
insert into public.hospital_patient_registrations (hospital_id, patient_id, registered_by) values (:hospital, :diane, :hadmin);
insert into public.appointments (id, patient_id, hospital_id, doctor_id, starts_at, ends_at, status, created_by, created_via) values
  (:diane_appt, :diane, :hospital, :keza, now() + interval '2 days', now() + interval '2 days 30 minutes', 'scheduled', :hadmin, 'staff');
insert into public.hospitals (id, name, slug, jurisdiction_code, status, verified_at)
values (:hospital_b, 'Second Test Hospital (fictional)', 'second-test-hospital', 'RW', 'active', now());
insert into public.encounters (id, patient_id, hospital_id, doctor_id, status, reason_for_visit, assessment, plan,
                               patient_summary, signed_at)
values (:b_enc, :alice, :hospital_b, :mugisha, 'signed', 'Ankle sprain (fictional)', 'Sprain', 'Rest', 'Rest your ankle.', now());

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select is((select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity
            and relname in ('encounters', 'diagnoses', 'prescriptions', 'allergies')), 4, 'every Phase 5 table has RLS');
select ok(not (has_table_privilege('authenticated', 'public.encounters', 'INSERT')
               or has_table_privilege('authenticated', 'public.encounters', 'UPDATE')
               or has_table_privilege('authenticated', 'public.diagnoses', 'INSERT')
               or has_table_privilege('authenticated', 'public.diagnoses', 'DELETE')
               or has_table_privilege('authenticated', 'public.prescriptions', 'INSERT')
               or has_table_privilege('authenticated', 'public.allergies', 'INSERT')),
  'clients cannot write the clinical record directly');

-- ---------------------------------------------------------------------------
-- Reading the seeded record
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.encounters', array[2], 'the patient sees her signed visits at every hospital (D33)');
select results_eq(format('select (select count(*) from public.diagnoses where encounter_id = %L)::int + (select count(*) from public.prescriptions where encounter_id = %L)::int + (select count(*) from public.allergies)::int', :alice_enc, :alice_enc),
  array[3], 'the patient sees her diagnosis, prescription and verified allergy');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.encounters union all select 1 from public.diagnoses union all select 1 from public.allergies',
  'hospital admins read no clinical records (D4)');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.encounters', 'without an open chart a doctor reads no records');

select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.encounters union all select 1 from public.allergies', 'another patient reads nothing');

-- ---------------------------------------------------------------------------
-- Writing needs doctor + care relationship + open chart (D11, D31)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.start_encounter(%L, %L, %L)', :diane, :hospital, :diane_appt),
  '42501', 'chart_session_required', 'a visit record needs an open chart session');
select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.start_encounter(%L, %L)', :diane, :hospital),
  '42501', 'not_an_active_verified_doctor', 'an unverified doctor cannot write records');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.open_patient_chart(:diane::uuid, :hospital::uuid, 'Visit') as diane_session \gset
select is((select basis::text from public.record_access_sessions where id = :'diane_session'), 'own_hospital',
  'without consent the treating doctor works on the own-hospital basis (D31)');
select public.start_encounter(:diane::uuid, :hospital::uuid, :diane_appt::uuid) as enc \gset
select isnt(:'enc'::uuid, null::uuid, 'the doctor starts a visit record for the appointment');
select is(public.start_encounter(:diane::uuid, :hospital::uuid, :diane_appt::uuid), :'enc'::uuid,
  'starting again returns the same draft');
select throws_ok(format('select public.start_encounter(%L, %L, %L)', :diane, :hospital, :alice_next),
  '22023', 'appointment_not_for_encounter', 'another patient''s appointment cannot be used');
select is((select reason_for_visit from public.encounters where id = :'enc'), null,
  'the draft starts from the appointment reason (none here)');

-- ---------------------------------------------------------------------------
-- Drafts are private to their author (D32)
-- ---------------------------------------------------------------------------
select isnt_empty(format('select 1 from public.encounters where id = %L', :'enc'), 'the author sees the draft');
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.encounters where id = %L', :'enc'), 'the patient does not see a draft');
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.encounters where id = %L', :'enc'), 'an admin does not see a draft');

-- ---------------------------------------------------------------------------
-- Content, diagnoses, allergies, prescriptions (D34, D35)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.save_encounter_draft(%L, 'Sore throat (fictional)', 'Three days', 'Red throat',
  'Likely viral pharyngitis', 'Fluids and rest', 'Return if worse', null)$$, :'enc'), 'the author saves the draft');
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.save_encounter_draft(%L, 'x', null, null, null, null, null, null)$$, :'enc'),
  '42501', 'encounter_not_found', 'nobody else can edit the draft');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.add_diagnosis(%L, 'Acute pharyngitis', 'j02.9', 'provisional')$$, :'enc'),
  'a diagnosis with an ICD-10 code is added');
select is((select icd10_code from public.diagnoses where encounter_id = :'enc'), 'J02.9', 'the code is normalised to upper case');
select throws_ok(format($$select public.add_diagnosis(%L, 'Something', 'XYZ')$$, :'enc'),
  '22023', 'invalid_icd10_code', 'a malformed ICD-10 code is refused');
select throws_ok(format($$select public.add_diagnosis(%L, ' ')$$, :'enc'),
  '22023', 'invalid_diagnosis', 'an empty diagnosis is refused');

select lives_ok(format($$select public.record_allergy(%L, %L, 'Penicillin', 'Hives', 'severe')$$, :diane, :hospital),
  'the doctor records a verified allergy');
select throws_ok(format($$select public.add_prescription(%L, 'Amoxicillin 500 mg capsules', 'By mouth', 'Three times daily')$$, :'enc'),
  '22023', 'allergy_conflict', 'prescribing a penicillin to a penicillin-allergic patient raises a warning');
select lives_ok(format($$select public.add_prescription(%L, 'Amoxicillin 500 mg capsules', 'By mouth', 'Three times daily',
  null, '5 days', null, null, true)$$, :'enc'), 'the doctor can go ahead after acknowledging the warning');
select is((select array_to_string(allergy_matches, ',') || '/' || allergy_acknowledged::text from public.prescriptions
           where encounter_id = :'enc' and medicine like 'Amoxicillin%'), 'Penicillin/true',
  'the acknowledged allergy match is recorded with the prescription');
select public.add_prescription(:'enc'::uuid, 'Paracetamol', 'By mouth', 'Every 6 hours as needed') as para \gset
select is((select cardinality(allergy_matches) from public.prescriptions where id = :'para'), 0, 'an unrelated medicine has no warning');
select lives_ok(format($$select public.remove_encounter_item(%L, 'prescription', %L)$$, :'enc', :'para'),
  'a draft''s prescription can be removed');
select results_eq(format('select count(*)::int from public.prescriptions where encounter_id = %L', :'enc'), array[1],
  'one prescription remains');

-- ---------------------------------------------------------------------------
-- Signing (D32)
-- ---------------------------------------------------------------------------
select throws_ok(format('select public.sign_encounter(%L)', :'enc'),
  '22023', 'encounter_incomplete', 'a record without a summary for the patient cannot be signed');
select lives_ok(format($$select public.save_encounter_draft(%L, 'Sore throat (fictional)', 'Three days', 'Red throat',
  'Likely viral pharyngitis', 'Fluids and rest', 'Return if worse', 'Your throat infection should settle in a few days.')$$, :'enc'),
  'the summary for the patient is added');
select lives_ok(format('select public.sign_encounter(%L)', :'enc'), 'the author signs the record');
select throws_ok(format($$select public.save_encounter_draft(%L, 'x', null, null, null, null, null, null)$$, :'enc'),
  '22023', 'encounter_not_editable', 'a signed record cannot be edited');
select throws_ok(format($$select public.add_diagnosis(%L, 'Later idea')$$, :'enc'),
  '22023', 'encounter_not_editable', 'nothing can be added to a signed record');

reset role;
select throws_ok(format($$update public.encounters set plan = 'changed' where id = %L$$, :'enc'),
  'P0001', null, 'even the database owner cannot change a signed record');
select throws_ok(format($$delete from public.diagnoses where encounter_id = %L$$, :'enc'),
  'P0001', null, 'a signed record''s diagnoses cannot be deleted');
select isnt_empty(format($$select 1 from public.notifications where user_id = %L and type = 'encounter.signed'
                           and payload ->> 'encounter_id' = %L$$, :diane_user, :'enc'), 'the patient is notified');
select isnt_empty(format($$select 1 from public.audit_logs where action = 'encounter.signed' and entity_id = %L$$, :'enc'),
  'signing is audited');
select isnt_empty(format($$select 1 from public.audit_logs where action = 'diagnoses.insert' and patient_id = %L$$, :diane),
  'adding a diagnosis is audited');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format($$select (select count(*) from public.encounters where id = %L)::int
                                + (select count(*) from public.diagnoses where encounter_id = %L)::int
                                + (select count(*) from public.prescriptions where encounter_id = %L)::int
                                + (select count(*) from public.allergies)::int$$, :'enc', :'enc', :'enc'),
  array[4], 'the patient now sees the signed visit, diagnosis, prescription and allergy');
select results_eq($$select record_count from public.preview_consent_exposure('full_history') where resource_type = 'encounter'$$,
  array[1], '"review before sharing" counts the signed visit');

-- ---------------------------------------------------------------------------
-- Amendments (D32)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.amend_encounter(%L, 'no')$$, :'enc'),
  '22023', 'amendment_reason_required', 'an amendment needs a reason');
select public.close_patient_chart(:'diane_session'::uuid);
select throws_ok(format($$select public.amend_encounter(%L, 'Wrong duration')$$, :'enc'),
  '42501', 'chart_session_required', 'amending needs an open chart session');
select public.open_patient_chart(:diane::uuid, :hospital::uuid, 'Correction') as diane_session \gset
select public.amend_encounter(:'enc'::uuid, 'Plan should include salt-water gargles') as amend \gset
select results_eq(format($$select (select count(*) from public.diagnoses where encounter_id = %L)::text || '/'
                                || (select count(*) from public.prescriptions where encounter_id = %L)::text$$, :'amend', :'amend'),
  array['1/1'], 'the amendment starts as a copy with the diagnoses and prescriptions');
select throws_ok(format($$select public.amend_encounter(%L, 'Another change')$$, :'enc'),
  '22023', 'amendment_in_progress', 'only one amendment at a time');

select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format($$select status::text from public.encounters where id in (%L, %L)$$, :'enc', :'amend'),
  array['signed'], 'the patient keeps seeing the signed version while the amendment is a draft');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.save_encounter_draft(%L, 'Sore throat (fictional)', 'Three days', 'Red throat',
  'Likely viral pharyngitis', 'Fluids, rest and salt-water gargles', 'Return if worse',
  'Your throat infection should settle in a few days. Gargle with warm salty water.')$$, :'amend'), 'the amendment is edited');
select lives_ok(format('select public.sign_encounter(%L)', :'amend'), 'the amendment is signed');

select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format($$select status::text || ':' || coalesce(amendment_reason, '-') from public.encounters
                           where id in (%L, %L) order by amends_id nulls first$$, :'enc', :'amend'),
  array['superseded:-', 'signed:Plan should include salt-water gargles'],
  'the old version stays, marked superseded; the new one carries the reason');
select results_eq($$select record_count from public.preview_consent_exposure('full_history') where resource_type = 'encounter'$$,
  array[1], 'only the current version is counted');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.amend_encounter(%L, 'Old version')$$, :'enc'),
  '22023', 'encounter_not_editable', 'a superseded version cannot be amended');

-- ---------------------------------------------------------------------------
-- Discarding a walk-in draft
-- ---------------------------------------------------------------------------
select public.start_encounter(:diane::uuid, :hospital::uuid) as walkin \gset
select lives_ok(format('select public.discard_encounter_draft(%L)', :'walkin'), 'an unwanted draft is discarded');
select is_empty(format('select 1 from public.encounters where id = %L', :'walkin'), 'a discarded draft is hidden');

-- ---------------------------------------------------------------------------
-- Other hospitals' records need consent; own records stay (D31)
-- ---------------------------------------------------------------------------
select public.open_patient_chart(:alice::uuid, :hospital::uuid, 'Follow-up') as alice_session \gset
select results_eq(format($$select count(*)::int from public.encounters where id in (%L, %L)$$, :alice_enc, :b_enc),
  array[2], 'with Alice''s full-history consent the doctor sees both hospitals'' visits');
select results_eq(format($$select string_agg(medicine, ',') from public.prescriptions where encounter_id = %L$$, :alice_enc),
  array['Amlodipine'], 'and their prescriptions');
select is(array_to_string((select private.prescription_allergy_matches(:alice::uuid, 'Co-trimoxazole 960 mg')), ','),
  'Sulfa drugs (fictional)', 'a sulfa-class medicine matches a sulfa allergy');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok('select public.revoke_sharing_consent((select id from public.sharing_consents where status = ''active'' limit 1), ''Testing'')',
  'Alice stops sharing her history');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.encounters where patient_id = %L', :alice),
  'revocation closes the session: none of Alice''s records are readable');
select public.open_patient_chart(:alice::uuid, :hospital::uuid, 'Follow-up') as alice_session2 \gset
select results_eq(format($$select id from public.encounters where id in (%L, %L)$$, :alice_enc, :b_enc),
  format($$select %L::uuid$$, :alice_enc), 'reopened on the own-hospital basis: only this hospital''s visit remains');
select isnt_empty(format('select 1 from public.diagnoses where encounter_id = %L', :alice_enc),
  'the hospital''s own diagnosis stays readable to its treating doctor');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
select results_eq(format('select full_name from public.get_record_authors(array[%L, %L]::uuid[])', :keza, :alice_user),
  array['Dr. Amina Keza'], 'author names resolve for doctors only');
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.record_allergy(%L, %L, 'Latex')$$, :alice, :hospital),
  '42501', 'not_an_active_verified_doctor', 'an admin cannot record clinical data');

select * from finish();
rollback;
