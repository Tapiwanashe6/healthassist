-- Hospital patient registration, record numbers and account linking.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(29);

\set alice_user '\'00000000-0000-4000-a000-000000000021\''
\set diane_user '\'00000000-0000-4000-a000-000000000023\''
\set alice      '\'00000000-0000-4000-d000-000000000021\''
\set diane      '\'00000000-0000-4000-d000-000000000023\''
\set jbosco     '\'00000000-0000-4000-d000-000000000024\''
\set keza       '\'00000000-0000-4000-a000-000000000011\''
\set hadmin     '\'00000000-0000-4000-a000-000000000002\''
\set hospital   '\'00000000-0000-4000-b000-000000000001\''
\set claimer    '\'00000000-0000-4000-a000-0000000000c1\''

reset role;
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', :claimer, 'authenticated', 'authenticated', 'jbosco@example.test', now(), '{}');

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Registering new and existing patients
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select set_config('test.new', public.register_new_patient(:hospital::uuid, 'Walk-in Patient', '1990-02-03', 'female',
  null, 'INZ-000999')::text, true);
select matches((select record_number from public.patient_profiles where id = current_setting('test.new')::uuid),
  '^HA-[2-9A-HJKMNP-Z]{8}$', 'a new record gets a HealthAssist record number');
select is((select user_id from public.patient_profiles where id = current_setting('test.new')::uuid), null,
  'a hospital-created record needs no account');
select throws_ok($$select public.register_new_patient('00000000-0000-4000-b000-000000000001', 'Dup MRN', '1990-01-01', 'male', null, 'INZ-000999')$$,
  '23505', null, 'hospital MRNs are unique within the hospital');

select is_empty(format('select 1 from public.patient_profiles where id = %L', :diane),
  'admins cannot see patients not registered at their hospital');
select is(public.register_existing_patient(:hospital::uuid, 'HA-DGN5T6W2', '1999-01-01') ->> 'error', 'patient_not_found',
  'record number with the wrong date of birth is refused');
select is(public.register_existing_patient(:hospital::uuid, 'HA-ZZZZZZZZ', '2001-01-05') ->> 'error', 'patient_not_found',
  'an unknown record number gives the same answer (no discovery)');
select lives_ok(format($$select public.register_existing_patient(%L, 'ha-dgn5t6w2', '2001-01-05')$$, :hospital),
  'record number + date of birth registers an existing patient');
select isnt_empty(format('select 1 from public.patient_profiles where id = %L', :diane),
  'once registered, the admin can see the patient');
select is(public.register_existing_patient(:hospital::uuid, 'HA-DGN5T6W2', '2001-01-05') ->> 'error', 'already_registered',
  'a patient is registered once per hospital');
select throws_ok('select 1 from public.patient_lookup_attempts', '42501', null, 'clients cannot read lookup attempts');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$select public.register_new_patient('00000000-0000-4000-b000-000000000001', 'Someone', '1990-01-01', 'male')$$,
  '42501', 'not_hospital_admin', 'doctors cannot register patients');

select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty($$select 1 from public.notifications where type = 'patient.registered_at_hospital'$$,
  'the patient is told when a hospital registers them');
select results_eq('select count(*)::int from public.hospital_patient_registrations', array[1],
  'patients see which hospitals hold a record for them');

-- ---------------------------------------------------------------------------
-- Demographics ownership
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.update_unlinked_patient(%L, 'Jean Bosco Nkurunziza', '1962-11-20', 'male', '+250700000000')$$, :jbosco),
  'admins maintain demographics of records without an account');
select throws_ok(format($$select public.update_unlinked_patient(%L, 'Alice Uwimana', '1990-01-01', 'female')$$, :alice),
  '42501', 'patient_owns_details', 'admins cannot edit a patient who owns their account');

-- ---------------------------------------------------------------------------
-- Link codes
-- ---------------------------------------------------------------------------
select throws_ok(format('select public.issue_patient_link_code(%L, %L)', :alice, :hospital),
  '22023', 'already_linked', 'no link code for a record that already has an account');
select set_config('test.code', public.issue_patient_link_code(:jbosco::uuid, :hospital::uuid), true);
select matches(current_setting('test.code'), '^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$', 'link code format');
select throws_ok('select code_hash from public.patient_link_codes', '42501', null, 'admins cannot read code hashes');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.claim_patient_record(current_setting('test.code'), '1962-11-20') ->> 'error', 'already_has_record',
  'an account that already has a record cannot claim another');

select set_config('request.jwt.claims', json_build_object('sub', :claimer, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.claim_patient_record(current_setting('test.code'), '1962-11-21') ->> 'error', 'invalid_link_code',
  'the wrong date of birth is refused');
select is(public.claim_patient_record(lower(current_setting('test.code')), '1962-11-20') ->> 'ok', 'true',
  'the right code and date of birth link the account');
select results_eq('select id::text from public.patient_profiles', array[:jbosco::text],
  'the claimer now sees their hospital-created record');
select is(public.claim_patient_record(current_setting('test.code'), '1962-11-20') ->> 'error', 'already_has_record',
  'a code works once');

-- Rate limiting: five failures in an hour block further attempts.
reset role;
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '00000000-0000-4000-a000-0000000000c2', 'authenticated', 'authenticated', 'guess@example.test', now(), '{}');
insert into public.patient_link_attempts (user_id, succeeded)
select '00000000-0000-4000-a000-0000000000c2', false from generate_series(1, 5);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-0000000000c2', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.claim_patient_record('AAAAA-AAAAA', '1962-11-20') ->> 'error', 'too_many_attempts',
  'repeated failures are rate-limited');

reset role;
select isnt_empty($$select 1 from public.audit_logs where action = 'patient.link_claim_rate_limited'
                    and actor_id = '00000000-0000-4000-a000-0000000000c2'$$, 'rate-limited claims are audited');
select isnt_empty($$select 1 from public.audit_logs where action = 'patient.link_claim_failed'$$,
  'failed claims are audited');
select results_eq($$select count(*)::int from public.audit_logs where action = 'patient.lookup_failed'$$, array[2],
  'failed existing-patient lookups are audited');

-- D20: ten failed lookups in an hour block further lookups.
insert into public.patient_lookup_attempts (user_id, hospital_id, succeeded)
select '00000000-0000-4000-a000-000000000002', '00000000-0000-4000-b000-000000000001', false from generate_series(1, 8);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000002', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.register_existing_patient('00000000-0000-4000-b000-000000000001', 'HA-JBN9K3R7', '1962-11-20') ->> 'error',
  'too_many_attempts', 'repeated failed lookups are rate-limited, even with correct details');

-- D21: codes use only the unambiguous alphabet.
reset role;
select ok((select bool_and(private.random_code(10) ~ '^[2-9A-HJKMNP-Z]{10}$') from generate_series(1, 200)),
  'generated codes use only the unambiguous alphabet');

select * from finish();
rollback;
